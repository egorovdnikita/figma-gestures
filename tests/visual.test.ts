import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fit, Grips, highlights } from '../controller/visual'
import type { Hand } from '../shared/types'

test('Силуэт совпадает с уже отражённым кадром, включая боковые поля видео 4:3', () => {
  const wide = fit(640, 360, 1280, 720)
  assert.deepEqual(wide({ x: 0.2, y: 0.1 }), { x: 128, y: 36 })
  const narrow = fit(640, 360, 640, 480)
  assert.deepEqual(narrow({ x: 0, y: 0 }), { x: 80, y: 0 })
  assert.deepEqual(narrow({ x: 1, y: 1 }), { x: 560, y: 360 })
})
test('Подсветка щипка и интервала различается при калибровке и после неё', () => {
  assert.deepEqual(highlights(1, 'other'), [4, 8])
  assert.deepEqual(highlights(4, 'other'), [8, 12])
  assert.deepEqual(highlights(5, 'two'), [8, 12])
  assert.deepEqual(highlights(5, 'pinch'), [4, 8])
  assert.deepEqual(highlights(5, 'open'), [])
  assert.deepEqual(highlights(5, 'point'), [8])
})
test('След начинается через 200 мс для каждой кисти отдельно, исчезает при потере или отпускании', () => {
  const grip = new Grips()
  const hand = (id: number, x: number, pose: Hand['pose'] = 'pinch'): Hand => ({
    id,
    x,
    y: 0.5,
    pose,
    angle: 0,
    spread: 0,
  })
  grip.update([hand(1, 0.1)], 0)
  assert.equal(grip.update([hand(1, 0.2), hand(2, 0.8)], 160).get(1)?.origin, undefined)
  const both = grip.update([hand(2, 0.7), hand(1, 0.3)], 200)
  assert.deepEqual(both.get(1)?.origin, { x: 0.3, y: 0.5 })
  assert.equal(both.get(2)?.origin, undefined)
  const moved = grip.update([hand(1, 0.45), hand(2, 0.65)], 370)
  assert.deepEqual(moved.get(1)?.origin, { x: 0.3, y: 0.5 })
  assert.deepEqual(moved.get(2)?.origin, { x: 0.65, y: 0.5 })
  assert.equal(grip.update([hand(1, 0.5, 'point')], 410).size, 0)
  assert.equal(grip.update([hand(2, 0.7)], 450).get(2)?.origin, undefined)
  assert.equal(grip.update([hand(2, 0.8)], 720).get(2)?.origin, undefined)
})
test('Один ошибочный кадр приостанавливает след, сохраняя начало щипка видимой руки', () => {
  const g = new Grips()
  const hand: Hand = { id: 1, pose: 'pinch', x: 0.4, y: 0.3, angle: 0, spread: 0 }
  const frame = (time: number, pose: Hand['pose'], x: number) =>
    g.update([{ ...hand, x, pose }], time).get(1)?.origin
  frame(0, 'pinch', 0.3)
  frame(100, 'other', 0.35)
  assert.equal(frame(150, 'pinch', 0.4), undefined)
  frame(250, 'pinch', 0.4)
  assert.equal(frame(350, 'pinch', 0.45)?.x, 0.45)
  assert.equal(frame(400, 'point', 0.48), undefined)
  assert.equal(frame(450, 'pinch', 0.55)?.x, 0.45)
  g.update([], 475)
  assert.equal(frame(510, 'pinch', 0.55), undefined)
})

test('Зоны числовых жестов совпадают со схемой при 16:9, 4:3 и вертикальном кадре', async () => {
  const { zoneInset } = await import('../controller/visual')
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
    [720, 1280],
  ]) {
    const map = fit(416, 234, width, height)
    const edge = zoneInset(width, height) / 100
    for (const x of [0, 0.36, 0.64, 1]) {
      assert.ok(Math.abs(map({ x, y: 0 }).x - 416 * (edge + (1 - 2 * edge) * x)) < 0.001)
    }
  }
})
