import assert from 'node:assert/strict'
import test from 'node:test'
import { viewportInWindow, aimViewport } from '../plugin/main/aim'
import { aimPacket } from '../plugin/ui/aim'
import type { State } from '../shared/types'

const host = { screenX: 1680, screenY: 31, outerWidth: 1920, outerHeight: 942, devicePixelRatio: 1 }
const time = Date.now()
const state = {
  ready: true,
  tracking: true,
  active: true,
  mode: 'select',
  frameTime: time,
  map: {
    pointing: true,
    armed: true,
    ancestor: 'PrivateParent',
    candidate: 'PrivateChild',
    bounds: { x: -50, y: 80, width: 650, height: 450 },
    viewport: { x: 330, y: 0, width: 1300, height: 900 },
    pointer: { x: 200, y: 180 },
    candidateBox: { x: 190, y: 160, width: 100, height: 50, angle: -15 },
    radius: 8,
    boxes: [{ x: 87288, y: 1, width: 2, height: 1 }],
  },
} as State

test('Перетаскивание окна плагина сохраняет границы холста при разных масштабах', () => {
  const b = state.map!.bounds
  for (const zoom of [0.5, 1, 2])
    for (const dx of [12, 386]) {
      assert.deepEqual(
        viewportInWindow(b, zoom, {
          windowSpace: { x: 330 + dx, y: 20 },
          canvasSpace: { x: b.x + dx / zoom, y: b.y + 20 / zoom },
        }),
        { x: 330, y: 0, width: b.width * zoom, height: b.height * zoom },
      )
    }
  assert.equal(aimViewport(state), undefined)
})
test('Помощник получает только экранные числа для указателя и текущей рамки', () => {
  const packet = aimPacket(state, host, time)!
  assert.deepEqual(JSON.parse(packet.slice(4)), [
    time,
    1680,
    31,
    1920,
    942,
    1,
    330,
    0,
    1300,
    900,
    500,
    200,
    480,
    160,
    200,
    100,
    -15,
    16,
    1,
  ])
  assert.ok(packet.length + 16 <= 256)
  const blank = aimPacket(
    { ...state, map: { ...state.map!, candidateBox: undefined, armed: false, radius: 0 } },
    host,
    time,
  )!
  assert.deepEqual(JSON.parse(blank.slice(4)).slice(12), [0, 0, 0, 0, 0, 0, 0])
})
test('При потере руки, щипке, паузе, меню и задержке нельзя показать старую рамку', () => {
  for (const patch of [
    { ready: false },
    { active: false },
    { tracking: false },
    { mode: 'move' },
    { palette: {} },
    { map: { ...state.map, pointing: false } },
    { frameTime: time - 201 },
    { frameTime: time + 51 },
  ])
    assert.equal(aimPacket({ ...state, ...patch } as State, host, time), undefined)
})
