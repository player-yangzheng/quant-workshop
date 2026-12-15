import { StudyChart, useContextData } from './WorkspaceChart'
import { IdeaLab } from './IdeaLab'
import { initialLayers } from './StudyView'
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { axisScale, ruleFor, eventDetails, pendingConfig } from './replay'
import { guides, interpret } from './guides'
import { fmt } from './alignment'
import {
  ArrowRight,
  SlidersHorizontal,
  Play,
  Sparkles,
  ChevronRight,
  Download,
  Activity,
  ChartNoAxesCombined,
  List,
  RotateCcw,
} from 'lucide-react'
import { api, conditions, parsePhrase } from './core'
import { lessons, num } from './lessons'

export function Heading({ name, desc, children }) {
  return (
    <div className="heading row spread">
      <div>
        <h1>{name}</h1>
        <p>{desc}</p>
      </div>
      {children}
    </div>
  )
}
const title = (key) => conditions.find((x) => x.key === key)?.title || 'Alpha #' + num(+key.slice(5))
function Params({ cfg, setCfg, catalog, full }) {
  const update = (patch) => setCfg({ ...cfg, ...patch })
  const isLimit = ['break', 'seal'].includes(cfg.key)
  const alpha = cfg.key.startsWith('alpha')
  function input(label, k, min, max, step = 1) {
    return (
      <label>
        {label}
        <input
          required
          type="number"
          min={min}
          max={max}
          step={step}
          value={cfg[k]}
          onChange={(e) => update({ [k]: e.target.value })}
        />
      </label>
    )
  }
  function select(key) {
    const item = conditions.find((x) => x.key === key)
    update({ key, days: item?.days || 14, threshold: item?.threshold ?? 0, side: item?.side || 'ge' })
  }
  const sample = catalog.samples.find((x) => x.code === cfg.code)
  return (
    <div className="params">
      <label className="wide">
        指标或事件
        <select value={cfg.key} onChange={(e) => select(e.target.value)}>
          <optgroup label="常见市场现象">
            {conditions.map((x) => (
              <option value={x.key} key={x.key}>
                {x.title}
              </option>
            ))}
          </optgroup>
          <optgroup label="Alpha 101 · 具备字段">
            {lessons
              .filter((x) => catalog.missing[x.i - 1]?.length === 0)
              .map((x) => (
                <option value={'alpha' + x.i} key={x.i}>
                  #{num(x.i)} · {x.title}
                </option>
              ))}
          </optgroup>
        </select>
      </label>
      {isLimit ? (
        <>
          {input('估算涨停幅度（%）', 'limit', 1, 40, 0.1)}
          <p className="wide notice">
            用前一日收盘价估算，四舍五入到分。复权、风险警示、新股及特殊交易日会造成误判。无法判断盘中开板次数。
          </p>
        </>
      ) : (
        <>
          {!alpha && input('观察窗口（日）', 'days', 2, 250)}
          <label>
            比较方式
            <select value={cfg.side} onChange={(e) => update({ side: e.target.value })}>
              <option value="le">小于等于 ≤</option>
              <option value="ge">大于等于 ≥</option>
            </select>
          </label>
          {input(
            cfg.key === 'fall'
              ? '涨跌幅（%）'
              : cfg.key === 'volume'
                ? '倍数'
                : alpha
                  ? '因子阈值'
                  : 'RSI 阈值',
            'threshold',
            undefined,
            undefined,
            'any',
          )}
        </>
      )}
      {full && (
        <>
          <label className="wide">
            历史日线样本
            <select
              value={cfg.code || ''}
              required
              onChange={(e) => {
                const { code, begin, finish } = catalog.samples.find((s) => s.code === e.target.value)
                update({ code, begin, finish })
              }}
            >
              {catalog.samples.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name} · {s.code}
                </option>
              ))}
            </select>
          </label>
          <small className="wide">
            {sample
              ? sample.source + ' · ' + sample.count + ' 个有效日'
              : '未找到历史日线，请检查本地数据目录。'}
          </small>
          {['begin', 'finish'].map((k, i) => (
            <label key={k}>
              {i ? '结束日期' : '开始日期'}
              <input
                required
                type="date"
                value={cfg[k] || ''}
                min={sample?.begin}
                max={sample?.finish}
                onChange={(e) => update({ [k]: e.target.value })}
              />
            </label>
          ))}
          {input('买入后隔几日卖出', 'hold', 1, 120)}
          {input('每笔总成本（基点）', 'cost', 0, 500, 0.1)}
        </>
      )}
    </div>
  )
}

export function Lab(props) {
  const { cfg, phrase, say, goLab, choose, go } = props
  const [message, show] = useState('')
  const active = conditions.find((x) => x.key === cfg.key),
    lesson = lessons[+cfg.key.slice(5) - 1]
  function parse(e) {
    e.preventDefault()
    if (!parsePhrase(phrase).length) {
      const match = phrase.match(/^alpha\s*#?\s*(\d+)$/i)
      if (match && lessons[+match[1] - 1]) {
        choose(+match[1])
        show('')
        return
      }
      show('暂未识别，请尝试下方词条或输入 Alpha 编号。')
      return
    }
    goLab(phrase)
    show('')
  }
  const matches = parsePhrase(phrase)
  return (
    <>
      <Heading
        name="因子实验室"
        desc={
          props.single
            ? '查一个已有指标，修改参数并查看历史样本。'
            : '用自己的话描述现象，和 AI 一起把它写成可以检验的研究问题。'
        }
      >
        <div className="row chips ideaSwitch">
          <button
            className={!props.single ? 'active' : ''}
            aria-pressed={!props.single}
            onClick={() => props.setSingle(false)}
          >
            <Sparkles />
            AI 构思
          </button>
          <button
            className={props.single ? 'active' : ''}
            aria-pressed={props.single}
            onClick={() => props.setSingle(true)}
          >
            单指标工具
          </button>
        </div>
      </Heading>
      <div hidden={props.single}>
        <IdeaLab active={props.active && !props.single} catalog={props.catalog} />
      </div>
      <div hidden={!props.single}>
        <section className="panel block">
          <form className="row prompt" onSubmit={parse}>
            <input
              value={phrase}
              aria-label="口语描述"
              onChange={(e) => say(e.target.value)}
              placeholder="例如，近 5 日超跌 8%"
            />
            <button className="primary">
              <Sparkles />
              解析条件
            </button>
          </form>
          <div className="row chips">
            {conditions.map((x) => (
              <button
                key={x.key}
                onClick={() => {
                  goLab(x.title)
                  show('')
                }}
              >
                {x.title}
              </button>
            ))}
          </div>
          {message && <p className="notice">{message}</p>}
          {matches.length > 1 && (
            <p>
              识别到多个条件，每次只检验一项。
              {matches.map((x) => (
                <button key={x.key} onClick={() => goLab(x.title)}>
                  {x.title}
                </button>
              ))}
            </p>
          )}
        </section>
        <div className="split lab">
          <section className="panel block">
            <h2>
              {title(cfg.key)} {lesson?.title}
            </h2>
            <p>{active?.explain || lesson?.desc}</p>
            <code>
              {lesson?.formula ||
                {
                  fall: '100 × (今日收盘 / N 日前收盘 − 1)',
                  over: '100 × N 日上涨价差之和 / N 日绝对价差之和',
                  under: '100 × N 日上涨价差之和 / N 日绝对价差之和',
                  volume: '今日成交量 / 此前 N 日平均成交量',
                  break: '最高价 ≥ 估算涨停价 且 收盘价 < 估算涨停价',
                  seal: '收盘价 ≥ 估算涨停价',
                }[cfg.key]}
            </code>
            <h3>{lesson ? '公式详情' : '相关 Alpha · 仅作概念比较'}</h3>
            {(active?.related || [lesson.i]).map((i) => (
              <button key={i} className="flatrow" onClick={() => choose(i)}>
                <b>#{num(i)}</b> {lessons[i - 1].title}
                <ChevronRight />
              </button>
            ))}
          </section>
          <form
            className="panel block"
            onSubmit={(e) => {
              e.preventDefault()
              go('test')
            }}
          >
            <h2>
              <SlidersHorizontal />
              参数设置
            </h2>
            <Params {...props} />
            <button className="primary run">
              前往历史回测 <ArrowRight />
            </button>
          </form>
        </div>
      </div>
    </>
  )
}

function Plot({ curve: raw, context, rule, events, locate }) {
  const prices = context?.prices || {}
  const start = prices[raw[0][0]]
  const curve = start
    ? raw.map((r) => [...r, prices[r[0]] == null ? null : +((prices[r[0]] / start - 1) * 100).toFixed(3)])
    : raw
  const color = (k) => (k === 6 ? '#bd650c' : k === 2 ? '#089987' : '#405bf5')

  const [view, set] = useState(1),
    [index, hover] = useState(null)
  const row = curve[index] || curve.at(-1),
    series = view === 1 ? (start ? [1, 2, 6] : [1, 2]) : [view]
  const labels = ['', '模拟净收益率', '个股涨跌幅', '回撤', '收盘价', '因子值', context?.name]
  const notes = {
    1: '从区间第一天的 0% 看起。蓝线在零线上方代表累计盈利，下方代表累计亏损。空仓时蓝线走平。',
    3: '每一天都和此前最高的模拟净值比较。回到 0% 表示已回到或超过前高，−10% 表示比前高低了 10%。',
    4: '当天收盘时的每股价格。纵轴按这段时间的价格范围显示，单位是元。',
    5: rule.binary
      ? rule.name + ' 当天记为 1，未发生记为 0。点击蓝点可查看对应的模拟买卖。'
      : rule.name +
        ' 的观察条件为 ' +
        rule.condition +
        '。虚线是条件值，点击蓝点可查看该观察日对应的模拟买卖。缺少数据的日期留空。',
  }
  const vals = curve.flatMap((r) => series.map((k) => r[k])).filter((x) => x != null)
  const ticks = vals.length ? axisScale(view === 5 ? [...vals, rule.target] : vals, view < 4) : []
  const lo = ticks[0],
    hi = ticks.at(-1)
  const X = (i) => (i / (curve.length - 1)) * 800,
    Y = (v) => 214 - ((v - lo) / (hi - lo)) * 194
  const unit = view < 4 ? '%' : view === 4 ? '元' : rule.unit
  const count = Math.min(curve.length, 5)
  const dates = Array.from({ length: count }, (_, i) => Math.round((i * (curve.length - 1)) / (count - 1)))
  return (
    <>
      <div className="row spread chips">
        {[1, 3, 4, 5].map((k) => (
          <button key={k} className={view === k ? 'active' : ''} onClick={() => set(k)}>
            {k === 1 ? '累计收益率' : labels[k]}
          </button>
        ))}
      </div>
      <p className="sub">{notes[view]}</p>
      <div className="legend row">
        <span>{row[0]}</span>
        {series.map((k) => (
          <b key={k} style={{ color: color(k) }}>
            {labels[k]} {row[k] == null ? '—' : fmt(row[k], view === 5 ? 6 : 2) + unit}
          </b>
        ))}
      </div>
      {vals.length ? (
        <div
          className="plot"
          tabIndex={0}
          aria-label={labels[view] + '，左右方向键按日读数'}
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
            e.preventDefault()
            hover(
              Math.max(
                0,
                Math.min(curve.length - 1, (index ?? curve.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1)),
              ),
            )
          }}
          onMouseLeave={() => hover(null)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            hover(Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (curve.length - 1)))
          }}
        >
          <svg viewBox="0 0 800 230" preserveAspectRatio="none">
            {ticks.map((v) => (
              <path
                key={v}
                d={'M0 ' + Y(v) + 'H800'}
                stroke={v === 0 ? '#42516d' : '#dde3ee'}
                strokeWidth={v === 0 ? 1.6 : 1}
                strokeDasharray={v === 0 ? undefined : '4 4'}
              />
            ))}
            {view === 5 && (
              <path
                d={'M0 ' + Y(rule.target) + 'H800'}
                stroke="#bf630f"
                strokeWidth="2"
                strokeDasharray="6 4"
              />
            )}
            {series.map((k) => (
              <path
                key={k}
                stroke={color(k)}
                strokeWidth="1.8"
                fill="none"
                vectorEffect="non-scaling-stroke"
                d={curve
                  .map((r, i) =>
                    r[k] == null ? '' : (curve[i - 1]?.[k] == null ? 'M' : 'L') + X(i) + ',' + Y(r[k]),
                  )
                  .join(' ')}
              />
            ))}
            {view === 5 &&
              events.map((x) => (
                <circle
                  key={x.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => locate(x.id)}
                  cx={X(x.from)}
                  cy={Y(x.score)}
                  r={3.7}
                  fill="#233dbf"
                  stroke="white"
                />
              ))}
            {index != null && (
              <path
                pointerEvents="none"
                stroke="#7a8dad"
                strokeDasharray="4 3"
                d={'M' + X(index) + ' 0v230'}
              />
            )}
          </svg>
          {ticks.map((v) => (
            <small
              key={v}
              className={'axis' + (v === 0 ? ' zero' : '')}
              style={{ top: (Y(v) / 230) * 100 + '%' }}
            >
              {v !== 0 && (Math.abs(v) < 0.0001 || Math.abs(v) >= 1e5) ? v.toExponential(1) : fmt(v, 7)}
              {unit}
            </small>
          ))}
          {dates.map((i, j) => (
            <small
              className="dateTick"
              key={j}
              style={{ left: X(i) / 8 + '%', transform: 'translateX(-' + X(i) / 8 + '%)' }}
            >
              {curve[i][0]}
            </small>
          ))}
        </div>
      ) : (
        <p>本区间没有有效因子值。</p>
      )}
    </>
  )
}

function explanation(cfg, value) {
  switch (cfg.key) {
    case 'under':
    case 'over':
      return (
        '最近 ' + cfg.days + ' 个交易日，上涨的价差占全部涨跌幅度约 ' + fmt(value) + '%（全程不变时记 50）。'
      )
    case 'volume':
      return '当天成交量约是此前 ' + cfg.days + ' 个交易日日均量的 ' + fmt(value) + ' 倍。'
    case 'fall':
      return (
        '与 ' +
        cfg.days +
        ' 个交易日前相比，收盘价' +
        (value < 0 ? '下跌' : value > 0 ? '上涨' : '持平') +
        (value ? '约 ' + fmt(Math.abs(value)) + '%' : '') +
        '。'
      )
    case 'break':
    case 'seal':
      return (
        '按 ' +
        cfg.limit +
        '% 估算涨停价，盘中触及，收盘' +
        (cfg.key === 'seal' ? '仍达到该价。' : '低于该价。')
      )
    default: {
      const i = Number(cfg.key.slice(5))
      return (
        guides[i - 1].question +
        ([1, 2, 3, 6, 44, 55, 61, 62, 64, 65, 68, 74, 75, 79, 81, 86, 95, 99, 101].includes(i)
          ? interpret(i, value)
          : guides[i - 1].explanation)
      )
    }
  }
}

function Replay({ cfg, rule, event: x, count, select, locate }) {
  const cost = Number((Number(cfg.cost) / 100).toFixed(3))
  return (
    <div className="replay">
      <div className="row spread wrapLine">
        <h3>
          逐笔回看{' '}
          <small>
            第 {x.id + 1} / {count} 笔
          </small>
        </h3>
        <div className="row chips">
          <button disabled={!x.id} onClick={() => select(x.id - 1)}>
            上一笔
          </button>
          <button onClick={() => locate(x.id)}>定位本笔</button>
          <button disabled={x.id === count - 1} onClick={() => select(x.id + 1)}>
            下一笔
          </button>
        </div>
      </div>
      <div className="stages">
        <div>
          <b>● 收盘观察</b>
          <time>{x.signal}</time>
          <strong>
            {rule.name} {rule.binary ? '发生' : x.score}
            {rule.unit} {rule.binary ? '（记为 1）' : rule.condition}
          </strong>
          <p>
            {!rule.binary &&
              '满足“' + (cfg.side === 'le' ? '不高于' : '不低于') + rule.target + rule.unit + '”的条件。'}
            {explanation(cfg, x.score)}
          </p>
        </div>
        <div>
          <b>▲ 模拟买入</b>
          <time>{x.start}</time>
          <strong>开盘价 {fmt(x.buy)} 元</strong>
          <p>观察日收盘后才知道条件成立，所以用下一个有效交易日的开盘价开始计算。</p>
        </div>
        <div>
          <b>▼ 模拟卖出</b>
          <time>{x.end}</time>
          <strong>收盘价 {fmt(x.sell)} 元</strong>
          <p>
            买入日往后数 {cfg.hold} 个有效交易日到期。
            {x.delayed > 0 ? '原定 ' + x.planned + '，遇一字行情顺延 ' + x.delayed + ' 日。' : ''}
            卖出时间与当天因子值无关。
          </p>
        </div>
      </div>
      <div className="row wrapLine payoff">
        <strong>本笔净收益率 {x.change.toFixed(2)}%</strong>
        <small>
          （{fmt(x.sell)} ÷ {fmt(x.buy)}
          {cost > 0 ? ' × (1 − ' + cost + '%)' : ''} − 1）× 100%{!cost ? ' · 成本设为 0' : ''}
        </small>
      </div>
      <small>图上点三角或蓝点可切换到对应的一笔。价格显示到分，收益按原始精度计算。</small>
    </div>
  )
}
function Results({ result, active, catalog, controls, layers, setLayers, dirty, ctx }) {
  const { cfg } = result
  const [tab, setTab] = useState('signals')
  const sample = catalog.samples.find((x) => x.code === cfg.code)
  const events = useMemo(() => eventDetails(result.events, result.bars, cfg.hold), [result, cfg.hold])
  const rule = useMemo(() => ruleFor(cfg), [cfg])
  const [selection, setSelection] = useState(() => (events.length ? { event: events.at(-1) } : null))
  const anchor = useRef(null)
  const select = useCallback(
    (id) => {
      setTab('signals')
      setLayers((prev) => (prev.marks ? prev : { ...prev, marks: true }))
      setSelection({ event: events[id], jump: true })
    },
    [events, setLayers],
  )
  function locate(id) {
    select(id)
    anchor.current?.scrollIntoView({ block: 'start' })
  }
  const chart = (
    <StudyChart
      ctx={ctx}
      result={result.valid ? result : { ...result, curve: undefined }}
      events={events}
      name={sample.name + ' ' + sample.code}
      factor={title(cfg.key)}
      active={active}
      rule={rule}
      selection={selection}
      onSelect={select}
      layers={layers}
      setLayers={setLayers}
      dirty={dirty}
    />
  )
  const { curve, valid, matches, skipped } = result
  const net = curve.at(-1)[1]
  const metrics = [
    ['全区间净收益率', net.toFixed(2) + '%', '起始 100 元 → ' + (100 + net).toFixed(2) + ' 元'],
    ['个股同期涨跌幅', curve.at(-1)[2].toFixed(2) + '%', '首日收盘到末日收盘'],
    ['最大回撤', Math.min(...curve.map((r) => r[3])).toFixed(2) + '%', '从高点跌得最深的一次'],
    ['完整模拟', events.length + ' 笔', events.length ? '买入和卖出都已完成' : '区间内没有完整事件'],
  ]
  const csv = [
    '笔号,收盘观察日,因子值,模拟买入日,买入开盘价(元),模拟卖出日,卖出收盘价(元),净收益率(%)',
    ...events.map((x) => [x.id + 1, x.signal, x.score, x.start, x.buy, x.end, x.sell, x.change].join(',')),
  ].join('\n')
  return (
    <div className="results" ref={anchor}>
      {chart}
      <div className="deskConsole">
        {controls}
        <section className="panel outputConsole">
          <div className="consoleTabs">
            {[
              ['signals', '逐笔信号', Activity],
              ['stats', '区间表现', ChartNoAxesCombined],
              ['events', '事件明细', List],
            ].map(([id, label, Icon]) => (
              <button key={id} aria-pressed={tab === id} disabled={!valid} onClick={() => setTab(id)}>
                <Icon />
                {label}
              </button>
            ))}
          </div>
          {!valid ? (
            <div className="consoleBody">
              <h3>没有可计算的因子值</h3>
              <p>
                所选区间共 {curve.length}{' '}
                个有效日，因子值全部缺失。请检查历史长度、可比样本数量和数据连续性。此时只展示行情，不计算收益和回撤。
              </p>
              <p>
                例如 Alpha #003 和 #015 依赖横截面排名的相关性。如果窗口内排名没有变化，相关系数就没有定义。
              </p>
            </div>
          ) : (
            <>
              <div className="studyMetrics">
                {metrics.map(([k, v, desc]) => (
                  <div key={k} title={desc}>
                    <small>{k}</small>
                    <strong
                      className={
                        k === '完整模拟'
                          ? ''
                          : parseFloat(v) > 0
                            ? 'riseInk'
                            : parseFloat(v) < 0
                              ? 'fallInk'
                              : ''
                      }
                    >
                      {v}
                    </strong>
                    <small>{desc}</small>
                  </div>
                ))}
              </div>
              {tab === 'signals' && (
                <div className="consoleBody">
                  {selection ? (
                    <Replay
                      cfg={cfg}
                      rule={rule}
                      event={selection.event}
                      count={events.length}
                      select={select}
                      locate={locate}
                    />
                  ) : (
                    <div className="noSignals">
                      <h3>没有符合条件的完整事件</h3>
                      <p>
                        共 {curve.length} 个有效日，其中满足条件 {matches} 日。跳过 {skipped}{' '}
                        次一字行情或剩余时间不足的事件。图中只显示历史行情。
                      </p>
                    </div>
                  )}
                </div>
              )}
              <section className="consoleBody" hidden={tab !== 'stats'}>
                <p className="studyNote">
                  从 {curve[0][0]} 到 {curve.at(-1)[0]}，每笔卖出时扣除 {fmt(+cfg.cost / 100, 3)}%
                  成本，下一笔接着上次的余额算。上方是整段模拟的总收益率，未折算成年收益率。缩放 K
                  线只改变视野。
                </p>

                <Plot curve={curve} context={ctx.context} rule={rule} events={events} locate={locate} />
                <p className="sub">
                  共 {curve.length} 日，因子有效 {valid} 日，满足条件 {matches} 日。忽略重叠事件，另跳过{' '}
                  {skipped} 次一字行情或区间不足的事件。
                </p>
                {!events.length && <p className="notice">没有符合条件的完整事件，空区间按零变化展示。</p>}
              </section>
              <section className="consoleBody" hidden={tab !== 'events'}>
                <div className="row spread">
                  <small>{events.length} 笔完整模拟 · 点笔号回看</small>
                  {!!events.length && (
                    <a
                      download="events.csv"
                      href={'data:text/csv;charset=utf-8,%EF%BB%BF' + encodeURIComponent(csv)}
                    >
                      <Download size={15} /> 导出 CSV
                    </a>
                  )}
                </div>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        {['看图', '收盘观察', '因子值', '买入 · 开盘', '卖出 · 收盘', '净收益率'].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {events.map((x) => (
                        <tr key={x.signal} className={selection?.event === x ? 'selectedEvent' : ''}>
                          <td>
                            <button className="plain" onClick={() => locate(x.id)}>
                              第 {x.id + 1} 笔
                            </button>
                          </td>
                          <td>{x.signal}</td>
                          <td>{x.score}</td>
                          <td>
                            {x.start} · {x.buy} 元
                          </td>
                          <td>
                            {x.end} · {x.sell} 元
                          </td>
                          <td>{x.change.toFixed(2)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </section>
      </div>
    </div>
  )
}

export function Test(props) {
  const { cfg, setCfg, catalog, active } = props
  const [result, set] = useState(null),
    [draft, edit] = useState(null)
  const [busy, wait] = useState(false),
    [err, error] = useState('')
  const [layers, setLayers] = useState(initialLayers)
  const latest = useRef(0)
  const ctx = useContextData(result?.curve.at(-1)[0], active)
  const form = pendingConfig(cfg, draft)
  const dirty = !!result && JSON.stringify(form) !== JSON.stringify(result.cfg)
  async function run(values) {
    const id = ++latest.current
    wait(true)
    error('')
    try {
      const output = await api('test', values)
      if (id !== latest.current) return
      set({ ...output, cfg: values, id })
      if (values !== cfg) setCfg((current) => (current === cfg ? values : current))
      edit(null)
    } catch (ex) {
      if (id === latest.current) error(ex.message)
    } finally {
      if (id === latest.current) wait(false)
    }
  }
  useEffect(() => {
    if (active && cfg.code && cfg !== result?.cfg && form === cfg) run(cfg)
  }, [active, cfg])
  function update(values) {
    edit({ base: cfg, values })
    error('')
  }
  function submit(e) {
    e.preventDefault()
    if (!form.code || busy) return
    run(form)
  }
  const controls = (
    <form className="panel inputConsole" id="experimentControls" tabIndex={-1} onSubmit={submit}>
      <div className="consoleHead">
        <h2>
          <SlidersHorizontal />
          实验控制台
        </h2>
        <button
          type="button"
          className="plain"
          disabled={!dirty || busy}
          onClick={() => {
            update(result.cfg)
          }}
        >
          <RotateCcw />
          还原
        </button>
        <button className="primary" disabled={!form.code || busy}>
          <Play />
          {busy ? '计算中…' : '运行回测'}
        </button>
      </div>
      {dirty && <p className="changeNotice">参数尚未应用，图表和统计仍显示上一次结果。</p>}
      {err && (
        <p role="alert" className="notice">
          {err}
        </p>
      )}
      <fieldset disabled={busy}>
        <Params catalog={catalog} cfg={form} setCfg={update} full />
      </fieldset>
      <details>
        <summary>模拟规则与样本说明</summary>
        <p>
          收盘观察，下一有效日开盘模拟买入，按 T+1
          至少再隔一个有效日收盘模拟卖出。遇到一字行情（最高价等于最低价），买入跳过，卖出顺延。每 10
          个基点代表 0.1% 成本。
        </p>
        <p>
          个股涨跌幅以首日收盘为起点。复权、缺失日和样本选择均可能带来偏差。横截面只含本地可用样本。仅作历史教学，未模拟真实成交。
        </p>
      </details>
    </form>
  )
  return (
    <div className="backtestDesk">
      <h1 className="deskTitle">历史回测</h1>
      {result ? (
        <Results key={result.id} {...{ result, active, catalog, controls, layers, setLayers, dirty, ctx }} />
      ) : (
        <div className="deskConsole">
          {controls}
          <div className="panel empty" role="status">
            {busy
              ? '正在加载历史行情…'
              : form.code
                ? '请检查实验设置并重新运行回测。'
                : '暂无日线样本，请先在 QuantLab 中保存历史日线。'}
          </div>
        </div>
      )}
    </div>
  )
}
