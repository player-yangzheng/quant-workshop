"""Long-only, end-of-day research. Only completed trades enter the win rate."""
from datetime import datetime, timedelta
from html import unescape
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
import re
import requests
import json
import math

from .. import briefs
from ..market import feeds

DEFAULT = (10, 5, 10)
GRID = [DEFAULT] + [(pull, cap, stop) for pull in (5, 10) for cap in (3, 5, 8)
                    for stop in (10, 20) if (pull, cap, stop) != DEFAULT]
RISK = re.compile('被立案|收到立案|立案调查|退市风险警示|重大违法|实施其他风险警示|债务逾期|被申请破产')
SAFE = re.compile('撤销|解除|终止调查|未被|不涉及|消除|申请撤销|不存在|无重大')
POSITIVE = re.compile('中标通知书|中标公告|签订重大合同|重大合同签署|业绩预增')
DATE = '%Y-%m-%d'


def notices(code):
    """Current issuer disclosures only. The title is not proof of its implications."""
    try:
        result = requests.get('https://np-anotice-stock.eastmoney.com/api/security/ann',
            params=dict(sr=-1, page_size=20, page_index=1, ann_type='A', stock_list=code,
                        client_source='web', f_node=0, s_node=0), timeout=(3, 5))
        result.raise_for_status()
        rows, name = [], ''
        for r in result.json()['data']['list']:
            issuer = next((v for v in r['codes'] if v['stock_code'] == code), None)
            key = str(r['art_code'])
            if not issuer or not re.fullmatch(r'AN\d{12,24}', key):
                continue
            published = datetime.strptime(r['display_time'][:19], briefs.FMT)
            if published > briefs.clock():
                continue
            name = name or issuer.get('short_name', '')
            rows.append(dict(text=feeds.plain(r['title'])[:250], time=published.strftime(briefs.FMT),
                source='东方财富 · 公司公告', url=f'https://data.eastmoney.com/notices/detail/{code}/{key}.html'))
        return name, rows, '已查询公告标题' if rows else '近期未返回公告'
    except (requests.RequestException, TypeError, KeyError, AttributeError, ValueError, IndexError):
        return '', [], '公告源暂不可用'


def company_news(code):
    symbol = ('sh' if code.startswith('6') else 'bj' if code.startswith(('4','8','92')) else 'sz')+code
    try:
        page = requests.get('https://vip.stock.finance.sina.com.cn/corp/go.php/vCB_AllNewsStock/symbol/'
                            +symbol+'.phtml', timeout=(3,5))
        page.raise_for_status()
        raw = unescape(page.content.decode('gb18030','ignore')).replace('\xa0',' ')
        name = re.search(r'<title>([^<()]{2,20})\('+code+r'\)',raw)
        pattern = r"""(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d)\s*<a [^>]*href=['"](https?://(?:finance\.sina\.com\.cn|cj\.sina\.cn)/[^'" ]+)['"][^>]*>(.*?)</a>"""
        links = re.findall(pattern, raw.split('class="datelist"')[-1], re.S)
        rows = [dict(time=d+' '+t+':00', text=feeds.plain(text)[:250],
                     url=url.replace('http://','https://',1),source='新浪 · 个股资讯标题')
                for d,t,url,text in links[:50]]
        return name[1] if name else '', rows
    except (requests.RequestException,ValueError):
        return '', []


def current_materials(code):
    with ThreadPoolExecutor(max_workers=4) as pool:
        company = pool.submit(company_news, code)
        job = pool.submit(notices, code)
        batches = list(pool.map(briefs.collect, briefs.SOURCES[:2]))
        name, filings, status = job.result()
        alias, titles = company.result()
    return name or alias, filings, titles+[r for rows, _ in batches for r in rows], [
        status, f'新浪个股栏目 {len(titles)} 条' if titles else '新浪个股栏目无数据']+[
        s['name']+' '+(str(s['count'])+' 条' if s['count'] else s['state']) for _, s in batches]


def evidence(code, name, at, filings, rows):
    # A repeated news story cannot become a verified issuer disclosure.
    found, seen = [], set()
    cutoff = (at - timedelta(days=7)).strftime(briefs.FMT)
    for group, issuer in [(filings, True), (rows, False)]:
        for item in group:
            text = item['text']
            stamp = item['time']
            if not (cutoff <= stamp <= at.strftime(briefs.FMT)):
                continue
            if item.get('seen', '') > at.strftime(briefs.FMT):
                continue
            match = '公告代码匹配' if issuer else (
                '代码命中' if re.search(r'(?<!\d)'+code+r'(?!\d)', text)
                else '名称命中' if name and len(name) >= 3 and name in text else '')
            if not match:
                continue
            key = re.sub(r'[\W_]+', '', text)
            if key in seen:
                continue
            seen.add(key)
            effect = '仅供核对'
            if briefs.DENIAL.search(text) or SAFE.search(text):
                reason = '含否认、解除或例外措辞，不据此定方向'
            elif briefs.RUMOR.search(text):
                reason = '疑似传闻，排除'
            elif not issuer:
                reason = '快讯不能独立证实事件，不计入触发条件'
            elif RISK.search(text):
                effect, reason = '风险拦截', '公告标题命中重大风险词，暂停新增买点，核对正文'
            elif POSITIVE.search(text):
                effect, reason = '事件佐证', '公告标题涉及经营进展，不能据此推断涨跌'
            else:
                reason = '已核对公告代码，仅获得标题'
            found.append(dict(text=text, source=item['source'], url=item['url'], time=stamp,
                              match=match, reason=reason, effect=effect))
    for article in found:
        if article['match']=='公告代码匹配' or article['reason']!='快讯不能独立证实事件，不计入触发条件':
            continue
        for pattern, event in [(RISK,'风险拦截'),(POSITIVE,'事件佐证')]:
            term = pattern.search(article['text'])
            if term and any(m['effect']==event and term[0] in m['text'] for m in found):
                article.update(effect='风险同词' if event=='风险拦截' else '同词印证',reason='公告也提到“'+term[0]+'”，仍需核对是否同一事件')
                break
    return sorted(found, key=lambda x: x['effect'] == '仅供核对')


def archived(until):
    if not briefs.DB.exists():
        return [], set()
    items, dates = [], set()
    with closing(briefs.connect()) as conn:
        records = conn.execute('SELECT finished,body FROM briefs WHERE finished<=? ORDER BY finished DESC',
                               (until.strftime(briefs.FMT),))
        for finished, body in records:
            dates.add(finished[:10])
            if finished < (until-timedelta(days=7)).strftime(briefs.FMT):
                continue
            for item in json.loads(body)['items']:
                for link in item['links']:
                    if link['source'] != briefs.REPORTS:
                        items.append(dict(**link, text=item['text']))
    return items, dates


def features(bars):
    result, closes = [], []
    for i, row in enumerate(bars):
        closes.append(row['close'])
        if i < 59:
            continue
        ma = {n: sum(closes[-n:])/n for n in (5,10,20,60)}
        result.append(dict(**row, ma=ma, prev=closes[-2],
                           trend=ma[5] > ma[10] > ma[20] > ma[60],
                           rising=closes[-1] > closes[-21],
                           gap=(closes[-1]/ma[10]-1)*100))
    return result


def signal(row, params):
    pull, cap, stop = params
    ma, close = row['ma'], row['close']
    checks = [
        ('多头排列', row['trend'], '5 日 > 10 日 > 20 日 > 60 日均线'),
        ('中期向上', row['rising'], '20 日均线比前一天高'),
        ('回踩后收复', row['low'] <= ma[pull]*1.01 and close >= ma[pull],
         f'日内最低触及 {pull} 日线附近（上方 1% 内或更低），收盘站回线上'),
        ('收盘转强', close > max(row['prev'],row['open']), '收盘同时高于开盘和前收盘'),
        ('站上且不过热', 0 <= row['gap'] <= cap, f'收盘相对 10 日线偏离 {row["gap"]:+.2f}%，允许 0～{cap}%'),
    ]
    sell = close < ma[stop] or ma[5] < ma[10]
    reason = f'收盘跌破 {stop} 日线' if close < ma[stop] else '5 日线低于 10 日线' if sell else '未触发退出条件'
    return all(x[1] for x in checks) and not sell, sell, reason, checks


def interval(wins, count):
    """Wilson score interval, illustrative only for dependent trades."""
    if not count:
        return None
    p, z = wins/count, 1.96
    mid = p + z*z/(2*count)
    half = z*math.sqrt(p*(1-p)/count + z*z/(4*count*count))
    return [round(100*x/(1+z*z/count),1) for x in (mid-half,mid+half)]


def simulate(rows, params, cost):
    held = pending = None
    trades, skipped = [], 0
    equity = peak = 1.0
    draw = 0.0
    for row in rows:
        day = row['date']
        if pending:
            tradable = row['high'] > row['low'] and row['volume'] > 0
            if not tradable:
                if not held:
                    skipped += 1
                    pending = None
            elif held:
                change = row['open']/held['entry']-1-cost/10000
                equity *= 1+change
                trades.append(dict(**held, sellSignal=pending[0], reason=pending[1], exitDate=day,
                                   exitPrice=row['open'], net=round(change*100,4)))
                pending = held = None
            else:
                held = dict(signal=pending[0], entryDate=day, entry=row['open'])
                pending = None
        marked = equity * (row['close']/held['entry'] if held else 1)
        peak = max(peak, marked)
        draw = max(draw, 1-marked/peak)
        buy, sell, reason, _ = signal(row, params)
        if not pending and ((held and sell) or (not held and buy)):
            pending = (day, reason)
    count = len(trades)
    wins = sum(t['net'] > 0 for t in trades)
    return dict(count=count, wins=wins, interval=interval(wins,count), rate=round(100*wins/count,2) if count else None,
                net=round(100*(equity-1),2), draw=round(draw*100,2),
                skipped=skipped, open=bool(held), trades=trades)


def optimize(rows, cost):
    split = int(len(rows)*.7)
    train, test = rows[:split], rows[split:]
    trials = []
    for params in GRID:
        stats = simulate(train, params, cost)
        stats.pop('trades')
        trials.append(dict(params=params, **stats))
    eligible = [r for r in trials if r['count'] >= 8]
    selected = max(eligible, key=lambda x:(x['wins']/x['count'], x['net'], -x['draw'])) if eligible else trials[0]
    return dict(chosen=selected['params'], fallback=not eligible, candidates=trials,
                trainBegin=train[0]['date'], split=test[0]['date'], train=selected,
                baseline=simulate(test, DEFAULT, cost), validation=simulate(test,selected['params'],cost))


def analyze(bars, cost, tune, materials, coverage):
    rows = features(bars)
    if len(rows) < 100:
        raise ValueError('至少需要 159 根已收盘日线，当前样本不足。')
    study = optimize(rows,cost)
    params = study['chosen'] if tune else DEFAULT
    buy, sell, reason, checks = signal(rows[-1],params)
    risk = any(m['effect']=='风险拦截' for m in materials)
    missing = '、'.join(x[0] for x in checks if not x[1])
    if risk and any(m['effect']=='风险同词' for m in materials) and rows[-1]['close']<rows[-1]['ma'][5]:
        sell, reason = True, '公告与快讯出现相同风险词，收盘低于 5 日线。请核对两者是否同一事件'
    if risk:
        buy = False
        missing = '公告标题触发风险拦截，请先核对公告正文'
    return dict(**study, params=params, close=rows[-1]['close'],
        chart=[[r['date'],r['open'],r['close'],r['low'],r['high'],
                *[round(r['ma'][n],3) for n in (5,10,20,60)]] for r in rows if r['date']>=study['split']],
        averages={str(k):round(v,3) for k,v in rows[-1]['ma'].items()},
        checks=checks, flat='买入' if buy else '观望', held='卖出' if sell else '持有',
        entryReason=missing if risk else '趋势、回踩和偏离条件均满足' if buy else '尚未满足'+missing,
        exitReason=reason, evidence=materials, coverage=sum(r['date'] in coverage for r in rows if r['date']>=study['split']),
        validationDays=len(rows)-int(len(rows)*.7), finish=rows[-1]['date'])


def prices(code, cutoff, now, requested, samples):
    local, catalog = samples()
    info = next((x for x in catalog if x['code']==code),{})
    name = info.get('name','')
    end = (cutoff if cutoff.hour>=15 else cutoff-timedelta(days=1)).strftime(DATE)
    def complete(seq):
        return [r for r in seq if r['date']<=end and r['volume']>0]
    old = complete([dict(date=d,**r) for d,r in local[code].to_dict('index').items()]) if code in local else []
    source = info.get('source','本地日线')
    data = old
    if not requested or not old or old[-1]['date'] < end:
        feed = feeds.stock_history(code)
        close = now.replace(hour=15, minute=0, second=0)
        def partial(batch):
            return (now >= close and batch.get('at') and
                    datetime.fromtimestamp(batch['at'],feeds.ZONE).replace(tzinfo=None)<close)
        if partial(feed) and end == now.strftime(DATE):
            symbol = ('sh' if code.startswith('6') else 'bj' if code.startswith(('4','8','92')) else 'sz')+code
            feed = feeds.cached('bars-'+code, 0, lambda:feeds.daily(symbol, False))
        remote = complete(feed['rows'])
        if partial(feed):
            remote = [r for r in remote if r['date'] < now.strftime(DATE)]
        if remote and (not old or remote[-1]['date'] > old[-1]['date'] or
                       (remote[-1]['date']==old[-1]['date'] and len(remote)>len(old))):
            source = '腾讯 · 前复权' + ('（缓存）' if feed['stale'] else '')
            data = remote
    return data, source, name


def run(cfg, samples, dataset=None):
    code = str(cfg.get('code','')).strip()
    if not re.fullmatch(r'(?:00|30|60|68|43|8[0-9]|92)[0-9]{4}', code):
        raise ValueError('请输入六位 A 股代码。')
    cost = float(cfg.get('fee',15))
    if not math.isfinite(cost) or not 0 <= cost <= 300:
        raise ValueError('总成本应在 0～300 基点。')
    now = briefs.clock()
    requested = cfg.get('until') or ''
    hidden = cfg.get('hide') is True
    if requested:
        try:
            day = datetime.strptime(requested, DATE)
        except ValueError:
            raise ValueError('请检查截点日期。') from None
        if day.date() > now.date():
            raise ValueError('截点不可晚于今天。')
    cutoff = min(now,day.replace(hour=15,minute=30)) if requested else now
    data, source, name = prices(code, cutoff, now, bool(requested), samples)
    if hidden:
        data = data[:-3]
    if len(data)<159:
        raise ValueError(f'截至所选日期仅有 {len(data)} 根有效日线，至少需要 159 根。请检查代码和数据源。')
    historical = bool(requested or hidden)
    filings, latest, status = [], [], []
    if historical:
        cutoff = min(cutoff,datetime.strptime(data[-1]['date'], DATE).replace(hour=15, minute=30))
        status = ['历史截点仅读取当时已经归档的快讯，不查询当前公告']
    else:
        issuer, filings, latest, status = current_materials(code)
        name = issuer or name
        cutoff = briefs.clock()
        cached = briefs.collector.latest
        if cached and cached['finished'] <= cutoff.strftime(briefs.FMT):
            latest += [dict(**link,text=r['text']) for r in cached['items'] for link in r['links']
                       if link['source'] != briefs.REPORTS]
    saved, coverage = archived(cutoff)
    materials = evidence(code,name,cutoff,filings,latest+saved)
    if dataset is not None:
        dataset.extend(data)
    result = analyze(data,cost,cfg.get('tune',True),materials,coverage)
    last = datetime.strptime(data[-1]['date'],DATE)
    expected = cutoff.date() if cutoff.hour>=15 else cutoff.date()-timedelta(days=1)
    while expected.weekday()>=5:
        expected -= timedelta(days=1)
    stale = not historical and last.date()<expected
    if stale:
        result.update(flat='数据过旧',held='数据过旧',entryReason='只展示历史计算，请更新行情',exitReason='只展示历史计算，请更新行情')
    return dict(**result, name=name,code=code,source=source,cost=cost,cutoff=cutoff.strftime(briefs.FMT),
                historical=historical, status=status, stale=stale, count=len(data))


async def explain(result):
    rows = result['evidence'][:15]
    if not rows:
        result.update(ai=[], model='没有能直接关联到该公司的材料，未调用模型')
        return
    if result['historical']:
        result.update(ai=[], model='历史回看不调用当前模型')
        return
    items = [dict(id=i, text=r['text'], links=[r],
                  label='传闻待核实' if briefs.RUMOR.search(r['text']) else '公开材料')
             for i,r in enumerate(rows,1)]
    groups, model = await briefs.digest(items)
    result.update(ai=groups, model=model)
