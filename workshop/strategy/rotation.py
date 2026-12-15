"""Separate the historical screen from all observations after its cut-off."""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from .. import briefs
from ..market import feeds
from . import trend


def longest(flags):
    count = best = 0
    for value in flags:
        count = count+1 if value else 0
        best = max(best, count)
    return best


def former(days, daily):
    """Equal weight per session, even when hundreds of stocks hit their limits."""
    groups = defaultdict(lambda: defaultdict(dict))
    totals = {}
    for d in days:
        totals[d] = len({r['code'] for r in daily[d]})
        for r in daily[d]:
            groups[r['sector']][d][r['code']] = r
    result=[]
    for sector, sessions in groups.items():
        active = len(sessions)
        if active<2:
            continue
        share = sum(len(sessions.get(d,{}))/totals[d] for d in days)/len(days)
        names = defaultdict(list)
        for day in days:
            for code,r in sessions.get(day,{}).items():
                names[code].append((day,r))
        leaders = []
        for code,events in names.items():
            hit = [d for d,_ in events]
            leaders.append(dict(code=code,name=events[-1][1]['name'],dates=hit,
                                chain=longest(d in hit for d in days),
                                amount=sum(r['amount'] for _,r in events)))
        leaders.sort(key=lambda r:(-r['chain'],-len(r['dates']),-r['amount'],r['code']))
        result.append(dict(name=sector, share=round(100*share,4), active=active,
                           count=sum(len(r['dates']) for r in leaders), breadth=len(names),
                           leader=leaders[0], codes=set(names)))
    return sorted(result,key=lambda s:(-s['share'],-s['active'],-s['breadth'],s['name']))


def compare(old, recent, daily):
    observations=[{x['code']:x['name'] for x in daily[d] if x['sector']==old['name']} for d in recent]
    seen=[d for d,r in zip(recent,observations) if old['leader']['code'] in r]
    latest=observations[-1]
    fresh=[name for code,name in latest.items() if code not in old['codes']]
    returning=[name for code,name in latest.items() if code in old['codes']]
    counts=[len(r) for r in observations]
    if not latest:
        state='暂未回流' if not any(counts) else '当日熄火'
    elif not counts[-2]:
        state='重新出现'
    elif counts[-1]>counts[-2]:
        state='活跃扩大'
    elif counts[-1]<counts[-2]:
        state='活跃收缩'
    else:
        state='持续活跃'
    return dict(state=state,counts=counts,reappeared=seen,fresh=fresh,returning=returning)


def follow(leader, past, recent, now):
    try:
        bars,_,_=trend.prices(leader['code'],now,now,False,lambda:({},[]))
        moves={row['date']:row['close']/prior['close']-1 for prior,row in zip(bars,bars[1:])}
        closes={r['date']:r['close'] for r in bars}
        run = longest(moves[d]>0 for d in past) if all(d in moves for d in past) else None
        change = None
        if past[-1] in closes and recent[-1] in closes:
            change=round((closes[recent[-1]]/closes[past[-1]]-1)*100,2)
        return dict(run=run,change=change)
    except (ValueError,TypeError,KeyError,OSError,ArithmeticError):
        return dict(run=None,change=None)


def cycles(days,daily,width,now):
    past=days[-width-10:-width]
    recent=days[-width:]
    if len(past)<5:
        return dict(past=past,recent=recent,rows=[])
    sectors=former(past,daily)
    featured=sectors[:10]
    # Also surface unusually persistent leaders outside the top ten industries.
    extra=[s for s in sectors[10:] if s['leader']['chain']>=3]
    extra.sort(key=lambda s:-s['leader']['chain'])
    featured=featured+extra[:5]
    with ThreadPoolExecutor(max_workers=4) as workers:
        jobs=[workers.submit(follow,s['leader'],past,recent,now) for s in featured]
        for s,job in zip(featured,jobs):
            s['rank']=sectors.index(s)+1
            s.update(compare(s,recent,daily))
            s['leader'].update(job.result())
            del s['codes']
    return dict(past=past,recent=recent,rows=featured)


def related(day):
    """Never import a later archive into historical frames."""
    current = briefs.collector.read()['brief']
    if not current or current['finished'][:10]!=day:
        if day!=str(briefs.clock().date()):
            return []
        return [dict(text=x['text'][:300],label='待核对快讯',links=[dict(time=x['time'],url=x['url'],source=x['source'])])
                for x in feeds.news()['items'] if x['time'][:10]==day]
    return [dict(text=r['text'], label=r['label'], links=r['links'])
            for r in current['items'] if r['links'] and r['links'][0]['time'][:10]==day]
