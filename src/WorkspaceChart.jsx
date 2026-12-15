import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as ec from 'echarts/core'
import { LineChart, BarChart, CandlestickChart, ScatterChart } from 'echarts/charts'
import {
  GridComponent,
  DataZoomComponent,
  TooltipComponent,
  AxisPointerComponent,
  GraphicComponent,
  MarkAreaComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { align, fmt } from './alignment'
import { api } from './core'
import { bounds, studyRange, gestureController } from './replay'
import './market.css'
import { StudyView } from './StudyView'
ec.use([
  LineChart,
  BarChart,
  CandlestickChart,
  ScatterChart,
  GridComponent,
  DataZoomComponent,
  TooltipComponent,
  AxisPointerComponent,
  CanvasRenderer,
  GraphicComponent,
  MarkAreaComponent,
])
const red = '#dc475d',
  green = '#07957e',
  blue = '#405bf5',
  violet = '#9652d7',
  orange = '#db842c'
export const indexes = {
  '000001': '上证指数',
  399001: '深证成指',
  399006: '创业板指',
  '000300': '沪深 300',
  '000905': '中证 500',
  '000852': '中证 1000',
  '000985': '中证全指',
}
function annotations(r, events, rule) {
  if (!rule) return []
  const exit = events[r.marks.end]
  return [
    r.marks.end != null && '第 ' + (r.marks.end + 1) + ' 笔 · 收盘卖出 ' + fmt(r.c) + ' 元',
    exit &&
      (exit.delayed ? '到期遇一字行情，顺延 ' + exit.delayed + ' 日' : '持有期满') +
        ' · 本笔净收益率 ' +
        fmt(exit.change) +
        '%',
    r.event && '第 ' + (r.marks.signal + 1) + ' 笔 · 收盘观察',
    r.event &&
      (rule.binary ? rule.name + ' 条件成立' : rule.name + ' ' + r.score + rule.unit + ' ' + rule.condition),
    r.marks.start != null && '第 ' + (r.marks.start + 1) + ' 笔 · 开盘买入 ' + fmt(r.o) + ' 元',
    r.marks.start != null && events[r.marks.start].signal + ' 收盘满足条件',
  ].filter(Boolean)
}
function chartOptions(rows, name, factor, period, range, small, selected, rule, events, layers, priceHeight) {
  const grid = [],
    xAxis = [],
    yAxis = [],
    series = [],
    graphic = []
  let top = 0,
    group = 0
  const pane = (label, height, extra = {}) => {
    group = grid.length
    const compact = factor && group === 0
    const pad = compact ? 10 : 27
    if (!compact)
      graphic.push({
        type: 'text',
        left: 2,
        top: top + 3,
        style: { text: label, fill: '#41536e', font: 'bold 12px Microsoft YaHei' },
      })
    grid.push({ left: small ? 44 : 63, right: factor ? (small ? 44 : 62) : 26, top: top + pad, height })
    xAxis.push({
      gridIndex: group,
      type: 'category',
      data: rows.map((x) => x.d),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { show: false },
      splitLine: { show: !!factor, lineStyle: { color: '#eff3fa' }, interval: 'auto' },
    })
    yAxis.push({
      gridIndex: group,
      type: 'value',
      scale: true,
      splitNumber: height > 150 ? 4 : 2,
      axisLabel: {
        fontSize: 10,
        color: '#64748b',
        formatter: (v) => (Math.abs(v) >= 1e4 ? fmt(v / 1e4, 1) + '万' : fmt(v, 3)),
      },
      splitLine: { lineStyle: { color: '#e8edf7', type: 'dashed' } },
      ...extra,
    })
    top += height + pad + 12
  }
  const add = (type, label, data, color, extra = {}) =>
    series.push({
      type,
      name: label,
      data,
      xAxisIndex: group,
      yAxisIndex: group,
      showSymbol: false,
      lineStyle: { width: 1.6, color },
      itemStyle: { color },
      emphasis: { disabled: true },
      ...extra,
    })
  const line = (key, label, color) =>
    add(
      'line',
      label,
      rows.map((r) => r[key]),
      color,
    )
  const bar = (key, label) =>
    add(
      'bar',
      label,
      rows.map((r) => ({
        value: r[key],
        itemStyle: { color: (key === 'v' ? r.c >= r.o : r[key] >= 0) ? red : green },
      })),
      blue,
      { barMaxWidth: 15 },
    )
  function shadeHolding() {
    if (!selected || !layers?.marks) return
    series.at(-1).markArea = {
      silent: true,
      itemStyle: { color: 'rgba(64,91,245,0.09)' },
      data: [[{ xAxis: selected.start }, { xAxis: selected.end }]],
    }
  }
  const guide = (target, color, label) =>
    add(
      'line',
      label,
      rows.map(() => target),
      color,
      {
        silent: true,
        lineStyle: { width: 1.3, color, type: 'dashed' },
        z: 1,
      },
    )
  function marker(key, label, field, color, symbol, position) {
    const data = rows.map((r) => {
      const id = r.marks[key]
      if (id == null) return null
      const current = id === selected?.id
      return {
        value: r[field],
        id,
        symbolSize: current ? 13 : 8,
        symbolOffset: key === 'signal' && field === 'c' && r.marks.end != null ? [0, 12] : [0, 0],
        label: {
          show: current,
          formatter: label,
          position:
            key === 'signal' &&
            ((field === 'c' && r.marks.end != null) ||
              (field === 'score' && (rule.binary || (rule.rsi && r.score > 70))))
              ? 'bottom'
              : position,
          distance: 4,
          fontWeight: 'bold',
          color: '#fff',
          backgroundColor: color,
          padding: [4, 5],
          borderRadius: 4,
        },
      }
    })
    add('scatter', label, data, color, {
      symbol,
      symbolRotate: key === 'end' ? 180 : 0,
      clip: false,
      z: 8,
      itemStyle: { color, opacity: 1, borderColor: '#fff', borderWidth: 1 },
    })
  }
  pane(
    'K 线 · 元     红涨绿跌     5 / 10 / 20 / 60 ' + period + '均线',
    factor ? priceHeight : small ? 180 : 230,
    factor
      ? {
          splitNumber: 6,
          min: ({ min, max }) => min - Math.max(0.02, (max - min) * 0.16),
          max: ({ min, max }) => max + Math.max(0.02, (max - min) * 0.16),
          axisLabel: {
            formatter: (value) => value.toFixed(2),
            fontSize: 11,
            color: '#5d718c',
            hideOverlap: true,
          },
          splitLine: { lineStyle: { color: '#e7edf6' } },
        }
      : {},
  )
  add(
    'candlestick',
    'K 线',
    rows.map((r) => [r.o, r.c, r.l, r.h]),
    red,
    {
      itemStyle: { color: factor ? red : '#fff', color0: green, borderColor: red, borderColor0: green },
      barMaxWidth: 16,
    },
  )
  shadeHolding()
  ;[5, 10, 20, 60].forEach((n, i) => {
    if (!factor || layers.averages.includes(n)) line('ma' + n, 'MA' + n, [orange, blue, violet, '#71839a'][i])
  })
  if (factor && layers.marks) {
    if (!layers.factor) marker('signal', '观察', 'c', blue, 'circle', 'top')
    marker('start', '买', 'o', '#c32d47', 'triangle', 'bottom')
    marker('end', '卖', 'c', '#007965', 'triangle', 'top')
  }
  if (!factor || layers.volume) {
    pane('成交量 · 手', factor ? 72 : 63, { min: 0 })
    bar('v', '成交量')
  }
  if (factor && layers.factor) {
    const scale = rule.binary
      ? { min: 0, max: 1, interval: 1 }
      : rule.rsi && rule.target >= 0 && rule.target <= 100
        ? { min: 0, max: 100, interval: 25 }
        : { boundaryGap: ['12%', '36%'], splitNumber: 3 }
    pane(
      '因子 · ' + rule.name + (rule.binary ? '    1 为发生，0 为未发生' : '    虚线为条件 ' + rule.condition),
      110,
      scale,
    )
    if (rows.some((r) => r.score != null)) guide(rule.target, '#62728b', '条件线')
    line('score', '因子值', violet)
    shadeHolding()
    if (layers.marks) marker('signal', '观察', 'score', blue, 'circle', 'top')
  }
  if (!factor || layers.macd) {
    pane('MACD · 快慢均线的差距', 75)
    bar('macd', 'MACD')
    line('dif', 'DIF', orange)
    line('dea', 'DEA', blue)
  }
  if (!factor || layers.compare) {
    const plotNet =
      factor &&
      rows.some((r) => r.score != null) &&
      (!rows.some((r) => r.market != null) || rows[0].market != null)
    pane(
      '涨跌幅 %   ' +
        (plotNet ? '蓝 · 净收益率   ' : '') +
        '绿 · 个股' +
        (rows.some((r) => r.market != null) ? '   橙 · 指数' : ''),
      120,
      {
        scale: false,
        splitNumber: 3,
        axisLabel: { fontSize: 10, color: '#53647e', formatter: (v) => fmt(v, 3) + '%' },
      },
    )
    guide(0, '#65728b', '零线')
    line('market', name, orange)
    line('stock', '个股', green)
    if (plotNet) line('total', '模拟净收益率', blue)
  }
  if (period === '日' && (!factor || layers.mood)) {
    const history = rows.some((r) => r.archive)
    if (history) {
      pane('市场情绪 · 只标有复盘记录的日期', 55, { min: 0, max: 100, interval: 50 })
      add(
        'scatter',
        '情绪分',
        rows.map((r) => r.archive?.mood ?? null),
        violet,
        { symbolSize: 9 },
      )
    }
  }
  xAxis.at(-1).axisLabel = {
    show: true,
    fontSize: factor ? 11 : 10,
    hideOverlap: true,
    color: '#65728b',
    formatter: (s) => s.slice(2),
  }
  const linked = xAxis.map((x, i) => i)
  const zoom = {
    xAxisIndex: linked,
    startValue: range[0],
    endValue: range[1],
    minValueSpan: Math.min(10, rows.length - 1),
    filterMode: 'filter',
  }
  return {
    height: top + 55,
    option: {
      animation: false,
      grid,
      xAxis,
      yAxis,
      series,
      graphic,
      axisPointer: { link: [{ xAxisIndex: 'all' }], label: { show: false } },
      tooltip: {
        trigger: 'axis',
        renderMode: 'richText',
        confine: true,
        transitionDuration: 0,
        textStyle: { fontSize: 12, lineHeight: 19 },
        formatter: (params) => {
          const r = rows[params[0]?.dataIndex]
          if (!r) return ''
          return [
            r.d,
            ...annotations(r, events, rule),
            '开 ' + fmt(r.o) + '　收 ' + fmt(r.c),
            '高 ' + fmt(r.h) + '　低 ' + fmt(r.l),
            '成交量 ' + fmt(r.v, 0) + ' 手',
            factor
              ? rule.name + ' ' + fmt(r.score, 6) + (r.score == null ? '' : rule.unit)
              : 'MACD ' + fmt(r.macd, 4),
            '个股 ' + fmt(r.stock) + '%　' + name + ' ' + (r.market == null ? '—' : fmt(r.market) + '%'),
            factor && r.total != null ? '模拟净收益率 ' + fmt(r.total) + '%' : '',
            factor && layers.macd
              ? 'MACD ' + fmt(r.macd, 4) + '　DIF ' + fmt(r.dif, 4) + '　DEA ' + fmt(r.dea, 4)
              : '',
            r.archive ? '情绪 ' + r.archive.mood + ' 分 · ' + r.archive.high + ' 板' : '',
            r.archive ? '龙头榜 ' + r.archive.leaders.join('、') : '',
          ]
            .filter(Boolean)
            .join('\n')
        },
        axisPointer: { type: 'line', snap: true, lineStyle: { color: '#586580', type: 'dashed' } },
      },
      dataZoom: [
        {
          ...zoom,
          type: 'inside',
          zoomOnMouseWheel: false,
          moveOnMouseWheel: false,
          moveOnMouseMove: true,
          preventDefaultMouseMove: false,
        },
        {
          ...zoom,
          type: 'slider',
          height: factor ? 19 : 22,
          left: grid[0].left,
          right: grid[0].right,
          showDataShadow: factor ? true : 'auto',
          dataBackground: { lineStyle: { color: '#92a3c3' }, areaStyle: { color: '#d0dafa' } },
          selectedDataBackground: { lineStyle: { color: blue }, areaStyle: { color: '#a4b5fc' } },
          handleStyle: { color: '#fff', borderColor: '#8196d5' },
          bottom: 5,
          showDetail: false,
          borderColor: '#e1e7f4',
          fillerColor: '#405bf51a',
          brushSelect: false,
        },
      ],
    },
  }
}

export function MarketChart({
  bars,
  until,
  curve,
  events,
  factor,
  name,
  period = '日',
  active = true,
  context,
  index,
  setIndex,
  rule,
  selection,
  onSelect,
  layers,
  setLayers,
  dirty,
}) {
  const [expanded, expand] = useState(false)
  const [size, resize] = useState({ height: window.innerHeight, small: false })
  const priceLine = useRef(null)
  useEffect(() => {
    if (!factor || !active) {
      expand(false)
      return
    }
    const update = () => resize({ height: window.innerHeight, small: canvas.current?.clientWidth < 540 })
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [factor, active])
  const priceHeight = size.small
    ? expanded
      ? 420
      : 250
    : expanded
      ? Math.max(420, size.height - 365)
      : Math.min(490, Math.max(285, Math.round(size.height * 0.368)))
  const [visible, setVisible] = useState(null),
    [point, inspect] = useState(null)
  const canvas = useRef(null),
    instance = useRef(null),
    saved = useRef(null)
  const rows = useMemo(() => align(bars, context, curve, events), [bars, context, curve, events])
  const initial = bounds(rows.length - 120, 120, rows.length)
  const [left, right] = visible && visible[1] < rows.length ? visible : initial
  const cursor = rows[point] || rows[right]
  const benchmark = indexes[index]
  useEffect(() => {
    if (!canvas.current || !active || rows.length < 2) return
    const el = canvas.current
    const previous = saved.current
    let range =
      previous?.bars === bars && previous.selection === selection
        ? previous.range
        : factor
          ? studyRange(rows.length, selection, el.clientWidth < 540)
          : initial
    const { height, option } = chartOptions(
      rows,
      benchmark,
      factor,
      period,
      range,
      el.clientWidth < (factor ? 540 : 500),
      selection?.event,
      rule,
      events,
      layers,
      priceHeight,
    )
    el.style.height = height + 'px'
    const chart = ec.init(el)
    instance.current = chart
    chart.setOption(option)
    function updateLine() {
      if (!priceLine.current || !factor) return
      const last = rows[range[1]]
      const y = chart.convertToPixel({ yAxisIndex: 0 }, last.c)
      if (!Number.isFinite(y)) return
      const line = priceLine.current
      line.style.top = y + 'px'
      line.style.left = option.grid[0].left + 'px'
      line.style.right = option.grid[0].right + 'px'
      line.style.color = last.c >= last.o ? red : green
      line.textContent = last.c.toFixed(2)
    }
    function sync() {
      const { startValue, endValue } = chart.getOption().dataZoom[0]
      range = [startValue, endValue]
      saved.current = { range, bars, selection }
      updateLine()
      setVisible(range)
      inspect(null)
    }
    sync()
    chart.on('datazoom', sync)
    chart.on('click', (e) => {
      if (e.data?.id != null) onSelect?.(e.data.id)
    })
    const gesture = gestureController(rows.length)
    let pending = null,
      frame = 0
    const wheel = (e) => {
      const grid = option.grid[0],
        width = el.clientWidth - grid.left - grid.right
      const next = gesture(
        e,
        pending || range,
        width,
        (e.clientX - el.getBoundingClientRect().left - grid.left) / width,
      )
      // Keep the chart library from swallowing vertical page scrolling.
      e.stopPropagation()
      if (!next) return
      e.preventDefault()
      pending = next
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const [startValue, endValue] = pending
        pending = null
        if (startValue === range[0] && endValue === range[1]) return
        chart.dispatchAction({ type: 'hideTip' })
        chart.dispatchAction({ type: 'dataZoom', startValue, endValue })
      })
    }
    el.addEventListener('wheel', wheel, { capture: true, passive: false })
    chart.on('updateAxisPointer', (e) => {
      const a = e.axesInfo?.find((t) => t.axisDim === 'x')
      if (a) inspect(a.value)
    })
    const observer = new ResizeObserver(() => {
      if (el.clientWidth) {
        chart.resize()
        updateLine()
        if (factor && size.small !== el.clientWidth < 540)
          resize({ height: window.innerHeight, small: el.clientWidth < 540 })
      }
    })
    observer.observe(el)
    inspect(null)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', wheel, true)
      observer.disconnect()
      chart.dispose()
      instance.current = null
    }
  }, [
    rows,
    benchmark,
    factor,
    active,
    period,
    selection,
    rule,
    onSelect,
    events,
    layers,
    priceHeight,
    size.small,
  ])
  function focus(i) {
    if (i < 0 || i >= rows.length) return
    const chart = instance.current
    if (!chart) return
    const bounds = chart.getOption().dataZoom[0],
      a = bounds.startValue,
      b = bounds.endValue
    if (i < a || i > b) {
      const start = Math.max(0, Math.min(rows.length - (b - a) - 1, i - Math.floor((b - a) / 2)))
      chart.dispatchAction({ type: 'dataZoom', startValue: start, endValue: start + b - a })
    }
    chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: i })
    inspect(i)
  }
  function range(n) {
    instance.current?.dispatchAction({
      type: 'dataZoom',
      startValue: Math.max(0, rows.length - n),
      endValue: rows.length - 1,
    })
    inspect(null)
  }
  if (!cursor || rows.length < 2) return <p>这个周期的行情不足两根 K 线，请换一个周期。</p>
  const first = rows.find((r) => r.market != null)
  const records = period === '日' ? rows.map((r, i) => (r.archive ? i : null)).filter((i) => i != null) : []
  const drawing = (
    <div
      className="chartCanvas"
      ref={canvas}
      tabIndex={0}
      role="img"
      aria-label={name + ' K线、成交量与市场联动图'}
      onKeyDown={(e) => {
        if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault()
          focus((point ?? right) + (e.key === 'ArrowLeft' ? -1 : 1))
        }
      }}
    />
  )
  if (factor)
    return (
      <StudyView
        {...{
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
        }}
      >
        <div className="priceSurface">
          {drawing}
          <div ref={priceLine} className="priceLine" aria-hidden="true" />
        </div>
      </StudyView>
    )
  return (
    <div className="marketChart">
      <div className="row spread wrapLine">
        <h3>
          {name} · {period}线
        </h3>
        <label className="row">
          大盘对照
          <select aria-label="大盘对照" value={index} onChange={(e) => setIndex(e.target.value)}>
            {Object.entries(indexes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="row spread wrapLine">
        <div className="row chips">
          {[30, 60, 120, 250, Infinity].map((n) => (
            <button
              key={n}
              className={
                right - left + 1 === n || (n === Infinity && right - left + 1 === rows.length) ? 'active' : ''
              }
              onClick={() => range(n)}
            >
              {n === Infinity ? '全部' : n + ' 根'}
            </button>
          ))}
        </div>
        <small className="visibleRange">
          {rows[left].d} 至 {rows[right].d} · {right - left + 1} 根
        </small>
        <small>双指左右滑或拖动平移 · 双指捏合或 Ctrl + 滚轮缩放 · 方向键逐根看</small>
      </div>
      <div className="readout" aria-live="polite">
        <b>{cursor.d}</b>
        {[
          ['开', cursor.o],
          ['高', cursor.h],
          ['低', cursor.l],
          ['收', cursor.c],
        ].map(([k, v]) => (
          <span key={k}>
            {k} {fmt(v)}
          </span>
        ))}
        <span>成交 {fmt(cursor.v, 0)} 手</span>
        <span style={{ color: green }}>个股 {fmt(cursor.stock)}%</span>
        <span style={{ color: orange }}>
          {benchmark} {cursor.market == null ? '—' : fmt(cursor.market) + '%'}
        </span>
        <div className="maLine">
          {[5, 10, 20, 60].map((n, i) => (
            <span key={n} style={{ color: [orange, blue, violet, '#71839a'][i] }}>
              MA{n} {fmt(cursor['ma' + n])}
            </span>
          ))}
        </div>
        {period === '日' && (
          <div className="maLine">
            {cursor.archive
              ? '情绪 ' +
                (cursor.archive.mood ?? '—') +
                ' 分　最高 ' +
                cursor.archive.high +
                ' 板　龙头榜前三 ' +
                cursor.archive.leaders.join('、')
              : '当日没有复盘存档，情绪和榜单留空。'}
          </div>
        )}
      </div>
      {drawing}
      {!!records.length && (
        <div className="row chips">
          <small>定位复盘日</small>
          {records.slice(-8).map((i) => (
            <button key={i} onClick={() => focus(i)}>
              {rows[i].d.slice(5)} · {rows[i].archive.mood} 分
            </button>
          ))}
        </div>
      )}
      <p className="sub">
        {!context
          ? '正在加载指数…'
          : !first
            ? '指数行情暂不可用，保留个股数据。'
            : '大盘用' +
              benchmark +
              '近似表示。个股与指数从 ' +
              first.d +
              ' 的收盘值算起，缺少同日数据就断线。' +
              (context.stale ? '指数来自上次缓存。' : '指数来自' + context.source + '。')}
        行情截至 {rows.at(-1).d}。
      </p>
      <details>
        <summary>怎么读这几张图？</summary>
        <p>
          每根 K 线表示一个{period === '日' ? '交易日' : period === '周' ? '星期' : '自然月'}
          。方框两端是开盘和收盘，上下细线是最高和最低。红色表示收盘不低于开盘，绿色表示收盘低于开盘。MA5
          是最近五根 K 线收盘价的平均值。下面的柱子越高，成交量越大。
        </p>
        <p>
          MACD 用两条速度不同的平均线观察价格变化，柱子表示差距相对近期平均水平的变化。
          绿线和橙线放在同一起点，能看出个股与整个市场是否同涨同跌。情绪分只在有存档的交易日出现。
        </p>
      </details>
    </div>
  )
}
export function useContextData(until, active = true, choice) {
  const fallback = useState('000985')
  const [index, setIndex] = choice || fallback,
    [snapshot, set] = useState()
  const query = 'context?index=' + index + '&until=' + until + (choice ? '&candles=main' : '')
  const context = snapshot?.query === query ? snapshot.data : undefined
  useEffect(() => {
    if (!active || !until) return
    let alive = true
    set(undefined)
    api(query)
      .then((v) => {
        if (alive) set({ query, data: v })
      })
      .catch(() => {
        if (alive) set({ query, data: { prices: {}, archive: {}, stale: true } })
      })
    return () => {
      alive = false
    }
  }, [query, active])
  return { index, setIndex, context }
}
export function StudyChart({ result, name, active, ctx, ...replay }) {
  return (
    <section className="panel studyHero">
      <MarketChart {...ctx} {...result} {...replay} name={name} active={active} />
    </section>
  )
}
