"""Dated limit-up snapshots and causal theme candidates. Never use today's constituents."""
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta
import re
import time
import requests
import json
import math

from .. import briefs
from ..market import feeds
from . import radar

URL = 'https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool'
FIELDS = '199112,10,9001,330323,330324,330325,330326,13,6,330327,330328,330329,48,17,15,19,14,3541450'


def calendar(months=6):
    now = briefs.clock()
    end = radar.expected(now)
    bars = [r for r in feeds.index_history('000300')['rows'] if r['date'] <= end]
    if not bars:
        raise ValueError('缺少沪深 300 交易日。')
    last = datetime.fromisoformat(bars[-1]['date'])
    year, month = divmod(last.year*12+last.month-1-months, 12)
    start = last.replace(year=year, month=month+1, day=min(last.day, monthrange(year, month+1)[1]))
    first = next(i for i, b in enumerate(bars) if b['date'] >= str(start.date()))
    if first < 15 or len(bars)-first < 90 or (datetime.fromisoformat(end)-last).days>10:
        raise ValueError('沪深 300 数据过旧或不足半年，未生成报告。')
    return {r['date']:r['close'] for r in bars[first-15:]}


def fetch_pool(day):
    rows = {}
    total = None
    for page in range(1, 12):
        response = requests.get(URL, params=dict(page=page, limit=200, field=FIELDS, filter='HS,GEM2STAR',
            order_field='330324', order_type=0, date=day.replace('-', '')),
            headers={'Referer':'https://data.10jqka.com.cn/', 'User-Agent':'Mozilla/5.0'}, timeout=(4,9))
        response.raise_for_status()
        data = response.json()['data']
        total = int(data['page']['total'])
        for x in data['info']:
            stamp = datetime.fromtimestamp(int(x['last_limit_up_time']), feeds.ZONE)
            if str(stamp.date()) != day:
                raise ValueError('榜单日期不符')
            sector = re.split(r'[+＋、]', x.get('reason_type') or '')[0].strip()
            board = re.search(r'(\d+)板', x.get('high_days') or '')
            code = str(x['code'])
            rows[code] = dict(code=code, name=x['name'], sector=sector, amount=float(x.get('turnover') or 0),
                streak=int(board[1]) if board else 1, price=float(x['latest']), new=bool(x['is_new']))
        if len(rows) >= total:
            break
    if len(rows)!=total or not rows:
        raise ValueError('榜单覆盖不足')
    return list(rows.values())


def snapshot(day):
    for attempt in range(2):
        batch = feeds.cached('themes-v1-'+day, 86400*90, lambda:fetch_pool(day))
        if batch['rows']:
            return batch['rows']
        if attempt == 0:
            time.sleep(1)
            feeds.LAST_FAILURE.pop('themes-v1-'+day, None)
    return []


def gather(items, func, stage, report, workers=3):
    result = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(func, x):x for x in items}
        for i, job in enumerate(as_completed(futures), 1):
            result[futures[job]] = job.result()
            report(stage, i, len(items))
    return result


def themes(days, pools, width):
    window = days[-width:]
    recent = days[-5:]
    old = days[-width-10:-width]
    previous = {r['name']:r for r in radar.ranking(old, pools)}
    sealed = {r['code'] for r in pools[days[-1]]}
    result = []
    for r in radar.ranking(window, pools):
        if r['excluded']:
            continue
        name = r['name']
        history = previous.get(name, {})
        names = {}
        for day in recent:
            for item in pools[day]:
                if item['sector'] != name or item['code'] in sealed:
                    continue
                stock = names.setdefault(item['code'], dict(code=item['code'], hits=0, chain=0))
                stock.update(name=item['name'], hits=stock['hits']+1, amount=item['amount'],
                             chain=max(stock['chain'], item['streak']), last=day)
        priority = sorted(names.values(), key=lambda s:(-s['chain'], -s['hits'], -s['amount'], s['code']))
        result.append(dict(name=name, score=r['score'], old=history.get('rank'), count=r['counts'][-1], prior=r['counts'][-2],
                           leaders=priority[:2]))
        if len(result)==8:
            break
    return result


def universe(report):
    index = calendar(12)
    days = list(index)
    raw = gather(days, snapshot, '核对历史涨停池', report)
    # The historical service has a moving lower bound. Never splice across missing days.
    while days and not raw[days[0]]:
        index.pop(days.pop(0))
    if len(days)<200:
        raise ValueError('扩展期历史不足 200 日，暂不训练。')
    gaps = sorted(d for d in days if not raw[d])
    if gaps:
        raise ValueError(f'{len(gaps)} 天涨停榜缺失或校验失败，首日 {gaps[0]}。请稍后重试。')
    pools = {d:[r for r in raw[d] if radar.eligible(r) and not r['new'] and r['sector'] not in
                ('暂无','暂无原因','无','未分类','其他原因')] for d in days}
    # 'N days M boards' is not a consecutive streak. Derive it from past snapshots.
    streaks={}
    for day in days:
        streaks={r['code']:1+streaks.get(r['code'],0) for r in pools[day]}
        for r in pools[day]:
            r['streak']=streaks[r['code']]
    if not all(pools.values()):
        raise ValueError('历史题材缺失，无法还原完整区间。')
    picks = {d:{w:themes(days[:i+1], pools, w) for w in (3,5)}
             for i,d in enumerate(days) if i>=15}
    codes = sorted({r['code'] for by in picks.values() for groups in by.values() for g in groups for r in g['leaders']})
    breadth={d:{r['code'] for r in pools[d]} for d in days}
    return index, picks, codes, dict(raw=sum(len(raw[d]) for d in days), valid=sum(map(len,pools.values()))), breadth


def parse_daily(data):
    # THS all.js stores a low and three price differences as scaled integers.
    years = [year for year,count in data['sortYear'] for _ in range(int(count))]
    dates = data['dates'].split(',')
    prices = data['price'].split(',')
    volumes = data['volumn'].split(',')
    scale = float(data['priceFactor'])
    # The current year's header sometimes includes today's still unpublished bar.
    if not (len(years)-len(dates) in (0,1) and len(dates)==len(volumes)==len(prices)/4 and scale>0):
        raise ValueError('历史日线长度不符')
    rows = []
    for i in range(max(0,len(dates)-400),len(dates)):
        low,o,h,c = map(int,prices[4*i:4*i+4])
        vol = float(volumes[i])
        day = f'{years[i]}-{dates[i][:2]}-{dates[i][2:]}'
        if low<=0 or not 0<=min(o,c)<=max(o,c)<=h or not math.isfinite(vol) or vol<0:
            continue
        if rows and day<=rows[-1]['date']:
            raise ValueError('日线日期异常')
        rows.append(dict(date=day,open=(low+o)/scale,close=(low+c)/scale,high=(low+h)/scale,
                         low=low/scale,volume=vol))
    return rows


def yearly(code,end):
    year=int(end[:4])
    rows=[]
    for y in ([year-1,year] if end[5:7]<'11' else [year]):
        resp=requests.get(f'https://d.10jqka.com.cn/v6/line/hs_{code}/01/{y}.js', timeout=(3,6))
        resp.raise_for_status()
        text=resp.text
        data=json.loads(text[text.index('{'):text.rindex('}')+1])
        for line in data['data'].strip(';').split(';'):
            stamp,*values=line.split(',')
            day=datetime.strptime(stamp,'%Y%m%d').date().isoformat()
            o,h,l,c,v=map(float,values[:5])
            if all(map(math.isfinite,(o,c,h,l,v))) and 0<l<=min(o,c)<=max(o,c)<=h and v>=0:
                rows.append(dict(date=day,open=o,close=c,high=h,low=l,volume=v))
    return rows


def history(code,end):
    def fetch():
        response=requests.get('https://d.10jqka.com.cn/v6/line/hs_'+code+'/01/all.js',
                              headers={'User-Agent':'Mozilla/5.0'},timeout=(4,9))
        response.raise_for_status()
        text=response.text
        return parse_daily(json.loads(text[text.index('{'):text.rindex('}')+1]))
    for key in ('bars-'+code,'daily-ths-'+code,'year-ths-'+code):
        path=feeds.CACHE/(key+'.json')
        if path.exists():
            try:
                cached=json.loads(path.read_text(encoding='utf8'))
                rows=cached['rows']
                if rows and rows[-1]['date']>=end and datetime.fromtimestamp(
                        cached['at'],feeds.ZONE).strftime('%Y-%m-%d %H:%M')>=end+' 15:00':
                    return rows
            except (OSError,ValueError,KeyError,TypeError):
                pass
    path=feeds.CACHE/('daily-ths-'+code+'.json')
    ttl=0 if path.exists() and datetime.fromtimestamp(path.stat().st_mtime,feeds.ZONE).strftime(
        '%Y-%m-%d %H:%M')<end+' 15:00' else 3600
    rows=feeds.cached('daily-ths-'+code,ttl,fetch)['rows']
    if not rows:
        rows=feeds.cached('year-ths-'+code,3600,lambda:yearly(code,end))['rows']
    if not rows:
        rows=feeds.stock_history(code)['rows']
    if rows and rows[-1]['date']<end:
        try:
            prefix='sh' if code.startswith('6') else 'sz'
            daily=feeds.cached('daily-last-'+code,600,lambda:feeds.get_json('https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData',
                                 dict(symbol=prefix+code,scale=240,ma='no',datalen=5)))['rows']
            # Only append the final (unadjusted) close if the overlapping bar agrees.
            if (daily[-1]['day']==end and daily[-2]['day']==rows[-1]['date']
                    and abs(float(daily[-2]['close'])-rows[-1]['close'])<.011):
                latest={k:float(daily[-1][k]) for k in ('open','high','low','close','volume')}
                if all(math.isfinite(x) and x>0 for x in latest.values()) and latest['low']<=min(
                        latest['open'],latest['close'])<=max(latest['open'],latest['close'])<=latest['high']:
                    rows=rows+[dict(date=end,**latest)]
        except (requests.RequestException, ValueError, KeyError, IndexError, TypeError):
            pass
    return rows
