import { Trend } from './Trend'
import { Guide } from './Guide'
import { guides } from './guides'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BookOpen,
  FlaskConical,
  ChartNoAxesCombined,
  PanelsTopLeft,
  Newspaper,
  ScanLine,
  Search,
  Bookmark,
  ChevronRight,
  ChevronLeft,
  ArrowUpRight,
  X,
  Database,
  CircleHelp,
  ArrowRight,
  Check,
  Layers,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react'
import { Art, Spark } from './Art'
import { lessons, groups, symbols, num } from './lessons'
import { api, defaults, parsePhrase } from './core'
import { Lab, Test } from './Research'
import { Review, News } from './Market'
import './style.css'
import { Coach } from './Coach'

const pages = [
  ['library', '因子图鉴', BookOpen],
  ['lab', '因子实验室', FlaskConical],
  ['test', '历史回测', ChartNoAxesCombined],
  ['trend', '右侧助手', ScanLine],
  ['review', '市场复盘', PanelsTopLeft],
  ['news', '快讯研读', Newspaper],
]
function Modal({ close, children }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="inside">
        <button className="icon close" aria-label="关闭" onClick={close}>
          <X />
        </button>
        {children}
      </div>
    </dialog>
  )
}
function Detail({ item, previews, choose, go, close }) {
  const { i, title, desc, group, formula } = item
  const words = [...new Set(formula.match(/[a-zA-Z]+\d*/g))]
  const inputs = words.filter((w) => !formula.includes(w + '('))
  const ops = words.filter((w) => !inputs.includes(w)).reverse()
  const pic = previews[i - 1]
  return (
    <Modal close={close}>
      <div className={'tone t' + group}>
        <div className="row">
          <strong>Alpha #{num(i)}</strong>
          <span className="tag">{groups[group]}</span>
        </div>
        <h2>{title}</h2>
        <Guide item={item} pic={pic} />
        <details className="formulaFold">
          <summary>进阶 · 查看原理、公式和缩写</summary>
          <p>{desc}</p>
          <code>{formula}</code>
          <div className="terms">
            {[...inputs, ...ops].map((w) => (
              <span key={w}>
                <b>{w}</b> {symbols[w] || w.slice(3) + ' 日平均成交额'}
              </span>
            ))}
          </div>
          <a href="https://arxiv.org/abs/1601.00991" target="_blank" rel="noreferrer">
            101 Formulaic Alphas · 附录 A <ArrowUpRight size={14} />
          </a>
        </details>
        {pic?.missing.length > 0 && (
          <p className="notice">本地日线缺少{pic.missing.join('、')}，此项仅展示教学示例。</p>
        )}
        <div className="row spread end">
          <div className="row">
            <button disabled={i === 1} onClick={() => choose(i - 1)}>
              上一项
            </button>
            <button disabled={i === 101} onClick={() => choose(i + 1)}>
              下一项
            </button>
          </div>
          <button
            className="primary"
            disabled={!pic || !!pic.missing.length}
            onClick={() => {
              go(i)
              close()
            }}
          >
            带入实验室 <ArrowRight />
          </button>
        </div>
      </div>
    </Modal>
  )
}

function Library({ previews, choose, goLab }) {
  const [q, query] = useState(''),
    [group, filter] = useState(-1),
    [fav, only] = useState(false),
    [page, setPage] = useState(1)
  const [saved, save] = useState(() => JSON.parse(localStorage.favorites || '[]'))
  function toggle(i) {
    const next = saved.includes(i) ? saved.filter((n) => n !== i) : [...saved, i]
    save(next)
    localStorage.favorites = JSON.stringify(next)
  }
  const hits = q.trim() === '成交量' ? [] : parsePhrase(q)
  const key = q
    .trim()
    .toLowerCase()
    .replace(/^alpha\s*#?\s*/, '')
  const filtered = lessons.filter(
    (x) =>
      (!fav || saved.includes(x.i)) &&
      (group < 0 || group === x.group) &&
      (hits.length
        ? hits.some((h) => h.related.includes(x.i))
        : /^\d+$/.test(key)
          ? x.i === +key
          : [x.title, x.desc, guides[x.i - 1].question, groups[x.group], x.formula]
              .join(' ')
              .toLowerCase()
              .includes(key) || !key),
  )
  const count = Math.max(1, Math.ceil(filtered.length / 12)),
    current = Math.min(page, count)
  const flip = (n) => {
    setPage(n)
    window.scrollTo(0, 0)
  }
  return (
    <>
      <div className="hero">
        <Art />
        <div className="heroContent">
          <div className="eyebrow">
            <Layers /> FACTOR LIBRARY
          </div>
          <h1>
            Alpha 101 <span>因子图鉴</span>
          </h1>
          <p>从价格、成交量到市场行为，逐个读懂 101 个量化因子。</p>
          <label className="search">
            <Search />
            <input
              placeholder="搜索因子编号、名称，或输入「超跌」「炸板」"
              aria-label="搜索因子"
              value={q}
              onChange={(e) => {
                query(e.target.value)
                setPage(1)
              }}
            />
            {q && (
              <button className="plain" onClick={() => query('')} aria-label="清空">
                <X />
              </button>
            )}
          </label>
        </div>
      </div>
      <div className="toolbar row spread">
        <div className="row filters">
          {['全部', ...groups].map((name, j) => (
            <button
              key={name}
              className={j === group + 1 ? 'active' : ''}
              onClick={() => {
                filter(j - 1)
                setPage(1)
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className={fav ? 'active' : ''}
          onClick={() => {
            only(!fav)
            setPage(1)
          }}
        >
          <Bookmark fill={fav ? 'currentColor' : 'none'} />
          我的收藏 {saved.length || ''}
        </button>
      </div>
      {hits.length > 0 && (
        <div className="notice row spread">
          以下为相关概念，口语条件有单独的计算方法。
          <button onClick={() => goLab(q)}>
            解析「{hits[0].title}」<ArrowRight />
          </button>
        </div>
      )}
      <div className="row spread caption">
        <span>
          共 <b>{filtered.length}</b> 个因子
        </span>
        <span>小图用虚构行情演示每日分数</span>
      </div>
      <section className="grid cards">
        {filtered.slice((current - 1) * 12, current * 12).map((x) => (
          <article key={x.i} className={'panel card tone t' + x.group}>
            <div className="row spread">
              <div className="row">
                <strong>Alpha #{num(x.i)}</strong>
                <span className="tag">{groups[x.group]}</span>
              </div>
              <button
                className={'icon save ' + (saved.includes(x.i) ? 'selected' : '')}
                aria-label={(saved.includes(x.i) ? '取消收藏' : '收藏') + num(x.i)}
                onClick={() => toggle(x.i)}
              >
                <Bookmark fill={saved.includes(x.i) ? 'currentColor' : 'none'} />
              </button>
            </div>
            <h3>
              <button className="plain cardTitle" onClick={() => choose(x.i)}>
                {x.title}
              </button>
            </h3>
            <p>{guides[x.i - 1].question}</p>
            <div className="foot row spread">
              {previews[x.i - 1] ? (
                <Spark line={previews[x.i - 1].line} />
              ) : (
                <span className="sub">计算示例中…</span>
              )}
              <span>
                查看详情 <ChevronRight size={15} />
              </span>
            </div>
          </article>
        ))}
      </section>
      {!filtered.length && (
        <div className="empty panel">
          {fav ? '当前条件下没有收藏的因子。' : '没有匹配的因子，请尝试编号或其他关键词。'}
          <button
            onClick={() => {
              only(false)
              filter(-1)
              query('')
            }}
          >
            查看全部
          </button>
        </div>
      )}
      {count > 1 && (
        <div className="pager row">
          <button aria-label="第一页" disabled={current === 1} onClick={() => flip(1)}>
            <ChevronsLeft />
          </button>
          <button disabled={current === 1} onClick={() => flip(current - 1)}>
            <ChevronLeft />
            上一页
          </button>
          {current} / {count}
          <button disabled={current === count} onClick={() => flip(current + 1)}>
            下一页
            <ChevronRight />
          </button>
          <button aria-label="最后页" disabled={current === count} onClick={() => flip(count)}>
            <ChevronsRight />
          </button>
        </div>
      )}
    </>
  )
}

function App() {
  const [page, setPage] = useState(location.hash.slice(1) || 'library')
  const [previews, show] = useState([]),
    [catalog, setCatalog] = useState({ samples: [], missing: [] }),
    [err, error] = useState('')
  const [detail, choose] = useState(null),
    [help, tips] = useState(false),
    [cfg, setCfg] = useState(defaults),
    [phrase, say] = useState('超卖'),
    [single, setSingle] = useState(false)
  useEffect(() => {
    const sync = () => {
      setPage(location.hash.slice(1) || 'library')
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', sync)
    api('previews')
      .then(show)
      .catch(() => error('示例暂时不可用，请重新启动本地服务。'))
    api('catalog')
      .then((c) => {
        setCatalog(c)
        const s = c.samples[0]
        if (s) setCfg((old) => ({ ...old, code: s.code, begin: s.begin, finish: s.finish }))
      })
      .catch(() => error('未能读取本地样本，请检查日线目录。'))
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  function go(p) {
    location.hash = p
    window.scrollTo(0, 0)
  }
  function goLab(q) {
    setSingle(true)
    const alpha = typeof q === 'number',
      item = alpha ? { key: 'alpha' + q, side: 'ge', threshold: 0 } : parsePhrase(q)[0]
    say(alpha ? 'Alpha #' + num(q) : q)
    if (item)
      setCfg((old) => ({
        ...old,
        key: item.key,
        side: item.side,
        threshold: item.threshold,
        days: item.days || 14,
      }))
    go('lab')
  }
  const props = { catalog, cfg, setCfg, phrase, say, go, goLab, choose }
  return (
    <>
      <Coach page={page} title={pages.find((p) => p[0] === page)?.[1] || '量化工坊'} detail={detail} />
      <header>
        <div className="wrap top">
          <a href="#library" className="brand">
            <span className="logo">
              <svg viewBox="0 0 36 36">
                <path
                  d="M5 22 14 9l7 10 8-11M6 29l8-11 7 10 9-13"
                  stroke="white"
                  fill="none"
                  strokeWidth="3.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            量化工坊
          </a>
          <nav>
            {pages.map(([id, name, Icon]) => (
              <a href={'#' + id} className={page === id ? 'current' : ''} key={id}>
                <Icon />
                {name}
              </a>
            ))}
          </nav>
          <div className="row actions">
            <button className="plain status" onClick={() => tips(true)}>
              <i />
              本地工作区
            </button>
            <button className="icon" aria-label="使用说明" onClick={() => tips(true)}>
              <CircleHelp />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        {err && <p className="notice">{err}</p>}
        <div hidden={page !== 'library'}>
          <Library {...props} previews={previews} />
        </div>
        <div hidden={page !== 'lab'}>
          <Lab {...props} single={single} setSingle={setSingle} active={page === 'lab'} />
        </div>
        <div hidden={page !== 'test'}>
          <Test {...props} active={page === 'test'} />
        </div>
        <div hidden={page !== 'trend'}>
          <Trend catalog={catalog} active={page === 'trend'} />
        </div>
        {page === 'review' && <Review />}
        <div hidden={page !== 'news'}>
          <News active={page === 'news'} />
        </div>
      </main>
      {detail && (
        <Detail
          key={detail}
          item={lessons[detail - 1]}
          previews={previews}
          choose={choose}
          go={goLab}
          close={() => choose(null)}
        />
      )}
      {help && (
        <Modal close={() => tips(false)}>
          <h2>使用量化工坊</h2>
          <p>
            先从图鉴读一个因子，或在实验室输入「近 5 日超跌
            8%」。检查参数后，在历史回测中查看每次事件的日期与统计。
          </p>
          <h3>
            <Database /> 本地数据
          </h3>
          <p>
            已接入 {catalog.samples.length} 组日线。{catalog.missing.filter((x) => !x.length).length}{' '}
            个公式所需字段齐全，部分样本的历史长度或横截面仍可能不足。个股与指数图按需读取公开行情。
          </p>
          <p>
            市场复盘读取 Fupan 已保存的快照。每日简报生成时向 DeepSeek
            发送公开材料短摘。实时快讯用本地词表解读，手动分析的内容保留在本机。 点击「问助手」或按 Alt + Q
            打开问答，发送时才将问题、附带材料和最近 4 轮文字交给
            DeepSeek。所有示例用于学习，结果不构成投资建议。
          </p>
          <p>
            公式依据{' '}
            <a target="_blank" rel="noreferrer" href="https://arxiv.org/abs/1601.00991">
              101 Formulaic Alphas
            </a>
            ，** 表示乘方，窗口天数向下取整，排名用百分位。
          </p>
          <button className="primary" onClick={() => tips(false)}>
            <Check />
            知道了
          </button>
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
