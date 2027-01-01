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
