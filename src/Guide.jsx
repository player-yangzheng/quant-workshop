import React, { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { guides, glossary, interpret, valueText } from './guides'
import './guide.css'

function ReadChart({ i, line }) {
  const [day, set] = useState(() => line.findLastIndex(Number.isFinite))
  const values = line.filter(Number.isFinite)
  if (!values.length) return <p>这组数据没有可以展示的因子值。</p>
  const low = Math.min(...values),
    high = Math.max(...values)
  const ticks = high === low ? [low] : [high, (high + low) / 2, low]
  const x = (n) => (n * 500) / (line.length - 1),
    y = (v) => (high === low ? 70 : 8 + ((high - v) / (high - low)) * 124)
  const value = line[day],
    prev = line[day - 1]
  const move = (n) => set(Math.max(0, Math.min(line.length - 1, n)))
  const path = line
    .map((v, n) => (v == null ? '' : (line[n - 1] == null ? 'M' : 'L') + x(n) + ' ' + y(v)))
    .join(' ')
  const point = (e) => {
    const box = e.currentTarget.getBoundingClientRect()
    move(Math.round(((e.clientX - box.left) / box.width) * (line.length - 1)))
  }
  return (
    <section className="lessonPlot">
      <h3>这条线怎么看？</h3>
      <p>
        用电脑编出的 <b>48 只虚构股票</b> 做练习。图里只跟踪其中一只，展示最后 {line.length}{' '}
        个模拟交易日。每天收盘后按上面同一套规则算一次，算出的数叫<b>因子值</b>。
      </p>
      <p>
        从左往右看时间，点越高，数值越大。看这条线可以分辨一个现象是偶尔出现，还是持续了几天。
        <b>线往上走不代表股价上涨，也不能用它预测明天。</b>
      </p>
      <div className="exampleChart">
        <div className="row spread">
          <b>因子值</b>
          <small>点按图表或用左右键逐日查看</small>
        </div>
        <div className="lessonAxes">
          {ticks.map((t) => (
            <small key={t} style={{ top: y(t) / 1.4 + '%' }}>
              {valueText(t)}
            </small>
          ))}
          <svg
            viewBox="0 0 500 140"
            preserveAspectRatio="none"
            tabIndex={0}
            role="slider"
            aria-label="选择模拟交易日"
            aria-valuemin="1"
            aria-valuemax={line.length}
            aria-valuenow={day + 1}
            aria-valuetext={'第' + (day + 1) + '天，' + valueText(value)}
            onPointerMove={(e) => {
              if (e.pointerType === 'mouse' || e.buttons) point(e)
            }}
            onPointerDown={point}
            onKeyDown={(e) => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault()
                move(
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? line.length - 1
                      : day + (e.key === 'ArrowLeft' ? -1 : 1),
                )
              }
            }}
          >
            {ticks.map((t) => (
              <line key={t} x1="0" y1={y(t)} x2="500" y2={y(t)} stroke="#d5dcef" strokeDasharray="4 3" />
            ))}
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              vectorEffect="non-scaling-stroke"
            />
            {line.map((v, n) =>
              v == null ? null : <circle key={n} fill="currentColor" r="2" cx={x(n)} cy={y(v)} />,
            )}
            <path d={'M' + x(day) + ' 0v140'} stroke="currentColor" strokeDasharray="4 3" />
            {value != null && (
              <circle r="5" fill="currentColor" stroke="white" strokeWidth="2" cx={x(day)} cy={y(value)} />
            )}
          </svg>
          <div className="row spread">
            <small>第 1 天</small>
            <small>第 {line.length / 2} 天</small>
            <small>第 {line.length} 天</small>
          </div>
        </div>
        <div className="row spread dayControl">
          <button aria-label="前一天" disabled={!day} onClick={() => move(day - 1)}>
            <ChevronLeft />
          </button>
          <b>
            第 {day + 1} 天　{valueText(value)}
          </b>
          <button aria-label="后一天" disabled={day === line.length - 1} onClick={() => move(day + 1)}>
            <ChevronRight />
          </button>
        </div>
        <p>
          {prev != null &&
            value != null &&
            '前一天为 ' +
              valueText(prev) +
              '，今天' +
              (prev === value ? '与前一天相同。' : prev < value ? '数值变大了。' : '数值变小了。')}
          {interpret(i, value)}
        </p>
        {values.length < line.length && <small>断开的日期没有有效值，不用零补齐。</small>}
      </div>
    </section>
  )
}

export function Guide({ item, pic }) {
  const guide = guides[item.i - 1]
  const text = guide.explanation + guide.example + guide.question
  const terms = Object.keys(glossary).filter(
    (t) => text.includes(t) || (t === '排名' && item.formula.includes('Pct(')),
  )
  return (
    <div className="guide">
      <h3 className="question">{guide.question}</h3>
      <details>
        <summary>第一次看，什么是因子？</summary>
        <p>
          因子就是一条把现象变成数字的规则。比如你想知道“今天成交得多不多”，可以用今天的成交量除以过去五天的平均成交量。算出
          1.5，就说明今天比平常多了五成。Alpha 101 收集了 101 条不同的规则，每条回答的问题都不一样。
        </p>
      </details>
      <p>{guide.explanation}</p>
      <div className="worked">
        <b>用一组简单的数字看懂它</b>
        <p>{guide.example}</p>
        <small>这里用假设的数字演示算法，下面的图另用一组模拟数据。</small>
      </div>
      {terms.length > 0 && (
        <div className="words">
          {terms.map((t) => (
            <details key={t}>
              <summary>{t}是什么意思？</summary>
              <p>{glossary[t]}</p>
            </details>
          ))}
        </div>
      )}
      {pic ? <ReadChart i={item.i} line={pic.line} /> : <p>正在计算示例…</p>}
    </div>
  )
}
