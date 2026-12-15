import React, { useMemo, useState, useRef, useEffect } from 'react'
import {
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  Orbit,
  ListOrdered,
  History,
  Pin,
  Search,
} from 'lucide-react'
import { api } from './core'
import { industry, signed, components, coordinate, paths, labels } from './rotation.js'
import './rotation.css'

const palette = [
  '#3358e8',
  '#cf6b15',
  '#08997e',
  '#9f53cc',
  '#d54669',
  '#337994',
  '#88932d',
  '#7054cb',
  '#5d768e',
]
const date = (d) => d.slice(5).replace('-', '/')
const tone = (n) => (n > 0 ? 'rotUp' : n < 0 ? 'rotDown' : '')
function OrbitPlot({ frames, index, focus, pins, pick, motion }) {
  const box = useRef()
  const [w, width] = useState(720)
  const h = w < 500 ? 338 : 398
  const [fraction, progress] = useState(1)
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      if (e.contentRect.width > 0) width(Math.round(e.contentRect.width))
    })
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!motion || !index || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      progress(1)
      return
    }
    let start = performance.now(),
      id
    function step(t) {
      const k = Math.min(1, Math.max(0, (t - start) / 850))
      progress(k * k * (3 - 2 * k))
      if (k < 1) id = requestAnimationFrame(step)
    }
    progress(0)
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
  }, [index, motion])
  const rows = frames[index].rows
  const tracks = useMemo(() => {
    const list = [focus, ...pins]
    for (const r of rows.slice(0, w < 500 ? 3 : 5)) list.push(r.name)
    for (const r of rows.filter(
      (r) =>
        (r.relative < 1 && r.delta > 0) ||
        (r.relative >= 1 && r.delta < 0) ||
        (r.relative < 1 && r.delta < 0),
    )) {
      if (
        list.some((n) => {
          const x = rows.find((k) => k.name === n)
          return x && x.relative < 1 === r.relative < 1 && Math.sign(x.delta) === Math.sign(r.delta)
        })
      )
        continue
      list.push(r.name)
    }
    return paths(frames, index, [...new Set(list)].filter(Boolean).slice(0, w < 500 ? 5 : 9), w, h)
  }, [frames, index, focus, pins, w, h, rows])
  const active = tracks.map((t) => {
    const points = t.points.slice()
    if (fraction < 1 && points.length >= 2) {
      const a = points.at(-2),
        b = points.at(-1)
      points[points.length - 1] = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction }
    }
    return { ...t, points }
  })
  const texts = labels(active, w, h)
  const px = (r) => coordinate({ relative: r, delta: 0 }, w, h).x
  const py = (d) => coordinate({ relative: 1, delta: d }, w, h).y
  const color = (n) =>
    n === focus ? palette[0] : palette[1 + ([...n].reduce((v, c) => v + c.charCodeAt(0), 0) % 8)]
  return (
    <div ref={box} className="rotPlot">
      <svg
        viewBox={'0 0 ' + w + ' ' + h}
        role="img"
        aria-label="热度轮动图。越靠右相对热度越高，往上代表热度增长。可用右侧排行选择板块。"
      >
        {['#eaf3ff', '#e5f7f0', '#f2f3f9', '#fff3e6'].map((c, i) => (
          <rect
            key={c}
            x={((i % 2) * w) / 2}
            y={(Math.floor(i / 2) * h) / 2}
            width={w / 2}
            height={h / 2}
            fill={c}
          />
        ))}
        {[0.25, 0.5, 1, 2, 4].map((x) => (
          <g key={x}>
            <line
              x1={px(x)}
              x2={px(x)}
              y1={0}
              y2={h}
              stroke={x === 1 ? '#91a0ba' : '#d8e2ec'}
              strokeDasharray={x === 1 ? '' : '3 4'}
            />
            <text x={px(x)} y={h - 6} textAnchor="middle">
              {x === 1 ? '行业均值' : x + '×'}
            </text>
          </g>
        ))}
        {[-30, -10, 0, 10, 30].map((y) => (
          <g key={y}>
            <line
              y1={py(y)}
              y2={py(y)}
              x1={0}
              x2={w}
              stroke={y === 0 ? '#91a0ba' : '#d8e2ec'}
              strokeDasharray={y === 0 ? '' : '3 4'}
            />
            <text x={4} y={py(y) - 4}>
              {signed(y)}
            </text>
          </g>
        ))}
        {['低位升温', '高位升温', '低位降温', '高位降温'].map((s, i) => (
          <text
            key={s}
            className="rotQuad"
            textAnchor={i % 2 ? 'end' : 'start'}
            x={i % 2 ? w - 12 : 12}
            y={i < 2 ? 21 : h - 26}
            fill={['#3876ae', '#19765f', '#747990', '#ae681e'][i]}
          >
            {s}
          </text>
        ))}
        {rows.map((row) => {
          const p = coordinate(row, w, h)
          if (!p) return null
          return (
            <circle
              key={row.name}
              cx={p.x}
              cy={p.y}
              r="3.4"
              fill="#758ba8"
              opacity=".35"
              onClick={() => pick(row.name)}
            >
              <title>
                {industry(row.name)}　热度 {row.score}　{signed(row.delta)}
              </title>
            </circle>
          )
        })}
        {active
          .slice()
          .reverse()
          .map(({ name, points }) => {
            const hue = color(name)
            return (
              <g key={name} pointerEvents="none">
                {points.slice(1).map((b, i) => {
                  const a = points[i],
                    opacity = (i + 1) / points.length
                  return (
                    <g key={i} opacity={opacity}>
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={hue}
                        strokeWidth={name === focus ? 3 : 1.8}
                        strokeLinecap="round"
                      />
                      <circle cx={a.x} cy={a.y} r="3" fill={hue} />
                    </g>
                  )
                })}
              </g>
            )
          })}
        {active.map(({ name, points }, i) => {
          const p = points.at(-1),
            t = texts[i],
            hue = color(name)
          const r = rows.find((x) => x.name === name)
          return (
            <g key={name} className="rotPoint" onClick={() => pick(name)}>
              <title>
                {industry(name)}　热度 {r.score}　较前日 {signed(r.delta)}　均值的 {r.relative.toFixed(2)} 倍
              </title>
              {t && <line x1={p.x} y1={p.y} x2={t.x + t.width / 2} y2={t.y} stroke={hue} opacity=".55" />}
              <circle cx={p.x} cy={p.y} r={name === focus ? 15 : 10} fill={hue} opacity=".16" />
              <circle
                cx={p.x}
                cy={p.y}
                r={name === focus ? 8 : 5.5}
                stroke="white"
                strokeWidth="2"
                fill={hue}
              />
              {t && (
                <>
                  <rect
                    x={t.x}
                    y={t.y - 10}
                    width={t.width}
                    height={20}
                    rx="5"
                    fill={name === focus ? hue : 'white'}
                    fillOpacity=".96"
                  />
                  <text
                    x={t.x + t.width / 2}
                    y={t.y + 4}
                    textAnchor="middle"
                    className="rotLabel"
                    fill={name === focus ? 'white' : hue}
                  >
                    {industry(name)}
                  </text>
                </>
              )}
            </g>
          )
        })}
      </svg>
      {rows[0]?.delta == null && <div className="rotWaiting">正在核对前期数据，暂未计算变化</div>}
    </div>
  )
}

function Breakdown({ row: r, frame, limit, articles }) {
  const { added, kept, lost } = components(r)
  const diff = r.counts.at(-1) - r.counts.at(-2)
  const matched = articles
    .filter((x) =>
      [industry(r.name), ...Object.values(r.members)].some((t) => t.length >= 2 && x.text.includes(t)),
    )
    .slice(0, 4)
  const why = r.excluded.length
    ? r.excluded.join('，')
    : r.position > limit
      ? '通过持续性筛选后排第 ' + r.position + '，本次展示前 ' + limit + ' 个行业。'
      : '通过持续性筛选后排第 ' + r.position + '，在前 ' + limit + ' 名内。'
  return (
    <section className="panel rotBreak">
      <div>
        <h2>
          {industry(r.name)} · {r.score} 分 <small className={tone(r.delta)}>较上期 {signed(r.delta)}</small>
        </h2>
        <p>{frame.days.map((d, i) => date(d) + ' ' + r.counts[i] + ' 家').join('　→　')}</p>
        <p>
          本日涨停
          {diff ? '比上一交易日' + (diff > 0 ? '多' : '少') + Math.abs(diff) + ' 家' : '家数与上一交易日相同'}
          ，其中延续 {kept.length} 家、新上榜 {added.length} 家，另有 {lost.length} 家退出。
        </p>
        <p>{why}</p>
        <details>
          <summary>哪些股票带动了变化？</summary>
          {[
            [added, '新上榜'],
            [kept, '连续涨停'],
            [lost, '退出涨停池'],
          ].map(([v, t]) => (
            <p key={t}>
              {t}　{v.join('、') || '无'}
            </p>
          ))}
          <p>仅对比两日涨停池。新上榜指上一交易日未在池内。</p>
        </details>
      </div>
      <div>
        <h3>热度怎么来的？</h3>
        <div className="rotFormula">
          {[
            ['涨停加权', r.weight],
            ['活跃日加分', r.active * 2],
            ['不同股票', r.breadth],
          ].map(([name, value], i) => (
            <div key={name}>
              <small>{name}</small>
              <b>{value}</b>
              <span>{r.delta != null ? signed(r.changes[i] * (i === 1 ? 2 : 1)) : ''}</span>
            </div>
          ))}
        </div>
        <p>
          {r.counts.map((v, i) => v + '×' + (i + 1)).join(' + ')} = {r.weight}
          。越近的涨停权重越高。每个活跃日加 2 分，每只不同的涨停股加 1 分。
        </p>
        {r.delta != null && (
          <p>
            上期 {r.previousScore} 分，三项分别变化 {signed(r.changes[0])}、{signed(2 * r.changes[1])}、
            {signed(r.changes[2])} 分。
          </p>
        )}
      </div>
      <div>
        <h3>消息线索</h3>
        {matched.map((a, i) => (
          <a className="rotLink" key={i} href={a.links[0].url} target="_blank" rel="noreferrer">
            {a.links[0].source} · {a.links[0].time.slice(0, 16)}　{a.text.slice(0, 64)} ↗
          </a>
        ))}
        <p>
          {!matched.length && '这期没有可匹配的公开材料。'}
          消息按行业或当日涨停股名称匹配。数据能说明哪些股票在带动热度，不能证明具体消息引发了上涨。
        </p>
      </div>
    </section>
  )
}

function Former({ cycle, enter, focus }) {
  const [view, filter] = useState('all')
  if (!cycle?.past.length) return null
  const past = cycle.past
  const rows = cycle.rows.filter(
    (r) => view === 'all' || (view === 'leader' ? r.leader.chain >= 2 : r.counts.at(-1) > 0),
  )
  return (
    <section className="panel rotFormer">
      <div className="row spread wrapLine">
        <h2>
          <History />
          前期热点与老龙头
        </h2>
        <div className="row chips">
          {[
            ['all', '全部'],
            ['live', '今日有涨停'],
            ['leader', '前期连板'],
          ].map(([id, label]) => (
            <button
              key={id}
              aria-pressed={view === id}
              className={view === id ? 'active' : ''}
              onClick={() => filter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p>
        前期 {date(past[0])} 至 {date(past.at(-1))}（{past.length} 个交易日）　对照 {date(cycle.recent[0])} 至{' '}
        {date(cycle.recent.at(-1))}。先按前期热度选行业，再看最近发生了什么。
      </p>
      {past.length < 10 && <p className="radarWarning">前期不足 10 个交易日，按实际可用天数展示。</p>}
      <div className="rotScroll">
        <table>
          <thead>
            <tr>
              {[
                '前期名次 / 行业',
                '日均占比',
                '前期代表股',
                '前期最长连涨 / 连板',
                '代表股近期涨跌',
                '近期涨停家数',
                '当前变化',
                '老股与新面孔',
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const l = r.leader
              return (
                <tr key={r.name}>
                  <td>
                    <button className="plain" onClick={() => focus(r.name)}>
                      #{r.rank}　{industry(r.name)}
                    </button>
                  </td>
                  <td>{r.share.toFixed(2)}%</td>
                  <td>
                    <button className="plain" onClick={() => enter(l.code)}>
                      {l.name} ↗
                    </button>
                  </td>
                  <td title={'前期涨停日 ' + l.dates.join('、')}>
                    {l.run == null ? '—' : l.run + ' 日'} / {l.chain} 板
                  </td>
                  <td className={tone(l.change)}>{l.change == null ? '—' : signed(l.change) + '%'}</td>
                  <td>{r.counts.join(' → ')}</td>
                  <td>{r.state}</td>
                  <td>
                    <details>
                      <summary>
                        {r.reappeared.includes(cycle.recent.at(-1))
                          ? '老龙头再涨停'
                          : r.fresh.length
                            ? '新增 ' + r.fresh.length + ' 只'
                            : r.returning.length
                              ? '前期股再现'
                              : '老龙头未再封板'}
                      </summary>
                      <p>代表股近期涨停日　{r.reappeared.map(date).join('、') || '无'}</p>
                      <p>前期上过榜　{r.returning.join('、') || '无'}</p>
                      <p>前期未上榜　{r.fresh.join('、') || '无'}</p>
                    </details>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <p>当前没有符合条件的前期行业。</p>}
      <details>
        <summary>为什么有些行业没有出现在当期精选里？</summary>
        <p>
          前期至少 2
          天有涨停，按行业每天占全池涨停家数的比例取平均。取前十，另补最多五个出现过至少三连板的行业。代表股按前期窗口内最长连续涨停、涨停次数、涨停日合计成交额排序，未用近期走势选股。
        </p>
        <p>
          连涨统计每日收盘高于前收盘的连续天数。连板只看连续进入涨停池的天数。近期涨跌从前期末日收盘起算。重新出现仅表示前一日没有涨停、本日有涨停。过去走强不能证明接下来一定补涨。
        </p>
      </details>
    </section>
  )
}

export function Rotation({ data, active, pastMode, enter, limit }) {
  const [history, update] = useState(null),
    [err, fail] = useState(''),
    [cursor, move] = useState(-1),
    [selected, focus] = useState(''),
    [pins, pin] = useState([]),
    [play, start] = useState(false),
    [sort, order] = useState('rank'),
    [query, search] = useState('')
  const board = useRef()
  useEffect(() => {
    let ignore = false
    api('radar', { window: data.window, history: true })
      .then((x) => {
        if (ignore) return
        if (x.end !== data.date) throw Error('交易日已切换，请刷新扫描。')
        update(x)
        fail('')
      })
      .catch((e) => {
        if (!ignore) fail(e.message)
      })
    return () => {
      ignore = true
    }
  }, [data.asOf, data.window, data.date])
  const frames = history?.frames || [data.current]
  const last = frames.length - 1,
    index = cursor < 0 ? last : Math.min(last, cursor),
    frame = frames[index]
  const current = frame.rows.find((r) => r.name === selected) || frame.rows[0]
  const rows = frame.rows.filter(
    (r) =>
      (industry(r.name) + r.name).toLowerCase().includes(query.trim().toLowerCase()) &&
      (sort !== 'pass' || r.position),
  )
  if (sort === 'growth') rows.sort((a, b) => b.delta - a.delta)
  useEffect(() => {
    pastMode(index !== last)
  }, [index, last, pastMode])
  useEffect(() => {
    if (!active) start(false)
  }, [active])
  useEffect(() => {
    if (!play) return
    const id = setTimeout(() => {
      if (index === last) start(false)
      else move(index + 1)
    }, 1350)
    return () => clearTimeout(id)
  }, [play, index, last])
  function go(i) {
    start(false)
    move(i)
  }
  function choose(n) {
    start(false)
    focus(n)
  }
  function inspect(n) {
    const i = frames.findLastIndex((f) => f.rows.some((r) => r.name === n))
    if (i < 0) return
    go(i)
    choose(n)
    search('')
    order('rank')
    board.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  if (!current) return null
  return (
    <>
      <section className="panel rotBoard" ref={board}>
        <div className="rotChart">
          <div className="row spread wrapLine">
            <h2>
              <Orbit />
              板块热度轮动
            </h2>
            <b>
              {frame.date} {index !== last ? '· 回看' : ''}
            </b>
          </div>
          <p>往右看谁更热，往上看谁在升温。尾迹最多 6 个交易日，圆点是所选日期。</p>
          <OrbitPlot
            frames={frames}
            index={index}
            focus={current.name}
            pins={pins}
            pick={choose}
            motion={play}
          />
          <div className="row spread wrapLine rotCaption">
            <span>↑ 热度较上期变化（分）</span>
            <span>相对当期均值 {frame.mean} 分 →</span>
          </div>
          <div className="rotTransport">
            <button
              className="primary"
              disabled={!last}
              onClick={() => {
                if (!play && index === last) move(0)
                start(!play)
              }}
            >
              {play ? <Pause /> : <Play />}
              {play ? '暂停' : '播放'}
            </button>
            <button aria-label="前一交易日" className="icon" disabled={!index} onClick={() => go(index - 1)}>
              <ChevronLeft />
            </button>
            <input
              aria-label="轮动日期"
              type="range"
              min="0"
              max={last}
              value={index}
              disabled={!last}
              aria-valuetext={frame.date}
              onChange={(e) => go(+e.target.value)}
            />
            <button
              aria-label="后一交易日"
              className="icon"
              disabled={index === last}
              onClick={() => go(index + 1)}
            >
              <ChevronRight />
            </button>
            <button onClick={() => go(last)}>最新</button>
          </div>
          <p>
            {err ||
              (!history
                ? '正在补齐历史轨迹…'
                : date(frames[0].date) +
                  ' 至 ' +
                  date(frames[last].date) +
                  ' · ' +
                  frames.length +
                  ' 期。' +
                  (history.gap ? '更早有缺口，轨迹在缺口处停止。' : ''))}
          </p>
        </div>
        <div className="rotRank">
          <div className="row spread">
            <h2>
              <ListOrdered />
              行业排行
            </h2>
            <small>
              {rows.length} / {frame.rows.length} 个
            </small>
          </div>
          <div className="rotFilter">
            <label>
              <Search />
              <input
                type="search"
                placeholder="搜行业"
                aria-label="搜索行业"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <select aria-label="排行方式" value={sort} onChange={(e) => order(e.target.value)}>
              <option value="rank">全部热度</option>
              <option value="growth">升温最快</option>
              <option value="pass">通过筛选</option>
            </select>
          </div>
          <div className="rotColumns">
            <span>名次</span>
            <span>行业</span>
            <span>热度</span>
            <span>变化</span>
            <span>固定</span>
          </div>
          <div className="rotRows" key={sort + query}>
            {rows.map((r) => (
              <div className={'rotRow' + (current.name === r.name ? ' chosen' : '')} key={r.name}>
                <button
                  className="rotPick"
                  onClick={() => choose(r.name)}
                  aria-pressed={current.name === r.name}
                >
                  <small>{r.rank}</small>
                  <b>
                    {industry(r.name)}
                    {r.position <= limit && <i title="进入精选范围" />}
                  </b>
                  <span>{r.score}</span>
                  <strong className={tone(r.delta)}>{signed(r.delta)}</strong>
                </button>
                <button
                  className="icon"
                  aria-label={'固定轨迹 ' + industry(r.name)}
                  aria-pressed={pins.includes(r.name)}
                  onClick={() =>
                    pin((p) =>
                      p.includes(r.name) ? p.filter((n) => n !== r.name) : [...p.slice(-3), r.name],
                    )
                  }
                >
                  <Pin />
                </button>
              </div>
            ))}
            {!rows.length && <p>没有匹配的行业。</p>}
          </div>
          <p>蓝点标记通过筛选的前 {limit} 名。可固定 4 条轨迹。</p>
        </div>
      </section>
      {history && Object.values(history.coverage).flat().length > 0 && (
        <p className="rotNotice">
          {Object.values(history.coverage)
            .flat()
            .filter((_, i) => i < 3)
            .join('　')}
        </p>
      )}
      <Breakdown
        row={current}
        frame={frame}
        limit={limit}
        articles={index === last ? history?.articles || [] : []}
      />
      <details className="panel rotMethod">
        <summary>如何读图？为什么排行比精选多？</summary>
        <p>
          横轴是行业热度除以同一窗口内所有出现过涨停的行业平均分。纵轴是本期和前一期同长度滚动热度之差。两轴压缩极端值，交点代表平均水平和变化为零。借用相对轮动图的四象限形式，衡量涨停热度，不代表价格相对强弱。
        </p>
        <p>
          完整榜包含窗口内有过涨停的行业。精选另要求末日仍有涨停、至少两日活跃且涉及两只以上不同股票。回看仅重算当时的榜单，返回最新可查看今日候选。历史数据来自事后查询，非当时保存的原始版本。
        </p>
      </details>
      {index === last && history && <Former cycle={history.cycles} enter={enter} focus={inspect} />}
    </>
  )
}
