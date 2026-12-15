import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from workshop import server
from workshop.market import market_math
from workshop.market import market_review


class ReviewRefresh(unittest.IsolatedAsyncioTestCase):
    def test_first_party_indicators_and_snapshot_calculation(self):
        bars=[{'date':'2026-12-14','open':10,'high':11,'low':9,'close':10.5,'volume':100},
              {'date':'2026-12-15','open':10.5,'high':12,'low':10,'close':11.5,'volume':200}]
        self.assertEqual(market_math.sma([1,2,3],2),[None,1.5,2.5])
        self.assertEqual(market_math.resample(bars,'week'),[{
            'date':'2026-12-15','open':10,'high':12,'low':9,'close':11.5,'volume':300}])
        snapshot=market_review.build_snapshot([
            {'code':'600001','name':'示例','price':11,'pre_close':10,'open':10,
             'high':11,'low':10,'chg':10,'diff':1,'volume':100,'amount':1000,'turnover':8,
             'float_cap':0,'total_cap':0,'symbol':'sh600001'}],
            '2026-12-15',{})
        self.assertEqual(snapshot['stats']['upCount'],1)
        self.assertEqual(snapshot['pools']['up'][0]['boards'],1)
        self.assertEqual(snapshot['source'],'公开行情 · 行情快照')

    def test_market_refresh_persists_to_workshop_copy(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'workshop.db'
            with patch.object(server,'DB',path), \
                 patch.object(server,'SOURCE_DB',Path(directory)/'missing.db'), \
                 patch.object(server.feeds,'index_history',return_value={'rows':[{'date':server.datetime.now(server.feeds.ZONE).date().isoformat()}],'stale':False}), \
                 patch.object(server.market_review,'fetch_market_rows',return_value=[
                     {'code':'600001','name':'示例','price':11,'pre_close':10,'open':10,
                      'high':11,'low':10,'chg':10,'diff':1,'volume':100,'amount':1000,
                      'turnover':8,'float_cap':0,'total_cap':0,'symbol':'sh600001'}]):
                server.init_review_store()
                self.assertTrue(server.refresh_market_snapshot())
                conn=sqlite3.connect(path)
                try:
                    payload=conn.execute('SELECT payload FROM snapshots').fetchone()[0]
                finally:
                    conn.close()
                self.assertEqual(json.loads(payload)['stats']['date'],server.datetime.now(server.feeds.ZONE).date().isoformat())

    async def test_review_uses_copied_store_and_reads_stages(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / 'review.db'
            conn=sqlite3.connect(db)
            try:
                conn.execute('CREATE TABLE snapshots(date TEXT PRIMARY KEY, payload TEXT)')
                conn.execute('CREATE TABLE review_versions(date TEXT, stage TEXT, captured_at INTEGER, payload TEXT)')
                conn.execute('CREATE TABLE klines(code TEXT,bar_date TEXT)')
                conn.commit()
            finally:
                conn.close()
            today=server.datetime.now(server.feeds.ZONE).date().isoformat()
            conn=sqlite3.connect(db)
            try:
                conn.execute('INSERT INTO review_versions VALUES (?,?,?,?)', (
                    today,'morning',1,json_payload(today)))
                conn.commit()
            finally:
                conn.close()
            with patch.object(server, 'DB', db), patch.object(server, 'SOURCE_DB', Path(directory) / 'missing.db'):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app),
                                             base_url='http://127.0.0.1:8765') as client:
                    result = (await client.get('/api/review?day=2026-12-15|morning')).json()
            self.assertIn('doc', result, result)
            self.assertEqual(result['doc']['versionStage'], 'morning')
            self.assertEqual(result['doc']['stats']['date'], today)

    def test_rebuild_uses_only_bars_through_target_date(self):
        first = {'code':'600001','date':'2026-12-10','o':10,'h':10,'l':10,'c':10,'v':100}
        target = {'code':'600001','date':'2026-12-11','o':11,'h':11,'l':11,'c':11,'v':100}
        future = {'code':'600001','date':'2026-12-12','o':100,'h':100,'l':100,'c':100,'v':100}
        with tempfile.TemporaryDirectory() as directory:
            db=Path(directory)/'review.db'
            conn=sqlite3.connect(db)
            try:
                conn.execute('CREATE TABLE review_versions(date TEXT,stage TEXT,captured_at INTEGER,payload TEXT)')
                conn.execute('CREATE TABLE snapshots(date TEXT,payload TEXT)')
                conn.commit()
            finally:
                conn.close()
            def fake_query(sql,params=()):
                if 'FROM universe' in sql:
                    return [('600001','示例')]
                if 'FROM snapshots' in sql:
                    return []
                if 'FROM klines' in sql:
                    return [('600001',r['date'],r['o'],r['h'],r['l'],r['c'],r['v']) for r in (first,target,future)]
                return []
            with patch.object(server,'query',side_effect=fake_query), \
                 patch.object(server,'DB',db):
                doc=server.rebuild_review('2026-12-11')
            self.assertEqual(doc['stats']['date'],'2026-12-11')
            self.assertEqual(doc['coverage']['concepts'],'缺失')
            self.assertAlmostEqual(doc['pools']['up'][0]['chg'],10)


if __name__ == '__main__':
    unittest.main()


def json_payload(day):
    return ('{"stats":{"date":"'+day+'","upCount":1,"downCount":0,'
            '"zhaCount":0,"sealRate":100,"brokenRate":0,"maxBoard":1}}')
