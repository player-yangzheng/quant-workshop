from __future__ import annotations

from pathlib import Path
import re

import pandas as pd


DATA_DIR = Path(__file__).resolve().parents[1] / "data" / "prices"
RENAME = {
    "日期": "date", "时间": "date", "date": "date", "Date": "date",
    "开盘": "open", "open": "open", "Open": "open",
    "最高": "high", "high": "high", "High": "high",
    "最低": "low", "low": "low", "Low": "low",
    "收盘": "close", "close": "close", "Close": "close",
    "成交量": "volume", "volume": "volume", "Volume": "volume",
}


def normalize_bars(frame: pd.DataFrame) -> pd.DataFrame:
    frame = frame.rename(columns={key: value for key, value in RENAME.items() if key in frame.columns}).copy()
    required = ["date", "open", "high", "low", "close"]
    missing = [name for name in required if name not in frame.columns]
    if missing:
        raise ValueError(f"行情缺少必要字段：{', '.join(missing)}。CSV 至少需要 date/open/high/low/close。")
    if "volume" not in frame:
        # Volume is optional for uploaded OHLC files; 1 is a tradable sentinel.
        frame["volume"] = 1.0
    frame["date"] = pd.to_datetime(frame["date"], errors="coerce").dt.tz_localize(None).dt.normalize()
    for name in ["open", "high", "low", "close", "volume"]:
        frame[name] = pd.to_numeric(frame[name].astype(str).str.replace(",", "", regex=False), errors="coerce")
    frame = frame.dropna(subset=["date", "open", "high", "low", "close"])
    frame = frame[(frame[["open", "high", "low", "close"]] > 0).all(axis=1)]
    frame = frame.sort_values("date").drop_duplicates("date", keep="last")
    if frame.empty:
        raise ValueError("没有可用的有效行情记录。")
    if (frame["high"] < frame[["open", "low", "close"]].max(axis=1)).any() or (
        frame["low"] > frame[["open", "high", "close"]].min(axis=1)
    ).any():
        raise ValueError("行情中存在不合理的最高价/最低价记录。")
    return frame[required + ["volume"]].reset_index(drop=True)


def cache_path(symbol: str, adjust: str = "qfq") -> Path:
    if not re.fullmatch(r"\d{6}", symbol):
        raise ValueError("A 股代码请填 6 位数字。")
    if adjust not in {"qfq", "hfq", ""}:
        raise ValueError("不支持的复权方式。")
    suffix = {"qfq": "qfq", "hfq": "hfq", "": "raw"}.get(adjust, "qfq")
    return DATA_DIR / f"{symbol}_{suffix}.parquet"


def load_cache(symbol: str, adjust: str = "qfq") -> pd.DataFrame | None:
    path = cache_path(symbol, adjust)
    if not path.exists():
        return None
    return normalize_bars(pd.read_parquet(path))


def save_cache(symbol: str, frame: pd.DataFrame, adjust: str = "qfq") -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    path = cache_path(symbol, adjust)
    normalize_bars(frame).to_parquet(path, index=False)
    return path


def fetch_akshare_daily(symbol: str, start: str, end: str, adjust: str = "qfq") -> pd.DataFrame:
    if not re.fullmatch(r"\d{6}", symbol):
        raise ValueError("A 股代码请填 6 位数字，例如 600519。")
    import akshare as ak

    try:
        frame = ak.stock_zh_a_hist_em(symbol=symbol, period="daily", start_date=start, end_date=end, adjust=adjust)
        if frame is None or frame.empty:
            raise ValueError("东方财富返回空数据")
        # Eastmoney reports lots, while Sina reports shares.
        frame = normalize_bars(frame)
        frame["volume"] *= 100
        source = "东方财富 / AKShare"
    except Exception as first_error:
        try:
            if symbol.startswith(("4", "8", "920")):
                raise ValueError("新浪备用接口不支持北交所")
            prefix = "sh" if symbol.startswith(("5", "6", "9")) else "sz"
            frame = ak.stock_zh_a_hist_sina(symbol=f"{prefix}{symbol}", start_date=start, end_date=end, adjust=adjust)
            frame = normalize_bars(frame)
            source = "新浪 / AKShare"
        except Exception as second_error:
            raise RuntimeError(f"AKShare 行情接口请求失败：{first_error}; 备用接口失败：{second_error}") from second_error
    if frame is None or frame.empty:
        raise RuntimeError("行情源返回空数据，请检查代码、日期，或稍后重试。")
    frame = normalize_bars(frame)
    frame.attrs["source"] = source
    return frame


def merge_bars(old: pd.DataFrame | None, new: pd.DataFrame) -> pd.DataFrame:
    frames = [item for item in (old, new) if item is not None and not item.empty]
    if not frames:
        raise ValueError("没有行情可以保存。")
    return normalize_bars(pd.concat(frames, ignore_index=True))
