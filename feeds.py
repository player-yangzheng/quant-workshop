"""Public, fixed-source market feeds. Cache the last good response per source."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html import unescape
from pathlib import Path
from threading import Lock
import json
import math
import re
import time

import requests

ZONE = timezone(timedelta(hours=8))
CACHE = Path(__file__).resolve().parent / 'data' / 'feeds'
INDEXES = {'000985': '中证全指', '000300': '沪深 300', '000001': '上证指数', '399001':'深证成指', '399006':'创业板指', '000905':'中证 500', '000852':'中证 1000'}
LOCKS = [Lock() for _ in range(32)]
LAST_FAILURE = {}


def get_json(url, params):
    result = requests.get(url, params=params, timeout=(3, 5))
    result.raise_for_status()
    return result.json()


def cached(key, ttl, fetch):
    with LOCKS[hash(key) % len(LOCKS)]:
        path = CACHE / (key + '.json')
        try:
            old = json.loads(path.read_text(encoding='utf8'))
            if time.time() - old['at'] < ttl and old['rows']:
                return old
        except (OSError, ValueError, KeyError, TypeError):
            old = {'at': None, 'rows': []}
        fallback = {**old, 'stale': True}
        if time.time() - LAST_FAILURE.get(key, 0) < 15:
            return fallback
        try:
            rows = fetch()
            if not rows:
                raise ValueError('empty feed')
        except (requests.RequestException, ValueError, KeyError, TypeError, IndexError, AttributeError):
            LAST_FAILURE[key] = time.time()
            return fallback
        data = dict(at=int(time.time()), rows=rows, stale=False)
        try:
            CACHE.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix('.tmp')
            tmp.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False), encoding='utf8')
            tmp.replace(path)
        except OSError:
            pass
        return data


def plain(text):
    return ' '.join(unescape(re.sub('<[^>]*>', '', str(text or ''))).split())


def flashes(source):
    if source == '新浪财经':
        payload = get_json('https://zhibo.sina.com.cn/api/zhibo/feed', dict(
            page=1, page_size=20, zhibo_id=152, tag_id=0, dire='f', dpc=1, pagesize=20, type=1))
        records = [(r['create_time'], plain(r['rich_text']), 'https://finance.sina.com.cn/7x24/')
                   for r in payload['result']['data']['feed']['list']]
    else:
        payload = get_json('https://np-weblist.eastmoney.com/comm/web/getFastNewsList', dict(
            client='web', biz='web_724', fastColumn=102, sortEnd='', pageSize=40, req_trace=int(time.time()*1000)))
        records = [(r['showTime'], plain(r.get('summary') or r.get('title')),
                    'https://finance.eastmoney.com/a/' + str(r['code']) + '.html')
                   for r in payload['data']['fastNewsList'] if str(r.get('code','')).isdigit()]
    return [dict(time=t, text=s, source=source, url=u) for t,s,u in records
            if s and re.fullmatch(r'\d{4}-\d\d-\d\d \d\d:\d\d:\d\d', t)]


def merge(items):
    seen, result = set(), []
    for row in sorted(items, key=lambda x:x['time'], reverse=True):
        key = re.sub(r'[\W_]+', '', row['text'])
        if key and key not in seen:
            result.append(row)
            seen.add(key)
    return result


def news():
    sources = {'新浪财经':'sina','东方财富':'eastmoney'}
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = {name:pool.submit(cached, key, 25, lambda n=name:flashes(n)) for name,key in sources.items()}
    items, status = [], []
    for name, job in jobs.items():
        feed = job.result()
        status.append(dict(name=name, at=feed['at'], stale=feed['stale']))
        items.extend(feed['rows'])
    return dict(items=merge(items), status=status)


def daily(symbol, index):
    days = 2000 if index else 660
    for host in ['web.ifzq.gtimg.cn', 'ifzq.gtimg.cn']:
        try:
            result = get_json('https://'+host+'/appstock/app/fqkline/get',
                              {'param':f'{symbol},day,,,{days},qfq'})
            data = result['data'][symbol]
            raw = data.get('qfqday') or data.get('day') or []
            rows = {}
            for record in raw:
                day = record[0]
                if not re.fullmatch(r'\d{4}-\d\d-\d\d',day):
                    continue
                o,c,h,l,v = map(float, record[1:6])
                if all(map(math.isfinite,(o,c,h,l,v))) and 0<l<=min(o,c)<=max(o,c)<=h and v>=0:
                    rows[day] = dict(date=day,open=o,close=c,high=h,low=l,volume=v)
            if rows:
                return [rows[d] for d in sorted(rows)]
        except (requests.RequestException, KeyError, ValueError, IndexError, TypeError, AttributeError):
            continue
    return []


def index_history(code):
    if code not in INDEXES:
        raise ValueError('不支持此指数')
    symbol=('sz' if code.startswith('399') else 'sh')+code
    def fetch():
        rows=daily(symbol,True)
        if rows:
            return rows
        if code=='000985':
            end=datetime.now(ZONE)
            data=get_json('https://www.csindex.com.cn/csindex-home/perf/index-perf',
                          dict(indexCode=code, startDate=(end-timedelta(days=3300)).strftime('%Y%m%d'),
                               endDate=end.strftime('%Y%m%d')))
            for item in data['data']:
                if item.get('indexCode')!=code or not item.get('tradingVol'):
                    continue
                day=datetime.strptime(item['tradeDate'],'%Y%m%d').date().isoformat()
                price={k:float(item[k]) for k in ('open','close','high','low')}
                if all(math.isfinite(x) and x>0 for x in price.values()):
                    rows.append(dict(date=day,**price,volume=float(item['tradingVol']),source='中证指数'))
            return sorted(rows,key=lambda r:r['date'])[-2000:]
        raw=get_json('https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData',
                     dict(symbol=symbol,scale=240,ma='no',datalen=2000))
        for r in raw:
            day=datetime.strptime(r['day'],'%Y-%m-%d').date().isoformat()
            o,h,l,c,v=(float(r[k]) for k in ('open','high','low','close','volume'))
            if all(map(math.isfinite,(o,c,h,l,v))) and 0<l<=min(o,c)<=max(o,c)<=h and v>=0:
                rows.append(dict(date=day,open=o,close=c,high=h,low=l,volume=v,source='新浪财经'))
        return sorted(rows,key=lambda row:row['date'])
    result=cached('index-'+code, 600, fetch)
    if result['rows'] and result['rows'][-1]['date']<'2020-01-01':
        return cached('index-'+code, 0, fetch)
    return result


def stock_history(code):
    if not re.fullmatch(r'\d{6}',code):
        raise ValueError('无效的股票代码')
    prefix = 'sh' if code.startswith('6') else 'bj' if code.startswith(('4','8','92')) else 'sz'
    return cached('bars-'+code, 3600, lambda:daily(prefix+code, False))
