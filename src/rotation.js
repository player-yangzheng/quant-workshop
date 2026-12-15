export const industry = (name) =>
  ({
    汽车零部: '汽车零部件',
    旅游及景: '旅游及景区',
    房地产开: '房地产开发',
    计算机设: '计算机设备',
    化学制药: '化学制药',
    调味发酵: '调味发酵品',
    服装家纺: '服装家纺',
  })[name] || name
export function signed(n) {
  return n == null ? '—' : n > 0 ? '+' + n : String(n)
}
export function components(row) {
  const now = row.members,
    old = row.prior
  return {
    added: Object.keys(now)
      .filter((k) => !(k in old))
      .map((k) => now[k]),
    kept: Object.keys(now)
      .filter((k) => k in old)
      .map((k) => now[k]),
    lost: Object.keys(old)
      .filter((k) => !(k in now))
      .map((k) => old[k]),
  }
}
export function coordinate(row, w, h) {
  // Compress large ratios and large absolute changes while keeping both midlines fixed.
  if (!row || row.delta == null) return null
  return {
    x: 24 + ((w - 48) * row.relative) / (1 + row.relative),
    y: h / 2 - ((h / 2 - 25) * row.delta) / (14 + Math.abs(row.delta)),
  }
}
export function paths(frames, index, names, w, h) {
  return names
    .map((name) => {
      const points = []
      for (let i = index; i >= Math.max(0, index - 5); i--) {
        const row = frames[i].rows.find((r) => r.name === name)
        const pos = coordinate(row, w, h)
        if (!pos) break
        points.unshift({ ...pos, date: frames[i].date })
      }
      return { name, points }
    })
    .filter((t) => t.points.length)
}
export function labels(tracks, w, h) {
  const occupied = []
  return tracks.map(({ name, points }) => {
    const point = points.at(-1)
    const width = industry(name).length * 12 + 12
    for (const dy of [0, -24, 24, -48, 48, -72, 72]) {
      for (const sign of [1, -1]) {
        const x = point.x + (sign === 1 ? 11 : -width - 11),
          y = point.y + dy
        if (x < 4 || x + width > w - 4 || y < 14 || y > h - 24) continue
        if (
          occupied.some(
            (box) => Math.abs(box.y - y) < 22 && x < box.x + box.width + 3 && box.x < x + width + 3,
          )
        )
          continue
        if (
          tracks.some((t) => {
            const a = t.points.at(-1)
            return Math.abs(a.y - y) < 15 && a.x > x - 6 && a.x < x + width + 6
          })
        )
          continue
        occupied.push({ x, y, width })
        return { x, y, width }
      }
    }
    return null
  })
}
