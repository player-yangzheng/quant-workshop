from __future__ import annotations

from dataclasses import dataclass
import math

import numpy as np
import pandas as pd

from .strategies import build_signals


@dataclass(frozen=True)
class Costs:
    initial_cash: float = 100_000.0
    commission_rate: float = 0.00025
    minimum_commission: float = 5.0
    stamp_tax_rate: float = 0.0005
    transfer_fee_rate: float = 0.0001
    slippage_bps: float = 5.0
    limit_filter: bool = True


def _limits(symbol: str) -> float:
    if symbol.startswith(("4", "8", "920")):
        return 0.30
    if symbol.startswith(("300", "301", "688", "689")):
        return 0.20
    return 0.10


def _locked_at_limit(row: pd.Series, previous_close: float, symbol: str, side: str) -> bool:
    limit = _limits(symbol)
    price = previous_close * (1 + limit if side == "buy" else 1 - limit)
    eps = max(0.011, price * 0.001)
    if side == "buy":
        return min(float(row.open), float(row.high), float(row.low), float(row.close)) >= price - eps
    return max(float(row.open), float(row.high), float(row.low), float(row.close)) <= price + eps


def _metrics(curve: pd.DataFrame, trades: pd.DataFrame) -> dict[str, float]:
    equity = curve["equity"].astype(float)
    returns = equity.pct_change().replace([np.inf, -np.inf], np.nan).dropna()
    years = max((curve.date.iloc[-1] - curve.date.iloc[0]).days / 365.25, 1 / 252)
    total = float(equity.iloc[-1] / equity.iloc[0] - 1)
    daily_vol = float(returns.std(ddof=1)) if len(returns) > 1 else 0.0
    downside = returns[returns < 0]
    running_peak = equity.cummax()
    drawdown = equity / running_peak - 1
    winning = trades[trades.net_pnl > 0] if not trades.empty else trades
    losing = trades[trades.net_pnl < 0] if not trades.empty else trades
    gross_profit = float(winning.net_pnl.sum()) if not winning.empty else 0.0
    gross_loss = abs(float(losing.net_pnl.sum())) if not losing.empty else 0.0
    bench = float(curve.benchmark.iloc[-1] / curve.benchmark.iloc[0] - 1)
    return {
        "total_return": total,
        "annual_return": (max(equity.iloc[-1] / equity.iloc[0], 0) ** (1 / years) - 1) if equity.iloc[-1] > 0 else -1.0,
        "benchmark_return": bench,
        "excess_return": total - bench,
        "max_drawdown": float(drawdown.min()),
        "sharpe": float(returns.mean() / daily_vol * math.sqrt(252)) if daily_vol > 0 else 0.0,
        "sortino": float(returns.mean() / float((downside.pow(2).mean() ** 0.5)) * math.sqrt(252)) if len(downside) and downside.pow(2).mean() > 0 else 0.0,
        "trade_count": int(len(trades)),
        "win_rate": float((trades.net_pnl > 0).mean()) if not trades.empty else 0.0,
        "profit_factor": gross_profit / gross_loss if gross_loss else (float("inf") if gross_profit else 0.0),
        "fees": float(curve["fees"].sum()),
        "final_equity": float(equity.iloc[-1]),
    }


def run_backtest(
    bars: pd.DataFrame,
    symbol: str,
    strategy: str,
    start_date: str,
    end_date: str,
    costs: Costs,
    params: dict,
) -> dict:
    from .data import normalize_bars

    frame = normalize_bars(bars)
    entry, exit_, indicators = build_signals(frame, strategy, **params)
    frame["entry_signal"] = entry.to_numpy()
    frame["exit_signal"] = exit_.to_numpy()
    for key, value in indicators.items():
        frame[key] = value.to_numpy()
    start = pd.Timestamp(start_date)
    end = pd.Timestamp(end_date)
    if start >= end:
        raise ValueError("回测起始日期必须早于结束日期。")
    selected = (frame.date >= start) & (frame.date <= end)
    if selected.sum() < 3:
        raise ValueError("所选区间有效交易日少于 3 天，请下载对应行情或扩大日期范围。")
    first = int(np.flatnonzero(selected.to_numpy())[0])
    # Warm-up values are carried in from the pre-period; reports are clipped to the chosen period.
    report = frame.loc[selected].copy().reset_index(drop=True)
    if report.empty or len(report) < 3:
        raise ValueError("所选区间有效交易日太少，请扩大日期范围。")

    cash = float(costs.initial_cash)
    quantity = 0
    entry_price = 0.0
    entry_date = None
    entry_fee = 0.0
    entry_gross = 0.0
    pending = None
    previous_close = float(frame.iloc[first - 1].close) if first > 0 else None
    trades: list[dict] = []
    fills: list[dict] = []
    curve: list[dict] = []

    def commission(notional: float) -> float:
        if notional <= 0:
            return 0.0
        return max(notional * costs.commission_rate, costs.minimum_commission) + notional * costs.transfer_fee_rate

    for absolute_index in range(first, int(np.flatnonzero(selected.to_numpy())[-1]) + 1):
        row = frame.iloc[absolute_index]
        date = row.date
        day_fees = 0.0
        # Orders created after the previous close are submitted at today's opening.
        if pending is not None:
            side = pending
            locked = costs.limit_filter and previous_close is not None and _locked_at_limit(row, previous_close, symbol, side)
            if not locked and float(row.volume) > 0:
                slip = costs.slippage_bps / 10_000
                if side == "buy" and quantity == 0:
                    fill = float(row.open) * (1 + slip)
                    quantity = int(cash // (fill * 100)) * 100
                    while quantity > 0 and fill * quantity + commission(fill * quantity) > cash:
                        quantity -= 100
                    if quantity > 0:
                        entry_gross = fill * quantity
                        entry_fee = commission(entry_gross)
                        cash -= entry_gross + entry_fee
                        entry_price, entry_date = fill, date
                        day_fees = entry_fee
                        fills.append({"date": date, "side": "买入", "price": fill, "quantity": quantity, "fees": entry_fee})
                elif side == "sell" and quantity > 0 and entry_date is not None and date > entry_date:
                    fill = float(row.open) * (1 - slip)
                    proceeds = fill * quantity
                    fees = commission(proceeds) + proceeds * costs.stamp_tax_rate
                    cash += proceeds - fees
                    # Match the just-closed position, independent from preceding realized trades.
                    net_pnl = (proceeds - fees) - (entry_gross + entry_fee)
                    day_fees = fees
                    fills.append({"date": date, "side": "卖出", "price": fill, "quantity": quantity, "fees": fees})
                    trades.append({
                        "symbol": symbol, "entry_date": entry_date, "exit_date": date,
                        "entry_price": entry_price, "exit_price": fill, "quantity": quantity,
                        "gross_pnl": fill * quantity - entry_gross,
                        "fees": entry_fee + fees, "net_pnl": net_pnl,
                        "return": net_pnl / (entry_gross + entry_fee),
                    })
                    quantity = 0
                    entry_price, entry_gross, entry_fee, entry_date = 0.0, 0.0, 0.0, None
            # A blocked order remains pending for retry at a later session.
            if not locked and float(row.volume) > 0:
                pending = None

        position_value = quantity * float(row.close)
        equity = cash + position_value
        curve.append({"date": date, "cash": cash, "quantity": quantity, "position_value": position_value, "equity": equity, "fees": day_fees})
        # Generate signals only after the close. They cannot fill on that same bar.
        if pending is None:
            if quantity == 0 and bool(row.entry_signal):
                pending = "buy"
            elif quantity > 0 and bool(row.exit_signal):
                pending = "sell"
        previous_close = float(row.close)

    curve_frame = pd.DataFrame(curve)
    curve_frame["benchmark"] = curve_frame["equity"].iloc[0] * report.close.to_numpy() / report.close.iloc[0]
    curve_frame["drawdown"] = curve_frame.equity / curve_frame.equity.cummax() - 1
    trades_frame = pd.DataFrame(trades, columns=["symbol", "entry_date", "exit_date", "entry_price", "exit_price", "quantity", "gross_pnl", "fees", "net_pnl", "return"])
    if not trades_frame.empty:
        trades_frame[["entry_date", "exit_date"]] = trades_frame[["entry_date", "exit_date"]].apply(pd.to_datetime)
    report = report.merge(curve_frame[["date", "equity", "drawdown"]], on="date", how="left")
    fills_frame = pd.DataFrame(fills, columns=["date", "side", "price", "quantity", "fees"])
    return {"bars": report, "curve": curve_frame, "trades": trades_frame, "fills": fills_frame, "metrics": _metrics(curve_frame, trades_frame)}
