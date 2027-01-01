import test from 'node:test'
import assert from 'node:assert/strict'
import { host } from './host'
import { parseVoice } from '../shared/intent'
import type { Hand } from '../shared/types'
import { HandleDrag } from '../plugin/main/handles'
import { relative } from '../plugin/main/nesting'
const tick = () => new Promise(setImmediate)
const hand = (pose: Hand['pose'], x = 0.5, y = 0.5, id = 1): Hand => ({
  pose,
  x,
  y,
  id,
  spread: 0.3,
  angle: 0,
})
async function start() {
  let time = 1700000000000
  const h = await host(() => time)
  const { page, card, figma } = h
  function container(obj: any) {
    obj.insertChild = (i: number, n: any) => {
      const old = n.parent
      if (old) old.children = old.children.filter((c: any) => c !== n)
      obj.children.splice(i, 0, n)
      n.parent = obj
    }
    obj.appendChild = (n: any) => obj.insertChild(obj.children.length, n)
    return obj
  }
  page.selection = [card]
  container(page)
  container(card)
  Object.assign(card, {
    absoluteTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    relativeTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    absoluteBoundingBox: { x: 0, y: 0, width: 160, height: 100 },
    layoutPositioning: 'AUTO',
  })
  for (const c of card.children) Object.assign(c, { parent: card, layoutPositioning: 'AUTO' })
  let serial = 0
  function build(type: string) {
    const node = container({
      ...card,
      id: 'n' + ++serial,
      type,
      layoutMode: 'NONE',
      children: [],
      fills: [],
      parent: page,
      resize(w: number, h: number) {
        this.width = w
        this.height = h
      },
      remove() {
        this.parent.children = this.parent.children.filter((x: any) => x !== this)
      },
    })
    page.children.push(node)
    return node
  }
  Object.assign(figma, {
    createFrame: () => build('FRAME'),
    createRectangle: () => build('RECTANGLE'),
    loadFontAsync: async () => {},
    createText: () => build('TEXT'),
  })
  Object.assign(card, { clone: () => build('FRAME') })
  for (const type of ['connect', 'paired', 'ready', 'handsFree'] as const) h.send({ type })
  function feed(n: number, ...hands: Hand[]) {
    for (let i = 0; i < n; i++) {
      h.send({ type: 'frame', time: (time += 40), hands })
      h.events.timer()
    }
  }
  function partial(hand: Hand) {
    h.send({ type: 'frame', time: (time += 40), hands: [hand], partial: true })
    h.events.timer()
  }
  function menu() {
    feed(16, hand('point'), hand('open', 0.7, 0.5, 2))
    assert.equal(h.state.palette?.menu, 'main')
  }
  function choose(index: number) {
    const rows = h.state.palette?.menu === 'main' ? 4 : 3
    feed(7, hand('point', ((index % 3) + 0.5) / 3, (Math.floor(index / 3) + 0.5) / rows))
    feed(3, hand('pinch'))
  }
  function say(phrase: string) {
    h.send({ type: 'listen' })
    h.send({ type: 'speech', phrase, time })
  }
  async function approve() {
    feed(15, hand('open'))
    await tick()
  }
  return { h, page, card, figma, build, feed, partial, menu, choose, say, approve }
}
test('Речь · словесные числа, команды с размером и ограничение числа копий', () => {
  assert.deepEqual(parseVoice('Сделай сетку из шести карточек, по три в ряд, интервал двадцать четыре.'), {
    kind: 'grid',
    grid: { count: 6, columns: 3, gap: 24 },
  })
  assert.deepEqual(parseVoice('Создай прямоугольник триста двадцать на двести'), {
    kind: 'rect',
    width: 320,
    height: 200,
  })
  assert.deepEqual(parseVoice('Сделай ещё три копии'), { kind: 'copies', value: 3 })
  assert.deepEqual(parseVoice('Собери вертикальный автолейаут'), { kind: 'vertical' })
  assert.deepEqual(parseVoice('Размер текста 24'), { kind: 'font', value: 24 })
  for (const s of [
    'удали всё',
    'отступы -12',
    'сетка 200 по 4',
    'сетка 5 по 0',
    'отступы 16 и радиус 10',
    'прямоугольник 0 на 20',
  ])
    assert.equal(parseVoice(s), undefined)
})
test('Речь · только после явного запроса и ладони, один шаг отмены', async () => {
  const { h, say, card, feed, approve } = await start()
  h.send({ type: 'speech', phrase: 'Отступы 16', time: 1700000000000 })
  assert.equal(!!h.state.palette, false)
  say('Отступы шестнадцать')
  assert.equal(h.state.palette?.detail, 'Отступы · 16 px')
  feed(10)
  feed(2, hand('open'))
  assert.equal(h.commits, 0)
  await approve()
  assert.equal(h.commits, 1)
  assert.deepEqual(
    [card.paddingLeft, card.paddingTop, card.paddingBottom, card.paddingRight],
    [16, 16, 16, 16],
  )
})
test('Речь · потеря фокуса или привязка оставляет значения в покое', async () => {
  for (const reason of ['blur', 'bound']) {
    const { h, say, card, approve } = await start()
    if (reason === 'bound') Object.assign(card, { boundVariables: { paddingTop: { id: 'x' } } })
    say('Отступы 32')
    if (reason === 'blur') h.send({ type: 'blur' })
    await approve()
    assert.equal(card.paddingLeft, 12)
    assert.equal(h.commits, 0)
  }
})
test('Вложенность · поворот родителя компенсируется без сдвига', () => {
  assert.deepEqual(
    relative(
      [
        [0, -1, 200],
        [1, 0, 30],
      ],
      [
        [1, 0, 170],
        [0, 1, 50],
      ],
    ),
    [
      [0, 1, 20],
      [-1, 0, 30],
    ],
  )
})
test('Вложенность · текст внутри глубокой рамки, сохранение координат', async () => {
  const { h, card, build, menu, choose, feed, page, approve } = await start()
  card.layoutMode = 'NONE'
  const inner = build('FRAME')
  Object.assign(inner, {
    name: 'Inner',
    absoluteTransform: [
      [1, 0, 20],
      [0, 1, 10],
    ],
    absoluteBoundingBox: { x: 20, y: 10, width: 100, height: 70 },
    width: 100,
    height: 70,
  })
  ;(card as any).appendChild(inner)
  menu()
  choose(5)
  for (const index of [0, 41]) {
    feed(7, hand('point', ((index % 7) + 0.5) / 7, (Math.floor(index / 7) + 0.5) / 6))
    feed(3, hand('pinch'))
  }
  feed(8, hand('point', 0.06, 0.08))
  assert.equal(h.state.drop?.name, 'Inner')
  await approve()
  assert.equal(page.selection[0].parent, inner)
  assert.equal(page.selection[0].relativeTransform[0][2], 40)
  assert.equal(page.selection[0].relativeTransform[1][2], 30)
  assert.equal(h.commits, 1)
})
test('Вложенность · Auto Layout показывает место и вставляет фигуру между детьми', async () => {
  const { h, card, menu, choose, feed, page, approve } = await start()
  menu()
  choose(1)
  feed(7, hand('point', 0.02, 0.01))
  feed(4, hand('pinch'))
  assert.ok(h.state.drop?.line)
  await approve()
  assert.equal(h.commits, 1)
  assert.equal(page.selection[0].parent, card)
  assert.equal(card.children[1], page.selection[0])
})
test('Меню · долгое наведение не открывает раздел, щипок сразу выбирает плитку', async () => {
  const { h, card, menu, choose, feed, approve } = await start()
  menu()
  feed(125, hand('point', 0.15, 0.875))
  assert.equal(h.state.palette?.menu, 'main')
  assert.equal(h.state.palette?.index, 9)
  assert.equal(h.state.palette?.progress, 0)
  feed(1, hand('pinch'))
  assert.equal(h.state.palette?.menu, 'layout')
  feed(1, hand('point', 0.15, 0.85))
  feed(1, hand('pinch'))
  assert.equal(h.state.palette?.menu, 'sides')
  choose(0)
  assert.equal(h.state.palette?.number, 12)
  feed(4, hand('point', 0.4, 0.5))
  feed(4, hand('point', 0.4, 0.45))
  assert.equal(h.state.palette?.number, 16)
  await approve()
  assert.equal(card.paddingLeft, 16)
  assert.equal(card.paddingRight, 20)
  assert.equal(h.commits, 1)
})
test('Клавиатура · наведение ничего не печатает, одно касание даёт одну букву', async () => {
  const { h, menu, choose, feed } = await start()
  menu()
  choose(5)
  const key = hand('point', 0.05, 0.05)
  feed(125, key)
  assert.equal(h.state.palette?.content, '')
  feed(20, hand('pinch'))
  assert.equal(h.state.palette?.content, 'й')
  feed(1, key)
  feed(1, hand('pinch'))
  assert.equal(h.state.palette?.content, 'йй')
  feed(100, hand('point', 0.94, 0.94))
  assert.equal(h.state.palette?.phase, 'type')
  assert.equal(h.commits, 0)
})
test('Сетка · исходный слой и пять копий с настройкой интервала двумя ладонями', async () => {
  const { h, page, card, menu, choose, feed, approve } = await start()
  menu()
  choose(11)
  choose(1)
  assert.equal(h.state.palette?.grid?.count, 6)
  feed(4, hand('open', 0.3), hand('open', 0.7, 0.5, 2))
  feed(4, hand('open', 0.275), hand('open', 0.725, 0.5, 2))
  assert.equal(h.state.palette?.grid?.gap, 24)
  assert.equal(h.commits, 0)
  feed(1, hand('point'))
  feed(1, hand('pinch'))
  await tick()
  const grid = page.selection[0]
  assert.equal(grid.layoutMode, 'HORIZONTAL')
  assert.equal(grid.layoutWrap, 'WRAP')
  assert.equal(grid.itemSpacing, 24)
  assert.equal(grid.children.length, 6)
  assert.equal(grid.children[0], card)
  assert.equal(grid.width, 528)
  assert.equal(h.commits, 1)
})
test('Токены · локальная переменная интервала привязывается только после подтверждения', async () => {
  const { h, card, figma, menu, choose, approve } = await start()
  const v = {
    name: 'space/md',
    id: 'v',
    scopes: ['GAP'],
    resolvedType: 'FLOAT',
    resolveForConsumer: () => ({ value: 16 }),
  }
  Object.assign(figma, {
    variables: { getLocalVariablesAsync: async () => [v], getVariableByIdAsync: async () => v },
  })
  const calls: string[] = []
  Object.assign(card, { setBoundVariable: (k: string, v: any) => calls.push(k + v.id) })
  menu()
  choose(10)
  choose(3)
  await tick()
  choose(0)
  assert.equal(h.state.palette?.detail, 'space/md · 16')
  assert.equal(calls.length, 0)
  await approve()
  assert.deepEqual(calls, ['itemSpacingv'])
  assert.equal(h.commits, 1)
})
test('Ручка размера · одна рука, вторая не перехватывает правку', async () => {
  const { h, feed, card, approve } = await start()
  Object.assign(card, {
    resize(w: number, h: number) {
      card.width = w
      card.height = h
    },
  })
  feed(10, hand('point', 0.16, 0.2))
  assert.equal(h.state.handle, 1)
  feed(4, hand('pinch', 0.35, 0.4))
  feed(8, hand('pinch', 0.39, 0.45), hand('pinch', 0.9, 0.6, 2))
  assert.equal(h.state.mode, 'size')
  assert.equal(h.state.preview?.box?.width, 240)
  await approve()
  assert.equal(h.commits, 1)
  assert.equal(card.width, 240)
})
test('Ручка интервала · после потери ладонь не подтверждает, захват возобновляется без скачка', () => {
  const drag = new HandleDrag({ kind: 3, mode: 'gap', x: 0, y: 0 }, hand('pinch'))
  drag.update(hand('pinch', 0.5, 0.4), 100)
  assert.equal(drag.change.delta, 9)
  drag.lost()
  for (let t = 120; t < 400; t += 40) assert.notEqual(drag.update(hand('open'), t), 'finish')
  drag.update(hand('pinch', 0.1, 0.1), 450)
  assert.equal(drag.change.delta, 9)
})
test('Слой и мультивыбор · пять секунд наведения ничего не выбирают, щипок выбирает один раз', async () => {
  const { h, page, build, feed, menu, choose, card } = await start()
  const b = build('RECTANGLE')
  Object.assign(b, {
    name: 'Tile',
    absoluteTransform: [
      [1, 0, 400],
      [0, 1, 175],
    ],
    absoluteBoundingBox: { x: 400, y: 175, width: 160, height: 100 },
  })
  feed(125, hand('point', 0.42, 0.4))
  assert.equal(page.selection[0], card)
  feed(1, hand('pinch'))
  assert.equal(page.selection[0], b)
  h.events.selectionchange()
  menu()
  choose(9)
  choose(7)
  feed(5, hand('open'))
  await tick()
  assert.ok(h.state.adding)
  feed(125, hand('point', 0.05, 0.05))
  assert.equal(page.selection.length, 1)
  feed(8, hand('pinch'))
  assert.equal(page.selection.length, 2)
  assert.equal(page.selection[1], card)
  feed(11, hand('open'))
  assert.ok(!h.state.adding)
  assert.equal(h.commits, 0)
})
test('Auto Layout · направление, выравнивание и перенос строк', async () => {
  const { card, h, menu, choose, approve } = await start()
  menu()
  choose(9)
  choose(0)
  await approve()
  assert.equal(card.layoutMode, 'HORIZONTAL')
  menu()
  choose(9)
  choose(3)
  choose(7)
  await approve()
  assert.equal(card.primaryAxisAlignItems, 'CENTER')
  menu()
  choose(9)
  choose(5)
  await approve()
  assert.equal(card.layoutWrap, 'WRAP')
  assert.equal(h.commits, 3)
})
test('Токены · локальный стиль заливки применяется к простому слою', async () => {
  const { card, figma, h, menu, choose, approve } = await start()
  const style = { type: 'PAINT', id: 'style', name: 'Surface/Light' }
  Object.assign(figma, {
    getLocalPaintStylesAsync: async () => [style],
    getStyleByIdAsync: async () => style,
  })
  let value = ''
  Object.assign(card, {
    fills: [],
    setFillStyleIdAsync: async (id: string) => {
      value = id
    },
  })
  menu()
  choose(10)
  choose(1)
  await tick()
  choose(0)
  await approve()
  assert.equal(value, 'style')
  assert.equal(h.commits, 1)
})
test('Тренировка · захват, сдвиг и отпускание не редактируют файл', async () => {
  const { h, page, card, feed, menu, choose } = await start()
  menu()
  choose(11)
  choose(7)
  feed(16, hand('point'))
  assert.equal(h.state.palette?.lesson?.step, 1)
  feed(6, hand('pinch'))
  feed(6, hand('pinch', 0.8))
  assert.equal(h.state.palette?.lesson?.step, 2)
  feed(7, hand('open'))
  assert.equal(h.state.palette?.lesson?.step, 3)
  feed(33, hand('open'))
  assert.equal(h.state.palette, undefined)
  assert.equal(h.commits, 0)
  assert.equal(page.selection[0], card)
  assert.equal(card.x, 0)
})
test('Auto Layout · при отказе Figma соседние слои остаются в исходном порядке', async () => {
  const { h, page, card, build, menu, choose, approve, figma } = await start()
  const middle = build('RECTANGLE'),
    last = build('RECTANGLE')
  page.selection = [card, last]
  Object.assign(figma, {
    createFrame() {
      const f = build('FRAME')
      Object.defineProperty(f, 'layoutMode', {
        get: () => 'NONE',
        set: (v) => {
          if (v === 'HORIZONTAL') throw Error('Отказ Figma')
        },
      })
      return f
    },
  })
  menu()
  choose(9)
  choose(0)
  await approve()
  assert.deepEqual(
    page.children.map((c: any) => c.id),
    [card.id, middle.id, last.id],
  )
  assert.equal(page.selection[0], card)
  assert.equal(page.selection[1], last)
  assert.equal(h.commits, 0)
})

test('Ручка размера · видимый щипок ведёт угол с обрезанным запястьем, неполная ладонь не завершает', async () => {
  const { h, feed, partial } = await start()
  feed(10, hand('point', 0.16, 0.2))
  feed(4, hand('pinch', 0.35, 0.4))
  for (let i = 0; i < 7; i++) partial(hand('pinch', 0.39, 0.45))
  assert.equal(h.state.preview?.box?.width, 240)
  for (let i = 0; i < 8; i++) partial(hand('open'))
  assert.equal(h.commits, 0)
  assert.equal(h.state.preview?.box?.width, 240)
})
test('Сетка · краткая потеря руки сохраняет схему и сбрасывает отсчёт подтверждения', async () => {
  const { h, feed, menu, choose, approve } = await start()
  menu()
  choose(11)
  choose(1)
  feed(10, hand('open'))
  feed(9)
  feed(6, hand('open'))
  assert.equal(h.state.palette?.grid?.count, 6)
  assert.equal(h.commits, 0)
  await approve()
  assert.equal(h.commits, 0)
  feed(1, hand('point'))
  feed(1, hand('pinch'))
  await tick()
  assert.equal(h.commits, 1)
})

test('Захват · кольцо держит угол при сгибании пальца, движение считают от щипка', async () => {
  const { h, feed } = await start()
  feed(9, hand('point', 0.154, 0.19))
  assert.equal(h.state.handle, 1)
  feed(4, hand('point', 0.11, 0.28))
  assert.equal(h.state.handle, 1)
  assert.deepEqual(h.state.map?.pointer, { x: 160, y: 100 })
  feed(2, hand('other', 0.26, 0.4))
  feed(3, hand('pinch', 0.35, 0.4))
  assert.equal(h.state.mode, 'size')
  assert.equal(h.state.preview?.box?.width, 160)
  feed(4, hand('pinch', 0.39, 0.45))
  assert.equal(h.state.preview?.box?.width, 240)
  assert.equal(h.commits, 0)
})
test('Захват · можно перевести указатель на другую ручку или увести в пустое место', async () => {
  const { h, feed } = await start()
  feed(9, hand('point', 0.16, 0.2))
  feed(12, hand('point', 0.024, 0.048))
  assert.equal(h.state.handle, 5)
  feed(10, hand('point', 0.5, 0.5))
  assert.equal(h.state.handle, undefined)
  feed(5, hand('pinch'))
  assert.equal(h.state.preview, undefined)
  assert.equal(h.commits, 0)
})
test('Захват · другая рука и изменение масштаба не подхватывают прежнюю ручку', async () => {
  for (const reason of ['hand', 'zoom']) {
    const { h, feed, figma } = await start()
    feed(9, hand('point', 0.16, 0.2))
    if (reason === 'zoom') figma.viewport.zoom = 2
    feed(3, hand('pinch', 0.35, 0.4, reason === 'hand' ? 2 : 1))
    assert.equal(h.state.preview, undefined, reason)
    assert.equal(h.commits, 0)
  }
})

test('Захват · просроченная ручка не превращает затянувшийся щипок в перенос', async () => {
  const { h, feed, card } = await start()
  feed(9, hand('point', 0.16, 0.2))
  feed(10, hand('other'))
  assert.equal(h.state.handle, undefined)
  feed(8, hand('pinch'))
  feed(4, hand('pinch', 0.6, 0.6))
  assert.equal(h.state.preview, undefined)
  assert.equal(card.x, 0)
})

test('Ручка · первый кадр наведения допускает щипок, простое наведение не меняет слой', async () => {
  const { h, feed, card } = await start()
  feed(100, hand('point', 0.16, 0.2))
  assert.equal(!!h.state.preview, false)
  assert.equal(h.commits, 0)
  feed(4, hand('open'))
  feed(1, hand('point', 0.16, 0.2))
  assert.equal(h.state.handle, 1)
  feed(1, hand('pinch', 0.35, 0.4))
  assert.equal(h.state.mode, 'size')
  assert.equal(h.state.preview?.box?.width, card.width)
})

test('Голос · один пропуск и лишняя кисть не закрывают экран запроса', async () => {
  const { h, menu, choose, feed } = await start()
  menu()
  choose(11)
  choose(6)
  feed(1)
  feed(1, hand('open'), hand('open', 0.8, 0.3, 2))
  assert.equal(h.state.palette?.tool, 'listen')
  assert.ok(!h.state.listening)
  feed(6, hand('open'))
  await tick()
  assert.ok(h.state.listening)
})
test('Речь · синоним радиуса и проверка Auto Layout до подтверждения', async () => {
  const { h, card, say, approve } = await start()
  Object.assign(card, { topLeftRadius: 44, topRightRadius: 44, bottomLeftRadius: 44, bottomRightRadius: 44 })
  say('Закругление шестнадцать')
  assert.equal(card.topLeftRadius, 44)
  await approve()
  assert.deepEqual(
    [card.topLeftRadius, card.topRightRadius, card.bottomLeftRadius, card.bottomRightRadius],
    [16, 16, 16, 16],
  )
  card.layoutMode = 'NONE'
  say('Отступы 12')
  assert.equal(Boolean(h.state.palette), false)
  assert.match(h.state.notice || '', /Auto Layout/)
})
test('Сетка · отпускание и изучение не создают копии, только новый осознанный щипок', async () => {
  const { h, menu, choose, feed } = await start()
  menu()
  choose(11)
  choose(5)
  feed(30, hand('open'))
  await tick()
  assert.equal(h.commits, 0)
  feed(30, hand('point'))
  feed(4, hand('pinch'))
  await tick()
  assert.equal(h.commits, 1)
})
test('Клавиатура · крайние буквы, пропуск при сгибании и один ввод за щипок', async () => {
  const { h, feed, menu, choose } = await start()
  menu()
  choose(5)
  for (let i = 0; i < 3; i++)
    for (const x of [0, 1]) {
      feed(2, hand('point', x, 0))
      feed(1)
      feed(6, hand('pinch'))
    }
  assert.equal(h.state.palette?.content?.length, 6)
})
test('Фрейм вокруг слоя · охват без сдвига, частичное пересечение остаётся снаружи', async (t) => {
  const { page, card, build, figma } = await start()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'figma')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'figma', original)
    else Reflect.deleteProperty(globalThis, 'figma')
  })
  Object.assign(globalThis, { figma })
  const other = build('RECTANGLE')
  other.absoluteTransform = [
    [1, 0, 120],
    [0, 1, 0],
  ]
  const { perform } = await import('../plugin/main/commands')
  await perform('frame', { x: -10, y: -20, width: 200, height: 160 }, '', () => true)
  const frame = page.selection[0]
  assert.equal(card.parent.id, frame.id)
  assert.equal(other.parent.id, page.id)
  assert.deepEqual((card as any).relativeTransform, [
    [1, 0, 10],
    [0, 1, 20],
  ])
})

test('Отмена в любой фазе оставляет камеру и возвращает обзор без слоя', async () => {
  for (const phase of ['menu', 'type', 'place', 'drag', 'grid', 'voice']) {
    const { h, menu, choose, page, feed, say } = await start()
    if (phase === 'voice') say('Радиус 8')
    else {
      menu()
      if (phase === 'type') choose(5)
      if (phase === 'grid') {
        choose(11)
        choose(5)
      }
      if (phase === 'place' || phase === 'drag') choose(1)
      if (phase === 'drag') {
        feed(1, hand('point'))
        feed(4, hand('pinch'))
        feed(8)
      }
    }
    h.send({ type: 'cancel' })
    feed(12, hand('pinch'))
    assert.ok(h.state.active && h.state.ready)
    assert.equal(h.state.mode, 'browse')
    assert.ok(!h.state.palette && !h.state.preview)
    assert.equal(page.children.length, 1)
    assert.equal(h.commits, 0)
  }
})
test('После голоса старый щипок, отложенный результат и ладонь от входа не применяют команду', async () => {
  const { h, card, feed, page, build } = await start()
  const n = build('RECTANGLE')
  page.selection = [card]
  h.send({ type: 'listen' })
  feed(8, hand('point', 0.1, 0.1))
  h.send({ type: 'speech', phrase: 'Команда вне списка', time: 1700000000320 })
  feed(12, hand('pinch'))
  assert.equal(page.selection[0], card)
  assert.notEqual(page.selection[0], n)
  h.send({ type: 'listen' })
  h.send({ type: 'speech', phrase: 'Радиус 18', time: 1700000000320 })
  assert.ok(h.state.listening)
  feed(5, hand('open'))
  h.send({ type: 'speech', phrase: 'Радиус 16', time: 1700000001000 })
  feed(24, hand('open'))
  assert.equal(h.commits, 0)
  feed(1, hand('point'))
  feed(15, hand('open'))
  await tick()
  assert.equal(card.topLeftRadius, 16)
  assert.equal(h.commits, 1)
})
test('Наверх · только выбранный одноимённый фрейм, без поиска среди повторов', async () => {
  const { page, card, build, say, approve, h } = await start()
  build('FRAME').name = 'Frame 1'
  say('Перенеси фрейм один наверх')
  assert.equal(Boolean(h.state.palette), false)
  card.name = 'Frame 1'
  say('Перенеси фрейм один наверх')
  assert.match(h.state.palette?.detail || '', /передний план/)
  await approve()
  assert.equal(page.children.at(-1), card)
  assert.equal(h.commits, 1)
})
test('Ручки сторон · меняется одна ось, противоположная грань остаётся неподвижной', async () => {
  for (const [x, y, kind, w, height, left, top] of [
    [0, 0.1, 6, 140, 100, 20, 0],
    [0.16, 0.1, 7, 180, 100, 0, 0],
    [0.08, 0, 8, 160, 90, 0, 10],
    [0.08, 0.2, 9, 160, 110, 0, 0],
  ]) {
    const { h, card, feed, approve } = await start()
    Object.assign(card, {
      layoutMode: 'NONE',
      resize(w: number, h: number) {
        card.width = w
        card.height = h
      },
    })
    feed(4, hand('point', x, y))
    assert.equal(h.state.handle, kind)
    feed(3, hand('pinch'))
    feed(6, hand('pinch', 0.52, 0.52))
    await approve()
    assert.deepEqual([card.width, card.height, card.x, card.y], [w, height, left, top])
    assert.equal(h.commits, 1)
  }
})
test('Клавиатура · контакт видимых кончиков после указания не дублирует ввод', async () => {
  const { h, feed, partial, menu, choose } = await start()
  menu()
  choose(5)
  partial(hand('pinch'))
  assert.equal(h.state.palette?.content, '')
  feed(1, hand('point', 1, 0))
  for (let i = 0; i < 5; i++) partial(hand('pinch'))
  feed(4, hand('pinch'))
  assert.equal(h.state.palette?.content, 'г')
})
test('Быстрые действия · родитель и снятие выделения не правят документ', async () => {
  const { card, page, build, h } = await start()
  const child = build('RECTANGLE')
  ;(card as any).appendChild(child)
  page.selection = [child]
  h.send({ type: 'parent' })
  await tick()
  assert.equal(page.selection[0], card)
  h.send({ type: 'deselect' })
  await tick()
  assert.equal(page.selection.length, 0)
  assert.equal(h.commits, 0)
})

test('Отмена в меню · короткая ошибка «палец вверх» не сбрасывает кулак и не запускает копию', async () => {
  const { h, menu, feed, choose } = await start()
  menu()
  choose(1)
  feed(5, hand('fist'))
  feed(1, hand('thumb'))
  feed(6, hand('fist'))
  assert.equal(h.state.palette, undefined)
  assert.equal(h.state.mode, 'browse')
  assert.equal(h.commits, 0)
})
test('Сетка · новая рука после наведения и старый щипок не создают Grid', async () => {
  const { h, menu, choose, feed } = await start()
  menu()
  choose(11)
  choose(5)
  feed(3, hand('point'))
  feed(3, hand('pinch', 0.5, 0.5, 2))
  feed(10, hand('pinch'))
  await tick()
  assert.equal(h.commits, 0)
  assert.equal(h.state.palette?.grid?.count, 12)
})

test('Фрейм · число слоёв в контуре совпадает с результатом после создания', async () => {
  const { h, menu, feed, choose, approve, card, page, build } = await start()
  const locked = build('RECTANGLE')
  locked.locked = true
  menu()
  choose(0)
  feed(3, hand('point', 0, 0))
  feed(4, hand('pinch', 0.35, 0.4))
  for (const [x, count] of [
    [0.55, 1],
    [0.49, 0],
    [0.55, 1],
  ]) {
    feed(4, hand('pinch', x, 0.65))
    assert.equal(h.state.enclosed, count)
    assert.equal(card.parent.id, page.id)
  }
  await approve()
  assert.equal(card.parent.id, page.selection[0].id)
  assert.equal(locked.parent.id, page.id)
  assert.equal(h.state.enclosed, undefined)
  assert.equal(h.commits, 1)
})
test('Отмена · чужой кулак и большой палец не заканчивают удержание', async () => {
  const { h, menu, feed } = await start()
  menu()
  feed(6, hand('fist'))
  feed(5, hand('fist', 0.4, 0.5, 2))
  feed(12, hand('thumb', 0.4, 0.5, 2))
  assert.equal(h.state.palette?.menu, 'main')
  assert.equal(h.commits, 0)
})
