import React, { useState, useRef, useEffect } from 'react'
import {
  Sparkles,
  ArrowUpRight,
  ArrowRight,
  Copy,
  Plus,
  Database,
  MessageCircle,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
} from 'lucide-react'
import { ask } from './chat'
import { api } from './core'
import './ideas.css'

const example =
  '市场情绪很 OK，一只股票在行业里领涨，它所在的行业也领涨全市场。历史上，当天已经涨停的股票里，满足这些条件的次日更容易连板吗？'
const steps = [
  ['市场情绪很 OK', '用什么数字代表气氛？', '可以看上涨股票占比，或看收盘仍封板的比例。两者描述的现象不同。'],
  [
    '个股在行业里领涨',
    '先在同行之间比',
    '把当天属于同一行业的股票放在一起，比较它们的涨幅。相同涨幅可以并列。',
  ],
  [
    '行业也领涨全市场',
    '再把行业放到一起比',
    '把各行业当日的表现放在一起排名，先说清用行业指数还是成分股的平均值。',
  ],
  [
    '次日更容易连板吗',
    '把次日单独留作结果',
    '先限定当天收盘已涨停的样本。分组后再看次日仍涨停的占比，和同日的其他涨停样本比较。',
  ],
]
const names = {
  bars: '个股日线',
  mood: '市场情绪',
  members: '行业历史',
  universe: '全市场样本',
  limits: '涨跌停记录',
  intraday: '分时',
  news: '历史新闻',
  other: '其他数据',
}
const researchFields = [
  ['universe', '先选哪些样本'],
  ['timing', '什么时候观察'],
  ['combine', '条件怎么组合'],
  ['outcome', '之后观察什么'],
  ['measure', '怎么算结果'],
  ['control', '和谁比较'],
  ['risk', '容易误读的地方'],
]
function Needs({ plan, count, days }) {
  const status = {
    bars: count + ' 组本地日线，仅覆盖已存样本。',
    mood: days == null ? '复盘存档数量暂不可用。' : days + ' 天复盘存档，需核对所需字段与连续性。',
    members: '尚未接入按日期还原的行业成分和行业指数。',
    universe: '个别指数和本地样本无法代表逐日全市场明细。',
    limits: '缺少逐股逐日的完整涨跌停状态。估算涨停价可能与实际不同。',
    intraday: '尚未接入完整的历史分时记录。',
    news: '快讯列表无法还原完整的历史发布时间序列。',
    other: '需另行核实数据来源与可用日期。',
  }
  const keys = [...new Set([...plan.factors.flatMap((f) => f.sources), ...plan.sources])]
  return (
    <section className="needs">
      <h3>
        <Database />
        核对本地数据
      </h3>
      {keys.map((k) => (
        <p key={k}>
          <b>{names[k]}</b>
          {status[k]}
        </p>
      ))}
    </section>
  )
}

function Result({ plan, count, days }) {
  const area = useRef()
  const [copy, feedback] = useState('复制方案')
  return (
    <section className="panel ideaResult">
      <div className="row spread">
        <b className="ideaLabel">AI 研究草稿 · 尚未检验</b>
        <button
          className="plain"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(area.current.innerText)
              feedback('已复制')
            } catch {
              feedback('请手动复制')
            }
          }}
        >
          <Copy />
          {copy}
        </button>
      </div>
      <div ref={area}>
        <h2>{plan.question}</h2>
        <div className="ideaFactors">
          {plan.factors.map((factor, i) => (
            <article key={i}>
              <div className="factorTitle">
                <span>{String(i + 1).padStart(2, '0')}</span>
                <b>{factor.phrase}</b>
                <ArrowRight />
                <strong>{factor.name}</strong>
              </div>
              <p>{factor.why}</p>
              <dl>
                <dt>计算方法</dt>
                <dd>{factor.formula}</dd>
                <dt>参数示例</dt>
                <dd>{factor.parameter}</dd>
                <dt>所需数据</dt>
                <dd>{factor.sources.map((k) => names[k]).join('、')}</dd>
              </dl>
            </article>
          ))}
        </div>
        <h3>怎么做历史比较</h3>
        <dl>
          {researchFields.map(([key, label]) => (
            <React.Fragment key={key}>
              <dt>{label}</dt>
              <dd>{plan[key]}</dd>
            </React.Fragment>
          ))}
        </dl>
        <Needs plan={plan} count={count} days={days} />
        <p className="ideaWarning">参数用于说明测量方法。这份草稿没有运行回测，也没有计算实际概率。</p>
      </div>
    </section>
  )
}
function Walkthrough({ fill }) {
  return (
    <section className="panel walkthrough">
      <div className="row spread">
        <b className="ideaLabel">示例拆解 · 尚未调用 AI</b>
        <button className="plain" onClick={fill}>
          试试这句话
          <ArrowUpRight />
        </button>
      </div>
      <h2>把一句话拆成三个条件和一个结果</h2>
      <div className="exampleWords">{example}</div>
      {steps.map(([title, question, explain], i) => (
        <div key={title} className="exampleStep">
          <span>{i === 3 ? '结果' : '条件 ' + (i + 1)}</span>
          <div>
            <strong>{title}</strong>
            <b>{question}</b>
            <p>{explain}</p>
          </div>
        </div>
      ))}
    </section>
  )
}

export function IdeaLab({ active, catalog }) {
  const [versions, setVersions] = useState([]),
    [index, select] = useState(-1),
    [text, write] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [days, setDays] = useState(null)
  const request = useRef(),
    input = useRef(),
    start = useRef()
  const version = versions[index]
  useEffect(() => {
    if (!active) return
    let alive = true
    api('review')
      .then((r) => {
        if (alive) setDays(r.dates.length)
      })
      .catch(() => {
        if (alive) setDays(null)
      })
    return () => {
      alive = false
    }
  }, [active])
  function fill(value) {
    write(value)
    warn('')
    input.current.focus()
  }
  async function submit(e) {
    e.preventDefault()
    if (!text.trim() || request.current) return
    const controller = new AbortController()
    request.current = controller
    const idea = text.trim()
    warn('')
    wait(true)
    try {
      const plan = await ask({ idea, previous: version?.plan }, controller.signal, undefined, '/api/design')
      if (!plan) throw Error('没有收到完整草稿，请重试。')
      setVersions([...versions, { idea, plan, base: index }])
      select(versions.length)
      write('')
      start.current?.scrollIntoView({ block: 'start' })
    } catch (err) {
      warn(
        controller.signal.aborted
          ? '已停止，输入和原方案已保留。'
          : err instanceof TypeError
            ? '暂时无法连接本地问答服务，请重试。'
            : err.message,
      )
    } finally {
      request.current = null
      wait(false)
    }
  }
  return (
    <div className="ideaLayout" ref={start}>
      <section className="panel ideaEditor">
        <div className="row spread">
          <h2>
            <Sparkles />
            {version ? '继续打磨' : '说说你的想法'}
          </h2>
          {version && (
            <button
              className="plain"
              disabled={busy}
              onClick={() => {
                select(-1)
                fill('')
              }}
            >
              <Plus />
              新构思
            </button>
          )}
        </div>
        {!!versions.length && (
          <div className="row spread versionLine">
            <button
              className="icon"
              aria-label="上一版"
              disabled={index < 1 || busy}
              onClick={() => {
                select(index - 1)
                warn('')
              }}
            >
              <ChevronLeft />
            </button>
            <select
              aria-label="历史草稿"
              disabled={busy}
              value={index}
              onChange={(e) => {
                select(+e.target.value)
                warn('')
              }}
            >
              <option value={-1}>新的想法</option>
              {versions.map((v, i) => (
                <option key={i} value={i}>
                  第 {i + 1} 版 · {v.idea.slice(0, 14)}
                </option>
              ))}
            </select>
            <button
              className="icon"
              aria-label="下一版"
              disabled={index === versions.length - 1 || busy}
              onClick={() => {
                select(index + 1)
                warn('')
              }}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        {version ? (
          <>
            <p className="ideaSource">
              {version.base >= 0 ? '基于第 ' + (version.base + 1) + ' 版修改' : '原始想法'} · {version.idea}
            </p>
            <div className="clarify">
              <b>
                <MessageCircle />
                有一点要确认
              </b>
              <p>{version.plan.clarify}</p>
            </div>
          </>
        ) : (
          <p>不用记指标名。描述你注意到的现象，以及你想比较的结果，可以一次讲几个条件。</p>
        )}
        <form onSubmit={submit}>
          <textarea
            ref={input}
            maxLength={1600}
            aria-label={version ? '补充想法' : '研究想法'}
            value={text}
            onChange={(e) => write(e.target.value)}
            disabled={busy}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing)
                e.currentTarget.form.requestSubmit()
            }}
            placeholder={
              version
                ? '直接回答上面的问题，或说想改哪个定义、参数或比较对象…'
                : '比如，大家说板块热，我想知道是很多股票一起涨，还是少数几只把平均数拉高了…'
            }
          />
          <div className="row spread">
            <small>{text.length} / 1600</small>
            {busy ? (
              <button
                key="stop"
                type="button"
                onClick={(e) => {
                  e.preventDefault()
                  request.current?.abort()
                }}
              >
                停止
              </button>
            ) : (
              <button key="send" className="primary" disabled={!text.trim()}>
                <Sparkles />
                {version ? '按补充改写' : '帮我量化'}
              </button>
            )}
          </div>
        </form>
        {busy && (
          <p role="status">
            <LoaderCircle />
            正在梳理指标、参数和比较方法…
          </p>
        )}
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <small className="ideaPolicy">
          提交时将输入{version ? '和所选草稿' : ''}发给 DeepSeek，按量计费。草稿只在本页保留，刷新前可复制。
        </small>
      </section>
      {version ? (
        <Result key={index} plan={version.plan} count={catalog.samples.length} days={days} />
      ) : (
        <Walkthrough
          fill={() => {
            if (!busy) fill(example)
          }}
        />
      )}
    </div>
  )
}
