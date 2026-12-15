// Each comparison uses the same first available day, never the array offset.
export function align(bars, context, curve = [], events = []) {
  const stats = new Map(curve.map((row) => [row[0], row]))
  const marks = new Map()
  events.forEach((event, id) => {
    for (const key of ['signal', 'start', 'end']) {
      const d = event[key]
      if (d == null) continue
      if (!marks.has(d)) marks.set(d, {})
      marks.get(d)[key] = id
    }
  })
  const prices = context?.prices || {}
  const base = bars.find((b) => prices[b.d] > 0)
  return bars.map((b) => {
    const row = stats.get(b.d)
    return {
      ...b,
      date: b.d,
      index: prices[b.d] ?? null,
      market: prices[b.d] && base ? 100 * (prices[b.d] / prices[base.d] - 1) : null,
      stock: base
        ? b.d < base.d
          ? null
          : 100 * (b.c / base.c - 1)
        : (row?.[2] ?? 100 * (b.c / bars[0].c - 1)),
      archive: context?.archive?.[b.d],
      score: row?.[5] ?? null,
      total: row?.[1] ?? null,
      dd: row?.[3] ?? null,
      event: marks.get(b.d)?.signal != null,
      marks: marks.get(b.d) || {},
    }
  })
}
export function fmt(x, d = 2) {
  return Number.isFinite(x) ? Number(x.toFixed(d)).toLocaleString('zh-CN', { maximumFractionDigits: d }) : '—'
}
