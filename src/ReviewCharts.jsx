import React, { useEffect, useState } from 'react'
import { MarketChart, useContextData, indexes } from './WorkspaceChart'
import { api } from './core'
import { fmt } from './alignment'
import { IndexPanel, IndexTileChart } from './IndexCandles'

export function ReviewCharts({ doc, selected, onSelect, today, current, benchmark }) {
  const actual = doc.stats.date
  const [period, change] = useState('day'),
    [latest, more] = useState(current),
    [data, set] = useState(null)
  const [message, fail] = useState('')
  const until = latest ? today : actual
  const ctx = useContextData(until, true, benchmark)
  const entries = Object.entries(ctx.context?.archive || {})
    .filter(([d]) => d <= actual)
    .slice(-7)
  const last = ctx.context?.candles?.day.at(-1)
  const lastEntry = entries.at(-1)?.[1]
  const previous = entries.at(-2)
  const code = selected?.code
  useEffect(() => {
    if (!code) return
    let alive = true
    set(null)
    fail('')
    api('bars?code=' + code + '&until=' + until + '&period=' + period + '&latest=' + (latest ? '1' : '0'))
      .then((d) => {
        if (alive) set(d)
      })
      .catch((e) => {
        if (alive) fail(e.message)
      })
    return () => {
      alive = false
    }
  }, [code, until, period, latest])
  const parts = selected?.score?.parts || []
  return (
    <>
      <div className="overviewGrid">
        <IndexPanel ctx={ctx} indexes={indexes} latest={latest} more={more} />
        <section className="panel block">
          <h3>
            情绪变化 <small>{actual}</small>
          </h3>
          {previous && (
            <div className="ixSnapshot">
              <small>较 {previous[0].slice(5)} 存档</small>
              <div className="row wrapLine">
                <Change name="情绪" current={lastEntry.mood} previous={previous[1].mood} unit=" 分" />
                <Change name="最高板" current={lastEntry.high} previous={previous[1].high} unit=" 板" />
              </div>
            </div>
          )}
          <div className="ixColumns">
            <span>日期</span>
            <span>情绪分 / 100</span>
            <span>最高板</span>
          </div>
          {entries.map(([day, x]) => (
            <div className="historyBar" key={day}>
              <span>{day.slice(5)}</span>
              <i>
                <b style={{ width: (x.mood || 0) + '%' }} />
              </i>
              <b>{x.mood ?? '—'}</b>
              <small>{x.high} 板</small>
            </div>
          ))}
          {!entries.length && <p>暂无更早的情绪记录。</p>}
        </section>
        <section className="panel block">
          <h3>
            涨停与跌停 <small>{actual}</small>
          </h3>
          {previous && (
            <div className="ixSnapshot">
              <small>较 {previous[0].slice(5)} 存档</small>
              <div className="row wrapLine">
                <Change name="涨停" current={lastEntry.up} previous={previous[1].up} unit=" 家" />
                <Change name="跌停" current={lastEntry.down} previous={previous[1].down} unit=" 家" />
              </div>
            </div>
          )}
          <div className="ixColumns">
            <span>日期</span>
            <span className="up">涨停家数</span>
            <span className="down">跌停家数</span>
          </div>
          {entries.map(([day, x]) => (
            <div className="balance" key={day}>
              <span>{day.slice(5)}</span>
              <b className="up">{x.up}</b>
              <i>
                <b style={{ width: (100 * x.up) / (x.up + x.down || 1) + '%' }} />
              </i>
              <b className="down">{x.down}</b>
            </div>
          ))}
          {!entries.length && (
            <p>
              涨停 {doc.stats.upCount} 家 · 跌停 {doc.stats.downCount} 家
            </p>
          )}
        </section>
      </div>
      <IndexComparison key={until} until={until} ctx={ctx} />
      <section id="stock-kline" className="panel block">
        <div className="row spread wrapLine">
          <h2>
            个股 K 线 <small>点击下方榜单名称也能换股</small>
          </h2>
          <div className="row chips">
            <button className={!latest ? 'active' : ''} onClick={() => more(false)}>
              截至复盘日
            </button>
            <button className={latest ? 'active' : ''} onClick={() => more(true)}>
              最新日线
            </button>
          </div>
        </div>
        <div className="row chips leaders">
          <small>当日龙头榜</small>
          {doc.leaders.slice(0, 6).map((x) => (
            <button className={code === x.code ? 'active' : ''} key={x.code} onClick={() => onSelect(x)}>
              {x.name} <b>{x.score?.total}</b>
            </button>
          ))}
        </div>
        {latest && (
          <div className="notice">
            个股行情截至 {data?.bars.at(-1)?.d || (data ? '暂无数据' : '读取中')}，指数截至 {last?.[0] || '—'}
            。榜单、题材和情绪来自 {actual} 的存档。
          </div>
        )}
        <div className="stockLayout">
          <div>
            <div className="row chips period">
              {[
                ['day', '日线'],
                ['week', '周线'],
                ['month', '月线'],
              ].map(([v, s]) => (
                <button className={period === v ? 'active' : ''} key={v} onClick={() => change(v)}>
                  {s}
                </button>
              ))}
              <small>{data?.source}</small>
            </div>
            {!code ? (
              <p>请选择一只股票。</p>
            ) : message ? (
              <p>{message}</p>
            ) : !data ? (
              <p>正在读取 {selected.name} 的行情…</p>
            ) : (
              <MarketChart
                key={code + period + until}
                {...ctx}
                bars={data.bars}
                period={{ day: '日', week: '周', month: '月' }[period]}
                name={selected.name + ' ' + code}
              />
            )}
          </div>
          {selected && (
            <aside className="stockSide">
              <small>{actual} · 存档详情</small>
              <h2>{selected.name}</h2>
              <p>
                {selected.code}　{selected.daysText || selected.board || ''}
              </p>
              <p>{selected.reason || selected.title || selected.sector || '没有题材记录'}</p>
              {!!parts.length ? (
                <>
                  <h3>龙头分　{selected.score.total}</h3>
                  {parts.map((x) => (
                    <div key={x.k} className="historyBar">
                      <span>{x.k}</span>
                      <i>
                        <b style={{ width: Math.min(100, (100 * x.v) / x.max) + '%' }} />
                      </i>
                      <small>
                        {x.v}/{x.max}
                      </small>
                    </div>
                  ))}
                  <p className="sub">各项按当天榜单规则打分。条形长度表示这项得分占其满分的比例。</p>
                </>
              ) : (
                <p className="sub">此存档没有该股的龙头评分分项。</p>
              )}
            </aside>
          )}
        </div>
      </section>
    </>
  )
}

function IndexComparison({ until, ctx }) {
  const [open, expand] = useState(false)
  const [selected, pick] = useState(['000001', '399001', '399006'])
  const list = [...new Set([ctx.index, ...selected])]
  return (
    <details className="panel block" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary style={{ cursor: 'pointer' }}>
        多指数对比 · {indexes[ctx.index]} 等 {list.length} 项
      </summary>
      {open && (
        <>
          <div className="row chips wrapLine" style={{ margin: '16px 0' }}>
            {Object.entries(indexes).map(([code, label]) => (
              <button
                key={code}
                disabled={ctx.index === code}
                aria-pressed={list.includes(code)}
                className={list.includes(code) ? 'active' : ''}
                onClick={() =>
                  pick(selected.includes(code) ? selected.filter((x) => x !== code) : [...selected, code])
                }
              >
                {label}
              </button>
            ))}
          </div>
          <div
            style={{
              display: 'grid',
              gap: 12,
              gridTemplateColumns: 'repeat(auto-fit,minmax(min(310px,100%),1fr))',
            }}
          >
            {list.map((code) => (
              <IndexTile key={code} code={code} until={until} ctx={ctx} />
            ))}
          </div>
          <p>
            点卡片切换主指数。各图显示最近 30 个交易日的日
            K，横轴为日期，纵轴为点位并独立缩放，涨跌幅相对上个收盘日。
          </p>
        </>
      )}
    </details>
  )
}

function IndexTile({ code, until, ctx }) {
  const [data, set] = useState()
  const main = ctx.index === code
  useEffect(() => {
    if (main) return
    let alive = true
    api('context?index=' + code + '&until=' + until + '&candles=tile')
      .then((r) => {
        if (alive) set(r)
      })
      .catch(() => {
        if (alive) set({})
      })
    return () => {
      alive = false
    }
  }, [code, until, main])
  const feed = main ? ctx.context : data
  const rows = feed?.candles?.day || []
  const last = rows.at(-1),
    prev = rows.at(-2)
  const delta = prev ? 100 * (last[2] / prev[2] - 1) : null
  return (
    <button
      className="ixTile"
      aria-label={'主图切换为' + indexes[code]}
      aria-pressed={main}
      style={{
        display: 'block',
        height: 'auto',
        textAlign: 'left',
        padding: 14,
        background: main ? '#edf3ff' : 'white',
      }}
      onClick={() => ctx.setIndex(code)}
    >
      <div className="row spread">
        <b>{indexes[code]}</b>
        <small>
          {last?.[0]}
          {feed?.stale ? ' 缓存' : ''}
        </small>
      </div>
      {last ? (
        <>
          <div className="row spread" style={{ marginTop: 8 }}>
            <strong>{fmt(last[2])}</strong>
            {delta != null && (
              <span className={delta >= 0 ? 'up' : 'down'}>
                {delta > 0 ? '+' : ''}
                {fmt(delta)}%
              </span>
            )}
          </div>
          <IndexTileChart rows={rows} title={indexes[code]} />
        </>
      ) : (
        <p>{feed ? '暂无行情' : '读取中…'}</p>
      )}
    </button>
  )
}

function Change({ name, current, previous, unit }) {
  if (current == null || previous == null) return null
  const delta = +(current - previous).toFixed(1)
  return (
    <span>
      {name} <b>{delta === 0 ? '持平' : (delta > 0 ? '+' : '') + delta + unit}</b>
    </span>
  )
}
