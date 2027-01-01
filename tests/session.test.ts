import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host } from './host'
import { Gesture, spreadSteps } from '../shared/gesture'
import type { Hand, Mode } from '../shared/types'
const hand = (pose: Hand['pose'], p: Partial<Hand> = {}): Hand => ({
  pose,
  id: 1,
  x: 0.5,
  y: 0.4,
  angle: 0,
  spread: 0.4,
  ...p,
})
async function setup() {
  let t = 100000
  const h = await host(() => t)
  for (const type of ['connect', 'paired', 'ready'] as const) h.send({ type })
  assert.ok(h.state.ready && !h.state.active)
  h.send({ type: 'start' })
  const next = (...hands: Hand[]) => {
    t += 50
    h.send({ type: 'frame', time: t, hands })
  }
  const hold = (n: number, pose: Hand['pose'], p: Partial<Hand> = {}) => {
    for (let i = 0; i < n; i++) next(hand(pose, p))
  }
  function gap() {
    hold(5, 'two')
    hold(10, 'two', { spread: 0.52 })
    assert.equal(h.state.preview?.value, '12 → 16 px')
    const tx = h.state.tx
    assert.ok(tx)
    return tx
  }
  return {
    h,
    hold,
    next,
    gap,
    advance: (dt: number) => {
      t += dt
      h.events.timer()
    },
  }
}
test('Порог шага в обоих направлениях и зона гистерезиса', () => {
  assert.equal(spreadSteps(0.0719, 0), 0)
  assert.equal(spreadSteps(0.073, 0), 1)
  assert.equal(spreadSteps(0.05, 1), 1)
  assert.equal(spreadSteps(0.047, 1), 0)
  assert.equal(spreadSteps(-0.073, 0), -1)
  assert.equal(spreadSteps(-0.05, -1), -1)
  assert.equal(spreadSteps(-0.047, -1), 0)
})
test('Собранный плагин — кулак фиксирует намерение, двойное подтверждение даёт одну запись', async () => {
  const { h, gap, hold } = await setup()
  const tx = gap()
  hold(60, 'fist')
  assert.equal(h.card.itemSpacing, 12)
  assert.match(h.state.hint, /Применить/)
  h.send({ type: 'apply', tx })
  h.send({ type: 'apply', tx })
  await new Promise(setImmediate)
  assert.equal(h.commits, 1)
  assert.equal(h.card.itemSpacing, 16)
  assert.match(h.state.notice!, /⌘Z/)
  hold(8, 'fist')
  assert.equal(h.state.preview, undefined)
})
test('Без изменения и при смене позы раньше 450 мс подтверждения нет', async () => {
  const { h, hold } = await setup()
  hold(20, 'two')
  assert.equal(h.state.tx, undefined)
  hold(6, 'two', { spread: 0.52 })
  hold(20, 'fist')
  assert.equal(h.state.tx, undefined)
  assert.equal(h.commits, 0)
})
test('Пропуск кадра, тайм-аут, замена руки, пауза, страница, зум, разрыв и чужая правка отменяют подтверждение', async () => {
  for (const why of [
    'lost',
    'timeout',
    'id',
    'pause',
    'page',
    'zoom',
    'disconnect',
    'edit',
    'mode',
    'selection',
    'lock',
    'cancel',
  ]) {
    const { h, gap, next, hold, advance } = await setup()
    const tx = gap()
    hold(11, 'fist')
    switch (why) {
      case 'lost':
        next()
        hold(3, 'fist')
        break
      case 'timeout':
        advance(510)
        break
      case 'id':
        next(hand('fist', { id: 2 }))
        break
      case 'page':
        h.events.currentpagechange()
        break
      case 'zoom':
        h.figma.viewport.zoom = 2
        advance(80)
        break
      case 'edit':
        h.card.itemSpacing = 21
        h.events.nodechange()
        break
      case 'mode':
        h.send({ type: 'mode', mode: 'padding', step: 4, axis: 'all' })
        break
      case 'selection':
        h.page.selection = []
        h.events.selectionchange()
        break
      case 'lock':
        h.card.locked = true
        h.events.nodechange()
        break
      case 'pause':
      case 'disconnect':
        h.send({ type: why })
        break
      case 'cancel':
        hold(13, 'open')
        break
    }
    assert.equal(h.state.tx, undefined, why)
    h.send({ type: 'apply', tx })
    await new Promise(setImmediate)
    assert.equal(h.commits, 0, why)
    assert.equal(h.card.itemSpacing, why === 'edit' ? 21 : 12, why)
  }
})
test('Отмена между получением кнопки и разрешением getNodeByIdAsync', async () => {
  const { h, gap } = await setup()
  const tx = gap()
  h.send({ type: 'apply', tx })
  h.send({ type: 'pause' })
  await new Promise(setImmediate)
  assert.equal(h.commits, 0)
  assert.equal(h.card.itemSpacing, 12)
})
test('Копия — 3 с палец, 3 с кулак, один захват и одно намерение', () => {
  const g = new Gesture(),
    out = []
  for (let i = 0; i < 120; i++)
    out.push(g.update({ hands: [hand(i < 60 ? 'thumb' : 'fist')], time: i * 50 }, 'copy', 1, 1000, 500))
  assert.equal(out.filter((x) => x === 'capture').length, 1)
  assert.equal(out.filter((x) => x === 'confirm').length, 1)
})
test('Размер, поворот через ±180° и перемещение считаются от конца захвата', () => {
  function move(mode: Mode, ...hands: Hand[]) {
    const g = new Gesture()
    for (let i = 0; i <= 4; i++) g.update({ hands, time: i * 50 }, mode, 1, 1000, 500, 160)
    assert.equal(g.phase, 'drag')
    assert.equal(g.change.dx, 0)
    return (...next: Hand[]) => {
      g.update({ hands: next, time: 250 }, mode, 1, 1000, 500, 160)
      return g.change
    }
  }
  assert.equal(move('rotate', hand('pinch', { angle: 179 }))(hand('pinch', { angle: -179 })).angle, 2)
  assert.equal(
    move(
      'size',
      hand('pinch'),
      hand('pinch', { id: 2, x: 0.7 }),
    )(hand('pinch'), hand('pinch', { id: 2, x: 0.8 })).factor,
    1.5,
  )
  const change = move('move', hand('pinch'))(hand('pinch', { x: 0.6, y: 0.42 }))
  assert.equal(change.dx, 100)
  assert.equal(change.dy, 10)
})
test('Движение внутри шага не замораживает значение до остановки на 450 мс', async () => {
  const { h, hold } = await setup()
  hold(5, 'two')
  for (let i = 0; i < 13; i++) hold(1, 'two', { spread: i % 2 ? 0.5 : 0.54 })
  assert.equal(h.state.tx, undefined)
  hold(10, 'two', { spread: 0.54 })
  assert.ok(h.state.tx)
})
test('Card — один сбой позы и посторонняя рука не обнуляют интервал или таймер', async () => {
  const { h, next, hold } = await setup()
  hold(3, 'two')
  hold(1, 'other')
  hold(3, 'two')
  assert.ok(h.state.preview)
  hold(5, 'two', { spread: 0.52 })
  const value = '12 → 16 px'
  assert.equal(h.state.preview?.value, value)
  assert.ok(h.state.progress > 0)
  next(hand('other', { spread: 0.98 }))
  assert.equal(h.state.preview?.value, value)
  next(hand('open', { id: 2 }), hand('two', { spread: 0.52 }))
  assert.equal(h.state.preview?.value, value)
  hold(4, 'two', { spread: 0.52 })
  assert.equal(h.state.tx, undefined)
  hold(1, 'two', { spread: 0.52 })
  assert.ok(h.state.tx)
  assert.equal(h.commits, 0)
})
test('Card — после пропуска новый захват сохраняет дельту и не учитывает движение вне кадра', async () => {
  const { h, next, hold } = await setup()
  hold(5, 'two')
  hold(3, 'two', { spread: 0.52 })
  next()
  assert.equal(h.state.preview?.value, '12 → 16 px')
  assert.equal(h.state.tracking, false)
  hold(5, 'two', { spread: 0.8 })
  assert.equal(h.state.preview?.value, '12 → 16 px')
  assert.equal(h.state.tx, undefined)
  hold(10, 'two', { spread: 0.92 })
  assert.equal(h.state.preview?.value, '12 → 20 px')
  assert.ok(h.state.tx)
  assert.equal(h.commits, 0)
})
test('Проверка после пропуска — старое нажатие и неполный кулак не действуют', async () => {
  const { h, next, hold, gap } = await setup()
  const old = gap()
  hold(11, 'fist')
  next()
  hold(4, 'fist')
  assert.equal(h.state.tx, undefined)
  hold(1, 'fist')
  const tx = h.state.tx
  assert.ok(tx && tx !== old)
  assert.equal(h.state.progress, 0)
  h.send({ type: 'apply', tx: old })
  await new Promise(setImmediate)
  assert.equal(h.commits, 0)
  hold(4, 'fist')
  assert.ok(h.state.progress < 0.5)
  h.send({ type: 'apply', tx })
  await new Promise(setImmediate)
  assert.equal(h.commits, 1)
  assert.equal(h.card.itemSpacing, 16)
})
test('Другая рука не продлевает срок черновика, после 500 мс начинается новый захват', async () => {
  const { h, hold, gap } = await setup()
  gap()
  hold(10, 'two', { id: 2 })
  assert.equal(h.state.tx, undefined)
  assert.equal(h.state.preview?.value, '12 → 16 px')
  hold(1, 'two', { id: 2 })
  assert.equal(!!h.state.preview, false)
  hold(4, 'two', { id: 2 })
  assert.equal(h.state.preview?.changed, false)
  assert.equal(h.commits, 0)
})
test('Одиночный выброс расстояния при остановке не меняет шаг', async () => {
  const { h, hold } = await setup()
  hold(5, 'two')
  hold(4, 'two', { spread: 0.52 })
  hold(1, 'two', { spread: 0.68 })
  assert.equal(h.state.preview?.value, '12 → 16 px')
  hold(5, 'two', { spread: 0.52 })
  assert.ok(h.state.tx)
})
test('Пропуск во время асинхронной проверки слоя блокирует запись', async () => {
  const { h, gap, next } = await setup()
  h.send({ type: 'apply', tx: gap() })
  next()
  await new Promise(setImmediate)
  assert.equal(h.commits, 0)
  assert.equal(h.card.itemSpacing, 12)
})

test('Выброс в момент захвата или повторного захвата не становится исходным интервалом', async () => {
  const { h, hold, next } = await setup()
  for (let i = 0; i < 2; i++) {
    hold(4, 'two')
    hold(1, 'two', { spread: 0.52 })
    hold(10, 'two')
    assert.equal(h.state.preview?.changed, false)
    assert.equal(h.state.tx, undefined)
    next()
  }
})
test('Неустойчивая поза не продлевает полсекунды на возврат', async () => {
  const { h, hold } = await setup()
  hold(5, 'two')
  hold(2, 'two', { spread: 0.52 })
  hold(10, 'other')
  assert.equal(h.state.preview?.value, '12 → 16 px')
  hold(1, 'other')
  assert.equal(h.state.preview, undefined)
})
test('Повторное выделение той же Card и задержка кадров при проверке слоя отменяют запись', async () => {
  for (const reason of ['selection', 'gap']) {
    const { h, gap, advance, hold } = await setup()
    h.send({ type: 'apply', tx: gap() })
    if (reason === 'selection') {
      h.page.selection = []
      h.events.selectionchange()
      h.page.selection = [h.card]
      h.events.selectionchange()
    } else {
      advance(350)
      hold(1, 'two')
    }
    await new Promise(setImmediate)
    assert.equal(h.commits, 0, reason)
    assert.equal(h.card.itemSpacing, 12)
  }
})

test('При новом захвате перемещение, размер и поворот продолжаются без скачка', () => {
  for (const mode of ['move', 'size', 'rotate'] as const) {
    const g = new Gesture()
    let time = 0
    const frame = (...hands: Hand[]) => g.update({ time: (time += 40), hands }, mode, 1, 1000, 500, 160)
    const pose = (x: number, angle: number) =>
      mode === 'size'
        ? [hand('pinch', { x: 0.2 }), hand('pinch', { x, id: 2 })]
        : [hand('pinch', { x, angle })]
    for (let i = 0; i < 6; i++) frame(...pose(0.4, 170))
    frame(...pose(0.5, -175))
    const before = { ...g.change }
    if (mode === 'move') assert.equal(before.dx, 100)
    else if (mode === 'rotate') assert.equal(before.angle, 15)
    else assert.equal(before.factor, 1.5)
    if (mode === 'size') frame(hand('pinch', { x: 0.2 }))
    else frame()
    for (let i = 0; i < 7; i++) frame(...pose(0.6, 20))
    assert.deepEqual(g.change, before)
    assert.equal(g.phase, 'drag')
    frame(...pose(0.7, 30))
    if (mode === 'move') assert.equal(g.change.dx, 200)
    else if (mode === 'rotate') assert.equal(g.change.angle, 25)
    else assert.equal(g.change.factor, 1.875)
  }
})

test('Выбор вложенного Cover → «Переместить Card» → щипок → один сдвиг только Card', async () => {
  const { h, hold } = await setup()
  const cover = Object.assign(h.card.children[0], {
    name: 'Cover',
    parent: h.card,
    layoutPositioning: 'AUTO',
  })
  h.page.selection = [cover]
  h.events.selectionchange()
  h.send({ type: 'mode', mode: 'select', step: 1, axis: 'all' })
  const action = h.state.moveAction
  assert.equal(action?.name, 'Card')
  assert.equal(action?.parent, true)
  assert.equal(h.page.selection[0], cover)
  h.send({ type: 'moveSelection', token: action!.token, step: 1 })
  h.events.selectionchange()
  assert.equal(h.state.mode, 'move')
  assert.ok(h.state.active)
  assert.equal(h.page.selection[0], h.card)
  hold(5, 'pinch')
  hold(5, 'pinch', { x: 0.55, y: 0.46 })
  assert.deepEqual([h.card.x, h.card.y], [50, 30])
  assert.equal(h.commits, 0)
  h.events.nodechange()
  assert.equal(h.state.preview?.value, 'ΔX +50 · ΔY +30 px')
  hold(6, 'point')
  assert.equal(h.state.tx, undefined)
  assert.equal(h.state.preview, undefined)
  assert.equal(h.commits, 1)
  assert.deepEqual([h.card.x, h.card.y, cover.x, cover.y], [50, 30, 12, 8])
})

test('Нельзя переключить цель по прошлой кнопке, у блокировки или привязки нет обхода', async () => {
  const { h } = await setup()
  h.send({ type: 'mode', mode: 'select', step: 1, axis: 'all' })
  const action = h.state.moveAction
  assert.equal(action?.name, 'Card')
  const cover = Object.assign(h.card.children[0], {
    name: 'Cover',
    parent: h.card,
    layoutPositioning: 'AUTO',
  })
  h.page.selection = [cover]
  h.send({ type: 'moveSelection', token: action!.token, step: 1 })
  assert.equal(h.page.selection[0], cover)
  assert.equal(h.state.mode, 'select')
  h.events.selectionchange()
  const next = h.state.moveAction
  assert.notEqual(next?.token, action!.token)
  h.card.locked = true
  h.events.nodechange()
  assert.equal(h.state.moveAction, undefined)
  h.card.locked = false
  Object.assign(h.card, { boundVariables: { x: { type: 'VARIABLE_ALIAS', id: 'sample' } } })
  h.events.nodechange()
  assert.equal(h.state.moveAction, undefined)
  h.send({ type: 'moveSelection', token: next!.token, step: 1 })
  assert.equal(h.page.selection[0], cover)
  assert.equal(h.commits, 0)
})

test('Отпускание завершает один перенос без кнопки. Ладонь и кулак не повторяют его', async () => {
  const { h, hold } = await setup()
  h.send({ type: 'mode', mode: 'move', axis: 'all', step: 1 })
  hold(5, 'pinch')
  for (let i = 1; i <= 8; i++) {
    hold(2, 'pinch', { x: 0.5 + i / 100 })
    h.events.nodechange()
    assert.equal(h.card.x, i * 10)
  }
  assert.equal(h.commits, 0)
  hold(22, 'open')
  hold(20, 'fist')
  assert.equal(h.card.x, 80)
  assert.equal(h.commits, 1)
  assert.equal(h.state.tx, undefined)
  assert.equal(h.state.preview, undefined)
})

test('При отмене, паузе, смене цели и разрыве восстанавливается только исходный слой', async () => {
  for (const action of [
    'cancel',
    'pause',
    'disconnect',
    'selection',
    'lost',
    'zoom',
    'lock',
    'outside',
    'mode',
  ] as const) {
    const { h, hold, next } = await setup()
    h.send({ type: 'mode', mode: 'move', axis: 'all', step: 1 })
    hold(5, 'pinch')
    hold(4, 'pinch', { x: 0.55 })
    assert.equal(h.card.x, 50)
    if (action === 'lost') {
      for (let i = 0; i < 12; i++) {
        next()
        h.events.timer()
      }
    } else if (action === 'zoom') {
      h.figma.viewport.zoom = 2
      h.events.timer()
    } else if (action === 'selection') {
      h.page.selection = []
      h.events.selectionchange()
    } else if (action === 'outside') {
      h.card.x = 27
      h.events.nodechange()
    } else if (action === 'lock') {
      h.card.locked = true
      h.events.nodechange()
    } else if (action === 'mode') h.send({ type: 'mode', mode: 'gap', axis: 'all', step: 4 })
    else h.send({ type: action })
    assert.equal(h.card.x, action === 'outside' ? 27 : action === 'lock' ? 50 : 0, action)
    assert.equal(h.state.preview, undefined)
    assert.equal(h.commits, 0)
  }
})

test('Краткая смена позы и дрожание пальцев не фиксируют ложный сдвиг', async () => {
  const { h, hold } = await setup()
  h.send({ type: 'mode', mode: 'move', axis: 'all', step: 1 })
  hold(5, 'pinch')
  for (let i = 0; i < 14; i++) hold(1, 'pinch', { x: 0.5 + (i % 2 ? -0.002 : 0.002), y: 0.403 })
  assert.equal(h.state.preview?.changed, false)
  hold(3, 'pinch', { x: 0.55 })
  hold(3, 'other')
  assert.equal(h.state.tx, undefined)
  hold(6, 'pinch', { x: 0.57 })
  assert.equal(h.state.preview?.value, 'ΔX +70 · ΔY 0 px')
  assert.equal(h.state.tx, undefined)
})
test('Вторая видимая рука не мешает единственному щипку, два одновременных захвата неоднозначны', async () => {
  const { h, next } = await setup()
  h.send({ type: 'mode', mode: 'move', axis: 'all', step: 1 })
  for (let i = 0; i < 7; i++) next(hand('pinch'), hand('pinch', { id: 2 }))
  assert.equal(!!h.state.preview, false)
  for (let i = 0; i < 5; i++) next(hand('other'), hand('pinch', { id: 2 }))
  for (let i = 0; i < 5; i++) next(hand('pinch', { x: 0.1 }), hand('pinch', { id: 2, x: 0.57 }))
  assert.equal(h.state.preview?.value, 'ΔX +70 · ΔY 0 px')
  assert.equal(h.commits, 0)
})

test('На паузе кнопка выбирает родителя и включает перемещение без записи или повторного старта', async () => {
  const { h, hold } = await setup()
  h.send({ type: 'pause' })
  const cover = Object.assign(h.card.children[0], {
    name: 'Cover',
    parent: h.card,
    layoutPositioning: 'AUTO',
  })
  h.page.selection = [cover]
  h.events.selectionchange()
  assert.ok(h.state.target.reason)
  assert.equal(h.state.active, false)
  const token = h.state.moveAction!.token
  h.send({ type: 'moveSelection', token, step: 1 })
  h.events.selectionchange()
  assert.equal(h.page.selection[0], h.card)
  assert.equal(h.state.active, true)
  assert.equal(h.state.mode, 'move')
  assert.equal(h.state.moveAction, undefined)
  hold(5, 'pinch')
  hold(4, 'pinch', { x: 0.55 })
  h.send({ type: 'moveSelection', token, step: 4 })
  assert.equal(h.state.preview?.value, 'ΔX +50 · ΔY 0 px')
  assert.equal(h.state.step, 1)
  assert.equal(h.commits, 0)
})

test('Повторный щипок даёт поправку в 1 px. Короткая потеря руки не вызывает скачок', async () => {
  const { h, hold, next } = await setup()
  h.send({ type: 'mode', mode: 'move', axis: 'all', step: 1 })
  hold(5, 'pinch')
  hold(4, 'pinch', { x: 0.55 })
  hold(5, 'point')
  assert.equal(h.commits, 1)
  hold(5, 'pinch', { x: 0.38 })
  hold(3, 'pinch', { x: 0.384 })
  assert.equal(h.card.x, 51)
  next()
  hold(5, 'pinch', { x: 0.47 })
  assert.equal(h.card.x, 51)
  hold(3, 'pinch', { x: 0.49 })
  hold(6, 'open')
  assert.equal(h.card.x, 56)
  assert.equal(h.commits, 2)
  assert.equal(h.state.tx, undefined)
})

test('Обзор остаётся активным без рук больше минуты и сбрасывает захват при скрытии панели', async () => {
  const { h, next, hold, advance } = await setup()
  h.page.selection = []
  h.send({ type: 'mode', mode: 'browse', axis: 'all', step: 1 })
  hold(10, 'open')
  h.send({ type: 'hidden' })
  assert.equal(h.state.tracking, false)
  assert.equal(h.state.frameTime, undefined)
  advance(250)
  for (let i = 0; i < 1400; i++) {
    next()
    if (i % 20 === 0) {
      h.send({ type: 'tick' })
      h.events.timer()
      h.events.selectionchange()
    }
    assert.equal(h.state.active, true)
  }
  assert.equal(h.commits, 0)
  h.send({ type: 'disconnect' })
  assert.equal(h.state.active, false)
})

test('На паузе доступен замер без жестов. Скрытие и потеря фокуса при перемещении отменяют правку', async () => {
  for (const type of ['blur', 'hidden'] as const) {
    const { h, next, hold } = await setup()
    h.send({ type: 'mode', mode: 'move', axis: 'all', step: 1 })
    hold(9, 'pinch')
    hold(6, 'pinch', { x: 0.57 })
    assert.notEqual(h.card.x, 0)
    h.send({ type })
    assert.equal(h.card.x, 0)
    assert.match(h.state.notice!, /Нажми «Начать»/)
    next()
    const stamp = h.state.frameTime
    assert.ok(stamp)
    hold(15, 'pinch')
    assert.equal(h.state.frameTime, stamp)
    assert.equal(h.state.active, false)
    assert.equal(h.state.tracking, false)
    assert.equal(h.commits, 0)
    h.send({ type: 'disconnect' })
    next()
    assert.equal(h.state.frameTime, undefined)
  }
})
