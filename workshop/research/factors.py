"""Matrix operations on dated panels. Only the bundled expressions are parsed."""
import ast
import json
import operator as op
from pathlib import Path

import numpy as np
import pandas as pd

FORMULAS = json.loads(Path(__file__).with_name('formulas.json').read_text())
TREES = [ast.parse(s, mode='eval').body for s in FORMULAS]
OPS = {ast.Add: op.add, ast.Sub: op.sub, ast.Mult: op.mul, ast.Div: op.truediv,
       ast.Pow: op.pow, ast.Lt: op.lt, ast.Eq: op.eq}
FIELDS = {'W':'成交均价', 'M':'市值', 'sector':'板块', 'industry':'行业', 'subindustry':'子行业'}


def needs(i):
    keys = {n.id for n in ast.walk(TREES[i-1]) if isinstance(n, ast.Name)}
    return sorted({FIELDS.get(k, '成交额') for k in keys if k in FIELDS or k.startswith('Amt')})


def choose(test, yes, no):
    values = np.where(test == 1, yes, no)
    return pd.DataFrame(values, index=test.index, columns=test.columns).where(test.notna())


def pair(x, y, func, rolling):
    if np.isscalar(y):
        return getattr(x.rolling(int(y)), rolling)()
    return func(x, y)


def wma(x, n):
    w = np.arange(1., int(n)+1)
    return x.rolling(int(n)).apply(np.dot, raw=True, args=(w/w.sum(),))


FUNCTIONS = {
    'Choose': choose, 'Abs': abs, 'Log': np.log, 'Sign': np.sign, 'Pow': op.pow,
    'Pct': lambda x: x.rank(axis=1, pct=True).where(x.count(axis=1) >= 2, axis=0),
    'Norm': lambda x: x.div(x.abs().sum(axis=1), axis=0),
    'Lag': lambda x,n: x.shift(int(n)), 'Diff': lambda x,n: x.diff(int(n)),
    'Pos': lambda x,n: x.rolling(int(n)).rank(pct=True),
    'Sum': lambda x,n: x.rolling(int(n)).sum(),
    'Prod': lambda x,n: x.rolling(int(n)).apply(np.prod, raw=True),
    'Std': lambda x,n: x.rolling(int(n)).std(),
    'Peak': lambda x,n: 1 + x.rolling(int(n)).apply(np.argmax, raw=True),
    'Bottom': lambda x,n: 1 + x.rolling(int(n)).apply(np.argmin, raw=True),
    'Corr': lambda x,y,n: x.rolling(int(n)).corr(y).clip(-1,1),
    'Cov': lambda x,y,n: x.rolling(int(n)).cov(y),
    'MinD': lambda x,n: x.rolling(int(n)).min(), 'MaxD': lambda x,n: x.rolling(int(n)).max(),
    'Min': lambda x,y: pair(x,y,np.minimum,'min'), 'Max': lambda x,y: pair(x,y,np.maximum,'max'),
    'Wma': wma, 'Demean': lambda x,g: x - x.T.groupby(g).transform('mean').T,
}


def calculate(i, data):
    if not 1 <= i <= len(TREES):
        raise ValueError('因子编号超出范围')
    def walk(node):
        if isinstance(node, ast.Name):
            if node.id.startswith('Amt'):
                return data['amount'].rolling(int(node.id[3:])).mean()
            return data[node.id]
        if isinstance(node, ast.Constant):
            return node.value
        if isinstance(node, ast.UnaryOp):
            return -walk(node.operand)
        if isinstance(node, ast.Call):
            return FUNCTIONS[node.func.id](*(walk(arg) for arg in node.args))
        if isinstance(node, ast.Compare):
            x, y = walk(node.left), walk(node.comparators[0])
            return OPS[type(node.ops[0])](x, y).astype(float).where(pd.notna(x) & pd.notna(y))
        if isinstance(node, ast.BinOp):
            x, y = walk(node.left), walk(node.right)
            if isinstance(node.op, ast.BitOr):
                return np.maximum(x, y)
            return OPS[type(node.op)](x, y)
        raise ValueError('未知算子')
    with np.errstate(all='ignore'):
        return walk(TREES[i-1]).replace([np.inf, -np.inf], np.nan)


def teaching_panel():
    rng = np.random.default_rng(101)
    def noise():
        return pd.DataFrame(rng.standard_normal((460, 48)))
    c = np.exp((noise()*.023).cumsum()) * np.geomspace(.7, 60, 48)
    o = c.shift().fillna(c.iloc[0])*np.exp(noise()*.01)
    h = np.maximum(o,c)*(1+.015*noise().abs())
    l = np.minimum(o,c)*(1-.015*noise().abs())
    v = np.exp(noise()*.35+14)
    # Include an oscillating series to exercise nested rank correlations.
    t = np.arange(len(c))
    c[0] = 10 + np.sin(t*2.5) + .1*np.cos(t*.17)
    o[0], h[0], l[0] = c[0]-.02, c[0]+.2, c[0]-.2
    v[0] = 1.5e6*(1+(-1.)**t*(.18+.0007*t)) / (c[0]-.005) * 10
    w = (h+l+o+c)/4
    groups = {k:np.arange(48)//size for k,size in [('sector',8),('industry',4),('subindustry',2)]}
    return dict(C=c,O=o,H=h,L=l,V=v,W=w,M=c*1e8,R=c.pct_change(),amount=w*v,**groups)


def previews():
    panel = teaching_panel()
    out = []
    for i in range(1,102):
        values = calculate(i, panel)
        tail = values.tail(64)
        quality = tail.count() + tail.nunique().clip(upper=2)*5
        # Prefer an ordinary simulated series over the periodic test fixture.
        quality.loc[0] -= 1
        series = tail[quality.idxmax()]
        out.append(dict(missing=needs(i), line=json.loads(series.to_json(orient='values'))))
    return out


if __name__ == '__main__':
    print(json.dumps(previews(), ensure_ascii=False))



