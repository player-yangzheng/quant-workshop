import React, { useEffect, useState, useRef } from 'react'
import { ArrowRight, RefreshCw, ScanLine, Sparkles, Layers, ChartNoAxesCombined } from 'lucide-react'
import { api } from './core'
import { Heading } from './Research'
import './radar.css'
import { Portfolio } from './Portfolio'
import { Rotation } from './Rotation.jsx'

function Heat({ days, sector, peak }) {
  return (
    <div className="radarHeat" aria-label="各日涨停家数">
      {days.map((day, i) => (
        <div key={day} title={day + ' 涨停 ' + sector.counts[i] + ' 家'}>
          <span>
            <i style={{ height: (sector.counts[i] / peak) * 100 + '%' }} />
          </span>
          <small>{day.slice(5).replace('-', '/')}</small>
          <b>{sector.counts[i]}</b>
        </div>
      ))}
    </div>
  )
}
function Stock({ item: p, enter, first = false, comparison }) {
  return (
    <div className={first ? 'radarStock radarFirst' : 'radarStock'}>
      <div className="row spread">
        <button className="plain radarName" onClick={() => enter(p.code)}>
          {p.name}
          <small>{p.code}</small>
        </button>
        <span className={'radarTag ' + (p.buy ? 'buy' : '')}>{p.buy ? '买入条件满足' : '观察'}</span>
      </div>
      <div className="radarPrice row spread">
        <span>
          {p.price.toFixed(2)} 元　<b>+{p.change.toFixed(2)}%</b>
        </span>
        <span>{p.sealed ? (p.streak > 1 ? p.streak + ' 连板' : '涨停池') : '强势股池'}</span>
      </div>
      <p>
        {p.checks.length}/5 项通过　{p.trend ? '均线多头' : '未形成多头'}　距 10 日线 {p.gap > 0 ? '+' : ''}
        {p.gap}%
      </p>
      <p className="radarReason">{p.reason}</p>
      {comparison && <p className="radarCompare">{comparison}</p>}
      <details>
        <summary>公告与样本外记录</summary>
        <p>
          {p.notice}。{p.proof.length ? '近七日材料如下。' : '近七日没有匹配的公告标题。'}
        </p>
        {p.proof.map((m) => (
          <a className="radarLink" href={m.url} key={m.url} target="_blank" rel="noreferrer">
            {m.time.slice(5, 10)}　{m.text} ↗
          </a>
        ))}
        <p>
          样本外 {p.wins} 胜 / {p.trials} 笔　{p.rate == null ? '没有胜率' : p.rate + '%'}
          {p.trials < 20 ? ' · 样本少' : ''}
        </p>
        <p>
          已实现收益 {p.net}%　收盘回撤 {p.draw}%
        </p>
        <p>
          {p.fallback ? '默认参数' : '训练优选'} · {p.params[0]} 日回踩，上限 {p.params[1]}%，{p.params[2]}{' '}
          日退出线
        </p>
      </details>
      <button className="radarOpen" onClick={() => enter(p.code)}>
        查看 {p.name} 的信号与回测 <ArrowRight />
      </button>
    </div>
  )
}
function Sector({ s, i, days, peak, enter }) {
  const lead = s.picks[0]
  return (
    <section className="panel radarSector">
      <div className="radarSectorHead">
        <div className="row spread">
          <h2>
            <em>0{i + 1}</em>
            {{ 汽车零部: '汽车零部件', 旅游及景: '旅游及景区', 房地产开: '房地产开发' }[s.name] || s.name}
          </h2>
          <span>
            热度 {s.score} ·{' '}
            {s.counts.at(-1) > s.counts.at(-2)
              ? '涨停增多'
              : s.counts.at(-1) < s.counts.at(-2)
                ? '涨停减少'
                : '涨停持平'}
          </span>
        </div>
        <p>
          {s.active} 天有涨停 · 涉及 {s.breadth} 只 · 最新 {s.counts.at(-1)} 家涨停
        </p>
        <Heat days={days} sector={s} peak={peak} />
      </div>
      {lead ? (
        <Stock item={lead} enter={enter} first comparison={s.comparison} />
      ) : (
        <p className="radarVoid">没有通过数据或公告检查的前排股，本行业留空。</p>
      )}
      {s.picks.length > 1 && (
        <div className="radarOthers">
          <h3>板块备选</h3>
          {s.picks.slice(1).map((p) => (
            <details key={p.code}>
              <summary>
                <span>
                  {p.name} <small>{p.code}</small>
                </span>
                <b>{p.buy ? '满足买点' : '观察'} ＋</b>
              </summary>
              <Stock enter={enter} item={p} />
            </details>
          ))}
        </div>
      )}
      <div className="radarAudit">
        池内上涨 {s.available} 只 · 检查前排 {s.studied} 只{!!s.blocked && ' · 公告拦截 ' + s.blocked + ' 只'}
        {!!s.missing && ' · 数据不符或不足 ' + s.missing + ' 只'}
      </div>
    </section>
  )
}
function Review({ review }) {
  if (!review) return null
  return (
    <section className="panel radarReview">
      <h2>
        <Sparkles />
        {review.model}
        {review.groups.length > 0 ? ' · 首选股材料复核' : ''}
      </h2>
      {review.groups.map((g, i) => (
        <article key={i}>
          <h3>{g.topic}</h3>
          <p>{g.summary}</p>
          <details>
            <summary>查阅 {g.refs.length} 条出处</summary>
            {g.refs.map((id) => {
              const item = review.items[id - 1]
              return (
                <a className="radarLink" key={id} href={item.links[0].url} target="_blank" rel="noreferrer">
                  {item.text} ↗
                </a>
              )
            })}
          </details>
        </article>
      ))}
    </section>
  )
}
export function Radar({ active, enter }) {
  const [research, study] = useState(false)
  const [data, set] = useState(null),
    [period, change] = useState(3),
    [busy, wait] = useState(''),
    [error, fail] = useState('')
  const [limit, cap] = useState(8),
    [past, pastMode] = useState(false)
  const pending = useRef(false)
  const loaded = useRef(0)
  async function scan(n, review = false, refresh = false, count = limit) {
    if (pending.current) return
    pending.current = true
    wait(review ? 'review' : 'scan')
    fail('')
    change(n)
    cap(count)
    pastMode(false)
    try {
      const next = await api('radar', { window: n, review, refresh, limit: count })
      set(next)
      loaded.current = Date.now()
    } catch (e) {
      fail(e.message)
      if (!review) set(null)
    } finally {
      wait('')
      pending.current = false
    }
  }
  useEffect(() => {
    if (!active || research) return
    function refresh() {
      if (!past && !document.hidden && Date.now() - loaded.current >= 300000) scan(period)
    }
    refresh()
    const timer = setInterval(refresh, 300000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [active, period, past, limit, research])
  const leaders = data?.sectors.flatMap((s) => s.picks.slice(0, 1)) || []
  const ready = leaders.filter((p) => p.buy)
  const peak = Math.max(1, ...(data?.sectors.flatMap((s) => s.counts) || []))
  const scanning = busy === 'scan'
  if (research)
    return (
      <Portfolio
        close={() => {
          study(false)
          pastMode(false)
          window.scrollTo(0, 0)
        }}
      />
    )
  return (
    <div className="radarPage">
      <Heading name="板块选股" desc="看行业热度怎么变，追踪前期龙头，再比较本期前排股票。">
        <div className="row wrapLine">
          <button
            className="primary"
            onClick={() => {
              study(true)
              window.scrollTo(0, 0)
            }}
          >
            <ChartNoAxesCombined />
            组合自进化
          </button>
          {!past && !scanning && data && (
            <button onClick={() => document.getElementById('radar-picks')?.scrollIntoView()}>查看精选</button>
          )}
          <button onClick={() => enter('')}>
            <ScanLine />
            手动查个股
          </button>
        </div>
      </Heading>
      <section className="panel radarPortfolio">
        <div className="row spread wrapLine">
          <div className="row wrapLine">
            <h2>
              <Layers />
              板块扫描
            </h2>
            <div className="row chips">
              {[3, 5].map((n) => (
                <button
                  key={n}
                  disabled={!!busy}
                  className={period === n ? 'active' : ''}
                  aria-pressed={period === n}
                  onClick={() => scan(n)}
                >
                  近 {n} 日
                </button>
              ))}
            </div>
          </div>
          <div className="row wrapLine">
            <select
              className="rotLimit"
              aria-label="精选行业数量"
              value={limit}
              disabled={!!busy}
              onChange={(e) => scan(period, false, false, +e.target.value)}
            >
              {[3, 5, 8].map((n) => (
                <option value={n} key={n}>
                  精选前 {n} 个行业
                </option>
              ))}
            </select>
            <button disabled={!!busy} onClick={() => scan(period, false, true)}>
              <RefreshCw />
              {scanning ? '正在扫描…' : '重新扫描'}
            </button>
            <button
              className="primary"
              disabled={!!busy || !leaders.length || past}
              onClick={() => scan(period, true)}
            >
              <Sparkles />
              {busy === 'review' ? '正在复核…' : 'DeepSeek 复核'}
            </button>
          </div>
        </div>
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        {scanning && (
          <div role="status" className="radarLoad">
            <ChartNoAxesCombined />
            正在核对最近 {period} 个交易日的行业热度、个股日线和公告…
          </div>
        )}
      </section>
      {!scanning && data && (
        <Rotation
          key={period + '-' + data.date + '-' + limit}
          active={active}
          pastMode={pastMode}
          data={data}
          enter={enter}
          limit={limit}
        />
      )}
      {!scanning && data && !past && (
        <>
          <section id="radar-picks" className="panel radarPortfolio">
            <h2>当期跨板块精选</h2>
            <div className="radarList">
              <strong>{leaders.length} 只首选</strong>
              {leaders.map((p) => (
                <button key={p.code} className={p.buy ? 'ready' : ''} onClick={() => enter(p.code)}>
                  {p.name}
                  <small>{p.buy ? '满足买点' : '观察'}</small>
                </button>
              ))}
            </div>
            <p>
              {data.date} 收盘 · 两池去重 {data.universe} 只 · 检查 {data.checked} 只前排 · 首选中{' '}
              {ready.length} 只满足买点，{leaders.length - ready.length} 只观察。
              {!ready.length && '本期没有首选触发买入。'}
            </p>
            <p>
              扫描时间 {data.asOf}　结果缓存 5 分钟，手动重算间隔 30 秒。AI
              复核仅发送首选股公开材料，按用量计费。
            </p>
            {data.warnings.map((w) => (
              <p className="radarWarning" key={w}>
                {w}
              </p>
            ))}
          </section>
          <Review review={data.review} />
          <div className="radarGrid">
            {data.sectors.map((s, i) => (
              <Sector key={s.name} s={s} i={i} days={data.days} peak={peak} enter={enter} />
            ))}
          </div>
          <details className="panel radarRules">
            <summary>板块和个股是怎么选出来的？</summary>
            <p>
              数据来自
              <a href="https://quote.eastmoney.com/ztb/" target="_blank" rel="noreferrer">
                东方财富涨停池、强势股池 ↗
              </a>
              。以沪深 300
              日线确定交易日期，柱形为每天去重后的涨停家数。使用数据源行业简称。只统计这两个池中的股票，未遍历所有上市公司。
            </p>
            <p>
              要求最新日有涨停、至少两天活跃、涉及至少两只不同股票。涨停家数从旧到新乘以 1 到 {data.window}
              ，再加活跃天数的两倍和不同涨停股票数。分数只用于本期排序。
            </p>
            <p>
              每个行业先看涨停池和强势股池各 3
              只，数量不足时互补。优先近期多次涨停、连板或涨幅靠前及成交额高的股票。排除
              ST、退市标记、新股标记、数据不全和重大风险词命中的公告。涨停股和公告源不可用的股票只观察。
            </p>
            <p>
              依次比较是否满足买点、公告可用性、多头排列、20 日线方向、技术条件通过数、距 10
              日线的偏离、近期涨停次数与成交额。样本外表现不参与排名。个股页按原有价格规则回测，未验证整套板块轮动策略。名单不包含仓位分配，也不会自动交易。
            </p>
          </details>
        </>
      )}
    </div>
  )
}
