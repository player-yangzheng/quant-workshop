export const conditions = [
  [
    'break',
    '炸板',
    '炸板|开板|封不住|冲板回落|涨停回落',
    '最高价触及估算涨停价，收盘低于该价。',
    5,
    1,
    'ge',
    [53, 101, 60],
  ],
  [
    'seal',
    '封停',
    '封停|封板|封死|涨停',
    '收盘仍在估算涨停价附近。日线无法识别盘中反复开板。',
    5,
    1,
    'ge',
    [101, 54, 53],
  ],
  [
    'over',
    '超买',
    '超买|过热|涨过头',
    '用简易 RSI 观察近期上涨幅度占全部变动的比例是否偏高。',
    14,
    70,
    'ge',
    [35, 38, 46],
  ],
  [
    'under',
    '超卖',
    '超卖|卖过头',
    '用简易 RSI 观察近期上涨幅度占全部变动的比例是否偏低。',
    14,
    30,
    'le',
    [35, 38, 4],
  ],
  [
    'fall',
    '超跌',
    '超跌|大跌|暴跌|跌幅|下跌|跌了',
    '用最近 N 日收盘涨跌幅描述累计下跌程度。',
    5,
    -8,
    'le',
    [9, 24, 49],
  ],
  [
    'volume',
    '放量',
    '放量|爆量|成交量|量比',
    '将当日成交量除以前 N 日的日均成交量，不含当天。',
    5,
    1.5,
    'ge',
    [2, 12, 30],
  ],
].map(([key, title, re, explain, days, threshold, side, related]) => ({
  key,
  title,
  re,
  explain,
  days,
  threshold,
  side,
  related,
}))
export const defaults = { key: 'under', days: 14, threshold: 30, side: 'le', limit: 10, hold: 5, cost: 0 }
export function parsePhrase(s) {
  const hits = conditions.filter((x) => new RegExp(x.re).test(s))
  if (hits[0]?.key === 'break' && hits[1]?.key === 'seal') hits.splice(1, 1)
  const d = s.match(/(\d+)\s*(?:个交易日|日|天)/)
  const threshold =
    s.match(/(?:低于|高于|大于|小于|超过|跌了|跌幅|[<>≤≥])\s*(-?\d+(?:\.\d+)?)/)?.[1] ??
    s.match(/(-?\d+(?:\.\d+)?)\s*(?:[%％倍])/)?.[1]
  return hits.map((x) => ({
    ...x,
    days: d ? +d[1] : x.days,
    threshold: threshold == null ? x.threshold : x.key === 'fall' ? -Math.abs(+threshold) : +threshold,
  }))
}
export function navigate(dates, today, selected) {
  const ordered = [...new Set([...dates, today])].filter((d) => d <= today).sort()
  return [ordered.filter((d) => d < selected).at(-1), ordered.find((d) => d > selected)]
}
export function analyze(text, doc) {
  const vocab = {
    半导体: ['芯片', '半导体', '晶圆', '光刻'],
    人工智能: ['大模型', 'AI', '人工智能', '算力'],
    新能源: ['光伏', '锂电', '储能', '新能源'],
    机器人: ['机器人', '人形', '减速器'],
    医药: ['医药', '新药', '药品'],
    消费: ['消费', '零售', '电商'],
    汽车: ['汽车', '智驾', '自动驾驶'],
    航天: ['航天', '卫星', '火箭'],
  }
  for (const { name } of doc?.stats?.sectors || []) vocab[name] ??= [name.replace(/概念$/, '')]
  const subjects = [
    ...new Map(
      [...(doc?.leaders || []), ...(doc?.hot || []), ...Object.values(doc?.pools || {}).flat()].map((x) => [
        x.code,
        x,
      ]),
    ).values(),
  ]
  return text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const find = (words) => words.filter((w) => w && s.includes(w))
      const pos = find(['增长', '上升', '扩产', '中标', '突破', '增持', '获批', '利好', '创新高', '扭亏'])
      const neg = find(['下降', '下滑', '亏损', '减持', '风险', '利空', '调查', '暂停', '下跌', '违约'])
      const rumor = find([
        '网传',
        '传闻',
        '据说',
        '小作文',
        '爆料',
        '消息称',
        '传言',
        '未经证实',
        '听说',
        '或将',
        '据悉',
      ])
      const denial = find(['辟谣', '澄清', '否认', '不实', '并未', '未获批', '没有'])
      return {
        s,
        pos,
        neg,
        rumor,
        denial,
        mood: denial.length
          ? '需读原文'
          : pos.length === neg.length
            ? '中性 / 混合'
            : pos.length > neg.length
              ? '偏积极'
              : '偏消极',
        topics: Object.keys(vocab).filter((k) => find(vocab[k]).length),
        names: subjects.filter((x) => s.includes(x.name) || s.includes(x.code)).map((x) => x.name),
        archived: (doc?.leaders || [])
          .filter((x) => s.includes(x.name) || s.includes(x.code))
          .map((x) => x.name),
      }
    })
}
export async function api(path, config) {
  const res = await fetch(
    '/api/' + path,
    config
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) }
      : {},
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '读取失败')
  return data
}
