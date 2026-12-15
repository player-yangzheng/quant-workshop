from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
import io

import pandas as pd
import streamlit as st

from quantlab.backtest import Costs, run_backtest
from quantlab.charts import build_figure, chart_html
from quantlab.data import fetch_akshare_daily, load_cache, merge_bars, normalize_bars, save_cache
from quantlab.strategies import STRATEGIES
from quantlab.reports import RUNS_DIR, load_run, save_run
from quantlab.watchlist import WatchlistStore
from quantlab.watchlist_ui import clear_current_result, render_watchlist, select_quick_stock


st.set_page_config(page_title="QuantLab A股策略回测", page_icon="📈", layout="wide", initial_sidebar_state="expanded")

st.markdown(
    """
    <style>
    .block-container {max-width: 1500px; padding-top: 1.25rem;}
    [data-testid="stMetricValue"] {font-size: 1.35rem;}
    .hint {padding: .75rem 1rem; border-radius: .5rem; background: #f4f7fb; color: #40516b;}
    </style>
    """,
    unsafe_allow_html=True,
)


def _metric_label(name: str) -> str:
    return {
        "total_return": "累计收益",
        "annual_return": "年化收益",
        "benchmark_return": "基准收益",
        "excess_return": "超额收益",
        "max_drawdown": "最大回撤",
        "sharpe": "夏普比率",
        "sortino": "索提诺比率",
        "trade_count": "完成交易",
        "win_rate": "胜率",
        "profit_factor": "盈亏比",
        "fees": "总费用",
        "final_equity": "期末权益",
    }.get(name, name)


def _fmt_metric(key: str, value: float) -> str:
    if key in {"total_return", "annual_return", "benchmark_return", "excess_return", "max_drawdown", "win_rate"}:
        return f"{value:.2%}"
    if key in {"fees", "final_equity"}:
        return f"¥{value:,.2f}"
    if key == "trade_count":
        return str(int(value))
    if value == float("inf"):
        return "∞"
    return f"{value:.2f}"




def _csv_bytes(frame: pd.DataFrame) -> bytes:
    return frame.to_csv(index=False).encode("utf-8-sig")


st.title("📈 QuantLab · A股策略回测工作台")
st.caption("AKShare 免费历史行情 · 本地缓存 · A股日线交易规则 · K线买卖点与权益曲线")

watchlist = WatchlistStore()
render_watchlist(watchlist)

with st.sidebar:
    st.header("⭐ 自选快捷切换")
    watched = {stock["code"]: stock["name"] for stock in watchlist.stocks()}
    st.selectbox("从自选切换", [""] + list(watched), format_func=lambda code: f"{code} · {watched[code]}" if code else "选择自选股…",
                 key="watch_quick", on_change=select_quick_stock, disabled=not watched)
    st.header("1 · 行情数据")
    symbol = st.text_input("A股代码", value="000001", key="symbol_input", on_change=clear_current_result, max_chars=6, help="输入 6 位代码，例如 000001（平安银行）、600519、300750")
    today = date.today()
    data_start = st.date_input("下载起始日期", value=today - timedelta(days=365 * 5), min_value=date(2000, 1, 1), max_value=today)
    data_end = st.date_input("下载结束日期", value=today, min_value=date(2000, 1, 1), max_value=today)
    adjust_name = st.selectbox("复权方式", ["前复权", "不复权", "后复权"], index=0)
    adjust = {"前复权": "qfq", "不复权": "", "后复权": "hfq"}[adjust_name]
    source_file = st.file_uploader("或上传 CSV（date/open/high/low/close）", type=["csv"], key="price_upload")
    if source_file is not None:
        save_upload = st.button("导入并保存 CSV 到本地", width="stretch")
    else:
        save_upload = False
    fetch_button = st.button("下载 / 更新本地行情", type="primary", width="stretch")
    cache = load_cache(symbol, adjust) if symbol.isdigit() and len(symbol) == 6 else None
    if cache is not None:
        st.success(f"本地缓存：{len(cache):,} 根日线\n{cache.date.min().date()} → {cache.date.max().date()}")

    st.header("2 · 回测设置")
    strategy = st.selectbox("策略", list(STRATEGIES), format_func=lambda x: f"{x}  ·  {STRATEGIES[x]}")
    backtest_start = st.date_input("回测起始日期", value=max(data_start, today - timedelta(days=365 * 3)), min_value=date(2000, 1, 1), max_value=today)
    backtest_end = st.date_input("回测结束日期", value=min(data_end, today), min_value=date(2000, 1, 1), max_value=today)
    params: dict = {}
    if strategy == "双均线":
        params["fast"] = st.number_input("短均线", 2, 120, 5)
        params["slow"] = st.number_input("长均线", 3, 300, 20)
        if params["fast"] >= params["slow"]:
            st.warning("短均线应小于长均线。")
    elif strategy == "RSI":
        params["rsi_period"] = st.number_input("RSI周期", 2, 60, 14)
        params["oversold"] = st.slider("超卖阈值", 10, 50, 30)
        params["overbought"] = st.slider("超买阈值", 50, 95, 70)
    elif strategy == "布林带":
        params["boll_period"] = st.number_input("布林周期", 5, 120, 20)
        params["boll_width"] = st.slider("标准差倍数", 1.0, 3.5, 2.0, .1)
    else:
        st.info("MACD使用标准参数：12、26、9。")

    with st.expander("交易费用与限制", expanded=False):
        initial_cash = st.number_input("初始资金", 10_000.0, 100_000_000.0, 100_000.0, step=10_000.0)
        commission_rate = st.number_input("佣金（双边）", 0.0, .01, .00025, format="%.5f")
        minimum_commission = st.number_input("最低佣金", 0.0, 100.0, 5.0, step=.5)
        stamp_tax_rate = st.number_input("卖出印花税", 0.0, .01, .0005, format="%.5f")
        transfer_fee_rate = st.number_input("经手/过户费", 0.0, .01, .0001, format="%.5f")
        slippage_bps = st.number_input("滑点（基点）", 0.0, 200.0, 5.0, step=1.0)
        limit_filter = st.checkbox("近似模拟一字涨跌停锁单", value=True)
    run_button = st.button("运行回测", type="primary", width="stretch")

if fetch_button:
    try:
        with st.spinner("正在从 AKShare 下载行情并写入本地 Parquet…"):
            if data_start >= data_end:
                raise ValueError("下载起始日期必须早于结束日期。")
            # Refresh all cached adjusted dates to avoid mixing adjustment bases after a dividend.
            fetch_start = min(data_start, cache.date.min().date()) if cache is not None else data_start
            fetch_end = max(data_end, cache.date.max().date()) if cache is not None else data_end
            fetched = fetch_akshare_daily(symbol, fetch_start.strftime("%Y%m%d"), fetch_end.strftime("%Y%m%d"), adjust)
            merged = fetched if adjust else merge_bars(cache, fetched)
            merged.attrs["source"] = fetched.attrs.get("source", "AKShare")
            path = save_cache(symbol, merged, adjust)
            st.session_state["last_source"] = fetched.attrs.get("source", "AKShare")
        st.success(f"已保存 {len(merged):,} 根日线：{path}")
        st.rerun()
    except Exception as exc:
        st.error(str(exc))

bars = cache
if source_file is not None:
    try:
        uploaded = normalize_bars(pd.read_csv(io.BytesIO(source_file.getvalue())))
        uploaded.attrs["source"] = "上传 CSV"
        bars = uploaded
        if save_upload:
            path = save_cache(symbol, bars, adjust)
            st.success(f"已导入 {len(uploaded):,} 根 CSV 日线并写入：{path}")
            st.rerun()
        st.info(f"当前使用上传的 {len(bars):,} 根行情；请确认股票代码和复权方式与 CSV 一致。")
    except Exception as exc:
        st.error(f"CSV 读取失败：{exc}")

if run_button:
    if bars is None:
        st.warning("请先下载行情或上传 CSV。")
    elif strategy == "双均线" and params["fast"] >= params["slow"]:
        st.error("短均线必须小于长均线。")
    elif backtest_start >= backtest_end:
        st.error("回测起始日期必须早于结束日期。")
    else:
        try:
            with st.spinner("正在按 A 股日线成交规则回测…"):
                costs = Costs(initial_cash=initial_cash, commission_rate=commission_rate, minimum_commission=minimum_commission, stamp_tax_rate=stamp_tax_rate, transfer_fee_rate=transfer_fee_rate, slippage_bps=slippage_bps, limit_filter=limit_filter)
                result = run_backtest(bars, symbol, strategy, str(backtest_start), str(backtest_end), costs, params)
                settings = {"requested_start": str(backtest_start), "requested_end": str(backtest_end), "adjust": adjust_name, "source": bars.attrs.get("source", "本地缓存 / AKShare")}
                run_path = save_run(result, symbol, strategy, params, costs, settings)
            st.session_state["result"] = result
            st.session_state["result_meta"] = (symbol, strategy, params)
            st.session_state["result_path"] = str(run_path)
            st.session_state["result_settings"] = settings
        except Exception as exc:
            st.error(f"回测失败：{exc}")

with st.expander("打开本地历史回测", expanded=False):
    history = sorted(RUNS_DIR.glob("*/settings.json"), reverse=True) if RUNS_DIR.exists() else []
    if history:
        def history_label(path):
            import json
            meta = json.loads(path.read_text(encoding="utf-8"))
            return f"{path.parent.name[:15]} · {meta['symbol']} · {meta['strategy']}"
        selected_run = st.selectbox("已保存的回测", history, format_func=history_label)
        if st.button("加载这次回测"):
            loaded, saved_meta = load_run(selected_run.parent)
            st.session_state["result"] = loaded
            st.session_state["result_meta"] = (saved_meta["symbol"], saved_meta["strategy"], saved_meta["params"])
            st.session_state["result_path"] = str(selected_run.parent)
            st.session_state["result_settings"] = saved_meta["settings"]
    else:
        st.caption("运行回测后会自动保存参数、行情快照、权益和成交记录，之后可离线打开。")

result = st.session_state.get("result")
meta = st.session_state.get("result_meta")
if result is None:
    st.markdown('<div class="hint">先在左侧下载一只股票的日线，选择策略后点击「运行回测」。本地缓存后，之后可离线调参数重复运行。</div>', unsafe_allow_html=True)
    st.subheader("平台当前包含")
    cols = st.columns(4)
    for col, (title, body) in zip(cols, [("免费数据", "AKShare 日线下载与 Parquet 本地缓存"), ("四种策略", "双均线、MACD、RSI、布林带"), ("A股模拟", "T+1、100股、费用与滑点"), ("可解释图表", "K线买卖点、指标、权益、基准、回撤")]):
        with col:
            st.info(f"**{title}**\n\n{body}")
else:
    symbol, strategy, params = meta
    metrics = result["metrics"]
    st.success(f"{symbol} · {strategy} · {result['bars'].date.min().date()} → {result['bars'].date.max().date()} · {len(result['bars']):,} 个交易日")
    saved_settings = st.session_state.get("result_settings", {})
    st.caption(f"数据：{saved_settings.get('source', '本地')} · {saved_settings.get('adjust', '')} · 策略参数：{params} · 保存位置：{st.session_state.get('result_path', '')}")
    if saved_settings and (pd.Timestamp(saved_settings["requested_start"]) < result["bars"].date.min() - pd.Timedelta(days=10) or pd.Timestamp(saved_settings["requested_end"]) > result["bars"].date.max() + pd.Timedelta(days=10)):
        st.warning("行情未覆盖整个请求区间，本次仅计算上方实际日期范围；请补充行情后重新运行。")
    if result["fills"].empty:
        st.warning("本次没有成交。请检查区间内是否触发信号，以及初始资金是否足够买入 100 股。")
    if result["curve"].quantity.iloc[-1] > 0:
        st.info(f"期末仍持有 {int(result['curve'].quantity.iloc[-1]):,} 股，已按末日收盘价计入权益，未强制平仓。")
    metric_order = ["total_return", "annual_return", "excess_return", "max_drawdown", "sharpe", "win_rate", "trade_count", "fees"]
    metric_cols = st.columns(len(metric_order))
    for col, key in zip(metric_cols, metric_order):
        col.metric(_metric_label(key), _fmt_metric(key, metrics[key]))
    tab1, tab2 = st.tabs(["联动图表", "交易明细"])
    with tab1:
        overlay_returns = st.checkbox("在 K 线上叠加策略 / 基准累计收益（右轴）", value=True)
        chart = build_figure(result, symbol, strategy, params, overlay_returns)
        st.iframe(chart_html(chart), height=int(chart.layout.height) + 78, alt="K线、指标、权益与回撤联动图表")
        st.caption("触控板双指左右滑动或拖拽可平移日期；滚轮上下缩放。价格、收益与各副图纵轴随可见区间自动适配。双击或「重置视图」恢复全部。信号收盘确认、次日开盘成交；基准为同一股票买入持有收益（未扣费用）。")
    with tab2:
        trades = result["trades"].copy()
        if trades.empty:
            st.info("这个区间没有完成的交易。可以扩大区间或调整参数。")
        else:
            display = trades.copy()
            for col in ["entry_price", "exit_price", "gross_pnl", "fees", "net_pnl"]:
                display[col] = display[col].round(3)
            display["return"] = display["return"].map(lambda x: f"{x:.2%}")
            st.dataframe(display, width="stretch", hide_index=True)
        st.download_button("下载净值 CSV", _csv_bytes(result["curve"]), f"{symbol}_{strategy}_equity.csv", "text/csv")
        st.download_button("下载交易 CSV", _csv_bytes(result["trades"]), f"{symbol}_{strategy}_trades.csv", "text/csv")
        st.dataframe(result["fills"].rename(columns={"date": "成交日期", "side": "方向", "price": "成交价格", "quantity": "股数", "fees": "费用"}), width="stretch", hide_index=True)
        st.download_button("下载所有成交 CSV（含未平仓买入）", _csv_bytes(result["fills"]), f"{symbol}_{strategy}_fills.csv", "text/csv")
    with st.expander("本次模拟口径", expanded=False):
        st.write("信号收盘确认，下一交易日开盘成交；T+1；100股一手；佣金、最低佣金、卖出印花税、经手/过户费和滑点已计入；涨跌停锁单可在侧栏关闭。")
        st.caption("当前为单只股票日线研究：按100股整手简化，未覆盖科创板最低申报量、ST、新股及历史制度变化。复权价格用于近似模拟，未独立处理分红送转和现金流；一字板过滤也是近似值。需要精确成交还原时需使用原始价格及完整公司行动数据。")
