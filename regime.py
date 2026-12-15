"""Close-time evidence and strictly post-trade diagnostics for the portfolio desk."""
from statistics import mean


def regimes(index, breadth):
    days=list(index)
    out={}
    for i,day in enumerate(days):
        if i<10:
            continue
        prev=breadth[days[i-1]]
        current=breadth[day]
        average=mean(len(breadth[d]) for d in days[i-10:i])
        keep=len(prev & current)/max(1,len(prev))
        change=index[day]/index[days[i-5]]-1
        trend=change>0 and index[day]>mean(index[d] for d in days[i-9:i+1])
        votes=sum((trend,len(current)>=average*.85,keep>=.1))
        out[day]=dict(state='偏弱' if votes<2 else '平稳' if votes==2 else '活跃',
                      trend=trend, index5=round(change*100,2), count=len(current),
                      average=round(average,1), keep=round(keep*100,2),votes=votes)
    return out


def evidence(row,group,market):
    tags=[]
    if market['state']=='偏弱':
        tags.append('弱市')
    if row['close']<(row['high']+row['low'])/2:
        tags.append('收在下半区')
    if not row['factors']['relative']:
        tags.append('五日跑输或持平')
    if not row['factors']['volume']:
        tags.append('低于五日均量')
    if group['count']<2:
        tags.append('题材仅一股封板')
    if group['count']<group.get('prior',0):
        tags.append('题材收缩')
    return tags


def change(value,base):
    return round(100*(value/base-1),2)


def review(data,account):
    """Observed through exit open only. Exit-day intraday data are never inspected."""
    entries={(e['day'],e['code']):e for e in account['events']
             if e['action']=='买入' and e['status']=='成交'}
    audit=[]
    for t in account['trades']:
        code=t['code']
        entry=entries[t['entry'],code]
        signal=entry['signal']
        quotes=data['quotes'].get(code,{})
        price=entry['price']
        bars=[quotes[d] for d in data['days'] if t['entry']<=d<t['day'] and d in quotes]
        market=data.get('market',{}).get(signal)
        group=next((g for g in data['picks'].get(signal,{}).get(3,[])+
                    data['picks'].get(signal,{}).get(5,[]) if g['name']==t['sector']),None)
        if not bars or not group or not market or signal not in quotes:
            audit.append(dict(**t,signal=signal,unavailable=True))
            continue
        tags=evidence(quotes[signal],group,market)
        gap=change(price,quotes[signal]['close'])
        if gap>3:
            tags.append('高开超过 3%')
        if gap<-3:
            tags.append('低开超过 3%')
        peak=change(max(r['high'] for r in bars),price)
        trough=change(min(r['low'] for r in bars),price)
        day1=change(bars[0]['close'],price)
        path=('盈利平仓' if t['profit']>0 else '曾涨超 3% 后转亏' if peak>=3
              else '首日收盘已浮亏' if day1<0 else '首日未亏，后续走弱')
        audit.append(dict(**t,signal=signal,market=market['state'],tags=tags,gap=gap,
                          peak=peak,trough=trough,first=day1,path=path))
    valid=[r for r in audit if not r.get('unavailable')]
    losses=[r for r in valid if r['profit']<=0]
    wins=[r for r in valid if r['profit']>0]
    tags=sorted({k for r in valid for k in r['tags']})
    contrasts=[dict(tag=k,loss=sum(k in r['tags'] for r in losses),win=sum(k in r['tags'] for r in wins))
               for k in tags]
    contrasts.sort(key=lambda r:(-r['loss'],r['win'],r['tag']))
    paths={k:sum(t['path']==k for t in losses) for k in sorted({t['path'] for t in losses})}
    return dict(rows=audit,summary=dict(contrasts=contrasts,losses=len(losses),wins=len(wins),paths=paths,
                                     missing=len(audit)-len(valid)))
