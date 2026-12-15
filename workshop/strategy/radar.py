"""Cross-sector discovery from completed limit-up and strong-stock pools."""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import math
import re
from threading import Lock
import time

import requests
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse

from .. import briefs
from ..market import feeds
from . import trend
from . import rotation as history

CACHE = {}
LOCK = Lock()
POOL_URL = 'https://push2ex.eastmoney.com/getTopic{}Pool'
EXCLUDE = re.compile(r'^(?:S?\*?ST|SST|退|N|C)|退市|退$', re.I)
CODE = re.compile(r'(?:00|30|60|68|43|8[0-9]|92)[0-9]{4}')


def eligible(row):
    return bool(CODE.fullmatch(row['code']) and row['name'] and not EXCLUDE.search(row['name'])
                and row['sector'] not in ('', '-', '--', '其他', '未知'))


def normalize(raw):
    unique = {}
    for item in raw:
        try:
            row = dict(code=str(item['c']),name=str(item['n'] or '').strip(),
                       sector=str(item.get('hybk') or '').strip(), change=float(item['zdp']),
                       price=float(item['p'])/1000, amount=float(item['amount']),
                       streak=int(item.get('lbc') or 0))
            if not all(math.isfinite(row[k]) and row[k]>0 for k in ('price','amount')):
                continue
            if eligible(row) and math.isfinite(row['change']):
                unique.setdefault(row['code'],row)
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
            continue
    return list(unique.values())


def matches(row, bars, day):
    prices = [b for b in bars if b['date']<=day]
    if len(prices)<2 or prices[-1]['date']!=day:
        return False
    close = prices[-1]['close']
    change = 100*(close/prices[-2]['close']-1)
    return abs(close-row['price'])<=0.021 and abs(change-row['change'])<=0.25


def pool(day, kind, now):
    def request(order):
        result = requests.get(POOL_URL.format(kind),
            params=dict(ut='7eea3edcaed734bea9cbfc24409ed989', dpt='wz.ztzt',
                        Pageindex=0,pagesize=400,sort=order,
                        date=day.replace('-','')), headers={'Referer':'https://quote.eastmoney.com/'},
            timeout=(3,6))
        result.raise_for_status()
        data=result.json()['data']
        return int(data['tc']), data['pool']

    def fetch():
        target, raw = request('fbt:asc' if kind=='ZT' else 'zdp:desc')
        combined = {str(row['c']):row for row in raw}
        # An upstream page sometimes contains duplicates, especially on historical dates.
        for order in ('amount:desc','lbt:desc','fund:desc'):
            if len(combined)>=target:
                break
            try:
                total, more = request(order)
            except (requests.RequestException,ValueError,KeyError,TypeError):
                break
            if total!=target:
                break
            for row in more:
                combined.setdefault(str(row['c']),row)
        if not target or len(combined)>target or len(combined)<target*.80:
            raise ValueError('板块池覆盖不足')
        return [dict(entries=normalize(combined.values()), total=target, received=len(combined))]

    # qdate can refer to the latest quote even for a historical pool.
    batch = feeds.cached('sector-pool-'+kind+'-'+day, 300 if day==str(now.date()) else 86400, fetch)
    if not batch['rows']:
        return [], []
    meta = batch['rows'][0]
    warnings = []
    label = '涨停池' if kind=='ZT' else '强势股池'
    if batch['stale']:
        warnings.append(day+' '+label+'使用已核对缓存')
    if meta['received'] < meta['total']:
        warnings.append(f"{day} {label}去重后取得 {meta['received']}/{meta['total']} 只，热度可能低估。")
    rows = meta['entries']
    # Verify the requested day using two distinct closes and returns.
    checked = 0
    for r in rows[:4]:
        bars, _, _ = trend.prices(r['code'],now,now,False,lambda:({},[]))
        if matches(r,bars,day):
            checked += 1
        if checked == 2:
            return rows, warnings
    return [], []


def ranking(days, daily):
    """All industries in this window, whether or not they pass the shortlist filter."""
    by_sector = defaultdict(lambda: [dict() for _ in days])
    for i, day in enumerate(days):
        for r in daily[day]:
            if eligible(r):
                by_sector[r['sector']][i][r['code']] = r['name']
    rows = []
    for name, groups in by_sector.items():
        counts = [len(g) for g in groups]
        active = sum(v>0 for v in counts)
        breadth = len(set().union(*groups))
        weight = sum((i+1)*v for i,v in enumerate(counts))
        reasons = []
        if not counts[-1]:
            reasons.append('末日没有涨停')
        if active<2:
            reasons.append('仅一天有涨停')
        if breadth<2:
            reasons.append('只涉及一只股票')
        rows.append(dict(name=name,counts=counts,active=active,breadth=breadth,
                         weight=weight,score=weight+2*active+breadth,excluded=reasons,
                         members=groups[-1], prior=groups[-2]))
    rows.sort(key=lambda s:(-s['score'],-s['active'],-s['counts'][-1],s['name']))
    mean = sum(r['score'] for r in rows)/len(rows) if rows else 0
    passed=0
    for i,r in enumerate(rows,1):
        r['rank']=i
        r['relative']=round(r['score']/mean,4)
        if not r['excluded']:
            passed+=1
            r['position']=passed
    return rows


def frame(days, daily, width):
    rows = ranking(days[-width:],daily)
    previous = None
    if len(days)>width:
        previous = {r['name']:r for r in ranking(days[-width-1:-1],daily)}
    for r in rows:
        before = previous.get(r['name'],{}) if previous is not None else {}
        r['previousScore']=before.get('score',0) if previous is not None else None
        r['previousRank']=before.get('rank')
        r['delta']=r['score']-r['previousScore'] if previous is not None else None
        r['changes']=[r[k]-before.get(k,0) for k in ('weight','active','breadth')] if previous is not None else []
    return dict(days=days[-width:],date=days[-1],rows=rows,
                mean=round(sum(r['score'] for r in rows)/len(rows),2) if rows else None)


def rank(days, daily, strong, limit=3):
    latest = daily[days[-1]]
    appearances=Counter()
    for day in days:
        appearances.update({r['code'] for r in daily[day] if eligible(r)})
    sectors = [r for r in ranking(days,daily) if not r['excluded']]
    sealed = {x['code'] for x in latest}
    seen, groups = set(), []
    for sector in sectors:
        by_code = {}
        for row in latest+strong:
            code=row['code']
            if code in seen or row['sector']!=sector['name'] or not eligible(row) or row['change']<=0:
                continue
            by_code.setdefault(code,dict(**row, appearances=appearances[code], sealed=code in sealed))
        # Use both pools so a sector full of limit-ups does not hide its liquid runners-up.
        leaders = sorted((x for x in by_code.values() if x['sealed']),
                         key=lambda x:(-x['appearances'],-x['streak'],-x['amount'],x['code']))
        runners = sorted((x for x in by_code.values() if not x['sealed']),
                         key=lambda x:(-x['appearances'],-x['change'],-x['amount'],x['code']))
        front = (leaders[:3] + runners[:3] + leaders[3:] + runners[3:])[:6]
        if not front:
            continue
        seen.update(r['code'] for r in front)
        groups.append(dict(**sector, rows=front, available=len(by_code)))
        if len(groups)==limit:
            break
    return groups


def inspect_stock(row, day, now, samples):
    try:
        bars, _, _ = trend.prices(row['code'],now,now,False,samples)
        if len(bars)<159 or bars[-1]['date']!=day or not matches(row,bars,day):
            return None
        result = trend.analyze(bars,15,True,[],set())
        _, filings, state = trend.notices(row['code'])
        proof = trend.evidence(row['code'],row['name'],briefs.clock(),filings,[])
        if any(r['effect']=='风险拦截' for r in proof):
            return dict(code=row['code'], blocked=True)
        stats = result['validation']
        checks = [x[0] for x in result['checks'] if x[1]]
        gap = (result['close']/result['averages']['10']-1)*100
        buy = result['flat']=='买入' and not row['sealed'] and state!='公告源暂不可用'
        reason = result['entryReason']
        if gap>result['params'][1]:
            reason = f"高出 10 日线 {gap:.2f}%，超过 {result['params'][1]}% 的偏离上限。"
        elif gap<0:
            reason = '收盘低于 10 日线，等待重新站稳。'
        if row['sealed']:
            reason = '收盘涨停，暂不追板。'+reason
        if state=='公告源暂不可用':
            reason = '公告未核对，暂列观察。'+reason
        return dict(**row, buy=buy, reason=reason, checks=checks, gap=round(gap,2),
                    notice=state, proof=proof[:2], trials=stats['count'],wins=stats['wins'],
                    rate=stats['rate'], net=stats['net'], draw=stats['draw'],
                    trend=result['checks'][0][1], rising=result['checks'][1][1],
                    fallback=result['fallback'], params=result['params'])
    except (ValueError,KeyError,IndexError,TypeError,OSError,ArithmeticError):
        return None


def shortlist(items):
    # Validation statistics are shown only, never used to choose today's winner.
    valid=[r for r in items if r and not r.get('blocked')]
    valid.sort(key=lambda r:(not r['buy'], r['notice']=='公告源暂不可用',
                 not r['trend'],not r['rising'],-len(r['checks']),abs(r['gap']),
                 -r['appearances'],-r['amount'],r['code']))
    return valid[:3]


def comparison(picks):
    if not picks:
        return ''
    first = picks[0]
    if len(picks)==1:
        return '本板块只有这一只通过数据和风险检查。'
    second = picks[1]
    if first['buy'] and not second['buy']:
        return f"与{second['name']}相比，它满足全部买入条件，且没有封在涨停价。"
    criteria = [
        (first['notice']!='公告源暂不可用' and second['notice']=='公告源暂不可用','公告源可核对'),
        (first['trend']!=second['trend'],'均线已形成多头排列'),
        (first['rising']!=second['rising'],'20 日均线向上'),
        (len(first['checks'])!=len(second['checks']),'通过的技术条件更多'),
        (abs(first['gap'])!=abs(second['gap']),'收盘更接近 10 日线'),
        (first['appearances']!=second['appearances'],'近期涨停次数更多'),
        (first['amount']!=second['amount'],'当日成交额更高')]
    for differs, why in criteria:
        if differs:
            return f"排在{second['name']}之前，因为{why}。"
    return '关键条件相同，按代码顺序列出。'


def expected(now):
    day=now.date() if now.hour>=15 else now.date()-timedelta(days=1)
    while day.weekday()>=5:
        day-=timedelta(days=1)
    return str(day)


def compute(window, samples, now, limit=3):
    latest = expected(now)
    index=feeds.index_history('000300')
    dates=[x['date'] for x in index['rows'] if x['date']<=latest][-window:]
    if len(dates)<window or dates[-1]!=latest:
        raise ValueError('最近工作日的指数日线尚未更新，暂不生成新名单。节假日也可能出现此提示。')
    with ThreadPoolExecutor(max_workers=4) as workers:
        jobs = {day:workers.submit(pool,day,'ZT',now) for day in dates}
        strength = workers.submit(pool,latest,'QS',now)
        daily, warnings = {}, []
        for day,job in jobs.items():
            rows, cache = job.result()
            if not rows:
                raise ValueError(day+' 涨停池缺失或日线核对未通过，本次无法比较连续热度。')
            warnings.extend(cache)
            daily[day]=rows
        strong,cached=strength.result()
        if not strong:
            warnings.append('强势股池不可用，本次仅比较涨停池，全部列为观察。')
        warnings.extend(cached)
        sectors=rank(dates,daily,strong,limit)
        current=frame(dates,daily,window)
        batch = samples()
        jobs={r['code']:workers.submit(inspect_stock,r,latest,now,lambda:batch)
              for sector in sectors for r in sector['rows']}
        for sector in sectors:
            items=[jobs[r['code']].result() for r in sector.pop('rows')]
            sector.update(studied=len(items), missing=items.count(None),
                blocked=sum(bool(r and r.get('blocked')) for r in items), picks=shortlist(items))
            sector['comparison']=comparison(sector['picks'])
    return dict(days=dates, date=latest, asOf=briefs.clock().strftime(briefs.FMT),
                warnings=warnings, universe=len({r['code'] for r in daily[latest]+strong}),
                checked=len(jobs), sectors=sectors, window=window, limit=limit, current=current)


def scan(window, samples, refresh=False, limit=3):
    with LOCK:
        now=briefs.clock()
        data, stamp=CACHE.get((window,limit),(None,0))
        if data and data['date']==expected(now) and time.monotonic()-stamp<(30 if refresh else 300):
            return data
        result=compute(window,samples,now,limit)
        CACHE[window,limit]=result,time.monotonic()
        return result


HISTORY = {}
HISTORY_LOCK = Lock()


def roll(days, daily, width):
    # Work backwards from the anchor. Never bridge a missing session.
    contiguous=[]
    for day in reversed(days):
        if not daily.get(day):
            break
        contiguous.append(day)
    contiguous.reverse()
    start = width+1 if len(contiguous)>width else width
    return [frame(contiguous[:n],daily,width) for n in range(start,len(contiguous)+1)]


def rotation(width):
    with HISTORY_LOCK:
        now = briefs.clock()
        end = expected(now)
        cached,stamp=HISTORY.get(width,(None,0))
        if cached and cached['end']==end and time.monotonic()-stamp<300:
            return cached
        days=[x['date'] for x in feeds.index_history('000300')['rows'] if x['date']<=end][-15:]
        if not days or days[-1]!=end:
            raise ValueError('指数交易日未更新。')
        daily, messages={},{}
        with ThreadPoolExecutor(max_workers=4) as workers:
            jobs={day:workers.submit(pool,day,'ZT',now) for day in reversed(days)}
            for day,job in jobs.items():
                try:
                    rows,warnings=job.result()
                except (OSError, ValueError, KeyError, TypeError, IndexError, requests.RequestException):
                    rows,warnings=[],[]
                if not rows:
                    for future in jobs.values():
                        future.cancel()
                    break
                daily[day]=rows
                messages[day]=warnings
        frames=roll(days,daily,width)
        if not frames:
            raise ValueError('历史涨停池不足，仅展示当期排行。')
        result=dict(end=end,frames=frames,coverage=messages,available=len(daily),
                    gap=len(daily)<len(days),
                    cycles=history.cycles(sorted(daily),daily,width,now))
        HISTORY[width]=result,time.monotonic()
        return result


async def review(data):
    """Bounded cross-check of public materials for this exact candidate set."""
    leads=[s['picks'][0] for s in data['sectors'] if s['picks']]
    def collect():
        with ThreadPoolExecutor(max_workers=3) as workers:
            batches=list(workers.map(lambda r:trend.company_news(r['code'])[1],leads))
        items=[]
        for lead, articles in zip(leads,batches):
            matched=trend.evidence(lead['code'],lead['name'],briefs.clock(),[],articles)
            for row in lead['proof']+matched[:4]:
                items.append(dict(id=len(items)+1, text=lead['name']+' · '+row['text'],
                    links=[row],label='传闻待核实' if briefs.RUMOR.search(row['text']) else '公开材料'))
        return items
    items=await run_in_threadpool(collect)
    if not items:
        return dict(groups=[],model='没有可核对的公司材料，未请求模型。',items=[])
    groups,model=await briefs.digest(items)
    return dict(groups=groups,model=model,items=items)


async def endpoint(request,samples):
    if not briefs.local_post(request):
        return JSONResponse({'error':'仅允许本机工坊页面使用。'},403)
    try:
        cfg=await request.json()
        window=cfg.get('window') if isinstance(cfg,dict) else None
        if type(window) is not int or window not in (3,5):
            raise ValueError('请选择最近 3 或 5 个交易日。')
        limit=cfg.get('limit',3)
        if type(limit) is not int or limit not in (3,5,8):
            raise ValueError('精选数量仅支持 3、5、8。')
        if cfg.get('history') is True:
            result=await run_in_threadpool(rotation,window)
            try:
                articles=await run_in_threadpool(history.related,result['end'])
            except (OSError, ValueError, KeyError, TypeError, IndexError, requests.RequestException):
                articles=[]
            return JSONResponse(dict(**result,articles=articles),headers={'Cache-Control':'no-store'})
        data=await run_in_threadpool(scan,window,samples,cfg.get('refresh') is True,limit)
        if cfg.get('review') is True:
            data=dict(**data, review=await review(data))
        return JSONResponse(data, headers={'Cache-Control':'no-store'})
    except ValueError as exc:
        return JSONResponse({'error':str(exc)},422)
    except (OSError,KeyError,TypeError,IndexError,requests.RequestException):
        return JSONResponse({'error':'暂时无法完成市场扫描，请稍后重试。'},503)
