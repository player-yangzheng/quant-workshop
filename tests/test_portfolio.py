import unittest
from unittest.mock import patch
import httpx
from workshop.strategy import portfolio as p
from workshop.strategy import portfolio_data as source
from workshop import server
from workshop.market import feeds


def sample(size=20):
    days = [f'2026-09-{i:02}' for i in range(1,size+1)]
    picks, quotes = {}, {}
    for i, day in enumerate(days):
        groups=[]
        for k in range(6):
            code = f'60000{k}'
            item = dict(code=code, name=f'标的{k}', hits=1, chain=1, amount=100)
            groups.append(dict(name=f'题材{k}',old=None,score=15,count=1,leaders=[item]))
            price = 10 if i<3 else 9
            quotes.setdefault(code,{})[day] = dict(date=day,open=price,close=price+.2,low=price-.3,high=price+.3,
                 prev=price,volume=1000,gap=2 if i<3 else -8,ma={5:10,10:10,20:9},renew=False,
                 factors=dict.fromkeys(p.FACTORS,True),trend=True,rising=True)
        picks[day]={3:groups,5:groups}
    return dict(days=days,index=dict.fromkeys(days,100),quotes=quotes,picks=picks,meta={})


def replay(data, rule=p.BASE):
    return p.simulate(data,data['days'],dict.fromkeys(data['days'],('V0',rule)),True)


class Account(unittest.TestCase):
    def test_shared_cap_and_next_session(self):
        data=sample()
        report=replay(data)
        self.assertEqual(report['diary'][0]['holds'],[])
        self.assertEqual(len(report['diary'][1]['holds']),4)
        self.assertEqual(report['stats']['count'],4)
        self.assertEqual(report['stats']['wins'],0)
        self.assertTrue(all(t['entry']<t['day'] for t in report['trades']))
        self.assertTrue(all(e['signal']<e['day'] for e in report['events']))
        for day,point in zip(report['diary'],report['curve']):
            self.assertGreaterEqual(day['cash'],0)
            self.assertAlmostEqual(day['cash']+sum(h['qty']*h['mark'] for h in day['holds']),point['nav'],2)
        self.assertAlmostEqual(report['curve'][-1]['nav'],p.CAPITAL+sum(t['profit'] for t in report['trades']),1)
        self.assertGreater(report['stats']['draw'],10)

    def test_locked_buy_skipped_exit_deferred(self):
        data=sample()
        data['quotes']['600000'][data['days'][1]]['volume']=0
        del data['quotes']['600001'][data['days'][4]]
        r=replay(data)
        self.assertEqual(r['stats']['stale'],1)
        self.assertEqual({e['status'] for e in r['events']},{'跳过','成交','顺延'})
        t=next(t for t in r['trades'] if t['code']=='600001')
        self.assertEqual(t['day'],data['days'][5])

    def test_holding_marked_not_closed_at_end(self):
        data=sample(3)
        r=replay(data)
        self.assertEqual(r['stats']['open'],4)
        self.assertIsNone(r['stats']['rate'])
        self.assertGreater(r['stats']['ending'],0)

    def test_reduction_then_addition_and_full_sale(self):
        data=sample()
        for bars in data['quotes'].values():
            bars[data['days'][2]]['pause']={2:dict(fading=True,band=.5,before=3,now=0)}
            bars[data['days'][3]]['renew']=True
            bars[data['days'][4]]['protect']=True
        r=replay(data,dict(p.BASE,exit='half2'))
        self.assertEqual([e['action'] for e in r['events'] if e['code']=='600000'],['买入','减半','加回','清仓'])
        self.assertAlmostEqual(r['curve'][-1]['nav'],p.CAPITAL+sum(t['profit'] for t in r['trades']),1)

    def test_no_current_limit_and_no_tomorrow(self):
        days=list(range(17))
        pools={i:[dict(code=f'60000{i%2}',name='标的',sector='科技',streak=1,amount=20)] for i in days}
        picks=source.themes(days[:15],pools,3)
        self.assertEqual([x['code'] for x in picks[0]['leaders']],['600001'])
        pools[15]=[]
        self.assertEqual(source.themes(days[:15],pools,3),picks)

    def test_daily_decode_and_validation(self):
        history=dict(sortYear=[[2026,2]],dates='1214',price='930,2,23,6',priceFactor=100,volumn='300')
        row=source.parse_daily(history)[0]
        self.assertEqual((row['date'],row['open'],row['high'],row['low'],row['close']),('2026-12-14',9.32,9.53,9.3,9.36))
        with self.assertRaises(ValueError):
            source.parse_daily(dict(history,price='930,2'))
        for invalid in [dict(cap=True), dict(need=4),dict(factors=['eval']),dict(code='exec'),dict(exit='sell')]:
            self.assertFalse(p.valid({**p.BASE,**invalid}))

    def test_index_prefix_and_cutoff(self):
        def run(key,ttl,fetch):
            return {'rows': fetch()}
        with patch.object(feeds,'cached',side_effect=run),patch.object(feeds,'daily',return_value=[{'date':'2026-12-10'}]) as fetch:
            feeds.index_history('399006')
            fetch.assert_called_with('sz399006',True)
            feeds.index_history('000001')
            fetch.assert_called_with('sh000001',True)


class WalkForward(unittest.IsolatedAsyncioTestCase):
    async def test_future_prices_do_not_change_feedback_or_orders(self):
        data=sample()
        with patch.object(p,'suggest',return_value=[]) as model:
            first=await p.study(data,True,lambda *args:None)
            feedback=model.call_args_list[:]
            for bars in data['quotes'].values():
                for day in data['days'][14:]:
                    bars[day].update(close=100,renew=True)
            other=await p.study(data,True,lambda *args:None)
        self.assertEqual(feedback,model.call_args_list[2:])
        self.assertNotIn('标的',str(feedback))
        self.assertTrue(feedback[1].args[0]['feedback'])
        self.assertEqual(first['adaptive']['diary'][:14],other['adaptive']['diary'][:14])
        self.assertEqual(first['versions'],other['versions'])
        self.assertEqual(len(first['adaptiveTest']['curve']),6)
        self.assertEqual(first['adaptiveTest']['diary'][0]['holds'],[])

    async def test_endpoint_only_local(self):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app),
                                     base_url='http://127.0.0.1:8765') as client:
            res=await client.post('/api/portfolio',json={'start':True},headers={'origin':'https://example.org'})
            self.assertEqual(res.status_code,403)
