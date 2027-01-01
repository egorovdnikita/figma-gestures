import type { Axis, Box, Change, Mode, Preview, Target } from '../../shared/types'
import { addDelta, basis, centered, identity, localVector, proportionalLimits, wrap } from './geometry.ts'

type Editable = FrameNode | RectangleNode | EllipseNode | PolygonNode | StarNode | TextNode
const VARIABLE = 'Значение связано с переменной. Измени его в Figma'
const CHANGED = 'Объект изменился. Начни жест заново'
const MISMATCH = 'Figma не приняла значение. Изменения отменены'
const corners = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'] as const
const padding = {
  all: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
  horizontal: ['paddingLeft', 'paddingRight'],
  vertical: ['paddingTop', 'paddingBottom'],
} as const
type Parameter = (typeof corners)[number] | (typeof padding.all)[number] | 'itemSpacing'

function checkAccess(node: SceneNode) {
  let parent: BaseNode | null = node
  while (parent && parent.type !== 'PAGE') {
    if (
      parent.removed ||
      ('visible' in parent && !parent.visible) ||
      ('opacity' in parent && parent.opacity === 0)
    )
      return 'Слой скрыт или удалён'
    if (parent.type === 'SECTION' && parent.sectionContentsHidden) return 'Содержимое секции скрыто'
    if ('locked' in parent && parent.locked) return 'Слой или его родитель заблокирован'
    if (parent.type === 'INSTANCE' || parent.type === 'COMPONENT' || parent.type === 'COMPONENT_SET')
      return 'Выбери слой вне компонента или экземпляра'
    parent = parent.parent
  }
  if (parent?.id !== figma.currentPage.id) return 'Выбери объект на текущей странице'
}

function editable(n: BaseNode): n is Editable {
  return (
    n.type === 'FRAME' ||
    n.type === 'RECTANGLE' ||
    n.type === 'ELLIPSE' ||
    n.type === 'POLYGON' ||
    n.type === 'STAR' ||
    n.type === 'TEXT'
  )
}

export function eligible(node: SceneNode): node is Editable {
  return editable(node) && !checkAccess(node)
}

function inFlow(child: SceneNode) {
  return child.visible && !('layoutPositioning' in child && child.layoutPositioning === 'ABSOLUTE')
}

function parameters(mode: Mode, axis: Axis): readonly Parameter[] {
  if (mode === 'radius') return corners
  if (mode === 'padding') return padding[axis]
  if (mode === 'gap') return ['itemSpacing']
  return []
}

function read(node: Editable, field: Parameter) {
  if (node.type === 'FRAME') return node[field]
  if (node.type === 'RECTANGLE' && field in node) return node[field as (typeof corners)[number]]
  throw new Error(CHANGED)
}

function protectedFields(mode: Mode, axis: Axis): readonly string[] {
  if (mode === 'size') return ['width', 'height', 'x', 'y']
  if (mode === 'rotate') return ['rotation', 'x', 'y']
  if (mode === 'move' || mode === 'copy') return ['x', 'y']
  if (mode === 'radius') return ['cornerRadius', ...corners]
  return parameters(mode, axis)
}

function checkOperation(n: Editable, mode: Mode, axis: Axis): string | undefined {
  // В некоторых версиях Plugin API координаты ещё не перечислены в VariableBindableNodeField.
  const bound = n.boundVariables as Record<string, unknown> | undefined
  if (protectedFields(mode, axis).some((key) => bound?.[key])) return VARIABLE
  if (mode === 'gap' || mode === 'padding') {
    if (n.type !== 'FRAME' || !['HORIZONTAL', 'VERTICAL'].includes(n.layoutMode))
      return 'Выбери фрейм с горизонтальным или вертикальным Auto Layout'
    if (n.layoutWrap === 'WRAP') return 'Перенос строк не поддерживается'
    if (mode === 'gap') {
      if (n.primaryAxisAlignItems === 'SPACE_BETWEEN') return 'Интервал задаёт Space between'
      if (n.itemSpacing < 0) return 'Отрицательный интервал не поддерживается'
      let count = 0
      for (const child of n.children) {
        if (inFlow(child) && ++count === 2) return
      }
      return 'В Auto Layout нужны два видимых элемента в потоке'
    }
    return
  }
  if (mode === 'radius') {
    if (n.type !== 'FRAME' && n.type !== 'RECTANGLE') return 'Радиус доступен для фреймов и прямоугольников'
    if (corners.some((k) => n[k] > Math.min(n.width, n.height) / 2))
      return 'Радиус больше половины короткой стороны. Уменьши его в Figma'
    return
  }
  const parent = n.parent
  if (!parent || !['PAGE', 'FRAME', 'GROUP', 'SECTION'].includes(parent.type))
    return 'Выбери свободно расположенный объект'
  if (parent.type === 'FRAME' && parent.layoutMode !== 'NONE' && n.layoutPositioning !== 'ABSOLUTE')
    return 'Положением управляет Auto Layout родителя'
  if (mode === 'size') {
    if (n.type === 'FRAME' && n.layoutSizingHorizontal === 'HUG' && n.layoutSizingVertical === 'HUG') {
      const reason = checkOperation(n, 'padding', 'all')
      if (reason) return reason
      if (!n.children.some(inFlow)) return 'Внутри Hug нужен видимый слой в потоке'
      const blocked = scaleReason(n)
      if (blocked) return blocked
      const { min, max } = scaleLimits(n)
      if (min > 1 || max < 1 || (min === 1 && max === 1)) return 'Размер ограничен значениями Min / Max'
      return
    }
    if (n.layoutSizingHorizontal !== 'FIXED' || n.layoutSizingVertical !== 'FIXED')
      return 'Нужны две фиксированные оси или Hug по обеим осям'
    const { min, max } = proportionalLimits(n)
    if (!Number.isFinite(min) || min > 1 || max < 1 || min > max || (min === 1 && max === 1))
      return 'Размер ограничен значениями Min / Max'
  }
}

// Для слоя в потоке можно предложить ближайший свободный фрейм.
// Любая смена цели требует отдельного действия в исходной панели.
export function moveCandidate() {
  const selection = figma.currentPage.selection
  if (selection.length !== 1 || !eligible(selection[0])) return
  const selected = selection[0]
  let node: Editable = selected
  while (
    node.parent?.type === 'FRAME' &&
    node.parent.layoutMode !== 'NONE' &&
    node.layoutPositioning !== 'ABSOLUTE'
  ) {
    node = node.parent
  }
  if (!eligible(node) || checkOperation(node, 'move', 'all')) return
  return { node, source: selected.id }
}

const boxOf = (n: SceneNode): Box => ({
  x: n.x,
  y: n.y,
  width: n.width,
  height: n.height,
  angle: 'rotation' in n ? -n.rotation : 0,
})
const fmt = (x: number) => String(Number(x.toFixed(4)))
const list = (values: number[]) =>
  values.every((v) => v === values[0]) ? fmt(values[0]) : values.map(fmt).join(' ')
const size = (b: Box) => fmt(b.width) + '×' + fmt(b.height)

function label(n: Editable, mode: Mode, axis: Axis) {
  if (mode === 'move') return 'X ' + fmt(n.x) + ' · Y ' + fmt(n.y) + ' px'
  if (mode === 'size') return size(n) + ' px'
  if (mode === 'rotate') return fmt(n.rotation) + '°'
  if (mode === 'copy') return 'Справа · 16 px'
  return list(parameters(mode, axis).map((k) => read(n, k))) + ' px'
}

export function inspect(mode: Mode, axis: Axis): Target {
  const selection = figma.currentPage.selection
  const node = selection[0]
  const canvas = mode === 'browse' || mode === 'select'
  const reason = selection.length > 1 ? 'Оставь один объект' : 'Выбери объект или включи навигацию'
  if (!node || selection.length !== 1) return { name: '', type: '', reason: canvas ? undefined : reason }
  return describe(node, mode, axis)
}

function describe(node: SceneNode, mode: Mode, axis: Axis): Target {
  const target: Target = { name: node.name, type: node.type, locked: node.locked, box: boxOf(node) }
  if (mode === 'browse' || mode === 'select') return target
  const access = checkAccess(node)
  if (access || !editable(node)) {
    target.reason = access || 'Выбери фрейм, фигуру или текст'
    target.locked ||= !!access?.includes('заблокирован')
    return target
  }
  target.reason = checkOperation(node, mode, axis)
  if (node.type === 'FRAME' || node.type === 'RECTANGLE') target.radii = corners.map((key) => node[key])
  if (!target.reason) target.value = label(node, mode, axis)
  if (node.type === 'FRAME') {
    target.vertical = node.layoutMode === 'VERTICAL'
    target.children = []
    for (const child of node.children) {
      if (mode === 'gap' || mode === 'padding' ? inFlow(child) : child.visible)
        target.children.push(boxOf(child))
      if (target.children.length === 24) break
    }
  }
  return target
}

// Преобразование у дочернего слоя задано относительно ближайшего контейнера.
// Группа и BooleanOperation не являются такими контейнерами в Plugin API.
function parentTransform(n: Editable) {
  let parent = n.parent
  while (parent?.type === 'GROUP' || parent?.type === 'BOOLEAN_OPERATION') parent = parent.parent
  return parent && 'absoluteTransform' in parent ? parent.absoluteTransform : identity
}

function policy(node: Editable) {
  return JSON.stringify([
    node.constraints,
    node.boundVariables,
    node.layoutPositioning,
    node.layoutSizingHorizontal,
    node.layoutSizingVertical,
    node.minWidth,
    node.minHeight,
    node.maxWidth,
    node.maxHeight,
    node.type === 'FRAME' && [
      node.layoutMode,
      node.primaryAxisAlignItems,
      node.counterAxisAlignItems,
      node.layoutWrap,
    ],
  ])
}

// Scale затрагивает всё поддерево, в том числе скрытые слои.
function* scaleLayers(root: SceneNode): Generator<SceneNode> {
  yield root
  if ('children' in root) {
    for (const child of root.children) yield* scaleLayers(child)
  }
}

function scaleReason(root: FrameNode) {
  for (const layer of scaleLayers(root)) {
    if (layer.locked) return 'Внутри есть заблокированный слой'
    if (['INSTANCE', 'COMPONENT', 'COMPONENT_SET'].includes(layer.type))
      return 'Внутри есть компонент или экземпляр'
    if (layer.type === 'TEXT' && layer.hasMissingFont) return 'Внутри есть текст с недоступным шрифтом'
    if (
      Object.keys(layer.boundVariables ?? {}).some(
        (key) => !['fills', 'strokes', 'visible', 'opacity'].includes(key),
      )
    )
      return VARIABLE
  }
}

const bounds = ['minWidth', 'minHeight', 'maxWidth', 'maxHeight'] as const

function scaleLimits(root: FrameNode) {
  const limits = proportionalLimits(root)
  // Ограничиваем также обратный Scale при откате. Figma принимает минимум 0,01.
  limits.min = Math.max(0.01, limits.min)
  limits.max = Math.min(100, limits.max)
  for (const n of scaleLayers(root)) {
    if (n.width > 0) {
      limits.min = Math.max(limits.min, (n.minWidth ?? 0) / n.width)
      limits.max = Math.min(limits.max, (n.maxWidth ?? Infinity) / n.width)
    }
    if (n.height > 0) {
      limits.min = Math.max(limits.min, (n.minHeight ?? 0) / n.height)
      limits.max = Math.min(limits.max, (n.maxHeight ?? Infinity) / n.height)
    }
  }
  return limits
}

let serial = 0
export interface Snapshot {
  tx: number
  page: string
  id: string
  parent: string
  mode: Mode
  axis: Axis
  target: Target & { box: Box }
  signature: string
  matrix: Transform
  container: Transform
  values: number[]
  edgeLimits?: number[]
  limits: { min: number; max: number }
  hugX: boolean
  hugY: boolean
  participants: number
}

function snapshot(mode: Mode, axis: Axis, tx: number, resolved?: Editable): Snapshot {
  const target = resolved ? describe(resolved, mode, axis) : inspect(mode, axis)
  if (target.reason) throw new Error(target.reason)
  const page = figma.currentPage
  const node = resolved ?? page.selection[0]
  if (mode === 'browse' || mode === 'select' || !node || !editable(node) || !node.parent || !target.box)
    throw new Error(CHANGED)
  const matrix = node.relativeTransform || basis(target.box)
  const container = parentTransform(node)
  const values = parameters(mode, axis).map((key) => read(node, key))
  const children = node.type === 'FRAME' ? node.children : []
  const scaled =
    mode === 'size' &&
    node.type === 'FRAME' &&
    node.layoutSizingHorizontal === 'HUG' &&
    node.layoutSizingVertical === 'HUG'
      ? node
      : undefined
  const signature = JSON.stringify([
    scaled &&
      Array.from(scaleLayers(scaled), (layer) => [
        layer.id,
        boxOf(layer),
        layer.boundVariables,
        'layoutSizingHorizontal' in layer && layer.layoutSizingHorizontal,
        'layoutSizingVertical' in layer && layer.layoutSizingVertical,
        ...bounds.map((key) => layer[key]),
      ]),
    target,
    matrix,
    container,
    policy(node),
    values,
    node.parent.type === 'FRAME' && node.parent.layoutMode,
    node.type === 'FRAME' && [node.itemSpacing, ...padding.all.map((key) => node[key])],
    children.map((c) => [c.id, c.visible, inFlow(c), boxOf(c), 'constraints' in c && c.constraints]),
  ])
  return {
    tx,
    page: page.id,
    id: node.id,
    parent: node.parent.id,
    mode,
    axis,
    target: { ...target, box: target.box },
    matrix,
    container,
    values,
    signature,
    edgeLimits:
      node.type === 'FRAME' &&
      node.layoutSizingHorizontal === 'FIXED' &&
      node.layoutSizingVertical === 'FIXED'
        ? [node.minWidth ?? 1, node.maxWidth ?? Infinity, node.minHeight ?? 1, node.maxHeight ?? Infinity]
        : undefined,
    limits: scaled ? scaleLimits(scaled) : proportionalLimits(node),
    hugX: node.layoutSizingHorizontal === 'HUG',
    hugY: node.layoutSizingVertical === 'HUG',
    participants: children.filter(inFlow).length,
  }
}

export function capture(mode: Mode, axis: Axis) {
  return snapshot(mode, axis, ++serial)
}

function verify(s: Snapshot, resolved?: Editable) {
  const page = figma.currentPage
  if (
    page.id !== s.page ||
    page.selection.length !== 1 ||
    page.selection[0]?.id !== s.id ||
    page.selection[0]?.parent?.id !== s.parent ||
    snapshot(s.mode, s.axis, s.tx, resolved).signature !== s.signature
  )
    throw new Error(CHANGED)
}

export function isCurrent(s: Snapshot) {
  try {
    verify(s)
    return true
  } catch {
    return false
  }
}

type Plan = { preview: Preview; values?: number[]; transform?: Transform }

function propose(s: Snapshot, change: Change): Plan {
  if (!Object.values(change).every(Number.isFinite)) throw new Error('Недопустимое значение. Повтори жест')
  const { mode, matrix, target } = s
  const { box: old, vertical, children } = target
  const box = { ...old }
  const result: Preview = { changed: true, value: '', box, children, radii: target.radii }
  const plan: Plan = { preview: result }
  if (mode === 'move') {
    const v = localVector(s.container, change.dx, change.dy)
    box.x += v.x
    box.y += v.y
    const signed = (n: number) => (n > 0 ? '+' : '') + fmt(n)
    result.value = 'ΔX ' + signed(v.x) + ' · ΔY ' + signed(v.y) + ' px'
    result.changed = box.x !== old.x || box.y !== old.y
  } else if (mode === 'size' && change.edge !== undefined) {
    const k = change.edge
    if (!s.edgeLimits || ![6, 7, 8, 9].includes(k)) throw Error(CHANGED)
    const horizontal = k < 8,
      near = k === 6 || k === 8,
      field = horizontal ? 'width' : 'height'
    const axis = horizontal ? 0 : 1,
      i = axis * 2
    const requested = old[field] + (near ? -change.delta : change.delta)
    box[field] = Math.max(1, s.edgeLimits[i], Math.min(requested, s.edgeLimits[i + 1]))
    if (near) {
      box.x += matrix[0][axis] * (old[field] - box[field])
      box.y += matrix[1][axis] * (old[field] - box[field])
    }
    result.changed = box[field] !== old[field]
    result.value = size(old) + ' → ' + size(box) + ' px'
  } else if (mode === 'size' || mode === 'rotate') {
    const angle = mode === 'rotate' ? wrap(change.angle) : 0
    const factor = mode === 'size' ? Math.min(s.limits.max, Math.max(s.limits.min, change.factor)) : 1
    box.angle = wrap((old.angle ?? 0) - angle)
    box.width = old.width * factor
    box.height = old.height * factor
    if (mode === 'size' && s.hugX && s.hugY) {
      result.contentScale = factor
      if (factor !== change.factor) result.limit = change.factor < factor ? 'min' : 'max'
      result.radii = target.radii?.map((r) => r * factor)
      result.children = children?.map((child) => ({
        ...child,
        x: child.x * factor,
        y: child.y * factor,
        width: child.width * factor,
        height: child.height * factor,
      }))
    }
    const transform = centered(matrix, old, box.width, box.height, angle)
    box.x = transform[0][2]
    box.y = transform[1][2]
    if (mode === 'rotate') plan.transform = transform
    result.value =
      mode === 'rotate'
        ? fmt(-(old.angle ?? 0)) + '° → ' + fmt(-box.angle) + '°'
        : size(old) + ' → ' + size(box) + ' px'
    result.changed = factor !== 1 || angle !== 0
  } else if (mode === 'copy') {
    // Копия сдвигается на ширину проекции границ повёрнутого оригинала.
    box.x += Math.abs(matrix[0][0] * old.width) + Math.abs(matrix[0][1] * old.height) + 16
    result.value = '1 → 2 · 16 px'
  } else {
    const upper = mode === 'radius' ? Math.min(old.width, old.height) / 2 : Infinity
    const values = addDelta(s.values, change.delta, upper)
    const delta = values[0] - s.values[0]
    if (Math.abs(delta - change.delta) > 1e-6) result.limit = delta > change.delta ? 'min' : 'max'
    result.changed = delta !== 0
    plan.values = values
    result.value = list(s.values) + ' → ' + list(values) + ' px'
    if (mode === 'radius') result.radii = values
    if (mode === 'padding' || mode === 'gap') {
      const gap = mode === 'gap'
      const horizontal = gap ? !vertical : s.axis !== 'vertical'
      const alongY = gap ? vertical : s.axis !== 'horizontal'
      const span = delta * (gap ? s.participants - 1 : 2)
      if (s.hugX && horizontal) box.width += span
      if (s.hugY && alongY) box.height += span
      result.children = children?.map((child, i) => ({
        ...child,
        x: child.x + (horizontal ? delta * (gap ? i : 1) : 0),
        y: child.y + (alongY ? delta * (gap ? i : 1) : 0),
      }))
    }
  }
  const numeric = [box.x, box.y, box.width, box.height, box.angle ?? 0, ...(plan.values ?? [])]
  if (!numeric.every(Number.isFinite) || (mode === 'size' && (box.width < 1 - 1e-8 || box.height < 1 - 1e-8)))
    throw new Error('Недопустимое значение. Повтори жест')
  return plan
}

export function preview(s: Snapshot, change: Change) {
  return propose(s, change).preview
}

// Числа, прочитанные из редактора, могут быть представлены как float32.
function same(a: number[], b: number[]) {
  return (
    a.length === b.length &&
    a.every((v, i) => v === b[i] || v === Math.fround(b[i]) || Math.abs(v - b[i]) < 1e-6)
  )
}

interface Write {
  fields: string[]
  next: number[]
  get: () => number[]
  set: (values: number[]) => void
}

function writes(node: Editable, s: Snapshot, plan: Plan): Write[] {
  const edits: Write[] = []
  const box = plan.preview.box!
  if (plan.values) {
    const values = plan.values
    parameters(s.mode, s.axis).forEach((key, i) => {
      edits.push({
        fields: [key],
        next: [values[i]],
        get: () => [read(node, key)],
        set: ([v]) => {
          if (node.type === 'FRAME') node[key] = v
          else if (node.type === 'RECTANGLE') node[key as (typeof corners)[number]] = v
        },
      })
    })
  } else if (plan.transform) {
    edits.push({
      fields: ['m00', 'm01', 'X', 'm10', 'm11', 'Y'],
      next: plan.transform.flat(),
      get: () => node.relativeTransform.flat(),
      set: ([a, b, x, c, d, y]) => {
        node.relativeTransform = [
          [a, b, x],
          [c, d, y],
        ]
      },
    })
  } else {
    const factor = plan.preview.contentScale
    if (factor !== undefined) {
      // Один вызов Scale при отпускании. При ошибке сначала масштабируем
      // обратно, затем восстанавливаем ограничения и исходный центр.
      const old = s.target.box
      const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.001, b * 0.000001)
      edits.push({
        fields: ['width', 'height'],
        next: [box.width, box.height],
        get: () => {
          const w = node.width,
            h = node.height
          for (const b of [old, box]) if (near(w, b.width) && near(h, b.height)) return [b.width, b.height]
          return [w, h]
        },
        set: ([w]) => node.rescale(w === old.width ? 1 / factor : factor),
      })
      // Figma автоматически масштабирует даже Min и Max. Сохраняем
      // исходные значения на всех уровнях, включая вложенные фреймы.
      for (const layer of scaleLayers(node))
        for (const key of bounds) {
          const value = layer[key]
          if (value == null) continue
          edits.push({
            fields: [key],
            next: [value],
            get: () => [layer[key] ?? NaN],
            set: ([v]) => {
              layer[key] = v
            },
          })
        }
    } else if (s.mode === 'size')
      edits.push({
        fields: ['width', 'height'],
        next: [box.width, box.height],
        get: () => [node.width, node.height],
        set: ([w, h]) => node.resize(w, h),
      })
    for (const field of ['x', 'y'] as const)
      edits.push({
        fields: [field],
        next: [box[field]],
        get: () => [node[field]],
        set: ([v]) => {
          node[field] = v
        },
      })
  }
  return edits
}

function fatal(details: string[]) {
  return Object.assign(new Error('Сеанс остановлен. Не восстановлено: ' + details.join(', ')), {
    fatal: true,
  })
}

function copy(node: Editable, s: Snapshot, plan: Plan) {
  const parent = node.parent!
  const names = new Set(parent.children.map((child) => child.name))
  const base =
    (/^[a-z][a-z0-9 _-]*$/i.test(node.name) ? node.name : node.type === 'FRAME' ? 'Frame' : 'Rectangle') +
    ' Copy'
  let name = base
  for (let i = 2; names.has(name); i++) name = base + ' ' + i
  const originalPolicy = policy(node)
  const duplicate = node.clone()
  try {
    if (duplicate.parent?.id !== s.parent)
      parent.insertChild(parent.children.findIndex((c) => c.id === node.id) + 1, duplicate)
    if (duplicate.parent?.id !== s.parent || policy(duplicate) !== originalPolicy) throw new Error(MISMATCH)
    duplicate.name = name
    const { x, y, width, height } = plan.preview.box!
    duplicate.x = x
    duplicate.y = y
    if (
      !same(
        [duplicate.x, duplicate.y, duplicate.width, duplicate.height, duplicate.rotation],
        [x, y, width, height, node.rotation],
      ) ||
      duplicate.name !== name ||
      policy(duplicate) !== originalPolicy
    )
      throw new Error(MISMATCH)
    verify(s)
    figma.currentPage.selection = [duplicate]
    if (figma.currentPage.selection[0]?.id !== duplicate.id) throw new Error(MISMATCH)
    figma.commitUndo()
  } catch (error) {
    try {
      if (!duplicate.removed) duplicate.remove()
    } catch {
      /* проверим факт удаления */
    }
    const residual: string[] = []
    if (!duplicate.removed) residual.push('осталась созданная копия')
    if (figma.currentPage.selection[0]?.id !== s.id) {
      try {
        figma.currentPage.selection = [node]
      } catch {
        /* проверим выделение ниже */
      }
      if (figma.currentPage.selection[0]?.id !== s.id) residual.push('выделение')
    }
    if (residual.length) throw fatal(residual)
    throw error
  }
}

export async function apply(s: Snapshot, change: Change, stillValid: () => boolean) {
  if (s.tx !== serial) throw new Error('Операция устарела')
  const token = ++serial
  const plan = propose(s, change)
  if (!plan.preview.changed) return
  const node = await figma.getNodeByIdAsync(s.id)
  if (
    !stillValid() ||
    token !== serial ||
    !node ||
    node.removed ||
    !editable(node) ||
    node.parent?.id !== s.parent
  )
    throw new Error(CHANGED)
  verify(s, node)
  if (s.mode === 'copy') return copy(node, s, plan)

  // План полностью подготовлен до первой записи. Вплоть до commitUndo нет await.
  const guard = policy(node)
  const edits = writes(node, s, plan).map((write) => ({ ...write, before: write.get() }))
  if (edits.some((e) => !e.next.every(Number.isFinite) || !e.before.every(Number.isFinite)))
    throw new Error(CHANGED)
  if (edits.every((e) => same(e.before, e.next))) return
  try {
    for (const edit of edits) if (!same(edit.get(), edit.next)) edit.set(edit.next)
    if (edits.some((e) => !same(e.get(), e.next)) || guard !== policy(node)) throw new Error(MISMATCH)
    figma.commitUndo()
  } catch (error) {
    // Для resize сначала возвращаем размеры, затем координаты. Проверяем и setter,
    // бросивший исключение после записи, и автоматические коррекции Figma.
    for (const edit of edits) {
      try {
        if (!same(edit.get(), edit.before)) edit.set(edit.before)
      } catch {
        /* результат ниже */
      }
    }
    const residual: string[] = []
    for (const edit of edits) {
      try {
        edit.get().forEach((v, i) => {
          if (!same([v], [edit.before[i]]))
            residual.push(edit.fields[i] + ' ' + fmt(edit.before[i]) + ' → ' + fmt(v))
        })
      } catch {
        residual.push(edit.fields.join(', ') + ' не удалось проверить')
      }
    }
    if (guard !== policy(node)) residual.push('режим размера, ограничения или привязки')
    if (residual.length) throw fatal(residual)
    throw error
  }
}

// Только явный режим перемещения пишет в документ по ходу жеста.
// Начало неизменно, а следующую запись сверяем с последней позицией Figma.
export function liveMove(initial: Snapshot) {
  const node = figma.currentPage.selection[0]
  if (initial.mode !== 'move' || !node || !editable(node)) throw Error(CHANGED)
  verify(initial, node)
  let expected = initial
  const start = initial.target.box
  const setPosition = (box: Box) => {
    if (!Number.isFinite(box.x) || !Number.isFinite(box.y)) throw Error(CHANGED)
    if (same([node.x, node.y], [box.x, box.y])) return
    const before = [node.x, node.y]
    try {
      if (!same([node.x], [box.x])) node.x = box.x
      if (!same([node.y], [box.y])) node.y = box.y
      if (!same([node.x, node.y], [box.x, box.y])) throw Error(MISMATCH)
      expected = snapshot('move', 'all', initial.tx, node)
    } catch (error) {
      try {
        node.x = before[0]
        node.y = before[1]
      } catch {}
      if (!same([node.x, node.y], before)) throw fatal(['положение'])
      throw error
    }
  }
  return {
    current: () => isCurrent(expected),
    update(box: Box) {
      verify(expected, node)
      setPosition(box)
    },
    finish(onDrop?: (node: SceneNode) => void) {
      verify(expected, node)
      const changed = !same([node.x, node.y], [start.x, start.y])
      if (changed) {
        onDrop?.(node)
        figma.commitUndo()
      }
      return changed
    },
    cancel() {
      // Даже после смены выделения обращаемся только к исходному слою.
      // Не перезаписываем стороннюю правку, блокировку или новую привязку.
      if (
        node.removed ||
        figma.currentPage.id !== initial.page ||
        node.parent?.id !== initial.parent ||
        !eligible(node) ||
        checkOperation(node, 'move', 'all') ||
        snapshot('move', 'all', initial.tx, node).signature !== expected.signature
      )
        return
      setPosition(start)
    },
  }
}
