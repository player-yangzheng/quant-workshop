import unittest
import numpy as np
import pandas as pd
from workshop.research import factors
from workshop.research import backtest as research


def bars():
    c=np.arange(12.,32.)
    df=pd.DataFrame({'open':c-.5,'high':c+1,'low':c-1,'close':c,'volume':c*100})
    df.index=pd.bdate_range("2026-01-01",periods=len(c)).strftime('%Y-%m-%d')
    return df


class Workshop(unittest.TestCase):
    def test_all_previews(self):
        pictures=factors.previews()
        self.assertEqual(len(pictures),101)
        self.assertEqual(sum(not x['missing'] for x in pictures),39)
        for i,item in enumerate(pictures,1):
            self.assertEqual(len(item['line']),64)
            self.assertTrue(any(x is not None for x in item['line']),i)

    def test_reference_formula(self):
        panel=factors.teaching_panel()
        expected=(panel['C']-panel['O'])/(panel['H']-panel['L']+.001)
        pd.testing.assert_frame_equal(factors.calculate(101,panel),expected)
        self.assertIn('成交均价',factors.needs(5))

    def test_no_future_leak(self):
        panel=factors.teaching_panel()
        before=factors.calculate(1,panel)
        panel['C'].iloc[-10:]*=4
        after=factors.calculate(1,panel)
        pd.testing.assert_frame_equal(before.iloc[:-10],after.iloc[:-10])

    def test_t1_and_nonoverlap(self):
        df=bars().assign(score=1)
        events=research.history(df,df.score.eq(1),1,0)['events']
        self.assertEqual([events[0][k] for k in ['signal','start','end']],list(df.index[:3]))
        self.assertTrue(all(b['signal']>=a['end'] for a,b in zip(events,events[1:])))
        self.assertRaises(ValueError,research.history,df,df.score.eq(1),0,0)

    def test_locked_and_incomplete_intervals(self):
        df=bars().assign(score=1)
        df.loc[df.index[1],'high']=df.low.iloc[1]
        result=research.history(df,df.score.eq(1),2,0)
        self.assertNotEqual(result['events'][0]['start'],df.index[1])
        self.assertGreaterEqual(result['skipped'],2)

    def test_delayed_exit_uses_close_and_chains_after_cost(self):
        df = bars().iloc[:6].copy().assign(score=1)
        df.loc[df.index[2], 'high'] = df.low.iloc[2]
        result = research.history(df, df.score.eq(1), 1, 10)
        first, second = result['events']
        self.assertEqual(first['end'], df.index[3])
        self.assertEqual(second['signal'], first['end'])
        expected = (df.close.iloc[3]/df.open.iloc[1]) * (df.close.iloc[5]/df.open.iloc[4]) * .999**2
        self.assertAlmostEqual(result['curve'][-1][1], (expected-1)*100, places=4)
        self.assertEqual(result['curve'][0][1], 0)

    def test_break_seal_distinction(self):
        prices=pd.DataFrame([10,10.4,11.44])
        p={k:prices for k in 'OCLV'}
        p['H']=pd.DataFrame([10,11,11.44])
        self.assertEqual(research.metric(p,'break',5,10).iloc[1:,0].tolist(),[1,0])
        self.assertEqual(research.metric(p,'seal',5,10).iloc[1:,0].tolist(),[0,1])

    def test_study_range_cost_and_validation(self):
        df=bars()
        args=dict(key='alpha101',side='ge',threshold=0,hold=2,days=5,limit=10,cost=20,
                  begin=df.index[3],finish=df.index[16],code='example')
        result=research.study({'example':df},args)
        self.assertEqual(len(result['curve']),14)
        expected=((df.close.iloc[6]/df.open.iloc[4])*.998-1)*100
        self.assertAlmostEqual(result['events'][0]['change'],expected,places=4)
        for patch in [{'key':'alpha5'},{'days':0},{'side':'unknown'},{'begin':'2030-01-01'}]:
            self.assertRaises(ValueError,research.study,{'example':df},args|patch)
