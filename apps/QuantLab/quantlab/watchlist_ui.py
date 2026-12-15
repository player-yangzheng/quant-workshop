"""Watchlist controls shared by the main board and sidebar."""
from __future__ import annotations

import pandas as pd
import streamlit as st

from quantlab.watchlist import WatchlistStore, group_stocks, refresh_classification, update_directory, validate_code


def clear_current_result() -> None:
    for key in ("result", "result_meta", "result_path", "result_settings", "price_upload"):
        st.session_state.pop(key, None)


def select_stock(code: str) -> None:
    st.session_state["symbol_input"] = code
    st.session_state["watch_quick"] = ""
    clear_current_result()


def select_quick_stock() -> None:
    if st.session_state.get("watch_quick"):
        select_stock(st.session_state["watch_quick"])


def _date(value: str | None) -> str:
    return pd.Timestamp(value).tz_convert("Asia/Shanghai").strftime("%Y-%m-%d %H:%M") if value else "未获取"


def _add(store: WatchlistStore, code: str) -> None:
    try:
        code = validate_code(code)
        store.add(code)
    except ValueError as exc:
        st.error(str(exc))
        return
    try:
        with st.spinner(f"正在为 {code} 获取行业和概念…"):
            profile = refresh_classification(store, code)
        st.session_state["watch_notice"] = ("success", f"{profile['name']}（{code}）已加入自选并自动归类。")
    except Exception as exc:
        st.session_state["watch_notice"] = ("warning", f"{code} 已加入自选，分类暂未更新，可点击「刷新板块分类」重试。{exc}")
    st.rerun()


def render_watchlist(store: WatchlistStore) -> None:
    stocks = store.stocks()
    with st.expander(f"⭐ 自选股 · 按板块归类（{len(stocks)} 只）", expanded=True):
        notice = st.session_state.pop("watch_notice", None)
        if notice:
            getattr(st, notice[0])(notice[1])
        left, right = st.columns([3, 1])
        left.caption("添加后自动归类 · 点击股票切换回测 · 自选列表保存在本机")
        current_code = st.session_state.get("symbol_input", "000001")
        if right.button(f"＋ 当前股票 {current_code}", key="watch_add_current", width="stretch"):
            _add(store, current_code)

        search_col, result_col, add_col = st.columns([2, 2, 1], vertical_alignment="bottom")
        query = search_col.text_input("搜索代码 / 股票名称", key="watch_search", placeholder="例如：宁德、银行、600519")
        matches = store.search(query)
        if query.strip().isdigit() and len(query.strip()) == 6 and not any(r["code"] == query.strip() for r in matches):
            matches.insert(0, {"code": query.strip(), "name": "按代码添加"})
        choices = {r["code"]: r["name"] for r in matches}
        if st.session_state.get("watch_search_result") not in choices:
            st.session_state["watch_search_result"] = next(iter(choices), None)
        chosen = result_col.selectbox(
            "搜索结果", list(choices), format_func=lambda code: f"{code} · {choices[code]}",
            index=0 if choices else None, placeholder="输入名称或完整代码", key="watch_search_result",
        )
        if add_col.button("加入自选", disabled=not chosen, key="watch_add_search", width="stretch"):
            _add(store, chosen)
        if query and not matches:
            st.caption("未找到匹配项。可输入完整的 6 位代码，或更新下方股票搜索库。")

        count, updated = store.directory_info()
        with st.expander("股票搜索库 / 数据说明"):
            st.caption(f"本地股票搜索库：{count:,} 只 · 更新于 {_date(updated) if updated else '尚未下载'}")
            if st.button("更新股票搜索库", key="watch_update_directory"):
                try:
                    with st.spinner("正在更新沪深北股票名称库，首次约需几十秒…"):
                        count = update_directory(store)
                    st.session_state["watch_notice"] = ("success", f"股票搜索库已更新：{count:,} 只。")
                    st.rerun()
                except Exception as exc:
                    st.warning(f"搜索库更新失败，仍可按代码添加。{exc}")
            st.caption("行业取东方财富一级行业；概念取精选题材，一只股票可属于多个概念。分类按当前口径整理自选，不作为历史回测因子。添加时自动获取，分类缓存 30 天；可手动刷新。已有缓存可离线查看，接口失败时保留旧分类。")

        if not stocks:
            st.info("自选列表还为空。搜索股票后点击「加入自选」，或直接添加当前回测股票。")
            return
        mode_col, refresh_col = st.columns([3, 1], vertical_alignment="bottom")
        mode = mode_col.radio("自动分组", ["行业板块", "概念题材"], horizontal=True, key="watch_group_mode")
        if refresh_col.button("刷新板块分类", key="watch_refresh", width="stretch"):
            failures = []
            progress = st.progress(0, text="正在刷新自选股分类…")
            for i, stock in enumerate(stocks):
                try:
                    refresh_classification(store, stock["code"], force=True)
                except Exception:
                    failures.append(stock["code"])
                progress.progress((i + 1) / len(stocks), text=f"已处理 {i + 1}/{len(stocks)} 只")
            message = f"已更新 {len(stocks) - len(failures)}/{len(stocks)} 只股票的分类。"
            if failures:
                message += f" 暂未更新：{'、'.join(failures)}；原分类已保留。"
            st.session_state["watch_notice"] = ("warning" if failures else "success", message)
            st.rerun()

        groups = group_stocks(stocks, mode)
        filter_key = f"watch_filter_{mode}"
        if any(label not in groups for label in st.session_state.get(filter_key, [])):
            st.session_state[filter_key] = [label for label in st.session_state[filter_key] if label in groups]
        selected = st.multiselect("筛选板块（留空显示全部）", list(groups), key=filter_key, placeholder="选择要查看的行业或概念")
        st.caption(f"{len(stocks)} 只自选 · {len(groups)} 个分组" + (" · 同一股票可出现在多个概念组" if mode == "概念题材" else ""))
        for group, members in groups.items():
            if selected and group not in selected:
                continue
            with st.expander(f"{group} · {len(members)} 只", expanded=True):
                for stock in members:
                    code = stock["code"]
                    stock_col, detail_col, delete_col = st.columns([2, 4, 1], vertical_alignment="center")
                    is_current = code == current_code
                    reason = stock["reasons"].get(group, "")
                    all_tags = " / ".join(stock["themes"])
                    stock_col.button(
                        f"{'● ' if is_current else ''}{stock['name']} · {code}", key=f"watch_open_{mode}_{group}_{code}",
                        on_click=select_stock, args=(code,), type="primary" if is_current else "secondary", width="stretch",
                        help=reason or f"概念：{all_tags or '暂无'}。点击切换回测股票；本地无行情时先下载。",
                    )
                    if mode == "概念题材":
                        tags = (reason[:90] + "…" if len(reason) > 90 else reason) or group
                    else:
                        tags = " / ".join(stock["themes"][:5])
                        if len(stock["themes"]) > 5:
                            tags += f" 等 {len(stock['themes'])} 个概念"
                    detail_col.write(f"{stock['industry'] or '待分类'}" + (f" ｜ {tags}" if tags else ""))
                    detail_col.caption(f"分类更新：{_date(stock['fetched_at'])}")
                    if delete_col.button("移除", key=f"watch_remove_{mode}_{group}_{code}", width="stretch"):
                        store.remove(code)
                        st.rerun()
