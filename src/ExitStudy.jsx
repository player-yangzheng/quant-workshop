import React, { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { api } from './core'
import './exitStudy.css'

const pct = (n) => (n == null ? '—' : n + '%')
const labels = ['原均线', '2 日减半', '2 日全退', '3 日减半', '3 日全退', '自进化']
function Cutoff({ snapshot, data }) {
  if (!snapshot) return null
  if (data.stale) return <p className="trendWarn">行情过旧，暂不判断当前仓位。</p>
  const blocked = data.evidence.some((e) => e.effect === '风险拦截')
  const forceExit = blocked && data.exitReason.startsWith('公告与快讯')
  return (
    <section className="exitCutoff">
      <h3>{data.finish} 收盘 · 不同仓位下的判断</h3>
      <p>
        此前 3 日 {pct(snapshot.before)}，近 {snapshot.days} 日 {pct(snapshot.now)}，收盘振幅{' '}
        {pct(snapshot.band)}。{snapshot.fading ? '上涨动能已减弱。' : '尚未满足动能衰减条件。'}
      </p>
      <div>
        {snapshot.actions.map(({ title, action, reason }, i) => {
          if (forceExit && i < 2) {
            action = '清仓'
            reason = data.exitReason
          } else if (blocked && ['加回', '买入'].includes(action)) {
            action = '暂缓买入'
            reason = '公告标题触发风险拦截，请先核对正文'
          }
          return (
            <article key={title}>
              <small>{title}</small>
              <b>{action}</b>
              <p>{reason}</p>
            </article>
          )
        })}
      </div>
      <p>按所选规则分别推演，假设没有待成交订单。上方原均线结论供对照。历史统计未模拟公告拦截。</p>
    </section>
  )
}

export function ExitStudy({ data, session, options, selection, select, report, save }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  async function run() {
    if (busy) return
    wait(true)
    fail('')
    try {
      const next = await api('evolve', { id: session })
      save(next)
      if (next.chosen) select(5)
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  const current = options[selection]
  const s = current.stats
  return (
    <div className="exitStudy">
      <div className="row spread wrapLine">
        <h3>同一段行情，换个卖法</h3>
        <button className="primary" onClick={run} disabled={busy || !!report?.rounds?.length}>
          <Sparkles />
          {busy ? '正在提出规则、回测和修订…' : report?.rounds?.length ? '已评估候选方案' : 'DeepSeek 自进化'}
        </button>
      </div>
      <p>
        点选方案同步下方曲线和逐笔记录。自进化最多调用两次
        DeepSeek，按用量计费，仅发送匿名训练统计与规则反馈。
      </p>
      {(error || report?.warning) && (
        <p className="trendWarn" role="alert">
          {error || report.warning}
        </p>
      )}
      <div className="trendTable">
        <table>
          <thead>
            <tr>
              {['退出方案', '盈利 / 结束', '含浮动收益', '最大回撤', '卖后 5 日上涨', '卖后平均涨跌'].map(
                (t) => (
                  <th key={t}>{t}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {options.map(({ stats: r }, i) => (
              <tr className={i === selection ? 'exitCurrent' : ''} key={i} onClick={() => select(i)}>
                <td>
                  <button type="button" className="plain" aria-pressed={selection === i}>
                    {labels[i]}
                  </button>
                </td>
                <td>
                  {r.wins} / {r.count}
                </td>
                <td>{pct(r.ending)}</td>
                <td>{pct(r.draw)}</td>
                <td>{r.afterCount ? r.afterUp + ' / ' + r.afterCount : '—'}</td>
                <td>{pct(r.afterMean)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="exitNow">
        <b>{current.label}</b>
        <p>
          模拟期末 · {s.state}　{(s.next === '无待执行信号' ? '' : '下一开盘 · ') + s.next}
        </p>
        <p>
          已完成 {s.count} 笔。卖出或减仓后有完整五日记录的 {s.afterCount} 次中，{s.afterUp}{' '}
          次第五日收盘价更高。这里只用来回看，未提前用于当天判断。
        </p>
      </div>
      <Cutoff data={data} snapshot={current.cutoff} />
      <details>
        <summary>动能、横盘和等待新信号如何判断？</summary>
        <p>
          原规则按上方均线条件判断。其余方案首次入场条件与原规则相同。此前 3 天累计上涨至少 1%，最近 2 或 3
          天日均涨幅降到此前的一半以下或转负，同时这几天最高收盘价比最低收盘价高出不超过设定比例，才算动能衰减后横盘。四个固定方案用
          2% 上限。
        </p>
        <p>
          减半后收盘低于 10 日线则退出剩余仓位。非原始方案连续两日低于 20
          日线也会清仓。减仓或清仓后，收盘需高于 20 日线、开盘和前收盘，且突破前 3 日最高价，或从 5
          日线下方重新站上并达到前 5 日均量，才会加回或重新进场。
        </p>
        <p>
          各方案持仓期不同，后续买点可能错开。减半按剩余股数和成本的一半成交，加回只使用可用现金，卖出按对应成本扣费。已实现收益只计算完全平仓的交易，含浮动收益用最后收盘价计算，未扣未来可能发生的费用。上方个股判断仍为原规则，实验不会自动替换它。反复修改规则再查看同一段历史，会使验证结果偏乐观。
        </p>
      </details>
      {report && (
        <div className="exitReport">
          <h3>训练反馈与修订</h3>
          <p>
            首轮根据原均线结果提出组合，第二轮再看首轮反馈。每轮至多三组。训练完成至少 5
            笔，期末收益减最大回撤须高于原规则 {report.baseline}{' '}
            分才有资格入选。留出段只计算最终胜出方案。重复查看或调整同一留出段会降低验证独立性。
          </p>
          {!report.chosen && <p className="trendWarn">这轮没有可替换原规则的方案，保留原规则对照。</p>}
          {report.rounds.map((r, i) => (
            <article key={i}>
              <b>
                第 {r.version} 轮 · {r.verdict}
              </b>
              　{r.label}
              <p>
                训练完成 {r.training.count} 笔　含浮动收益 {pct(r.training.ending)}　回撤{' '}
                {pct(r.training.draw)}　评分 {r.score}　卖后 5 日上涨 {r.training.afterUp} /{' '}
                {r.training.afterCount} 次
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}

export function Timeline({ stats }) {
  return (
    <details className="exitLog">
      <summary>每次买入、减仓和退出 · {stats.events.length} 次成交</summary>
      <div className="trendTable">
        <table>
          <thead>
            <tr>
              {['信号日', '开盘成交日', '动作', '成交后', '价格', '触发原因', '卖后 5 日'].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stats.events.map((t) => (
              <tr key={t.day}>
                <td>{t.signal}</td>
                <td>{t.day}</td>
                <td>{t.action}</td>
                <td>{t.position}</td>
                <td>{t.price}</td>
                <td>{t.reason}</td>
                <td>{pct(t.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
