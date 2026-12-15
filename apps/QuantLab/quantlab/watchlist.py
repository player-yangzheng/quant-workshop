"""Persistent watchlist and current industry/theme metadata from public sources."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import sqlite3

import requests


DB_PATH = Path(__file__).resolve().parents[1] / "data" / "watchlist.sqlite3"
CLASSIFICATION_SOURCE = "东方财富 · 行业 / 精选概念"
CLASSIFICATION_TTL = timedelta(days=30)


def validate_code(code: str) -> str:
    code = code.strip()
    if not re.fullmatch(r"(?:00\d{4}|30\d{4}|60\d{4}|68\d{4}|[48]\d{5}|920\d{3})", code):
        raise ValueError("请输入沪深北 A 股的 6 位股票代码。")
    return code


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class WatchlistStore:
    def __init__(self, path: Path = DB_PATH):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS watchlist (code TEXT PRIMARY KEY, added_at TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS directory (code TEXT PRIMARY KEY, name TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS profiles (
                    code TEXT PRIMARY KEY, name TEXT NOT NULL, industry TEXT NOT NULL,
                    themes TEXT NOT NULL, reasons TEXT NOT NULL, fetched_at TEXT NOT NULL, source TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            """)

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def add(self, code: str) -> None:
        code = validate_code(code)
        with self.connect() as db:
            db.execute("INSERT OR IGNORE INTO watchlist VALUES (?, ?)", (code, _now()))

    def remove(self, code: str) -> None:
        with self.connect() as db:
            db.execute("DELETE FROM watchlist WHERE code = ?", (code,))

    def profile(self, code: str) -> dict | None:
        with self.connect() as db:
            row = db.execute("SELECT * FROM profiles WHERE code = ?", (code,)).fetchone()
        if row is None:
            return None
        result = dict(row)
        for field in ("themes", "reasons"):
            result[field] = json.loads(result[field])
        return result

    def save_profile(self, profile: dict) -> None:
        code = validate_code(profile["code"])
        with self.connect() as db:
            db.execute(
                "INSERT OR REPLACE INTO profiles VALUES (?, ?, ?, ?, ?, ?, ?)",
                (code, profile["name"], profile["industry"], json.dumps(profile["themes"], ensure_ascii=False),
                 json.dumps(profile["reasons"], ensure_ascii=False), profile["fetched_at"], profile["source"]),
            )

    def stocks(self) -> list[dict]:
        with self.connect() as db:
            rows = db.execute("""
                SELECT w.code, w.added_at, COALESCE(NULLIF(p.name, ''), d.name, w.code) AS name,
                    COALESCE(p.industry, '') AS industry, COALESCE(p.themes, '[]') AS themes,
                    COALESCE(p.reasons, '{}') AS reasons, p.fetched_at, p.source
                FROM watchlist w LEFT JOIN profiles p ON w.code=p.code
                    LEFT JOIN directory d ON w.code=d.code ORDER BY w.added_at, w.code
            """).fetchall()
        return [dict(row) | {"themes": json.loads(row["themes"]), "reasons": json.loads(row["reasons"])} for row in rows]

    def search(self, query: str, limit: int = 30) -> list[dict]:
        # Escape wildcard characters; searches are literal partial names/codes.
        query = query.strip().replace(" ", "").replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        if not query:
            return []
        with self.connect() as db:
            rows = db.execute(r"""
                SELECT code, name FROM directory
                WHERE code LIKE ? ESCAPE '\' OR REPLACE(name, ' ', '') LIKE ? ESCAPE '\'
                ORDER BY CASE WHEN code = ? THEN 0 ELSE 1 END, code LIMIT ?
            """, (query + "%", "%" + query + "%", query, limit)).fetchall()
        return [dict(row) for row in rows]

    def directory_info(self) -> tuple[int, str]:
        with self.connect() as db:
            count = db.execute("SELECT COUNT(*) FROM directory").fetchone()[0]
            row = db.execute("SELECT value FROM metadata WHERE key='directory_updated'").fetchone()
        return count, row[0] if row else ""

    def replace_directory(self, records: list[dict]) -> int:
        valid = {}
        for row in records:
            code, name = str(row.get("code", "")).zfill(6), str(row.get("name", "")).strip()
            try:
                validate_code(code)
            except ValueError:
                continue
            if name and name != "nan":
                valid[code] = name
        if not valid:
            raise ValueError("股票目录为空，保留原有本地搜索库。")
        with self.connect() as db:
            db.execute("DELETE FROM directory")
            db.executemany("INSERT INTO directory VALUES (?, ?)", valid.items())
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('directory_updated', ?)", (_now(),))
        return len(valid)


def parse_classification(code: str, rows: list[dict]) -> dict:
    rows = [row for row in rows if str(row.get("SECURITY_CODE")) == code]
    if not rows:
        raise ValueError(f"{code} 暂无分类数据；请检查股票代码或稍后刷新。")
    industries = [r for r in rows if r.get("BOARD_TYPE") == "行业" and r.get("BOARD_NAME")]
    # Use the broadest industry level. Region, index membership and trading attributes are excluded.
    industries.sort(key=lambda r: (int(r.get("BOARD_LEVEL") or 99), int(r.get("BOARD_RANK") or 999)))
    themes = sorted({r["BOARD_NAME"] for r in rows if str(r.get("IS_PRECISE")) == "1" and r.get("BOARD_NAME")})
    reasons = {r["BOARD_NAME"]: r["SELECTED_BOARD_REASON"] for r in rows
               if r.get("BOARD_NAME") in themes and r.get("SELECTED_BOARD_REASON")}
    return {
        "code": code, "name": next((r["SECURITY_NAME_ABBR"] for r in rows if r.get("SECURITY_NAME_ABBR")), code),
        "industry": industries[0]["BOARD_NAME"] if industries else "", "themes": themes, "reasons": reasons,
        "fetched_at": _now(), "source": CLASSIFICATION_SOURCE,
    }


def fetch_classification(code: str) -> dict:
    code = validate_code(code)
    exchange = "BJ" if code.startswith(("4", "8", "920")) else "SH" if code.startswith("6") else "SZ"
    params = {
        "reportName": "RPT_F10_CORETHEME_BOARDTYPE", "columns": "ALL",
        "filter": f'(SECUCODE="{code}.{exchange}")', "pageNumber": 1, "pageSize": 100,
        "sortColumns": "BOARD_RANK", "sortTypes": "1", "source": "HSF10", "client": "PC",
    }
    rows = []
    with requests.Session() as session:
        session.headers.update({"User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/"})
        for page in range(1, 21):
            params["pageNumber"] = page
            response = session.get("https://datacenter-web.eastmoney.com/api/data/v1/get", params=params, timeout=(5, 12))
            response.raise_for_status()
            payload = response.json()
            result = payload.get("result") or {}
            if payload.get("success") is not True or not isinstance(result.get("data"), list):
                raise ValueError(f"{code} 分类接口未返回有效数据。")
            rows.extend(result["data"])
            if page >= int(result.get("pages") or 1):
                return parse_classification(code, rows)
    raise ValueError("分类返回页数异常，本次未覆盖已有分类。")


def refresh_classification(store: WatchlistStore, code: str, force: bool = False) -> dict:
    cached = store.profile(code)
    if cached and not force and datetime.now(timezone.utc) - datetime.fromisoformat(cached["fetched_at"]) < CLASSIFICATION_TTL:
        return cached
    # Only write a fully fetched profile: a request failure never erases cached metadata.
    profile = fetch_classification(code)
    store.save_profile(profile)
    return profile


def update_directory(store: WatchlistStore) -> int:
    import akshare as ak

    records = ak.stock_info_a_code_name().to_dict("records")
    return store.replace_directory(records)


def group_stocks(stocks: list[dict], mode: str) -> dict[str, list[dict]]:
    groups: dict[str, list[dict]] = {}
    for stock in stocks:
        labels = (stock["themes"] or ["暂无概念" if stock.get("fetched_at") else "待分类"]) if mode == "概念题材" else [stock["industry"] or "待分类"]
        for label in dict.fromkeys(labels):
            groups.setdefault(label, []).append(stock)
    return dict(sorted(groups.items(), key=lambda item: (item[0] in {"待分类", "暂无概念"}, -len(item[1]), item[0])))
