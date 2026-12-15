export const averages = [5, 10, 20]
export function readCandles(rows) {
  const sum = (i, n, field) => {
    let total = 0
    for (let j = i - n + 1; j <= i; j++) total += rows[j][field]
    return total / n
  }
  return rows.map(([day, open, close, low, high, volume], i) => {
    const prev = rows[i - 1]?.[2]
    const normal = i >= 5 ? sum(i - 1, 5, 5) : null
    return {
      day,
      open,
      close,
      low,
      high,
      volume,
      change: prev ? 100 * (close / prev - 1) : null,
      ratio: normal ? volume / normal : null,
      ma: averages.map((n) => (i >= n - 1 ? sum(i, n, 2) : null)),
    }
  })
}

export function stamp(day, period) {
  return period === 'month' ? day.slice(0, 7) : period === 'week' ? day.slice(2) : day.slice(5)
}
