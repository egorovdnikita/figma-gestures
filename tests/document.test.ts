import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, capture, inspect, preview, isCurrent, eligible } from '../plugin/main/document.ts'

import { basis, center, localVector, wrap } from '../plugin/main/geometry.ts'

const change = { dx: 0, dy: 0, factor: 1, angle: 0, delta: 4 }
function fixture() {
  const page = { type: 'PAGE', id: 'page', selection: [] as unknown[], children: [] as unknown[] }
  const child = {
    type: 'RECTANGLE',
    x: 12,
    width: 128,
    height: 24,
    rotation: 0,
    visible: true,
    layoutPositioning: 'AUTO',
  }
  const card = {
    type: 'FRAME',
    name: 'Card',
    id: 'card',
    parent: page,
    visible: true,
    locked: false,
    removed: false,
    x: 50,
    y: 70,
    width: 160,
    height: 100,
    rotation: 0,
    layoutMode: 'VERTICAL',
    layoutWrap: 'NO_WRAP',
    layoutSizingHorizontal: 'FIXED',
    layoutSizingVertical: 'FIXED',
    primaryAxisAlignItems: 'MIN',
    itemSpacing: 12,
    paddingLeft: 12,
    paddingRight: 20,
    paddingTop: 8,
    paddingBottom: 16,
    layoutPositioning: 'AUTO',
    minWidth: null as null | number,
    maxWidth: null as null | number,
    minHeight: null as null | number,
    maxHeight: null as null | number,
    get relativeTransform(): Transform {
      return basis({
        ...{ x: this.x, y: this.y, width: this.width, height: this.height },
        angle: -this.rotation,
      })
    },
    set relativeTransform(m: Transform) {
      this.x = m[0][2]
      this.y = m[1][2]
      this.rotation = (Math.atan2(-m[1][0], m[0][0]) * 180) / Math.PI
    },
    resize(w: number, h: number) {
      this.width = w
      this.height = h
    },
    topLeftRadius: 1,
    topRightRadius: 5,
    bottomLeftRadius: 4,
    bottomRightRadius: 3,
    boundVariables: {} as Record<string, unknown>,
    children: [
      { ...child, id: 'one', y: 8 },
      { ...child, id: 'two', y: 44 },
    ],
  }
  page.children = [card]
  page.selection = [card]
  const api = {
    currentPage: page,
    commits: 0,
    getNodeByIdAsync: async (id: string) => (id === card.id ? card : null),
    commitUndo() {
      this.commits++
    },
  }
  Object.assign(globalThis, { figma: api })
  return { page, card, api }
}

test('Интервал 12 → 16 — один вызов commitUndo, повторную запись исключаем', async () => {
  const { card, api } = fixture()
  const s = capture('gap', 'all')
  const p = preview(s, change)
  assert.equal(p.value, '12 → 16 px')
  assert.equal(p.children?.[1]?.y, 48)
  assert.equal(card.itemSpacing, 12)
  assert.equal(api.commits, 0)
  const first = apply(s, change, () => true)
  await assert.rejects(apply(s, change, () => true))
  await first
  assert.equal(card.itemSpacing, 16)
  assert.equal(api.commits, 1)
  await assert.rejects(apply(s, change, () => true))
  await apply(capture('gap', 'all'), change, () => true)
  assert.equal(card.itemSpacing, 20)
  assert.equal(api.commits, 2)
})

test('Во время ожидания смена цели, блокировка, переменная или чужая правка отменяют запись', async () => {
  for (const action of ['select', 'page', 'lock', 'bind', 'remove', 'reorder', 'edit', 'pause']) {
    const { card, api, page } = fixture()
    const pending = apply(capture('gap', 'all'), change, () => action !== 'pause')
    if (action === 'select') page.selection = [{ ...card, id: 'other' }]
    if (action === 'page') page.id = 'replacement'
    if (action === 'lock') card.locked = true
    if (action === 'bind') card.boundVariables.itemSpacing = { id: 'bound' }
    if (action === 'remove') card.removed = true
    if (action === 'reorder') card.children.reverse()
    if (action === 'edit') card.itemSpacing = 18
    await assert.rejects(pending, action)
    assert.equal(card.itemSpacing, action === 'edit' ? 18 : 12)
    assert.equal(api.commits, 0)
  }
})

test('Отказ при Space between, отрицательном Gap, Wrap, Grid и единственном участнике', () => {
  for (const replacement of [
    { primaryAxisAlignItems: 'SPACE_BETWEEN' },
    { itemSpacing: -4 },
    { layoutWrap: 'WRAP' },
    { layoutMode: 'GRID' },
    { children: [{ visible: true }] },
  ]) {
    const { card } = fixture()
    Object.assign(card, replacement)
    assert.ok(inspect('gap', 'all').reason)
    assert.throws(() => capture('gap', 'all'))
  }
})

test('Отступы — одинаковая дельта для двух выбранных сторон, дробные исходники сохраняются', async () => {
  const { card, api } = fixture()
  const fields = () => [card.paddingLeft, card.paddingRight, card.paddingTop, card.paddingBottom]
  const s = capture('padding', 'horizontal')
  assert.equal(preview(s, change).value, '12 20 → 16 24 px')
  assert.deepEqual(fields(), [12, 20, 8, 16])
  await apply(s, change, () => true)
  assert.deepEqual(fields(), [16, 24, 8, 16])
  card.paddingTop = 8.25
  await apply(capture('padding', 'vertical'), change, () => true)
  assert.deepEqual(fields(), [16, 24, 12.25, 20])
  await apply(capture('padding', 'all'), { ...change, delta: -100 }, () => true)
  assert.deepEqual(fields(), [3.75, 11.75, 0, 7.75])
  assert.equal(api.commits, 3)
})

test('Связанное поле защищает обе стороны, независимые инструменты работают', async () => {
  const { card, api } = fixture()
  const s = capture('padding', 'horizontal')
  card.boundVariables.paddingRight = { id: 'pad' }
  assert.equal(isCurrent(s), false)
  await assert.rejects(
    apply(s, change, () => true),
    /Значение связано/,
  )
  assert.equal(card.paddingLeft, 12)
  assert.equal(card.paddingRight, 20)
  assert.throws(() => capture('padding', 'all'), /Значение связано/)
  assert.doesNotThrow(() => capture('gap', 'all'))
  assert.doesNotThrow(() => capture('padding', 'vertical'))
  assert.equal(api.commits, 0)
})

test('Для радиуса меняются четыре угла на одну величину, с ограничениями 0 и половины стороны', async () => {
  const { card, api } = fixture()
  card.type = 'RECTANGLE'
  const s = capture('radius', 'all')
  assert.deepEqual(s.target.radii, [1, 5, 3, 4])
  assert.deepEqual(preview(s, { ...change, delta: 80 }).radii, [46, 50, 48, 49])
  await apply(s, { ...change, delta: -40 }, () => true)
  assert.deepEqual(inspect('radius', 'all').radii, [0, 4, 2, 3])
  assert.equal(preview(capture('radius', 'all'), { ...change, delta: -4 }).changed, false)
  assert.equal(api.commits, 1)
  for (const field of ['cornerRadius', 'bottomRightRadius']) {
    card.boundVariables[field] = { id: 'radius' }
    assert.throws(() => capture('radius', 'all'), /переменной/)
    delete card.boundVariables[field]
  }
})

test('Для вложенного слоя вектор перемещения переводится в координаты повёрнутого контейнера', async () => {
  const { page, card } = fixture()
  const container = {
    type: 'FRAME',
    visible: true,
    id: 'rotated',
    parent: page,
    layoutMode: 'NONE',
    absoluteTransform: [
      [0, -1, 100],
      [1, 0, 200],
    ],
  }
  Object.assign(card, {
    parent: {
      type: 'GROUP',
      id: 'group',
      visible: true,
      parent: container,
      absoluteTransform: [
        [1, 0, 0],
        [0, 1, 0],
      ],
    },
  })
  const s = capture('move', 'all')
  assert.equal(preview(s, change).changed, false)
  await apply(s, { ...change, dx: 7, dy: 10 }, () => true)
  assert.deepEqual([card.x, card.y], [60, 63])
  assert.throws(() =>
    localVector(
      [
        [1, 1, 0],
        [1, 1, 0],
      ],
      1,
      1,
    ),
  )
})

test('Поворот и пропорциональный размер сохраняют центр в координатах родителя', async () => {
  const { card, api } = fixture()
  card.rotation = 174
  const midpoint = () => center(card.relativeTransform, card.width, card.height)
  const initial = midpoint()
  const stable = () => assert.ok(Math.hypot(midpoint().x - initial.x, midpoint().y - initial.y) < 1e-6)
  const s = capture('rotate', 'all')
  assert.equal(preview(s, { ...change, angle: 15 }).value, '174° → -171°')
  await apply(s, { ...change, angle: 15 }, () => true)
  stable()
  assert.ok(Math.abs(card.rotation + 171) < 1e-6)
  await apply(capture('size', 'all'), { ...change, factor: 1.5 }, () => true)
  stable()
  assert.deepEqual([card.width, card.height], [240, 150])
  assert.equal(api.commits, 2)
  assert.equal(wrap(-359), 1)
})

test('Min / Max применяются к общему коэффициенту, сторона не меньше 1 px', async () => {
  const { card } = fixture()
  card.minWidth = 80
  card.maxHeight = 125
  await apply(capture('size', 'all'), { ...change, factor: 0.1 }, () => true)
  assert.deepEqual([card.width, card.height], [80, 50])
  await apply(capture('size', 'all'), { ...change, factor: 10 }, () => true)
  assert.deepEqual([card.width, card.height], [200, 125])
  card.minWidth = 300
  assert.throws(() => capture('size', 'all'), /Min/)
  card.minWidth = null
  await apply(capture('size', 'all'), { ...change, factor: 0.0005 }, () => true)
  assert.deepEqual([card.width, card.height], [1.6, 1])
})

test('Hug, Fill, размещение родителем и привязки координат защищены', () => {
  const { card, page } = fixture()
  for (const sizing of ['HUG', 'FILL']) {
    card.layoutSizingHorizontal = sizing
    assert.throws(() => capture('size', 'all'), /фиксированные/)
    assert.equal(card.layoutSizingHorizontal, sizing)
    assert.doesNotThrow(() => capture('move', 'all'))
  }
  card.layoutSizingHorizontal = 'FIXED'
  Object.assign(card, {
    parent: { type: 'FRAME', layoutMode: 'VERTICAL', visible: true, id: 'parent', parent: page },
  })
  for (const mode of ['move', 'rotate', 'size', 'copy'] as const)
    assert.throws(() => capture(mode, 'all'), /родителя/)
  assert.doesNotThrow(() => capture('gap', 'all'))
  card.layoutPositioning = 'ABSOLUTE'
  for (const mode of ['move', 'rotate', 'size', 'copy'] as const)
    assert.doesNotThrow(() => capture(mode, 'all'))
  card.boundVariables.width = { id: 'width' }
  assert.throws(() => capture('size', 'all'), /переменной/)
  assert.doesNotThrow(() => capture('move', 'all'))
  card.boundVariables.x = { id: 'x' }
  for (const mode of ['move', 'rotate', 'size', 'copy'] as const)
    assert.throws(() => capture(mode, 'all'), /переменной/)
  assert.equal(card.layoutPositioning, 'ABSOLUTE')
})

test('Недоступны скрытые и заблокированные предки, компоненты, экземпляры и множественный выбор', () => {
  for (const options of [
    { type: 'COMPONENT_SET' },
    { type: 'INSTANCE' },
    { type: 'COMPONENT' },
    { visible: false },
    { locked: true },
  ]) {
    const { card, page } = fixture()
    Object.assign(card, {
      parent: { type: 'FRAME', id: 'container', visible: true, parent: page, ...options },
    })
    assert.equal(eligible(card as unknown as FrameNode), false)
    assert.throws(() => capture('gap', 'all'))
  }
  const { page, card } = fixture()
  page.selection = [card, card]
  assert.throws(() => capture('gap', 'all'), /один объект/)
  page.selection = []
  assert.throws(() => capture('move', 'all'), /Выбери объект/)
  assert.equal(inspect('browse', 'all').reason, undefined)
})

test('Копия сохраняет источник, поворот и привязки. Создание и выбор только при подтверждении', async () => {
  const { page, card, api } = fixture()
  card.name = 'Тест'
  card.rotation = 90
  card.boundVariables.width = { id: 'alias' }
  page.children.push({ name: 'Frame Copy' })
  Object.assign(card, {
    clone() {
      const copy = { ...card, id: 'copy' }
      page.children.push(copy)
      return copy
    },
  })
  const s = capture('copy', 'all')
  const pos = preview(s, change).box!
  assert.equal(pos.x, 166)
  assert.equal(page.children.length, 2)
  await apply(s, change, () => true)
  const duplicate = page.selection[0] as typeof card
  assert.equal(duplicate.id, 'copy')
  assert.equal(duplicate.name, 'Frame Copy 2')
  assert.equal(duplicate.rotation, 90)
  assert.equal(duplicate.x, 166)
  assert.deepEqual(duplicate.boundVariables, card.boundVariables)
  assert.equal(card.x, 50)
  await assert.rejects(apply(s, change, () => true))
  assert.equal(page.children.length, 3)
  assert.equal(api.commits, 1)
})

test('Неудачная копия удаляется без глобальной отмены', async () => {
  const { page, card, api } = fixture()
  Object.assign(card, {
    clone() {
      const copy = {
        ...card,
        id: 'copy',
        remove() {
          this.removed = true
          page.children = page.children.filter((n) => n !== this)
        },
      }
      page.children.push(copy)
      return copy
    },
  })
  api.commitUndo = () => {
    throw new Error('Ошибка истории')
  }
  await assert.rejects(
    apply(capture('copy', 'all'), change, () => true),
    /истории/,
  )
  assert.deepEqual(page.children, [card])
  assert.deepEqual(page.selection, [card])
})

test('При сбое второго поля восстанавливаются только затронутые поля без commitUndo', async () => {
  const { card, api } = fixture()
  let right = 20
  Object.defineProperty(card, 'paddingRight', {
    get() {
      return right
    },
    set(value) {
      right = value
      if (value === 24) throw new Error('Ошибка после записи')
    },
  })
  await assert.rejects(
    apply(capture('padding', 'horizontal'), change, () => true),
    /после записи/,
  )
  assert.deepEqual([card.paddingLeft, right], [12, 20])
  assert.equal(api.commits, 0)
})

test('При невозможности восстановления сообщаются точные остаточные изменения', async () => {
  const { card, api } = fixture()
  let left = 12
  Object.defineProperty(card, 'paddingLeft', {
    get() {
      return left
    },
    set(v) {
      if (v === 12) throw new Error('Отказ')
      left = v
    },
  })
  Object.defineProperty(card, 'paddingRight', {
    get() {
      return 20
    },
    set() {
      throw new Error('Отказ')
    },
  })
  await assert.rejects(
    apply(capture('padding', 'horizontal'), change, () => true),
    { fatal: true, message: /paddingLeft 12 → 16/ },
  )
  assert.equal(api.commits, 0)
})

test('Неизменённые и нечисловые значения не создают правку', async () => {
  const { card, api } = fixture()
  await apply(capture('gap', 'all'), { ...change, delta: 0 }, () => true)
  await assert.rejects(apply(capture('gap', 'all'), { ...change, delta: NaN }, () => true))
  assert.equal(card.itemSpacing, 12)
  assert.equal(api.commits, 0)
})

test('Повторно проверяются свойства узла из getNodeByIdAsync, даже при том же ID', async () => {
  const { card, api } = fixture()
  const s = capture('gap', 'all')
  const resolved = { ...card, itemSpacing: 26 }
  api.getNodeByIdAsync = async () => resolved
  await assert.rejects(
    apply(s, change, () => true),
    /Объект изменился/,
  )
  assert.equal(resolved.itemSpacing, 26)
  assert.equal(api.commits, 0)
})

test('При ошибке во время сдвига после resize восстанавливаются размер и позиция', async () => {
  const { card, api } = fixture()
  Object.defineProperty(card, 'y', {
    get() {
      return 70
    },
    set() {
      throw new Error('Ошибка сдвига')
    },
  })
  await assert.rejects(apply(capture('size', 'all'), { ...change, factor: 2 }, () => true))
  assert.deepEqual([card.x, card.y, card.width, card.height], [50, 70, 160, 100])
  assert.equal(api.commits, 0)
})

test('Масштаб Hug пропорционально меняет содержимое, учитывает Min / Max и привязки', () => {
  const { card } = fixture()
  card.layoutSizingHorizontal = card.layoutSizingVertical = 'HUG'
  const size = () => capture('size', 'all')
  const smaller = preview(size(), { ...change, factor: 0.1 })
  assert.equal(smaller.contentScale, 0.1)
  assert.equal(smaller.value, '160×100 → 16×10 px')
  assert.equal(smaller.children?.[0].x, 12 * 0.1)
  assert.equal(smaller.children?.[1].height, 24 * 0.1)
  assert.equal(smaller.radii?.[1], 0.5)
  card.minWidth = 152
  card.maxHeight = 112
  assert.equal(preview(size(), { ...change, factor: 0.5 }).contentScale, 0.95)
  assert.equal(preview(size(), { ...change, factor: 2 }).contentScale, 1.12)
  for (const key of [
    'width',
    'x',
    'y',
    'height',
    'paddingLeft',
    'paddingRight',
    'paddingTop',
    'paddingBottom',
  ]) {
    card.boundVariables = { [key]: {} }
    assert.throws(size, /переменной/)
  }
  card.boundVariables = {}
  card.layoutWrap = 'WRAP'
  assert.throws(size, /Перенос/)
})

test('Вложенные привязки, блокировка и смена содержимого запрещают Scale', async () => {
  const { card } = fixture()
  card.layoutSizingHorizontal = card.layoutSizingVertical = 'HUG'
  const nested = {
    ...card.children[0],
    id: 'deep',
    locked: false,
    boundVariables: {} as Record<string, unknown>,
  }
  Object.assign(card.children[0], { type: 'FRAME', children: [nested] })
  const snap = capture('size', 'all')
  nested.width += 1
  assert.equal(isCurrent(snap), false)
  nested.boundVariables.fontSize = {}
  assert.throws(() => capture('size', 'all'), /переменной/)
  nested.boundVariables = {}
  nested.locked = true
  assert.throws(() => capture('size', 'all'), /заблокированный/)
})

test('При отказе Figma после Scale восстанавливаются вложенные слои, ограничения и положение', async () => {
  const { card, api } = fixture()
  card.layoutSizingHorizontal = card.layoutSizingVertical = 'HUG'
  card.minWidth = 80
  const calls: number[] = []
  Object.assign(card, {
    rescale(k: number) {
      calls.push(k)
      card.width *= k
      card.height *= k
      card.minWidth! *= k
      card.paddingTop *= k
      card.children[0].width *= k
    },
  })
  let y = card.y
  Object.defineProperty(card, 'y', {
    get: () => y,
    set(v: number) {
      y = v
      if (v !== 70) throw Error('Отказ')
    },
  })
  await assert.rejects(
    apply(capture('size', 'all'), { ...change, factor: 0.5 }, () => true),
    /Отказ/,
  )
  assert.deepEqual(calls, [0.5, 2])
  assert.deepEqual(
    [card.x, card.y, card.width, card.height, card.children[0].width, card.paddingTop, card.minWidth],
    [50, 70, 160, 100, 128, 8, 80],
  )
  assert.equal(api.commits, 0)
})

test('Scale сохраняет исходные ограничения родителя и потомка и не вызывает resize', async () => {
  const { card, api } = fixture()
  card.layoutSizingHorizontal = card.layoutSizingVertical = 'HUG'
  card.minWidth = 40
  const child = Object.assign(card.children[0], { minWidth: 96 })
  Object.assign(card, {
    rescale(k: number) {
      card.width *= k
      card.height *= k
      card.minWidth! *= k
      child.minWidth *= k
      child.width *= k
    },
  })
  const s = capture('size', 'all')
  assert.equal(preview(s, { ...change, factor: 0.25 }).contentScale, 0.75)
  await apply(s, { ...change, factor: 0.25 }, () => true)
  assert.deepEqual([card.minWidth, child.minWidth, child.width, card.width], [40, 96, 96, 120])
  assert.equal(api.commits, 1)
})
