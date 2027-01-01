import test from 'node:test'
import assert from 'node:assert/strict'
import { Canvas, hit, inside, parentOf, scene, toPage } from '../plugin/main/canvas'
import { basis } from '../plugin/main/geometry'
import type { Hand } from '../shared/types'

function setup(zoom = 1) {
  const page = {
    id: 'page',
    type: 'PAGE',
    children: [] as SceneNode[],
    selection: [] as SceneNode[],
  } as unknown as PageNode
  const viewport = {
    zoom,
    center: { x: 400, y: 300 },
    get bounds() {
      const width = 800 / this.zoom,
        height = 600 / this.zoom
      return { x: this.center.x - width / 2, y: this.center.y - height / 2, width, height }
    },
  }
  const view = viewport as unknown as ViewportAPI
  Object.assign(globalThis, { figma: { currentPage: page, viewport: view } })
  function layer(
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    options: {
      parent?: PageNode | FrameNode
      type?: string
      angle?: number
      locked?: boolean
      visible?: boolean
      isMask?: boolean
      clipsContent?: boolean
      topLeftRadius?: number
      itemReverseZIndex?: boolean
    } = {},
  ) {
    const parent = options.parent ?? page
    const matrix = basis({ x, y, width: w, height: h, angle: options.angle })
    const corners = (row: number[]) => [
      row[2],
      row[2] + w * row[0],
      row[2] + h * row[1],
      row[2] + w * row[0] + h * row[1],
    ]
    const xs = corners(matrix[0]),
      ys = corners(matrix[1])
    const box = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    }
    const node = {
      id,
      name: id,
      type: 'RECTANGLE',
      visible: true,
      locked: false,
      removed: false,
      isMask: false,
      width: w,
      height: h,
      parent,
      children: [],
      absoluteTransform: matrix,
      absoluteBoundingBox: box,
      ...options,
    } as unknown as FrameNode
    ;(parent.children as SceneNode[]).push(node)
    return node
  }
  return { page, view, layer, canvas: new Canvas() }
}

const hand = (x: number, y: number, pose: Hand['pose'] = 'open', id = 1): Hand => ({
  x,
  y,
  id,
  pose,
  spread: 0,
  angle: 0,
})
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, a + ' ≠ ' + b)

for (const zoom of [0.5, 1, 2])
  test('Выбор щипком при масштабе ' + zoom * 100 + '% и пустая область', () => {
    const { layer, page, view, canvas } = setup(zoom)
    const tile = layer('Tile', 430, 320, 100, 60)
    const b = view.bounds
    const x = (480 - b.x) / b.width,
      y = (350 - b.y) / b.height
    const point = hand(x, y, 'point')
    canvas.select({ time: 100, hands: [point] })
    assert.equal(canvas.map?.candidate, 'Tile')
    close(canvas.map!.pointer!.x, 480)
    close(canvas.map!.pointer!.y, 350)
    assert.equal(page.selection.length, 0)
    canvas.select({ time: 300, hands: [point] })
    canvas.select({ time: 345, hands: [hand(x, y, 'pinch')] })
    assert.equal(page.selection[0], tile)
    canvas.select({ time: 510, hands: [hand(0, 0, 'point')] })
    canvas.select({ time: 730, hands: [hand(0, 0, 'point')] })
    canvas.select({ time: 780, hands: [hand(0, 0, 'pinch')] })
    assert.equal(canvas.map?.candidate, undefined)
    assert.equal(page.selection[0], tile)
  })

test('Обратная матрица поворота, скруглённый угол, глубокий слой и выбор родителя', () => {
  const { page, layer, canvas, view } = setup()
  const parent = layer('Parent', 300, 100, 150, 180, {
    type: 'FRAME',
    angle: 90,
    clipsContent: true,
    topLeftRadius: 16,
  })
  const child = layer('Nested', 250, 130, 40, 60, { parent, angle: 90 })
  assert.equal(inside(parent, { x: 299, y: 101 }), false)
  assert.equal(inside(parent, { x: 240, y: 150 }), true)
  assert.equal(inside(child, { x: 290, y: 150 }), false)
  assert.equal(parentOf(child), parent)
  const point = hand(240 / 800, 150 / 600, 'point')
  canvas.select({ time: 0, hands: [point] })
  canvas.select({ time: 210, hands: [point] })
  assert.equal(canvas.map?.candidate, 'Nested')
  assert.equal(canvas.map?.candidateBox?.angle, 90)
  assert.equal(canvas.map?.parent, true)
  canvas.parent()
  assert.equal(page.selection[0], parent)
  assert.deepEqual(toPage(view.bounds, point), { x: 240, y: 150 })
})

test('Клип родителя ограничивает попадание, выключенный клип допускает выход за границы', () => {
  const { page, layer, view } = setup()
  const below = layer('Below', 100, 100, 300, 300)
  const parent = layer('Parent', 180, 180, 80, 80, { type: 'FRAME', clipsContent: true })
  const child = layer('Child', 210, 210, 110, 110, { parent })
  const list = scene(page, view.bounds)
  assert.equal(hit(list, { x: 240, y: 240 })?.node, child)
  assert.equal(hit(list, { x: 280, y: 280 })?.node, below)
  parent.clipsContent = false
  assert.equal(hit(scene(page, view.bounds), { x: 280, y: 280 })?.node, child)
})

test('Слои просматриваются в обратном порядке отрисовки с учётом itemReverseZIndex', () => {
  const { page, layer, view } = setup()
  const parent = layer('Frame', 0, 0, 300, 300, { type: 'FRAME' })
  const first = layer('First', 20, 20, 150, 150, { parent })
  const second = layer('Second', 40, 40, 150, 150, { parent })
  layer('Locked', 40, 40, 100, 100, { locked: true, parent })
  layer('Invisible', 40, 40, 100, 100, { visible: false, parent })
  const point = { x: 90, y: 90 }
  assert.equal(hit(scene(page, view.bounds), point)?.node, second)
  parent.itemReverseZIndex = true
  assert.equal(hit(scene(page, view.bounds), point)?.node, first)
})

test('При маске или сложной геометрии предлагается штатное выделение', () => {
  for (const options of [{ isMask: true }, { type: 'VECTOR' }]) {
    const { page, layer, canvas } = setup()
    layer('Underlying', 0, 0, 300, 300)
    layer('Ambiguous', 0, 0, 200, 200, options)
    if ('isMask' in options) layer('Masked', 0, 0, 100, 100)
    canvas.select({ time: 10, hands: [hand(0.1, 0.1, 'point')] })
    canvas.select({ time: 300, hands: [hand(0.1, 0.1, 'point')] })
    assert.match(canvas.hint, /Figma/)
    canvas.select({ time: 340, hands: [hand(0.1, 0.1, 'pinch')] })
    assert.deepEqual(page.selection, [])
  }
})

test('Изменение viewport перед щипком сбрасывает прежнего кандидата', () => {
  const { page, layer, canvas, view } = setup()
  layer('Tile', 0, 0, 300, 300)
  canvas.select({ time: 10, hands: [hand(0.2, 0.2, 'point')] })
  canvas.select({ time: 260, hands: [hand(0.2, 0.2, 'point')] })
  assert.equal(canvas.map?.candidate, 'Tile')
  view.zoom = 2
  canvas.select({ time: 285, hands: [hand(0.2, 0.2, 'pinch')] })
  assert.deepEqual(page.selection, [])
})

test('Выбор · щипок сразу после первого наведения выбирает видимый слой', () => {
  const { canvas, layer, page } = setup()
  const tile = layer('Tile', 0, 0, 300, 300)
  canvas.select({ time: 0, hands: [hand(0.2, 0.2, 'point')] })
  assert.deepEqual(page.selection, [])
  canvas.select({ time: 33, hands: [hand(0.4, 0.5, 'pinch')] })
  assert.equal(page.selection[0], tile)
})
test('Другая рука и устаревший кандидат не меняют выделение', () => {
  for (const [time, id] of [
    [33, 2],
    [250, 2],
    [600, 1],
  ]) {
    const { canvas, layer, page } = setup()
    layer('Tile', 0, 0, 300, 300)
    canvas.select({ time: 0, hands: [hand(0.2, 0.2, 'point')] })
    if (time >= 200) canvas.select({ time: 200, hands: [hand(0.2, 0.2, 'point')] })
    canvas.select({ time, hands: [hand(0.2, 0.2, 'pinch', id)] })
    assert.deepEqual(page.selection, [])
  }
})

test('Обзор одной ладонью без скачка, переход на две ладони с сохранением точки под ними', () => {
  const { canvas, page, layer, view } = setup()
  const tile = layer('Tile', 100, 100, 160, 100)
  page.selection = [tile]
  const frame = (time: number, ...hands: Hand[]) => canvas.browse({ time, hands }, view)
  frame(0, hand(0.3, 0.3))
  frame(200, hand(0.4, 0.4))
  frame(300, hand(0.5, 0.5))
  assert.deepEqual(view.center, { x: 400, y: 300 })
  frame(350, hand(0.625, 0.75))
  assert.deepEqual(view.center, { x: 300, y: 150 })
  const a = hand(0.1, 0.4),
    b = hand(0.5, 0.4, 'open', 2)
  frame(400, a, b)
  frame(700, a, b)
  assert.equal(view.zoom, 1)
  assert.deepEqual(view.center, { x: 300, y: 150 })
  const anchor = toPage(view.bounds, { x: 0.3, y: 0.4 })
  frame(750, hand(0.1, 0.6), hand(0.9, 0.6, 'open', 2))
  close(view.zoom, 2)
  const current = toPage(view.bounds, { x: 0.5, y: 0.6 })
  close(current.x, anchor.x)
  close(current.y, anchor.y)
  assert.equal(page.selection[0], tile)
  assert.deepEqual(tile.absoluteBoundingBox, { x: 100, y: 100, width: 160, height: 100 })
  const center = { ...view.center }
  frame(800, hand(0.9, 0.9))
  assert.deepEqual(view.center, center)
  frame(900, hand(0.3, 0.4, 'pinch'), hand(0.75, 0.4, 'pinch', 2))
  assert.deepEqual(view.center, center)
  close(view.zoom, 2)
})

test('Обзор — краткая ошибка позы останавливает холст и не требует заново держать ладонь', () => {
  const { canvas, view } = setup()
  const frame = (time: number, x: number, pose: Hand['pose'] = 'open', id = 1) =>
    canvas.browse({ time, hands: [hand(x, 0.5, pose, id)] }, view)
  frame(0, 0.4)
  frame(300, 0.4)
  frame(350, 0.5)
  const before = { ...view.center }
  frame(400, 0.8, 'other')
  frame(450, 0.8)
  assert.deepEqual(view.center, before)
  frame(500, 0.9)
  close(view.center.x, before.x - 80)
  const after = { ...view.center }
  frame(550, 0.8, 'other')
  frame(600, 0.2, 'open', 2)
  frame(650, 0.4, 'open', 2)
  assert.deepEqual(view.center, after)
})

test('Выбор · пустые углы эллипса, треугольника и звезды пропускают указатель', () => {
  for (const type of ['ELLIPSE', 'POLYGON', 'STAR']) {
    const { layer } = setup()
    const shape = Object.assign(layer('Shape', 50, 30, 120, 80, { type }), {
      pointCount: type === 'STAR' ? 5 : 3,
      innerRadius: 0.45,
    })
    assert.equal(inside(shape, { x: 110, y: 70 }), true, type)
    assert.equal(inside(shape, { x: 51, y: 31 }), false, type)
  }
})

test('Наведение на дочерний слой не меняет выделение, щипок выбирает именно подсвеченный слой', () => {
  const { layer, page, canvas } = setup()
  const card = layer('Card', 240, 140, 300, 260, { type: 'FRAME' })
  const cover = layer('Cover', 300, 200, 120, 80, { parent: card })
  const previous = layer('Tile', 10, 10, 40, 40)
  page.selection = [previous]
  const point = hand(0.45, 0.4, 'point')
  canvas.select({ time: 100, hands: [point] })
  assert.equal(canvas.map?.armed, true)
  assert.equal(canvas.map?.ancestor, 'Card')
  assert.equal(canvas.map?.candidate, 'Cover')
  canvas.select({ time: 310, hands: [point] })
  assert.equal(canvas.map?.armed, true)
  assert.equal(page.selection[0], previous)
  canvas.select({ time: 360, hands: [hand(0.2, 0.2, 'pinch')] })
  assert.equal(canvas.map?.pointing, false)
  assert.equal(page.selection[0], cover)
  canvas.parent()
  assert.equal(page.selection[0], card)
})
