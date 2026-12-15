import pandas as pd
import pytest
from quantlab import backtest

from quantlab.backtest import Costs, run_backtest
from quantlab.data import normalize_bars


def sample_bars():
    dates = pd.date_range("2024-01-01", periods=80, freq="B")
    close = pd.Series([10 + (i % 20) * 0.2 + (i // 20) * 0.4 for i in range(80)])
    return pd.DataFrame({"date": dates, "open": close * .99, "high": close * 1.02, "low": close * .98, "close": close, "volume": 100000})


def test_normalize_bars_and_backtest():
    result = run_backtest(normalize_bars(sample_bars()), "600519", "双均线", "2024-02-01", "2024-04-19", Costs(initial_cash=100000, limit_filter=False), {"fast": 5, "slow": 20})
    assert len(result["bars"]) > 30
    assert {"equity", "benchmark", "drawdown"}.issubset(result["curve"].columns)
    assert result["metrics"]["final_equity"] > 0


def constant_bars():
    return pd.DataFrame({"date": pd.bdate_range("2024-01-01", periods=6), "open": 10., "high": 10., "low": 10., "close": 10., "volume": 10000})


def test_next_open_full_lots_and_open_position_fees(monkeypatch):
    def signals(frame, *_args, **_kwargs):
        return pd.Series([True, False, False, False, False, False]), pd.Series(False, index=frame.index), {}
    monkeypatch.setattr(backtest, "build_signals", signals)
    result = run_backtest(constant_bars(), "000001", "双均线", "2024-01-01", "2024-01-08", Costs(initial_cash=10008, commission_rate=0, minimum_commission=5, transfer_fee_rate=0, slippage_bps=0), {})
    assert result["fills"].iloc[0]["date"] == pd.Timestamp("2024-01-02")
    assert result["fills"].iloc[0]["quantity"] == 1000
    assert result["trades"].empty
    assert result["metrics"]["fees"] == 5
    assert result["metrics"]["total_return"] == pytest.approx(-5 / 10008)
    assert result["curve"].cash.min() >= 0


def test_no_same_bar_exit_and_no_trades_outside_period(monkeypatch):
    def signals(frame, *_args, **_kwargs):
        return pd.Series([True, False, False, False, False, False]), pd.Series([False, True, False, False, False, False]), {}
    monkeypatch.setattr(backtest, "build_signals", signals)
    result = run_backtest(constant_bars(), "000001", "双均线", "2023-12-30", "2024-01-07", Costs(initial_cash=20000, slippage_bps=0), {})
    trade = result["trades"].iloc[0]
    assert trade.entry_date == pd.Timestamp("2024-01-02")
    assert trade.exit_date == pd.Timestamp("2024-01-03")
    assert result["curve"].date.max() == pd.Timestamp("2024-01-05")
    assert result["metrics"]["fees"] == pytest.approx(trade.fees)


def test_disjoint_dates_return_clear_error():
    with pytest.raises(ValueError, match="有效交易日"):
        run_backtest(constant_bars(), "000001", "双均线", "2025-01-01", "2025-01-10", Costs(), {})
