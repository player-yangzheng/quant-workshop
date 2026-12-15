from __future__ import annotations

import pandas as pd


STRATEGIES = {
    "双均线": "短均线上穿长均线买入，下穿卖出。",
    "MACD": "DIF 上穿 DEA 买入，下穿卖出。",
    "RSI": "RSI 从超卖区向上穿越阈值买入，进入超买区卖出。",
    "布林带": "收盘价上穿下轨买入，上穿中轨卖出。",
}


def build_signals(
    frame: pd.DataFrame,
    strategy: str,
    fast: int = 5,
    slow: int = 20,
    rsi_period: int = 14,
    oversold: float = 30,
    overbought: float = 70,
    boll_period: int = 20,
    boll_width: float = 2.0,
) -> tuple[pd.Series, pd.Series, dict[str, pd.Series]]:
    close = frame["close"].astype(float)
    indicators: dict[str, pd.Series] = {}
    entry = pd.Series(False, index=frame.index)
    exit_ = pd.Series(False, index=frame.index)

    if strategy == "双均线":
        fast_line = close.rolling(fast, min_periods=fast).mean()
        slow_line = close.rolling(slow, min_periods=slow).mean()
        indicators.update({f"MA{fast}": fast_line, f"MA{slow}": slow_line})
        entry = (fast_line > slow_line) & (fast_line.shift(1) <= slow_line.shift(1))
        exit_ = (fast_line < slow_line) & (fast_line.shift(1) >= slow_line.shift(1))
    elif strategy == "MACD":
        fast_line = close.ewm(span=12, adjust=False, min_periods=12).mean()
        slow_line = close.ewm(span=26, adjust=False, min_periods=26).mean()
        dif = fast_line - slow_line
        dea = dif.ewm(span=9, adjust=False, min_periods=9).mean()
        indicators["MACD"] = dif
        indicators["DEA"] = dea
        entry = (dif > dea) & (dif.shift(1) <= dea.shift(1))
        exit_ = (dif < dea) & (dif.shift(1) >= dea.shift(1))
    elif strategy == "RSI":
        delta = close.diff()
        gain = delta.clip(lower=0).ewm(alpha=1 / rsi_period, adjust=False, min_periods=rsi_period).mean()
        loss = -delta.clip(upper=0).ewm(alpha=1 / rsi_period, adjust=False, min_periods=rsi_period).mean()
        rs = gain / loss.where(loss != 0)
        rsi = 100 - 100 / (1 + rs)
        rsi = rsi.mask((loss == 0) & (gain > 0), 100)
        indicators["RSI"] = rsi
        entry = (rsi > oversold) & (rsi.shift(1) <= oversold)
        exit_ = rsi >= overbought
    elif strategy == "布林带":
        middle = close.rolling(boll_period, min_periods=boll_period).mean()
        deviation = close.rolling(boll_period, min_periods=boll_period).std(ddof=0)
        lower = middle - boll_width * deviation
        upper = middle + boll_width * deviation
        indicators.update({"中轨": middle, "上轨": upper, "下轨": lower})
        entry = (close > lower) & (close.shift(1) <= lower.shift(1))
        exit_ = (close > middle) & (close.shift(1) <= middle.shift(1))
    else:
        raise ValueError(f"不支持的策略：{strategy}")

    return entry.fillna(False), exit_.fillna(False), indicators
