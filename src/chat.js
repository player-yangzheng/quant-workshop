// Use explicit public page sections only. Never scrape forms, private news notes or chat.
export function summary(page, title, modal) {
  const root = modal || document.querySelector('main')
  if (!root) return title
  if (modal?.classList.contains('manualNews')) return '快讯研读 · 手动分析（不含粘贴内容）'
  const selectors = modal
    ? [
        '.inside h2',
        '.question',
        '.guide > p',
        '.formulaFold code',
        '.worked',
        '.exampleChart .row b',
        '.lessonPlot .exampleChart p',
      ]
    : {
        library: ['.heroContent h1', '.heroContent p', '.filters .active'],
        lab: ['.ideaResult h2', '.ideaFactors', '.lab section h2', '.lab section > p', '.lab section code'],
        test: [
          '.studyMetrics',
          '.studyNote',
          '.signalTicker',
          '.extraReadings',
          '.results .marketChart h3',
          '.replay h3',
          '.stages',
          '.payoff',
          '.results .visibleRange',
          '.results .readout',
          '.results .legend',
        ],
        review: [
          '.notice b',
          '.metrics.six',
          '.marketChart h3',
          '.visibleRange',
          '.readout',
          '.marketChart .sub',
        ],
        trend: ['.trendVerdict', '.trendMetrics', '.trendChecks'],
        news: ['.flash'],
      }[page] || []
  const parts = []
  for (const selector of selectors) {
    for (const node of root.querySelectorAll(selector)) {
      if (!node.getClientRects().length) continue
      if (
        selector === '.flash' &&
        (node.getBoundingClientRect().bottom < 0 || node.getBoundingClientRect().top > window.innerHeight)
      )
        continue
      const text = node.innerText.replace(/\s+/g, ' ').trim()
      if (text) parts.push(text)
    }
  }
  return [...new Set([title, ...parts])].join('\n').slice(0, 1300)
}

export async function compress(source) {
  if (!source || !(source instanceof HTMLCanvasElement || /^image\/(png|jpeg|webp)$/.test(source.type)))
    throw Error('请选择 PNG、JPEG 或 WebP 截图。')
  if (source.size > 12 * 1024 * 1024) throw Error('原图超过 12 MB，请先截取需要的部分。')
  const input = source instanceof HTMLCanvasElement ? source : await createImageBitmap(source)
  try {
    const out = document.createElement('canvas')
    const scale = Math.min(1, 1800 / Math.max(input.width, input.height))
    out.width = Math.max(1, Math.round(input.width * scale))
    out.height = Math.max(1, Math.round(input.height * scale))
    const paint = out.getContext('2d')
    paint.fillStyle = '#fff'
    paint.fillRect(0, 0, out.width, out.height)
    paint.drawImage(input, 0, 0, out.width, out.height)
    for (const quality of [0.9, 0.74, 0.55]) {
      const uri = out.toDataURL('image/jpeg', quality)
      if (uri.startsWith('data:image/jpeg;') && uri.length <= 2800000) return uri
    }
    throw Error('图片过大，请缩小截图范围。')
  } finally {
    input.close?.()
  }
}

export async function ask(data, signal, append, path = '/api/chat') {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  })
  if (!response.ok) throw Error((await response.json()).error || '请求未成功。')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) throw Error('连接中断，请重试。')
    const lines = (rest + value).split('\n')
    rest = lines.pop()
    for (const line of lines) {
      if (!line) continue
      const item = JSON.parse(line)
      if (item.error) throw Error(item.error)
      if (item.done) return item.plan
      if (item.text) append(item.text)
    }
  }
}
