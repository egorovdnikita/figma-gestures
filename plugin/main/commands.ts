import { colors, shapes, titles, type Item, type Shape } from '../../shared/commands'
import type { Box } from '../../shared/types'
import { eligible } from './document'
import { parentOf, scene } from './canvas'
import { destination, put, relative } from './nesting'
import { basis } from './geometry'

function target() {
  const selection = figma.currentPage.selection
  const node = selection[0]
  if (selection.length !== 1 || !node || !eligible(node)) throw Error('Сначала выбери один доступный слой')
  return node
}

const shapeNames = {
  frame: 'Frame',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  star: 'Star',
  text: 'Text',
}
const font: FontName = { family: 'Inter', style: 'Regular' }
// На время жеста сохраняем границы соседей в координатах страницы.
// При создании читаем слой заново, включая защиту координат и маски.
export function frameContents(parent: PageNode | FrameNode) {
  const children = parent.children
  const items =
    (parent.type === 'PAGE' || parent.layoutMode === 'NONE') &&
    !children.some((n) => 'isMask' in n && n.isMask)
      ? children.flatMap((n, index) => {
          if (
            !eligible(n) ||
            !n.absoluteTransform ||
            'x' in (n.boundVariables ?? {}) ||
            'y' in (n.boundVariables ?? {})
          )
            return []
          const world = n.absoluteTransform,
            { width, height } = n
          const range = ([a, b, c]: Transform[number]) => [
            c + Math.min(0, a * width) + Math.min(0, b * height),
            c + Math.max(0, a * width) + Math.max(0, b * height),
          ]
          const [left, right] = range(world[0]),
            [top, bottom] = range(world[1])
          return [{ n, index, world, local: n.relativeTransform, left, right, top, bottom }]
        })
      : []
  return (box: Box) =>
    items.filter(
      (n) =>
        n.left >= box.x && n.top >= box.y && n.right <= box.x + box.width && n.bottom <= box.y + box.height,
    )
}

function create(tool: Shape, box: Box, content: string) {
  const page = figma.currentPage
  const selection = page.selection
  const base = shapeNames[tool]
  const dest = destination(
    scene(page, figma.viewport.bounds),
    {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    },
    undefined,
    tool === 'frame' ? box : undefined,
  )
  const parent = dest?.parent ?? page
  const enclosed = tool === 'frame' ? frameContents(parent)(box) : []
  const names = new Set((dest?.parent ?? page).children.map((n) => n.name))
  let i = 1
  while (names.has(base + ' ' + i)) i++
  const node =
    tool === 'frame'
      ? figma.createFrame()
      : tool === 'ellipse'
        ? figma.createEllipse()
        : tool === 'triangle'
          ? figma.createPolygon()
          : tool === 'star'
            ? figma.createStar()
            : tool === 'text'
              ? figma.createText()
              : figma.createRectangle()
  try {
    if (node.type === 'TEXT') {
      node.fontName = font
      node.fontSize = 24
      node.characters = content
    } else {
      if (node.type === 'POLYGON') node.pointCount = 3
      if (node.type === 'STAR') {
        node.pointCount = 5
        node.innerRadius = 0.45
      }
      node.resize(box.width, box.height)
    }
    node.name = base + ' ' + i
    node.x = box.x
    node.y = box.y
    if (dest) put(node, dest, basis(box))
    if (node.type === 'FRAME' && enclosed.length) {
      node.fills = []
      const matrix = basis(box)
      for (const { n, world } of enclosed) {
        node.appendChild(n)
        n.relativeTransform = relative(matrix, world)
      }
    }
    page.selection = [node]
    figma.commitUndo()
    return (
      'Создан ' +
      node.name +
      (enclosed.length ? ' · внутри ' + enclosed.length : '') +
      (dest ? ' · ' + dest.parent.name : '')
    )
  } catch (error) {
    // Не удаляем контейнер, пока в нём могут оставаться исходные слои.
    for (const { n, index, local } of enclosed)
      if (n.parent?.id === node.id) {
        parent.insertChild(index, n)
        n.relativeTransform = local
      }
    if (node.type !== 'FRAME' || !node.children.length) node.remove()
    page.selection = selection
    throw error
  }
}

export async function perform(tool: Item, box: Box | undefined, content: string, current: () => boolean) {
  const page = figma.currentPage
  const view = figma.viewport
  if (!current()) return
  if (box && shapes.some((key) => tool === key)) {
    if (tool === 'text') {
      await figma.loadFontAsync(font)
      if (!current()) return
    }
    return create(tool as Shape, box, content)
  }
  if (tool === 'undo') {
    figma.triggerUndo()
    return 'Отмена в Figma'
  }
  if (tool === 'clear') {
    page.selection = []
    return 'Выделение снято'
  }
  if (tool === 'focus' || tool === 'fit') {
    const nodes = tool === 'focus' ? page.selection : page.children.filter((n) => n.visible)
    if (!nodes.length) throw Error(tool === 'focus' ? 'Сначала выбери слой' : 'На странице нет видимых слоёв')
    view.scrollAndZoomIntoView([...nodes])
    return titles[tool]
  }
  if (tool === 'in' || tool === 'out' || tool === 'actual') {
    view.zoom =
      tool === 'actual' ? 1 : Math.max(0.01, Math.min(256, view.zoom * (tool === 'in' ? 1.25 : 0.8)))
    return 'Масштаб ' + Math.round(view.zoom * 100) + '%'
  }
  const node = target()
  const parent = node.parent!
  if (tool === 'parent') {
    const p = parentOf(node)
    if (!p) throw Error('Нет доступного родителя')
    page.selection = [p]
    return 'Выбран родитель'
  }
  if (tool === 'prev' || tool === 'next') {
    const siblings = parent.children.filter(eligible)
    const i = siblings.findIndex((n) => n.id === node.id)
    page.selection = [siblings[(i + (tool === 'prev' ? -1 : 1) + siblings.length) % siblings.length]]
    return 'Выбран ' + page.selection[0].name
  }
  if (tool in colors) {
    const paints = node.fills
    if (
      node.boundVariables?.fills ||
      node.fillStyleId ||
      paints === figma.mixed ||
      paints.length > 1 ||
      paints.some((p) => p.type !== 'SOLID' || p.boundVariables?.color)
    )
      throw Error('Заливка связана со стилем, переменной или сложной краской')
    const hex = colors[tool as keyof typeof colors]
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    node.fills = [{ ...paints[0], type: 'SOLID', color: { r, g, b } }]
  } else if (tool === 'rename') {
    node.name = content
  } else if (tool === 'edit') {
    if (
      node.type !== 'TEXT' ||
      node.fontName === figma.mixed ||
      node.hasMissingFont ||
      node.boundVariables?.characters ||
      node.getStyledTextSegments(['fontName', 'fontSize', 'fills', 'textStyleId', 'hyperlink']).length > 1
    )
      throw Error('Выбери текст одного стиля без привязок')
    const original = node.characters
    const face = node.fontName
    await figma.loadFontAsync(face)
    if (
      !current() ||
      !eligible(node) ||
      target().id !== node.id ||
      node.characters !== original ||
      node.boundVariables?.characters
    )
      return
    node.characters = content
  } else if (['front', 'rear', 'forward', 'backward'].includes(tool)) {
    if (parent.type !== 'PAGE' && !(parent.type === 'FRAME' && parent.layoutMode !== 'GRID'))
      throw Error('Выбери слой на странице или во фрейме')
    const siblings = parent.children
    const i = siblings.findIndex((n) => n.id === node.id)
    const index =
      tool === 'front' ? siblings.length - 1 : tool === 'rear' ? 0 : i + (tool === 'forward' ? 1 : -1)
    if (index === i || index < 0 || index >= siblings.length) return 'Слой уже у края списка'
    if (siblings.slice(Math.min(i, index), Math.max(i, index) + 1).some((n) => 'isMask' in n && n.isMask))
      throw Error('Нельзя менять порядок через маску')
    parent.insertChild(index, node)
  } else throw Error('Команда недоступна')
  figma.commitUndo()
  return titles[tool] + ' · ' + node.name
}
