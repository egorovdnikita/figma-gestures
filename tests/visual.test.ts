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
