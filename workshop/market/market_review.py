"""First-party market snapshot calculations and public quote collection."""

from __future__ import annotations

import json
import math
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timedelta

LIMIT_TOLERANCE = 0.15
BROKEN_WINDOW = 2.0
SINA_CENTER = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData"


def limit_pct(code: str, name: str = "") -> float:
    code = str(code)
    if "ST" in (name or "").upper():
        return 5.0
    if code.startswith(("300", "301", "688")):
        return 20.0
    if code.startswith(("8", "4", "920")):
        return 30.0
    return 10.0


def classify(row: dict) -> str:
    change = float(row.get("chg") or 0)
    limit = limit_pct(row["code"], row.get("name", ""))
    if change >= limit - LIMIT_TOLERANCE:
        return "up"
    if change <= -(limit - LIMIT_TOLERANCE):
        return "dt"
    if change >= limit - BROKEN_WINDOW:
        return "zb"
    return ""


def fetch_market_rows(timeout: float = 12.0) -> list[dict]:
    rows = []
    seen = set()
    empty_pages = 0
    for page in range(1, 91):
        params = urllib.parse.urlencode({"page": page, "num": 100, "sort": "changepercent",
                                        "asc": 0, "node": "hs_a"})
        request = urllib.request.Request(f"{SINA_CENTER}?{params}",
                                         headers={"User-Agent": "Mozilla/5.0"})
        batch = None
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=timeout) as response:
                    batch = json.loads(response.read().decode("utf-8", "replace"))
                if batch:
                    break
            except Exception:
                if attempt < 2:
                    time.sleep(0.25 * (attempt + 1))
        if not batch:
            empty_pages += 1
            if empty_pages >= 2:
                break
            continue
        empty_pages = 0
        for source in batch:
            code = str(source.get("code", "")).strip()
            if not code or code in seen:
                continue
            seen.add(code)
            rows.append(normalize_quote(source))
    if not rows:
        raise RuntimeError("公开行情源未返回全市场数据")
    return rows


def normalize_quote(source: dict) -> dict:
    def number(key: str) -> float:
        try:
            value = float(source.get(key) or 0)
            return value if math.isfinite(value) else 0.0
        except (TypeError, ValueError):
            return 0.0
    return {"code": str(source.get("code", "")).strip(),
            "name": str(source.get("name", "")).strip(),
            "symbol": str(source.get("symbol", "")).strip(),
            "price": number("trade"), "pre_close": number("settlement"),
            "open": number("open"), "high": number("high"), "low": number("low"),
            "chg": number("changepercent"), "diff": number("pricechange"),
            "volume": number("volume"), "amount": number("amount"),
            "turnover": number("turnoverratio"), "float_cap": number("nmc") * 10000,
            "total_cap": number("mktcap") * 10000}


def _score(row: dict, max_board: int) -> dict:
    boards = int(row.get("boards") or 0)
    height = min(35, boards * 7)
    turnover = float(row.get("turnover") or 0)
    turnover_points = 8 if 5 <= turnover <= 15 else max(0, 8 - abs(turnover - 10) * 0.35)
    lead_points = 4 if boards == max_board and boards else 0
    grade = min(100, round(height + turnover_points + min(20, max(0, row["chg"])) * 2 + lead_points))
    label, tone = (("龙头 · 主攻", "up") if grade >= 80 else
                   ("强势 · 接力", "mild") if grade >= 60 else
                   ("跟风 · 观察", "flat") if grade >= 40 else ("薄弱 · 回避", "down"))
    parts = [{"k": "高度", "v": height, "max": 35, "note": row.get("daysText", "首板")},
             {"k": "封单", "v": 0, "max": 18, "note": "缺少实时封单字段"},
             {"k": "板型", "v": 0, "max": 14, "note": "缺少逐笔行情"},
             {"k": "换手", "v": round(turnover_points, 1), "max": 8,
              "note": f"{turnover:.2f}%"},
             {"k": "成功率", "v": 0, "max": 8, "note": "缺少当日盘中统计"},
             {"k": "板块", "v": 0, "max": 17, "note": "暂无来源"},
             {"k": "身位", "v": lead_points,
              "max": 4, "note": "与最高板并列" if boards == max_board and boards else ""}]
    return {"total": grade, "grade": label, "cls": tone, "parts": parts}


def _streak(code: str, name: str, change: float, bars: list[tuple]) -> tuple[int, int]:
    limit = limit_pct(code, name)
    values = [(row[4] / row[3] - 1) * 100 for row in bars if row[3] and row[4]]
    if change >= limit - 0.35:
        values.append(change)
    streak = 0
    for value in reversed(values):
        if value < limit - 0.35:
            break
        streak += 1
    return streak, sum(value >= limit - 0.35 for value in values[-10:])


def build_snapshot(rows: list[dict], day: str, bars_by_code: dict[str, list[tuple]]) -> dict:
    pools = {"up": [], "lb": [], "zb": [], "dt": []}
    for source in rows:
        if not source["name"] or source["price"] <= 0 or source["pre_close"] <= 0:
            continue
        row = dict(source)
        row["market"] = "沪市" if row["code"].startswith(("60", "68")) else "深市"
        streak, window = _streak(row["code"], row["name"], row["chg"],
                                 bars_by_code.get(row["code"], []))
        row.update(boards=streak, days=window,
                   daysText=f"{window}天{streak}板" if streak < window else
                   f"{streak}连板" if streak > 1 else "首板",
                   concepts=[], reason="", industry="", sealAmt=0, sealRatio=0,
                   boardType="", openNum=0, firstTime="--:--", sucRate=None,
                   latest=row["price"], preview=[])
        kind = classify(row)
        if kind:
            pools[kind].append(row)
    maximum = max((row["boards"] for row in pools["up"]), default=0)
    for row in pools["up"]:
        row["score"] = _score(row, maximum)
        row["sector"] = ""
        row["sectorN"] = 0
    pools["up"].sort(key=lambda row: (-row["score"]["total"], -row["chg"]))
    pools["lb"] = [row for row in pools["up"] if row["boards"] >= 2]
    leaders = pools["up"][:12]
    sectors = Counter(row.get("industry") or "" for row in pools["up"] if row.get("industry"))
    stats = {"date": day, "prevDate": "", "upCount": len(pools["up"]),
             "downCount": len(pools["dt"]), "zhaCount": len(pools["zb"]),
             "lianbanCount": len(pools["lb"]), "maxBoard": maximum,
             "prevMaxBoard": None, "yMaxBoard": None,
             "sealRate": round(100 * len(pools["up"]) /
                                max(1, len(pools["up"]) + len(pools["zb"])), 1),
             "brokenRate": round(100 * len(pools["zb"]) /
                                 max(1, len(pools["up"]) + len(pools["zb"])), 1),
             "scanned": len(rows), "sectors": [{"name": name, "n": count}
                                                   for name, count in sectors.most_common(16)]}
    for row in pools["zb"] + pools["dt"]:
        row.update(boards=0, days=0, daysText="—", concepts=[], reason="", score=None)
    ladder = []
    for board in range(maximum, 1, -1):
        members = [row for row in pools["up"] if row["boards"] == board]
        ladder.append({"board": board, "todayCount": len(members), "prevCount": 0,
                       "promoted": len(members), "delta": len(members), "gap": not members,
                       "list": [{"code": row["code"], "name": row["name"], "chg": row["chg"]}
                                for row in members]})
    hot = [{"code": row["code"], "name": row["name"], "rank": i + 1,
            "rise": row["chg"], "heat": round(row["amount"] / 1000000 + row["turnover"] * 100),
            "chgRank": 0, "title": "", "concepts": [], "board": row["daysText"]}
           for i, row in enumerate(sorted(pools["up"], key=lambda row: -row["amount"])[:40])]
    return {"ts": int(datetime.now().timestamp() * 1000), "stats": stats, "leaders": leaders,
            "ladder": ladder, "hot": hot, "pools": pools, "compare": {}, "chongci": [],
            "drawdown": [], "stale": False, "source": "公开行情 · 行情快照"}


def mood_score(doc: dict) -> float | None:
    stats = doc.get("stats") or {}
    total = int(stats.get("upCount") or 0) + int(stats.get("downCount") or 0)
    if total == 0:
        return None
    breadth = 100 * int(stats.get("upCount") or 0) / total
    promotion = (doc.get("compare") or {}).get("promotionRate")
    promotion = 50 if promotion is None else float(promotion)
    height = min(100, 20 * int(stats.get("maxBoard") or 0))
    inputs = (breadth, float(stats.get("sealRate") or 0),
              100 - float(stats.get("brokenRate") or 0), promotion, height)
    weights = (0.26, 0.24, 0.18, 0.20, 0.12)
    return round(sum(max(0, min(100, value)) * weight
                     for value, weight in zip(inputs, weights)), 1)
