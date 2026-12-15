import unittest
from unittest.mock import patch

import httpx
from workshop import server


class IndexCandles(unittest.IsolatedAsyncioTestCase):
    async def test_historical_index_filters_before_aggregation(self):
        rows = [
            dict(date='2026-11-30', open=91, close=94, low=90, high=96, volume=50),
            dict(date='2026-12-01', open=95, close=96, low=93, high=99, volume=60),
            dict(date='2026-12-02', open=96, close=95, low=92, high=98, volume=30),
            dict(date='2026-12-03', open=95, close=111, low=89, high=114, volume=300,source='未来来源'),
        ]
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app),
                                     base_url='http://127.0.0.1:8765') as client:
            with patch.object(server.feeds,'index_history',return_value=dict(rows=rows,at=0,stale=False)), patch.object(
                    server,'archive',return_value={}):
                path='/api/context?index=000001&until=2026-12-02'
                original=(await client.get(path)).json()
                main=(await client.get(path+'&candles=main')).json()
                mini=(await client.get(path+'&candles=tile')).json()
        self.assertNotIn('candles',original)
        self.assertEqual(main['prices'],original['prices'])
        self.assertNotIn('2026-12-03',main['prices'])
        self.assertNotEqual(main['source'],'未来来源')
        self.assertEqual(main['candles']['week'],[['2026-12-02',91,95,90,99,140]])
        self.assertEqual(main['candles']['month'][-1],['2026-12-02',95,95,92,99,90])
        self.assertEqual(mini['candles'],dict(day=main['candles']['day']))

    def test_invalid_ohlc_is_never_invented_from_close(self):
        invalid=[dict(date='2026-12-01',close=5),
                 dict(date='2026-12-02',open=4,close=9,high=7,low=3,volume=1)]
        self.assertEqual(server.index_candles(invalid,'main'),dict(day=[],week=[],month=[]))
