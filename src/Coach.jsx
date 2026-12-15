import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUp,
  ChartCandlestick,
  Check,
  ChevronRight,
  Copy,
  ImagePlus,
  MessageSquarePlus,
  PanelRightClose,
  ScanText,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import { ask, compress, summary } from './chat'
import './coach.css'

const prompts = {
  library: ['怎么读一张因子卡片？', '用生活例子解释什么是因子'],
  lab: ['如何区分观察条件和研究结果？', '观察窗口和阈值有什么区别？'],
  test: ['为什么观察日和买入日不同？', '用 100 元解释净收益率和回撤'],
  review: ['K 线的上下影线代表什么？', '情绪分和封板率如何区分？'],
  trend: ['训练和样本外有什么区别？', '为什么胜率高也可能亏损？'],
  news: ['如何区分快讯里的事实和推测？', '怎么理解同比和环比？'],
}
function CopyAnswer({ text }) {
  const [copied, set] = useState(false)
  return (
    <button
      className="plain"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
        } catch {
          set('error')
          return
        }
        set(true)
        setTimeout(() => set(false), 1600)
      }}
    >
      {copied === true ? <Check /> : <Copy />}
      {copied === 'error' ? '请选中文字复制' : copied ? '已复制' : '复制'}
    </button>
  )
}
function selected() {
  const selection = window.getSelection()
  const el = selection?.anchorNode?.parentElement
  return el?.closest('main,dialog') && !el.closest('.coach,textarea,input,.manualNews')
    ? selection.toString().trim().slice(0, 800)
    : ''
}

export function Coach({ page, title, detail }) {
  const [modal, host] = useState(null)
  const [open, setOpen] = useState(false),
    [draft, write] = useState(''),
    [image, attach] = useState(''),
    [quote, cite] = useState('')
  const [turns, setTurns] = useState([]),
    [pending, show] = useState(null),
    [error, warn] = useState('')
  const [include, share] = useState(true),
    [preview, expand] = useState(false),
    [context, setContext] = useState(''),
    [chart, setChart] = useState(null)
  const [loading, prepare] = useState(false)
  const input = useRef(),
    file = useRef(),
    thread = useRef(),
    request = useRef()
  const name = detail ? 'Alpha #' + String(detail).padStart(3, '0') : title
  const choices = detail
    ? ['这个因子到底在看什么？', '用一组简单的数字算给我看']
    : prompts[page] || prompts.library
  function toggle() {
    if (!open && !request.current) cite(selected() || quote)
    setOpen(!open)
  }
  useEffect(() => {
    const sync = () => host(document.querySelector('dialog[open]'))
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.querySelector('#root'), {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    })
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const key = (e) => {
      if (e.altKey && e.code === 'KeyQ' && !e.repeat) {
        e.preventDefault()
        toggle()
      }
      if (open && e.key === 'Escape' && !e.isComposing) {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open, quote])
  useEffect(() => {
    if (!open) return
    const work = modal?.querySelector('.inside') || document.querySelector('main')
    function refresh() {
      setContext(summary(page, name, modal))
      setChart(
        !modal && ['test', 'review'].includes(page)
          ? [...work.querySelectorAll('.chartCanvas canvas')].find((el) => el.getClientRects().length)
          : null,
      )
    }
    let timer
    const schedule = () => {
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          refresh()
        }, 150)
    }
    refresh()
    const observer = new MutationObserver(schedule)
    observer.observe(work, { subtree: true, childList: true, characterData: true, attributeFilter: ['open'] })
    window.addEventListener('scroll', schedule, true)
    const select = () => {
      const text = selected()
      if (text && !request.current) cite(text)
    }
    document.addEventListener('mouseup', select)
    input.current?.focus({ preventScroll: true })
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      window.removeEventListener('scroll', schedule, true)
      document.removeEventListener('mouseup', select)
    }
  }, [open, modal, page, name])
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight
  }, [open, turns, pending, modal])
  async function add(source) {
    if (!source || loading || pending) return
    prepare(true)
    warn('')
    try {
      attach(await compress(source))
      input.current?.focus()
    } catch (e) {
      warn(e.name === 'Error' ? e.message : '无法读取这张图，请重新截图。')
    } finally {
      prepare(false)
    }
  }
  async function send(e) {
    e.preventDefault()
    if (request.current || loading || (!draft.trim() && !image && !quote)) return
    const question =
      draft.trim() || (image ? '请用白话解释这张截图中的知识点。' : '请用白话解释这段引用，举个例子。')
    const material = [include ? summary(page, name, modal) : '', quote ? '引用：' + quote : '']
      .filter(Boolean)
      .join('\n')
    const history = turns.slice(-4).map((t) => ({ question: t.question, answer: t.answer.slice(0, 2400) }))
    const controller = new AbortController()
    request.current = controller
    const turn = { question, answer: '', image, quote, source: include ? name : '' }
    warn('')
    expand(false)
    show(turn)
    let answer = ''
    try {
      await ask({ question, context: material, history, image }, controller.signal, (text) => {
        answer += text
        show({ ...turn, answer })
      })
      setTurns((previous) =>
        [...previous.map((t) => ({ ...t, image: t.image ? true : false })), { ...turn, answer }].slice(-30),
      )
      write('')
      attach('')
      cite('')
    } catch (e) {
      warn(
        controller.signal.aborted
          ? '已停止，问题和附件已保留。'
          : e instanceof TypeError
            ? '无法连接工坊，请检查本地服务。'
            : e.message,
      )
    } finally {
      request.current = null
      show(null)
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    }
  }

  return createPortal(
    open ? (
      <aside
        className="coach"
        aria-label="工坊问答"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          add(e.dataTransfer.files[0])
        }}
        onPaste={(e) => {
          const item = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
          if (item) {
            e.preventDefault()
            add(item)
          }
        }}
      >
        <div className="coachHead">
          <Sparkles />
          <strong>工坊问答</strong>
          <small>DeepSeek</small>
          <button
            className="icon"
            aria-label="新对话"
            title="新对话"
            disabled={!!pending || loading}
            onClick={() => {
              setTurns([])
              write('')
              attach('')
              cite('')
              warn('')
              expand(false)
              input.current.focus()
            }}
          >
            <MessageSquarePlus />
          </button>
          <button className="icon" aria-label="收起问答" title="收起问答 · Alt + Q" onClick={toggle}>
            <PanelRightClose />
          </button>
        </div>
        <div className="coachThread" ref={thread} role="log" aria-label="问答记录">
          {!turns.length && !pending && (
            <div className="coachIntro">
              <span>
                <Sparkles />
              </span>
              <h2>哪里没看懂？</h2>
              <p>选中页面上的一段话，或用 Win + Shift + S 截图，再到这里按 Ctrl + V。只发截图也可以。</p>
              {choices.map((q) => (
                <button
                  key={q}
                  onClick={() => {
                    write(q)
                    input.current.focus()
                  }}
                >
                  {q}
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {[...turns, ...(pending ? [pending] : [])].map((turn, i) => (
            <article key={i} className="exchange">
              <div className="myQuestion">
                {turn.source && <small>{turn.source}</small>}
                {turn.quote && <blockquote>{turn.quote}</blockquote>}
                {typeof turn.image === 'string' && <img alt="已发截图" src={turn.image} />}
                {turn.image === true && <small>已附截图</small>}
                {turn.question}
              </div>
              <div className="coachAnswer">
                <div>
                  <Sparkles />
                  工坊助手
                </div>
                <div className="answerText">{turn.answer || '正在阅读…'}</div>
                {turn !== pending && <CopyAnswer text={turn.answer} />}
              </div>
            </article>
          ))}
        </div>
        <form className="coachFoot" onSubmit={send}>
          {error && <div role="alert">{error}</div>}
          {!pending && (
            <>
              <div className="contextLine">
                <label>
                  <input
                    type="checkbox"
                    checked={include}
                    onChange={(e) => {
                      share(e.target.checked)
                      expand(false)
                    }}
                  />
                  附上本页
                </label>
                <button
                  type="button"
                  className="plain"
                  disabled={!include}
                  aria-expanded={preview}
                  onClick={() => expand(!preview)}
                >
                  {name} · {preview ? '收起' : '预览'}
                  <ChevronRight />
                </button>
              </div>
              {preview && <div className="chatPreview">{context}</div>}
              {quote && (
                <div className="quoteText">
                  <ScanText />
                  <span>{quote}</span>
                  <button type="button" className="icon" aria-label="移除引用" onClick={() => cite('')}>
                    <X />
                  </button>
                </div>
              )}
              {image && (
                <div className="imagePreview">
                  <img alt="待发送截图" src={image} />
                  <button type="button" className="icon" aria-label="移除截图" onClick={() => attach('')}>
                    <X />
                  </button>
                </div>
              )}
            </>
          )}
          <div className="composer">
            <textarea
              ref={input}
              aria-label="问工坊助手"
              rows={2}
              value={pending ? '' : draft}
              maxLength={2000}
              disabled={!!pending}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  e.currentTarget.form.requestSubmit()
                }
              }}
              placeholder={pending ? '正在回答…' : loading ? '正在处理图片…' : '输入问题，或粘贴截图…'}
            />
            <div>
              <input
                type="file"
                hidden
                accept="image/jpeg,image/png,image/webp"
                ref={file}
                onChange={(e) => {
                  add(e.target.files[0])
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                className="plain"
                disabled={!!pending || loading}
                onClick={() => file.current.click()}
              >
                <ImagePlus />
                图片
              </button>
              {chart && (
                <button
                  type="button"
                  className="plain"
                  disabled={!!pending || loading}
                  onClick={() => add(chart)}
                >
                  <ChartCandlestick />
                  截取图表
                </button>
              )}
              {pending ? (
                <button
                  key="stop"
                  type="button"
                  className="sendChat"
                  aria-label="停止回答"
                  onClick={(event) => {
                    event.preventDefault()
                    request.current?.abort()
                  }}
                >
                  <Square fill="currentColor" />
                </button>
              ) : (
                <button
                  key="send"
                  type="submit"
                  className="sendChat"
                  aria-label="发送"
                  disabled={loading || (!draft.trim() && !image && !quote)}
                >
                  <ArrowUp />
                </button>
              )}
            </div>
          </div>
          <small>
            发送给 DeepSeek 的内容包括问题、所附材料和最近 4 轮文字。按量计费，仅供学习，请核对回答。
          </small>
        </form>
      </aside>
    ) : (
      <button
        className="coachLauncher"
        title="工坊问答 · Alt + Q"
        aria-label="打开工坊问答"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
      >
        <Sparkles />
        问助手
      </button>
    ),
    modal || document.body,
  )
}
