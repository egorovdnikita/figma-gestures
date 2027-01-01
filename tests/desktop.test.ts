import { test } from 'node:test'
import assert from 'node:assert/strict'
import { desktopPacket, handGeometry } from '../plugin/ui/desktop'
import { surface } from '../plugin/main/surfaces'
import { host } from './host'
import { modes, type State, type Hand } from '../shared/types'
import { helper } from './native-host'
import type { Palette } from '../shared/commands'
const now = Date.now()
const windowInfo = { screenX: 1680, screenY: 31, outerWidth: 1920, outerHeight: 942, devicePixelRatio: 1 }
const bounds = { x: 0, y: 0, width: 1347, height: 904 }
const box = { x: 350, y: 240, width: 304, height: 256 }
const s: State = {
  type: 'state',
  active: true,
  ready: true,
  handsFree: true,
  tracking: true,
  frameTime: now,
  mode: 'gap',
  axis: 'all',
  step: 4,
  target: { name: 'secret layer', value: '12 px', type: 'FRAME', box, vertical: true },
  progress: 0,
  hint: 'secret hint',
  preview: { box: { ...box, height: 252 }, value: '12 → 8 px', changed: true },
  desktop: {
    bounds,
    viewport: { ...bounds, x: 330 },
    panel: { x: 497, y: 24, width: 472, height: 96 },
    selectedBox: box,
    measure: [12, 24, 24, 24, 24],
    parent: 'secret parent',
  },
}
const pack = (state: State) => desktopPacket(state, windowInfo, now, true)!
test('UI3 · девять инструментов и пять состояний меню сохраняют приватность и размеры', () => {
  const hand = { pose: 'point' } as Hand
  const points = Array.from({ length: 21 }, () => ({ x: 0.38, y: 0.4 }))
  handGeometry(
    [
      { hand, points },
      { hand, points },
    ],
    16 / 9,
    now,
  )
  for (const mode of modes) {
    assert.deepEqual(surface({ ...s, mode }), { width: 472, height: 56 })
    const packet = pack({ ...s, mode })
    assert.ok(packet.length < 4096 - 16 && !packet.includes('secret'))
    assert.equal(JSON.parse(packet.slice(4)).hands.length, 2)
  }
  for (const [phase, w, h] of [
    ['menu', 456, 482],
    ['type', 576, 466],
    ['confirm', 456, 236],
    ['place', 472, 56],
    ['drag', 472, 56],
  ] as const) {
    const state = {
      ...s,
      palette: {
        phase,
        menu: 'main',
        content: 'secret content',
        tool: 'text',
        progress: 0,
        hint: 'secret hint',
      } as Palette,
    }
    assert.deepEqual(surface(state), { width: w, height: h })
    assert.ok(!pack(state).includes('secret'))
  }
})
test('UI3 · после потери кисти панели остаются без силуэта. Уход из Figma и старые кадры скрывают всё', () => {
  handGeometry([], 4 / 3, now)
  const value = JSON.parse(pack({ ...s, tracking: false }).slice(4))
  assert.deepEqual(value.hands, [])
  assert.equal(value.value, 8)
  assert.equal(value.before, 12)
  assert.equal(value.selected[3], 252)
  assert.equal(value.aspect, 1.3333)
  for (const patch of [
    { active: false },
    { frameTime: now - 201 },
    { frameTime: now + 51 },
    { ready: false },
  ])
    assert.equal(pack({ ...s, ...patch }), undefined)
})
test('UI3 · центральное окно не прыгает при панорамировании и возвращает настройки на паузе', async () => {
  let time = now
  const h = await host(() => time)
  Object.assign(h.card, {
    absoluteTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
  })
  const coords: number[][] = []
  Object.assign(h.figma.ui, {
    getPosition: () => ({ windowSpace: { x: 594, y: 24 }, canvasSpace: { x: 264, y: 24 } }),
    reposition: (x: number, y: number) => coords.push([x, y]),
  })
  for (const type of ['connect', 'paired', 'ready', 'handsFree'] as const) h.send({ type })
  h.send({ type: 'compact', compact: true })
  for (let i = 0; i < 6; i++) {
    // Figma отдаёт canvasSpace и viewport в разные моменты движения.
    h.figma.viewport.bounds = {
      x: i * 34.2,
      y: -i * 0.9,
      width: 1000 + (i % 2) * 0.8,
      height: 500 - (i % 3) * 0.6,
    }
    time += 32
    h.send({ type: 'frame', time, hands: [] })
  }
  assert.deepEqual(coords, [[264, 24]])
  assert.equal(h.state.desktop?.viewport.x, 330)
  assert.equal(h.state.desktop?.panel.height, 96)
  assert.equal(h.state.desktop?.viewport.width, 1000)
  h.figma.viewport.bounds = { x: 0, y: 0, width: 1200, height: 520 }
  h.send({ type: 'frame', time: (time += 32), hands: [] })
  assert.deepEqual(coords, [
    [264, 24],
    [364, 24],
  ])
  assert.equal(h.state.desktop?.viewport.width, 1200)
  h.send({ type: 'pause' })
  h.send({ type: 'compact', compact: false })
  assert.equal(h.state.desktop, undefined)
  assert.deepEqual(h.sizes.at(-1), [448, 704])
})
test('UI3 · Swift принимает сообщения всех инструментов и закрывает сеанс при подмене данных', async (t) => {
  const h = await helper()
  t.after(() => h.close())
  const c = h.client()
  assert.equal(await c.next(), 'online')
  c.send('start')
  assert.equal(await c.next(), 'running')
  for (const mode of modes) c.send(pack({ ...s, mode }))
  c.send('stop')
  let answer = await c.next()
  while (typeof answer === 'object') answer = await c.next()
  assert.equal(answer, 'stopped')
  c.send('start')
  assert.equal(await c.next(), 'running')
  c.send('hud:{"base":[],"name":"secret"}')
  answer = await c.next()
  while (typeof answer === 'object') answer = await c.next()
  assert.equal(answer, 'closed')
})

test('Схема руки сглаживает два пропуска без продления возраста измерения', () => {
  const hand = { pose: 'pinch' } as Hand
  handGeometry([{ hand, points: Array.from({ length: 21 }, () => ({ x: 0.3, y: 0.4 })) }], 16 / 9, now)
  for (const dt of [40, 80, 120]) {
    handGeometry([], 16 / 9, now + dt)
    const result = desktopPacket({ ...s, frameTime: now + dt, tracking: false }, windowInfo, now + dt, true)!
    assert.equal(JSON.parse(result.slice(4)).hands.length, dt < 110 ? 1 : 0)
  }
})

test('Панель и меню центрируются по окну Figma, точка на холсте не смещается', async () => {
  let time = now
  const h = await host(() => time)
  Object.assign(h.card, {
    absoluteTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
  })
  const coords: number[][] = []
  h.figma.viewport.bounds = { x: 0, y: 0, width: 1347, height: 904 }
  Object.assign(h.figma.ui, {
    getPosition: () => ({ windowSpace: { x: 724, y: 24 }, canvasSpace: { x: 394, y: 24 } }),
    reposition: (x: number, y: number) => coords.push([x, y]),
  })
  for (const type of ['connect', 'paired', 'ready', 'handsFree'] as const) h.send({ type })
  h.send({ type: 'compact', compact: true, windowWidth: 1920 })
  assert.deepEqual(coords, [[394, 24]])
  h.send({ type: 'frame', time: (time += 40), hands: [] })
  assert.equal(h.state.desktop?.viewport.x, 330)
  for (let i = 0; i < 18; i++)
    h.send({
      type: 'frame',
      time: (time += 40),
      hands: [
        { id: 1, x: 0.3, y: 0.4, pose: 'open', spread: 0.4, angle: 0 },
        { id: 2, x: 0.7, y: 0.4, pose: 'point', spread: 0.4, angle: 0 },
      ],
    })
  assert.equal(h.state.palette?.phase, 'menu')
  assert.equal(coords.at(-1)![0] + 330 + 456 / 2, 960)
  assert.equal(coords.length, 2)
})

test('Для ручки края в панели видна только редактируемая ось', async () => {
  const { edgeReadout } = await import('../plugin/ui/desktop')
  const start = { x: 0, y: 0, width: 1080, height: 724 }
  const end = { ...start, width: 674, height: 724.5 }
  for (const edge of [6, 7]) assert.equal(edgeReadout(edge, start, end), '1080 → 674 px')
  for (const edge of [8, 9]) assert.equal(edgeReadout(edge, start, end), '724 → 724,5 px')
})
