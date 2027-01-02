import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hand } from '../shared/types'
import { host } from './host'
import { keyTools, letters, shapes } from '../shared/commands'

async function scene() {
  let time = 100000
  const h = await host(() => time)
  const { figma, page, card } = h
  const created: any[] = []
  const create = (type: string) => {
    const n = {
      ...card,
      type,
      id: 'new' + created.length,
      name: '',
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      layoutMode: 'NONE',
      children: [],
      fills: [],
      characters: '',
      resize(w: number, v: number) {
        this.width = w
        this.height = v
      },
      remove() {
        page.children = page.children.filter((p: any) => p !== n)
      },
    }
    created.push(n)
    page.children = [...page.children, n]
    return n
  }
  Object.assign(figma, {
    createRectangle: () => create('RECTANGLE'),
    createEllipse: () => create('ELLIPSE'),
    createFrame: () => create('FRAME'),
    createText: () => create('TEXT'),
    createStar: () => create('STAR'),
    createPolygon: () => create('POLYGON'),
    loadFontAsync: async () => {},
  })
  Object.assign(card, {
    fills: [],
    absoluteTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    absoluteBoundingBox: { x: 0, y: 0, width: 160, height: 100 },
  })
  for (const type of ['connect', 'paired', 'ready', 'handsFree'] as const) h.send({ type })
  const hand = (pose: Hand['pose'], x = 0.5, y = 0.5, id = 1): Hand => ({
    pose,
    x,
    y,
    id,
    angle: 0,
    spread: 0.4,
  })
  const feed = (n: number, ...hands: Hand[]) => {
    for (let i = 0; i < n; i++) {
      h.send({ type: 'frame', time: (time += 40), hands })
      h.events.timer()
    }
  }
  function menu() {
    feed(17, hand('point'), hand('open', 0.2, 0.5, 2))
    assert.equal(h.state.palette?.menu, 'main')
  }
  function choose(index: number, key = false) {
    const cols = key ? 7 : 3,
      rows = key ? 6 : h.state.palette?.menu === 'main' ? 4 : 3
    feed(7, hand('point', ((index % cols) + 0.5) / cols, (Math.floor(index / cols) + 0.5) / rows))
    assert.equal(h.state.palette?.index, index)
    feed(4, hand('pinch'))
  }
  function place() {
    feed(7, hand('point', 0.2, 0.3))
    feed(4, hand('pinch', 0.4, 0.45))
  }
  async function release() {
    feed(6, hand('open'))
    await new Promise(setImmediate)
  }
  return { h, created, hand, menu, choose, feed, place, release, advance: () => (time += 40) }
}

for (const [i, tool] of shapes.entries())
  test('Меню · создание ' + tool + ' в текущем viewport только после отпускания', async () => {
    const { h, created, menu, choose, place, feed, hand, release } = await scene()
    h.figma.viewport.bounds = { x: 100, y: -200, width: 1000, height: 500 }
    menu()
    choose(i)
    if (tool === 'text') {
      choose(letters.ru.indexOf('я'), true)
      choose(41, true)
    }
    assert.equal(h.state.palette?.phase, 'place')
    if (tool === 'text') feed(7, hand('point', 0.2, 0.3))
    else {
      place()
      feed(5, hand('pinch', 0.6, 0.65))
    }
    assert.equal(created.length, 0)
    assert.equal(h.commits, 0)
    await release()
    assert.equal(h.commits, 1, h.state.notice)
    assert.equal(h.state.palette, undefined)
    const n = created[0]
    assert.equal(h.page.selection[0], n)
    assert.deepEqual([n.x, n.y], [300, -50])
    if (tool === 'text') assert.equal(n.characters, 'я')
    else assert.deepEqual([n.width, n.height], [200, 100])
    feed(18, hand('open'))
    assert.equal(created.length, 1)
  })

test('Меню · потеря руки, смена руки, пауза, выход, фокус, выделение и масштаб исключают создание', async () => {
  for (const reason of [
    'missing',
    'swap',
    'pause',
    'fist',
    'blur',
    'disconnect',
    'selection',
    'zoom',
    'old',
  ]) {
    const { h, menu, choose, place, feed, hand, release, created } = await scene()
    menu()
    choose(1)
    place()
    if (reason === 'missing') feed(1)
    if (reason === 'swap') feed(1, hand('open', 0.2, 0.4, 2))
    if (reason === 'fist') feed(10, hand('fist'))
    if (reason === 'selection') h.events.selectionchange()
    if (reason === 'zoom') h.figma.viewport.bounds.width = 600
    if (reason === 'old') {
      feed(70)
    }
    if (reason === 'pause' || reason === 'blur' || reason === 'disconnect') h.send({ type: reason })
    await release()
    assert.equal(created.length, 0, reason)
    assert.equal(h.commits, 0, reason)
  }
})
test('Меню · палитра сохраняет привязки, простой цвет меняется одним действием', async () => {
  for (const blocked of [false, true]) {
    const { h, menu, choose, release } = await scene()
    const node = Object.assign(h.card, {
      boundVariables: blocked ? { fills: [{ id: 'v' }] } : {},
      fills: [] as any[],
    })
    menu()
    choose(6)
    choose(0)
    assert.equal(h.commits, 0)
    await release()
    assert.equal(h.commits, blocked ? 0 : 1)
    assert.equal(node.fills.length, blocked ? 0 : 1)
  }
})
test('Меню · набор имени на двух языках, стирание и подтверждение', async () => {
  const { h, menu, choose, release } = await scene()
  menu()
  choose(7)
  choose(6)
  for (const key of [35, 0, 35, 36, 0, 39, 37, 1, 41]) choose(key, true)
  assert.equal(h.card.name, 'Card')
  await release()
  assert.equal(h.card.name, 'Й2')
  assert.equal(h.commits, 1)
})
test('Меню · масштаб, выбор соседнего слоя и отмена требуют явного отпускания', async () => {
  const { h, menu, choose, release, hand, feed } = await scene()
  let undo = 0
  Object.assign(h.figma, { triggerUndo: () => undo++ })
  menu()
  choose(8)
  choose(4)
  await release()
  assert.equal(h.figma.viewport.zoom, 1.25)
  const sibling = { ...h.card, id: 'second' }
  h.page.children = [h.card, sibling]
  menu()
  choose(8)
  choose(7)
  await release()
  assert.equal(h.page.selection[0], sibling)
  menu()
  choose(8)
  choose(5)
  feed(8, hand('open'))
  assert.equal(undo, 0)
  feed(15, hand('open'))
  assert.equal(undo, 1)
})
test('Клавиатура · удержание щипка не дублирует буквы, слово «кот» размещается ладонью', async () => {
  const { h, menu, choose, feed, hand, release, created } = await scene()
  menu()
  choose(shapes.indexOf('text'))
  for (const letter of 'кот') {
    choose(letters.ru.indexOf(letter), true)
    feed(15, hand('pinch'))
  }
  assert.equal(h.state.palette?.content, 'кот')
  choose(35 + keyTools.indexOf('Готово'), true)
  feed(7, hand('point', 0.2, 0.3))
  assert.equal(h.state.palette?.armed, true)
  assert.equal(h.state.palette?.phase, 'place')
  assert.match(h.state.palette!.hint, /Раскрой ладонь/)
  feed(2, hand('point', 0.9, 0.9))
  feed(3, hand('other', 0.1, 0.2))
  feed(2, hand('open', 0.9, 0.9))
  assert.equal(created.length, 0)
  await release()
  assert.equal(h.commits, 1)
  assert.equal(created.length, 1)
  assert.equal(h.page.selection[0], created[0])
  assert.equal(created[0].characters, 'кот')
  assert.deepEqual([created[0].x, created[0].y], [200, 150])
  assert.equal(created[0].fontName.family, 'Inter')
  assert.equal(created[0].fontName.style, 'Regular')
  assert.equal(created[0].fontSize, 24)
})

test('Клавиатура · регистр, пробел, язык, цифры и исправление до размещения', async () => {
  const { h, menu, choose, feed, hand, release, created } = await scene()
  const key = (name: (typeof keyTools)[number]) => choose(35 + keyTools.indexOf(name), true)
  menu()
  choose(shapes.indexOf('text'))
  key('Готово')
  assert.equal(h.state.palette?.phase, 'type')
  key('Аа')
  for (const letter of 'кот') choose(letters.ru.indexOf(letter), true)
  key('Пробел')
  key('Язык')
  choose(letters.en.indexOf('a'), true)
  key('123')
  choose(letters.num.indexOf('2'), true)
  key('Стереть')
  choose(letters.num.indexOf('3'), true)
  assert.equal(h.state.palette?.content, 'КОТ A3')
  key('Готово')
  feed(7, hand('point', 0.2, 0.3))
  assert.equal(h.commits, 0)
  await release()
  assert.equal(h.commits, 1)
  assert.equal(created[0].characters, 'КОТ A3')
})

test('Меню · отложенная загрузка шрифта после потери фокуса не создаёт текст', async () => {
  const { h, menu, choose, feed, hand, release, created } = await scene()
  let done!: () => void
  Object.assign(h.figma, { loadFontAsync: () => new Promise<void>((resolve) => (done = resolve)) })
  menu()
  choose(5)
  choose(0, true)
  choose(41, true)
  feed(7, hand('point', 0.2, 0.3))
  await release()
  h.send({ type: 'blur' })
  done()
  await new Promise(setImmediate)
  assert.equal(created.length, 0)
})

test('Текст · ладонь без указания, чужая кисть и пропажа руки не создают слой', async () => {
  const { h, menu, choose, feed, hand, created, release } = await scene()
  menu()
  choose(5)
  choose(0, true)
  choose(41, true)
  await release()
  assert.equal(created.length, 0)
  for (const reason of ['missing', 'otherHand', 'both', 'pinch', 'noise']) {
    feed(6, hand('point', 0.4, 0.45))
    if (reason === 'missing') feed(1)
    if (reason === 'otherHand') feed(6, hand('open', 0.5, 0.5, 2))
    if (reason === 'both') feed(1, hand('open'), hand('point', 0.4, 0.5, 2))
    if (reason === 'pinch') feed(12, hand('pinch'))
    if (reason === 'noise') feed(12, hand('other'))
    await release()
    assert.equal(created.length, 0, reason)
    assert.equal(h.state.palette?.content, 'й')
    assert.equal(h.state.palette?.phase, 'place')
  }
  feed(8, hand('point', 0.7, 0.4))
  await release()
  assert.equal(created.length, 1)
  assert.deepEqual([created[0].x, created[0].y], [700, 200])
  assert.equal(h.commits, 1)
})
test('Текст · можно перенести метку до раскрытия ладони и отменить кулаком', async () => {
  const { h, menu, choose, feed, hand, created, release } = await scene()
  menu()
  choose(5)
  choose(1, true)
  choose(41, true)
  feed(6, hand('point', 0.3, 0.25))
  feed(2, hand('open'))
  feed(8, hand('point', 0.55, 0.65))
  assert.equal(h.state.palette?.cursor?.x, 0.55)
  assert.equal(h.state.palette?.cursor?.y, 0.65)
  feed(10, hand('fist'))
  await release()
  assert.equal(h.state.palette, undefined)
  assert.equal(created.length, 0)
  assert.equal(h.commits, 0)
})
test('Клавиатура · два смещённых кадра перед щипком не переносят выбор на соседнюю букву', async () => {
  const { h, menu, choose, feed, hand } = await scene()
  menu()
  choose(5)
  feed(10, hand('point', 3.5 / 7, 0.5 / 6))
  feed(2, hand('point', 4.5 / 7, 0.5 / 6))
  feed(1, hand('pinch'))
  assert.equal(h.state.palette?.content, 'к')
  choose(4, true)
  assert.equal(h.state.palette?.content, 'ке')
})
test('Меню · вторая рука за краем не блокирует указатель после вызова', async () => {
  const { h, menu, hand, advance } = await scene()
  menu()
  for (let i = 0; i < 10; i++)
    h.send({
      type: 'frame',
      time: advance(),
      hands: [hand(i < 7 ? 'point' : 'pinch', 0.5, 0.16)],
      edgeIds: [2],
    })
  assert.equal(h.state.palette?.tool, 'rect')
  assert.equal(h.state.palette?.phase, 'place')
})
test('Меню · нельзя вызвать поверх двух щипков или одним случайным кадром', async () => {
  const { h, feed, hand } = await scene()
  feed(1, hand('point'), hand('open', 0.2, 0.5, 2))
  feed(14, hand('pinch', 0.32), hand('pinch', 0.75, 0.5, 2))
  assert.equal(h.state.mode, 'size')
  assert.ok(h.state.preview)
  feed(3, hand('point'), hand('open', 0.2, 0.5, 2))
  assert.equal(h.state.palette, undefined)
})

test('Меню · мелкое дрожание на границе не сбивает букву, соседняя клавиша остаётся доступна', async () => {
  const { h, menu, choose, feed, hand } = await scene()
  menu()
  choose(5)
  feed(7, hand('point', 5.5 / 7, 2.5 / 6))
  feed(4, hand('point', 6.08 / 7, 3.08 / 6))
  assert.equal(h.state.palette?.index, 19)
  feed(4, hand('pinch'))
  assert.equal(h.state.palette?.content, 'л')
  feed(7, hand('point', 6.5 / 7, 2.5 / 6))
  feed(4, hand('pinch'))
  assert.equal(h.state.palette?.content, 'лд')
  assert.equal(h.commits, 0)
})

test('Меню · после смены руки у края нельзя выбрать плитку предыдущей руки', async () => {
  const { h, menu, feed, hand } = await scene()
  menu()
  feed(7, hand('point', 1, 1))
  assert.equal(h.state.palette?.index, 11)
  feed(1, hand('point', 0, 1, 2))
  assert.equal(h.state.palette?.index, 9)
  feed(3, hand('pinch', 0, 1, 2))
  assert.equal(h.state.palette?.menu, 'main')
  assert.equal(h.commits, 0)
})

test('Меню · подсветка сразу готова к щипку и гаснет при потере руки и переходе в клавиатуру', async () => {
  const { h, menu, feed, hand } = await scene()
  menu()
  const aim = hand('point', 0.84, 0.375)
  feed(1, aim)
  assert.equal(h.state.palette?.index, 5)
  assert.equal(h.state.palette?.armed, true)
  feed(4, aim)
  assert.equal(h.state.palette?.armed, true)
  feed(1)
  assert.equal(h.state.palette?.armed, undefined)
  feed(5, aim)
  feed(1, hand('pinch'))
  assert.equal(h.state.palette?.phase, 'type')
  assert.equal(h.state.palette?.armed, undefined)
  feed(5, aim)
  assert.equal(h.state.palette?.armed, true)
  feed(1, hand('fist'))
  assert.equal(h.state.palette?.armed, undefined)
  assert.equal(h.state.palette?.index, undefined)
  assert.equal(h.commits, 0)
})

test('Создание · переход от указания к щипку переживает два пропуска и случайную позу', async () => {
  const { h, menu, choose, feed, hand, created } = await scene()
  menu()
  choose(1)
  feed(6, hand('point', 0.2, 0.3))
  feed(2)
  feed(2, hand('two'))
  feed(3, hand('pinch', 0.4, 0.5))
  assert.equal(h.state.palette?.phase, 'drag')
  assert.equal(h.state.palette?.draft?.x, 200)
  assert.equal(h.state.palette?.draft?.y, 150)
  assert.equal(created.length, 0)
})
test('Создание · размер и начальная точка не теряются при выходе за край, перекрытии или ошибочном кулаке', async () => {
  for (const interruption of ['edge', 'two', 'fist', 'other']) {
    const { h, menu, choose, place, feed, hand, created, release } = await scene()
    menu()
    choose(1)
    place()
    feed(5, hand('pinch', 0.6, 0.65))
    const box = h.state.palette?.draft
    assert.equal(box?.width, 200)
    if (interruption === 'edge') feed(30)
    if (interruption === 'two') feed(8, hand('pinch'), hand('open', 0.2, 0.2, 2))
    if (interruption === 'fist') feed(2, hand('fist'))
    if (interruption === 'other') feed(8, hand('other'))
    await release()
    assert.equal(created.length, 0, interruption)
    assert.deepEqual(h.state.palette?.draft, box)
    assert.ok(h.state.palette?.suspended)
    feed(5, hand('pinch', 0.25, 0.3, 3))
    assert.deepEqual(h.state.palette?.draft, box)
    assert.equal(h.state.palette?.suspended, undefined)
    feed(4, hand('pinch', 0.29, 0.34, 3))
    feed(7, hand('open', 0.29, 0.34, 3))
    await new Promise(setImmediate)
    assert.equal(created.length, 1, interruption)
    const n = created[0]
    assert.deepEqual([n.x, n.y, n.width, n.height], [200, 150, 240, 120])
    assert.equal(h.commits, 1)
  }
})
test('Создание · выброс не сдвигает угол, после начала растягивания нет скачка к 100 × 100', async () => {
  const { h, menu, choose, place, feed, hand } = await scene()
  menu()
  choose(1)
  place()
  feed(4, hand('pinch', 0.45, 0.5))
  const box = h.state.palette?.draft
  feed(1, hand('pinch', 0.91, 0.8))
  assert.deepEqual(h.state.palette?.draft, box)
  feed(4, hand('pinch', 0.405, 0.46))
  assert.equal(h.state.palette?.draft?.width, 4)
  assert.equal(h.state.palette?.draft?.height, 4)
  const small = h.state.palette?.draft
  feed(70)
  assert.equal(h.state.palette?.phase, 'drag')
  assert.deepEqual(h.state.palette?.draft, small)
  assert.ok(h.state.palette?.suspended)
})

test('Три создания подряд · прерывание, возврат щипка, одно раскрытие — один слой', async () => {
  const { h, menu, choose, place, feed, hand, created, release } = await scene()
  for (const n of [0, 2, 24]) {
    menu()
    choose(1)
    place()
    feed(5, hand('pinch', 0.6, 0.65))
    const draft = h.state.palette?.draft
    feed(n)
    if (n) {
      feed(6, hand('pinch', 0.36, 0.39))
      assert.deepEqual(h.state.palette?.draft, draft)
    }
    await release()
    assert.equal(created.length, h.commits)
  }
  assert.equal(created.length, 3)
})

test('Текст · пока загружается шрифт, ладонь другой руки не продлевает подтверждение', async () => {
  for (const id of [2, 1]) {
    const { h, menu, choose, feed, hand, release, created } = await scene()
    let done!: () => void
    Object.assign(h.figma, { loadFontAsync: () => new Promise<void>((resolve) => (done = resolve)) })
    menu()
    choose(5)
    choose(0, true)
    choose(41, true)
    feed(7, hand('point', 0.2, 0.3))
    await release()
    feed(8, hand('open', 0.5, 0.5, id))
    done()
    await new Promise(setImmediate)
    assert.equal(created.length, id === 1 ? 1 : 0)
  }
})

test('Фрейм · потеря щипка на пять секунд не стирает контур и не разрешает создание ладонью', async () => {
  const { h, menu, choose, place, feed, hand, release, created } = await scene()
  menu()
  choose(0)
  place()
  feed(6, hand('pinch', 0.6, 0.65))
  const draft = h.state.palette?.draft
  assert.equal(draft?.width, 200)
  feed(75)
  feed(50, hand('point'))
  await release()
  assert.equal(created.length, 0)
  assert.deepEqual(h.state.palette?.draft, draft)
  assert.ok(h.state.palette?.suspended)
  feed(1, hand('pinch', 0.34, 0.39))
  await release()
  assert.equal(created.length, 0)
  feed(6, hand('pinch', 0.34, 0.39))
  feed(4, hand('pinch', 0.38, 0.43))
  await release()
  assert.equal(created.length, 1)
  const n = created[0]
  assert.deepEqual([n.x, n.y, n.width, n.height], [200, 150, 240, 120])
})
test('Фрейм · одиночные пропуски через каждые два кадра не замораживают изменение размера', async () => {
  const { h, menu, choose, place, feed, hand, created } = await scene()
  menu()
  choose(0)
  place()
  feed(6, hand('pinch', 0.6, 0.65))
  for (let i = 1; i <= 28; i++) {
    feed(1)
    feed(2, hand('pinch', 0.6 + i * 0.005, 0.65))
  }
  assert.equal(h.state.palette?.phase, 'drag')
  assert.ok((h.state.palette?.draft?.width || 0) > 320)
  assert.equal(created.length, 0)
  feed(12, hand('fist'))
  assert.equal(h.state.palette, undefined)
  assert.equal(created.length, 0)
})

test('Фрейм · краткий ложный кулак перед щипком не стирает первый угол', async () => {
  const { h, menu, choose, feed, hand, created } = await scene()
  menu()
  choose(0)
  feed(6, hand('point', 0.2, 0.3))
  feed(6, hand('fist'))
  feed(5, hand('other'))
  feed(3, hand('pinch', 0.4, 0.5))
  assert.equal(h.state.palette?.phase, 'drag')
  assert.equal(h.state.palette?.draft?.x, 200)
  assert.equal(h.state.palette?.draft?.y, 150)
  assert.equal(created.length, 0)
})

test('Фрейм · раскрытие ладони с пропусками завершается ровно одним слоем', async () => {
  const { h, menu, choose, feed, hand, created, advance } = await scene()
  menu()
  choose(0)
  feed(5, hand('point', 0.2, 0.3))
  const grip = { ...hand('pinch'), palm: { x: 0.4, y: 0.45 } }
  feed(3, grip)
  const palm = { x: 0.6, y: 0.65 }
  const partial = () =>
    h.send({ type: 'frame', time: advance(), hands: [{ ...hand('other'), palm }], partial: true })
  for (let i = 0; i < 15; i++) partial()
  const box = { x: 200, y: 150, width: 200, height: 100 }
  assert.deepEqual(h.state.palette?.draft, box)
  assert.equal(created.length, 0)
  for (let i = 0; i < 2; i++) {
    feed(1, { ...hand('open'), palm })
    partial()
    assert.equal(created.length, 0)
  }
  feed(4, { ...hand('open'), palm })
  await new Promise(setImmediate)
  assert.equal(created.length, 1)
  assert.equal(h.commits, 1)
  assert.equal(h.page.selection.length, 1)
  assert.equal(h.page.selection[0], created[0])
  for (const [key, value] of Object.entries(box)) assert.equal(created[0][key], value)
})

test('Фрейм · после потери кисти движение без щипка и чужой кулак не снимают паузу', async () => {
  const { h, menu, choose, feed, hand, created } = await scene()
  menu()
  choose(0)
  feed(5, hand('point', 0.2, 0.3))
  const palm = { x: 0.4, y: 0.45 }
  feed(3, { ...hand('pinch'), palm })
  feed(8)
  feed(25, { ...hand('fist', 0.5, 0.5, 2), palm })
  feed(10, { ...hand('other'), palm })
  feed(10, { ...hand('open'), palm })
  assert.equal(h.state.palette?.suspended, true)
  assert.equal(created.length, 0)
  feed(5, { ...hand('pinch'), palm })
  feed(12, { ...hand('fist'), palm })
  assert.equal(h.state.palette?.phase, 'drag')
  feed(11, { ...hand('fist'), palm })
  assert.equal(h.state.palette, undefined)
  assert.equal(created.length, 0)
})
