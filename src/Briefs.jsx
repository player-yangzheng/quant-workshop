import React, { useState, useEffect, useRef } from 'react'
import { BookOpenText, Clock3, FileText, Sparkles, ArrowUpRight } from 'lucide-react'
import { api } from './core'
import './briefs.css'

const categories = ['全部', '公开快讯', '研报标题', '传闻待核实', '澄清或否认']
const dateInput = (stamp) => stamp.replace(' ', 'T')
const when = (input) => input.replace('T', ' ') + (input.length === 16 ? ':00' : '')
// Convert the instant 72 hours ago to a Beijing wall time for the archive.
const threeDaysAgo = () => new Date(Date.now() - (72 - 8) * 3600000).toISOString().slice(0, 19)
const themes = [
  ['人工智能', /人工智能|大模型|算力|机器人|\bAI\b/i],
  ['半导体', /芯片|晶圆|半导体|光刻|存储器/],
  ['能源', /能源|光伏|原油|电池|储能|电力|煤炭|石油/],
  ['宏观政策', /央行|财政部|宏观|利率|国常会|发改委|货币政策/],
  ['汽车出行', /汽车|电动车|智能驾驶|乘用车/],
  ['消费', /零售|餐饮|消费|电商|食品|免税/],
  ['医药健康', /药品|新药|医药|医疗|医保/],
  ['地产', /地产|购房|楼市|住房|土地出让/],
  ['有色金属', /有色|铜价|白银价|金价|黄金|稀土|铝价/],
  ['通信', /卫星|通信|光模块|光纤|5G|6G/],
]

function Evidence({ brief }) {
  const [selection, select] = useState({ name: '全部', rows: brief.items })
  const [expanded, expand] = useState(false)
  const dest = useRef()
  const [query, search] = useState('')
  const needle = query.trim().toLowerCase()
  const filtered = selection.rows.filter((item) =>
    [item.text, ...item.links.flatMap((l) => [l.source, l.org])].some((t) =>
      t?.toLowerCase().includes(needle),
    ),
  )
  function choose(name, rows, jump = false) {
    select({ name, rows })
    expand(false)
    if (jump) {
      search('')
      dest.current?.focus()
    }
  }
  const topics = themes
    .map(([name, re]) => ({ name, rows: brief.items.filter((r) => re.test(r.text)) }))
    .filter((t) => t.rows.length)
    .sort((a, b) => b.rows.length - a.rows.length)
  return (
    <>
      <div className="briefColumns">
        <section className="panel briefReading">
          <div className="row spread wrapLine">
            <h2>
              <Sparkles />
              本期提要
            </h2>
            <small>{brief.groups.length ? 'DeepSeek 整理 · 请核对原文' : '本地整理'}</small>
          </div>
          {!brief.groups.length && (
            <p className="briefFallback">{brief.model}。已保留原材料、主题计数和措辞标记。</p>
          )}
          {brief.groups.map((g, i) => {
            const refs = g.refs.map((id) => brief.items[id - 1])
            const sources = new Set(refs.flatMap((r) => r.links.map((l) => l.org || l.source)))
            const status = refs.some((r) => r.label === '传闻待核实')
              ? '传闻待核实'
              : refs.some((r) => r.label === '澄清或否认')
                ? '含澄清材料'
                : refs.every((r) => r.label === '研报标题')
                  ? '仅见研报标题'
                  : sources.size === 1
                    ? '单一来源'
                    : '多处提及'
            return (
              <article key={i}>
                <div className="row wrapLine">
                  <span className="briefNum">0{i + 1}</span>
                  <h3>{g.topic}</h3>
                  <span className={status === '传闻待核实' ? 'briefCaution' : 'tag'}>{status}</span>
                </div>
                <p>{g.summary}</p>
                <button className="plain" onClick={() => choose(g.topic, refs, true)}>
                  查看 {refs.length} 条材料 · {sources.size} 个来源 <ArrowUpRight />
                </button>
              </article>
            )
          })}
        </section>
        <aside>
          <section className="panel">
            <h2>
              <BookOpenText />
              本批高频主题
            </h2>
            <p>按关键词统计去重条数，同一材料可涉及多个主题。</p>
            {topics.map(({ name, rows }) => (
              <button key={name} className="briefBar" onClick={() => choose(name, rows, true)}>
                {name}
                <span>
                  <i style={{ width: (rows.length / topics[0].rows.length) * 100 + '%' }} />
                </span>
                <strong>{rows.length}</strong>
              </button>
            ))}
            {!topics.length && <p>本批没有匹配到预设主题。</p>}
          </section>
          <section className="panel">
            <h2>采集记录</h2>
            {brief.status.map((s) => (
              <div className="row spread briefSource" key={s.name}>
                <span>{s.name}</span>
                <b>{s.count ? s.count + ' 条' : s.state}</b>
              </div>
            ))}
            <p>
              快讯取最近 24
              小时内的最新一批，研报只读近一周的标题。多处转载可能来自同一信源。提及次数不代表可信度。
            </p>
          </section>
        </aside>
      </div>
      <section className="panel briefMaterials">
        <h2 ref={dest} tabIndex={-1}>
          <FileText />
          材料库 · {selection.name}（{filtered.length}）
        </h2>
        <div className="row chips wrapLine">
          {categories.map((name) => {
            const rows = brief.items.filter((r) => name === '全部' || r.label === name)
            return (
              <button
                key={name}
                aria-pressed={selection.name === name}
                className={selection.name === name ? 'active' : ''}
                onClick={() => choose(name, rows)}
              >
                {name} {rows.length}
              </button>
            )
          })}
        </div>
        <input
          type="search"
          className="briefSearch"
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="在所选材料中搜原文、机构或来源"
          aria-label="筛选材料"
        />
        {!filtered.length && <p>本批没有匹配材料。措辞标注由本地词表生成，可能漏判。</p>}
        {filtered.slice(0, expanded ? undefined : 8).map((item) => (
          <article key={item.id}>
            <div className="row wrapLine">
              <span className={item.label === '传闻待核实' ? 'briefCaution' : 'tag'}>{item.label}</span>
              <small>
                #{item.id} {item.links.length > 1 ? ' · 重复文案已合并' : ''}
              </small>
            </div>
            <p>{item.text}</p>
            {needle && (
              <small>
                {item.text.toLowerCase().includes(needle) ? '正文或标题命中' : '仅来源名称命中'} ·
                尚需核对原文
              </small>
            )}
            {item.links.map((l, i) => (
              <div key={i} className="row wrapLine briefLink">
                <a href={l.url} target="_blank" rel="noreferrer">
                  {l.org || l.source}
                  {l.org ? ' · 东方财富' : ''}
                  {l.source === '新浪财经' ? ' · 滚动页' : ''} ↗
                </a>
                <span>
                  {l.time.length === 10 ? '仅发布日期' : '发布'} {l.time}
                </span>
                <span>本批采集 {l.seen}</span>
              </div>
            ))}
          </article>
        ))}
        {filtered.length > 8 && (
          <button onClick={() => expand(!expanded)}>
            {expanded ? '收起' : '显示全部 ' + filtered.length + ' 条'}
          </button>
        )}
      </section>
    </>
  )
}

export function Briefs({ active }) {
  const [data, set] = useState(null),
    [history, list] = useState([]),
    [until, cut] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState('')
  const seq = useRef(0)
  async function load(at = '', generate = false) {
    const n = ++seq.current
    wait(generate ? '生成中…' : '读取中…')
    fail('')
    try {
      const result = await api(
        'briefs' + (at ? '?until=' + encodeURIComponent(when(at)) : ''),
        generate ? {} : undefined,
      )
      if (n !== seq.current) return
      if (!at) list(result.history)
      set({ ...result, at })
      cut(at)
    } catch (err) {
      if (n === seq.current) fail(err.message)
    } finally {
      if (n === seq.current) wait('')
    }
  }
  useEffect(() => {
    if (!active) return
    if (!data && !busy && !error) load()
    const timer = setInterval(() => {
      if (!document.hidden && !busy && !until && !data?.at && !error) load()
    }, 60000)
    return () => clearInterval(timer)
  }, [active, busy, until, data, error])
  const b = data?.brief
  const prefs = data?.settings
  async function change(patch) {
    wait('保存中…')
    fail('')
    try {
      const updated = await api('briefs/settings', { enabled: prefs.enabled, retain: prefs.retain, ...patch })
      set((old) => ({ ...old, settings: updated }))
    } catch (ex) {
      fail(ex.message)
    } finally {
      wait('')
    }
  }
  return (
    <div className="briefDesk">
      <section className="panel briefTools">
        <div className="row spread wrapLine">
          <div>
            <h2>
              <Clock3 />
              {b ? b.finished : '每日简报'}{' '}
              {b && (
                <span className="tag">
                  {b.scheduled ? '定时' : '手动'} · {b.retained === false ? '仅在内存' : '已归档'}
                </span>
              )}
            </h2>
            <p>工坊服务运行时可关掉网页。生成简报会将公开标题和短摘交给 DeepSeek，按用量计费。</p>
            {prefs && (
              <div className="briefPrefs row wrapLine">
                <select
                  value={prefs.enabled ? 'on' : 'off'}
                  aria-label="采集方式"
                  disabled={!!busy}
                  onChange={(e) => change({ enabled: e.target.value === 'on' })}
                >
                  <option value="on">每天 15:30 自动采集</option>
                  <option value="off">仅手动采集</option>
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.retain}
                    disabled={!!busy}
                    onChange={(e) => change({ retain: e.target.checked })}
                  />
                  后续简报存入历史档案
                </label>
                <small>{prefs.retain ? '可按截点回看' : '只保留最新一份，停服后清空'}</small>
              </div>
            )}
            {prefs?.error && <p className="briefCaution">{prefs.error}</p>}
            {!data?.at && prefs?.last && (!b || prefs.last > b.finished) && (
              <p>上次临时简报已随服务退出清空。当前仅显示已有档案。</p>
            )}
          </div>
          <button className="primary" disabled={!!busy} onClick={() => load('', true)}>
            <Sparkles />
            {busy || (data?.at ? '生成最新简报' : '生成本期简报')}
          </button>
        </div>
        <form
          className="row wrapLine"
          onSubmit={(e) => {
            e.preventDefault()
            load(until)
          }}
        >
          <select
            aria-label="选择已完成简报"
            value={data?.at && history.includes(when(data.at)) ? when(data.at) : ''}
            disabled={!!busy}
            onChange={(e) => load(dateInput(e.target.value))}
          >
            <option value="">选择历史简报</option>
            {history.map((h) => (
              <option value={h} key={h}>
                {h}
              </option>
            ))}
          </select>
          <label>
            截至{' '}
            <input
              aria-label="回看截至时间"
              required
              type="datetime-local"
              step="1"
              value={until}
              onChange={(e) => cut(e.target.value)}
            />
          </label>
          <button disabled={!!busy}>按此回看</button>
          <button type="button" disabled={!!busy} onClick={() => load(threeDaysAgo())}>
            三天前
          </button>
          <button type="button" disabled={!!busy} onClick={() => load()}>
            回到最新
          </button>
        </form>
        {error && (
          <p role="alert" className="briefCaution">
            {error}
          </p>
        )}
        {data?.at && <p>只显示 {when(data.at)} 及此前最后一份已完成的档案。不会抓取新材料或重新调用模型。</p>}
      </section>
      {b ? (
        <Evidence key={b.finished} brief={b} />
      ) : (
        data && (
          <section className="panel briefEmpty">
            <BookOpenText />
            <h2>{data.at ? '这个时间之前没有简报' : '还没有本地简报'}</h2>
            <p>
              {data.at
                ? '当时没有存档，无法还原当时的消息。'
                : '可以手动生成第一份，或切换到实时快讯查看消息。'}
            </p>
          </section>
        )
      )}
    </div>
  )
}
