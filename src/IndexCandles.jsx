import React, { useEffect, useRef, useState, useMemo } from 'react'
import * as ec from 'echarts/core'
import { CandlestickChart, LineChart, BarChart } from 'echarts/charts'
import { GridComponent, AxisPointerComponent, TooltipComponent, DataZoomComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { fmt } from './alignment'
import { gestureController, bounds } from './replay'
import { averages, readCandles, stamp } from './indexSeries'
import './indexCandles.css'

ec.use([
  CandlestickChart,
  LineChart,
  BarChart,
  GridComponent,
  AxisPointerComponent,
  TooltipComponent,
  DataZoomComponent,
  CanvasRenderer,
])
const red = '#d9455b',
  green = '#078770'
const palette = ['#bd640e', '#3858d4', '#9644b4']
const periods = { day: '日', week: '周', month: '月' }
const print = (v) =>
  v == null ? '—' : v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + print(v) + '%')
const ink = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '')

function options(data, period, size, mini) {
  const left = mini ? 47 : 59,
    right = period === 'day' ? 18 : 30
  const days = data.map((r) => r.day)
  const grid = mini
    ? [{ top: 12, left, right, bottom: 26 }]
    : [
        { top: 15, left, right, bottom: 183 },
        { height: 66, left, right, bottom: 74 },
      ]
  const xAxis = grid.map((_, i) => ({
    gridIndex: i,
    type: 'category',
    data: days,
    boundaryGap: true,
    axisTick: { show: !!i || mini, alignWithLabel: true, lineStyle: { color: '#b2bfd5' } },
    axisLine: { lineStyle: { color: '#c9d4e7' } },
    axisLabel: {
      show: !!i || mini,
      showMaxLabel: true,
      color: '#5c6c88',
      fontSize: mini ? 10 : 11,
      hideOverlap: true,
      formatter: (d) => stamp(d, period),
    },
    axisPointer: {
      show: true,
      label: { show: !mini && !!i, formatter: (p) => p.value, backgroundColor: '#35466a' },
    },
  }))
  const yAxis = grid.map((_, i) => ({
    gridIndex: i,
    type: 'value',
    scale: !i,
    min: i ? 0 : undefined,
    splitNumber: i ? 2 : mini ? 3 : 5,
    splitLine: { lineStyle: { color: '#e5ebf5', type: i ? 'dashed' : 'solid' } },
    axisLabel: {
      fontSize: mini ? 10 : 11,
      hideOverlap: true,
      color: '#536582',
      margin: 7,
      formatter: (v) => (i ? fmt(v) + '×' : fmt(v)),
    },
    axisPointer: {
      show: !mini,
      label: { backgroundColor: '#35466a', formatter: (p) => (i ? print(p.value) + '×' : print(p.value)) },
    },
  }))
  const price = {
    name: '指数 K 线',
    type: 'candlestick',
    barMaxWidth: 18,
    data: data.map((r) => [r.open, r.close, r.low, r.high]),
    itemStyle: { color: red, borderColor: red, color0: green, borderColor0: green },
    z: 3,
  }
  const series = [price]
  if (!mini) {
    for (const [i, n] of averages.entries())
      series.push({
        name: 'MA' + n,
        type: 'line',
        data: data.map((r) => r.ma[i]),
        showSymbol: false,
        silent: true,
        lineStyle: { color: palette[i], width: 1.5 },
        z: 4,
      })
    series.push({
      type: 'bar',
      name: '相对成交量',
      xAxisIndex: 1,
      yAxisIndex: 1,
      barMaxWidth: 18,
      data: data.map((r) => ({
        value: r.ratio,
        itemStyle: { color: r.close >= r.open ? red : green, opacity: 0.75 },
      })),
    })
  }
  const zoom = {
    xAxisIndex: [0, 1],
    minValueSpan: Math.min(10, data.length - 1),
    startValue: Math.max(0, data.length - size),
    endValue: data.length - 1,
  }
  return {
    grid,
    xAxis,
    yAxis,
    series,
    animation: false,
    axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { type: 'dashed', color: '#7285a6' } },
    tooltip: {
      trigger: 'axis',
      confine: true,
      renderMode: 'richText',
      showContent: mini,
      axisPointer: { type: 'cross', label: { show: !mini } },
      formatter: (params) => {
        const r = data[params[0]?.dataIndex]
        return r
          ? [
              r.day,
              '开 ' + print(r.open) + '   收 ' + print(r.close),
              '高 ' + print(r.high) + '   低 ' + print(r.low),
              '涨跌幅 ' + pct(r.change),
            ].join('\n')
          : ''
      },
    },
    dataZoom: mini
      ? []
      : [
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
            height: 20,
            bottom: 9,
            left,
            right,
            showDataShadow: false,
            showDetail: false,
            brushSelect: false,
            borderColor: '#d9e3f5',
            backgroundColor: '#f2f5fa',
            fillerColor: 'rgba(70,98,224,.17)',
            handleSize: '105%',
          },
        ],
  }
}

function CandleCanvas({ data, period = 'day', size = 60, mini = false, title, inspect, visible }) {
  const node = useRef()
  useEffect(() => {
    const el = node.current
    const chart = ec.init(el)
    const config = options(data, period, size, mini)
    chart.setOption(config)
    const observer = new ResizeObserver(() => {
      if (el.clientWidth) chart.resize()
    })
    observer.observe(el)
    if (mini)
      return () => {
        observer.disconnect()
        chart.dispose()
      }
    let range,
      focus = null,
      queued = null,
      frame = 0
    function sync() {
      const d = chart.getOption().dataZoom[0]
      range = [d.startValue, d.endValue]
      focus = null
      visible(range)
      inspect(null)
    }
    sync()
    chart.on('datazoom', sync)
    chart.on('updateAxisPointer', (e) => {
      const idx = e.axesInfo?.find((a) => a.axisDim === 'x')?.value
      if (data[idx]) {
        focus = idx
        inspect(idx)
      }
    })
    chart.getZr().on('globalout', () => {
      focus = null
      inspect(null)
    })
    const gesture = gestureController(data.length)
    function zoom([startValue, endValue]) {
      chart.dispatchAction({ type: 'hideTip' })
      chart.dispatchAction({ type: 'dataZoom', startValue, endValue })
    }
    function wheel(e) {
      const { left, right } = config.grid[0]
      const width = el.clientWidth - left - right
      const next = gesture(
        e,
        queued || range,
        width,
        (e.clientX - el.getBoundingClientRect().left - left) / width,
      )
      e.stopPropagation()
      if (!next) return
      e.preventDefault()
      queued = next
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0
          if (queued[0] !== range[0] || queued[1] !== range[1]) zoom(queued)
          queued = null
        })
    }
    function key(e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      const idx = Math.max(
        0,
        Math.min(data.length - 1, (focus ?? range[1]) + (e.key === 'ArrowLeft' ? -1 : 1)),
      )
      const span = range[1] - range[0] + 1
      if (idx < range[0] || idx > range[1])
        zoom(bounds(idx < range[0] ? idx : idx - span + 1, span, data.length))
      focus = idx
      inspect(idx)
      chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: idx })
    }
    el.addEventListener('wheel', wheel, { capture: true, passive: false })
    el.addEventListener('keydown', key)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', wheel, true)
      el.removeEventListener('keydown', key)
      observer.disconnect()
      chart.dispose()
    }
  }, [data, period, size, mini, inspect, visible])
  return (
    <div
      ref={node}
      className={mini ? 'ixMini' : 'ixPlot'}
      role="img"
      tabIndex={mini ? undefined : 0}
      aria-label={
        title +
        periods[period] +
        ' K 线，横轴为日期，纵轴为指数点位' +
        (mini ? '' : '，可按左右键查看逐根行情')
      }
    />
  )
}

export function IndexTileChart({ rows, title }) {
  const data = useMemo(() => readCandles(rows.slice(-30)), [rows])
  return data.length ? <CandleCanvas data={data} title={title} mini /> : <small>暂无完整开高低收数据</small>
}

export function IndexPanel({ ctx, indexes, latest, more }) {
  const [period, change] = useState('day')
  const [view, span] = useState({ size: 60, id: 0 })
  const [focus, inspect] = useState(null)
  const [range, visible] = useState([])
  const feed = ctx.context
  const rows = feed?.candles?.[period]
  const data = useMemo(() => readCandles(rows || []), [rows])
  const last = data.at(-1),
    point = data[focus] || data[range[1]] || last
  const title = indexes[ctx.index]
  const label = periods[period]
  const compare = period === 'day' ? '较前收' : '较上' + label + '收盘'
  const shown = range.length ? range[1] - range[0] + 1 : 0
  return (
    <section className="panel ixMain">
      <div className="row spread wrapLine">
        <div className="row wrapLine ixTitle">
          <select aria-label="复盘主指数" value={ctx.index} onChange={(e) => ctx.setIndex(e.target.value)}>
            {Object.entries(indexes).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          {last && (
            <>
              <strong>
                {print(last.close)} <small>点</small>
              </strong>
              <b className={ink(last.change)}>{pct(last.change)}</b>
            </>
          )}
        </div>
        <div className="row chips">
          {Object.entries(periods).map(([id, name]) => (
            <button
              key={id}
              aria-label={'指数' + name + '线'}
              aria-pressed={period === id}
              className={period === id ? 'active' : ''}
              onClick={() => change(id)}
            >
              {name}线
            </button>
          ))}
        </div>
      </div>
      {last ? (
        <>
          <div className="row spread wrapLine ixStatus">
            <small>
              截至 {last.day} · {feed.source}
              {feed.stale ? ' · 缓存' : ''} · {compare}
            </small>
            <button className="plain" onClick={() => more(!latest)}>
              {latest ? '切至复盘日' : '切至最新行情'}
            </button>
          </div>
          <div className="ixValues">
            <b>{point.day}</b>
            {[
              ['开', point.open],
              ['高', point.high],
              ['低', point.low],
              ['收', point.close],
            ].map(([k, v]) => (
              <span key={k}>
                {k} <b>{print(v)}</b>
              </span>
            ))}
            <span className={ink(point.change)}>{pct(point.change)}</span>
          </div>
          <div className="ixAvg">
            {averages.map((n, i) => (
              <span style={{ color: palette[i] }} key={n}>
                MA{n}　{print(point.ma[i])}
              </span>
            ))}
          </div>
          <div className="ixSurface">
            <CandleCanvas
              data={data}
              key={view.id}
              period={period}
              size={view.size}
              title={title}
              inspect={inspect}
              visible={visible}
            />
            <span className="ixVol">
              成交量 / 前 5 {label}均量　{point.ratio == null ? '—' : print(point.ratio) + ' 倍'}
            </span>
          </div>
          <div className="row spread wrapLine ixRanges">
            <small>
              {data[range[0]]?.day} 至 {data[range[1]]?.day} · {shown} 根
            </small>
            <div className="row chips">
              {[20, 60, 120, 250]
                .filter((n) => n <= data.length)
                .map((n) => (
                  <button
                    key={n}
                    aria-pressed={shown === n && range[1] === data.length - 1}
                    className={shown === n && range[1] === data.length - 1 ? 'active' : ''}
                    onClick={() => span({ size: n, id: view.id + 1 })}
                  >
                    近 {n} 根
                  </button>
                ))}
            </div>
          </div>
          <small className="ixHelp">
            红色表示收盘高于开盘，绿色表示收盘低于开盘。均线按{label}
            线计算。左右滑动平移，捏合缩放，指向蜡烛查看数据。
          </small>
        </>
      ) : (
        <p role="status">{feed ? '截至所选日期没有完整的开高低收数据。' : '正在读取指数行情…'}</p>
      )}
    </section>
  )
}
