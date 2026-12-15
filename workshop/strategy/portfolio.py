"""Causal, shared-cash reconstruction of theme selection and trading."""
import asyncio
import json

from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse

from .. import briefs
from ..assistant import coach
from ..market import feeds
from . import evolution, regime, trend
from . import portfolio_data as source

CAPITAL = 1_000_000
SLOTS = 4
FEE = .00075
FACTORS = {'trend':'均线多头', 'slope':'20 日线向上', 'volume':'成交量达到前五日均量',
           'recover':'触及并收复十日线', 'breakout':'突破前三日高点', 'returning':'前十日题材排前十',
           'firm':'收在当日上半区','spread':'题材至少两股封板且不收缩','steady':'量比在 0.8 至 1.8',
           'reclaim':'回踩后站回五日线','leader':'近五日多次涨停', 'relative':'五日跑赢沪深 300'}
BASE = dict(window=3, limit=8, order='chain', cap=5, factors=['trend','slope','recover'], need=3,
            exit='ma', market='all', opening=0, firm=False)
MENU = dict(window=(3,5),limit=(3,5,8),order=('chain','cash'),cap=(5,8,12),market=('all','avoid','hot'),opening=(0,3),firm=(True,False),
            exit=('ma','half2','half3','exit2','exit3'))
FILTER = dict(BASE, market='avoid', opening=3, firm=True)
PROFILE = dict(FILTER, window=5,cap=8, factors=['slope','steady','spread','relative'],need=3)
LOCAL = [
    FILTER, PROFILE, dict(PROFILE, window=3, order='cash', exit='half2',need=2),
    dict(PROFILE, cap=12, exit='exit3',factors=['slope','breakout','leader','relative'],need=2),
    dict(PROFILE, window=3, market='all', factors=['trend','steady','spread','reclaim'],need=3)
]


def valid(rule):
    if not isinstance(rule,dict) or set(rule)!=set(BASE):
        return False
    for key, options in MENU.items():
        if type(rule[key]) is not type(options[0]) or rule[key] not in options:
            return False
    terms = rule['factors']
    return (isinstance(terms,list) and type(rule['need']) is int and 1<=rule['need']<=len(terms)<=6
            and all(type(x) is str and x in FACTORS for x in terms) and len(set(terms))==len(terms))


def describe(rule):
    order = '连板优先' if rule['order']=='chain' else '成交额优先'
    action = rule['exit']
    sell = '均线退出' if action=='ma' else action[-1]+' 日横盘'+('减半' if action.startswith('half') else '全退')
    gate={'all':'全环境','avoid':'避开弱市','hot':'仅活跃市'}[rule['market']]
    guard=gate+(' · 收在上半区' if rule['firm'] else '')+(' · 高开超 3% 跳过' if rule['opening'] else '')
    return guard+' · '+f"近 {rule['window']} 日 · 前 {rule['limit']} 个题材 · {order} · 偏离 ≤ {rule['cap']}% · "+'、'.join(
        FACTORS[x] for x in rule['factors'])+f" 中满足 {rule['need']} 项 · {sell}"


def prepare(report):
    index, picks, codes, meta, breadth = source.universe(report)
    market=regime.regimes(index,breadth)
    calendar = list(index)
    days = list(picks)
    recent = list(source.calendar(6))[15:]
    if recent[-1]!=days[-1] or days[-len(recent):]!=recent:
        raise ValueError('回放期交易日不一致，请刷新行情。')
    lookup={d:i for i,d in enumerate(calendar)}
    def stock(code):
        bars = [b for b in source.history(code,days[-1]) if b['date']<=days[-1]]
        rows = evolution.enrich(trend.features(bars))
        out = {}
        for i, r in enumerate(rows):
            if i<6 or r['date']<days[0]:
                continue
            today = r['date']
            if today not in index:
                continue
            before = calendar[lookup[today]-5]
            avg=sum(x['volume'] for x in rows[i-5:i])/5
            r['factors'] = dict(trend=r['trend'],slope=r['rising'],
                    volume=r['volume']>=avg, firm=r['close']>=(r['high']+r['low'])/2,
                    steady=avg>0 and .8*avg<=r['volume']<=1.8*avg,
                    reclaim=r['low']<=r['ma'][5] and r['close']>=r['ma'][5],
                    recover=r['low']<=r['ma'][10]*1.01 and r['close']>=r['ma'][10],
                    breakout=r['close']>max(x['high'] for x in rows[i-3:i]),
                    relative=rows[i-5]['date']==before and r['close']/rows[i-5]['close']>index[today]/index[before])
            out[today]=r
        return out
    quotes = source.gather(codes,stock,'加载候选日线',report,4)
    missing = { (d,leader['code']) for d, windows in picks.items() for groups in windows.values()
                for group in groups for leader in group['leaders'] if d not in quotes[leader['code']] }
    meta.update(universe=len(codes), withBars=sum(bool(rows) for rows in quotes.values()),
                missing=len(missing), warmup=calendar[0], snapshots=len(calendar))
    if meta['withBars']<len(codes)*.9:
        raise ValueError('候选日线覆盖不足九成。请稍后重试，避免只用少量股票回放。')
    meta.update(recent=recent[0],training=days[0],priorDays=len(days)-len(recent))
    return dict(index=index, days=days, recent=recent, picks=picks, quotes=quotes, meta=meta,market=market)


def candidates(data, day, rule, waiting):
    market=data.get('market',{}).get(day,{}).get('state','平稳')
    skip=(rule['market']=='avoid' and market=='偏弱') or (rule['market']=='hot' and market!='活跃')
    selected=[]
    used=set()
    for group in data['picks'][day][rule['window']][:rule['limit']]:
        leaders = group['leaders']
        if rule['order']=='cash':
            leaders = sorted(leaders,key=lambda v:-v['amount'])
        info = dict(sector=group['name'], heat=group['score'], old=group['old'], count=group['count'],
                    code='', name='', passBuy=False, reason='近五日无未封板的前排股')
        for leader in leaders:
            code=leader['code']
            if code in used:
                continue
            row=data['quotes'][code].get(day)
            item=dict(info, code=code, name=leader['name'], hits=leader['hits'], chain=leader['chain'])
            if not row or not row['volume']:
                item['reason']='缺少日线或预热不足'
            else:
                flags=dict(row['factors'],spread=group['count']>=max(2,group.get('prior',0)),leader=leader['hits']>1, returning=(group['old'] or 999)<=10)
                hits=[FACTORS[x] for x in rule['factors'] if flags[x]]
                item['matched']=hits
                if skip:
                    item['reason']='环境过滤 · '+market
                elif rule['firm'] and not flags['firm']:
                    item['reason']='收在当日下半区'
                elif code in waiting and not row.get('renew'):
                    item['reason']='退出后等待重新转强'
                elif row['close']<=max(row['open'],row['prev'],row['ma'][20]):
                    item['reason']='未收阳、未高于昨收或未站上 20 日线'
                elif not 0<=row['gap']<=rule['cap']:
                    item['reason']=f"相对十日线偏离 {row['gap']:.2f}%"
                elif len(hits)<rule['need']:
                    item['reason']=f"复合条件仅通过 {len(hits)}/{rule['need']} 项"
                else:
                    item.update(passBuy=True, reason='、'.join(hits)+('，退出后再次转强' if code in waiting else ''))
            if not info['code'] or item['passBuy']:
                info=item
            if item['passBuy']:
                break
        used.add(info['code'])
        selected.append(info)
    return selected


def sell_signal(row, holding, i):
    action=holding['exit']
    if action=='ma':
        _,sell,why,_=trend.signal(row,trend.DEFAULT)
        return ('清仓',why) if sell else None
    spec=dict(days=int(action[-1]), band=2, action='half' if action.startswith('half') else 'exit',
              terms=[], need=0)
    return evolution.decision(row,spec,'half' if holding['half'] else 'full',i-holding['start']+1)


def lot(code):
    return 200 if code.startswith('68') else 100


def simulate(data, days, versions, detail=False, fee=FEE):
    """No lookahead. Pending orders are the only source of open executions."""
    cash = peak = equity = CAPITAL
    holdings, pending, waiting = {}, [], set()
    trades, events, curve, diary = [], [], [], []
    missed = stale = 0
    maxdd = exposure = fees = 0.
    benchmark = data['index'][days[0]]
    for i, day in enumerate(days):
        version,rule=versions[day]
        orders,pending=pending,[]
        for order in orders:
            code, action = order['code'],order['action']
            row=data['quotes'][code].get(day)
            event=dict(order, day=day)
            buying=action in ('买入','加回')
            if not row or row['volume']<=0 or row['high']<=row['low']:
                if not buying:
                    pending.append(order)
                missed+=1
                events.append(dict(event,status='跳过' if buying else '顺延',note='缺行情、停牌或一字'))
                continue
            price=row['open']
            h=holdings.get(code)
            unit=lot(code)
            if buying:
                if order.get('ceiling') and price>order['ceiling']:
                    missed+=1
                    events.append(dict(event,status='跳过',note='开盘高于信号日收盘 3%'))
                    continue
                budget=min(cash,order['budget'])
                qty=int(budget/(price*(1+fee)*unit))*unit
                if qty<=0:
                    missed+=1
                    events.append(dict(event,status='跳过',note='不足一手'))
                    continue
                if not h:
                    h=dict(code=code,name=order['name'],sector=order['sector'],entry=day,qty=0,version=order['version'],
                           cost=0.,proceeds=0.,exit=order['exit'],mark=price,sale_cash=0.)
                    holdings[code]=h
                cost=qty*price*(1+fee)
                cash-=cost
                h.update(cost=h['cost']+cost,qty=h['qty']+qty,start=i,half=False)
                waiting.discard(code)
            else:
                qty=(h['qty']//(2*unit))*unit if action=='减半' else h['qty']
                if not qty:
                    qty=h['qty']
                    event.update(action='清仓',note='不足两手，改为全退')
                gain=price*qty*(1-fee)
                cash+=gain
                h.update(proceeds=h['proceeds']+gain,qty=h['qty']-qty,half=True,sale_cash=gain)
                if not h['qty']:
                    profit=h['proceeds']-h['cost']
                    trades.append(dict(code=code, name=h['name'], sector=h['sector'],entry=h['entry'],
                              day=day, version=h['version'], profit=round(profit,2),
                              net=round(100*profit/h['cost'],3), reason=order['reason']))
                    del holdings[code]
                    waiting.add(code)
            fees+=qty*price*fee
            events.append(dict(event,status='成交',qty=qty,price=price,cash=round(cash,2)))
        for code,h in holdings.items():
            row=data['quotes'][code].get(day)
            if row:
                h['mark']=row['close']
            else:
                stale+=1
        equity=cash+sum(h['qty']*h['mark'] for h in holdings.values())
        peak=max(peak,equity)
        dd=1-equity/peak
        maxdd=max(maxdd,dd)
        exposure+=1-cash/equity
        if cash < -.0001 or len(holdings)>SLOTS:
            raise ValueError('组合资金或仓位异常。')
        for code,h in holdings.items():
            row=data['quotes'][code].get(day)
            if not row or any(o['code']==code for o in pending):
                continue
            signal=sell_signal(row,h,i)
            if signal:
                action,why=signal
                pending.append(dict(code=code,name=h['name'],sector=h['sector'],signal=day,action=action,
                        version=h['version'],reason=why,budget=min(h['sale_cash'],max(0,equity/SLOTS-h['mark']*h['qty']))))
        groups=candidates(data,day,rule,waiting)
        occupied={h['sector'] for h in holdings.values()}
        slots=SLOTS-len(holdings)
        for item in groups:
            if not item['passBuy']:
                continue
            code=item['code']
            if code in holdings or item['sector'] in occupied:
                item['skip']='已持有该股或同题材'
            elif slots==0:
                item['skip']='仓位已满'
            else:
                slots-=1
                occupied.add(item['sector'])
                pending.append(dict(code=code,name=item['name'],sector=item['sector'],version=version,signal=day,
                    ceiling=data['quotes'][code][day]['close']*(1+rule['opening']/100) if rule['opening'] else None,
                    exit=rule['exit'],action='买入',reason=item['reason'],budget=equity/SLOTS))
        if detail:
            curve.append(dict(day=day,nav=round(equity,2),pct=round(100*(equity/CAPITAL-1),3),
                        draw=round(dd*100,3),market=round(100*(data['index'][day]/benchmark-1),3)))
            diary.append(dict(day=day,version=version,market=data.get('market',{}).get(day),groups=groups,cash=round(cash,2),
                        holds=[dict(code=h['code'],name=h['name'],qty=h['qty'],mark=h['mark']) for h in holdings.values()],
                        orders=pending.copy()))
    wins=sum(t['profit']>0 for t in trades)
    n=len(trades)
    summary=dict(count=n,wins=wins,rate=round(100*wins/n,2) if n else None,
            ending=round(100*(equity/CAPITAL-1),2),draw=round(maxdd*100,2),fees=round(fees,2),
            benchmark=round(100*(data['index'][days[-1]]/benchmark-1),2),
            exposure=round(100*exposure/len(days),1),open=len(holdings),skipped=missed,stale=stale,
            begin=days[0],finish=days[-1])
    if detail:
        return dict(stats=summary,events=events,trades=trades,curve=curve,diary=diary)
    return {k:v for k,v in summary.items() if k not in ('begin','finish')}


PROMPT = """你是组合策略复盘器，按训练期组合反馈修订选股技能。只输出 JSON {"rules":[规则对象]}，最多三组不同新规则。
严格使用 incumbent.rule 的全部字段和允许值。market 为 all 全环境、avoid 避开偏弱、hot 仅活跃。firm 为是否要求收盘在当日上半区，opening=3 表示高开超 3% 不买，0 不限制。
结合亏损标签与盈利对照找共同特征。不得把亏损后才看到的事后路径直接当作可用因子。优先简单规则。factors 选 2 到 6 个互异项，need 为至少命中项数。不得提供代码。
题材按涨停热度排名，chain 为连板优先、cash 为成交额优先。仅考虑近五日上榜、今日未封板的前排。
固定门槛为收阳、超过前收和二十日线、对十日线偏离在 0 到 cap% 内。ma 为原均线退出，
half2/half3 表示动能衰减后横盘两三天减半，exit2/exit3 为全退。四个仓位。尽量提高组合收益减最大回撤，
兼顾完整交易数量、胜率和低换手。根据反馈提出可检验的变化，不得使用外部或未来信息。"""


async def suggest(payload):
    key = coach.key()
    if not key or not key.isascii() or not key.isprintable():
        raise ValueError('未配置可用密钥')
    reason = coach.quota.reserve()
    if reason:
        raise ValueError(reason)
    try:
        parts=[]
        body=dict(model='deepseek-flash',thinking={'type':'disabled'},stream=True,max_tokens=900,
                  response_format={'type':'json_object'}, messages=[dict(role='system',content=PROMPT),
                  dict(role='user',content=json.dumps(payload,ensure_ascii=False))])
        async for chunk in coach.answer(body,key):
            packet=json.loads(chunk)
            if packet.get('error'):
                raise ValueError(packet['error'])
            if packet.get('done'):
                result=json.loads(''.join(parts))
                if isinstance(result,dict) and isinstance(result.get('rules'),list):
                    return [r for r in result['rules'][:3] if valid(r)]
                break
            parts.append(packet.get('text',''))
        raise ValueError('无有效模型输出')
    finally:
        coach.quota.active-=1


def evaluate(data, days, rule):
    stats=simulate(data,days,dict.fromkeys(days,('评估',rule)))
    return dict(stats=stats, score=round(stats['ending']-stats['draw'],2), rule=rule)


def identity(rule):
    return json.dumps(dict(rule, factors=sorted(rule['factors'])), sort_keys=True)


def segment(data,days,rule,detail=False):
    return simulate(data, days, dict.fromkeys(days,('评估',rule)),detail)


def train_trial(data, days, rule):
    result=evaluate(data,days,rule)
    bounds=[0,len(days)//3,2*len(days)//3,len(days)]
    result['blocks']=[segment(data,days[a:b],rule)['ending'] for a,b in zip(bounds,bounds[1:])]
    return result


def screening(current,trial,minimum):
    a,b=current['stats'],trial['stats']
    if b['count']<minimum:
        return '样本不足'
    if sum(x>y for x,y in zip(trial['blocks'],current['blocks']))<2:
        return '分段不稳定'
    if b['ending']<=a['ending'] or trial['score']<=current['score']:
        return '收益或得分未改善'
    if a['rate'] is not None and b['rate']<a['rate']:
        return '胜率回落'
    return ''


def approval(incumbent,challenger):
    if challenger['count']<3:
        return '复核不足 3 笔'
    if challenger['ending']<=max(0,incumbent['ending']):
        return '复核未盈利或未胜出'
    if challenger['rate']<(incumbent['rate'] or 0):
        return '复核胜率降低'
    if challenger['draw']>incumbent['draw']+2:
        return '复核回撤多出超过 2 个百分点'
    return ''


def revise(active,diagnosis,previous):
    # Conditions must be observable before the trade. Never use excursions as a signal.
    parent=previous or active
    terms=parent['factors']
    edits={'弱市':dict(market='avoid'), '高开超过 3%':dict(opening=3), '收在下半区':dict(firm=True)}
    additions={'题材仅一股封板':'spread','题材收缩':'spread','低于五日均量':'volume','五日跑输或持平':'relative'}
    for tag in diagnosis['contrasts']:
        if tag['loss']<2 or tag['loss']/(diagnosis['losses'] or 1)<=tag['win']/(diagnosis['wins'] or 1):
            continue
        k=tag['tag']
        if k in edits:
            yield dict(parent,**edits[k])
        if k in additions and additions[k] not in terms and len(terms)<6:
            yield dict(parent,factors=terms+[additions[k]],need=parent['need']+1)
    if diagnosis['paths'].get('曾涨超 3% 后转亏',0)>=2:
        yield dict(parent,exit='half2')
    yield dict(parent,window=8-parent['window'])
    yield dict(parent,order='cash' if parent['order']=='chain' else 'chain')


def audit_account(data,days,plan):
    account=simulate(data,days,plan,True)
    account['diagnosis']=regime.review(data,account)
    account['stress']=simulate(data,days,plan,fee=2*FEE)
    return account


def track_challengers(data,report):
    # First applicable date is the day AFTER proposing a rule. Never use the gate outcome.
    days=data.get('recent',data['days'])
    start=report['adaptiveTest']['stats']['begin']
    shadow=dict.fromkeys(days,('V0',BASE))
    for n,r in enumerate(report['rounds'],1):
        if r['check']:
            shadow.update(dict.fromkeys([d for d in days if d>=r['reviewStart']],
                                       ('候选'+str(n),r['check']['rule'])))
    report['shadow']=audit_account(data,days,shadow)
    report['shadowTest']=audit_account(data,[d for d in days if d>=start],shadow)


def finish(data,days,test,plan,versions,rounds,ai):
    fixed=dict.fromkeys(days,('V0',BASE))
    guarded=dict.fromkeys(days,('环境对照',FILTER))
    report=dict(meta=data['meta'],ai=ai,versions=versions,rounds=rounds,stamp=briefs.clock().strftime(briefs.FMT))
    for name, schedule in [('original',fixed),('guarded',guarded),('adaptive',plan)]:
        report[name]=audit_account(data,days,schedule)
        report[name+'Test']=audit_account(data,test,schedule)
    track_challengers(data,report)
    if 'recent' in data and OLD_FILE.exists():
        try:
            old=json.loads(OLD_FILE.read_text(encoding='utf8'))['adaptive']
            report['prior']=dict(stats=old['stats'],diagnosis=regime.review(data,old))
        except (KeyError,ValueError,TypeError,OSError):
            report['priorError']='旧报告无法读入。'
    return report


async def study(data, ai, report, budget=6):
    history=data['days']
    days=data.get('recent',history)
    freeze=len(history)-len(days)+len(days)*7//10
    test=history[freeze:]
    count=min(budget,max(1,freeze//6))
    first=max(4,int(freeze*.4))
    cuts=[first+(freeze-first)*i//count for i in range(count+1)]
    plan=dict.fromkeys(days,('V0',BASE))
    versions=[dict(name='V0',start=history[0],rule=BASE,label=describe(BASE))]
    rounds=[]
    feedback=[]
    active=BASE
    parent=None
    for n,(cut,stop) in enumerate(zip(cuts,cuts[1:]),1):
        report('第 '+str(n)+' 轮 · 复盘与修订',n-1,count)
        prefix=history[:cut]
        current=train_trial(data,prefix,active)
        audit=regime.review(data,segment(data,prefix,active,True))['summary']
        candidates=[(rule,'本地对照') for rule in LOCAL]
        candidates.extend((rule,'复盘修订') for rule in revise(active,audit,parent))
        warning=''
        if ai:
            try:
                proposals=await suggest(dict(round=n,trainDays=cut,menu=MENU,terms=FACTORS,
                                              incumbent=current,feedback=feedback,diagnosis=audit))
                if not proposals:
                    warning='模型未提供合规方案，按本地候选评估。'
                candidates.extend((r,'DeepSeek') for r in proposals)
            except (ValueError,TypeError,RecursionError):
                warning='模型不可用或输出无效，按本地候选评估。'
        seen={identity(active)}
        trials=[]
        floor=max(8,cut//15)
        for rule,origin in candidates:
            if not valid(rule) or identity(rule) in seen:
                continue
            seen.add(identity(rule))
            trial=train_trial(data,prefix,rule)
            reason=screening(current,trial,floor)
            trials.append(dict(**trial,source=origin,label=describe(rule),verdict=reason))
        qualified=[t for t in trials if not t['verdict']]
        for t in qualified:
            t['verdict']='另有更高分'
        pool=qualified or [t for t in trials if t['stats']['count']>=floor] or trials
        best=max(pool,key=lambda t:t['score'],default=None)
        # Commit to one proposal before examining its next block. An ineligible
        # shadow is tracked for diagnosis only and cannot be promoted.
        block=history[cut:stop]
        check=None
        changed=False
        if best:
            parent=best['rule']
            incumbent=segment(data,block,active)
            shadow=segment(data,block,parent,True)
            summary={k:v for k,v in shadow['stats'].items() if k not in ('begin','finish')}
            verdict=approval(incumbent,summary) if qualified else '训练未过，仅跟踪'
            check=dict(rule=parent,label=best['label'],base=incumbent,trial=summary,verdict=verdict or '通过',
                       diagnosis=regime.review(data,shadow)['summary'])
            if not verdict:
                active=parent
                changed=True
                versions.append(dict(name='V'+str(n),start=history[stop],rule=active,label=best['label']))
                plan.update(dict.fromkeys([d for d in days if d>=history[stop]],(versions[-1]['name'],active)))
            if qualified:
                best['verdict']=verdict or '入选'
        feedback=[{k:t[k] for k in ('rule','stats','score','blocks','verdict')}
                  for t in sorted(trials,key=lambda x:-x['score'])[:4]]
        if check:
            feedback.append(dict(nextBlock={k:v for k,v in check.items() if k!='label'}))
        rounds.append(dict(through=prefix[-1],reviewStart=block[0],reviewEnd=block[-1],start=history[stop],
                           current=current,minimum=floor,trials=trials,warning=warning,diagnosis=audit,
                           check=check,version=versions[-1]['name'],changed=changed))
        await asyncio.sleep(0)
    report('核算四组账户与双倍费用',count,count)
    return await run_in_threadpool(finish,data,days,test,plan,versions,rounds,ai)


OLD_FILE=feeds.CACHE/'portfolio-report-v1.json'
FILE=feeds.CACHE/'portfolio-report-v2.json'
STATE=dict(running=False,stage='',done=0,total=0,error='')
TASK=None


def progress(stage,done,total):
    STATE.update(stage=stage,done=done,total=total)


def save(result):
    FILE.parent.mkdir(exist_ok=True,parents=True)
    tmp=FILE.with_suffix('.tmp')
    try:
        tmp.write_text(json.dumps(result,ensure_ascii=False,allow_nan=False),encoding='utf8')
        tmp.replace(FILE)
    finally:
        tmp.unlink(missing_ok=True)


async def run(ai,budget):
    try:
        data=await run_in_threadpool(prepare,progress)
        result=await study(data,ai,progress,budget)
        await run_in_threadpool(save,result)
        progress('完成',1,1)
    except Exception as e:
        STATE['error']=str(e) if isinstance(e,ValueError) else '回放未完成，请核对数据源并重试。'
    finally:
        STATE['running']=False


async def endpoint(request):
    global TASK
    if not briefs.local_post(request):
        return JSONResponse(dict(error='请从本机工坊打开。'),403)
    try:
        cfg=await request.json()
    except ValueError:
        cfg=None
    if not isinstance(cfg,dict):
        return JSONResponse(dict(error='请求无效'),400)
    if cfg.get('start') is True:
        budget=cfg.get('budget',6)
        if type(budget) is not int or budget not in (4,6,8):
            return JSONResponse(dict(error='轮数可选 4、6、8。'),400)
        if STATE['running']:
            return JSONResponse(dict(error='已有一份组合正在回放。'),409)
        STATE.update(running=True,stage='加载交易日',done=0,total=0,error='')
        TASK=asyncio.create_task(run(cfg.get('ai') is True,budget))
    result=None
    if not STATE['running'] and FILE.exists():
        try:
            result=json.loads(FILE.read_text(encoding='utf8'))
        except (OSError,ValueError):
            STATE['error']='上次报告无法读取，请重新回放。'
    return JSONResponse(dict(state=STATE.copy(),result=result),headers={'Cache-Control':'no-store'})
