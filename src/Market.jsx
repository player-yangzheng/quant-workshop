import { Briefs } from './Briefs'
import { ReviewCharts } from './ReviewCharts'
import React, { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, Search, ScanText } from 'lucide-react'
import { Heading } from './Research'
import { navigate, api, analyze } from './core'

const tabs = {
  leaders: '龙头榜',
  hot: '热门股',
  up: '涨停池',
  lb: '连板池',
  zb: '炸板池',
  dt: '跌停池',
  drawdown: '回撤榜',
}
function Board({ doc, today, current, benchmark }) {
  const { stats: s, ladder, mood } = doc
  const [tab, pick] = useState('leaders'),
    [q, find] = useState(''),
    [selected, setSelected] = useState(doc.leaders[0] || doc.pools.up[0])
  function select(x) {
    if (!x) return
    setSelected(doc.leaders.find((row) => row.code === x.code) || x)
    document.getElementById('stock-kline')?.scrollIntoView({ block: 'start' })
  }
  const rows = doc[tab] || doc.pools[tab] || []
  const data = rows.filter((x) =>
    [x.name, x.code, x.title, x.reason, x.sector, ...(x.concepts || [])].join(' ').includes(q.trim()),
  )
  const metrics = [
    ['涨停', s.upCount],
    ['跌停', s.downCount],
    ['炸板', s.zhaCount],
    ['封板率', s.sealRate + '%'],
    ['最高连板', s.maxBoard + ' 板'],
    ['情绪分', mood ?? '—'],
  ]
  return (
    <>
      <div className="metrics six">
        {metrics.map(([k, v]) => (
          <div key={k} className="panel">
            <small>{k}</small>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <ReviewCharts
        benchmark={benchmark}
        doc={doc}
        today={today}
        current={current}
        selected={selected}
        onSelect={setSelected}
      />
      <div className="split board">
        <section className="panel block">
          <h2>
            热门方向 <small>按快照涨停家数</small>
          </h2>
          {s.sectors.slice(0, 7).map(({ name, n }) => (
            <button
              className="barrow"
              key={name}
              onClick={() => {
                pick('up')
                find(name)
              }}
            >
              <span>{name}</span>
              <i>
                <b style={{ width: (100 * n) / s.sectors[0].n + '%' }} />
              </i>
              {n}
            </button>
          ))}
          {!s.sectors.length && <p>暂无题材统计。</p>}
        </section>
        <section className="panel block">
          <h2>
            连板梯队 <small>点击名称查看 K 线</small>
          </h2>
          <div className="ladder">
            {ladder.map((x) => (
              <div className="rung row" key={x.board}>
                <b>{x.board} 板</b>
                <small>{x.todayCount} 家</small>
                <div className="row chips">
                  {x.list.map((a) => (
                    <button
                      key={a.code}
                      onClick={() => {
                        select(doc.pools.up.find((x) => x.code === a.code) || a)
                      }}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section className="panel block">
        <div className="row spread boardtabs">
          <div className="row chips">
            {Object.entries(tabs).map(([k, v]) => (
              <button
                className={tab === k ? 'active' : ''}
                key={k}
                onClick={() => {
                  pick(k)
                  find('')
                }}
              >
                {v}
              </button>
            ))}
          </div>
          <label className="search compact">
            <Search />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                find(e.target.value)
              }}
              placeholder="名称、代码、题材"
            />
          </label>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {[
                  '序号',
                  '名称',
                  '代码',
                  '涨跌幅',
                  '连板',
                  '快照题材 / 归因',
                  tab === 'hot' ? '热度' : '龙头分',
                ].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((x, i) => (
                <tr key={x.code}>
                  <td>{i + 1}</td>
                  <td>
                    <button className="plain" onClick={() => select(x)}>
                      {x.name}
                    </button>
                  </td>
                  <td>{x.code}</td>
                  <td className={(x.chg ?? x.rise) > 0 ? 'up' : 'down'}>
                    {(x.chg ?? x.rise)?.toFixed(2) ?? '—'}%
                  </td>
                  <td>{x.daysText || x.board || x.boards || '—'}</td>
                  <td>{x.reason || x.title || x.sector || '—'}</td>
                  <td>{x.score?.total ?? x.heat ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!data.length && <p>没有匹配的记录。</p>}
        <p className="sub">
          情绪分综合涨跌停占比、封板率、炸板抗性、晋级率和最高板，权重分别为
          26%、24%、18%、20%、12%。晋级率缺失时，以 50 分计入。
        </p>
      </section>
    </>
  )
}
export function Review() {
  const benchmark = useState('000001')
  const [r, set] = useState(null),
    [day, pick] = useState(''),
    [err, error] = useState(''),
    [nonce, reload] = useState(0),
    [status, setStatus] = useState(null),
    [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    set(null)
    error('')
    api('review?day=' + encodeURIComponent(day))
      .then((x) => {
        if (alive) set(x)
      })
      .catch((e) => {
        if (alive) error(e.message)
      })
    return () => {
      alive = false
    }
  }, [day, nonce])
  useEffect(() => {
    if (!r) return
    let alive = true
    const refreshStatus = () =>
      api('review/status')
        .then((x) => {
          if (alive) setStatus(x)
        })
        .catch(() => {})
    refreshStatus()
    const timer = setInterval(refreshStatus, 10000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [r?.selected, nonce])
  useEffect(() => {
    if (!r || r.selected.slice(0, 10) !== r.today) return
    const timer = setInterval(() => reload((n) => n + 1), 30000)
    return () => clearInterval(timer)
  }, [r?.selected, r?.today])
  const selectedDay = r?.selected?.slice(0, 10)
  const [prev, next] = r ? navigate(r.dates, r.today, selectedDay) : []
  const actual = r?.doc?.stats.date
  const change = (d) => pick(d === r?.today ? '' : d)
  async function refresh() {
    setBusy(true)
    try {
      await api('review/refresh', {})
      reload(nonce + 1)
    } catch (e) {
      error(e.message)
    } finally {
      setBusy(false)
    }
  }
  async function rebuild() {
    setBusy(true)
    try {
      const result = await api('review/rebuild', { day: r.selected.slice(0, 10) })
      pick(result.selected)
      reload(nonce + 1)
    } catch (e) {
      error(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Heading name="市场复盘" desc="指数走势、涨跌停与本地快照">
        <div className="row dates">
          <button aria-label="上一个存档" disabled={!prev} onClick={() => change(prev)}>
            <ChevronLeft />
          </button>
          <input
            type="date"
            aria-label="复盘日期"
            value={selectedDay || day}
            max={r?.today}
            onChange={(e) => change(e.target.value)}
          />
          <button aria-label="下一个存档或今天" disabled={!next} onClick={() => change(next)}>
            <ChevronRight />
          </button>
          <button onClick={() => pick('')}>今天</button>
          <button title="读取最新快照状态" onClick={() => reload(nonce + 1)}>
            <RefreshCw />
          </button>
          <button onClick={refresh} disabled={busy || status?.refresh?.running}>
            {status?.refresh?.running ? '正在刷新…' : busy ? '提交中…' : '刷新行情快照'}
          </button>
        </div>
      </Heading>
      {err ? (
        <p className="notice">{err}</p>
      ) : !r ? (
        <p>加载中…</p>
      ) : !r.doc ? (
        <div className="panel empty">
          所选日期没有快照。
          {selectedDay < r.today && (
            <button disabled={busy} onClick={rebuild}>
              按本地日线重建
            </button>
          )}
          <div className="row chips">
            {r.dates.map((d) => (
              <button key={d} onClick={() => change(d)}>
                {d}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="notice">
            {r.doc.source || (actual !== selectedDay ? '今天暂无快照，当前展示最近存档。' : 'Fupan 原始归档')}{' '}
            数据日期 <b>{actual}</b>　覆盖 {r.doc.stats.scanned?.toLocaleString()} 只股票　·　已存{' '}
            {r.dates.length} 天
            {r.doc.coverage && <>　·　题材、盘中封单缺失，使用{r.doc.coverage.nameSource}</>}
          </div>
          {actual < r.today && selectedDay === actual && (
            <button disabled={busy} onClick={rebuild}>
              更新历史重建
            </button>
          )}
          {selectedDay === r.today && status && (
            <div className="row chips">
              {['morning', 'close', 'live']
                .filter((stage) => stage === 'live' || status.available?.includes(stage))
                .map((stage) => (
                  <button
                    key={stage}
                    onClick={() => {
                      pick(r.today + '|' + stage)
                    }}
                  >
                    {{ morning: '11:35 盘中', close: '15:10 收盘', live: '最新快照' }[stage]}
                  </button>
                ))}
              <small>
                {status.refresh?.running
                  ? '行情刷新中'
                  : status.latest
                    ? `最近更新 ${new Date(status.latest.capturedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`
                    : '等待首次快照'}
              </small>
              {status.refresh?.error && <small>{status.refresh.error}</small>}
            </div>
          )}
          <Board
            benchmark={benchmark}
            key={r.selected}
            doc={r.doc}
            today={r.today}
            current={selectedDay === r.today}
          />
        </>
      )}
    </>
  )
}

const example =
  '网传某芯片企业将扩产，尚未经证实。\n行业简报称，机器人零部件订单增长。\n某新能源企业澄清，网传减持计划不实。'
function Manual({ active }) {
  const [input, write] = useState(''),
    [doc, set] = useState(),
    [rows, show] = useState([])
  useEffect(() => {
    if (active)
      api('review')
        .then((r) => set(r.doc))
        .catch(() => set(null))
  }, [active])
  const topics = {}
  for (const r of rows) for (const t of r.topics) topics[t] = (topics[t] || 0) + 1
  const sorted = Object.entries(topics).sort((a, b) => b[1] - a[1])
  function edit(v) {
    write(v)
    show([])
  }
  return (
    <>
      <div className="split news">
        <section className="panel block">
          <div className="row spread">
            <h2>快讯原文</h2>
            <button onClick={() => edit(example)}>填入虚构示例</button>
          </div>
          <textarea
            value={input}
            onChange={(e) => edit(e.target.value)}
            placeholder="每行粘贴一条快讯或小作文…"
            maxLength={20000}
          />
          <button className="primary run" disabled={!input.trim()} onClick={() => show(analyze(input, doc))}>
            <ScanText />
            本地分析
          </button>
          <p className="sub">
            使用本地词表，不向外部发送文字。主体匹配范围为{doc?.stats.date || '最近'}
            快照中的榜单与各池。提及频次不代表市场热度，传闻标记不能验证真伪。
          </p>
        </section>
        <section className="panel block">
          <h2>研读结果</h2>
          {!rows.length ? (
            <p>分析后会显示题材提及次数、情绪词、相关主体和需要核实的表述。</p>
          ) : (
            <>
              <div className="row chips">
                {sorted.map(([t, n]) => (
                  <span key={t} className="tag">
                    {t} · {n} 条
                  </span>
                ))}
              </div>
              {rows.map((r, i) => (
                <div className="excerpt" key={i}>
                  <b>
                    {r.denial.length ? '澄清 / 否认' : r.rumor.length ? '疑似传闻 · 待核实' : '来源待核实'}
                    　·　{r.mood}
                  </b>
                  <p>{r.s}</p>
                  <small>
                    题材　{r.topics.join('、') || '未识别'}　　主体　{r.names.join('、') || '未匹配'}
                  </small>
                  {!!r.archived.length && (
                    <p className="sub">
                      同时出现在 {doc?.stats.date} 龙头榜的主体　{r.archived.join('、')}
                      。仅按名称或代码匹配，不能证实消息内容。
                    </p>
                  )}
                  <p className="sub">
                    命中词　{[...r.pos, ...r.neg, ...r.rumor, ...r.denial].join('、') || '无'}
                  </p>
                </div>
              ))}
            </>
          )}
        </section>
      </div>
    </>
  )
}

export function News({ active }) {
  const [briefs, show] = useState(true)
  return (
    <>
      <Heading
        name="快讯研读"
        desc={
          briefs
            ? '按归档时间回看公开材料，时间均为北京时间。'
            : '公开财经快讯按发布时间排列，时间均为北京时间。'
        }
      >
        <div className="row chips">
          <button aria-pressed={briefs} className={briefs ? 'active' : ''} onClick={() => show(true)}>
            每日简报
          </button>
          <button aria-pressed={!briefs} className={!briefs ? 'active' : ''} onClick={() => show(false)}>
            实时快讯
          </button>
        </div>
      </Heading>
      {briefs ? <Briefs active={active} /> : <Stream active={active} />}
    </>
  )
}

function Stream({ active }) {
  const [feed, set] = useState(null),
    [doc, archive] = useState(null),
    [busy, wait] = useState(false)
  const [auto, toggle] = useState(true),
    [error, fail] = useState(''),
    [q, search] = useState(''),
    [source, pick] = useState('全部')
  const [manual, open] = useState(false)
  const pending = React.useRef(false)
  async function load() {
    if (pending.current || document.hidden) return
    pending.current = true
    wait(true)
    try {
      const result = await api('news')
      if (!result.items.length) throw Error('暂时无法获取快讯，请稍后重试。')
      set(result)
      fail('')
    } catch (e) {
      fail(e.message)
    } finally {
      pending.current = false
      wait(false)
    }
  }
  useEffect(() => {
    if (!active) return
    api('review')
      .then((r) => archive(r.doc))
      .catch(() => archive(null))
    load()
    if (!auto) return
    const t = setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', load)
    }
  }, [active, auto])
  const rows = React.useMemo(
    () => feed?.items.map((x) => ({ ...x, ...analyze(x.text, doc)[0] })) || [],
    [feed, doc],
  )
  const hits = rows.filter(
    (x) => (source === '全部' || x.source === source) && (x.text + x.topics.join(' ')).includes(q.trim()),
  )
  const counts = {}
  for (const row of rows) for (const t of row.topics) counts[t] = (counts[t] || 0) + 1
  const topics = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
  const time = (t) =>
    t ? new Date(t * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '未获取'
  return (
    <>
      <div className="row spread wrapLine" style={{ marginBottom: 16 }}>
        <strong>实时快讯</strong>
        <div className="row">
          <button className={auto ? 'active' : ''} onClick={() => toggle(!auto)}>
            {auto ? '自动刷新 · 30 秒' : '自动刷新已关'}
          </button>
          <button onClick={load} disabled={busy}>
            <RefreshCw />
            {busy ? '更新中…' : '刷新'}
          </button>
        </div>
      </div>
      {error && (
        <p className="notice">
          {error} {feed ? '以下为之前加载的消息。' : ''}
        </p>
      )}
      <div className="newsLayout">
        <section className="panel block">
          <div className="row spread wrapLine">
            <div className="row chips">
              {['全部', '新浪财经', '东方财富'].map((s) => (
                <button className={s === source ? 'active' : ''} key={s} onClick={() => pick(s)}>
                  {s}
                </button>
              ))}
            </div>
            <label className="search compact">
              <Search />
              <input
                type="search"
                value={q}
                placeholder="搜快讯或题材"
                onChange={(e) => search(e.target.value)}
              />
            </label>
          </div>
          {!hits.length && (
            <p>{busy ? '正在从公开来源获取快讯…' : rows.length ? '暂无匹配内容。' : '暂无可用快讯。'}</p>
          )}
          {hits.map((r) => (
            <article className="flash" key={r.source + r.time + r.s.slice(0, 64)}>
              <div className="row spread wrapLine">
                <time>{r.time}</time>
                <a href={r.url} target="_blank" rel="noreferrer">
                  {r.source} ↗
                </a>
              </div>
              <p>{r.s}</p>
              <div className="row chips">
                {r.topics.map((t) => (
                  <button key={t} onClick={() => search(t)}>
                    {t}
                  </button>
                ))}
                <span className="tag">{r.mood}</span>
                {r.denial.length > 0 ? (
                  <b>涉及澄清或否认</b>
                ) : r.rumor.length > 0 ? (
                  <b>疑似传闻 · 待核实</b>
                ) : null}
              </div>
              <details>
                <summary>查看措辞和主体</summary>
                <p>
                  命中词　{[...r.pos, ...r.neg, ...r.rumor, ...r.denial].join('、') || '无'}
                  <br />
                  榜单中同名主体　{r.names.join('、') || '未匹配'}
                  <br />
                  其中出现在 {doc?.stats.date || '最近'} 龙头榜的主体　{r.archived.join('、') || '无'}
                </p>
              </details>
            </article>
          ))}
        </section>
        <aside className="panel block">
          <h3>来源与更新</h3>
          {feed?.status.map((x) => (
            <p key={x.name}>
              <b>{x.name}</b>　{x.stale ? (x.at ? '缓存 · 本次获取失败' : '无法连接') : '最近获取'}
              <br />
              {time(x.at)}
            </p>
          ))}
          <p className="sub">
            页面可见时轮询。源站可能延迟，消息时间以每条原文为准。仅作本地词语匹配，未调用 AI 或核实传闻。
          </p>
          <h3>本批提及的题材</h3>
          <p className="sub">共 {rows.length} 条快讯，按提及条数排序。</p>
          {topics.map(([t, n]) => (
            <button
              className="barrow"
              key={t}
              onClick={() => {
                pick('全部')
                search(t)
                window.scrollTo(0, 0)
              }}
            >
              <span>{t}</span>
              <i>
                <b style={{ width: (100 * n) / topics[0][1] + '%' }} />
              </i>
              {n}
            </button>
          ))}
          <button className="run" onClick={() => open(true)}>
            另行粘贴文本
          </button>
        </aside>
      </div>
      {manual && (
        <dialog
          className="manualNews"
          ref={(node) => {
            if (node && !node.open) node.showModal()
          }}
          onCancel={() => open(false)}
        >
          <div className="inside">
            <button onClick={() => open(false)}>关闭</button>
            <Manual active={active} />
          </div>
        </dialog>
      )}
    </>
  )
}
