from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch

import httpx
from workshop.strategy import evolution as ev
from workshop import server
from workshop.strategy import trend
from test_trend import prices


HALF = dict(days=2, band=2, action='half', terms=[], need=0)
RULE = dict(HALF, terms=['dry'], need=1)


def scenario():
    rows = trend.features(prices(73))
    for i, row in enumerate(rows):
        row.update(close=10, open=10, high=11, low=9, renew=i == 5, protect=i == 7)
        row['ma'][10] = 9
    rows[2]['pause'] = {2: dict(fading=True, band=1, before=4, now=0)}
    return rows


class PositionTests(TestCase):
    def test_matches_legacy_and_future_prices_cannot_change_features(self):
        rows = trend.features(prices())
        old = trend.simulate(rows, trend.DEFAULT, 15)
        new = ev.replay(ev.enrich(rows), trend.DEFAULT, 15, None)
        for k in ('net', 'draw', 'count', 'wins', 'open', 'rate'):
            self.assertEqual(old[k], new[k])
        self.assertEqual(rows[:80], ev.enrich(trend.features(prices(139))))

    def test_requires_fading_and_consolidation(self):
        rows = trend.features(prices(66))
        for row, value in zip(rows, [10, 10, 11, 11, 12, 12, 12]):
            row['close'] = value
        today = ev.enrich(rows)[-1]
        self.assertTrue(ev.trigger(today, HALF))
        self.assertFalse(ev.trigger(today, RULE))
        today['pause'][2]['band'] = 2.01
        self.assertFalse(ev.trigger(today, HALF))
        today['pause'][2].update(band=1, fading=False)
        self.assertFalse(ev.trigger(today, HALF))

    @patch.object(trend, 'signal', return_value=(True, False, '', []))
    def test_partial_sale_uses_cash_then_protects(self, _):
        rows = scenario()
        first = ev.replay(rows[:5], trend.DEFAULT, 100, HALF)
        self.assertEqual(first['state'], '半仓等转强')
        self.assertEqual(first['ending'], -0.5)
        self.assertEqual(first['count'], 0)
        self.assertNotIn('after', first['events'][1])
        result = ev.replay(rows, trend.DEFAULT, 100, HALF)
        self.assertEqual([e['action'] for e in result['events']], ['买入','减半','加回','清仓'])
        self.assertEqual([e['day'] for e in result['events']], [rows[i]['date'] for i in (1,3,6,8)])
        self.assertEqual(result['count'], 1)
        self.assertAlmostEqual(result['trades'][0]['net'], -1.495)
        self.assertEqual(result['state'], '等新信号')
        self.assertEqual(result['afterCount'], 2)

    @patch.object(trend, 'signal', return_value=(True, False, '', []))
    def test_locked_exit_and_no_churn(self, _):
        rows = scenario()
        rows[3]['volume'] = 0
        result = ev.replay(rows, trend.DEFAULT, 0, dict(HALF, action='exit'))
        self.assertEqual([e['day'] for e in result['events']], [rows[i]['date'] for i in (1,4,6,8)])
        self.assertEqual(result['events'][1]['signal'], rows[2]['date'])
        rows[6]['volume'] = 0
        blocked = ev.replay(rows, trend.DEFAULT, 0, dict(HALF, action='exit'))
        self.assertEqual(blocked['skipped'], 1)
        self.assertFalse(blocked['open'])

    def test_cutoff_signals_reflect_position(self):
        rows = scenario()
        snapshot = ev.readout(rows[2], HALF)
        self.assertEqual([r['action'] for r in snapshot['actions']], ['减半', '保留半仓', '等新信号'])
        self.assertEqual(ev.decision(rows[5], HALF, 'half', 3)[0], '加回')
        self.assertEqual(ev.decision(rows[5], HALF, 'waiting', 0)[0], '买入')
        self.assertIsNone(ev.decision(rows[2], HALF, 'full', 1))
        self.assertEqual(ev.decision(rows[7], HALF, 'full', 1)[0], '清仓')

    def test_reject_code_and_excess(self):
        self.assertTrue(ev.valid(RULE))
        for invalid in [dict(terms=['eval']), dict(days=True), dict(need=2), dict(code='pass'),
                        dict(action='short'), dict(terms=['weak','weak']), dict(band=10)]:
            self.assertFalse(ev.valid({**RULE, **invalid}))


class EvolutionTests(IsolatedAsyncioTestCase):
    async def test_feedback_and_one_held_out_result(self):
        train, test = ['train'], [dict(hidden=True, close=11, ma={10:10}, terms={'dry':True}, pause={2:dict(before=2,now=0,band=1,fading=True)})]
        def simulate(rows, params, cost, rule):
            score = rule['band'] if rule else 0
            return dict(count=8, wins=5, rate=62.5, ending=score, draw=1, afterCount=6,
                        afterUp=4, afterMean=3)
        rules = [[RULE], [RULE, dict(RULE, band=3)]]
        with patch.object(ev, 'propose', side_effect=rules) as propose, patch.object(
                ev, 'replay', side_effect=simulate) as replay:
            result = await ev.evolve((train, test, trend.DEFAULT, 15))
        self.assertEqual(len(result['rounds']), 2)
        self.assertEqual(result['chosen']['training']['ending'], 3)
        self.assertEqual(len(propose.call_args_list[1].args[0]['feedback']), 1)
        self.assertNotIn('hidden', str(propose.call_args_list))
        self.assertEqual([c.args[0] for c in replay.call_args_list], [train,train,train,test])

    async def test_failure_does_not_expose_test(self):
        with patch.object(ev, 'propose', side_effect=ValueError('超时')), patch.object(
                ev, 'replay', wraps=ev.replay) as replay:
            data = await ev.evolve((scenario(), [], trend.DEFAULT, 15))
        self.assertEqual(data['warning'], '超时')
        self.assertIsNone(data['chosen'])
        self.assertEqual(replay.call_count, 1)

    async def test_endpoint_origin_and_expiry(self):
        base = 'http://127.0.0.1:8765'
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app), base_url=base) as client:
            for origin, status in [('https://example.com', 403), (base, 400)]:
                res = await client.post('/api/evolve', json={'id':'expired'}, headers={'origin':origin})
                self.assertEqual(res.status_code, status)
