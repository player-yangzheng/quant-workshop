import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch
import requests
from workshop.market import feeds
from workshop import server


class Feeds(unittest.TestCase):
    def test_cache_fallback(self):
        with TemporaryDirectory() as temp, patch.object(feeds,'CACHE',Path(temp)), patch.object(feeds,'LAST_FAILURE',{}):
            live=feeds.cached('offline',60,lambda:[1])
            self.assertFalse(live['stale'])
            self.assertEqual(feeds.cached('offline',60,lambda:self.fail('unexpected fetch')),live)
            def offline():
                raise requests.Timeout()
            old=feeds.cached('offline',0,offline)
            self.assertTrue(old['stale'])
            self.assertEqual(old['rows'],live['rows'])
            self.assertEqual(old['at'],live['at'])

    def test_two_sources_and_deduplication(self):
        with patch.object(feeds,'get_json',return_value={'result':{'data':{'feed':{'list':[
            {'create_time':'2026-12-01 08:00:00','rich_text':'<b>例子</b>'}]}}}}):
            first=feeds.flashes('新浪财经')
        with patch.object(feeds,'get_json',return_value={'data':{'fastNewsList':[
            {'code':'1234','showTime':'2026-12-01 08:01:00','summary':'例子。'}]}}):
            second=feeds.flashes('东方财富')
        self.assertEqual(first[0]['text'],'例子')
        self.assertEqual(feeds.merge(first+second),second)

    def test_symbol_and_price_fields(self):
        with patch.object(feeds,'get_json',return_value={'data':{'sh000985':{'day':[
            ['2026-12-01',10,11,12,9,333],['2026-12-02',10,20,12,9,222]]}}}):
            valid=feeds.daily('sh000985',True)
            self.assertEqual(len(valid),1)
            self.assertEqual((valid[0]['close'],valid[0]['high'],valid[0]['volume']),(11,12,333))
        with self.assertRaises(ValueError):
            feeds.index_history('000000')

    def test_cut_before_resampling(self):
        bars=[dict(date='2026-12-0'+str(i),open=10,high=10+i,low=9,close=10+i,volume=100)
              for i in [1,2,3,4]]
        with patch.object(server,'query',return_value=[]),patch.object(feeds,'stock_history',return_value={'rows':bars,'stale':False}):
            week=server.stock_bars('000001','2026-12-03','week')['bars']
            self.assertEqual(len(week),1)
            self.assertEqual((week[0]['d'],week[0]['c'],week[0]['v']),('2026-12-03',13,300))
