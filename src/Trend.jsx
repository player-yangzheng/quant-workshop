import React, { useState, useRef, useEffect } from 'react'
import * as ec from 'echarts/core'
import { ScanLine, CheckCircle2, Circle, Newspaper, ChartNoAxesCombined } from 'lucide-react'
import { api } from './core'
import { Heading } from './Research'
import './trend.css'
import { ExitStudy, Timeline } from './ExitStudy'
import { Radar } from './Radar'

const pct = (x) => (x == null ? '—' : x + '%')
const params = (p) => p[0] + ' 日回踩 · 偏离 ≤ ' + p[1] + '% · ' + p[2] + ' 日退出线'
function TrendGraph({ rows, stats }) {
  const node = useRef(),
    hintNode = useRef()
  useEffect(() => {
    const chart = ec.init(node.current)
    const markers = (action, label, color) => ({
      name: action,
      type: 'scatter',
      symbolSize: 20,
      symbolOffset: [0, action === '买入' || action === '加回' ? 13 : -13],
      z: 8,
      itemStyle: { color, opacity: 1 },
      label: { show: true, formatter: label, fontSize: 11, color: '#fff' },
      data: stats.events.filter((e) => e.action === action).map((e) => [e.day, e.price]),
    })
    chart.setOption({
      animation: false,
      grid: { left: 49, right: 18, top: 18, bottom: 68 },
      tooltip: { trigger: 'axis', confine: true, renderMode: 'richText', axisPointer: { type: 'cross' } },
      xAxis: { type: 'category', data: rows.map((r) => r[0]), axisLabel: { hideOverlap: true } },
      yAxis: { scale: true, splitLine: { lineStyle: { color: '#edf0f6' } } },
      dataZoom: [
        { type: 'slider', height: 19, bottom: 12, startValue: Math.max(0, rows.length - 100), end: 100 },
      ],
      series: [
        {
          name: '日线',
          type: 'candlestick',
          data: rows.map((r) => r.slice(1, 5)),
          itemStyle: { color: '#dc475d', color0: '#07957e', borderColor: '#dc475d', borderColor0: '#07957e' },
        },
        ...[5, 10, 20, 60].map((n, i) => ({
          type: 'line',
          name: 'MA' + n,
          showSymbol: false,
          lineStyle: { width: 1.5 },
          color: ['#bd680b', '#405bf5', '#9247c7', '#62708a'][i],
          data: rows.map((r) => r[5 + i]),
        })),
        markers('买入', '买', '#dc475d'),
        markers('清仓', '卖', '#078971'),
        markers('减半', '减', '#ba710b'),
        markers('加回', '加', '#5165d6'),
      ],
    })
    const tradeByDate = new Map(stats.events.map((e) => [e.day, e]))
    const annotation = hintNode.current
    const hint = annotation.textContent
    chart.on('updateAxisPointer', ({ axesInfo }) => {
      const x = axesInfo?.find((a) => a.axisDim === 'x')
      const trade = tradeByDate.get(rows[x?.value]?.[0])
      annotation.textContent = trade
        ? trade.signal +
          ' 收盘发出信号，' +
          trade.day +
          ' 开盘 ' +
          trade.price +
          ' 元' +
          trade.action +
          ' · ' +
          trade.reason
        : hint
    })
    const observer = new ResizeObserver(() => {
      if (node.current?.clientWidth) chart.resize()
    })
    observer.observe(node.current)
    return () => {
      observer.disconnect()
      annotation.textContent = hint
      chart.dispose()
    }
  }, [rows, stats])
  return (
    <>
      <div className="trendGraph" ref={node} role="img" aria-label="样本外日线、均线和模拟买卖、加减仓记录" />
      <p ref={hintNode} className="exitHint">
        指向带标记的交易日，查看信号时间和原因。
      </p>
    </>
  )
}
function Results({ data: d, held }) {
  const [selection, select] = useState(0)
  const [report, save] = useState(null)
  const options = report?.chosen ? [...d.exits.fixed, report.chosen] : d.exits.fixed
  const stats = options[selection].stats
  const action = held ? d.held : d.flat
  return (
    <>
      <div className="trendCols">
        <section className="panel trendVerdict">
          <div className="row spread wrapLine">
            <h2>
              <ScanLine />
              {d.name} {d.code}
            </h2>
            <span className="tag">
              {d.historical ? '历史截点' : '最近收盘'} · {held ? '已持仓' : '空仓'}
            </span>
          </div>
          <div className="trendAction">
            <strong className={action === '买入' ? 'riseInk' : action === '卖出' ? 'fallInk' : ''}>
              {action}
            </strong>
            <span>{held ? d.exitReason : d.entryReason}</span>
          </div>
          <p>
            日线截至 {d.finish}　收盘 {d.close} 元　{d.source}
          </p>
          <p>
            资讯截至 {d.cutoff}　{d.cfg.tune && !d.fallback ? '训练期胜率优选' : '默认规则'}
          </p>
          <p>{params(d.params)}。收盘跌破退出线或 5 日线低于 10 日线时触发卖出。</p>
          <p>空仓时看买入条件，持仓时只看退出条件。规则建议用于研究，未接入账户或下单。</p>
        </section>
        <section className="panel trendChecks">
          <h2>买入条件逐项核对</h2>
          {d.checks.map(([k, yes, why]) => (
            <div key={k} className={'trendCheck ' + (yes ? 'pass' : '')}>
              {yes ? <CheckCircle2 aria-label="通过" /> : <Circle aria-label="未通过" />}
              <b>{k}</b>
              <span>{why}</span>
            </div>
          ))}
          <p>
            重大风险公告会拦截买点。公告和新闻出现相同风险词，且收盘跌破 5 日线时，提前触发退出。传闻不参与。
          </p>
        </section>
      </div>
      <section className="panel">
        <div className="row spread wrapLine">
          <h2>
            <ChartNoAxesCombined />
            样本外验证
          </h2>
          <span className="tag">
            {d.split} 至 {d.finish}
          </span>
        </div>
        <ExitStudy
          data={d}
          session={d.exits.id}
          options={options}
          selection={selection}
          select={select}
          report={report}
          save={save}
        />
        <div className="trendMetrics">
          {[
            ['扣费后胜率', pct(stats.rate)],
            ['盈利 / 已结束', stats.wins + ' / ' + stats.count + ' 笔'],
            ['已实现复合收益', pct(stats.net)],
            ['收盘最大回撤', pct(stats.draw)],
            ['默认规则胜率', pct(d.baseline.rate)],
          ].map(([label, value]) => (
            <div key={label}>
              <small>{label}</small>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
        {stats.interval && (
          <p>
            胜率 95% 参考区间为 {stats.interval[0]}%～{stats.interval[1]}%（Wilson
            法）。交易之间可能相关，仅帮助判断样本有多不稳定。
          </p>
        )}
        {stats.count < 20 && (
          <p className="trendWarn">
            {stats.count
              ? '已结束交易不足 20 笔，胜率容易受个别结果影响。'
              : '没有已结束交易，无法估计胜率。'}
          </p>
        )}
        <p>
          训练期从 {d.trainBegin} 开始，占可用信号日期的前 70%。
          {d.fallback
            ? '没有组合达到 8 笔训练门槛，沿用默认参数。'
            : '训练期胜率最高的合格组合为 ' +
              params(d.chosen) +
              '，盈利 ' +
              d.train.wins +
              ' / ' +
              d.train.count +
              ' 笔。'}
          后 30% 从空仓开始，只验证，不参与选参。
        </p>
        <p>
          历史图和统计只测量价规则。验证期 {d.validationDays} 个交易日里有 {d.coverage}{' '}
          天存过简报。公告拦截效果未经历史验证，不能把这里的胜率当作本次买入的成功概率。
        </p>
        <div className="row wrapLine trendLegend">
          {Object.entries(d.averages).map(([k, v], i) => (
            <span key={k} style={{ color: ['#bd680b', '#405bf5', '#9247c7', '#62708a'][i] }}>
              MA{k}　{v}
            </span>
          ))}
        </div>
        <p>
          红色「买」为新开仓，金色「减」为卖出一半，蓝色「加」为用剩余现金加回，绿色「卖」为清仓。标记对应开盘成交日。
        </p>
        <TrendGraph rows={d.chart} stats={stats} />
        <Timeline stats={stats} />
        <p>
          收盘后判断，下一交易日开盘模拟成交。买入当日不卖出。一字行情跳过买入、顺延卖出。每笔扣 {d.cost}{' '}
          基点。跳过 {stats.skipped} 笔，未结束 {Number(stats.open)}{' '}
          笔。收盘回撤含持仓浮动，已实现收益只统计完全平仓的交易。历史复权数据可能经事后修订。
        </p>
        <details>
          <summary>逐笔买卖和退出原因 · {stats.count} 笔</summary>
          <div className="trendTable">
            <table>
              <thead>
                <tr>
                  {['买入信号', '买入日 / 开盘价', '卖出信号', '卖出日 / 开盘价', '退出原因', '净收益'].map(
                    (s) => (
                      <th key={s}>{s}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {stats.trades.map((t) => (
                  <tr key={t.signal}>
                    <td>{t.signal}</td>
                    <td>
                      {t.entryDate} / {t.entry}
                    </td>
                    <td>{t.sellSignal}</td>
                    <td>
                      {t.exitDate} / {t.exitPrice}
                    </td>
                    <td>{t.reason}</td>
                    <td>{pct(t.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details>
          <summary>比较 12 组训练参数</summary>
          <p>
            优先选至少有 8 笔已结束交易的高胜率组合。并列时先看扣费收益，再看较小回撤。默认组合为 10
            日回踩、5% 偏离、10 日退出。
          </p>
          <div className="trendTable">
            <table>
              <thead>
                <tr>
                  <th>参数</th>
                  <th>盈利 / 总数</th>
                  <th>胜率</th>
                  <th>收益</th>
                  <th>回撤</th>
                </tr>
              </thead>
              <tbody>
                {d.candidates.map((c) => (
                  <tr key={c.params.join()}>
                    <td>
                      {c.params.join() === d.chosen.join() ? '◆ ' : ''}
                      {params(c.params)}
                    </td>
                    <td>
                      {c.wins} / {c.count}
                    </td>
                    <td>{pct(c.rate)}</td>
                    <td>{pct(c.net)}</td>
                    <td>{pct(c.draw)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>
      <section className="panel">
        <h2>
          <Newspaper />
          个股相关材料 · {d.evidence.length} 条
        </h2>
        <p>{d.status.join('　·　')}</p>
        <p>
          近七日内只列公告代码或公司名称、代码直接命中的材料。只核对了公告标题和来源。多处转载可能来自同一信源。
        </p>
        {!d.evidence.length && (
          <p className="trendWarn">截至该时点没有匹配证据。本次仅依据日线规则，缺少消息不表示没有风险。</p>
        )}
        {d.model && (
          <p>
            {d.model} {d.ai?.length ? '· 仅整理材料，编号对应下方原文' : ''}
          </p>
        )}
        {d.ai?.map((g, i) => (
          <div key={i} className="trendNote">
            <b>{g.topic}</b>　{g.summary}　[{g.refs.join('、')}]
          </div>
        ))}
        {d.evidence.map((m, i) => (
          <article key={i}>
            <div className="row wrapLine">
              <span className="tag">{m.effect}</span>
              <small>
                #{i + 1} · {m.time} · {m.match}
              </small>
              <a href={m.url} rel="noreferrer" target="_blank">
                {m.source} ↗
              </a>
            </div>
            <h3>{m.text}</h3>
            <p>{m.reason}</p>
          </article>
        ))}
      </section>
    </>
  )
}
export function Trend({ catalog, active }) {
  const [choice, select] = useState(null)
  function enter(code) {
    select({ code })
    window.scrollTo(0, 0)
  }
  return (
    <>
      <div hidden={!!choice}>
        <Radar active={active && !choice} enter={enter} />
      </div>
      {choice && (
        <div>
          <button
            type="button"
            className="radarReturn"
            onClick={() => {
              select(null)
              window.scrollTo(0, 0)
            }}
          >
            ← 返回板块选股
          </button>
          <StockStudy catalog={catalog} active={active} initial={choice.code} />
        </div>
      )}
    </>
  )
}

function StockStudy({ catalog, active, initial }) {
  const [code, type] = useState(initial),
    [until, cut] = useState(''),
    [hide, mask] = useState(false),
    [held, hold] = useState(false)
  const [fee, cost] = useState(15),
    [tune, optimize] = useState(true),
    [explain, enable] = useState(false)
  const [result, show] = useState(null),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const cfg = { code, until, hide, fee, tune, explain: explain && !until && !hide }
  const dirty = !!result && JSON.stringify(cfg) !== JSON.stringify(result.cfg)
  useEffect(() => {
    if (active && !code && !result && catalog.samples.length) type(catalog.samples[0].code)
  }, [active, catalog])
  const autoRun = useRef(false)
  useEffect(() => {
    if (initial && !autoRun.current) {
      autoRun.current = true
      run()
    }
  }, [initial])
  async function run(e) {
    e?.preventDefault()
    if (busy) return
    fail('')
    wait(true)
    try {
      const data = await api('trend', cfg)
      show({ ...data, cfg })
    } catch (err) {
      fail(err.message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="trendDesk">
      <Heading name="个股分析" desc="先看趋势，再检查回踩、消息出处和相同规则在历史上的表现。">
        <div className="row chips">
          <button aria-pressed={!held} className={!held ? 'active' : ''} onClick={() => hold(false)}>
            空仓
          </button>
          <button aria-pressed={held} className={held ? 'active' : ''} onClick={() => hold(true)}>
            已持仓
          </button>
        </div>
      </Heading>
      <form className="panel" onSubmit={run}>
        <div className="trendForm">
          <label>
            个股代码
            <input
              required
              list="trendSymbols"
              pattern="[0-9]{6}"
              maxLength={6}
              inputMode="numeric"
              placeholder="六位代码"
              value={code}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          <datalist id="trendSymbols">
            {catalog.samples.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </datalist>
          <label>
            截至日期 · 留空看最新
            <input type="date" value={until} onChange={(e) => cut(e.target.value)} />
          </label>
          <label>
            每笔总成本 · 基点
            <input
              required
              type="number"
              min="0"
              max="300"
              value={fee}
              onChange={(e) => cost(e.target.value)}
            />
          </label>
          <label>
            参数选择
            <select value={tune ? 'tune' : 'base'} onChange={(e) => optimize(e.target.value === 'tune')}>
              <option value="tune">训练期胜率优选</option>
              <option value="base">固定默认参数</option>
            </select>
          </label>
          <button className="primary" disabled={busy}>
            {busy ? '分析中…' : '分析并回测'}
          </button>
        </div>
        <div className="row wrapLine trendOptions">
          <label>
            <input type="checkbox" checked={hide} onChange={(e) => mask(e.target.checked)} />
            遮住最近 3 根日线
          </label>
          <label>
            <input
              type="checkbox"
              checked={cfg.explain}
              disabled={!!until || hide}
              onChange={(e) => enable(e.target.checked)}
            />
            DeepSeek 整理公开材料（按量计费）
          </label>
          <span>
            {until || hide ? '历史模式仅使用截点前已归档的消息' : '查询时向行情与资讯源提交个股代码'}
          </span>
        </div>
      </form>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {dirty && <p className="notice">条件已更改。下方仍是 {result.code} 上一次的结果。</p>}
      {result && active ? (
        <Results key={result.exits.id} data={result} held={held} />
      ) : (
        !result && (
          <section className="panel trendStart">
            <ScanLine />
            <h2>选择一只股票，查看规则建议</h2>
            <p>
              输入六位代码，点击「分析并回测」。空仓检查买点，已持仓检查卖点。可遮住最近三个交易日，回到当时能看到的数据。
            </p>
          </section>
        )
      )}
    </div>
  )
}
