import React from 'react'

export function Art() {
  return (
    <svg className="art" viewBox="0 0 580 218" aria-hidden="true">
      <defs>
        <linearGradient id="face" x2="1" y2="1">
          <stop stopColor="#fafcff" />
          <stop offset=".38" stopColor="#c1d9ff" />
          <stop offset="1" stopColor="#829eff" />
        </linearGradient>
        <linearGradient id="rim">
          <stop stopColor="#aacbff" />
          <stop offset=".5" stopColor="#6e8aff" />
          <stop offset=".52" stopColor="#405bf5" />
          <stop offset="1" stopColor="#809cfd" />
        </linearGradient>
        <linearGradient id="floor" x2="1" y2="1">
          <stop stopColor="#97e8ff" />
          <stop offset=".62" stopColor="#576dff" />
          <stop offset="1" stopColor="#334aec" />
        </linearGradient>
        <linearGradient id="fade">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".5" stopColor="white" />
        </linearGradient>
        <pattern id="lattice" width="70" height="34" patternUnits="userSpaceOnUse">
          <path d="M0 0L70 34M70 0L0 34" stroke="#92a8fa" opacity=".35" fill="none" strokeWidth=".8" />
        </pattern>
        <mask id="grad">
          <rect width="580" height="218" fill="url(#fade)" />
        </mask>
        <filter id="blur">
          <feGaussianBlur stdDeviation="10" />
        </filter>
      </defs>
      <rect width="580" height="218" fill="url(#lattice)" mask="url(#grad)" />
      <g fill="none" stroke="#7696fd" strokeWidth="1.4" strokeDasharray="4 5">
        <path d="M55 138l120-58 149 73 190-92 86 40" />
        <path d="M170 210L496 52V-5M98 32l374 182 140-68" />
      </g>
      <g fill="white" stroke="#7190fd" strokeWidth="2">
        {[
          [175, 80],
          [514, 61],
          [98, 32],
          [470, 214],
          [174, 208],
          [222, 124],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="4" />
        ))}
      </g>
      <ellipse cx="345" cy="166" rx="110" ry="32" fill="#546bde" opacity=".24" filter="url(#blur)" />
      {[58, 30, 0].map((y, i) => (
        <g transform={'translate(0 ' + y + ')'} key={y}>
          <path d="M226 72v14q0 5 7 8l99 47q9 4 18 0l98-47q8-4 8-9V72Z" fill="url(#rim)" stroke="#a5baff" />
          <path
            d="M232 65l99-48q10-5 20 0l99 48q13 7 0 14l-99 48q-10 5-20 0l-99-48q-13-7 0-14Z"
            fill={i === 2 ? 'url(#face)' : 'url(#floor)'}
            stroke="white"
            strokeWidth="1.7"
          />
        </g>
      ))}
      <g transform="matrix(1 .48 -1 .48 341 19)" stroke="#fff" strokeWidth="1.2" fill="none" opacity=".82">
        {[10, 30, 50, 70, 90].map((x) => (
          <path key={x} d={'M' + x + ' 4v99M4 ' + x + 'h99'} />
        ))}
      </g>
      <g strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M273 77l40 3 18-17 24 5 28-25 22 2" stroke="#375df5" strokeWidth="5" />
        {[
          [273, 77],
          [313, 80],
          [331, 63],
          [355, 68],
          [383, 43],
          [405, 45],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="4" fill="white" stroke="#4968f6" strokeWidth="2" />
        ))}
      </g>
      {[
        [173, 147, 25],
        [191, 155, 49],
        [209, 164, 36],
        [485, 135, 36],
        [503, 144, 60],
        [521, 153, 86],
      ].map(([x, y, h]) => (
        <g key={x} transform={'translate(' + x + ' ' + y + ')'}>
          <path d={'M-7 -4v-' + h + 'l7 4v' + h + 'Z'} fill="#839eff" />
          <path d={'M0 0v-' + h + 'l7-4v' + h + 'Z'} fill="#496bf4" />
          <path d="M-7 -4l7-4 7 4-7 4Z" transform={'translate(0 -' + h + ')'} fill="#c2daff" />
        </g>
      ))}
    </svg>
  )
}

export function Spark({ line = [] }) {
  const data = line.filter(Number.isFinite)
  if (!data.length) return <span className="sub">暂无示例</span>
  const lo = Math.min(...data),
    hi = Math.max(...data)
  const tick = (n) => String(Number(n.toPrecision(3)))
  const coords = line.map((v, i) => [
    (240 * i) / Math.max(1, line.length - 1),
    Number.isFinite(v) ? (hi === lo ? 21 : 38 - (34 * (v - lo)) / (hi - lo)) : null,
  ])
  const path = coords
    .map(([x, y], i) => (y == null ? '' : (coords[i - 1]?.[1] != null ? 'L' : 'M') + x + ',' + y))
    .join(' ')
  return (
    <div
      className="spark"
      role="img"
      aria-label={'虚构行情的每日因子值，共 ' + line.length + ' 期，最低 ' + lo + '，最高 ' + hi}
    >
      <div className={'sparkTicks' + (hi === lo ? ' fixed' : '')}>
        <b>{tick(hi)}</b>
        {hi !== lo && <b>{tick(lo)}</b>}
      </div>
      <svg viewBox="0 0 240 42" preserveAspectRatio="none" aria-hidden="true">
        {[4, 21, 38].map((y) => (
          <path
            key={y}
            d={'M0 ' + y + 'H240'}
            stroke="currentColor"
            strokeOpacity=".21"
            strokeDasharray="4 4"
          />
        ))}
        <path
          d={path}
          stroke="currentColor"
          fill="none"
          vectorEffect="non-scaling-stroke"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        {coords.map(
          ([x, y], i) =>
            y != null &&
            coords[i - 1]?.[1] == null &&
            coords[i + 1]?.[1] == null && <circle key={i} cx={x} cy={y} r="2" fill="currentColor" />,
        )}
      </svg>
      <div className="sparkDates">
        <b>第 1 期</b>
        <b>第 {line.length} 期</b>
      </div>
    </div>
  )
}
