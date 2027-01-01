import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host } from './host'
import { Hold } from '../shared/handsFree'
import type { Hand } from '../shared/types'
const hand = (pose: Hand['pose'], x = 0.5, id = 1, spread = 0.4, angle = 0): Hand => ({
  pose,
  x,
  id,
  y: 0.12,
  angle,
  spread,
})
const twoAt = (x: number, y: number, spread = 0.4) => ({ ...hand('two', x, 1, spread), y })
const thumb = hand('thumb')
const open = hand('open')
const pinch = hand('pinch')
async function setup() {
  let time = 100000
  const h = await host(() => time)
  Object.assign(h.card, {
    absoluteTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    absoluteBoundingBox: { x: 0, y: 0, width: 160, height: 100 },
    resize(w: number, v: number) {
      h.card.width = w
      h.card.height = v
    },
  })
  Object.defineProperty(h.card, 'relativeTransform', {
    get() {
      const a = (-h.card.rotation * Math.PI) / 180
      return [
        [Math.cos(a), -Math.sin(a), h.card.x],
        [Math.sin(a), Math.cos(a), h.card.y],
      ]
    },
    set(m: Transform) {
      h.card.x = m[0][2]
      h.card.y = m[1][2]
      h.card.rotation = (Math.atan2(-m[1][0], m[0][0]) * 180) / Math.PI
    },
  })
  for (const type of ['connect', 'paired', 'ready', 'handsFree'] as const) h.send({ type })
  function hold(n: number, ...hands: Hand[]) {
    for (let i = 0; i < n; i++) {
      time += 40
      h.send({ type: 'frame', time, hands })
      h.events.timer()
    }
  }
  function edge(n: number, edgeIds: number[], ...hands: Hand[]) {
    for (let i = 0; i < n; i++) {
      time += 40
      h.send({ type: 'frame', time, hands, edgeIds })
      h.events.timer()
    }
  }
  return {
    h,
    hold,
    edge,
    advance(ms: number) {
      time += ms
      h.events.timer()
    },
  }
}
test('Старт только непрерывной ладонью. Смена руки и пропуск обнуляют отсчёт', () => {
  const g = new Hold()
  assert.equal(g.check('A', 10, 1000), false)
  assert.equal(g.check('A', 1020, 1000), false)
  for (let i = 0; i < 10; i++) assert.equal(g.check('B', 1100 + i * 100, 1000), false)
  assert.equal(g.check('B', 2100, 1000), true)
})
test('Без кнопок. Обзор → указание → выбор → перенос → пауза. Щипок выбора не двигает слой', async () => {
  const { h, hold } = await setup()
  assert.equal(h.state.handsFree, true)
  h.page.selection = []
  h.events.selectionchange()
  hold(10, open)
  hold(4, hand('open', 0.55))
  assert.ok('center' in h.figma.viewport)
  hold(9, hand('point', 0.08))
  assert.equal(h.state.map?.candidate, 'Card')
  hold(12, hand('pinch', 0.08))
  assert.equal(h.page.selection[0], h.card)
  assert.equal(h.card.x, 0)
  h.events.selectionchange()
  hold(6, open)
  hold(10, pinch)
  hold(5, hand('pinch', 0.56))
  assert.equal(h.card.x, 60)
  hold(7, open)
  assert.equal(h.commits, 1)
  hold(20, hand('fist'))
  assert.equal(h.state.active, false)
  assert.equal(h.state.handsFree, false)
})
for (const [mode, x] of [
  ['gap', 0.24],
  ['padding', 0.51],
  ['radius', 0.76],
] as const) {
  test('Без кнопок. ' + mode + ' фиксируется до отпускания, смена зоны не меняет инструмент', async () => {
    const { h, hold } = await setup()
    hold(8, twoAt(x, 0.5))
    hold(20, twoAt(1 - x, 0.425))
    assert.equal(h.state.mode, mode)
    assert.equal(h.state.tx, undefined)
    assert.equal(h.commits, 0)
    hold(2, open)
    assert.equal(h.commits, 0)
    hold(4, open)
    await new Promise(setImmediate)
    assert.equal(h.commits, 1, h.state.notice)
    if (mode === 'gap') assert.equal(h.card.itemSpacing, 16)
    if (mode === 'padding') assert.equal(h.card.paddingTop, 12)
    if (mode === 'radius') assert.equal(h.card.topLeftRadius, 2)
    hold(40, open)
    assert.equal(h.commits, 1)
    assert.equal(h.state.preview, undefined)
  })
}
test('Без кнопок. Два щипка меняют размер. Пропажа руки не включает перенос', async () => {
  const { h, hold } = await setup()
  hold(10, hand('pinch', 0.3), hand('pinch', 0.7, 2))
  hold(5, hand('pinch', 0.25), hand('pinch', 0.75, 2))
  assert.equal(h.state.mode, 'size')
  const value = h.state.preview?.value
  hold(2, hand('pinch', 0.27))
  assert.equal(h.state.tracking, false)
  hold(7, hand('pinch', 0.2), hand('pinch', 0.8, 2))
  assert.equal(h.state.preview?.value, value)
  hold(5, open, hand('open', 0.8, 2))
  await new Promise(setImmediate)
  assert.equal(h.card.width, 200, h.state.notice)
  assert.equal(h.card.height, 125)
  assert.equal(h.commits, 1)
})
test('Без кнопок. Щипок и открытая ладонь выбирают поворот независимо от порядка рук', async () => {
  const { h, hold } = await setup()
  hold(10, open, hand('pinch', 0.77, 2))
  hold(9, open, hand('pinch', 0.78, 2, 0.4, 30))
  assert.equal(h.state.mode, 'rotate')
  hold(3, hand('other', 0.77, 2))
  assert.equal(h.commits, 0)
  hold(5, hand('open', 0.7, 2))
  await new Promise(setImmediate)
  assert.ok(Math.abs(h.card.rotation - 30) < 0.0001, h.state.notice)
  assert.equal(h.commits, 1)
})
test('Без кнопок. Копия только после отпускания, удержание жеста её не дублирует', async () => {
  const { h, hold } = await setup()
  Object.assign(h.card, {
    clone() {
      const c = { ...h.card, id: 'clone' }
      h.page.children = [h.card, c]
      return c
    },
  })
  hold(48, thumb)
  assert.equal(h.state.mode, 'copy')
  assert.equal(h.commits, 0)
  hold(5, open)
  await new Promise(setImmediate)
  assert.equal(h.commits, 1, h.state.notice)
  hold(44, open)
  assert.equal(h.page.children.length, 2)
  assert.equal(h.state.preview, undefined)
})
test('Разрыв, перекрытие, другая рука, уход из Figma, кулак и смена выделения исключают применение', async () => {
  for (const event of ['disconnect', 'covered', 'wrong', 'hidden', 'blur', 'cancel', 'selection'] as const) {
    const { h, hold } = await setup()
    hold(10, twoAt(0.2, 0.5))
    hold(20, twoAt(0.2, 0.425))
    hold(2, open)
    if (event === 'covered') hold(3)
    else if (event === 'wrong') hold(2, hand('open', 0.5, 2))
    else if (event === 'selection') h.events.selectionchange()
    else if (event === 'cancel') hold(18, hand('fist'))
    else h.send({ type: event })
    hold(7, open)
    await new Promise(setImmediate)
    assert.equal(h.commits, 0, event)
    assert.equal(h.card.itemSpacing, 12)
  }
})

test('Краткая пропажа пары отличается от пересечения, смены ID и долгого отсутствия', async () => {
  const { PairStats } = await import('../controller/pair')
  const stats = new PairStats()
  const pair = [open, hand('open', 0.7, 2)]
  stats.observe(pair, false, 0)
  stats.observe([open], false, 50)
  stats.observe(pair.reverse(), false, 100)
  assert.equal(stats.returns, 1)
  assert.equal(stats.conflicts, 0)
  stats.observe([], true, 140)
  stats.observe([], true, 180)
  stats.observe([open, hand('open', 0.7, 3)], false, 260)
  assert.equal(stats.changes, 1)
  assert.equal(stats.conflicts, 1)
  stats.observe([], false, 310)
  stats.observe(pair, false, 2000)
  assert.equal(stats.breaks, 3)
  assert.equal(stats.changes, 1)
  assert.equal(stats.returns, 1)
})

test('После изменения размера оставшийся щипок не поворачивает и не двигает слой', async () => {
  const { h, hold } = await setup()
  const right = hand('pinch', 0.75, 2)
  hold(8, hand('pinch', 0.3), hand('pinch', 0.7, 2))
  hold(5, hand('pinch', 0.25), right)
  hold(5, open, right)
  await new Promise(setImmediate)
  assert.equal(h.card.width, 200)
  const x = h.card.x
  hold(12, open, right)
  hold(12, right)
  hold(8, hand('pinch', 0.67, 2))
  assert.equal(h.card.x, x)
  assert.equal(h.state.preview, undefined)
  assert.equal(h.commits, 1)
})

test('Если вторая кисть кратко исчезла при захвате, размер не превращается в перенос', async () => {
  const { h, hold } = await setup()
  const right = hand('pinch', 0.75, 2)
  hold(3, pinch, right)
  hold(7, pinch)
  assert.equal(h.state.preview, undefined)
  hold(10, pinch, right)
  assert.equal(h.state.mode, 'size')
  assert.ok(h.state.preview)
})

test('Точная поправка сохраняет четверть скорости при переходе через обзор', async () => {
  const { h, hold } = await setup()
  hold(9, pinch)
  hold(6, hand('pinch', 0.56))
  hold(10, open)
  assert.equal(h.card.x, 60)
  hold(9, pinch)
  hold(6, hand('pinch', 0.56))
  assert.equal(h.card.x, 75)
  hold(7, open)
  assert.equal(h.commits, 2)
})

for (const uneven of [false, true])
  test(
    'Две кисти по 21 точке меняют размер слоя без изменения масштаба холста' +
      (uneven ? ' при разных щипках' : ''),
    async () => {
      const { Tracker } = await import('../controller/tracking')
      const { pinch: grip, fingers } = await import('../controller/examples')
      const { observation } = await import('../shared/camera')
      const { h, hold } = await setup()
      const tracker = new Tracker()
      let t = 0
      function pair(shape: number[][], spread: number, weak = false) {
        const packets = ['Left', 'Right'].map((side, index) => {
          const sign = index ? 1 : -1
          const joints = shape.map(([x, y], i) => [
            (640 + sign * (spread + 3 * (x - 60))) / 1280,
            (150 + 3 * y) / 720,
            weak && index === 1 && i === 8 ? 0.1 : 0.96,
          ])
          if (uneven && index === 1 && shape === grip) {
            joints[4][0] = joints[8][0] - 38 / 1280
            joints[4][1] = joints[8][1]
          }
          return { side, joints }
        })
        t += 40
        const raw = observation({
          width: 1280,
          height: 720,
          hands: t % 80 ? packets : packets.reverse(),
          time: t,
        })
        hold(1, ...tracker.update(raw.detections, 1280, 720, t).map((o) => o.hand))
      }
      for (let n = 0; n < 10; n++) pair(grip, 245)
      assert.equal(h.state.mode, 'size')
      assert.ok(h.state.preview)
      for (let n = 1; n <= 8; n++) pair(grip, 245 + n * 5)
      for (let n = 0; n < 5; n++) pair(grip, 285)
      const before = h.state.preview.value
      pair(grip, 285, true)
      assert.equal(h.commits, 0)
      for (let n = 0; n < 8; n++) pair(grip, 290)
      assert.equal(h.state.preview?.value, before)
      for (let n = 0; n < 9; n++) pair(fingers, 290)
      await new Promise(setImmediate)
      assert.equal(h.commits, 1)
      assert.ok(h.card.width > 160)
      assert.equal(h.figma.viewport.zoom, 1)
    },
  )

for (const initial of ['move', 'rotate']) {
  test('Поздний второй щипок заменяет ' + initial + ' размером без лишней записи', async () => {
    const { h, hold } = await setup()
    const left = hand('pinch', 0.3)
    const right = hand('pinch', 0.7, 2)
    const other = initial === 'move' ? [] : [hand('open', 0.7, 2)]
    hold(10, left, ...other)
    hold(3, hand('pinch', 0.31, 1, 0.4, 3), ...other)
    assert.equal(h.state.mode, initial)
    assert.ok(h.state.preview?.changed)
    hold(12, right, left)
    assert.equal(h.state.mode, 'size')
    assert.equal(h.card.x, 0)
    assert.equal(h.commits, 0)
    hold(6, hand('pinch', 0.25), hand('pinch', 0.75, 2))
    hold(6, open, hand('open', 0.75, 2))
    await new Promise(setImmediate)
    assert.equal(h.card.width, 200)
    assert.equal(h.card.height, 125)
    assert.equal(h.card.rotation, 0)
    assert.equal(h.commits, 1)
  })
}

test('После неудачного захвата двумя руками оставшийся щипок не двигает слой', async () => {
  const { h, hold } = await setup()
  hold(4, pinch, hand('pinch', 0.8, 2))
  hold(18, pinch)
  hold(6, hand('pinch', 0.6))
  assert.equal(h.card.x, 0)
  assert.equal(h.state.preview, undefined)
  hold(6, open)
  hold(9, pinch)
  hold(6, hand('pinch', 0.6))
  assert.equal(h.card.x, 100)
})

test('Одиночный ложный второй щипок не отменяет начатый перенос', async () => {
  const { h, hold } = await setup()
  hold(8, pinch)
  const moved = hand('pinch', 0.55)
  hold(4, moved)
  hold(1, moved, hand('pinch', 0.75, 2))
  hold(5, moved)
  hold(8, open)
  assert.equal(h.card.x, 50)
  assert.equal(h.commits, 1)
})

test('Переход с двух ладоней к одному видимому щипку ждёт вторую руку без сдвига', async () => {
  const { h, hold } = await setup()
  hold(10, open, hand('open', 0.75, 2))
  hold(24, pinch)
  hold(6, hand('pinch', 0.6))
  assert.equal(h.card.x, 0)
  assert.equal(h.state.preview, undefined)
  hold(10, pinch, hand('pinch', 0.75, 2))
  assert.equal(h.state.mode, 'size')
  assert.ok(h.state.preview)
})

test('Устойчивый перенос не перехватывается другой рукой после начала движения', async () => {
  const { h, hold } = await setup()
  hold(8, pinch)
  const moved = hand('pinch', 0.55)
  hold(18, moved)
  hold(14, moved, hand('pinch', 0.75, 2))
  assert.equal(h.state.mode, 'move')
  hold(8, open)
  assert.equal(h.card.x, 50)
  assert.equal(h.commits, 1)
})

test('Автоуправление переключается между холстом, объектом и макетом без команды mode', async () => {
  const { h, hold } = await setup()
  hold(9, open)
  assert.equal(h.state.mode, 'browse')
  hold(9, pinch)
  hold(6, hand('pinch', 0.55))
  hold(8, open)
  assert.equal(h.card.x, 50)
  hold(9, twoAt(0.25, 0.5))
  hold(9, twoAt(0.25, 0.425))
  assert.equal(h.state.mode, 'gap')
  hold(6, open)
  await new Promise(setImmediate)
  assert.equal(h.card.itemSpacing, 16)
  hold(8, open)
  assert.equal(h.state.mode, 'browse')
  assert.equal(h.commits, 2)
  assert.equal(h.state.handsFree, true)
})
test('Два пальца в любой зоне меняют радиус обычного фрейма, настройки Auto Layout не затронуты', async () => {
  for (const x of [0.15, 0.5, 0.8]) {
    const { h, hold } = await setup()
    h.card.layoutMode = 'NONE'
    h.events.selectionchange()
    hold(9, twoAt(x, 0.5))
    hold(9, twoAt(x, 0.425))
    assert.equal(h.state.mode, 'radius')
    hold(6, open)
    await new Promise(setImmediate)
    assert.equal(h.card.topLeftRadius, 2)
    assert.equal(h.card.paddingTop, 8)
    assert.equal(h.card.itemSpacing, 12)
    assert.equal(h.commits, 1)
  }
})
test('Дрожание и выброс перед отпусканием не меняют размер или угол', async () => {
  for (const isSize of [true, false]) {
    const { h, hold } = await setup()
    const first = isSize ? hand('pinch', 0.3) : open
    const second = hand('pinch', 0.7, 2)
    hold(9, first, second)
    hold(5, first, hand('pinch', 0.703, 2, 0.4, 1))
    assert.equal(h.state.preview?.changed, false)
    hold(5, first, hand('pinch', 0.8, 2, 0.4, 30))
    const expected = h.state.preview?.value
    hold(1, first, hand('pinch', 0.95, 2, 0.4, 62))
    assert.equal(h.state.preview?.value, expected)
    hold(6, open, hand('open', 0.8, 2))
    await new Promise(setImmediate)
    assert.equal(h.commits, 1)
    if (isSize) assert.equal(h.card.width, 200)
    else assert.ok(Math.abs(h.card.rotation - 30) < 0.001)
  }
})

test('Один скачок указателя при сведении пальцев не сбивает выбор на миниатюре', async () => {
  const { h, hold } = await setup()
  h.page.selection = []
  h.events.selectionchange()
  hold(10, hand('point', 0.08))
  hold(1, hand('point', 0.21))
  assert.equal(h.state.map?.candidate, 'Card')
  hold(3, hand('pinch', 0.21))
  assert.equal(h.page.selection[0], h.card)
  assert.equal(h.commits, 0)
})

test('После ухода из панели возвращается обзор. Старый щипок не возобновляет перенос', async () => {
  for (const type of ['hidden', 'blur'] as const) {
    const { h, hold } = await setup()
    h.figma.viewport.zoom = 1.63
    hold(8, pinch)
    hold(5, hand('pinch', 0.58))
    assert.equal(h.card.x, 80)
    h.send({ type })
    assert.equal(h.card.x, 0)
    assert.equal(h.state.active, false)
    assert.equal(h.state.handsFree, true)
    assert.equal(h.state.preview, undefined)
    assert.equal(h.state.target.value, '163%')
    hold(15, pinch)
    assert.equal(h.state.active, false)
    h.send({ type: 'focus' })
    assert.equal(h.state.active, true)
    assert.equal(h.state.mode, 'browse')
    hold(12, pinch)
    hold(1)
    hold(6, hand('pinch', 0.59))
    assert.equal(h.card.x, 0)
    assert.equal(h.commits, 0)
    hold(4, open)
    hold(8, pinch)
    hold(5, hand('pinch', 0.54))
    assert.equal(h.card.x, 40)
  }
})

test('Фокус после разрешения камеры запускает обзор без кнопки. Явную паузу и разрыв он не отменяет', async () => {
  const h = await host(() => 1000)
  for (const type of ['connect', 'paired', 'ready', 'awaitFocus'] as const) h.send({ type })
  assert.equal(h.state.active, false)
  assert.equal(h.state.handsFree, true)
  h.send({ type: 'focus' })
  assert.equal(h.state.mode, 'browse')
  assert.equal(h.state.active, true)
  for (const reason of ['pause', 'currentpagechange', 'disconnect'] as const) {
    h.send({ type: 'handsFree' })
    h.send({ type: 'blur' })
    if (reason === 'currentpagechange') h.events.currentpagechange()
    else h.send({ type: reason })
    h.send({ type: 'focus' })
    assert.equal(h.state.active, false, reason)
    assert.equal(h.state.handsFree, false, reason)
  }
  for (const type of ['connect', 'paired', 'ready', 'focus'] as const) h.send({ type })
  assert.equal(h.state.active, false)
})

test('После возврата к пустому кадру можно начать новый щипок без кнопок', async () => {
  const { h, hold } = await setup()
  h.send({ type: 'blur' })
  h.send({ type: 'focus' })
  hold(8)
  hold(8, pinch)
  hold(5, hand('pinch', 0.56))
  assert.equal(h.card.x, 60)
})

for (const [mode, x, expected] of [
  ['gap', 0.2, '12 → 16 px'],
  ['padding', 0.5, '16 20 24 12 → 20 24 28 16 px'],
  ['radius', 0.8, '0 → 2 px'],
] as const) {
  test(`Точность. ${mode} — удержание высоты даёт один шаг, разведение пальцев не влияет`, async () => {
    const { h, hold } = await setup()
    Object.assign(h.card, { paddingTop: 16, paddingBottom: 24 })
    hold(9, twoAt(x, 0.5))
    hold(15, twoAt(x, 0.5, 0.78))
    assert.equal(h.state.preview?.changed, false)
    hold(25, twoAt(x, 0.425, 0.25))
    assert.equal(h.state.preview?.value, expected)
    for (const v of [0.49, 0.36, 0.24, 0.2, 0.19]) hold(1, twoAt(x, 0.425, v))
    assert.equal(h.state.preview?.value, expected)
    assert.equal(h.commits, 0)
    hold(6, open)
    await new Promise(setImmediate)
    assert.equal(h.card.itemSpacing, mode === 'gap' ? 16 : 12)
    assert.equal(h.card.topLeftRadius, mode === 'radius' ? 2 : 0)
    const { paddingTop, paddingRight, paddingBottom, paddingLeft } = h.card
    assert.deepEqual(
      [paddingTop, paddingRight, paddingBottom, paddingLeft],
      mode === 'padding' ? [20, 24, 28, 16] : [16, 20, 24, 12],
    )
    assert.equal(h.commits, 1)
    assert.equal(h.state.dial, undefined)
  })
  test(`Точность. ${mode} — ведём кисть вниз и уменьшаем до раскрытия ладони`, async () => {
    const { h, hold } = await setup()
    Object.assign(h.card, { topLeftRadius: 8, topRightRadius: 8, bottomRightRadius: 8, bottomLeftRadius: 8 })
    hold(9, twoAt(x, 0.5, 0.16))
    hold(12, twoAt(x, 0.575, 0.65))
    assert.equal(h.state.mode, mode)
    assert.ok(h.state.dial! < 0)
    assert.equal(h.commits, 0)
    hold(6, open)
    await new Promise(setImmediate)
    assert.equal(h.card.itemSpacing, mode === 'gap' ? 8 : 12)
    assert.equal(h.card.topLeftRadius, mode === 'radius' ? 6 : 8)
    assert.equal(h.card.paddingTop, mode === 'padding' ? 4 : 8)
    assert.equal(h.commits, 1)
  })
}

test('Точность. Несколько делений вверх и обратно без перехвата и лишней записи', async () => {
  const { h, hold } = await setup()
  hold(10, twoAt(0.2, 0.5))
  for (const [y, expected] of [
    [0.425, 16],
    [0.35, 20],
    [0.425, 16],
    [0.5, 12],
    [0.575, 8],
  ]) {
    hold(10, twoAt(0.2, y))
    assert.equal(h.state.preview?.value, '12 → ' + expected + ' px')
    assert.equal(h.card.itemSpacing, 12)
  }
  hold(6, open)
  await new Promise(setImmediate)
  assert.equal(h.card.itemSpacing, 8)
  assert.equal(h.commits, 1)
})

test('Точность. Дрожание, рывок перед раскрытием и неполное удержание не дают шага', async () => {
  const { h, hold } = await setup()
  hold(9, twoAt(0.2, 0.5))
  for (const y of [0.45, 0.48, 0.48, 0.53, 0.54, 0.55, 0.5, 0.5, 0.7, 0.7, 0.71]) {
    hold(1, twoAt(0.2, y))
    assert.equal(h.state.preview?.changed, false)
  }
  hold(6, open)
  await new Promise(setImmediate)
  assert.equal(h.card.itemSpacing, 12)
  assert.equal(h.commits, 0)
})

test('Точность. Короткая потеря кисти не добавляет шага при новом захвате', async () => {
  const { h, hold } = await setup()
  hold(9, twoAt(0.2, 0.5))
  hold(9, twoAt(0.2, 0.425))
  hold(2)
  assert.equal(h.state.dial, undefined)
  hold(11, twoAt(0.2, 0.32))
  assert.equal(h.state.preview?.value, '12 → 16 px')
  hold(10, twoAt(0.2, 0.395))
  hold(6, open)
  await new Promise(setImmediate)
  assert.equal(h.card.itemSpacing, 12)
  assert.equal(h.commits, 0)
})

test('Точность. Нулевой интервал показывает предел и не мешает прибавить 4 px', async () => {
  const { h, hold } = await setup()
  h.card.itemSpacing = 0
  hold(9, twoAt(0.2, 0.5))
  hold(9, twoAt(0.2, 0.7))
  assert.match(h.state.hint, /минимум/)
  hold(9, twoAt(0.2, 0.5))
  assert.equal(h.state.preview?.changed, false)
  hold(9, twoAt(0.2, 0.425))
  assert.equal(h.state.preview?.value, '0 → 4 px')
  hold(6, open)
  await new Promise(setImmediate)
  assert.equal(h.card.itemSpacing, 4)
  assert.equal(h.commits, 1)
})

for (const sign of [-1, 1])
  test('Два щипка с ранним движением масштабируют Card и дочерние слои на ' + sign * 25 + '%', async () => {
    const { h, hold } = await setup()
    const c = h.card
    c.layoutSizingHorizontal = c.layoutSizingVertical = 'HUG'
    const scale = 1 + sign * 0.25
    Object.assign(c, {
      rescale(k: number) {
        c.width *= k
        c.height *= k
        c.paddingTop *= k
        c.itemSpacing *= k
        for (const child of c.children) {
          child.width *= k
          child.height *= k
        }
      },
    })
    const grip = (n: number, d: number) => hold(n, hand('pinch', 0.5 - d), hand('pinch', 0.5 + d, 2))
    grip(3, 0.2)
    grip(10, 0.2 * scale)
    assert.equal(h.state.preview?.contentScale, scale)
    assert.equal(h.state.preview?.children?.[0].width, 100 * scale)
    assert.equal(c.width, 160)
    assert.equal(c.children[0].width, 100)
    assert.equal(h.commits, 0)
    hold(6, open, hand('open', 0.7, 2))
    await new Promise(setImmediate)
    assert.equal(h.commits, 1, h.state.notice)
    assert.deepEqual([c.width, c.height], [160 * scale, 100 * scale])
    assert.deepEqual(
      [c.children[1].width, c.children[1].height, c.itemSpacing, c.paddingTop],
      [100 * scale, 28 * scale, 12 * scale, 8 * scale],
    )
    assert.deepEqual([c.x, c.y], [-sign * 20, -sign * 12.5])
    assert.deepEqual([c.layoutSizingHorizontal, c.layoutSizingVertical], ['HUG', 'HUG'])
  })

for (const mode of ['gap', 'padding', 'radius', 'move', 'size', 'rotate', 'copy'] as const) {
  test('Край кадра · ' + mode + ' — сохраняем черновик, возвращаем кисть в центр без скачка', async () => {
    const { h, hold, edge } = await setup()
    Object.assign(h.card, {
      clone() {
        const c = { ...h.card, id: 'clone' }
        h.page.children = [h.card, c]
        return c
      },
    })
    const x = mode === 'gap' ? 0.2 : mode === 'radius' ? 0.8 : 0.5
    const pose = (i: number) => {
      if (mode === 'move') return [hand('pinch', [0.6, 0.8, 0.4][i])]
      if (mode === 'size') return [hand('pinch', [0.3, 0.2, 0.38][i]), hand('pinch', 0.7, 2)]
      if (mode === 'rotate') return [hand('pinch', 0.7, 1, 0.4, [0, 30, 10][i]), hand('open', 0.2, 2)]
      if (mode === 'copy') return [thumb]
      return [twoAt(i === 2 ? 0.5 : x, [0.5, 0.41, 0.67][i])]
    }
    hold(16, ...pose(0))
    hold(8, ...pose(1))
    const before = h.state.preview?.value
    assert.ok(h.state.preview?.changed, mode)
    const xBefore = h.card.x
    edge(35, [1], ...pose(1).slice(1))
    assert.equal(h.state.tracking, false)
    assert.equal(h.card.x, xBefore)
    assert.equal(h.state.preview?.value, before)
    assert.ok(h.state.edgeRemaining! > 0)
    assert.equal(h.commits, 0)
    hold(4, open, ...pose(2).slice(1))
    assert.equal(h.commits, 0)
    hold(8, ...pose(2))
    assert.equal(h.state.mode, mode)
    assert.equal(h.state.edgeRemaining, undefined)
    assert.equal(h.state.preview?.value, before)
    assert.equal(h.card.x, xBefore)
    hold(
      6,
      open,
      ...pose(2)
        .slice(1)
        .map((h) => ({ ...h, pose: 'open' as const })),
    )
    await new Promise(setImmediate)
    assert.equal(h.commits, 1, h.state.notice)
  })
}

test('Край кадра · повторное движение от новой точки после двух выходов', async () => {
  const { h, hold, edge } = await setup()
  hold(9, twoAt(0.2, 0.5))
  hold(8, twoAt(0.2, 0.59))
  for (const y of [0.3, 0.5]) {
    edge(25, [1])
    hold(8, twoAt(0.65, y))
    hold(8, twoAt(0.65, y - 0.09))
  }
  assert.equal(h.state.preview?.value, '12 → 16 px')
  hold(6, open)
  await new Promise(setImmediate)
  assert.equal(h.card.itemSpacing, 16)
  assert.equal(h.commits, 1)
})

test('Край кадра · чужая кисть, обрыв, скрытие и просрочка не записывают перенос', async () => {
  for (const why of ['other', 'disconnect', 'hidden', 'clock', 'timeout', 'selection', 'zoom']) {
    const { h, hold, edge, advance } = await setup()
    hold(8, pinch)
    hold(6, hand('pinch', 0.65))
    assert.equal(h.card.x, 150)
    edge(20, [1])
    if (why === 'other') {
      hold(25, hand('pinch', 0.55, 2))
      hold(26, hand('open', 0.55, 2))
    } else if (why === 'clock') advance(510)
    else if (why === 'timeout') edge(48, [1])
    else if (why === 'selection') h.events.selectionchange()
    else if (why === 'zoom') {
      h.figma.viewport.zoom = 2
      edge(1, [1])
    } else h.send({ type: why as 'disconnect' | 'hidden' })
    assert.equal(h.card.x, 0, why)
    assert.equal(h.state.preview, undefined, why)
    assert.equal(h.commits, 0, why)
  }
})

test('Уход второй ладони за край не превращает масштаб в панорамирование', async () => {
  const { h, hold, edge } = await setup()
  hold(12, hand('open', 0.3), hand('open', 0.7, 2))
  const v = JSON.stringify(h.figma.viewport)
  edge(12, [2], open)
  edge(18, [2], hand('open', 0.78))
  edge(10, [2], hand('open', 0.59))
  assert.equal(JSON.stringify(h.figma.viewport), v)
  hold(10, hand('open', 0.35), hand('open', 0.65, 2))
  assert.equal(h.figma.viewport.zoom, 1)
})

test('После выхода указателя за край старое попадание не выбирает и не двигает слой', async () => {
  const { h, hold, edge } = await setup()
  hold(10, hand('point', 0.08))
  assert.equal(h.state.map?.candidate, 'Card')
  edge(18, [1])
  hold(8, pinch)
  hold(6, hand('pinch', 0.7))
  assert.equal(h.state.preview, undefined)
  assert.equal(h.card.x, 0)
  assert.equal(h.commits, 0)
})

test('Авто · координаты доступны только до щипка при активном указании в окне Figma', async () => {
  const { h, hold } = await setup()
  Object.assign(h.figma.ui, {
    getPosition: () => ({ windowSpace: { x: 342, y: 12 }, canvasSpace: { x: 12, y: 12 } }),
  })
  hold(9, hand('point', 0.08))
  assert.equal(h.state.map?.armed, true)
  assert.deepEqual(h.state.map?.viewport, { x: 330, y: 0, width: 1000, height: 500 })
  hold(1, hand('pinch', 0.08))
  assert.equal(h.state.map?.viewport, undefined)
  assert.equal(h.commits, 0)
  hold(6, open)
  hold(9, hand('point', 0.08))
  assert.ok(h.state.map?.viewport)
  hold(1)
  assert.equal(h.state.map?.viewport, undefined)
})

test('Авто · из Cover в Card за 0,7 с двумя указательными без перемещения и записи', async () => {
  const { h, hold } = await setup()
  const cover = h.card.children[1]
  Object.assign(cover, {
    name: 'Cover',
    parent: h.card,
    locked: false,
    absoluteTransform: [
      [1, 0, 12],
      [0, 1, 48],
    ],
    absoluteBoundingBox: { x: 12, y: 48, width: 100, height: 28 },
  })
  const point = hand('point', 0.08)
  hold(9, point)
  assert.equal(h.state.map?.candidate, 'Cover')
  assert.equal(h.state.map?.ancestor, 'Card')
  assert.equal(h.page.selection[0], h.card)
  hold(6, hand('pinch', 0.08))
  assert.equal(h.page.selection[0], cover)
  h.events.selectionchange()
  hold(5, open)
  const second = hand('point', 0.7, 2)
  hold(17, point, second)
  assert.equal(h.page.selection[0], cover)
  hold(3, point, second)
  assert.equal(h.page.selection[0], h.card)
  assert.equal(h.commits, 0)
  assert.equal(h.card.x, 0)
  assert.equal(cover.x, 12)
})

test('Свежие кадры без метки края · прежний жест после пропуска продолжает радиус и копию ровно один раз', async () => {
  for (const n of [1, 8, 18])
    for (const mode of ['radius', 'copy']) {
      const { h, hold } = await setup()
      Object.assign(h.card, {
        clone() {
          const c = { ...h.card, id: 'copy' }
          h.page.children = [h.card, c]
          return c
        },
      })
      const grip = mode === 'copy' ? thumb : twoAt(0.8, 0.5)
      hold(18, grip)
      if (mode === 'radius') hold(9, twoAt(0.8, 0.41))
      const before = h.state.preview?.value
      assert.ok(h.state.preview?.changed)
      hold(n)
      hold(3, open)
      assert.equal(h.commits, 0)
      assert.equal(h.state.preview?.value, before)
      hold(8, grip)
      assert.equal(h.state.preview?.value, before)
      hold(8, open)
      await new Promise(setImmediate)
      assert.equal(h.commits, 1, mode + ' ' + n)
      if (mode === 'radius') assert.equal(h.card.topLeftRadius, 2)
      else assert.equal(h.page.children.length, 2)
    }
})

test('Потеря указателя вне ручки не превращает щипок выбора в перенос предыдущего слоя', async () => {
  for (const interruption of ['empty', 'other']) {
    const { h, hold } = await setup()
    hold(5, hand('point', 0.75))
    assert.equal(h.state.handle, undefined)
    if (interruption === 'empty') hold(2)
    else hold(10, hand('other'))
    hold(10, pinch)
    hold(6, hand('pinch', 0.63))
    hold(7, open)
    assert.equal(h.card.x, 0, interruption)
    assert.equal(h.commits, 0)
  }
})
test('Копия · раскрытие с промежуточной неопределённой позой, затем явная ладонь', async () => {
  for (const pose of ['other', 'point'] as const) {
    const { h, hold } = await setup()
    Object.assign(h.card, {
      clone() {
        const c = { ...h.card, id: 'copy' }
        h.page.children = [h.card, c]
        return c
      },
    })
    hold(18, thumb)
    hold(6, hand(pose))
    await new Promise(setImmediate)
    assert.equal(h.commits, 0, pose)
    hold(6, open)
    await new Promise(setImmediate)
    assert.equal(h.commits, 1, pose)
  }
})
