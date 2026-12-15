export function eventDetails(events, bars, hold) {
  const index = new Map(bars.map((b, i) => [b.d, i]))
  return events.map((event, id) => {
    const signal = index.get(event.signal)
    const start = index.get(event.start)
    const end = index.get(event.end)
    const planned = start + Number(hold)
    return {
      ...event,
      id,
      from: signal,
      to: end,
      buy: bars[start]?.o,
      sell: bars[end]?.c,
      planned: bars[planned]?.d,
      delayed: end - planned,
    }
  })
}

export function ruleFor(cfg) {
  const binary = ['break', 'seal'].includes(cfg.key)
  const unit = cfg.key === 'fall' ? '%' : cfg.key === 'volume' ? '倍' : ''
  const target = binary ? 1 : Number(cfg.threshold)
  const op = binary ? '=' : cfg.side === 'le' ? '≤' : '≥'
  const name =
    {
      over: cfg.days + ' 日 RSI',
      under: cfg.days + ' 日 RSI',
      volume: '成交量比值',
      fall: cfg.days + ' 日涨跌幅',
      break: '炸板',
      seal: '封停',
    }[cfg.key] || 'Alpha #' + cfg.key.slice(5).padStart(3, '0')
  return {
    binary,
    rsi: ['under', 'over'].includes(cfg.key),
    unit,
    target,
    name,
    condition: op + ' ' + target + unit,
  }
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
export function bounds(start, count, length) {
  count = clamp(Math.round(count), Math.min(length, 11), length)
  const left = clamp(Math.round(start), 0, length - count)
  return [left, left + count - 1]
}

export function eventRange(event, length) {
  const count = Math.max(30, event.to - event.from + 11)
  return bounds((event.from + event.to - count + 1) / 2, count, length)
}

// Keep partial trackpad movement between wheel events. Plain vertical scroll belongs to the page.
export function gestureController(length) {
  let carry = 0,
    last = -Infinity,
    pinch = 0
  return (event, range, width, fraction) => {
    const { deltaX, deltaY, deltaMode, ctrlKey, shiftKey, timeStamp } = event
    const [left, right] = range,
      count = right - left + 1
    const scale = deltaMode === 1 ? 16 : deltaMode === 2 ? width : 1
    if (ctrlKey && Math.abs(deltaY) > Math.abs(deltaX)) {
      carry = 0
      if (timeStamp - last > 180 || Math.sign(pinch) !== Math.sign(deltaY)) pinch = 0
      last = timeStamp
      const exact = count * Math.exp(clamp(deltaY * scale * 0.004, -1, 1)) + pinch
      pinch = exact - Math.round(exact)
      const next = clamp(Math.round(exact), Math.min(length, 11), length)
      return bounds(left + (count - next) * clamp(fraction, 0, 1), next, length)
    }
    pinch = 0
    const horizontal = shiftKey && !deltaX ? deltaY : deltaX
    if (!horizontal || (!shiftKey && Math.abs(deltaY) > Math.abs(horizontal) * 1.5)) return null
    if (timeStamp - last > 180 || Math.sign(carry) !== Math.sign(horizontal)) carry = 0
    last = timeStamp
    carry += (horizontal * scale * count) / Math.max(1, width)
    const step = Math.trunc(carry)
    carry -= step
    return bounds(left + step, count, length)
  }
}

export function axisScale(values, includeZero) {
  let low = Math.min(...values),
    high = Math.max(...values)
  if (includeZero) {
    low = Math.min(0, low)
    high = Math.max(0, high)
  }
  if (low === high) {
    const pad = Math.abs(low) * 0.05 || 1
    low -= pad
    high += pad
  }
  const rough = (high - low) / 5
  const base = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].find((n) => n * base >= rough) * base
  const a = Math.floor(low / step),
    b = Math.ceil(high / step)
  return Array.from({ length: b - a + 1 }, (_, i) => Number(((i + a) * step).toPrecision(10)))
}

// A fresh selection from the lab supersedes any unsaved changes to an older setup.
export function pendingConfig(applied, draft) {
  return draft?.base === applied ? draft.values : applied
}
export function studyRange(length, selection, compact) {
  const span = compact ? 60 : 120
  const latest = bounds(length - span, span, length)
  return selection && (selection.jump || selection.event.from < latest[0])
    ? eventRange(selection.event, length)
    : latest
}
