from datetime import datetime, timedelta
import math
import unittest
from unittest.mock import patch

import httpx

from workshop import briefs
from workshop import server
from workshop.strategy import trend


def prices(n=650):
    result = []
    for i in range(n):
        day = (datetime(2024,1,1)+timedelta(days=i)).strftime('%Y-%m-%d')
        price = 25 + i*.04 + 1.2*math.sin(i/5)
        result.append(dict(date=day,open=price-.05,close=price,low=price-.5,high=price+.2,volume=200))
    return result


class Rules(unittest.TestCase):
    def test_holdout_cannot_change_selection(self):
        rows = trend.features(prices())
        base = trend.optimize(rows, 15)
        self.assertEqual(len(base['candidates']),12)
        self.assertFalse(base['fallback'])
        for row in rows:
            if row['date'] >= base['split']:
                row['close'] *= 0.7
                row['trend'] = False
        other = trend.optimize(rows,15)
        self.assertEqual(other['chosen'],base['chosen'])
        self.assertEqual(other['candidates'],base['candidates'])
        self.assertEqual(other['validation']['count'],0)
        self.assertIsNone(other['validation']['rate'])
        self.assertTrue(trend.optimize(rows[:100],15)['fallback'])

    def test_interval_and_price_refresh_after_close(self):
        self.assertEqual(trend.interval(4,5),[37.6,96.4])
        self.assertIsNone(trend.interval(0,0))
        bars = prices()
        now = datetime.strptime(bars[-1]['date']+' 15:05:00', briefs.FMT)
        partial = (now-timedelta(minutes=20)).replace(tzinfo=trend.feeds.ZONE).timestamp()
        with patch.object(briefs,'clock',return_value=now), patch.object(trend,'archived',return_value=([],set())), patch.object(
                trend.feeds,'stock_history',return_value={'rows':bars,'stale':False,'at':partial}), patch.object(
                trend.feeds,'cached',return_value={'rows':bars,'stale':True,'at':partial}) as refresh:
            r=trend.run(dict(code='000001',until=bars[-1]['date']),lambda:({},[]))
            refresh.assert_called_once()
            self.assertEqual(r['finish'],bars[-2]['date'])

    def test_next_open_and_delayed_sell(self):
        rows = prices(4)
        for i,row in enumerate(rows):
            row.update(open=[8,10,11,12][i],high=13,low=7)
        rows[2].update(low=11,high=11)
        def rule(r,p):
            return (r is rows[0], r is rows[1], '跌破', [])
        with patch.object(trend,'signal',side_effect=rule):
            run=trend.simulate(rows,trend.DEFAULT,10)
            self.assertEqual(run['net'],19.9)
            self.assertEqual(run['trades'][0]['entryDate'],rows[1]['date'])
            self.assertEqual(run['trades'][0]['exitDate'],rows[3]['date'])
            self.assertEqual(trend.simulate(rows[:3],trend.DEFAULT,10)['count'],0)
            rows[1].update(low=10, high=10)
            self.assertEqual(trend.simulate(rows,trend.DEFAULT,10)['skipped'],1)

    def test_issuer_evidence_requires_direct_match_and_valid_time(self):
        t = datetime(2026,12,12,16)
        def item(text,stamp='2026-12-12 12:00:00'):
            return dict(text=text,time=stamp,source='示例',url='https://example.org')
        rows=[item('行业传闻'),item('示例公司被立案','2026-12-13 10:00:00'),
              item('网传示例公司被立案'),item('示例公司被立案情况')]
        filing=[item('关于被立案的公告')]
        match=trend.evidence('000001','示例公司',t,filing,rows)
        self.assertEqual(len(match),3)
        self.assertEqual({r['effect'] for r in match},{'风险拦截','风险同词','仅供核对'})
        cleared=trend.evidence('000001','示例公司',t,[item('撤销退市风险警示')],rows)
        self.assertTrue(all(r['effect']=='仅供核对' for r in cleared))

    def test_risk_veto_can_override_valid_entry(self):
        bars = prices()
        rows=trend.features(bars)
        idx=next(i for i,row in enumerate(rows) if i>120 and trend.signal(row,trend.DEFAULT)[0])
        subset=bars[:idx+60]
        self.assertEqual(trend.analyze(subset,15,False,[],set())['flat'],'买入')
        self.assertEqual(trend.analyze(subset,15,False,[dict(effect='风险拦截')],set())['flat'],'观望')

    def test_hidden_tail_and_incomplete_bar_do_not_leak(self):
        bars=prices()
        now=datetime.strptime(bars[-1]['date']+' 14:55:00',briefs.FMT)
        with patch.object(briefs,'clock',return_value=now),patch.object(trend,'archived',return_value=([],set())), patch.object(
                trend,'current_materials',side_effect=AssertionError('future news')),patch.object(
                trend.feeds,'stock_history',return_value={'rows':bars,'stale':False}):
            cfg={'code':'000001','hide':True}
            first=trend.run(cfg,lambda:({},[]))
            self.assertEqual(first['finish'],bars[-5]['date'])
            for b in bars[-4:]:
                b['close'] *= 30
            self.assertEqual(first,trend.run(cfg,lambda:({},[])))


class TrendHTTP(unittest.IsolatedAsyncioTestCase):
    async def test_origin_and_validation(self):
        base='http://127.0.0.1:8765'
        async with httpx.AsyncClient(base_url=base,transport=httpx.ASGITransport(server.app)) as c:
            self.assertEqual((await c.post('/api/trend',json={})).status_code,403)
            for cfg in [dict(code='000001',fee=-1),dict(code='bad'),dict(code='000001',until='2100-12-01')]:
                r=await c.post('/api/trend',json=cfg,headers={'origin':base})
                self.assertEqual(r.status_code,400)
