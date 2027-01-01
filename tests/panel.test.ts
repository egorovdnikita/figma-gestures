import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode, receiver } from '../shared/protocol'
import type { State } from '../shared/types'
import { metrics } from '../plugin/ui/metrics'
test('Метрика обновления панели считает только новые состояния за 60 секунд', (t) => {
  let now = 10000
  t.mock.method(Date, 'now', () => now)
  const label = {
    title: '',
    removeAttribute(this: { title: string }) {
      this.title = ''
    },
  } as unknown as HTMLElement
  const measure = metrics(label)
  for (let i = 0; i <= 1200; i++) {
    now += 50
    const s = { active: true, ready: true, frameTime: now - 28 } as State
    measure(s)
    measure(s)
  }
  assert.match(label.title, /20.0 событий\/с.*28 мс/)
})

test('Переход к перемещению разрешён только из панели по действующему формату', () => {
  const body = { type: 'moveSelection', token: 7, step: 1 } as const
  const raw = encode(1, body)
  assert.deepEqual(receiver('main')(raw), body)
  assert.equal(receiver('ui')(raw), null)
  for (const invalid of [{ token: 0 }, { step: 0 }, { step: 15 }, { id: 'card' }, { token: undefined }])
    assert.equal(receiver('main')(JSON.stringify({ v: 1, seq: 1, body: { ...body, ...invalid } })), null)
})

test('Переключение видео начинает отдельную минуту, пауза и отсутствие руки не мешают замеру', (t) => {
  let now = 10000
  t.mock.method(Date, 'now', () => now)
  const label = {
    title: '',
    removeAttribute() {
      this.title = ''
    },
  }
  const measure = metrics(label as unknown as HTMLElement)
  for (let i = 0; i <= 1800; i++) {
    now += 50
    measure({ ready: true, active: i < 900, frameTime: now - 15 } as State, i >= 600)
    if (i === 1201) assert.match(label.title, /Измеряю/)
  }
  assert.match(label.title, /с видео.*20.0 событий\/с.*15 мс/)
  measure()
  assert.equal(label.title, '')
})

test('При скрытии Figma сохраняются обе завершённые минуты, время скрытия не входит в новый замер', (t) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  const label = {
    title: '',
    removeAttribute() {
      this.title = ''
    },
  }
  const measure = metrics(label as unknown as HTMLElement)
  function frames(count: number, video: boolean, lag: number) {
    for (let i = 0; i < count; i++) {
      now += 40
      measure({ ready: true, active: false, frameTime: now - lag } as State, video)
    }
  }
  frames(1501, false, 6)
  frames(500, true, 18)
  measure.suspend()
  assert.match(label.title, /без видео.*25.0 событий\/с.*6 мс/)
  now += 90_000
  frames(1001, true, 14)
  assert.match(label.title, /Измеряю с видео · 40 из 60 с/)
  frames(500, true, 14)
  measure.suspend()
  assert.match(label.title, /без видео.*25.0 событий\/с.*6 мс/)
  assert.match(label.title, /с видео.*25.0 событий\/с.*14 мс/)
  frames(5, false, 8)
  assert.match(label.title, /с видео.*14 мс/)
  measure()
  assert.equal(label.title, '')
})

test('Порог щипка восстанавливается после перезапуска без сохранения кадров или идентификаторов', async () => {
  const { host } = await import('./host')
  const { Calibration } = await import('../controller/tracking')
  const data = new Map<string, unknown>()
  const storage = {
    async getAsync(k: string) {
      return data.get(k)
    },
    async setAsync(k: string, v: unknown) {
      data.set(k, v)
    },
  }
  const first = await host(() => 1000, storage)
  first.send({ type: 'connect' })
  first.send({ type: 'paired' })
  first.send({ type: 'calibration', range: [0.23, 0.42] })
  first.send({ type: 'ready' })
  assert.equal(data.size, 1)
  assert.equal(JSON.stringify([...data.values()]), '[[0.23,0.42]]')
  const next = await host(() => 2000, storage)
  await new Promise(setImmediate)
  for (const type of ['connect', 'paired', 'ready'] as const) next.send({ type })
  const cal = new Calibration()
  cal.useRange(next.state.range)
  assert.ok(cal.ready)
  assert.deepEqual(cal.pinchRange, [0.23, 0.42])
  assert.equal(cal.spreadRange, null)
  assert.equal(next.state.active, false)
  next.send({ type: 'handsFree' })
  next.send({ type: 'calibration', range: [0.19, 0.36] })
  assert.equal(JSON.stringify([...data.values()]), '[[0.23,0.42]]')
})
test('С повреждённым профилем камера доступна и щипок работает со штатными порогами', async () => {
  const { host } = await import('./host')
  const { Calibration } = await import('../controller/tracking')
  for (const range of [[0.1, 0.3], [0.2, 0.38, 1], ['one', 0.5], null]) {
    assert.equal(
      receiver('main')(JSON.stringify({ seq: 1, v: 1, body: { type: 'calibration', range } })),
      null,
    )
    const h = await host(() => 1000, {
      async getAsync() {
        return range
      },
      async setAsync() {},
    })
    for (const type of ['connect', 'paired', 'ready'] as const) h.send({ type })
    const cal = new Calibration()
    cal.useRange(h.state.range)
    assert.ok(cal.ready)
    assert.deepEqual(cal.pinchRange, [0.25, 0.4])
  }
})

test('Размер панели с постоянной схемой кистей при запуске, сворачивании и возврате', async () => {
  const { host } = await import('./host')
  const h = await host(() => 1000)
  h.send({ type: 'compact', compact: true })
  h.send({ type: 'compact', compact: false })
  assert.deepEqual(h.sizes, [
    [448, 704],
    [384, 208],
    [448, 704],
  ])
  assert.equal(h.commits, 0)
})
test('Памятка покрывает девять режимов, подсказка меняется после захвата и при потере кисти', async () => {
  const { guide, cueFor, examples, calibrationPoses } = await import('../plugin/ui/guide')
  const { modes } = await import('../shared/types')
  assert.deepEqual(Object.keys(guide), modes)
  for (const mode of modes) assert.ok(examples[mode] && guide[mode][2])
  assert.equal(calibrationPoses.length, 5)
  const s: State = {
    type: 'state',
    mode: 'move',
    active: true,
    handsFree: true,
    ready: true,
    tracking: true,
    progress: 0,
    step: 1,
    axis: 'all',
    target: { type: 'FRAME', name: 'Card' },
    hint: '',
  }
  const cue = () => cueFor(s, 1, false, false, true)[0]
  assert.equal(cue(), 'pinch')
  s.preview = { changed: true, value: 'ΔX +4' }
  assert.equal(cue(), 'move')
  assert.equal(cueFor(s, 2, true, false, true)[0], 'apart')
  s.mode = 'gap'
  s.hint = 'Раскрой ладонь для записи'
  assert.equal(cue(), 'open')
  s.tracking = false
  assert.equal(cue(), 'two')
  s.active = false
  assert.equal(cueFor(s, 1, false, false, true)[1], 'Управление приостановлено')
})

test('Пропавшая у края рука не может одновременно быть в кадре, ID должны быть уникальными', () => {
  const body = {
    type: 'frame',
    hands: [{ id: 1, pose: 'open', x: 0.4, y: 0.3, angle: 0, spread: 0.5 }],
    time: 1000,
  }
  const valid = { ...body, edgeIds: [2] }
  const read = (value: unknown) => receiver('main')(JSON.stringify({ v: 1, seq: 1, body: value }))
  assert.deepEqual(read(valid), valid)
  for (const ids of [[1], [0], [2, 3], [], ['2'], '2']) assert.equal(read({ ...body, edgeIds: ids }), null)
  assert.equal(read({ ...body, hands: [], edgeIds: [2, 2] }), null)
})
