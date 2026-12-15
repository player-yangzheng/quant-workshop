from datetime import datetime, timedelta, timezone

import pytest
import requests
from streamlit.testing.v1 import AppTest

from quantlab import watchlist
from quantlab.watchlist import WatchlistStore, fetch_classification, group_stocks, parse_classification, refresh_classification


def board(code="000001", **fields):
    return {"SECURITY_CODE": code, "SECURITY_NAME_ABBR": "平安银行", "BOARD_NAME": "银行",
            "BOARD_TYPE": "行业", "BOARD_LEVEL": "1", "BOARD_RANK": 1, **fields}


def test_persistent_watchlist_search_and_remove(tmp_path):
    path = tmp_path / "watch.sqlite3"
    store = WatchlistStore(path)
    store.replace_directory([{"code": "000001", "name": "平安银行"}, {"code": "000002", "name": "万  科Ａ"}])
    store.add("000001")
    store.add("000001")
    reopened = WatchlistStore(path)
    assert [(s["code"], s["name"]) for s in reopened.stocks()] == [("000001", "平安银行")]
    assert reopened.search("银行")[0]["code"] == "000001"
    assert reopened.search("万科")[0]["code"] == "000002"
    assert reopened.search("%") == []
    with pytest.raises(ValueError):
        reopened.replace_directory([])
    assert reopened.directory_info()[0] == 2
    reopened.remove("000001")
    assert WatchlistStore(path).stocks() == []


def test_classification_distinguishes_industry_from_region_and_attributes():
    profile = parse_classification("000001", [
        board(BOARD_NAME="广东板块", BOARD_TYPE="板块", BOARD_RANK=0),
        board(BOARD_NAME="股份制银行Ⅲ", BOARD_LEVEL="3"), board(),
        board(BOARD_NAME="融资融券", BOARD_TYPE=None, BOARD_LEVEL=None),
        board(BOARD_NAME="跨境支付", BOARD_TYPE=None, IS_PRECISE="1", SELECTED_BOARD_REASON="CIPS参与者"),
        board(BOARD_NAME="区块链", BOARD_TYPE=None, IS_PRECISE=1),
        board(code="300750", BOARD_NAME="电池"),
    ])
    assert profile["industry"] == "银行"
    assert set(profile["themes"]) == {"区块链", "跨境支付"}
    assert profile["reasons"] == {"跨境支付": "CIPS参与者"}
    stock = profile
    other = parse_classification("300750", [board(code="300750", BOARD_NAME="电池")])
    groups = group_stocks([stock, other], "概念题材")
    assert groups["区块链"][0] == groups["跨境支付"][0] == stock
    assert groups["暂无概念"] == [other]
    assert set(group_stocks([stock, other], "行业板块")) == {"银行", "电池"}


def test_refresh_keeps_previous_profile_when_offline(tmp_path, monkeypatch):
    store = WatchlistStore(tmp_path / "watch.sqlite3")
    old = parse_classification("000001", [board()])
    old["fetched_at"] = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
    store.save_profile(old)
    store.add("000001")

    def offline(_code):
        raise requests.Timeout("offline")

    monkeypatch.setattr(watchlist, "fetch_classification", offline)
    with pytest.raises(requests.Timeout):
        refresh_classification(store, "000001")
    assert store.profile("000001") == old
    assert store.stocks()[0]["industry"] == "银行"
    fresh = dict(old, fetched_at=datetime.now(timezone.utc).isoformat())
    store.save_profile(fresh)
    assert refresh_classification(store, "000001") == fresh


def test_classification_fetches_all_pages_and_handles_beijing(monkeypatch):
    seen = []

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            row = board(code="920001", BOARD_NAME="电气设备") if seen[-1] == 1 else board(
                code="920001", BOARD_TYPE=None, BOARD_NAME="机器人", IS_PRECISE="1")
            return {"success": True, "result": {"pages": 2, "data": [row]}}

    def get(_self, _url, params, timeout):
        assert '920001.BJ' in params["filter"]
        seen.append(params["pageNumber"])
        return Response()

    monkeypatch.setattr(requests.Session, "get", get)
    profile = fetch_classification("920001")
    assert seen == [1, 2]
    assert profile["industry"] == "电气设备"
    assert profile["themes"] == ["机器人"]


def test_ui_add_group_switch_and_remove(tmp_path, monkeypatch):
    from pathlib import Path
    from quantlab import watchlist_ui

    store = WatchlistStore(tmp_path / "ui.sqlite3")
    store.replace_directory([{"code": "000001", "name": "平安银行"}, {"code": "300750", "name": "宁德时代"}])
    bank = parse_classification("000001", [board()])
    battery = parse_classification("300750", [
        board(code="300750", SECURITY_NAME_ABBR="宁德时代", BOARD_NAME="电池"),
        board(code="300750", SECURITY_NAME_ABBR="宁德时代", BOARD_NAME="锂电池", BOARD_TYPE=None, IS_PRECISE="1"),
    ])
    store.save_profile(bank)
    store.save_profile(battery)
    monkeypatch.setattr(watchlist, "WatchlistStore", lambda: store)
    monkeypatch.setattr(watchlist_ui, "refresh_classification", lambda _store, code, **_: _store.profile(code))
    app = AppTest.from_file(str(Path(__file__).resolve().parents[1] / "app.py"), default_timeout=30).run()
    assert not app.exception
    app.button(key="watch_add_current").click().run()
    assert [s["code"] for s in store.stocks()] == ["000001"]
    app.text_input(key="watch_search").set_value("宁德").run()
    app.button(key="watch_add_search").click().run()
    assert len(store.stocks()) == 2
    app.radio(key="watch_group_mode").set_value("概念题材").run()
    app.session_state["result"] = {"stale": True}
    app.session_state["result_meta"] = ("000001", "双均线", {})
    app.button(key="watch_open_概念题材_锂电池_300750").click().run()
    assert app.text_input(key="symbol_input").value == "300750"
    assert "result" not in app.session_state
    assert not app.exception
    app.selectbox(key="watch_quick").select("000001").run()
    assert app.text_input(key="symbol_input").value == "000001"
    app.multiselect(key="watch_filter_概念题材").set_value(["锂电池"]).run()
    app.button(key="watch_remove_概念题材_锂电池_300750").click().run()
    assert [s["code"] for s in WatchlistStore(store.path).stocks()] == ["000001"]
    assert not app.exception
