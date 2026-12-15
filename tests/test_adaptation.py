from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch
import httpx
from workshop.strategy import portfolio as p
from workshop.strategy import regime
from workshop import server
from test_portfolio import sample, replay


def contexts(data):
    data['market']={d:dict(state='平稳') for d in data['days']}
    return data


class Adaptation(TestCase):
    def test_regime_prefix_and_breadth(self):
        index={i:100+i for i in range(20)}
        pool={i:set(range(20)) for i in index}
        full=regime.regimes(index,pool)
        self.assertEqual(full[10]['votes'],3)
        pool[12]={40}
        index[12]=98
        changed=regime.regimes(index,pool)
        self.assertEqual(full[11],changed[11])
        self.assertEqual(changed[12]['state'],'偏弱')
        self.assertEqual(changed[12]['average'],20)

    def test_gates_filter_entries_and_never_look_at_next_open_for_signals(self):
        d=contexts(sample())
        first,second=d['days'][:2]
        d['market'][first]['state']='偏弱'
        self.assertFalse(any(x['passBuy'] for x in p.candidates(d,first,p.FILTER,set())))
        self.assertTrue(any(x['passBuy'] for x in p.candidates(d,first,p.BASE,set())))
        d['market'][first]['state']='活跃'
        before=replay(d,p.FILTER)
        d['quotes']['600000'][second].update(open=11,high=12)
        after=replay(d,p.FILTER)
        self.assertEqual(before['diary'][0],after['diary'][0])
        self.assertEqual(after['events'][0]['status'],'跳过')
        self.assertEqual(before['events'][0]['status'],'成交')

    def test_exit_day_extremes_and_future_prices_cannot_affect_review(self):
        d=contexts(sample())
        report=replay(d)
        review=regime.review(d,report)
        t=report['trades'][0]
        d['quotes'][t['code']][t['day']].update(high=120,low=.2)
        self.assertEqual(regime.review(d,report),review)
        self.assertEqual(review['summary']['losses'],4)
        self.assertLess(review['rows'][0]['peak'],10)

    def test_training_score_alone_is_insufficient(self):
        active=dict(stats=dict(ending=1,rate=50),score=0,blocks=[0,1,2])
        t=dict(stats=dict(ending=10,rate=52,count=12),score=5,blocks=[0,0,12])
        self.assertEqual(p.screening(active,t,8),'分段不稳定')
        self.assertFalse(p.screening(active,dict(t,blocks=[1,2,1]),8))
        reference=dict(ending=1,draw=3,rate=42)
        proposed=dict(count=5,ending=2,draw=4,rate=60)
        self.assertFalse(p.approval(reference,proposed))
        for change in (dict(count=2),dict(rate=34),dict(draw=6),dict(ending=-1)):
            self.assertTrue(p.approval(reference,{**proposed,**change}))

    def test_compound_revision_and_schema(self):
        diagnosis=dict(contrasts=[dict(tag='弱市',loss=4,win=0)],losses=5,wins=1,paths={})
        result=list(p.revise(p.BASE,diagnosis,None))
        self.assertEqual(result[0]['market'],'avoid')
        self.assertTrue(all(p.valid(r) for r in result))
        self.assertFalse(p.valid(dict(p.BASE,firm=1)))
        self.assertFalse(p.valid(dict(p.BASE,market='custom')))
        self.assertFalse(p.valid(dict(p.BASE,opening=-1)))


class WalkForward(IsolatedAsyncioTestCase):
    async def test_six_rounds_freeze_and_anonymous_feedback(self):
        data=contexts(sample(90))
        # Use lexically ordered synthetic keys.
        with patch.object(p,'suggest',return_value=[p.PROFILE]) as ai:
            r=await p.study(data,True,lambda *x:None,6)
            self.assertEqual(len(r['rounds']),6)
            self.assertEqual(ai.call_count,6)
            first=ai.call_args_list[:]
            for quotes in data['quotes'].values():
                for day in data['days'][63:]:
                    quotes[day]['close']=200
            other=await p.study(data,True,lambda *x:None,6)
            self.assertEqual(r['rounds'],other['rounds'])
            self.assertEqual(first,ai.call_args_list[6:])
            self.assertNotIn('600000',str(first))
            self.assertNotIn('标的',str(first))
        for stage in r['rounds']:
            self.assertLess(stage['through'],stage['reviewStart'])
            self.assertLess(stage['reviewEnd'],stage['start'])
        self.assertEqual(r['rounds'][-1]['start'],r['adaptiveTest']['stats']['begin'])

    async def test_invalid_budget_rejected(self):
        origin='http://127.0.0.1:8765'
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app),base_url=origin) as client:
            for budget in (0,True,100):
                resp=await client.post('/api/portfolio',json={'start':True,'budget':budget},
                                       headers={'origin':origin})
                self.assertEqual(resp.status_code,400)
