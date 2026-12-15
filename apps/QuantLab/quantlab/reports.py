"""Local, inspectable snapshots of each backtest and its input prices."""
from dataclasses import asdict
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path

import pandas as pd

RUNS_DIR = Path(__file__).resolve().parents[1] / "data" / "runs"


def save_run(result: dict, symbol: str, strategy: str, params: dict, costs, settings: dict) -> Path:
    path = RUNS_DIR / f"{datetime.now():%Y%m%d_%H%M%S_%f}_{symbol}"
    path.mkdir(parents=True, exist_ok=False)
    for name in ("bars", "curve", "trades", "fills"):
        result[name].to_parquet(path / f"{name}.parquet", index=False)
    metrics = {key: value if math.isfinite(value) else None for key, value in result["metrics"].items()}
    meta = {"version": 1, "symbol": symbol, "strategy": strategy, "params": params,
            "costs": asdict(costs), "settings": settings, "metrics": metrics,
            "bars_sha256": hashlib.sha256((path / "bars.parquet").read_bytes()).hexdigest()}
    (path / "settings.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def load_run(path: Path) -> tuple[dict, dict]:
    meta = json.loads((path / "settings.json").read_text(encoding="utf-8"))
    result = {name: pd.read_parquet(path / f"{name}.parquet") for name in ("bars", "curve", "trades", "fills")}
    result["metrics"] = {key: value if value is not None else float("inf") for key, value in meta["metrics"].items()}
    return result, meta
