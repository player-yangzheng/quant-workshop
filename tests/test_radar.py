from datetime import datetime
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch
import httpx
from workshop.strategy import radar
from workshop import server


def row(i,sector='行业甲',name='标的'):
    return dict(code=f'{i:06}',name=name+str(i),sector=sector,price=11,amount=1e8+i,change=10,streak=1)


class RadarTests(TestCase):
    def test_multi_day_ranking_requires_persistence_and_breadth(self):
        days=['1','2','3']
        daily={'1':[row(1),row(2),row(3,'旧热点'),row(6,'独苗')],
               '2':[row(2),row(4,'旧热点'),row(6,'独苗')],
               '3':[row(1),row(1),row(5,'新热点'),row(6,'独苗')]}
        sectors=radar.rank(days,daily,[row(1),row(7),row(8,name='*ST')])
        self.assertEqual(len(sectors),1)
        first=sectors[0]
        self.assertEqual(first['counts'],[2,1,1])
        self.assertEqual(first['score'],15)
        self.assertEqual(first['breadth'],2)
        self.assertEqual([r['code'] for r in first['rows']],['000001','000007'])

    def test_two_pools_and_deduplication(self):
        latest=[row(i) for i in range(1,13)]
        strong=[row(i) for i in range(10,30)]
        groups=radar.rank([1,2],{1:latest,2:latest},strong)
        chosen=groups[0]['rows']
        self.assertEqual(sum(r['sealed'] for r in chosen),3)
        self.assertEqual(len(set(r['code'] for r in chosen)),6)
        self.assertEqual(groups[0]['available'],29)

    def test_input_quality_and_mismatched_dates(self):
        raw=dict(c='600001',n='样本',p=11000,amount=3e8,hybk='行业',zdp=10)
        rows=radar.normalize([raw,raw,{},dict(raw,n='ST样本',c='600002'),dict(raw,p='nan',c='600003')])
        self.assertEqual(len(rows),1)
        bars=[{'date':'2026-12-10','close':10},{'date':'2026-12-11','close':11}]
        self.assertTrue(radar.matches(rows[0],bars,'2026-12-11'))
        self.assertFalse(radar.matches(rows[0],bars,'2026-12-14'))
        self.assertFalse(radar.matches(dict(rows[0],change=8),bars,'2026-12-11'))

    def test_no_prior_day_substitution(self):
        now=datetime(2026,12,14,15,30)
        self.assertEqual(radar.expected(now.replace(hour=14)),'2026-12-11')
        with patch.object(radar.feeds,'index_history',return_value={'rows':[{'date':'2026-12-11'}]}):
            with self.assertRaises(ValueError):
                radar.compute(3,lambda:({},[]),now)

    def test_risk_rejection_and_limit_up_guard(self):
        now=datetime(2026,12,14,15,30)
        bars=[{'date':'2026-12-11','close':10}]*158+[{'date':'2026-12-14','close':11}]
        ok=dict(close=11,flat='买入',entryReason='通过',checks=[('甲',True,''),('乙',True,'')],
                averages={'10':10.9},validation=dict(count=2,wins=2,rate=100,net=3,draw=1),
                fallback=False,params=(5,5,10))
        with patch.object(radar.trend,'prices',return_value=(bars,'','')),patch.object(
                radar.trend,'analyze',return_value=ok),patch.object(radar.trend,'notices',return_value=('',[],'已查询公告标题')):
            lead=radar.inspect_stock(dict(row(1),sealed=True,appearances=2),'2026-12-14',now,None)
            self.assertFalse(lead['buy'])
            with patch.object(radar.trend,'evidence',return_value=[dict(effect='风险拦截')]):
                veto=radar.inspect_stock(dict(row(2),sealed=False),'2026-12-14',now,None)
            self.assertEqual(radar.shortlist([None,veto]),[])
            weak=dict(lead,code='000003',rate=0,buy=True)
            self.assertEqual(radar.shortlist([lead,weak,veto])[0]['code'],'000003')


class RadarWeb(IsolatedAsyncioTestCase):
    async def test_server_restricts_inputs(self):
        base='http://127.0.0.1:8765'
        async with httpx.AsyncClient(base_url=base,transport=httpx.ASGITransport(server.app)) as c:
            self.assertEqual((await c.post('/api/radar',json={'window':3})).status_code,403)
            self.assertEqual((await c.post('/api/radar',json={'window':20},headers={'origin':base})).status_code,422)
            with patch.object(radar,'scan',return_value={'sectors':[]}),patch.object(radar,'review') as model:
                r=await c.post('/api/radar',json={'window':3},headers={'origin':base})
                self.assertEqual(r.status_code,200)
                model.assert_not_called()
