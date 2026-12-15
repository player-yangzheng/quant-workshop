"""Loopback-only workshop. External stores are never opened for writing."""
import json
import math
import os
import sqlite3
import threading
import time
import webbrowser
import asyncio
from contextlib import asynccontextmanager
from contextlib import closing
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
import re
import sys

import pandas as pd
import uvicorn
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route, Mount
from starlette.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .research.factors import previews, needs
from .research.backtest import study
from . import briefs
from .assistant.coach import chat
from .market import feeds, market_math, market_review
from .paths import ROOT
from .strategy import evolution, portfolio, radar, trend

SOURCE_DB = Path(os.getenv('FUPAN_DB', ROOT/'apps/Fupan/data/fupan.db'))
DB = Path(os.getenv('WORKSHOP_FUPAN_DB', ROOT/'data/feeds/fupan-workshop.db'))
PRICES = Path(os.getenv('QUANT_PRICES', ROOT/'apps/QuantLab/data/prices'))
COLUMNS = ['open','high','low','close','volume']


def init_review_store():
    DB.parent.mkdir(parents=True, exist_ok=True)
    if not DB.exists() and SOURCE_DB.is_file():
        with closing(sqlite3.connect(SOURCE_DB.resolve().as_uri()+'?mode=ro',uri=True)) as source:
            with closing(sqlite3.connect(DB)) as target:
                source.backup(target)
    with closing(sqlite3.connect(DB)) as db:
        db.execute('''CREATE TABLE IF NOT EXISTS snapshots (
            date TEXT PRIMARY KEY, ts INTEGER NOT NULL, payload TEXT NOT NULL)''')
        db.execute('''CREATE TABLE IF NOT EXISTS universe (
            code TEXT PRIMARY KEY, name TEXT NOT NULL, updated INTEGER NOT NULL)''')
        db.execute('''CREATE TABLE IF NOT EXISTS klines (
            code TEXT NOT NULL, bar_date TEXT NOT NULL, o REAL, c REAL, h REAL, l REAL, v REAL,
            updated_at INTEGER NOT NULL, PRIMARY KEY(code,bar_date))''')
        db.execute('''CREATE TABLE IF NOT EXISTS review_versions (
            date TEXT NOT NULL, stage TEXT NOT NULL, captured_at INTEGER NOT NULL,
            payload TEXT NOT NULL, PRIMARY KEY(date,stage))''')
        db.commit()


init_review_store()
_refresh_lock = threading.Lock()
_refresh_state = {'running':False,'started':None,'finished':None,'error':None}


def refresh_market_snapshot():
    if not _refresh_lock.acquire(blocking=False):
        return False
    _refresh_state.update(running=True,started=datetime.now(feeds.ZONE).isoformat(),error=None)
    started_clock=datetime.now(feeds.ZONE).strftime('%H:%M')
    try:
        day=datetime.now(feeds.ZONE).date().isoformat()
        index_feed=feeds.index_history('000001')
        if index_feed['stale'] or not index_feed['rows'] or index_feed['rows'][-1]['date']!=day:
            raise RuntimeError('指数行情尚未确认今天是交易日，未保存市场快照')
        raw=market_review.fetch_market_rows()
        codes=[row['code'] for row in raw]
        bars={}
        if codes:
            placeholders=','.join('?' for _ in codes)
            for code,date,o,h,l,c,v in query(
                    f'SELECT code,bar_date,o,h,l,c,v FROM klines WHERE code IN ({placeholders}) '
                    'AND bar_date<? ORDER BY code,bar_date',codes+[day]):
                bars.setdefault(code,[]).append((date,o,h,l,c,v))
        doc=market_review.build_snapshot(raw,day,bars)
        if doc.get('stats',{}).get('date'):
            clock=datetime.now(feeds.ZONE).strftime('%H:%M')
            captured=int(doc.get('ts') or datetime.now().timestamp()*1000)
            with closing(sqlite3.connect(DB)) as db:
                payload=json.dumps(doc,ensure_ascii=False)
                db.execute('INSERT OR REPLACE INTO snapshots(date,ts,payload) VALUES (?,?,?)',
                           (doc['stats']['date'],captured,payload))
                now=int(time.time())
                db.executemany('INSERT OR REPLACE INTO universe(code,name,updated) VALUES (?,?,?)',
                               [(row['code'],row['name'],now) for row in raw if row['code'] and row['name']])
                db.execute('''INSERT OR REPLACE INTO review_versions(date,stage,captured_at,payload)
                    VALUES (?,?,?,?)''',(doc['stats']['date'],'live',captured,payload))
                stage='morning' if '11:35'<=started_clock<'11:50' else 'close' if started_clock>='15:10' else None
                if stage:
                    db.execute('''INSERT OR IGNORE INTO review_versions(date,stage,captured_at,payload)
                        VALUES (?,?,?,?)''',(doc['stats']['date'],stage,captured,payload))
                db.commit()
        return True
    except Exception as exc:
        _refresh_state['error']=f'{type(exc).__name__}: {exc}'
        return False
    finally:
        _refresh_state.update(running=False,finished=datetime.now(feeds.ZONE).isoformat())
        _refresh_lock.release()


def start_review_refresh():
    thread=threading.Thread(target=refresh_market_snapshot,name='workshop-review-refresh',daemon=True)
    thread.start()


def query(sql, params=()):
    if not DB.is_file():
        return []
    with closing(sqlite3.connect(DB.resolve().as_uri()+'?mode=ro',uri=True)) as db:
        return db.execute(sql, params).fetchall()


def clean(df):
    df = df.set_index(pd.to_datetime(df.date).dt.strftime('%Y-%m-%d'))[COLUMNS].astype(float)
    df = df[~df.index.duplicated(keep='last')].sort_index().dropna()
    return df.loc[(df>0).all(axis=1) & (df.high>=df[['open','close']].max(axis=1))
                  & (df.low<=df[['open','close']].min(axis=1))]


@lru_cache(maxsize=1)
def load_samples(version):
    samples, meta = {}, []
    try:
        names = dict(query('SELECT code,name FROM universe'))
        bars = query('''SELECT code,bar_date,o,h,l,c,v FROM klines WHERE code IN
                        (SELECT code FROM klines GROUP BY code HAVING count(*)>=250) ORDER BY code,bar_date''')
    except sqlite3.Error:
        names, bars = {}, []
    def add(code, df, source):
        df = clean(df)
        if len(df) >= 3 and code not in samples:
            df.attrs['shares'] = source.startswith('QuantLab')
            samples[code] = df
            meta.append(dict(code=code, name=names.get(code,''), source=source, count=len(df),
                             begin=df.index[0], finish=df.index[-1]))
    for file in sorted(PRICES.glob('*_qfq.parquet')):
        code = file.name[:6]
        if re.fullmatch(r'\d{6}_qfq.parquet',file.name):
            add(code, pd.read_parquet(file),'QuantLab · 前复权')
    for code, df in pd.DataFrame(bars,columns=['code','date',*COLUMNS]).groupby('code'):
        add(code, df, 'Fupan · 缓存日线')
    return samples, meta


def samples():
    files = [DB, Path(str(DB)+'-wal'),*sorted(PRICES.glob('*_qfq.parquet'))]
    return load_samples(tuple((str(p),p.stat().st_mtime_ns) for p in files if p.is_file()))


def snapshot(day):
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    dates = [d for d, in query('''SELECT date FROM snapshots WHERE date<=?
        UNION SELECT date FROM review_versions WHERE date<=?
        UNION SELECT DISTINCT bar_date AS date FROM klines WHERE bar_date<=? ORDER BY date''',
        (today,today,today))]
    selected = day or today
    actual = dates[-1] if selected==today and dates else selected
    stage = None
    if day:
        requested_stage = day.partition('|')[2]
        if requested_stage in ('morning','close','live','rebuilt'):
            stage=requested_stage
            actual=day.partition('|')[0]
    rows = query('SELECT payload FROM review_versions WHERE date=? AND stage=?',(actual,stage)) if stage else []
    if not stage and selected==today:
        rows=query('SELECT payload FROM review_versions WHERE date=? ORDER BY captured_at DESC LIMIT 1',(today,))
        if rows: actual=today
    if not rows and not stage:
        rows = query('SELECT payload FROM snapshots WHERE date=?',(actual,))
    if not rows and not stage and selected!=today:
        rows = query('SELECT payload FROM review_versions WHERE date=? AND stage=?',(actual,'rebuilt'))
        if rows: stage='rebuilt'
    if not rows and stage=='rebuilt':
        rows = query('SELECT payload FROM review_versions WHERE date=? AND stage=?',(actual,'rebuilt'))
    doc = json.loads(rows[0][0]) if rows else None
    if doc and stage:
        doc['versionStage']=stage
        doc['source']={'morning':'Fupan 11:35 盘中快照','close':'Fupan 15:10 收盘快照',
                       'live':'Fupan 最新快照','rebuilt':'本地日线重建'}[stage]
    if doc:
        doc['mood'] = None if doc.get('coverage') else mood(doc)
    return dict(today=today, selected=selected, dates=dates, doc=doc)


def review_status(request):
    latest=query('SELECT date,stage,captured_at FROM review_versions ORDER BY captured_at DESC LIMIT 1')
    today=datetime.now(feeds.ZONE).date().isoformat()
    available=[stage for stage, in query('SELECT stage FROM review_versions WHERE date=?',(today,))]
    return JSONResponse(dict(refresh=_refresh_state,latest=dict(date=latest[0][0],stage=latest[0][1],
        capturedAt=latest[0][2]) if latest else None,available=available))


async def refresh_review(request):
    if not briefs.local_post(request):
        return JSONResponse({'error':'请从本机工坊打开。'},403)
    start_review_refresh()
    return JSONResponse(dict(started=True,refresh=_refresh_state),headers={'Cache-Control':'no-store'})


def rebuild_review(day):
    try:
        datetime.strptime(day,'%Y-%m-%d')
    except ValueError:
        raise ValueError('日期格式无效。')
    today=datetime.now(feeds.ZONE).date().isoformat()
    if day>=today:
        raise ValueError('历史重建只接受今天以前的日期。')
    known_by=datetime.strptime(day,'%Y-%m-%d').replace(tzinfo=feeds.ZONE)+timedelta(days=1)
    names=dict(query('SELECT code,name FROM universe WHERE updated<?',(int(known_by.timestamp()),)))
    archived=query('SELECT payload FROM snapshots WHERE date<=? ORDER BY date DESC LIMIT 1',(day,))
    if archived:
        source=json.loads(archived[0][0])
        historical_rows=[*(source.get('leaders') or []),*(source.get('hot') or []),
                         *(x for values in (source.get('pools') or {}).values() for x in values)]
        names.update({x['code']:x['name'] for x in historical_rows if x.get('code') and x.get('name')})
    rows=query('''SELECT code,bar_date,o,h,l,c,v FROM klines
                  WHERE bar_date<=? ORDER BY code,bar_date''',(day,))
    # Keep each symbol's local history so limit streaks are computed without future bars.
    by_code={}
    for code,date,o,h,l,c,v in rows:
        if code not in by_code: by_code[code]=[]
        by_code[code].append((date,o,h,l,c,v))
    up=[]; broken=[]; down=[]; scanned=0
    for code,bars in by_code.items():
        upto=[bar for bar in bars if bar[0]<=day]
        if not upto: continue
        date,o,h,l,c,v=upto[-1]
        if date!=day or len(upto)<2: continue
        prev=upto[-2][4]
        name=names.get(code,'')
        if not name or not prev or not c: continue
        chg=(c/prev-1)*100
        lim=market_review.limit_pct(code,name)
        streak=0
        for i in range(len(upto)-1,0,-1):
            before=upto[i-1][4]; close=upto[i][4]
            if not before or not close or (close/before-1)*100 < lim-.35: break
            streak+=1
        window=sum(1 for i in range(max(1,len(upto)-10),len(upto))
                   if upto[i-1][4] and (upto[i][4]/upto[i-1][4]-1)*100>=lim-.35)
        row={'code':code,'name':name,'chg':chg,'boards':streak,'days':window,
             'daysText':f'{window}天{streak}板' if streak<window else f'{streak}连板' if streak>1 else '首板',
             'amount':0,'turnover':0,'reason':'','concepts':[],'score':None}
        kind=market_review.classify(row)
        scanned+=1
        if kind=='up': up.append(row)
        elif kind=='zb': broken.append(row)
        elif kind=='dt': down.append(row)
    max_board=max((int(row['boards']) for row in up),default=0)
    stats={'date':day,'prevDate':'','upCount':len(up),'downCount':len(down),
           'zhaCount':len(broken),'lianbanCount':sum(row['boards']>=2 for row in up),
           'maxBoard':max_board,'prevMaxBoard':None,'yMaxBoard':None,
           'sealRate':round(100*len(up)/max(1,len(up)+len(broken)),1),
           'brokenRate':round(100*len(broken)/max(1,len(up)+len(broken)),1),
           'scanned':scanned,'sectors':[]}
    doc={'ts':int(datetime.now(feeds.ZONE).timestamp()*1000),'stats':stats,'leaders':up[:12],
         'ladder':[],'hot':[],
         'pools':{'up':up,'lb':[],'zb':broken,'dt':down},'compare':{},'chongci':[],
         'drawdown':[],'mood':None,'source':'本地日线重建','coverage':{'scanned':scanned,
         'concepts':'缺失','sealAndIntraday':'缺失','nameSource':'目标日期以前的股票名称表'}}
    payload=json.dumps(doc,ensure_ascii=False)
    with closing(sqlite3.connect(DB)) as db:
        db.execute('''INSERT OR REPLACE INTO review_versions(date,stage,captured_at,payload)
                      VALUES (?,?,?,?)''',(day,'rebuilt',doc['ts'],payload))
        db.commit()
    return doc


async def rebuild_review_endpoint(request):
    if not briefs.local_post(request):
        return JSONResponse({'error':'请从本机工坊打开。'},403)
    try:
        body=await request.json()
        doc=await run_in_threadpool(rebuild_review,str(body.get('day','')))
        return JSONResponse(dict(**doc,selected=doc['stats']['date']+'|rebuilt'),headers={'Cache-Control':'no-store'})
    except ValueError as exc:
        return JSONResponse({'error':str(exc)},400)


def mood(doc):
    return market_review.mood_score(doc)


def archive(until):
    timeline = {}
    for day, payload in query('SELECT date,payload FROM snapshots WHERE date<=? ORDER BY date',(until,)):
        doc = json.loads(payload)
        s = doc['stats']
        timeline[day] = dict(mood=mood(doc),up=s['upCount'],down=s['downCount'],
                             high=s['maxBoard'],broken=s['zhaCount'],seal=s['sealRate'],
                             leaders=[x['name'] for x in doc.get('leaders',[])[:3]])
    for day,payload in query('''SELECT date,payload FROM review_versions WHERE date<=? AND stage='rebuilt'
                                ORDER BY captured_at''',(until,)):
        if day in timeline: continue
        doc=json.loads(payload); stats=doc['stats']
        timeline[day]=dict(mood=None,up=stats['upCount'],down=stats['downCount'],
                           high=stats['maxBoard'],broken=stats['zhaCount'],seal=stats['sealRate'],
                           leaders=[])
    return timeline


def context(request):
    code = request.query_params.get('index','000985')
    if code not in feeds.INDEXES:
        return JSONResponse({'error':'未知指数'},400)
    until = request.query_params.get('until') or datetime.now(feeds.ZONE).date().isoformat()
    feed = feeds.index_history(code)
    daily = [r for r in feed['rows'] if r['date']<=until]
    prices = {r['date']:r['close'] for r in daily}
    result = dict(name=feeds.INDEXES[code],prices=prices,archive=archive(until),
                  source=daily[-1].get('source','腾讯行情') if daily else '',
                  stale=feed['stale'],at=feed['at'])
    mode = request.query_params.get('candles')
    if mode in ('main','tile'):
        result['candles'] = index_candles(daily,mode)
    return JSONResponse(result)


def index_candles(daily,mode):
    # Caller has already truncated by date. Never let later sessions enter a partial week/month.
    clean = []
    for bar in daily:
        fields = [bar.get(k) for k in ('open','close','low','high','volume')]
        if not all(isinstance(v,(int,float)) and math.isfinite(v) for v in fields):
            continue
        o,c,lo,hi,volume = fields
        if 0<lo<=min(o,c)<=max(o,c)<=hi and volume>=0:
            clean.append(bar)
    periods = ('day','week','month') if mode=='main' else ('day',)
    return {period:[[b[k] for k in ('date','open','close','low','high','volume')]
                    for b in market_math.resample(clean,period)[-500 if mode=='main' else -30:]]
            for period in periods}


def stock_bars(code, until, period, latest=False):
    local = [dict(date=d,open=o,high=h,low=l,close=c,volume=v) for d,o,h,l,c,v in
             query('SELECT bar_date,o,h,l,c,v FROM klines WHERE code=? AND bar_date<=? ORDER BY bar_date',
                   (code,until)) if None not in (o,h,l,c,v)]
    source = 'Fupan 本地日线'
    if len(local)<120 or latest:
        remote = feeds.stock_history(code)
        online = [r for r in remote['rows'] if r['date']<=until]
        if online and (not local or online[-1]['date']>=local[-1]['date']) and (latest or len(online)>=len(local)):
            local = online
            source = '腾讯行情' + (' · 缓存' if remote['stale'] else '')
    return dict(bars=market_math.enrich(market_math.resample(local,period),period),source=source)


def bars(request):
    p = request.query_params
    code = p.get('code','')
    period = p.get('period','day')
    if not re.fullmatch(r'\d{6}',code) or period not in market_math.PERIODS:
        return JSONResponse({'error':'代码或周期无效'},400)
    today = datetime.now(feeds.ZONE).date().isoformat()
    return JSONResponse(stock_bars(code, min(p.get('until') or today,today),period,p.get('latest')=='1'))


def news(request):
    return JSONResponse(feeds.news())


def catalog(request):
    return JSONResponse(dict(samples=samples()[1], missing=[needs(i) for i in range(1,102)]))


def review(request):
    try:
        return JSONResponse(snapshot(request.query_params.get('day')))
    except (sqlite3.Error, KeyError, ValueError):
        return JSONResponse(dict(error='无法读取 Fupan 快照，请检查本地数据库。'),status_code=503)


@lru_cache(maxsize=1)
def preview_data():
    return previews()


def pictures(request):
    return JSONResponse(preview_data())


async def test(request):
    try:
        cfg = await request.json()
        result = await run_in_threadpool(lambda:study(samples()[0],cfg))
        return JSONResponse(result)
    except (ValueError, KeyError, TypeError, OverflowError, AttributeError) as err:
        return JSONResponse(dict(error=str(err) or '请检查参数'), status_code=400)


async def discovery(request):
    return await radar.endpoint(request, samples)


async def strategy(request):
    if not briefs.local_post(request):
        return JSONResponse({'error':'请从本机工坊打开。'},403)
    try:
        cfg = await request.json()
        if not isinstance(cfg,dict):
            raise ValueError('请检查输入。')
        data = []
        result = await run_in_threadpool(trend.run, cfg, samples, data)
        result['exits'] = await run_in_threadpool(evolution.prepare,data,result)
        if cfg.get('explain') is True:
            await trend.explain(result)
        return JSONResponse(result, headers={'Cache-Control':'no-store'})
    except (ValueError, TypeError, OverflowError) as e:
        return JSONResponse({'error': str(e) if isinstance(e,ValueError) else '参数无效。'},400)
    except (OSError, sqlite3.Error):
        return JSONResponse({'error':'无法读取本地样本或档案。'},503)


@asynccontextmanager
async def lifespan(app):
    async with briefs.lifespan(app):
        task=asyncio.create_task(review_refresh_loop())
        try:
            yield
        finally:
            task.cancel()
            try: await task
            except asyncio.CancelledError: pass


async def review_refresh_loop():
    while True:
        now=datetime.now(feeds.ZONE)
        clock=now.strftime('%H:%M')
        today=now.date().isoformat()
        have_close=bool(query('SELECT 1 FROM review_versions WHERE date=? AND stage=? LIMIT 1',(today,'close')))
        started_at=datetime.fromisoformat(_refresh_state['started']) if _refresh_state['started'] else None
        close_refresh_missing=not started_at or started_at.date()!=now.date() or started_at.strftime('%H:%M')<'15:10'
        due_after_close=clock>='15:10' and clock<'15:30' and not have_close and close_refresh_missing
        regular_refresh='09:25'<=clock<'15:10'
        if now.weekday()<5 and (regular_refresh or due_after_close):
            cooldown_elapsed=(not _refresh_state['finished'] or
                (now-datetime.fromisoformat(_refresh_state['finished'])).total_seconds()>=900)
            if not _refresh_state['running'] and cooldown_elapsed:
                start_review_refresh()
        await asyncio.sleep(60)


app = Starlette(lifespan=lifespan, routes=[Route('/api/catalog',catalog),Route('/api/review',review),
    Route('/api/review/status',review_status),Route('/api/review/refresh',refresh_review,methods=['POST']),
    Route('/api/review/rebuild',rebuild_review_endpoint,methods=['POST']),
    Route('/api/chat',chat,methods=['POST']),
    Route('/api/design',chat,methods=['POST']),
    Route('/api/radar',discovery,methods=['POST']),
    Route('/api/portfolio',portfolio.endpoint,methods=['POST']),
    Route('/api/evolve',evolution.endpoint,methods=['POST']),
    Route('/api/trend',strategy,methods=['POST']),
    Route('/api/briefs/settings',briefs.endpoint,methods=['POST']),
    Route('/api/briefs',briefs.endpoint,methods=['GET','POST']),
    Route('/api/news',news), Route('/api/context',context), Route('/api/bars',bars),
    Route('/api/previews',pictures), Route('/api/test',test,methods=['POST']),
    Mount('/',app=StaticFiles(directory=ROOT/'dist',html=True,check_dir=False))])


def main():
    port = int(os.getenv('WORKSHOP_PORT','8765'))
    threading.Thread(target=preview_data,daemon=True).start()
    if '--open' in sys.argv:
        threading.Timer(1.5, lambda:webbrowser.open(f'http://127.0.0.1:{port}/')).start()
    uvicorn.run(app,host='127.0.0.1',port=port,timeout_graceful_shutdown=2)
