"""Technical indicators and OHLC resampling for the workshop."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

PERIODS = ("day", "week", "month", "quarter")


def sma(values: list[float | None], window: int) -> list[float | None]:
    if window < 1:
        raise ValueError("window must be positive")
    result = []
    for index in range(len(values)):
        sample = values[max(0, index - window + 1):index + 1]
        result.append(round(sum(sample) / window, 3) if len(sample) == window and
                      all(value is not None for value in sample) else None)
    return result


def ema(values: list[float], window: int) -> list[float]:
    if window < 1:
        raise ValueError("window must be positive")
    if not values:
        return []
    weight = 2 / (window + 1)
    result = [values[0]]
    for value in values[1:]:
        result.append(value * weight + result[-1] * (1 - weight))
    return result


def macd(closes: list[float], fast: int = 12, slow: int = 26,
         signal: int = 9) -> tuple[list[float], list[float], list[float]]:
    if not closes:
        return [], [], []
    difference = [a - b for a, b in zip(ema(closes, fast), ema(closes, slow))]
    average = ema(difference, signal)
    histogram = [(d - a) * 2 for d, a in zip(difference, average)]
    return tuple([round(x, 4) for x in line] for line in (difference, average, histogram))


def _bucket(day: str, period: str) -> str:
    current = date.fromisoformat(day)
    if period == "week":
        return (current - timedelta(days=current.weekday())).isoformat()
    if period == "month":
        return current.strftime("%Y-%m")
    if period == "quarter":
        return f"{current.year}-Q{(current.month - 1) // 3 + 1}"
    return day


def resample(bars: list[dict[str, Any]], period: str) -> list[dict[str, Any]]:
    if period not in PERIODS or period == "day":
        return list(bars)
    output = []
    current_key = None
    aggregate = None
    for bar in bars:
        key = _bucket(bar["date"], period)
        if key != current_key:
            if aggregate is not None:
                output.append(aggregate)
            aggregate = {key: bar[key] for key in ("date", "open", "high", "low", "close", "volume")}
            current_key = key
        else:
            aggregate["date"] = bar["date"]
            aggregate["high"] = max(aggregate["high"], bar["high"])
            aggregate["low"] = min(aggregate["low"], bar["low"])
            aggregate["close"] = bar["close"]
            aggregate["volume"] += bar["volume"]
    if aggregate is not None:
        output.append(aggregate)
    return output


def enrich(bars: list[dict[str, Any]], period: str = "day") -> list[dict[str, Any]]:
    if not bars:
        return []
    closes = [bar["close"] for bar in bars]
    averages = {window: sma(closes, window) for window in (5, 10, 20, 60)}
    dif, dea, histogram = macd(closes)
    return [{"d": bar["date"], "o": round(bar["open"], 2), "h": round(bar["high"], 2),
             "l": round(bar["low"], 2), "c": round(bar["close"], 2), "v": bar["volume"],
             "ma5": averages[5][i], "ma10": averages[10][i], "ma20": averages[20][i],
             "ma60": averages[60][i], "dif": dif[i], "dea": dea[i], "macd": histogram[i]}
            for i, bar in enumerate(bars)]
