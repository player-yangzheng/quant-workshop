import React, { useEffect } from 'react'
import {
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Layers3,
  Crosshair,
  SlidersHorizontal,
  CircleHelp,
} from 'lucide-react'
import { fmt } from './alignment'
import './workbench.css'

const layerLabels = { volume: '成交量', factor: '因子', macd: 'MACD', compare: '大盘对照', mood: '市场情绪' }
const maColors = ['#bd680b', '#405bf5', '#9247c7', '#62708a']
export const initialLayers = {
  averages: [5, 10, 20, 60],
  marks: true,
  volume: true,
  factor: false,
  compare: false,
  macd: false,
  mood: false,
}

export function StudyView({
  name,
  rows,
  range,
  cursor,
  left,
  right,
  index,
  setIndex,
  indexes,
  benchmark,
  first,
  rule,
  layers,
  setLayers,
  expanded,
  expand,
  selection,
  onSelect,
  events,
  focus,
  records,
  context,
  dirty,
  children,
}) {
  const selected = selection?.event
  const previous = rows[rows.indexOf(cursor) - 1]
  const change = previous ? (cursor.c / previous.c - 1) * 100 : null
  const tone = change === null || change === 0 ? '' : change > 0 ? 'riseInk' : 'fallInk'
  const count = right - left + 1
  useEffect(() => {
    if (!expanded) return
    const exit = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented) expand(false)
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [expanded])
  function toggle(key) {
    setLayers({ ...layers, [key]: !layers[key] })
  }
  const out = selected && (selected.from < left || selected.to > right)
  return (
    <div className={'marketChart priceDesk' + (expanded ? ' enlarged' : '')}>
      <div className="chartTools">
        <h3>
          <CandlestickChart />
          {name}
          <small>日线</small>
        </h3>
        <span className="currentRule">
          {rule.name} {rule.binary ? '' : rule.condition}
        </span>
        {dirty && <span className="pendingBadge">参数待应用</span>}
        <div className="rangeGroup">
          {[30, 60, 120, 250, Infinity].map((n) => (
            <button
              key={n}
              aria-pressed={n === Infinity ? count === rows.length : n === count && count !== rows.length}
              onClick={() => range(n)}
            >
              {n === Infinity ? '全部' : n + ' 根'}
            </button>
          ))}
        </div>
        <label className="benchmarkChoice">
          基准
          <select
            aria-label="大盘对照"
            value={index}
            onChange={(e) => {
              setIndex(e.target.value)
              setLayers({ ...layers, compare: true })
            }}
          >
            {Object.entries(indexes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {!expanded && (
          <button
            className="consoleJump"
            onClick={() => {
              const form = document.getElementById('experimentControls')
              form?.focus({ preventScroll: true })
              form?.scrollIntoView({ block: 'start' })
            }}
          >
            <SlidersHorizontal />
            控制台
          </button>
        )}
        <button
          className="icon"
          aria-label={expanded ? '退出放大' : '放大图表'}
          title={expanded ? '退出放大 · Esc' : '放大图表'}
          onClick={() => expand(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div className="readout" aria-live="polite">
        <b>{cursor.d}</b>
        <div className="ohlc">
          {[
            ['开', cursor.o],
            ['高', cursor.h],
            ['低', cursor.l],
            ['收', cursor.c],
          ].map(([key, v]) => (
            <span key={key}>
              {key} <b>{v.toFixed(2)}</b>
            </span>
          ))}
          {change != null && (
            <strong title="与上一有效交易日收盘价相比" className={tone}>
              {change > 0 ? '+' : ''}
              {change.toFixed(2)}%
            </strong>
          )}
        </div>
        <span>
          成交 <b>{fmt(cursor.v, 0)}</b> 手
        </span>
        <div className="averageKeys">
          {[5, 10, 20, 60].map((n, i) => {
            const on = layers.averages.includes(n)
            return (
              <button
                key={n}
                aria-label={'MA' + n}
                aria-pressed={on}
                title={n + ' 日均线 · 点按切换'}
                style={{ color: on ? maColors[i] : undefined }}
                onClick={() =>
                  setLayers({
                    ...layers,
                    averages: on ? layers.averages.filter((x) => x !== n) : [...layers.averages, n],
                  })
                }
              >
                <i />
                MA{n} {on && fmt(cursor['ma' + n])}
              </button>
            )
          })}
        </div>
      </div>
      {children}
      <div className="layerBar">
        <span>
          <Layers3 />
          副图
        </span>
        {Object.entries(layerLabels).map(([key, label]) => (
          <button key={key} aria-pressed={layers[key]} onClick={() => toggle(key)}>
            {label}
          </button>
        ))}
        <button className="markSwitch" aria-pressed={layers.marks} onClick={() => toggle('marks')}>
          买卖标记
        </button>
        <small className="visibleRange">
          {rows[left].d} 至 {rows[right].d} · {count} 根
        </small>
        <details className="deskHelp">
          <summary aria-label="读图说明" title="读图说明">
            <CircleHelp />
          </summary>
          <div>
            红涨绿跌，价格单位为元。虚线价签是可见区间末日收盘价。点 MA
            切换均线。双指横滑或鼠标拖动平移，捏合或 Ctrl + 滚轮缩放，方向键逐日看。
            <br />
            蓝点为收盘观察，打开因子副图时蓝点移到因子线上。红色上三角标记模拟买入，绿色下三角标记模拟卖出，浅蓝底是这笔模拟的持有期。
            <br />
            行情截至 {rows.at(-1).d}。
            {!context
              ? '正在载入指数。'
              : !first
                ? '基准指数暂不可用。'
                : benchmark +
                  '与个股从 ' +
                  first.d +
                  ' 的收盘值算起。缺失日断线。' +
                  (context.stale ? '使用指数缓存。' : '指数来自' + context.source + '。')}
          </div>
        </details>
      </div>
      {layers.factor && (
        <div className="extraReadings">
          <b>{rule.name}</b>
          <span>
            {cursor.d}　{cursor.score == null ? '缺少因子值' : fmt(cursor.score, 6) + rule.unit}
          </span>
          <span>观察条件 {rule.condition}</span>
          <span>蓝点只标出完整事件的观察日</span>
        </div>
      )}
      {layers.compare && (
        <div className="extraReadings">
          <b>同日起点</b>
          <span>个股 {cursor.stock == null ? '—' : fmt(cursor.stock) + '%'}</span>
          <span>
            {benchmark} {cursor.market == null ? '—' : fmt(cursor.market) + '%'}
          </span>
          {!first ? (
            <span>指数暂无同日数据</span>
          ) : first.d !== rows[0].d ? (
            <span>指数从 {first.d} 开始，起点不同，隐藏模拟收益线。</span>
          ) : (
            cursor.total != null && <span>模拟净收益率 {fmt(cursor.total)}%</span>
          )}
        </div>
      )}
      {layers.mood && (
        <div className="extraReadings">
          <b>情绪存档</b>
          {records.slice(-8).map((i) => (
            <button key={i} onClick={() => focus(i)}>
              {rows[i].d.slice(5)} · {rows[i].archive.mood ?? '—'} 分
            </button>
          ))}
          <span>
            {cursor.archive
              ? '最高 ' + cursor.archive.high + ' 板　龙头榜 ' + cursor.archive.leaders.join('、')
              : records.some((i) => i >= left && i <= right)
                ? '当前日期没有复盘存档'
                : '可见区间内没有复盘存档'}
          </span>
        </div>
      )}
      {selected && (
        <div className="signalTicker">
          <button
            className="icon"
            disabled={!selected.id}
            aria-label="图上上一笔"
            onClick={() => onSelect(selected.id - 1)}
          >
            <ChevronLeft />
          </button>
          <b>
            第 {selected.id + 1} / {events.length} 笔
          </b>
          <button
            className="icon"
            disabled={selected.id === events.length - 1}
            aria-label="图上下一笔"
            onClick={() => onSelect(selected.id + 1)}
          >
            <ChevronRight />
          </button>
          <span className="watchInk">
            ● {selected.signal} 观察　
            {rule.binary ? rule.name : fmt(selected.score, 4) + rule.unit + ' ' + rule.condition}
          </span>
          <span className="riseInk">
            ▲ {selected.start.slice(5)} 开盘买 {selected.buy.toFixed(2)}
          </span>
          <span className="fallInk">
            ▼ {selected.end.slice(5)} 收盘卖 {selected.sell.toFixed(2)}
          </span>
          <span>
            本笔净收益率{' '}
            <strong className={selected.change >= 0 ? 'riseInk' : 'fallInk'}>
              {selected.change.toFixed(2)}%
            </strong>
          </span>
          <button className="plain" onClick={() => onSelect(selected.id)}>
            <Crosshair />
            {out ? '回到本笔' : '定位'}
          </button>
        </div>
      )}
    </div>
  )
}
