import json
import re

import pandas as pd
import pytest

from quantlab.backtest import Costs, run_backtest
from quantlab.charts import build_figure, chart_html


@pytest.mark.parametrize("strategy", ["双均线", "MACD", "RSI", "布林带"])
def test_chart_component_exposes_daily_numeric_arrays_and_independent_scales(strategy):
    close = pd.Series([10 + (i % 20) * .2 for i in range(100)])
    bars = pd.DataFrame({
        "date": pd.bdate_range("2024-01-01", periods=100),
        "open": close, "high": close + .5, "low": close - .5,
        "close": close, "volume": 100000,
    })
    result = run_backtest(bars, "000001", strategy, "2024-03-01", "2024-05-17", Costs(), {})
    html = chart_html(build_figure(result, "000001", strategy))
    data = json.loads(re.search(r'id="figure-data">(.*?)</script>', html, re.S)[1])
    # A Plotly binary bdata object renders but silently breaks visible-window scales.
    for trace in data["data"]:
        assert isinstance(trace["x"], list)
        assert all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) for day in trace["x"])
        for key in ("y", "open", "high", "low", "close"):
            if key in trace:
                assert isinstance(trace[key], list)
                assert len(trace[key]) == len(trace["x"])
                assert all(value is None or isinstance(value, (int, float)) for value in trace[key])
    for key, axis in data["layout"].items():
        if re.fullmatch(r"yaxis\d*", key):
            assert axis["fixedrange"] is True
            assert not axis.get("matches")


def test_return_overlay_can_be_disabled_without_losing_price_axis():
    from test_core import sample_bars

    result = run_backtest(sample_bars(), "000001", "双均线", "2024-02-01", "2024-04-19", Costs(), {})
    figure = build_figure(result, "000001", "双均线", overlay_returns=False)
    assert figure.layout.yaxis2.visible is False
    assert figure.data[0].type == "candlestick"
    assert not any("累计收益" in trace.name for trace in figure.data)
