"""Bounded exit-rule research with a private train/validation split."""
from collections import OrderedDict
import json
import secrets

from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse
from .. import briefs
from ..assistant import coach
from . import trend

SESSIONS = OrderedDict()
TERMS = {'dry':'成交量低于前五日均量的 80%', 'pressure':'放量下跌',
         'soft':'收盘低于五日线', 'lower':'高点连续两日降低', 'fade':'近五日高点回撤至少 2%',
         'slow':'五日线不再上升', 'weak':'收盘低于前收盘'}
PROMPT = """你负责在训练段研究复合退出规则。只输出 JSON {"rules":[{"days":2,"band":2,"action":"half","terms":["dry","soft"],"need":1}]}。
最多 3 组。每组都要求近 days 日涨幅折算为日均后不高于此前三日的日均涨幅的一半，此前三日累计至少涨1%，
且最近 days 个收盘价的振幅不超过 band%。days 只能是2或3，band 只能是1、2、3或4。action 为 half 或 exit。
terms 按下方字典选1至3个不同条件，need 为至少命中几个，1到条件个数。不要返回代码。
结合训练中原规则的卖后走势、回撤和盈利情况提出不同组合。有第一轮结果时据此改进，避免重复。
评价目标为至少五笔完整交易，优先期末收益减收盘最大回撤。不要只提高胜率。"""


def valid(spec):
    if not isinstance(spec,dict) or set(spec)!={'days','band','action','terms','need'}:
        return False
    if any(type(spec[k]) is not int for k in ('days','band','need')):
        return False
    terms=spec['terms']
    return (spec['days'] in (2,3) and spec['band'] in (1,2,3,4) and spec['action'] in ('half','exit')
            and isinstance(terms,list) and 1<=spec['need']<=len(terms)<=3
            and all(isinstance(t,str) and t in TERMS for t in terms) and len(set(terms))==len(terms))


def describe(spec):
    if not spec:
        return '原均线退出'
    extra='、'.join(TERMS[k] for k in spec['terms'])
    return (f"动能衰减且 {spec['days']} 日收盘振幅 ≤ {spec['band']}%"+
            (f"，{extra}（至少 {spec['need']} 项）" if extra else '')+
            (' → 减半仓' if spec['action']=='half' else ' → 全退'))


def enrich(rows):
    for i,r in enumerate(rows):
        if i<6:
            continue
        c=r['close']
        prev=rows[i-1]
        avg=sum(b['volume'] for b in rows[i-5:i])/5
        r['terms']=dict(dry=r['volume']<avg*.8,pressure=c<prev['close'] and r['volume']>avg*1.2,
            soft=c<r['ma'][5], lower=r['high']<prev['high']<rows[i-2]['high'],
            fade=c<=max(b['high'] for b in rows[i-4:i+1])*.98,
            slow=r['ma'][5]<=prev['ma'][5],weak=c<prev['close'])
        r['renew']=c>r['ma'][20] and c>r['open'] and c>prev['close'] and (
            c>max(b['high'] for b in rows[i-3:i]) or
            (prev['close']<=prev['ma'][5] and c>r['ma'][5] and r['volume']>=avg))
        if r['renew']:
            high=max(b['high'] for b in rows[i-3:i])
            r['renewReason']=(f'收盘 {c:g} 突破前三日最高价 {high:g}' if c>high else
                              f'收盘 {c:g} 重新站上五日线，成交量为前五日均量的 {r["volume"]/avg:.2f} 倍'
                              if avg>0 else '收盘重新站上五日线，前五日均量为零')
        r['protect']=c<r['ma'][20] and prev['close']<prev['ma'][20]
        r['pause']={}
        for n in (2,3):
            closes=[b['close'] for b in rows[i-n+1:i+1]]
            then=rows[i-n]['close']
            before=then/rows[i-n-3]['close']-1
            now=c/then-1
            r['pause'][n]=dict(band=(max(closes)/min(closes)-1)*100,
                fading=before>=.01 and now/n<=before/6,before=before*100,now=now*100)
    return rows


def trigger(row,spec):
    n=spec['days']
    values=row.get('pause',{}).get(n)
    if not values or not values['fading'] or values['band']>spec['band']:
        return None
    terms=[TERMS[k] for k in spec['terms'] if row['terms'][k]]
    if len(terms)<spec['need']:
        return None
    return (f"此前 3 日 {values['before']:+.2f}%，近 {n} 日 {values['now']:+.2f}%，"
            f"收盘振幅 {values['band']:.2f}%"+('，'+'、'.join(terms) if terms else ''))


def decision(row, spec, phase, held_days):
    """Close-only decision shared by the historical simulation and the cutoff readout."""
    if phase != 'waiting' and row.get('protect'):
        return '清仓', '连续两天收盘低于 20 日线'
    if phase in ('waiting', 'half'):
        if row.get('renew'):
            return ('加回' if phase == 'half' else '买入'), row.get('renewReason', '收盘重新转强')
        if phase == 'half' and row['close'] < row['ma'][10]:
            return '清仓', '减仓后收盘低于 10 日线'
        return None
    if held_days >= spec['days']:
        reason = trigger(row, spec)
        if reason:
            return ('减半' if spec['action'] == 'half' else '清仓'), reason
    return None


def readout(row, spec):
    if not spec:
        return None
    n = spec['days']
    pause = row['pause'][n]
    actions = []
    for phase, title, fallback in [('full', '已持有至少 %d 天' % n, '持有'),
                                   ('half', '已减半', '保留半仓'),
                                   ('waiting', '退出后', '等新信号')]:
        signal = decision(row, spec, phase, n)
        action, reason = signal or (fallback, '未触发新的条件')
        actions.append(dict(title=title, action=action, reason=reason))
    return dict(actions=actions, before=round(pause['before'], 2), now=round(pause['now'], 2),
                days=n, band=round(pause['band'], 2), fading=pause['fading'])


def replay(rows,params,cost,spec):
    cash=peak=marked=1.
    units=basis=draw=0.
    pending=held=None
    waiting=half=False
    completed=[]
    events=[]
    skipped=0
    entered=-1
    for i,r in enumerate(rows):
        day=r['date']
        if pending:
            action,signal,reason=pending
            if r['high']<=r['low'] or r['volume']<=0:
                if action in ('买入','加回'):
                    skipped+=1
                    pending=None
            else:
                price=r['open']
                events.append(dict(day=day,signal=signal,action=action,price=price,reason=reason))
                if action in ('买入','加回'):
                    if not held:
                        held=dict(entryDate=day,entry=price,signal=signal,capital=cash,start=i)
                    units+=cash/price
                    basis+=cash
                    cash=0.
                    entered=i
                    half=waiting=False
                else:
                    part=.5 if action=='减半' else 1.
                    cash+=part*(units*price-basis*cost/10000)
                    units*=1-part
                    basis*=1-part
                    half=part<1
                    waiting=True
                    if not half:
                        completed.append(dict(**held,exitDate=day,exitPrice=price,sellSignal=signal,
                            reason=reason,net=round((cash/held['capital']-1)*100,4)))
                        held=None
                events[-1]['position']='空仓' if not held else '半仓' if half else '满仓'
                pending=None
        marked=cash+units*r['close']
        peak=max(peak,marked)
        draw=max(draw,1-marked/peak)
        if pending:
            continue
        buy,sell,why,_=trend.signal(r,params)
        if not held and not (waiting and spec):
            if buy:
                pending=('买入',day, f'多头排列，回踩 {params[0]} 日线后收复，收盘转强且偏离在范围内')
        elif not spec:
            if sell:
                pending=('清仓',day,why)
        else:
            phase = 'waiting' if not held else 'half' if half else 'full'
            signal = decision(r, spec, phase, i-entered+1)
            if signal:
                pending=(signal[0],day,signal[1])
    # A forward price is attached only for diagnostics, after the trading loop.
    offsets={row['date']:i for i,row in enumerate(rows)}
    outcomes=[]
    for t in events:
        j=offsets[t['day']]+5
        if t['action'] in ('减半','清仓') and j<len(rows):
            t['after']=round(100*(rows[j]['close']/t['price']-1),2)
            outcomes.append(t['after'])
    n=len(completed)
    wins=sum(x['net']>0 for x in completed)
    realized=held['capital'] if held else cash
    state=('半仓等转强' if half else '持有' if held else '等新信号' if waiting and spec else '空仓')
    return dict(count=n,wins=wins,rate=round(100*wins/n,2) if n else None,interval=trend.interval(wins,n),
        draw=round(draw*100,2),net=round(100*(realized-1),2),ending=round(100*(marked-1),2),
        open=bool(held),skipped=skipped,trades=completed,events=events,
        afterCount=len(outcomes),afterUp=sum(x>0 for x in outcomes),
        afterMean=round(sum(outcomes)/len(outcomes),2) if outcomes else None,
        state=state,next=pending[0]+' · '+pending[2] if pending else '无待执行信号')


def summary(stats):
    return {k:stats[k] for k in ('count','wins','rate','ending','draw','afterCount','afterUp','afterMean')}


def measure(stats):
    return round(stats['ending']-stats['draw'],2)


def compare(train,test,params,cost,spec):
    training=replay(train,params,cost,spec)
    return dict(label=describe(spec),cutoff=readout(test[-1],spec),training=summary(training),stats=replay(test,params,cost,spec))


def prepare(data,result):
    rows=enrich(trend.features(data))
    split=int(len(rows)*.7)
    context=rows[:split],rows[split:],result['params'],result['cost']
    options=[None]+[dict(days=n,band=2,action=a,terms=[],need=0) for n in (2,3) for a in ('half','exit')]
    fixed=[compare(*context,spec) for spec in options]
    key=secrets.token_hex(16)
    SESSIONS[key]=dict(context=context,busy=False,output=None)
    if len(SESSIONS)>24:
        SESSIONS.popitem(last=False)
    return dict(id=key,fixed=fixed)


async def propose(payload):
    key=coach.key()
    if not key or not key.isascii() or not key.isprintable():
        raise ValueError('请检查本机 DeepSeek 密钥。')
    reason=coach.quota.reserve()
    if reason:
        raise ValueError(reason)
    try:
        body=dict(model='deepseek-flash',thinking={'type':'disabled'},stream=True,max_tokens=800,
                  response_format={'type':'json_object'},messages=[dict(role='system',content=PROMPT),
                  dict(role='user',content=json.dumps(payload,ensure_ascii=False))])
        parts=[]
        async for chunk in coach.answer(body,key):
            packet=json.loads(chunk)
            if packet.get('error'):
                raise ValueError(packet['error'])
            if packet.get('done'):
                value=json.loads(''.join(parts))
                if isinstance(value,dict) and isinstance(value.get('rules'),list):
                    return value['rules'][:3]
                break
            parts.append(packet.get('text',''))
        raise ValueError('模型未给出有效的候选方案。')
    finally:
        coach.quota.active-=1


async def evolve(context):
    train,test,params,cost=context
    base=summary(replay(train,params,cost,None))
    feedback=[]
    seen=set()
    winner=None
    score=measure(base)
    warning=''
    for version in (1,2):
        try:
            rules=await propose(dict(round=version,terms=TERMS,baseline=base,
                                     trainDays=len(train),costBps=cost,feedback=feedback.copy()))
        except (ValueError,TypeError,RecursionError) as exc:
            warning='模型输出格式无效。' if not isinstance(exc,ValueError) or isinstance(exc,json.JSONDecodeError) else str(exc)
            break
        count=0
        for rule in rules:
            if not valid(rule):
                continue
            rule=dict(rule,terms=sorted(rule['terms']))
            key=json.dumps(rule,sort_keys=True)
            if key in seen:
                continue
            seen.add(key)
            count+=1
            stats=summary(replay(train,params,cost,rule))
            value=measure(stats)
            item=dict(version=version,rule=rule,label=describe(rule),training=stats,score=value)
            feedback.append(item)
            if stats['count']>=5 and value>score:
                winner=item
                score=value
        if not count:
            warning=f'第 {version} 轮没有新的合格表达式。'
            break
    for item in feedback:
        item['verdict']=('入选' if item is winner else '不足 5 笔' if item['training']['count']<5
                         else '未超过原规则' if item['score']<=measure(base) else '另有更高分')
    # The validation segment is not evaluated for any rejected proposal.
    chosen=None
    if winner:
        chosen=dict(label='自进化 · '+winner['label'], training=winner['training'],
                    cutoff=readout(test[-1],winner['rule']),
                    stats=replay(test,params,cost,winner['rule']))
    return dict(rounds=feedback,chosen=chosen,warning=warning,baseline=measure(base))


async def endpoint(request):
    if not briefs.local_post(request):
        return JSONResponse({'error':'请从本机工坊打开。'},403)
    try:
        session=SESSIONS.get((await request.json()).get('id'))
    except (ValueError,AttributeError,TypeError):
        session=None
    if not session:
        return JSONResponse({'error':'样本已过期，请重新分析个股。'},400)
    if session['busy']:
        return JSONResponse({'error':'这份样本正在评估。'},429)
    session['busy']=True
    try:
        if session['output'] is None:
            result=await evolve(session['context'])
            if result['rounds']:
                session['output']=result
        else:
            result=session['output']
        return JSONResponse(result,headers={'Cache-Control':'no-store'})
    finally:
        session['busy']=False
