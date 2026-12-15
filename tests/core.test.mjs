import test from 'node:test'
import { readCandles, stamp } from '../src/indexSeries.js'
import assert from 'node:assert/strict'
import { components, coordinate, paths, labels } from '../src/rotation.js'
import { ask } from '../src/chat.js'
import { navigate, parsePhrase, analyze } from '../src/core.js'

test('chat decodes split Chinese chunks, stops at done and surfaces errors', async (t) => {
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  const reply = (message) => {
    globalThis.fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const byte of new TextEncoder().encode(message)) controller.enqueue(Uint8Array.of(byte))
            controller.close()
          },
        }),
      )
  }
  let result = ''
  reply('{"text":"中文"}\n{"text":"示例"}\n{"done":true}\n')
  await ask({}, undefined, (s) => {
    result += s
  })
  assert.equal(result, '中文示例')
  reply('{"error":"请稍后再试"}\n')
  await assert.rejects(ask({}), /请稍后再试/)
  reply('')
  await assert.rejects(ask({}), /连接中断/)
})

test('today remains separate from the most recent snapshot', () => {
  const days = ['2026-12-03', '2026-12-07', '2026-12-04']
  const today = '2026-12-13'
  assert.deepEqual(navigate(days, today, today), ['2026-12-07', undefined])
  assert.deepEqual(navigate(days, today, '2026-12-07'), ['2026-12-04', today])
  assert.deepEqual(navigate(days, today, '2026-12-06'), ['2026-12-04', '2026-12-07'])
  assert.deepEqual(navigate([...days, today], today, today), ['2026-12-07', undefined])
  assert.deepEqual(navigate([], today, today), [undefined, undefined])
})
test('colloquial conditions and custom parameters', () => {
  for (const [i, phrase] of ['炸板', '封停', '超买', '超卖', '超跌', '放量'].entries())
    assert.equal(parsePhrase(phrase)[0].key, ['break', 'seal', 'over', 'under', 'fall', 'volume'][i])
  const [fall] = parsePhrase('近 5 天超跌 8%')
  assert.equal(fall.threshold, -8)
  assert.equal(fall.days, 5)
  assert.equal(parsePhrase('20日放量2.5倍')[0].threshold, 2.5)
  assert.deepEqual(parsePhrase('未知'), [])
})
test('rumor and denial annotations keep their evidence', () => {
  const [rumor, denial] = analyze('网传芯片企业扩产\n企业澄清传闻不实')
  assert.deepEqual(rumor.topics, ['半导体'])
  assert.deepEqual(rumor.rumor, ['网传'])
  assert.equal(denial.mood, '需读原文')
  const [mention] = analyze('示例企业澄清传闻', { leaders: [{ code: '000000', name: '示例企业' }] })
  assert.deepEqual(mention.archived, ['示例企业'])
})

import { align } from '../src/alignment.js'
import { guides, interpret } from '../src/guides.js'

test('all factor cards have a question, an explanation and a numerical example', () => {
  assert.equal(guides.length, 101)
  for (const g of guides) {
    assert.ok(g.question.endsWith('？'))
    assert.ok(g.explanation.length > 15)
    assert.match(g.example, /\d/)
  }
  assert.match(interpret(1, 0.3), /80%/)
  assert.match(interpret(101, null), /空白/)
  assert.match(interpret(101, -0.5), /向下.*50%/)
})

test('comparison begins on first common date and leaves gaps untouched', () => {
  const rows = align(
    [
      { d: 'a', c: 8 },
      { d: 'b', c: 10 },
      { d: 'c', c: 11 },
      { d: 'd', c: 15 },
    ],
    { prices: { b: 100, d: 150 }, archive: { b: { mood: 42 } } },
    [['d', 3, 1, -2, 15, 0]],
    [{ signal: 'b' }],
  )
  assert.deepEqual(
    rows.map((x) => x.market),
    [null, 0, null, 50],
  )
  assert.equal(rows[3].score, 0)
  assert.equal(rows[1].archive.mood, 42)
  assert.equal(rows[1].event, true)
  assert.equal(rows[2].archive, undefined)
  assert.equal(rows[3].stock, 50)
})

import { axisScale, eventDetails, eventRange, gestureController, ruleFor } from '../src/replay.js'

test('a close can finish one study and observe the next without overwriting either', () => {
  const bars = ['a', 'b', 'c', 'd', 'e', 'f'].map((d, i) => ({ d, o: 10 + i, c: 11 + i }))
  const events = [
    { signal: 'a', start: 'b', end: 'd' },
    { signal: 'd', start: 'e', end: 'f' },
  ]
  const rows = align(bars, null, [], events)
  assert.deepEqual(rows[3].marks, { end: 0, signal: 1 })
  assert.deepEqual(rows[1].marks, { start: 0 })
  assert.deepEqual(rows[2].marks, {})
  const [first, next] = eventDetails(events, bars, '1')
  assert.equal(first.planned, 'c')
  assert.equal(first.delayed, 1)
  assert.equal(first.buy, 11)
  assert.equal(first.sell, 14)
  assert.equal(next.delayed, 0)
  assert.deepEqual(eventRange(first, 6), [0, 5])
  assert.deepEqual(eventRange({ from: 0, to: 5 }, 300), [0, 29])
  assert.deepEqual(eventRange({ from: 170, to: 299 }, 300), [160, 299])
})
test('gesture pan keeps span and clamps both ends, plain vertical scroll is ignored', () => {
  const gesture = gestureController(300)
  const move = (dx, dy, extra = {}, range = [180, 299]) =>
    gesture({ deltaX: dx, deltaY: dy, timeStamp: 100, ...extra }, range, 600, 0.5)
  assert.deepEqual(move(-100, 7), [160, 279])
  assert.deepEqual(move(100, -8, {}, [160, 279]), [180, 299])
  assert.deepEqual(move(100, 0), [180, 299])
  assert.deepEqual(move(-2000, 0), [0, 119])
  assert.deepEqual(move(-50, 0, {}, [0, 299]), [0, 299])
  assert.deepEqual(move(0, -5, { deltaMode: 1, shiftKey: true }), [164, 283])
  assert.equal(move(1, 14), null)
  assert.equal(move(0, 100), null)
  for (let i = 0; i < 4; i++) assert.deepEqual(move(-1, 0), [180, 299])
  assert.deepEqual(move(-1, 0), [179, 298])
  const [a, b] = move(0, -100, { ctrlKey: true })
  assert.ok(b - a < 119)
  assert.ok(Math.abs(a + b - 479) <= 1)
})
test('factor guide follows actual comparison including binary events and units', () => {
  assert.equal(ruleFor({ key: 'seal', threshold: 0, side: 'le' }).condition, '= 1')
  assert.equal(ruleFor({ key: 'fall', side: 'le', threshold: '-8' }).condition, '≤ -8%')
  assert.equal(ruleFor({ key: 'volume', side: 'ge', threshold: 1.5 }).condition, '≥ 1.5倍')
  assert.equal(ruleFor({ key: 'alpha1', side: 'ge', threshold: 0 }).name, 'Alpha #001')
})
test('axis has distinct finite ticks spanning the data and an explicit zero for returns', () => {
  for (const values of [
    [0, 0],
    [0.1, 0.5],
    [-12.35, -10],
    [-3, 25],
    [-0.000001, 0.0001],
  ]) {
    const ticks = axisScale(values, true)
    assert.ok(ticks.includes(0))
    assert.ok(ticks[0] <= Math.min(...values) && ticks.at(-1) >= Math.max(...values))
    assert.ok(ticks.every((v, i) => Number.isFinite(v) && (!i || v > ticks[i - 1])))
  }
  assert.ok(axisScale([12, 12], false)[0] > 0)
})

import { pendingConfig, studyRange } from '../src/replay.js'

test('a draft stays in the console unless the lab supplies a new setup', () => {
  const base = { code: 'sample', key: 'under', threshold: 30 }
  const draft = { base, values: { ...base, threshold: 38 } }
  assert.equal(pendingConfig(base, draft).threshold, 38)
  assert.equal(base.threshold, 30)
  const incoming = { ...base, key: 'alpha1' }
  assert.equal(pendingConfig(incoming, draft), incoming)
  assert.equal(pendingConfig(base, null), base)
})
test('initial and focused study windows leave room for the whole selected event', () => {
  assert.deepEqual(studyRange(200, null, false), [80, 199])
  assert.deepEqual(studyRange(200, null, true), [140, 199])
  const selection = { event: { from: 90, to: 96 } }
  assert.deepEqual(studyRange(200, selection, false), [80, 199])
  const compact = studyRange(200, selection, true)
  assert.ok(compact[0] <= 90 && compact[1] >= 96)
  assert.deepEqual(studyRange(200, { ...selection, jump: true }, false), compact)
  assert.deepEqual(studyRange(7, null, true), [0, 6])
})

test('rotation splits stocks and keeps the neutral point centered', () => {
  const delta = components({ members: { a: '甲', b: '乙' }, prior: { b: '乙', c: '丙' } })
  assert.deepEqual(delta, { added: ['甲'], kept: ['乙'], lost: ['丙'] })
  assert.deepEqual(coordinate({ relative: 1, delta: 0 }, 600, 400), { x: 300, y: 200 })
  const hot = coordinate({ relative: 3, delta: 20 }, 600, 400)
  assert.ok(hot.x > 300 && hot.y < 200)
  assert.equal(coordinate({ relative: 1, delta: null }, 600, 400), null)
})

test('rotation trails stop at a missing observation and never show tomorrow', () => {
  const rows = [{ name: '甲', relative: 2, delta: 3 }]
  const frames = [rows, [], rows, rows, rows].map((data, date) => ({ date, rows: data }))
  const tracks = paths(frames, 3, ['甲', '乙'], 500, 300)
  assert.equal(tracks.length, 1)
  assert.deepEqual(
    tracks[0].points.map((p) => p.date),
    [2, 3],
  )
  assert.ok(labels(tracks, 500, 300)[0])
})

test('index candles retain raw OHLC and calculate averages without later prices', () => {
  const input = Array.from({ length: 21 }, (_, i) => [
    '2026-12-' + String(i + 1).padStart(2, '0'),
    10,
    11 + i,
    9,
    12 + i,
    i < 5 ? 20 : 30,
  ])
  const all = readCandles(input)
  assert.deepEqual(all.slice(0, 6), readCandles(input.slice(0, 6)))
  assert.equal(all[4].ratio, null)
  assert.equal(all[5].ratio, 1.5)
  assert.equal(all[4].ma[0], 13)
  assert.equal(all[19].ma[2], 20.5)
  assert.equal(all[5].low, 9)
  assert.equal(all[5].high, 17)
  assert.equal(stamp(input[0][0], 'month'), '2026-12')
  assert.equal(stamp(input[0][0], 'day'), '12-01')
})
