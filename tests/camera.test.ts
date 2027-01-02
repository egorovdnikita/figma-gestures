import test from 'node:test'
import { pinch, fingers } from '../controller/examples'
import assert from 'node:assert/strict'
import { PaletteGesture } from '../plugin/main/palette'
import { Calibration, Tracker, type Detection, type Observed } from '../controller/tracking'

function hand(side = 'Right'): Detection {
  // Координаты синтетической кисти заданы в пикселях кадра 1280×720.
  const points = [
    [620, 540],
    [650, 490],
    [700, 475],
    [725, 438],
    [755, 405],
    [680, 415],
    [680, 352],
    [680, 319],
    [680, 290],
    [640, 410],
    [640, 343],
    [640, 315],
    [640, 280],
    [600, 410],
    [600, 350],
    [600, 321],
    [600, 292],
    [560, 415],
    [560, 362],
    [560, 337],
    [560, 303],
  ].map(([x, y]) => ({ x: x / 1280, y: y / 720 }))
  return { points, side, score: 0.98 }
}
const detect = (tracker: Tracker, detection: Detection, at = 0) =>
  tracker.update([detection], 1280, 720, at)[0]
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)

test('Зеркало применяется один раз, измерения учитывают пропорции кадра и точку 12', () => {
  const input = hand()
  for (const tip of [16, 20]) input.points[tip].y = 460 / 720
  const { hand: h, points } = detect(new Tracker(), input)
  assert.equal(h.pose, 'two')
  near(points[8].x, 1 - 680 / 1280)
  near(points[8].y, 290 / 720)
  near(h.spread, Math.hypot(40, 10) / 120)
  near(h.angle, 0)
})

test('Короткий пропуск сохраняет ID, но первая новая точка не тянется к старой', () => {
  const input = hand()
  const tracker = new Tracker()
  const first = detect(tracker, input)
  input.points.forEach((p) => (p.x += 0.05))
  const second = detect(tracker, input, 40)
  near(second.hand.x, first.hand.x - 0.05 * (1 - Math.exp(-1)))
  assert.equal(first.hand.id, second.hand.id)
  input.score = 0.3
  assert.deepEqual(tracker.update([input], 1280, 720, 80), [])
  input.score = 0.9
  const third = detect(tracker, input, 120)
  assert.equal(third.hand.id, second.hand.id)
  near(third.hand.x, first.hand.x - 0.05)
  assert.notEqual(third.hand.id, detect(tracker, input, 750).hand.id)
})

test('После пропуска до 280 мс возвращается только ID близкой кисти на той же стороне', () => {
  const tracker = new Tracker()
  const handA = hand()
  const original = detect(tracker, handA)
  for (let at = 40; at < 280; at += 40) {
    // Нельзя имитировать движение, удержание или подтверждение, пока кисти нет.
    assert.deepEqual(tracker.update([], 1280, 720, at), [])
  }
  handA.points.forEach((point) => {
    point.x += 0.025
  })
  const back = detect(tracker, handA, 280)
  assert.equal(back.hand.id, original.hand.id)
  near(back.hand.x, original.hand.x - 0.025)
  assert.deepEqual(tracker.update([], 1280, 720, 320), [])
  assert.notEqual(detect(tracker, handA, 570).hand.id, original.hand.id)
})

test('Другая сторона, скачок положения и неоднозначная метка исключают возврат ID', () => {
  for (const change of ['side', 'jump', 'duplicate', 'shape']) {
    const tracker = new Tracker()
    const input = hand()
    const original = detect(tracker, input)
    const missing = change === 'duplicate' ? [hand(), hand()] : []
    assert.deepEqual(tracker.update(missing, 1280, 720, 40), [])
    if (change === 'side') input.side = 'Left'
    if (change === 'jump')
      input.points.forEach((p) => {
        p.x += 0.17
      })
    if (change === 'shape') input.points[9].y -= 0.22
    assert.notEqual(detect(tracker, input, 80).hand.id, original.hand.id, change)
  }
})

test('Небольшое дрожание согнутых пальцев не сбрасывает Интервал', () => {
  const input = hand()
  const tracker = new Tracker()
  function fingertips(y: number[]) {
    y.forEach((value, i) => {
      input.points[8 + i * 4].y = value / 720
    })
  }
  // Два поднятых пальца чуть согнуты, кончики остальных рядом со средними суставами.
  fingertips([340, 331, 345, 357])
  assert.equal(detect(tracker, input).hand.pose, 'two')
  // Поза на границе различимости может удерживаться, но не начинать новый захват.
  fingertips([346, 337, 339, 351])
  assert.notEqual(detect(new Tracker(), input).hand.pose, 'two')
  for (let t = 40; t <= 520; t += 40) assert.equal(detect(tracker, input, t).hand.pose, 'two')
  // Выпрямленные пальцы и кулак должны немедленно выйти из зоны удержания.
  assert.equal(detect(tracker, hand(), 680).hand.pose, 'open')
  const closed = hand()
  fold(closed, 8, 12, 16, 20)
  closed.points[4] = { ...closed.points[8] }
  assert.equal(detect(tracker, closed, 840).hand.pose, 'fist')
})

test('Краткий пропуск сохраняет ID кисти, но не переносит кулак на следующий кадр', () => {
  const tracker = new Tracker()
  const input = hand()
  fold(input, 8, 12, 16, 20)
  input.points[4] = { ...input.points[8] }
  const fist = detect(tracker, input).hand
  assert.equal(fist.pose, 'fist')
  assert.deepEqual(tracker.update([], 1280, 720, 40), [])
  const next = hand()
  fold(next, 16, 20)
  const restored = detect(tracker, next, 80).hand
  assert.equal(restored.id, fist.id)
  assert.equal(restored.pose, 'two')
})

test('Две кисти сохраняют свои ID, пропуск одной не удваивает вторую', () => {
  const tracker = new Tracker()
  const left = hand('Left')
  const right = hand()
  left.points.forEach((point) => {
    point.x -= 0.25
  })
  const original = tracker.update([left, right], 1280, 720, 0).map((o) => o.hand.id)
  assert.deepEqual(
    tracker.update([right], 1280, 720, 40).map((o) => o.hand.id),
    original.slice(1),
  )
  assert.deepEqual(
    tracker.update([right, left], 1280, 720, 80).map((o) => o.hand.id),
    original,
  )
})

test('Неоднозначная идентичность и частично обрезанная кисть не отправляются', () => {
  const tracker = new Tracker()
  const left = hand('Left')
  left.points.forEach((p) => (p.x -= 0.24))
  const first = tracker.update([left, hand()], 1280, 720, 0)
  const second = tracker.update([hand(), left], 1280, 720, 40)
  assert.equal(first.length, 2)
  assert.deepEqual(
    first.map((o) => o.hand.id),
    second.map((o) => o.hand.id),
  )
  assert.deepEqual(tracker.update([hand(), hand()], 1280, 720, 80), [])
  const bad = hand()
  bad.points[0].x = -0.1
  assert.deepEqual(tracker.update([bad], 1280, 720, 100), [])
})

test('Калибровка требует непрерывного удержания и сбрасывается с сеансом', () => {
  const sample: Observed = detect(new Tracker(), hand())
  const calibration = new Calibration()
  let time = 0
  const hold = (frames: number) => {
    for (let i = 0; i < frames; i++) calibration.update([sample], (time += 40))
  }
  hold(10)
  calibration.update([], (time += 40))
  hold(8)
  assert.equal(calibration.stage, 0)
  hold(8)
  assert.equal(calibration.stage, 1)
  sample.hand.pose = 'pinch'
  sample.pinch = 0.12
  hold(10)
  sample.hand.pose = 'open'
  sample.pinch = 0.82
  hold(10)
  sample.pair = true
  sample.hand.spread = 0.25
  hold(10)
  sample.hand.spread = 0.6
  hold(10)
  assert.ok(calibration.ready)
  assert.deepEqual(calibration.spreadRange, [0.25, 0.6])
  assert.notDeepEqual(calibration.pinchRange, [0.25, 0.4])
  assert.equal(new Calibration().spreadRange, null)
})

function fold(input: Detection, ...tips: number[]) {
  for (const tip of tips) input.points[tip].y = 450 / 720
}

test('Кулак с перекрытием пальцев не становится щипком или поднятым большим пальцем', () => {
  const input = hand()
  fold(input, 8, 12, 16, 20)
  input.points[4] = { ...input.points[8] }
  assert.equal(detect(new Tracker(), input).hand.pose, 'fist')
  input.points[4] = { x: 730 / 1280, y: 310 / 720 }
  input.points[3] = { x: 725 / 1280, y: 365 / 720 }
  assert.equal(detect(new Tracker(), input).hand.pose, 'thumb')
  input.points[4].y = 430 / 720
  input.points[4].x = 800 / 1280
  assert.equal(detect(new Tracker(), input).hand.pose, 'other')
})

test('Щипок удерживается в зоне гистерезиса и отпускается выше 0,40', () => {
  const input = hand()
  fold(input, 12, 16, 20)
  const tracker = new Tracker()
  const when = (distance: number, time: number) => {
    input.points[4] = { x: input.points[8].x + (distance * 120) / 1280, y: input.points[8].y }
    return detect(tracker, input, time).hand.pose
  }
  assert.equal(when(0.3, 0), 'point')
  assert.equal(when(0.2, 150), 'pinch')
  assert.equal(when(0.34, 300), 'pinch')
  assert.equal(when(0.47, 450), 'point')
  assert.equal(when(0.3, 600), 'point')
})

// Подаём в трекер те же 21 точку, которые видит пользователь на подсказках.
// Меняем только масштаб, положение в кадре и сторону ладони.
function example(points: number[][], side = 'Right', shift = 0): Detection {
  return {
    score: 0.96,
    side,
    points: points.map(([x, y]) => ({
      x: (640 + (side === 'Right' ? -1 : 1) * (x - 60) * 3 - shift) / 1280,
      y: (150 + y * 3) / 720,
    })),
  }
}

test('Все три кадра подсказки перемещения распознаются обеими руками', async () => {
  const { Gesture } = await import('../shared/gesture')
  for (const side of ['Left', 'Right']) {
    const tracker = new Tracker()
    const gesture = new Gesture()
    let time = 0
    const input = (points: number[][], shift: number) => {
      const h = detect(tracker, example(points, side, shift), time).hand
      gesture.update({ hands: [h], time }, 'move', 1, 1280, 720)
      time += 40
      return h.pose
    }
    for (let n = 0; n < 8; n++) assert.equal(input(pinch, 0), 'pinch')
    assert.equal(gesture.phase, 'drag')
    assert.equal(gesture.change.dx, 0)
    for (let n = 1; n <= 8; n++) assert.equal(input(pinch, n * 10), 'pinch')
    assert.ok(gesture.change.dx > 60)
    for (let n = 0; n < 8; n++) input(fingers, 80)
    assert.equal(gesture.phase, 'review')
    assert.equal(input(fingers, 80), 'point')
  }
})

test('Согнутый указательный с видимым контактом за краем ладони остаётся щипком', () => {
  for (const side of ['Left', 'Right']) {
    const tracker = new Tracker()
    const input = example(pinch, side)
    input.points[8].y += 26 / 720
    input.points[4] = { ...input.points[8] }
    assert.equal(detect(tracker, input).hand.pose, 'pinch')
    for (let t = 40; t < 500; t += 40) {
      input.points.forEach((p) => {
        p.x += 0.005
      })
      input.points[8].y += ((t % 80 ? 1 : -1) * 3) / 720
      assert.equal(detect(tracker, input, t).hand.pose, 'pinch')
    }
  }
})

test('Короткий пропуск и единичный выброс не обрывают удержание в зоне 0,25–0,40', () => {
  const tracker = new Tracker()
  const input = hand()
  fold(input, 12, 16, 20)
  const at = (t: number, ratio: number) => {
    input.points[4] = { x: input.points[8].x + (ratio * 120) / 1280, y: input.points[8].y }
    return detect(tracker, input, t).hand.pose
  }
  assert.equal(at(0, 0.2), 'pinch')
  assert.deepEqual(tracker.update([], 1280, 720, 40), [])
  assert.equal(at(80, 0.33), 'pinch')
  at(120, 0.49)
  assert.equal(at(160, 0.3), 'pinch')
  assert.equal(at(240, 0.7), 'point')
  assert.equal(at(320, 0.3), 'point')
})

test('Неразличимое перекрытие не выдаёт ложный щипок и не стирает свежий порог отпускания', () => {
  const tracker = new Tracker()
  const at = (time: number, distance: number) => {
    const input = hand()
    fold(input, 16, 20)
    input.points[4] = { x: input.points[8].x + (distance * 120) / 1280, y: input.points[8].y }
    return detect(tracker, input, time).hand.pose
  }
  const overlap = hand()
  fold(overlap, 8, 16, 20)
  overlap.points[4] = { ...overlap.points[8] }
  assert.equal(at(0, 0.15), 'pinch')
  assert.equal(detect(tracker, overlap, 80).hand.pose, 'other')
  assert.equal(at(160, 0.34), 'pinch')
  assert.deepEqual(tracker.update([], 1280, 720, 200), [])
  assert.notEqual(at(360, 0.34), 'pinch')
})

test('Кулак, смена руки и неоднозначные точки не наследуют удержанный щипок', () => {
  const tracker = new Tracker()
  const input = hand()
  fold(input, 12, 16, 20)
  input.points[4] = { ...input.points[8] }
  assert.equal(detect(tracker, input).hand.pose, 'pinch')
  const closed = hand()
  fold(closed, 8, 12, 16, 20)
  closed.points[4] = { ...closed.points[8] }
  assert.equal(detect(tracker, closed, 140).hand.pose, 'fist')
  input.points[4].x += (0.3 * 120) / 1280
  assert.notEqual(detect(tracker, input, 220).hand.pose, 'pinch')
  assert.deepEqual(tracker.update([input, input], 1280, 720, 260), [])
  input.side = 'Left'
  assert.notEqual(detect(tracker, input, 300).hand.pose, 'pinch')
})

function pointingAt(x: number, y: number) {
  const input = hand()
  fold(input, 12, 16, 20)
  const dx = 1 - x - input.points[8].x
  const dy = y - input.points[8].y
  for (const p of input.points) {
    p.x += dx
    p.y += dy
  }
  return input
}

test('Указатель достаёт до углов миниатюры с запястьем в кадре. Схема руки остаётся на месте', () => {
  for (const [x, y, u, v] of [
    [0.26, 0.14, 0, 0],
    [0.74, 0.14, 1, 0],
    [0.5, 0.36, 0.5, 0.5],
    [0.26, 0.58, 0, 1],
    [0.74, 0.58, 1, 1],
    [0.8, 0.61, 1, 1],
    [0.2, 0.09, 0, 0],
  ]) {
    const { hand: h, points } = detect(new Tracker(), pointingAt(x, y))
    assert.equal(h.pose, 'point')
    near(h.x, u)
    near(h.y, v)
    near(points[8].x, x)
    near(points[8].y, y)
    assert.ok(points[0].y < 1)
  }
})

test('Все плитки и клавиши доступны в средней части кадра на камерах 16:9 и 4:3', async () => {
  const { PaletteGesture } = await import('../plugin/main/palette')
  for (const width of [1280, 960]) {
    for (const [cols, rows] of [
      [3, 3],
      [3, 4],
      [7, 6],
    ]) {
      const palette = new PaletteGesture({ x: 0, y: 0, width: 800, height: 600 })
      if (rows === 3) palette.view.menu = 'layout'
      if (cols === 7) Object.assign(palette.view, { phase: 'type', keyboard: 'ru', tool: 'text' })
      const tracker = new Tracker()
      let time = 0
      for (let i = 0; i < rows * cols; i++) {
        const x = 0.26 + (0.48 * ((i % cols) + 0.5)) / cols
        const y = 0.14 + (0.44 * (Math.floor(i / cols) + 0.5)) / rows
        const input = pointingAt(x, y)
        for (let n = 0; n < 12; n++) {
          const [{ hand }] = tracker.update([input], width, 720, (time += 33))
          assert.equal(hand.pose, 'point')
          palette.update({ time, hands: [hand] })
        }
        assert.equal(palette.view.index, i)
      }
    }
  }
})

test('Калибровка и Интервал от сырых точек кисти до замороженного шага и одного подтверждения', async () => {
  const { Gesture } = await import('../shared/gesture')
  const model = new Tracker()
  const gesture = new Gesture()
  const input = hand()
  let time = 0
  let confirmations = 0
  function hold(frames: number, active = false) {
    for (let i = 0; i < frames; i++) {
      const { hand } = detect(model, input, (time += 40))
      if (!active) continue
      const result = gesture.update({ hands: [hand], time }, 'gap', 4, 1920, 1080)
      if (result === 'confirm') confirmations++
    }
  }
  hold(16)
  const thumb = input.points[4]
  input.points[4] = { ...input.points[8] }
  hold(16)
  input.points[4] = thumb
  hold(16)
  fold(input, 16, 20)
  hold(16)
  input.points[8].x += 44 / 1280
  hold(16)
  assert.ok(model.calibration.ready)
  hold(10, true)
  assert.equal(gesture.change.delta, 0)
  input.points[8].x += 14.4 / 1280
  hold(18, true)
  assert.equal(gesture.phase, 'review')
  assert.equal(gesture.change.delta, 4)
  fold(input, 8, 12)
  input.points[8].x = 680 / 1280
  input.points[4] = { ...input.points[8] }
  hold(80, true)
  assert.equal(gesture.change.delta, 4)
  assert.equal(confirmations, 1)
})

test('Точки Vision через Tracker до Card. Поворот кисти, обе стороны, потеря в кадре и перенос одним жестом', async () => {
  const { host } = await import('./host')
  const { observation } = await import('../shared/camera')
  for (const side of ['Left', 'Right']) {
    let t = 100000
    const h = await host(() => t)
    h.figma.viewport.bounds.width = 1280
    h.figma.viewport.bounds.height = 720
    for (const type of ['connect', 'paired', 'ready'] as const) h.send({ type })
    h.send({ type: 'mode', mode: 'move', axis: 'all', step: 1 })
    h.send({ type: 'start' })
    const tracker = new Tracker()
    function input(shape: number[][], shift = 0, weak = false) {
      const points = example(shape, side).points
      const joints = points.map(({ x, y }, i) => {
        const u = (x - 0.5) * 1280,
          v = (y - 0.5) * 720
        const a = 0.42
        return [
          0.5 + (u * Math.cos(a) - v * Math.sin(a) - shift) / 1280,
          0.5 + (u * Math.sin(a) + v * Math.cos(a)) / 720,
          weak && i === 4 ? 0.08 : 0.96,
        ]
      })
      const data = observation({ width: 1280, height: 720, time: (t += 40), hands: [{ side, joints }] })
      const hands = tracker.update(data.detections, 1280, 720, t).map((o) => o.hand)
      h.send({ type: 'frame', hands, time: t })
    }
    for (let i = 0; i < 10; i++) input(pinch)
    for (let i = 1; i <= 8; i++) input(pinch, i * 8)
    for (let i = 0; i < 6; i++) input(pinch, 64)
    assert.ok(Math.abs(h.card.x - 64) <= 3)
    const prior = h.card.x
    input(pinch, 68, true)
    assert.equal(h.state.tracking, false)
    for (let i = 0; i < 7; i++) input(pinch, 74)
    assert.equal(h.card.x, prior)
    for (let i = 0; i < 10; i++) input(fingers, 74)
    assert.ok(Math.abs(h.card.x - 64) <= 3)
    assert.equal(h.commits, 1)
    assert.equal(h.state.tx, undefined)
  }
})

test('Перекрытие ладоней и подмена сторон блокируют жесты до разделения рук', () => {
  const tracker = new Tracker()
  const pair = (gap: number) => {
    const a = hand('Left'),
      b = hand()
    a.points.forEach((p) => (p.x -= gap / 2))
    b.points.forEach((p) => (p.x += gap / 2))
    return [a, b]
  }
  const read = (input: Detection[], t: number) => tracker.update(input, 1280, 720, t).map((x) => x.hand.id)
  const ids = read(pair(0.22), 0)
  assert.equal(ids.length, 2)
  assert.deepEqual(read(pair(-0.22), 40), [])
  assert.ok(tracker.overlap)
  assert.deepEqual(read(pair(0.22).reverse(), 80), ids)
  assert.deepEqual(read(pair(0.12), 120), ids)
  for (let t = 160; t <= 280; t += 40) {
    assert.deepEqual(read(pair(0.02), t), [])
    assert.ok(tracker.overlap)
  }
  assert.deepEqual(read(pair(0.12), 320), ids)
  assert.equal(tracker.overlap, false)
  assert.deepEqual(read(pair(0), 360), [])
  assert.deepEqual(read(pair(0), 700), [])
  assert.ok(read(pair(0.12), 740).every((id) => !ids.includes(id)))
})

function unevenPair(weakerSide: string, ratio: number) {
  return ['Left', 'Right'].map((side) => {
    const d = example(pinch, side, side === 'Right' ? 260 : -260)
    if (side === weakerSide) {
      const p = d.points
      const palm = Math.hypot((p[5].x - p[17].x) * 1280, (p[5].y - p[17].y) * 720)
      p[4] = { x: p[8].x + ((side === 'Right' ? 1 : -1) * ratio * palm) / 1280, y: p[8].y }
    }
    return d
  })
}

test('Щипки разной плотности. Вторая кисть подтверждает контакт по своим точкам в любом порядке', () => {
  for (const side of ['Left', 'Right']) {
    const tracker = new Tracker()
    const pair = unevenPair(side, 0.3)
    const sample = (at: number) => tracker.update(at % 80 === 0 ? pair : [...pair].reverse(), 1280, 720, at)
    const count = (obs: Observed[]) => obs.filter((o) => o.hand.pose === 'pinch').length
    assert.equal(count(sample(0)), 1)
    assert.equal(count(sample(40)), 1)
    const result = sample(120)
    assert.equal(count(result), 2)
    for (const { hand: h, points: p } of result) {
      near(h.x, (p[4].x + p[8].x) / 2)
      near(h.y, (p[4].y + p[8].y) / 2)
    }
    const solo = pair.filter((d) => d.side === side)
    assert.equal(count(tracker.update(solo, 1280, 720, 160)), 0)
    assert.equal(count(sample(200)), 1)
    assert.equal(count(sample(240)), 1)
    assert.equal(count(sample(320)), 2)
    assert.deepEqual(tracker.update([], 1280, 720, 360), [])
    assert.equal(count(sample(400)), 1)
  }
})

test('Вторая поза не подменяется щипком при кулаке, открытой ладони, разведённых пальцах и слабых точках', () => {
  for (const other of ['open', 'fist', 'apart', 'weak', 'point', 'duplicate', 'both']) {
    const tracker = new Tracker()
    const [a, b] = unevenPair('Right', other === 'apart' ? 0.47 : 0.3)
    if (other === 'open' || other === 'fist') {
      const d = hand('Right')
      d.points.forEach((p) => (p.x -= 0.2))
      if (other === 'fist') fold(d, 8, 12, 16, 20)
      d.points[4] = { x: d.points[8].x + (other === 'fist' ? 0 : (0.3 * 120) / 1280), y: d.points[8].y }
      b.points = d.points
    }
    if (other === 'weak') b.score = 0.1
    if (other === 'point') b.points = example(fingers, 'Right', 260).points
    if (other === 'duplicate') b.side = a.side
    if (other === 'both') a.points = unevenPair('Left', 0.3)[0].points
    for (let t = 0; t < 1000; t += 40) {
      const frame = tracker.update([a, b], 1280, 720, t)
      assert.ok(frame.filter((o) => o.hand.pose === 'pinch').length < 2, other)
    }
  }
})

test('Подсказка называет сторону зеркального кадра, а не порядок получения рук', async () => {
  const { secondPinchHint } = await import('../controller/pair')
  for (const side of ['Left', 'Right']) {
    const tracker = new Tracker()
    const input = unevenPair(side, 0.3)
    const pair = tracker.update(input, 1280, 720, 0)
    const expected = side === 'Left' ? /слева/ : /справа/
    assert.match(secondPinchHint(pair), expected)
    assert.match(secondPinchHint(pair.reverse()), expected)
    tracker.update(input, 1280, 720, 40)
    assert.equal(secondPinchHint(tracker.update(input, 1280, 720, 80)), '')
  }
})

test('Точность. От 21 точки до шага ±4 px при 20 и 30 кадрах/с без калибровки', async () => {
  const { Gesture } = await import('../shared/gesture')
  for (const fps of [20, 30]) {
    for (const sign of [-1, 1]) {
      const tracker = new Tracker()
      const gesture = new Gesture()
      let frame = 0
      const feed = (n: number, shift: number, open = false) => {
        for (let i = 0; i < n; i++) {
          const input = hand()
          if (!open) fold(input, 16, 20)
          // Двигаем всю кисть. Добавляем дрожание на 3 пикселя в кадре 1280 × 720.
          for (const point of input.points) point.y -= (shift + (i % 2 ? 3 : -3)) / 720
          const time = Math.round((++frame * 1000) / fps)
          const { hand: observation } = detect(tracker, input, time)
          gesture.update({ hands: [observation], time }, 'padding', 4, 1280, 720, 160, true)
        }
      }
      feed(fps, 30)
      assert.equal(gesture.change.delta, 0)
      feed(fps * 2, 30 + sign * 54)
      assert.equal(gesture.change.delta, sign * 4)
      feed(2, 30 - sign * 28)
      feed(Math.ceil(fps * 0.3), 0, true)
      assert.equal(gesture.phase, 'review')
      assert.equal(gesture.change.delta, sign * 4)
    }
  }
})

test('При выходе за каждый из четырёх краёв можно вернуться ближе к центру той же кистью', async () => {
  const { nearestEdge } = await import('../controller/tracking')
  for (const [dx, dy, border] of [
    [-530, 0, 'right'],
    [485, 0, 'left'],
    [0, -240, 'top'],
    [0, 150, 'bottom'],
  ] as const) {
    const tracker = new Tracker()
    const raw = hand()
    raw.points.forEach((p) => {
      p.x += dx / 1280
      p.y += dy / 720
    })
    const first = detect(tracker, raw, 0)
    assert.equal(nearestEdge(first.points, 1280, 720), border)
    for (let t = 40; t < 1480; t += 40) {
      assert.deepEqual(tracker.update([], 1280, 720, t), [])
      assert.deepEqual(tracker.edgeIds, [first.hand.id])
    }
    const back = detect(tracker, hand(), 1480)
    assert.equal(back.hand.id, first.hand.id, border)
    assert.deepEqual(tracker.edgeIds, [])
    near(back.hand.x, 0.5)
  }
})

test('Край не позволяет продолжить другой рукой, после подмены, паузы потока или истечения времени', () => {
  for (const why of ['side', 'shape', 'duplicate', 'time', 'gap']) {
    const tracker = new Tracker()
    const input = hand()
    input.points.forEach((p) => (p.x += 485 / 1280))
    const { id } = detect(tracker, input).hand
    let t = 40
    for (; t < (why === 'time' ? 2700 : 900); t += 40) tracker.update([], 1280, 720, t)
    const current = hand()
    if (why === 'side') current.side = 'Left'
    if (why === 'shape') current.points[9].y -= 0.22
    if (why === 'duplicate') tracker.update([current, current], 1280, 720, t)
    if (why === 'gap') t += 510
    assert.notEqual(detect(tracker, current, t + 40).hand.id, id, why)
  }
})

test('Выход синтетических точек за край → пустые кадры → новый захват в центре без отката и скачка', async () => {
  const { host } = await import('./host')
  const { observation } = await import('../shared/camera')
  let t = 100000
  const h = await host(() => t)
  for (const type of ['connect', 'paired', 'ready', 'handsFree'] as const) h.send({ type })
  const tracker = new Tracker()
  function feed(n: number, shift: number, shape = pinch) {
    for (let i = 0; i < n; i++) {
      const input = example(shape, 'Right', shift)
      const data = observation({
        width: 1280,
        height: 720,
        time: (t += 40),
        hands: [{ side: input.side, joints: input.points.map((p) => [p.x, p.y, 0.98]) }],
      })
      const samples = tracker.update(data.detections, 1280, 720, t)
      h.send({
        type: 'frame',
        time: t,
        hands: samples.map((o) => o.hand),
        edgeIds: tracker.edgeIds.length ? tracker.edgeIds : undefined,
      })
      h.events.timer()
    }
  }
  feed(9, 330)
  feed(8, 505)
  const prior = h.card.x
  assert.ok(prior > 100)
  feed(32, 590)
  assert.equal(h.card.x, prior)
  assert.ok(h.state.edgeRemaining)
  feed(8, 40)
  assert.equal(h.state.edgeRemaining, undefined)
  assert.equal(h.card.x, prior)
  feed(9, 104)
  assert.ok(
    Math.abs(h.card.x - prior - 50) < 2,
    JSON.stringify([prior, h.card.x, h.state.hint, h.state.preview?.value]),
  )
  feed(10, 104, fingers)
  assert.equal(h.commits, 1)
})

async function edgeScene() {
  const { host } = await import('./host')
  const { observation } = await import('../shared/camera')
  let time = 100000
  const h = await host(() => time)
  for (const type of ['connect', 'paired', 'ready', 'handsFree'] as const) h.send({ type })
  const tracker = new Tracker()
  tracker.calibration.useRange()
  function feed(n: number, input: Detection, dy: number, missing: number[] = [], second?: Detection) {
    for (let i = 0; i < n; i++) {
      const data = observation({
        time: (time += 40),
        width: 1280,
        height: 720,
        hands: [input, ...(second ? [second] : [])].map((d, k) => ({
          side: d.side,
          joints: d.points.map((p, j) =>
            !k && missing.includes(j) ? [0, 0, 0] : [p.x, p.y + (k ? 0 : dy / 720), 0.98],
          ),
        })),
      })
      const full = tracker.update(data.detections, 1280, 720, time, data.fragments)
      const hands = [...full, ...tracker.partials].map((o) => o.hand).sort((a, b) => a.id - b.id)
      h.send({
        type: 'frame',
        time,
        hands,
        partial: tracker.partials.length ? true : undefined,
        edgeIds: tracker.edgeIds.length ? tracker.edgeIds : undefined,
      })
      h.events.timer()
    }
  }
  return { tracker, h, feed, advance: () => (time += 40) }
}

test('Верх и низ · два пальца меняют значение за краем без смены режима или записи', async () => {
  for (const dir of [-1, 1]) {
    const { tracker, h, feed } = await edgeScene()
    const pair = hand()
    fold(pair, 16, 20)
    const start = dir < 0 ? -264 : 164
    feed(10, pair, start)
    assert.equal(h.state.mode, 'padding')
    const initial = h.state.preview!.value
    feed(10, pair, start + dir * 60)
    const part = tracker.partials[0]
    assert.equal(part.edge, dir < 0 ? 'top' : 'bottom')
    assert.equal(part.hand.pose, 'two')
    assert.equal(part.points[dir < 0 ? 8 : 0], null)
    assert.ok(Math.abs(h.state.dial! + dir) < 0.05)
    assert.notEqual(h.state.preview?.value, initial)
    assert.equal(h.state.edgeRemaining, undefined)
    assert.equal(h.commits, 0)
    feed(10, pair, start)
    assert.equal(tracker.partials.length, 0)
    assert.ok(Math.abs(h.state.dial!) < 0.05)
    assert.equal(h.state.preview?.value, initial)
    assert.equal(h.commits, 0)
  }
})

test('Перенос Card вверх и вниз с 11 видимыми суставами, затем отпускание полной кистью', async () => {
  for (const dir of [-1, 1]) {
    const { tracker, h, feed } = await edgeScene()
    const grip = example(pinch)
    if (dir < 0) grip.points.forEach((p) => (p.y = 1 - p.y))
    const start = dir < 0 ? -275 : 275
    feed(10, grip, start)
    const y = h.card.y
    feed(10, grip, start + dir * 50, [0, 1, 2, 11, 12, 14, 15, 16, 19, 20])
    assert.equal(tracker.partials[0]?.points.filter(Boolean).length, 11)
    assert.ok((h.card.y - y) * dir > 20)
    const end = h.card.y
    feed(10, grip, start + dir * 75, [0, 1, 2, 11, 12, 14, 15, 16, 19, 20])
    assert.ok((h.card.y - end) * dir > 10)
    assert.equal(h.commits, 0)
    const release = example(fingers)
    if (dir < 0) release.points.forEach((p) => (p.y = 1 - p.y))
    feed(10, release, start)
    assert.equal(h.commits, 1)
  }
})

test('Ненадёжный щипок и перекрытие у края не двигают Card и не подтверждают перенос', async () => {
  for (const why of ['tip', 'side', 'overlap', 'jump', 'duplicate', 'release']) {
    const { tracker, h, feed } = await edgeScene()
    const grip = example(pinch)
    feed(10, grip, 278)
    const y = h.card.y
    if (why === 'side') grip.side = 'Left'
    if (why === 'jump') grip.points.forEach((p) => (p.x += 0.23))
    if (why === 'release') grip.points[4].x -= 0.1
    feed(
      6,
      grip,
      320,
      why === 'tip' ? [8] : [],
      why === 'duplicate'
        ? grip
        : why === 'overlap'
          ? { ...grip, side: 'Left', points: grip.points.map((p) => ({ ...p, y: p.y + 277 / 720 })) }
          : undefined,
    )
    assert.equal(tracker.partials.length, 0, why)
    assert.equal(h.card.y, y, why)
    assert.equal(h.commits, 0, why)
  }
})

test('Неполная кисть не запускает правку, не калибрует и не подтверждает отпускание', async () => {
  const { tracker, h, feed, advance } = await edgeScene()
  feed(12, example(pinch), 320)
  assert.equal(tracker.partials.length, 0)
  assert.equal(h.state.preview, undefined)
  feed(12, example(pinch), 280)
  assert.ok(h.state.preview)
  for (let i = 0; i < 8; i++) {
    h.send({
      type: 'frame',
      time: advance(),
      partial: true,
      hands: [{ id: 1, x: 0.4, y: 0.8, pose: 'open', angle: 0, spread: 0.2 }],
    })
    h.events.timer()
  }
  assert.ok(h.state.edgeRemaining)
  assert.equal(h.commits, 0)
  const cal = new Tracker()
  const input = hand()
  detect(cal, input)
  for (let t = 40; t <= 800; t += 40) {
    cal.update([], 1280, 720, t, [
      { side: 'Right', points: input.points.map((p, i) => (i === 0 ? null : p)) },
    ])
    assert.deepEqual(cal.partials, [])
  }
  assert.equal(cal.calibration.stage, 0)
})

test('Два щипка · частичное запястье не переключает размер на перенос', async () => {
  const { tracker, h, feed } = await edgeScene()
  const left = example(pinch, 'Left', -260)
  const right = example(pinch, 'Right', 260)
  feed(14, right, 275, [], left)
  assert.equal(h.state.mode, 'size')
  const value = h.state.preview!.value
  for (let j = 0; j < 4; j++) {
    right.points.forEach((p) => (p.x += 25 / 1280))
    feed(4, right, 325, [], left)
  }
  assert.equal(tracker.partials.length, 1)
  assert.equal(h.state.mode, 'size')
  assert.equal(h.state.edgeRemaining, undefined)
  assert.ok(h.state.preview?.changed)
  assert.notEqual(h.state.preview?.value, value)
  assert.equal(h.commits, 0)
})

test('Ладонь за краем продолжает обзор, слабая точка в центре и подмена кисти исключают захват', async () => {
  const { tracker, h, feed } = await edgeScene()
  const palm = hand()
  feed(10, palm, -260)
  const before = h.figma.viewport.center.y
  feed(8, palm, -320)
  assert.equal(tracker.partials[0]?.hand.pose, 'open')
  assert.notEqual(h.figma.viewport.center.y, before)
  const id = tracker.partials[0].hand.id
  palm.points.forEach((p) => (p.y -= 260 / 720))
  palm.points[17].x -= 0.18
  assert.notEqual(detect(tracker, palm, 100760).hand.id, id)
  const grip = example(pinch)
  feed(12, grip, 0)
  feed(4, grip, 15, [0])
  assert.deepEqual(tracker.partials, [])
})

test('Единичный пропуск у края · видимый щипок восстанавливает перенос без возвращения запястья', async () => {
  const { tracker, h, feed } = await edgeScene()
  const grip = example(pinch)
  feed(12, grip, 278)
  feed(8, grip, 320)
  const y = h.card.y
  feed(1, grip, 320, [8])
  assert.ok(h.state.edgeRemaining)
  feed(9, grip, 340)
  assert.equal(tracker.partials.length, 1)
  assert.equal(h.state.edgeRemaining, undefined)
  assert.equal(h.card.y, y)
  feed(10, grip, 360)
  assert.ok(h.card.y > y)
  assert.equal(h.commits, 0)
})

test('Размер · кисть постепенно уходит за боковой край и возвращается без скачка', async () => {
  for (const sign of [-1, 1]) {
    const { tracker, h, feed } = await edgeScene()
    const fixed = example(pinch, sign === 1 ? 'Left' : 'Right', -sign * 210)
    const moving = (x: number) => example(pinch, sign === 1 ? 'Right' : 'Left', sign * x)
    feed(12, moving(220), 0, [], fixed)
    assert.equal(h.state.mode, 'size')
    for (let x = 230; x <= 690; x += 10) {
      feed(1, moving(x), 0, [], fixed)
      assert.equal(tracker.overlap, false, 'выход кисти на ' + x)
    }
    const before = h.state.preview?.value
    assert.ok(before)
    feed(25, fixed, 0)
    assert.ok(h.state.edgeRemaining)
    assert.equal(h.state.preview?.value, before)
    assert.equal(h.state.mode, 'size')
    feed(10, moving(280), 0, [], fixed)
    assert.equal(h.state.edgeRemaining, undefined)
    assert.equal(h.state.preview?.value, before)
    feed(10, moving(240), 0, [], fixed)
    assert.ok(h.state.preview?.changed)
    assert.notEqual(h.state.preview.value, before)
    assert.equal(h.state.mode, 'size')
    assert.equal(h.figma.viewport.zoom, 1)
    assert.equal(h.commits, 0)
  }
})

test('Наведение · сгибание указательного не уводит цель до контакта, суставы продолжают двигаться', () => {
  for (const width of [1280, 960]) {
    const input = pointingAt(0.5, 0.36)
    const tracker = new Tracker()
    let time = 0
    const next = () => tracker.update([input], width, 720, (time += 33))[0]
    for (let i = 0; i < 9; i++) next()
    const origin = next().hand
    // Неподвижные костяшки, палец уходит вправо и вниз на пути к большому.
    for (let i = 0; i < 7; i++) {
      input.points[8].x += 4 / 1280
      input.points[8].y += 5 / 720
      input.points[4].y -= 5 / 720
      const o = next()
      assert.equal(o.hand.pose, 'point')
      assert.ok(o.points[8].y > 0.36)
      near(o.hand.x, origin.x)
      near(o.hand.y, origin.y)
    }
    input.points[4] = { ...input.points[8] }
    for (let i = 0; i < 4; i++) next()
    const contact = next().hand
    assert.equal(contact.pose, 'pinch')
    assert.ok(Math.abs(contact.y - origin.y) > 0.05)
  }
})
test('Наведение · перемещение всей руки и смена цели не задерживаются', () => {
  const tracker = new Tracker(),
    input = pointingAt(0.5, 0.36)
  for (let i = 0; i < 9; i++) detect(tracker, input, i * 40)
  for (const p of input.points) {
    p.x += 0.04
    p.y += 0.04
  }
  const o = detect(tracker, input, 360)
  near(o.hand.x, (o.points[8].x - 0.26) / 0.48)
  near(o.hand.y, (o.points[8].y - 0.14) / 0.44)
})

test('От суставов до панели · сведение пальцев сохраняет угол фигуры и букву у границы', async () => {
  const { PaletteGesture } = await import('../plugin/main/palette')
  for (const typing of [false, true]) {
    const tracker = new Tracker()
    const palette = new PaletteGesture({ x: 0, y: 0, width: 1000, height: 500 })
    Object.assign(
      palette.view,
      typing
        ? { phase: 'type', tool: 'text', keyboard: 'ru', content: '' }
        : { phase: 'place', tool: 'rect' },
    )
    const input = pointingAt(0.26 + 0.48 * 0.45, 0.14 + 0.44 * 0.16)
    let time = 0
    function feed() {
      const o = detect(tracker, input, (time += 33))
      palette.update({ time, hands: [o.hand] })
    }
    for (let i = 0; i < 9; i++) feed()
    for (let i = 0; i < 7; i++) {
      input.points[8].x += 4 / 1280
      input.points[8].y += 5 / 720
      input.points[4].y -= 5 / 720
      feed()
    }
    input.points[4] = { ...input.points[8] }
    for (let i = 0; i < 5; i++) feed()
    if (typing) assert.equal(palette.view.content, 'к')
    else {
      assert.equal(palette.view.draft?.x, 450)
      assert.equal(palette.view.draft?.y, 80)
      assert.equal(palette.view.draft?.width, 100)
      assert.equal(palette.view.draft?.height, 100)
    }
  }
})

test('Видимый контакт при перекрытии свободных пальцев в четырёх углах клавиатуры', () => {
  for (const x of [0.26, 0.74])
    for (const y of [0.14, 0.58])
      for (const gap of [0, 12, 24]) {
        const input = pointingAt(x, y),
          t = new Tracker()
        t.calibration.useRange()
        const start = detect(t, input, 100)
        input.points[4] = { ...input.points[8], x: input.points[8].x + gap / 1280 }
        const points = input.points.map((p, i) => ([11, 12, 15, 16, 20].includes(i) ? null : p))
        t.update([], 1280, 720, 140, [{ side: input.side, points }])
        assert.equal(t.partials[0]?.hand.id, start.hand.id)
        assert.equal(t.partials[0]?.hand.pose, 'pinch')
        assert.equal(t.partials[0].points[12], null)
        points[8] = null
        t.update([], 1280, 720, 180, [{ side: input.side, points }])
        assert.equal(t.partials.length, 0)
      }
})
test('При правке близкая рука после провала возвращает ID, удалённая — нет', () => {
  for (const drift of [0, 0.2]) {
    const t = new Tracker(),
      input = hand()
    const id = detect(t, input, 100).hand.id
    for (let time = 140; time <= 900; time += 40) t.update([], 1280, 720, time, [], true)
    input.points.forEach((p) => (p.x += drift))
    const result = t.update([input], 1280, 720, 940, [], true)
    assert.equal(result[0].hand.id === id, drift === 0)
  }
})

test('После перекрытия свободного пальца и пропуска полная кисть продолжает прежний захват', () => {
  const tracker = new Tracker()
  tracker.calibration.useRange()
  const input = pointingAt(0.5, 0.4)
  input.points[4] = { ...input.points[8] }
  const id = detect(tracker, input, 100).hand.id
  tracker.update(
    [],
    1280,
    720,
    140,
    [{ side: input.side, points: input.points.map((p, i) => (i === 16 ? null : p)) }],
    true,
  )
  assert.equal(tracker.partials[0]?.hand.id, id)
  tracker.update([], 1280, 720, 180, [], true)
  assert.equal(tracker.update([input], 1280, 720, 220, [], true)[0].hand.id, id)
})

test('Фрейм · кисть ведёт угол, даже когда Vision теряет оба кончика и видит согнутые пальцы', async () => {
  const { PaletteGesture } = await import('../plugin/main/palette')
  for (const side of ['Right', 'Left']) {
    const tracker = new Tracker()
    tracker.calibration.useRange()
    const palette = new PaletteGesture({ x: 0, y: 0, width: 1000, height: 500 })
    Object.assign(palette.view, { phase: 'place', tool: 'frame' })
    let time = 0
    const input = pointingAt(0.38, 0.25)
    input.side = side
    const feed = (missing: number[] = []) => {
      time += 40
      const partial = missing.length > 0
      const samples = tracker.update(
        partial ? [] : [input],
        1280,
        720,
        time,
        partial ? [{ side, points: input.points.map((p, i) => (missing.includes(i) ? null : p)) }] : [],
        palette.view.phase === 'drag' ? 'drag' : 'place',
      )
      const hands = [...samples, ...tracker.partials].map((o) => o.hand)
      const frame = { time, hands }
      if (partial && hands.length && palette.contact(frame)) return
      return palette.update({ time, hands: partial ? [] : hands })
    }
    for (let i = 0; i < 5; i++) feed()
    input.points[4] = { ...input.points[8] }
    for (let i = 0; i < 5; i++) feed()
    assert.equal(palette.view.phase, 'drag')
    for (let i = 0; i < 25; i++) {
      input.points.forEach((p) => {
        p.x -= 0.004
        p.y += 0.004
      })
      assert.equal(feed([4, 8, 12, 16, 20]), undefined)
    }
    assert.ok(Math.abs(palette.view.draft!.width - 100) <= 12)
    assert.equal(palette.view.suspended, undefined)
    input.points[8] = { x: input.points[5].x, y: input.points[5].y + 35 / 720 }
    input.points[4] = { ...input.points[8] }
    for (let i = 0; i < 30; i++) {
      input.points.forEach((p) => {
        p.x -= 0.004
        p.y += 0.004
      })
      assert.equal(feed(), undefined)
    }
    assert.equal(detect(tracker, input, (time += 10)).hand.pose, 'fist')
    assert.ok(Math.abs(palette.view.draft!.width - 220) <= 12)
    const opened = hand()
    const dx = input.points[9].x - opened.points[9].x,
      dy = input.points[9].y - opened.points[9].y
    input.points = opened.points.map((p) => ({ x: p.x + dx, y: p.y + dy }))
    let choice
    for (let i = 0; i < 10 && !choice; i++) choice = feed()
    assert.ok(choice && choice !== 'cancel')
    assert.equal(choice.tool, 'frame')
    assert.equal(choice.box?.x, 250)
    assert.equal(choice.box?.y, 125)
    assert.ok(Math.abs(choice.box!.width - 220) <= 12)
    assert.ok(Math.abs(choice.box!.height - 110) <= 8)
  }
})

function drawHand(side: string, gap?: number, shift = 0) {
  const input = pointingAt(0.38 + shift / 1280, 0.25)
  input.side = side
  const p = input.points
  if (gap !== undefined) p[4] = { x: p[8].x + (gap * 120) / 1280, y: p[8].y }
  if (side === 'Left') for (const point of p) point.x = 1 - point.x
  return input
}

function drawing(tool = 'frame') {
  const tracker = new Tracker()
  tracker.calibration.useRange()
  const palette = new PaletteGesture({ x: 0, y: 0, width: 1000, height: 500 })
  Object.assign(palette.view, { phase: 'place', tool })
  let time = 0
  function feed(input: Detection[], dt = 40, width = 1280) {
    const mode = palette.view.phase === 'drag' ? 'drag' : 'place'
    const samples = tracker.update(input, width, 720, (time += dt), [], mode)
    const result = palette.update({ time, hands: samples.map((o) => o.hand) })
    return { sample: samples[0], result }
  }
  function start(side: string) {
    for (const gap of [undefined, 0]) for (let i = 0; i < 8; i++) feed([drawHand(side, gap)])
    assert.equal(palette.view.phase, 'drag')
    return palette.view.draft!
  }
  return { feed, start, view: palette.view }
}

for (const side of ['Right', 'Left']) {
  const label = side === 'Left' ? 'Левая рука' : 'Правая рука'
  test(label + ' · смена стороны без контакта не начинает рисование при разной частоте кадров', () => {
    for (const intervals of [[1000 / 15], [40], [1000 / 30], [53, 32, 67, 45, 40]]) {
      for (const gaps of [[-0.34], [0], [0.29, 0.25, 0.22, 0.14, 0]]) {
        const { feed, view } = drawing()
        const repeat = (n: number, gap: number) => Array<number>(n).fill(gap)
        const series = [...repeat(8, 0.34), ...gaps, ...repeat(7, gaps.at(-1)!), ...repeat(8, 0.34)]
        const contact = gaps.at(-1) === 0
        for (const [i, gap] of series.entries()) {
          const { sample } = feed([drawHand(side, gap)], intervals[i % intervals.length])
          assert.ok(sample)
          if (!contact || (i < 8 + gaps.length && gap >= 0.25)) {
            assert.notEqual(sample.hand.pose, 'pinch')
            assert.equal(view.phase, 'place')
          } else {
            assert.equal(sample.hand.pose, 'pinch')
            assert.equal(view.phase, 'drag')
          }
        }
      }
    }
  })

  test(label + ' · при удержании первой рукой смена стороны второй не даёт двойной щипок', () => {
    const tracker = new Tracker()
    for (let i = 0; i < 16; i++) {
      const pair = unevenPair(side, i < 8 || i % 2 ? 0.42 : -0.42)
      const samples = tracker.update(pair, 1280, 720, i * 40)
      assert.equal(samples.length, 2)
      assert.equal(samples.filter((o) => o.hand.pose === 'pinch').length, 1, 'кадр ' + i)
    }
  })

  test(label + ' · выброс одной костяшки и короткий сдвиг кисти не меняют черновик', () => {
    for (const tool of ['frame', 'rect']) {
      const { start, feed, view } = drawing(tool)
      const box = start(side)
      assert.deepEqual([box.width, box.height], tool === 'frame' ? [320, 200] : [100, 100])
      for (const axis of ['x', 'y'] as const) {
        for (let i = 0; i < 13; i++) {
          const d = drawHand(side, 0)
          if (i < 3) d.points[9][axis] += axis === 'y' ? 72 / 720 : (side === 'Left' ? 72 : -72) / 1280
          assert.equal(feed([d]).sample.hand.pose, 'pinch')
          assert.deepEqual(view.draft, box)
        }
      }
      for (let i = 0; i < 12; i++) {
        feed([drawHand(side, 0, i < 2 ? 21 : 0)])
        assert.deepEqual(view.draft, box)
      }
    }
  })

  test(label + ' · равномерное растягивание на 200 и дрожание после остановки', () => {
    const { start, feed, view } = drawing()
    start(side)
    for (let i = 1; i <= 25; i++) feed([drawHand(side, 0, 1280 * 0.008 * i)])
    assert.equal(view.draft?.width, 188)
    for (let i = 0; i < 100; i++) {
      feed([drawHand(side, 0, 256 + 4 * Math.sin(i * 1.7))])
      if (i >= 10) assert.equal(view.draft?.width, 200)
    }
  })
}

test('Калибровка · строгий вход, включительная граница удержания и пропуск', () => {
  for (const close of [0.25, 0.3125]) {
    const t = new Tracker()
    t.calibration.useRange([close, 0.375])
    // Двоичные дроби дают точные границы при пересчёте в пиксели.
    const pose = (at: number, gap: number) => {
      const d = drawHand('Right', 0)
      const p = d.points
      p[17].x = p[5].x - 0.125
      p[4].x += gap * 0.125
      return detect(t, d, at).hand.pose
    }
    assert.equal(pose(0, -0.4), 'point')
    assert.equal(pose(40, close), 'point')
    assert.equal(pose(80, close - 0.01), 'pinch')
    t.update([], 1280, 720, 120)
    assert.equal(pose(160, 0.375), 'pinch')
    t.update([], 1280, 720, 200)
    assert.equal(pose(240, 0.376), 'point')
  }
})

test('После перекрытия, смены разрешения и паузы новая опора сохраняет растянутый фрейм', () => {
  for (const reason of ['overlap', 'resolution', 'pause', 'foreign']) {
    const { start, feed, view } = drawing()
    start('Right')
    for (let i = 0; i < 12; i++) feed([drawHand('Right', 0, 128)])
    const box = view.draft
    assert.equal(box?.width, 100)
    const right = drawHand('Right', 0, 128)
    if (reason === 'overlap') assert.equal(feed([right, { ...right, side: 'Left' }]).sample, undefined)
    if (reason === 'foreign') {
      for (let i = 0; i < 8; i++) assert.equal(feed([hand('Left')]).result, undefined)
      assert.equal(view.suspended, true)
    }
    for (let i = 0; i < 10; i++) {
      const dt = reason === 'pause' && !i ? 240 : 40
      const width = reason === 'resolution' ? 960 : 1280
      const { result } = feed([drawHand('Right', 0, 168)], dt, width)
      assert.equal(result, undefined)
      assert.deepEqual(view.draft, box, reason)
    }
    assert.equal(view.suspended, undefined)
    for (let i = 0; i < 10; i++)
      feed([drawHand('Right', 0, 168 + 0.04 * 1280)], 40, reason === 'resolution' ? 960 : 1280)
    assert.equal(view.draft?.width, 140)
  }
})

test('Поворот вокруг центра костяшек без переноса не растягивает фрейм', () => {
  for (const side of ['Left', 'Right']) {
    const { feed, start, view } = drawing()
    const box = start(side)
    for (let i = 1; i <= 48; i++) {
      const angle = (Math.sin((i * Math.PI) / 24) * Math.PI) / 3
      const d = drawHand(side, 0)
      const a = d.points[5],
        b = d.points[17]
      const cx = (a.x + b.x) / 2,
        cy = (a.y + d.points[9].y) / 2
      for (const p of d.points) {
        const x = (p.x - cx) * 1280,
          y = (p.y - cy) * 720
        p.x = cx + (x * Math.cos(angle) - y * Math.sin(angle)) / 1280
        p.y = cy + (y * Math.cos(angle) + x * Math.sin(angle)) / 720
      }
      assert.equal(feed([d]).sample.hand.pose, 'pinch')
      assert.deepEqual(view.draft, box)
    }
  }
})

test('У края при указании достаточно трёх костяшек, при растягивании нужны все четыре', () => {
  const t = new Tracker()
  t.calibration.useRange()
  const d = drawHand('Right', 0)
  const center = d.points[9].y
  for (const p of d.points) p.y = 0.2 - (p.y - center)
  const first = detect(t, d, 40)
  const points = d.points.map((p, i) => (i === 13 || p.y < 0.135 ? null : { x: p.x, y: p.y - 0.135 }))
  const fragment = { side: d.side, points }
  t.update([], 1280, 720, 80, [fragment], 'place')
  const partial = t.partials[0]
  assert.equal(partial.hand.id, first.hand.id)
  assert.equal(partial.points[13], null)
  const back = t.update([d], 1280, 720, 120, [], 'place')[0]
  assert.equal(back.hand.id, first.hand.id)
  near(back.hand.palm!.y - partial.hand.palm!.y, back.points[9].y - partial.points[9]!.y)
  t.update([], 1280, 720, 160, [fragment], 'drag')
  assert.equal(t.partials.length, 0)
})

test('Один ID · короткий пропуск сохраняет опору, новая фигура начинает отсчёт заново', () => {
  const t = new Tracker()
  const d = drawHand('Right', 0)
  const first = t.update([d], 1280, 720, 40, [], 'place')[0].hand
  t.update([], 1280, 720, 80, [], 'drag')
  d.points[9].x += 60 / 1280
  const back = t.update([d], 1280, 720, 120, [], 'drag')[0].hand
  assert.equal(back.id, first.id)
  near(back.palm!.x, first.palm!.x)
  const second = t.update([d], 1280, 720, 160, [], 'place')[0].hand
  assert.equal(second.id, first.id)
  near(second.palm!.x, first.palm!.x - 20 / 1280)
  assert.equal(detect(t, d, 200).hand.palm, undefined)
})

test('Медиана по каждой оси использует парные сдвиги, даже если костяшки поменялись местами', () => {
  const t = new Tracker()
  const d = drawHand('Right', 0)
  const first = t.update([d], 1280, 720, 40, [], 'place')[0].hand
  for (const [index, dx, dy] of [
    [5, 3, -5],
    [9, 60, 9],
    [13, -8, 17],
    [17, 11, -32],
  ]) {
    d.points[index].x -= dx / 1280
    d.points[index].y += dy / 720
  }
  const next = t.update([d], 1280, 720, 80, [], 'drag')[0].hand
  const alpha = 1 - Math.exp(-1)
  near(next.palm!.x, first.palm!.x + (7 * alpha) / 1280)
  near(next.palm!.y, first.palm!.y + (2 * alpha) / 720)
})

test('После разрыва серии порог удержания второй руки не засчитывает первый кадр нового щипка', () => {
  const t = new Tracker()
  const count = (time: number, gap: number) =>
    t.update(unevenPair('Right', gap), 1280, 720, time).filter((o) => o.hand.pose === 'pinch').length
  assert.equal(count(0, 0.28), 1)
  assert.equal(count(40, 0.28), 1)
  assert.equal(count(80, 0.28), 2)
  assert.equal(count(220, 0.38), 1)
  assert.equal(count(260, 0.28), 1)
  assert.equal(count(300, 0.28), 1)
  assert.equal(count(340, 0.28), 2)
})
