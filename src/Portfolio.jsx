import React, { useState, useEffect, useRef } from 'react'
import * as ec from 'echarts/core'
import { LegendComponent } from 'echarts/components'
import { ChartNoAxesCombined, Sparkles, Layers, ArrowLeft } from 'lucide-react'
import { Heading } from './Research'
import { api } from './core'
import './portfolio.css'

ec.use([LegendComponent])
const money = (n) => n?.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const pct = (n) => (n == null ? '—' : n + '%')
const color = (n) => (n > 0 ? 'riseInk' : n < 0 ? 'fallInk' : '')
const names = {
  adaptive: '滚动进化',
  original: '固定基线',
  guarded: '环境与买点过滤',
  shadow: '逐轮跟踪候选',
  adaptiveTest: '冻结段 · 进化版',
  originalTest: '冻结段 · 基线',
  guardedTest: '冻结段 · 过滤',
  shadowTest: '冻结段 · 候选',
}
function Table({ heads, children }) {
  return (
    <div className="pfTable">
      <table>
        <thead>
          <tr>
            {heads.split('|').map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

function Equity({ account, control, choose }) {
  const el = useRef()
  useEffect(() => {
    const chart = ec.init(el.current)
    const rows = account.curve
    const line = (name, values, tone, axis = 0) => ({
      name,
      type: 'line',
      data: values,
      yAxisIndex: axis,
      xAxisIndex: axis,
      showSymbol: false,
      itemStyle: { color: tone },
      lineStyle: { width: axis ? 1.5 : 2.3 },
      areaStyle: axis ? { opacity: 0.14 } : undefined,
    })
    chart.setOption({
      animation: false,
      legend: { top: 4, itemWidth: 18, textStyle: { fontSize: 11 } },
      tooltip: { trigger: 'axis', confine: true, renderMode: 'richText', valueFormatter: (v) => pct(v) },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [
        { top: 65, left: 53, right: 20, bottom: 132 },
        { height: 70, left: 53, right: 20, bottom: 38 },
      ],
      xAxis: [0, 1].map((i) => ({
        gridIndex: i,
        type: 'category',
        boundaryGap: false,
        data: rows.map((x) => x.day),
        axisLabel: { show: !!i, formatter: (x) => x.slice(5), hideOverlap: true },
      })),
      yAxis: [0, 1].map((i) => ({
        gridIndex: i,
        type: 'value',
        splitNumber: i ? 2 : 5,
        axisLabel: { formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#e9eef7' } },
      })),
      series: [
        line(
          '组合收益',
          rows.map((x) => x.pct),
          '#3658eb',
        ),
        ...(control
          ? [
              line(
                '固定基线',
                control.curve.map((x) => x.pct),
                '#7990af',
              ),
            ]
          : []),
        line(
          '沪深 300',
          rows.map((x) => x.market),
          '#d98920',
        ),
        line(
          '组合回撤',
          rows.map((x) => -x.draw),
          '#038674',
          1,
        ),
      ],
    })
    chart.getZr().on('click', (e) => {
      const i = chart.convertFromPixel({ xAxisIndex: 0 }, e.offsetX)
      if (Number.isInteger(i) && rows[i]) choose(i)
    })
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(el.current)
    return () => {
      observer.disconnect()
      chart.dispose()
    }
  }, [account, control, choose])
  return <div ref={el} className="pfCurve" role="img" aria-label="组合累计收益、对照指数与收盘回撤" />
}

function Ledger({ account, index, choose }) {
  const row = account.diary[index]
  const events = account.events.filter((e) => e.day === row.day)
  const end = account.diary.length - 1
  return (
    <section className="panel pfLedger">
      <div className="row spread wrapLine">
        <h2>
          <Layers />
          逐日复盘
        </h2>
        <div className="row">
          <button disabled={!index} onClick={() => choose(index - 1)} aria-label="组合前一日">
            ←
          </button>
          <select aria-label="组合日期" value={index} onChange={(e) => choose(+e.target.value)}>
            {account.diary.map((r, i) => (
              <option key={r.day} value={i}>
                {r.day}
              </option>
            ))}
          </select>
          <button aria-label="组合后一日" disabled={index === end} onClick={() => choose(index + 1)}>
            →
          </button>
        </div>
      </div>
      <input
        aria-label="回放日期"
        type="range"
        min={0}
        max={end}
        value={index}
        onChange={(e) => choose(+e.target.value)}
      />
      <p>
        {row.version} · 收盘资产 {money(account.curve[index].nav)} 元　现金 {money(row.cash)} 元　持仓{' '}
        {row.holds.length} / 4
      </p>
      <Weather market={row.market} />
      <div className="pfHolds">
        {row.holds.map((h) => (
          <span key={h.code}>
            {h.name}　{h.qty} 股 × {h.mark} 元
          </span>
        ))}
      </div>
      <h3>开盘执行 · 来自此前信号</h3>
      {events.length ? (
        events.map((e) => (
          <p key={e.code}>
            {e.name} {e.action} · {e.status} {e.qty && e.qty + ' 股 × ' + e.price + ' 元'}　{e.signal} 信号 ·{' '}
            {e.reason} {e.note}
          </p>
        ))
      ) : (
        <p>没有待执行的订单。</p>
      )}
      <h3>收盘选题材与龙头</h3>
      <Table heads="题材|热度|前十日排名|今日涨停|前排代表|近五日上榜|筛选结果">
        {row.groups.map((g) => (
          <tr key={g.sector}>
            <td>{g.sector}</td>
            <td>{g.heat}</td>
            <td>{g.old ? '#' + g.old : '—'}</td>
            <td>{g.count}</td>
            <td>
              {g.name || '—'} {g.code}
            </td>
            <td>{g.hits ?? '—'}</td>
            <td className={g.passBuy && !g.skip ? 'riseInk' : ''}>{g.skip || g.reason}</td>
          </tr>
        ))}
      </Table>
      {!row.groups.length && <p>当天没有通过筛选的题材。</p>}
      <h3>下一开盘计划 · {row.orders.length} 笔</h3>
      {row.orders.map((o) => (
        <p key={o.code}>
          {o.action} · {o.name}（{o.sector}）　{o.reason}　{o.version}
        </p>
      ))}
      {!row.orders.length && <p>暂无新动作，保留现有现金与仓位。</p>}
    </section>
  )
}

function Rules({ report }) {
  return (
    <section className="panel">
      <h2>
        <Sparkles />
        选股技能 · 版本与复盘
      </h2>
      <p>
        共 {report.rounds.length}{' '}
        轮。每轮在此前的完整组合上比较候选，再把这段历史等分三段，从空仓分别复算。候选须至少两段收益超过当前规则，总收益与收益减回撤的评分均提高，且胜率不下降。
        每轮只让一个方案进入下一段复核。训练未过的方案只能跟踪。复核至少 3
        笔，须盈利且收益超过当前规则、胜率不降低、回撤增幅不超过 2
        个百分点，下一日才能启用。未通过则沿用当前版本。已有仓位保留开仓时的退出规则。
      </p>
      {report.versions.map((v) => (
        <article className="pfVersion" key={v.name}>
          <b>
            {v.name} · {v.start} 生效
          </b>
          <p>{v.label}</p>
        </article>
      ))}
      {report.rounds.map((r, i) => (
        <details key={i}>
          <summary>
            第 {i + 1} 轮 · 截至 {r.through} · {r.trials.length} 个候选 · {r.changed ? '启用' : '沿用'}{' '}
            {r.version}
          </summary>
          <p>
            最低 {r.minimum} 笔，当前规则得分 {r.current.score}。{r.warning}
          </p>
          <ReviewGate round={r} />
          <Table heads="来源|候选规则|交易|胜率|收益|回撤|得分|三段收益率|结果">
            {r.trials.map((t, i) => (
              <tr key={i}>
                <td>{t.source}</td>
                <td className="pfRule">{t.label}</td>
                <td>{t.stats.count}</td>
                <td>{pct(t.stats.rate)}</td>
                <td>{pct(t.stats.ending)}</td>
                <td>{pct(t.stats.draw)}</td>
                <td>{t.score}</td>
                <td>{t.blocks.map(pct).join(' / ')}</td>
                <td>{t.verdict}</td>
              </tr>
            ))}
          </Table>
        </details>
      ))}
    </section>
  )
}

function Attribution({ account }) {
  const sectors = new Map()
  for (const t of account.trades) {
    const group = sectors.get(t.sector) || { name: t.sector, wins: 0, count: 0, total: 0, codes: new Set() }
    group.count++
    group.wins += Number(t.profit > 0)
    group.total += t.profit
    group.codes.add(t.name)
    sectors.set(t.sector, group)
  }
  const lines = [...sectors.values()].sort((a, b) => a.total - b.total)
  const days = account.diary.filter((d) => d.holds.length).length
  const peak = account.curve.reduce((p, r) => (r.draw > p.draw ? r : p))
  return (
    <details>
      <summary>题材盈亏归因 · {lines.length} 个已平仓方向</summary>
      <p>
        共 {days} 天收盘有持仓，{account.diary.length - days} 天空仓。
        {peak.draw > 0 && '最大回撤发生在 ' + peak.day + '。'}{' '}
        以下按开仓题材统计已平仓盈亏，未平仓浮动只计入账户净值。
      </p>
      <Table heads="开仓题材|参与股票|盈利 / 交易|扣费后盈亏 · 元">
        {lines.map((x) => (
          <tr key={x.name}>
            <td>{x.name}</td>
            <td>{[...x.codes].join('、')}</td>
            <td>
              {x.wins} / {x.count}
            </td>
            <td className={color(x.total)}>{money(Math.round(x.total * 100) / 100)}</td>
          </tr>
        ))}
      </Table>
    </details>
  )
}

function Report({ report }) {
  const [tab, select] = useState('adaptive'),
    [index, choose] = useState(report.adaptive.diary.length - 1)
  const a = report[tab],
    s = a.stats,
    meta = report.meta
  const control = tab.startsWith('original')
    ? null
    : tab.endsWith('Test')
      ? report.originalTest
      : report.original
  const test = tab.endsWith('Test')
  const profit = a.trades.reduce((sum, t) => sum + t.profit, 0)
  const best = Math.max(0, ...a.trades.map((t) => t.profit))
  const changed = report.versions.length - 1
  const count = report.rounds.reduce((n, r) => n + r.trials.length, 0)
  const model = report.rounds.flatMap((r) => r.trials).filter((t) => t.source === 'DeepSeek').length
  return (
    <>
      <section className="panel">
        <div className="row spread wrapLine">
          <h2>
            <ChartNoAxesCombined />
            组合表现
          </h2>
          <small>
            {report.stamp} · {report.ai ? '含模型提案流程' : '本地规则搜索'}
          </small>
        </div>
        <p>
          {report.adaptive.stats.begin} 至 {report.adaptive.stats.finish} · {report.adaptive.diary.length}{' '}
          个交易日。向前补充 {meta.priorDays} 个交易日供训练。{meta.snapshots} 份榜单含 15 日预热 ·{' '}
          {meta.withBars} / {meta.universe} 只候选有行情
        </p>
        <Table heads="对照账户|盈利 / 完整交易|胜率|组合收益|最大回撤|沪深 300|平均仓位">
          {Object.entries(names).map(([key, label]) => {
            const t = report[key].stats
            return (
              <tr key={key} className={key === tab ? 'pfSelected' : ''}>
                <td>
                  <button
                    aria-pressed={tab === key}
                    className="plain"
                    onClick={() => {
                      select(key)
                      choose(report[key].diary.length - 1)
                    }}
                  >
                    {label}
                  </button>
                </td>
                <td>
                  {t.wins} / {t.count}
                </td>
                <td>{pct(t.rate)}</td>
                <td className={color(t.ending)}>{pct(t.ending)}</td>
                <td>{pct(t.draw)}</td>
                <td>{pct(t.benchmark)}</td>
                <td>{pct(t.exposure)}</td>
              </tr>
            )
          })}
        </Table>
        <p>
          点击账户名切换。固定过滤对照在基线上避开弱市，要求收在当日上半区，高开超过 3% 跳过。最后 30%
          从空仓另算，停止修订。此前已看过这段历史，不能当作新的独立检验。
        </p>
        <div className="pfCompare">
          {report.rounds.length} 轮评估 {count} 组次，含 {model} 组次 DeepSeek 提案。
          {changed ? '通过复核 ' + changed + ' 次。' : '本次没有候选通过全部条件，进化账户沿用固定基线。'}
          逐轮跟踪账户从每轮提案次日开始执行该候选，展示如果跳过审核的结果。研究结果未替换实时选股规则。
        </div>
        <div className="pfStrip">
          <div>
            <small>期末总资产 · 元</small>
            <b>{money(a.curve.at(-1).nav)}</b>
          </div>
          <div>
            <small>累计费用 · 元</small>
            <b>{money(s.fees)}</b>
          </div>
          <div>
            <small>未平仓</small>
            <b>{s.open} 只</b>
          </div>
          <div>
            <small>跳过或顺延</small>
            <b>{s.skipped} 次</b>
          </div>
        </div>
        <p className="pfWarn">
          {s.count < 20 ? '完整交易不足 20 笔，胜率容易受个别结果影响。' : ''}全期候选缺日线或预热不足{' '}
          {meta.missing} 个股日，本账户沿用上次收盘估值 {s.stale} 个持仓日。
        </p>
        <p>
          费用加倍到买卖各 15 基点后，这个账户收益 {pct(a.stress.ending)}，最大回撤 {pct(a.stress.draw)}。
        </p>
        {best > 0 && (
          <p>
            已平仓净盈亏 {money(+profit.toFixed(2))} 元。单笔最大盈利 {money(best)}{' '}
            元，扣除这笔后，其余交易合计 {money(+(profit - best).toFixed(2))} 元。
          </p>
        )}
        <h3>
          {names[tab]} · {s.begin} 至 {s.finish}
        </h3>
        <Equity account={a} control={control} choose={choose} />
        <p>
          上图为累计变化，下图为距离此前最高资产的跌幅。点击图表日期可定位到下方账本。
          {test ? '此段停用规则修订。' : ''}
        </p>
      </section>
      <section className="panel pfDiagnostics">
        <h2>买点复盘 · {names[tab]}</h2>
        {report.prior && (
          <p>升级前 {report.prior.stats.count} 笔原始交易的复盘在下方单独列出，保留当时的成交记录。</p>
        )}
        <Diagnosis data={a.diagnosis} />
        {report.prior && (
          <details>
            <summary>
              回看升级前的 {report.prior.stats.count} 笔交易 · {report.prior.stats.begin} 至{' '}
              {report.prior.stats.finish}
            </summary>
            <Diagnosis data={report.prior.diagnosis} />
          </details>
        )}
        {report.priorError && <p>{report.priorError}</p>}
      </section>
      <Ledger account={a} index={index} choose={choose} />
      <section className="panel">
        <Attribution account={a} />
        <details>
          <summary>每笔交易 · 完成 {a.trades.length} 笔</summary>
          <Table heads="股票|题材|版本|买入|清仓|盈亏金额|收益率|最后退出原因">
            {a.trades.map((t) => (
              <tr key={t.entry + t.code}>
                <td>
                  {t.name} {t.code}
                </td>
                <td>{t.sector}</td>
                <td>{t.version}</td>
                <td>{t.entry}</td>
                <td>{t.day}</td>
                <td>{money(t.profit)}</td>
                <td>{pct(t.net)}</td>
                <td>{t.reason}</td>
              </tr>
            ))}
          </Table>
        </details>
        <details>
          <summary>订单流水 · {a.events.length} 条</summary>
          <Table heads="判断日|执行日|股票|动作|状态|价格|股数|剩余现金|原因">
            {a.events.map((e, i) => (
              <tr key={i}>
                <td>{e.signal}</td>
                <td>{e.day}</td>
                <td>{e.name}</td>
                <td>{e.action}</td>
                <td>{e.status}</td>
                <td>{e.price ?? '—'}</td>
                <td>{e.qty ?? '—'}</td>
                <td>{money(e.cash) ?? '—'}</td>
                <td>
                  {e.note} {e.reason}
                </td>
              </tr>
            ))}
          </Table>
        </details>
      </section>
      <Rules report={report} />
    </>
  )
}

export function Portfolio({ close }) {
  const [info, set] = useState(),
    [ai, enable] = useState(false),
    [budget, setBudget] = useState(6),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const timer = useRef(),
    alive = useRef(true)
  async function load(start = false) {
    wait(true)
    try {
      const next = await api('portfolio', start ? { start: true, ai, budget } : {})
      if (!alive.current) return
      set(next)
      fail('')
      if (next.state.running) timer.current = setTimeout(load, 2000)
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    alive.current = true
    load()
    return () => {
      alive.current = false
      clearTimeout(timer.current)
    }
  }, [])
  const running = info?.state.running
  return (
    <div className="pfPage">
      <Heading name="组合自进化" desc="从半年前出发，每天重选题材和龙头，用同一笔资金逐日交易。">
        <button onClick={close}>
          <ArrowLeft />
          返回板块选股
        </button>
      </Heading>
      <section className="panel">
        <div className="row spread wrapLine">
          <h2>近半年 · 题材轮动回放</h2>
          <div className="row wrapLine">
            <label className="row">
              复盘轮数
              <select
                style={{ width: 'auto' }}
                value={budget}
                aria-label="复盘轮数"
                disabled={running}
                onChange={(e) => setBudget(+e.target.value)}
              >
                {[4, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} 轮
                  </option>
                ))}
              </select>
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={ai}
                disabled={running}
                onChange={(e) => enable(e.target.checked)}
              />
              DeepSeek 参与修订
            </label>
            <button className="primary" disabled={busy || running} onClick={() => load(true)}>
              {running ? '回放中…' : '运行半年回放'}
            </button>
          </div>
        </div>
        <p>
          100 万元模拟本金 · 最多 4 只 · 同题材最多 1 只 · 买卖各 7.5 基点。默认本地搜索。勾选后最多 {budget}{' '}
          次付费调用，仅发送匿名训练统计、亏损特征和规则反馈。
        </p>
        <p>
          历史版用同花顺涨停榜首个题材重建热度，和实时页的东方财富行业口径不同。未引入今天的名单、新闻或公告。
        </p>
        <details>
          <summary>如何选股、成交和计算收益？</summary>
          <p>
            市场环境由三项判断。沪深 300 站上十日均线且近五日为正，今日涨停家数达到此前十日均值的
            85%，昨日涨停股至少 10% 今天继续涨停。通过 0 至 1 项为偏弱，2 项为平稳，3
            项为活跃。市场过滤只影响新开仓。
          </p>
          <p>
            最近 3 或 5 日的涨停家数按从旧到新 1 至 N
            加权，再加活跃天数的两倍和不同股票数。至少活跃两天、涉及两股且当日有涨停。前期名次取该窗口之前十个交易日。
          </p>
          <p>
            每个题材取近 5
            日上过榜、当天未封板的前两名，按连板、上榜次数和最近一次上榜成交额排序。技能可以在这两人中优先看成交额。要求收盘高于开盘、昨收和
            20 日线，站在 10
            日线上且偏离不超上限，再检查各版本复合条件。优先选首个通过者。成交额取上榜当天的金额。
          </p>
          <p>
            次日开盘模拟，按信号日总资产的四分之一分配，现金不足则缩量。以 100 股为单位，科创板简化为 200
            股。满仓先等实际卖出。停牌、无行情或一字时跳过买入，退出顺延。无法减半到整手时清仓。均线版跌破 10
            日线或 5 日线低于 10 日线退出。横盘版沿用个股的动能衰减和 2%
            收盘振幅，减仓或清仓后等待突破或放量转强。
          </p>
          <p>
            账户净值为现金加未平仓收盘市值。胜率按完全卖完的一轮持仓扣费后是否盈利，回撤从收盘资产峰值算起。沪深
            300
            从首日收盘起算。价格使用腾讯或同花顺前复权日线，末日缺失且前收吻合时以新浪行情补齐。历史题材和价格可能事后修订，未逐笔模拟真实滑点、税费及成交队列。反复看留出期调参会削弱独立性。
          </p>
        </details>
        {running && (
          <div role="status">
            <p>
              {info.state.stage}　{info.state.done} / {info.state.total || '…'} ·
              可离开此页，服务运行期间继续。
            </p>
            <progress max={info.state.total || 1} value={info.state.done} />
          </div>
        )}
        {(error || info?.state.error) && (
          <p className="pfWarn" role="alert">
            {error || info.state.error} {info?.result && '下方为上次成功结果。'}
          </p>
        )}
      </section>
      {info?.result && <Report key={info.result.stamp} report={info.result} />}
    </div>
  )
}

function Weather({ market: m }) {
  if (!m) return null
  return (
    <div className="pfWeather">
      <b>
        {m.state} · {m.votes} / 3
      </b>
      <span>
        沪深 300 近五日 {pct(m.index5)} · {m.trend ? '趋势通过' : '趋势未通过'}
      </span>
      <span>
        {m.count} 只涨停 · 前十日均值 {m.average}
      </span>
      <span>昨日涨停延续 {pct(m.keep)}</span>
    </div>
  )
}

function ReviewGate({ round: r }) {
  const c = r.check,
    d = r.diagnosis
  return (
    <>
      <p>
        训练期当前规则 · 盈利 {d.wins} 笔，未盈利 {d.losses} 笔。
        {d.contrasts
          .slice(0, 3)
          .map((x) => x.tag + '（未盈利 ' + x.loss + ' 笔，盈利 ' + x.win + ' 笔）')
          .join('、')}
      </p>
      {c && (
        <div className="pfVersion">
          <b>
            下一段复核 · {r.reviewStart} 至 {r.reviewEnd} · {c.verdict}
          </b>
          <p>{c.label}</p>
          <p>
            当前规则　{c.base.wins} / {c.base.count} 笔盈利　收益 {pct(c.base.ending)}　回撤{' '}
            {pct(c.base.draw)}
          </p>
          <p>
            候选规则　{c.trial.wins} / {c.trial.count} 笔盈利　收益 {pct(c.trial.ending)}　回撤{' '}
            {pct(c.trial.draw)}
          </p>
          {r.changed && <p>从 {r.start} 起对新开仓生效。</p>}
        </div>
      )}
    </>
  )
}

function Diagnosis({ data }) {
  const d = data.summary
  const [all, show] = useState(false)
  const rows = data.rows.filter((t) => all || t.profit <= 0)
  return (
    <>
      <p>
        未盈利 {d.losses} 笔，盈利 {d.wins} 笔。
        {Object.entries(d.paths)
          .map(([k, v]) => k + ' ' + v + ' 笔')
          .join('，')}
        {d.missing > 0 && '。另有 ' + d.missing + ' 笔缺少可核对的历史。'}
      </p>
      <div className="pfFlags">
        {d.contrasts.slice(0, 5).map((x) => (
          <article key={x.tag}>
            <b>{x.tag}</b>
            <span>
              未盈利 {x.loss} / {d.losses}
            </span>
            <progress max={d.losses || 1} value={x.loss} />
            <span>盈利 {d.wins ? x.win + ' / ' + d.wins : '暂无对照'}</span>
          </article>
        ))}
      </div>
      <p>
        特征可以重叠，只说明曾经一起出现。环境和题材按信号日收盘统计，跳空在次日开盘可见。首日表现、最高和最低波动只用于事后复盘，均按首次买入价计算，截至卖出前一交易日。
      </p>
      <button className="plain" onClick={() => show(!all)}>
        {all ? '只看未盈利' : '也看盈利交易'} · 已显示 {rows.length} 笔
      </button>
      <Table heads="买入日 / 股票|信号日环境|信号与开盘特征|跳空|首日收盘|最高波动|最低波动|净收益|持有期间|退出原因">
        {rows.map((t) => (
          <tr key={t.code + t.entry}>
            <td>
              {t.entry}　{t.name}
            </td>
            <td>{t.market || '—'}</td>
            <td className="pfRule">{t.unavailable ? '缺数据' : t.tags.join('、') || '无标记'}</td>
            <td>{pct(t.gap)}</td>
            <td>{pct(t.first)}</td>
            <td>{pct(t.peak)}</td>
            <td>{pct(t.trough)}</td>
            <td className={color(t.net)}>{pct(t.net)}</td>
            <td>{t.path || '—'}</td>
            <td>{t.reason}</td>
          </tr>
        ))}
      </Table>
    </>
  )
}
