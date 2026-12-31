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
