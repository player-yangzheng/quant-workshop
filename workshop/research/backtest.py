"""Historical event study, with a non-overlapping normalized path."""
import math
from datetime import date
import numpy as np
import pandas as pd
from ..market import market_math as indicators
from .factors import calculate, needs


def metric(panel, key, days, limit):
    c, o, h, l, v = (panel[k] for k in 'COHLV')
    if key.startswith('alpha'):
        i = int(key[5:])
        if not 1 <= i <= 101:
            raise ValueError('无此因子')
        if needs(i):
            raise ValueError('缺少历史字段：'+'、'.join(needs(i)))
        return calculate(i, panel)
    if key in ('over', 'under'):
        d = c.diff()
        total = d.abs().rolling(days).sum()
        return (100*d.clip(lower=0).rolling(days).sum()/total).mask(total == 0, 50)
    if key == 'fall':
        return 100*c.pct_change(days, fill_method=None)
    if key == 'volume':
        return v/v.shift().rolling(days).mean()
    if key in ('break','seal'):
        # Approximation only, since adjusted bars do not contain official daily caps.
        cap = (np.floor(c.shift()*(100+limit)+.500001))/100
        touched = h.ge(cap-.001)
        closed = c.ge(cap-.001)
        return (touched & (closed if key == 'seal' else ~closed)).astype(float).where(cap.notna() & h.notna())
    raise ValueError('暂不支持这个指标')


def history(frame, flags, hold, cost):
    """Signal at close i, next available open j, close no earlier than j+1."""
    if hold < 1:
        raise ValueError('结束日须晚于起算日')
    curve, events = [], []
    value = peak = 1.
    start = end = -1
    skipped = 0
    first = frame.close.iloc[0]
    for i, bar in enumerate(frame.itertuples()):
        if i == start:
            entry = bar.open
            base = value
        if start <= i <= end and start >= 0:
            value = base*bar.close/entry
            if i == end:
                value *= 1-cost/10000
                events[-1].update(end=bar.Index, change=round((value/base-1)*100,4))
        peak = max(peak, value)
        curve.append([bar.Index, round((value-1)*100,4),round((bar.close/first-1)*100,4),
                      round((value/peak-1)*100,4),round(bar.close,4),
                      None if pd.isna(bar.score) else round(bar.score,6)])
        if not flags.iloc[i] or i < end:
            continue
        j, k = i+1, i+1+hold
        if k >= len(frame) or frame.high.iloc[j] == frame.low.iloc[j]:
            skipped += 1
            continue
        while k < len(frame) and frame.high.iloc[k] == frame.low.iloc[k]:
            k += 1
        if k == len(frame):
            skipped += 1
            continue
        start, end = j, k
        events.append(dict(signal=bar.Index,start=frame.index[j],score=round(bar.score,6)))
    return dict(curve=curve,events=events, skipped=skipped,
                valid=int(frame.score.notna().sum()), matches=int(flags.sum()))


def study(samples, cfg):
    code = cfg['code']
    if code not in samples:
        raise ValueError('日线样本不可用')
    days, hold = int(cfg['days']), int(cfg['hold'])
    limit, cost, threshold = map(float, (cfg['limit'], cfg['cost'], cfg['threshold']))
    if not (2 <= days <= 250 and 1 <= hold <= 120 and 1 <= limit <= 40 and
            0 <= cost <= 500 and math.isfinite(threshold) and cfg['side'] in ['le','ge']):
        raise ValueError('请检查周期、方向、阈值和成本')
    begin, finish = [date.fromisoformat(cfg[k]).isoformat() for k in ['begin','finish']]
    if begin > finish:
        raise ValueError('开始日期不能晚于结束日期')
    data = {k:v.loc[:finish] for k,v in samples.items()}
    panel = {k:pd.concat({name:df[col] for name,df in data.items()}, axis=1).sort_index()
             for k,col in zip('OCHLV',['open','close','high','low','volume'])}
    panel['R'] = panel['C'].pct_change(fill_method=None)
    key = cfg['key']
    scores = metric(panel, key, days, limit)[code].replace([np.inf,-np.inf],np.nan)
    frame = data[code].assign(score=scores).loc[begin:]
    if len(frame)<3:
        raise ValueError('所选区间不足三个有效交易日')
    if key in ['break','seal']:
        flags = frame.score.eq(1)
    else:
        flags = frame.score.ge(threshold) if cfg['side']=='ge' else frame.score.le(threshold)
    result = history(frame, flags, hold, cost)
    divisor = 100 if samples[code].attrs.get('shares') else 1
    bars = [dict(date=r.Index, open=r.open, high=r.high, low=r.low, close=r.close,
                 volume=r.volume/divisor) for r in data[code].itertuples()]
    result['bars'] = [r for r in indicators.enrich(bars) if r['d']>=begin]
    return result
