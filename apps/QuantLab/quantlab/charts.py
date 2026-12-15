"""Linked research charts with bounded time navigation and visible-range scaling."""
from __future__ import annotations

from functools import lru_cache
import json
from pathlib import Path

import pandas as pd
import plotly.graph_objects as go
from plotly.subplots import make_subplots
from plotly.offline import get_plotlyjs
from plotly.utils import PlotlyJSONEncoder


def build_figure(result: dict, symbol: str, strategy: str, params: dict | None = None, overlay_returns: bool = True) -> go.Figure:
    params = params or {}
    bars = result["bars"]
    curve = result["curve"]
    indicators = [name for name in bars if (name.startswith("MA") and name[2:].isdigit()) or name in {"中轨", "上轨", "下轨"}]
    has_indicator_panel = strategy in {"MACD", "RSI"}
    if has_indicator_panel:
        indicator_title = "MACD（DIF / DEA / 柱体）" if strategy == "MACD" else "RSI"
        fig = make_subplots(
            rows=5, cols=1, shared_xaxes=True, vertical_spacing=0.035,
            specs=[[{"secondary_y": True}], [{}], [{}], [{}], [{}]],
            row_heights=[0.40, 0.11, 0.17, 0.22, 0.10],
            subplot_titles=(f"{symbol} · {strategy} · K线与交易点", "成交量", indicator_title, "策略权益与买入持有基准", "回撤"),
        )
    else:
        fig = make_subplots(
            rows=4, cols=1, shared_xaxes=True, vertical_spacing=0.045,
            specs=[[{"secondary_y": True}], [{}], [{}], [{}]],
            row_heights=[0.48, 0.13, 0.26, 0.13],
            subplot_titles=(f"{symbol} · {strategy} · K线与交易点", "成交量", "策略权益与买入持有基准", "回撤"),
        )
    fig.add_trace(go.Candlestick(x=bars.date, open=bars.open, high=bars.high, low=bars.low, close=bars.close, name="K线", increasing_line_color="#dc2626", decreasing_line_color="#16a34a"), row=1, col=1)
    if overlay_returns:
        fig.add_trace(go.Scatter(x=curve.date, y=curve.equity / curve.equity.iloc[0] - 1, mode="lines", name="策略累计收益", line={"color": "#2563eb", "width": 2}), row=1, col=1, secondary_y=True)
        fig.add_trace(go.Scatter(x=curve.date, y=curve.benchmark / curve.benchmark.iloc[0] - 1, mode="lines", name="基准累计收益", line={"color": "#94a3b8", "dash": "dot"}), row=1, col=1, secondary_y=True)
        fig.update_yaxes(title_text="累计收益", tickformat=".0%", row=1, col=1, secondary_y=True)
    for name in indicators:
        if name in {"MACD", "DEA", "RSI"}:
            continue
        fig.add_trace(go.Scatter(x=bars.date, y=bars[name], mode="lines", name=name, line={"width": 1.3}), row=1, col=1)
    fills = result["fills"]
    for side, marker, color in [("买入", "triangle-up", "#dc2626"), ("卖出", "triangle-down", "#16a34a")]:
        side_fills = fills[fills.side == side]
        if not side_fills.empty:
            fig.add_trace(go.Scatter(x=side_fills.date, y=side_fills.price, mode="markers", name=side, marker={"symbol": marker, "size": 11, "color": color}, hovertemplate=side + " %{x|%Y-%m-%d}<br>¥%{y:.2f}<extra></extra>"), row=1, col=1)
    colors = ["#dc2626" if x >= 0 else "#16a34a" for x in bars.close.diff().fillna(0)]
    fig.add_trace(go.Bar(x=bars.date, y=bars.volume, name="成交量", marker_color=colors, opacity=.55), row=2, col=1)
    if has_indicator_panel:
        if strategy == "MACD":
            histogram = 2 * (bars["MACD"] - bars["DEA"])
            hist_colors = ["#dc2626" if value >= 0 else "#16a34a" for value in histogram.fillna(0)]
            fig.add_trace(go.Bar(x=bars.date, y=histogram, name="MACD柱体", marker_color=hist_colors, opacity=.45), row=3, col=1)
            fig.add_trace(go.Scatter(x=bars.date, y=bars["MACD"], mode="lines", name="DIF", line={"color": "#2563eb", "width": 1.4}), row=3, col=1)
            fig.add_trace(go.Scatter(x=bars.date, y=bars["DEA"], mode="lines", name="DEA", line={"color": "#f97316", "width": 1.4}), row=3, col=1)
            fig.add_hline(y=0, line_color="#94a3b8", line_width=1, row=3, col=1)
        else:
            fig.add_trace(go.Scatter(x=bars.date, y=bars["RSI"], mode="lines", name="RSI", line={"color": "#7c3aed", "width": 1.6}), row=3, col=1)
            oversold = float(params.get("oversold", 30))
            overbought = float(params.get("overbought", 70))
            fig.add_hline(y=oversold, line_color="#16a34a", line_dash="dot", line_width=1, row=3, col=1)
            fig.add_hline(y=overbought, line_color="#dc2626", line_dash="dot", line_width=1, row=3, col=1)

    equity_row = 4 if has_indicator_panel else 3
    drawdown_row = 5 if has_indicator_panel else 4
    fig.add_trace(go.Scatter(x=curve.date, y=curve.equity, mode="lines", name="策略权益", line={"color": "#2563eb", "width": 2}), row=equity_row, col=1)
    fig.add_trace(go.Scatter(x=curve.date, y=curve.benchmark, mode="lines", name="买入持有基准", line={"color": "#94a3b8", "dash": "dot"}), row=equity_row, col=1)
    fig.add_trace(go.Scatter(x=curve.date, y=curve.drawdown, mode="lines", fill="tozeroy", name="回撤", line={"color": "#ef4444"}), row=drawdown_row, col=1)
    fig.update_layout(height=1040 if has_indicator_panel else 920, template="plotly_white", dragmode="pan", hovermode="x unified", hoversubplots="axis", margin={"l": 65, "r": 70, "t": 100, "b": 40}, legend={"orientation": "h", "y": 1.045, "yanchor": "bottom", "font": {"size": 11}}, xaxis_rangeslider_visible=False)
    fig.update_yaxes(title_text="价格", row=1, col=1, secondary_y=False)
    fig.update_yaxes(title_text="成交量", row=2, col=1)
    if has_indicator_panel:
        fig.update_yaxes(title_text="指标", row=3, col=1)
    fig.update_yaxes(title_text="账户权益", row=equity_row, col=1)
    fig.update_yaxes(title_text="回撤", tickformat=".2%", row=drawdown_row, col=1)
    # Only dates are navigable. Y ranges are recomputed from visible data in the browser.
    fig.update_yaxes(fixedrange=True, automargin=True)
    fig.update_yaxes(showgrid=False, zeroline=False, visible=overlay_returns, row=1, col=1, secondary_y=True)
    fig.update_xaxes(type="date", rangeslider_visible=False, showspikes=True, spikemode="across", spikesnap="cursor", spikethickness=1)
    return fig


@lru_cache(maxsize=1)
def _plotly_bundle() -> str:
    return get_plotlyjs()


def chart_html(figure: go.Figure) -> str:
    """An offline chart component; callbacks stay in the browser during navigation."""
    # Serialize explicit JSON arrays. Plotly 7 otherwise encodes NumPy columns as
    # bdata objects, which cannot be scanned by our visible-range controller.
    payload = figure.to_plotly_json()
    for trace, data in zip(figure.data, payload["data"]):
        # Date-only strings prevent browser timezones shifting daily bars.
        data["x"] = [pd.Timestamp(value).strftime("%Y-%m-%d") for value in trace.x]
        for field in ("y", "open", "high", "low", "close"):
            values = getattr(trace, field, None)
            if values is not None:
                data[field] = [float(v) if pd.notna(v) else None for v in values]
    figure_json = json.dumps(payload, cls=PlotlyJSONEncoder).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    controller = Path(__file__).with_name("chart_interactions.js").read_text(encoding="utf-8")
    return """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<style>
* {box-sizing: border-box;} body {margin:0; color:#334155; background:white; font:13px system-ui,sans-serif;}
.toolbar {display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:6px 0 8px; min-height:42px;}
button {border:1px solid #cbd5e1; background:white; border-radius:5px; padding:5px 11px; color:#334155; cursor:pointer; font:inherit;}
button:hover {background:#f1f5f9;} button[aria-pressed="true"] {color:#2563eb; border-color:#2563eb; background:#eff6ff;}
.separator {height:19px; width:1px; background:#e2e8f0; margin:0 5px;}
#window-label {color:#64748b; margin-left:auto; font-size:12px;} #chart {width:100%;}
#chart .modebar {opacity:1;}
</style></head><body>
<div class="toolbar" aria-label="图表时间与操作">
<button data-months="1">近1月</button><button data-months="3">近3月</button>
<button data-months="6">近6月</button><button data-months="12">近1年</button>
<button id="reset-view">重置视图</button><span class="separator"></span>
<button id="pan-mode" aria-pressed="true">拖动平移</button><button id="zoom-mode" aria-pressed="false">框选放大</button>
<span id="window-label" role="status"></span>
</div><div id="chart"></div>
<script>""" + _plotly_bundle() + "</script>\n<script type=\"application/json\" id=\"figure-data\">" + figure_json + "</script>\n<script>" + controller + "</script></body></html>"
