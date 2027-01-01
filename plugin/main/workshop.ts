import { eligible } from './document'
import { relative } from './nesting'
import { titles, type Item } from '../../shared/commands'
import { description, validGrid, type Grid, type Intent } from '../../shared/intent'

const invalid = (reason = 'Выбери доступный слой') => {
  throw Error(reason)
}
const padding = ['paddingLeft', 'paddingTop', 'paddingRight', 'paddingBottom'] as const
const corners = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'] as const
const fields = {
  leftPad: [padding[0]],
  topPad: [padding[1]],
  rightPad: [padding[2]],
  bottomPad: [padding[3]],
  padAll: padding,
  spacing: ['itemSpacing'],
  corners,
} as const
export type Numeric = keyof typeof fields
export const numeric = (tool: string): tool is Numeric => Object.prototype.hasOwnProperty.call(fields, tool)
function single() {
  const s = figma.currentPage.selection
  if (s.length === 1 && eligible(s[0])) return s[0]
  return invalid('Выбери один доступный слой')
}
function protect(n: SceneNode, keys: readonly string[]) {
  const bound = n.boundVariables as Record<string, unknown> | undefined
  if (keys.some((k) => bound?.[k])) invalid('Сохранил привязку к переменной')
}
function layoutFrame() {
  const n = single()
  if (n.type === 'FRAME' && (n.layoutMode === 'HORIZONTAL' || n.layoutMode === 'VERTICAL')) return n
  return invalid('Нужен фрейм с Auto Layout')
}
function parameters(tool: Numeric) {
  const n = tool === 'corners' ? single() : layoutFrame()
  if (n.type !== 'FRAME' && n.type !== 'RECTANGLE') return invalid('Нужен фрейм или прямоугольник')
  if (tool === 'spacing' && n.type === 'FRAME' && n.primaryAxisAlignItems === 'SPACE_BETWEEN')
    invalid('Интервал задаёт Space between')
  const keys = fields[tool]
  protect(n, tool === 'corners' ? ['cornerRadius', ...keys] : keys)
  return { n, keys, values: keys.map((k) => (n as FrameNode)[k]) }
}
export function initialNumber(tool: Numeric) {
  return Math.round(parameters(tool).values[0])
}
function setNumber(tool: Numeric, value: number, variable?: Variable) {
  const { n, keys, values } = parameters(tool)
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > 10000 ||
    (tool === 'corners' && value > Math.min(n.width, n.height) / 2)
  )
    invalid('Значение вне допустимого диапазона')
  try {
    for (const k of keys) {
      if (variable) n.setBoundVariable(k, variable)
      else (n as FrameNode)[k] = value
    }
  } catch (e) {
    keys.forEach((k, i) => {
      if (variable) n.setBoundVariable(k, null)
      ;(n as FrameNode)[k] = values[i]
    })
    throw e
  }
}
function siblings() {
  const nodes = [...figma.currentPage.selection],
    parent = nodes[0]?.parent
  if (
    !nodes.length ||
    nodes.length > 100 ||
    !(parent?.type === 'PAGE' || (parent?.type === 'FRAME' && parent.layoutMode === 'NONE'))
  )
    return invalid('Нужны слои на странице или в свободном фрейме')
  if (
    nodes.some((n) => !eligible(n) || n.parent?.id !== parent.id || n.isMask) ||
    parent.children.some((n) => 'isMask' in n && n.isMask)
  )
    invalid('Выбери доступные соседние слои без масок')
  nodes.forEach((n) => protect(n, ['x', 'y', 'width', 'height']))
  return { parent, nodes }
}
function group(direction: 'HORIZONTAL' | 'VERTICAL' | 'NONE', grid?: Grid) {
  const { parent, nodes } = siblings()
  if (grid && (!validGrid(grid) || nodes.length !== 1)) invalid('Для сетки выбери один слой')
  const originals = nodes
    .map((n) => ({
      n,
      index: parent.children.findIndex((c) => c.id === n.id),
      local: n.relativeTransform,
      world: n.absoluteTransform,
    }))
    .sort((a, b) => a.index - b.index)
  const points = originals.flatMap(({ n, local: m }) =>
    [0, n.width].flatMap((x) =>
      [0, n.height].map((y) => ({
        x: m[0][0] * x + m[0][1] * y + m[0][2],
        y: m[1][0] * x + m[1][1] * y + m[1][2],
      })),
    ),
  )
  const left = Math.min(...points.map((p) => p.x)),
    top = Math.min(...points.map((p) => p.y))
  const width = Math.max(...points.map((p) => p.x)) - left,
    height = Math.max(...points.map((p) => p.y)) - top
  if (grid && nodes.some((n) => 'rotation' in n && Math.abs(n.rotation) > 0.01))
    invalid('Сначала выровняй слой для сетки')
  if (
    grid &&
    Math.max((width + grid.gap) * grid.columns, (height + grid.gap) * Math.ceil(grid.count / grid.columns)) >
      100000
  )
    invalid('Сетка слишком большая')
  const frame = figma.createFrame(),
    copies: SceneNode[] = []
  try {
    parent.insertChild(originals[0].index, frame)
    frame.name = grid ? 'Grid' : direction === 'NONE' ? 'Frame' : 'Stack'
    frame.fills = []
    frame.clipsContent = false
    frame.resize(Math.max(1, width), Math.max(1, height))
    frame.x = left
    frame.y = top
    const sorted = originals.slice()
    if (direction !== 'NONE')
      sorted.sort((a, b) => (direction === 'HORIZONTAL' ? a.n.x - b.n.x : a.n.y - b.n.y))
    for (const { n, world } of sorted) {
      frame.appendChild(n)
      n.relativeTransform = relative(frame.absoluteTransform, world)
    }
    if (grid)
      for (let i = 1; i < grid.count; i++) {
        const copy = nodes[0].clone()
        copies.push(copy)
        frame.appendChild(copy)
      }
    if (direction !== 'NONE') {
      frame.layoutMode = direction
      frame.itemSpacing = grid?.gap ?? 16
      if (grid) {
        frame.layoutWrap = 'WRAP'
        frame.counterAxisSpacing = grid.gap
        frame.primaryAxisSizingMode = 'FIXED'
        frame.resize(Math.max(1, width * grid.columns + grid.gap * (grid.columns - 1)), Math.max(1, height))
        frame.counterAxisSizingMode = 'AUTO'
      } else {
        frame.primaryAxisSizingMode = 'AUTO'
        frame.counterAxisSizingMode = 'AUTO'
      }
    }
    figma.currentPage.selection = [frame]
  } catch (e) {
    for (const c of copies) if (!c.removed) c.remove()
    if (!frame.removed) {
      // Временный фрейм не должен сдвигать индексы восстанавливаемых слоёв.
      if (frame.parent?.id === parent.id) parent.appendChild(frame)
      if (frame.layoutMode !== 'NONE') frame.layoutMode = 'NONE'
    }
    for (const { n, index, local } of originals) {
      if (n.parent?.id !== frame.id) continue
      parent.insertChild(index, n)
      n.relativeTransform = local
    }
    frame.remove()
    figma.currentPage.selection = nodes
    throw e
  }
}
function direction(vertical: boolean) {
  const selected = figma.currentPage.selection
  const mode = vertical ? 'VERTICAL' : 'HORIZONTAL'
  if (selected.length !== 1 || selected[0].type !== 'FRAME') return group(mode)
  const n = single()
  if (
    n.type !== 'FRAME' ||
    n.layoutMode === 'GRID' ||
    n.children.some((c) => c.locked || ('isMask' in c && c.isMask))
  )
    return invalid('Проверь содержимое фрейма')
  protect(n, ['width', 'height'])
  if (vertical && n.layoutWrap === 'WRAP') return invalid('Сначала выключи перенос строк')
  n.layoutMode = mode
}
export type Resource = { id: string; label: string; kind: Item }
export async function catalog(kind: Item): Promise<Resource[]> {
  if (kind.endsWith('Style')) {
    const list =
      kind === 'paintStyle'
        ? await figma.getLocalPaintStylesAsync()
        : kind === 'typeStyle'
          ? await figma.getLocalTextStylesAsync()
          : await figma.getLocalEffectStylesAsync()
    return list.map((s) => ({ id: s.id, label: s.name, kind }))
  }
  const node = single()
  const list = await figma.variables.getLocalVariablesAsync(kind === 'colorToken' ? 'COLOR' : 'FLOAT')
  const scopes: Record<string, string> = {
    gapToken: 'GAP',
    padToken: 'GAP',
    radiusToken: 'CORNER_RADIUS',
    fontToken: 'FONT_SIZE',
    colorToken: node.type === 'TEXT' ? 'TEXT_FILL' : node.type === 'FRAME' ? 'FRAME_FILL' : 'SHAPE_FILL',
  }
  return list
    .filter(
      (v) =>
        !v.scopes.length ||
        v.scopes.some(
          (s) => s === 'ALL_SCOPES' || s === scopes[kind] || (s === 'ALL_FILLS' && kind === 'colorToken'),
        ),
    )
    .map((v) => {
      const value = v.resolveForConsumer(node).value
      return { id: v.id, label: v.name + (typeof value === 'number' ? ' · ' + value : ''), kind }
    })
}
function plainText() {
  const n = single()
  if (
    n.type !== 'TEXT' ||
    n.hasMissingFont ||
    n.fontName === figma.mixed ||
    n.textStyleId ||
    n.getStyledTextSegments(['fontName', 'fontSize', 'textStyleId', 'fills']).length !== 1
  )
    return invalid('Нужен текст без смешанных стилей')
  protect(n, ['fontSize', 'fontFamily', 'fontStyle', 'fontWeight', 'lineHeight', 'letterSpacing'])
  return n
}
function plainFill() {
  const n = single()
  if (
    n.fillStyleId ||
    n.fills === figma.mixed ||
    n.fills.length > 1 ||
    n.fills.some((f) => f.type !== 'SOLID' || f.boundVariables?.color)
  )
    return invalid('Выбери простую заливку без стиля')
  protect(n, ['fills'])
  return n
}
async function bind(resource: Resource, valid: () => boolean) {
  const { kind, id } = resource
  if (kind.endsWith('Style')) {
    const style = await figma.getStyleByIdAsync(id)
    if (!style || style.remote || !valid()) return invalid('Стиль недоступен')
    if (kind === 'paintStyle' && style.type === 'PAINT') await plainFill().setFillStyleIdAsync(id)
    else if (kind === 'typeStyle' && style.type === 'TEXT') {
      await figma.loadFontAsync(style.fontName)
      if (!valid()) return false
      await plainText().setTextStyleIdAsync(id)
    } else if (kind === 'effectStyle' && style.type === 'EFFECT') {
      const n = single()
      protect(n, ['effects'])
      if (n.effectStyleId || n.effects.length) invalid('У слоя уже есть эффекты')
      await n.setEffectStyleIdAsync(id)
    } else invalid('Стиль недоступен')
    return true
  }
  const variable = await figma.variables.getVariableByIdAsync(id)
  if (!variable || variable.remote || !valid()) return invalid('Переменная недоступна')
  const value = variable.resolveForConsumer(single()).value
  if (kind === 'colorToken' && variable.resolvedType === 'COLOR') {
    const n = plainFill(),
      paint = n.fills !== figma.mixed ? n.fills[0] : undefined
    const base: SolidPaint = paint?.type === 'SOLID' ? paint : { type: 'SOLID', color: { r: 0, g: 0, b: 0 } }
    n.fills = [figma.variables.setBoundVariableForPaint(base, 'color', variable)]
  } else if (typeof value === 'number') {
    if (kind === 'fontToken') {
      if (value < 1 || value > 1024) invalid('Кегль вне диапазона')
      await figma.loadFontAsync(plainText().fontName as FontName)
      if (!valid()) return false
      plainText().setBoundVariable('fontSize', variable)
    } else
      setNumber(kind === 'gapToken' ? 'spacing' : kind === 'padToken' ? 'padAll' : 'corners', value, variable)
  } else invalid('Неподходящий тип переменной')
  return true
}
export function checkVoice(i: Intent) {
  if (i.kind === 'padding') parameters('padAll')
  if (i.kind === 'gap') parameters('spacing')
  if (i.kind === 'radius') parameters('corners')
  if (i.kind === 'front') {
    const n = single(),
      p = n.parent
    if (
      n.type !== 'FRAME' ||
      !['frame ' + i.number, 'фрейм ' + i.number].includes(n.name.toLowerCase().trim())
    )
      invalid('Сначала выбери Frame ' + i.number)
    if (
      !p ||
      !(p.type === 'PAGE' || (p.type === 'FRAME' && p.layoutMode === 'NONE')) ||
      p.children.some((c) => 'isMask' in c && c.isMask)
    )
      invalid('Нужен свободный слой вне маски')
  }
}
export type Options = { intent?: Intent; resource?: Resource; number?: number; grid?: Grid }
export async function workshop(tool: Item, options: Options, valid: () => boolean) {
  const i = options.intent,
    grid = options.grid
  if (!valid()) return
  if (i?.kind === 'front') {
    checkVoice(i)
    const n = single(),
      p = n.parent!
    if (p.type === 'PAGE' || p.type === 'FRAME') p.appendChild(n)
  } else if (grid) group('HORIZONTAL', grid)
  else if (options.resource) {
    if (!(await bind(options.resource, valid))) return
  } else if (numeric(tool)) setNumber(tool, options.number!)
  else if (tool === 'wrapFrame' || i?.kind === 'wrapFrame') group('NONE')
  else if (tool === 'horizontal' || tool === 'vertical' || i?.kind === 'vertical' || i?.kind === 'horizontal')
    direction(tool === 'vertical' || i?.kind === 'vertical')
  else if (tool === 'wrap') {
    const n = layoutFrame()
    if (n.layoutMode !== 'HORIZONTAL') return invalid('Перенос доступен по горизонтали')
    n.layoutWrap = n.layoutWrap === 'WRAP' ? 'NO_WRAP' : 'WRAP'
  } else if (/^(hug|fixed|fill)(W|H|Both)$/.test(tool)) {
    const n = single(),
      mode = tool.startsWith('hug') ? 'HUG' : tool.startsWith('fill') ? 'FILL' : 'FIXED'
    const w = !tool.endsWith('H'),
      h = !tool.endsWith('W')
    protect(n, [...(w ? ['width'] : []), ...(h ? ['height'] : [])])
    if (
      mode === 'FILL' &&
      !(
        n.parent?.type === 'FRAME' &&
        ['VERTICAL', 'HORIZONTAL'].includes(n.parent.layoutMode) &&
        n.layoutPositioning !== 'ABSOLUTE'
      )
    )
      invalid('Fill доступен внутри Auto Layout')
    if (mode === 'HUG' && !(n.type === 'TEXT' || (n.type === 'FRAME' && n.layoutMode !== 'NONE')))
      invalid('Hug доступен тексту и Auto Layout')
    const before = [n.layoutSizingHorizontal, n.layoutSizingVertical] as const
    try {
      if (w) n.layoutSizingHorizontal = mode
      if (h) n.layoutSizingVertical = mode
    } catch (e) {
      if (w) n.layoutSizingHorizontal = before[0]
      if (h) n.layoutSizingVertical = before[1]
      throw e
    }
  } else if (tool.endsWith('Align') || tool === 'centerBoth' || tool === 'between') {
    const n = layoutFrame(),
      axis = n.layoutMode === 'HORIZONTAL'
    if (tool === 'between') n.primaryAxisAlignItems = 'SPACE_BETWEEN'
    else {
      const val =
        tool === 'startAlign' || tool === 'topAlign'
          ? 'MIN'
          : tool === 'endAlign' || tool === 'bottomAlign'
            ? 'MAX'
            : 'CENTER'
      if (tool === 'centerBoth' || axis === ['startAlign', 'centerAlign', 'endAlign'].includes(tool))
        n.primaryAxisAlignItems = val
      if (tool === 'centerBoth' || axis !== ['startAlign', 'centerAlign', 'endAlign'].includes(tool))
        n.counterAxisAlignItems = val
    }
  } else if (i?.kind === 'font') {
    const font = plainText().fontName as FontName
    await figma.loadFontAsync(font)
    if (!valid()) return
    plainText().fontSize = i.value
  } else if (i?.kind === 'primary') {
    const matches = (await catalog('colorToken')).filter((r) =>
      /(^|[/ _-])(primary|основной)([/ _-]|$)/i.test(r.label),
    )
    if (matches.length !== 1) invalid('Выбери основной цвет в «Токены и стили»')
    if (!valid() || !(await bind(matches[0], valid))) return
  } else if (i?.kind === 'padding' || i?.kind === 'gap' || i?.kind === 'radius')
    setNumber(i.kind === 'padding' ? 'padAll' : i.kind === 'gap' ? 'spacing' : 'corners', i.value)
  else if (tool === 'copies' || i?.kind === 'copies') {
    const n = single(),
      count = i?.kind === 'copies' ? i.value : 1
    siblings()
    const copies: SceneNode[] = []
    try {
      for (let j = 1; j <= count; j++) {
        const c = n.clone()
        copies.push(c)
        c.x = n.x + j * ((n.absoluteBoundingBox?.width ?? n.width) + 16)
      }
      figma.currentPage.selection = copies
    } catch (e) {
      for (const c of copies) c.remove()
      throw e
    }
  } else return invalid('Команда недоступна')
  figma.commitUndo()
  return (
    (tool === 'voice' && i ? description(i) : (options.resource?.label ?? titles[tool])) + ' · ⌘Z для отмены'
  )
}
