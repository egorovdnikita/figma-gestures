import { distance } from '../../shared/gesture'
import type { Box, Frame, Hand, State } from '../../shared/types'
import { eligible } from './document'
import { localVector } from './geometry'

type Point = { x: number; y: number }
export const toPage = (b: Box, p: Point) => ({ x: b.x + p.x * b.width, y: b.y + p.y * b.height })
const overlaps = (a: Box, b: Box) =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
export function inside(node: SceneNode, p: Point) {
  const m = node.absoluteTransform
  if (Math.abs(m[0][0] * m[1][1] - m[0][1] * m[1][0]) < 1e-8) return false
  const v = localVector(m, p.x - m[0][2], p.y - m[1][2])
  if (v.x < 0 || v.x > node.width || v.y < 0 || v.y > node.height) return false
  if (node.type === 'ELLIPSE') return Math.hypot((2 * v.x) / node.width - 1, (2 * v.y) / node.height - 1) <= 1
  if (node.type === 'STAR' || node.type === 'POLYGON') {
    // Выбираем видимую часть фигуры, пропуская пустые углы её рамки.
    const star = node.type === 'STAR'
    const count = node.pointCount * (star ? 2 : 1)
    let inside = false
    let x = node.width / 2,
      y = 0
    for (let i = 1; i <= count; i++) {
      const angle = (2 * Math.PI * i) / count
      const r = star && i % 2 ? node.innerRadius : 1
      const nx = (node.width * (1 + r * Math.sin(angle))) / 2
      const ny = (node.height * (1 - r * Math.cos(angle))) / 2
      if (y > v.y !== ny > v.y && v.x < x + ((nx - x) * (v.y - y)) / (ny - y)) inside = !inside
      x = nx
      y = ny
    }
    return inside
  }
  if (node.type === 'RECTANGLE' || node.type === 'FRAME') {
    const left = v.x < node.width / 2,
      top = v.y < node.height / 2
    const radius = top
      ? left
        ? node.topLeftRadius
        : node.topRightRadius
      : left
        ? node.bottomLeftRadius
        : node.bottomRightRadius
    const r = Math.min(radius || 0, node.width / 2, node.height / 2)
    const x = Math.min(v.x, node.width - v.x),
      y = Math.min(v.y, node.height - v.y)
    if (x < r && y < r && Math.hypot(r - x, r - y) > r) return false
  }
  return true
}
export function boundsOf(node: SceneNode): Box {
  const [[a, b, x], [c, d, y]] = node.absoluteTransform
  return {
    x,
    y,
    width: node.width * Math.hypot(a, c),
    height: node.height * Math.hypot(b, d),
    angle: (Math.atan2(c, a) * 180) / Math.PI,
  }
}
type Entry = { node: SceneNode; box: Box; clips: SceneNode[]; ambiguous: boolean }
export function scene(page: PageNode, bounds: Box) {
  const list: Entry[] = []
  function add(parent: PageNode | FrameNode | GroupNode | SectionNode, clips: SceneNode[], masked: boolean) {
    const nodes = parent.children
    // Нижележащая маска действует на следующие слои до другой маски.
    const mask = nodes.findIndex((n) => n.visible && 'isMask' in n && n.isMask)
    const reverse = parent.type === 'FRAME' && parent.itemReverseZIndex
    for (let index = 0; index < nodes.length; index++) {
      const i = reverse ? index : nodes.length - 1 - index
      const n = nodes[i]
      if (
        !n.visible ||
        n.locked ||
        ('opacity' in n && n.opacity === 0) ||
        n.type === 'INSTANCE' ||
        n.type === 'COMPONENT' ||
        n.type === 'COMPONENT_SET'
      )
        continue
      const box = n.absoluteBoundingBox,
        intersects = box && overlaps(box, bounds)
      const ambiguous = masked || (mask >= 0 && i >= mask)
      if (n.type === 'GROUP' || n.type === 'FRAME' || n.type === 'SECTION') {
        if (n.type === 'SECTION' && n.sectionContentsHidden) continue
        const clip = n.type === 'FRAME' && n.clipsContent
        if (!clip || intersects) add(n, clip ? [...clips, n] : clips, ambiguous)
      }
      if (!intersects || n.type === 'GROUP' || n.type === 'SECTION') continue
      const complex = ['VECTOR', 'BOOLEAN_OPERATION', 'POLYGON', 'ELLIPSE', 'STAR', 'LINE'].includes(n.type)
      if (eligible(n) || complex || ambiguous)
        list.push({ node: n, box: boundsOf(n), clips, ambiguous: ambiguous || complex })
    }
  }
  add(page, [], false)
  return list
}
export function hit(list: Entry[], point: Point) {
  for (const item of list) {
    if (item.node.removed || !inside(item.node, point) || item.clips.some((n) => !inside(n, point))) continue
    return item
  }
}
export function parentOf(node?: SceneNode) {
  let n = node?.parent
  while (n && n.type !== 'PAGE' && n.type !== 'DOCUMENT') {
    if (eligible(n)) return n
    n = n.parent
  }
}
const midpoint = (h: Hand[]) =>
  h.length === 1 ? h[0] : { x: (h[0].x + h[1].x) / 2, y: (h[0].y + h[1].y) / 2 }
export class Canvas {
  private entries?: Entry[]
  private key = ''
  private start?: { hands: Hand[]; bounds: Box; zoom: number }
  private since = 0
  private lock = ''
  private pointed?: { id: number; time: number; candidate?: SceneNode }
  private previousZoom = 0
  private lastOpen = 0
  private interrupted = false
  private pinched = false
  map?: State['map']
  hint = ''
  progress = 0
  reset() {
    this.start = undefined
    this.interrupted = false
    this.lock = ''
    this.pointed = undefined
    this.map = undefined
    this.hint = ''
    this.progress = 0
    this.pinched = false
  }
  invalidate() {
    this.entries = undefined
    this.reset()
  }
  browse({ time, hands }: Frame, view: ViewportAPI) {
    const id = hands.map((h) => h.id).join()
    const same = this.lock === id && this.previousZoom === view.zoom
    if (!id || hands.some((h) => h.pose !== 'open')) {
      if (
        same &&
        time - this.lastOpen <= 180 &&
        hands.every((h) => h.pose === 'open' || h.pose === 'other')
      ) {
        this.interrupted = true
        return
      }
      this.reset()
      return
    }
    if (!same || (this.interrupted && time - this.lastOpen > 180)) {
      this.reset()
      this.lock = id
      this.since = time
      this.previousZoom = view.zoom
    }
    if (this.interrupted) {
      // Не переносим на холст движение, которое камера не распознала.
      this.interrupted = false
      this.since += time - this.lastOpen
      if (this.start) this.start = { hands, bounds: { ...view.bounds }, zoom: view.zoom }
    }
    this.lastOpen = time
    if (!this.start) {
      this.progress = Math.min(1, (time - this.since) / 300)
      if (this.progress < 1) return
      this.progress = 0
      this.start = { hands, bounds: { ...view.bounds }, zoom: view.zoom }
      return
    }
    const base = this.start
    const anchor = toPage(base.bounds, midpoint(base.hands)),
      now = midpoint(hands)
    if (hands.length === 2) {
      const initial = distance(base.hands)
      if (initial < 0.08) {
        this.reset()
        return
      }
      view.zoom = Math.max(0.01, Math.min(256, (base.zoom * distance(hands)) / initial))
    }
    this.previousZoom = view.zoom
    const { width, height } = view.bounds
    view.center = { x: anchor.x - (now.x - 0.5) * width, y: anchor.y - (now.y - 0.5) * height }
    this.hint = hands.length === 1 ? 'Перемещай ладонь' : 'Своди или разводи ладони'
  }
  sync() {
    const page = figma.currentPage,
      b = figma.viewport.bounds
    const key = [page.id, b.x, b.y, b.width, b.height].join()
    if (!this.entries || this.key !== key) {
      this.reset()
      this.key = key
      this.entries = scene(page, b)
      this.map = {
        bounds: { ...b },
        boxes: this.entries
          .filter((i) => !i.ambiguous)
          .slice(0, 400)
          .map((i) => i.box),
      }
    }
    if (!this.map)
      this.map = {
        bounds: { ...b },
        boxes: this.entries
          .filter((i) => !i.ambiguous)
          .slice(0, 400)
          .map((i) => i.box),
      }
    this.map.parent = !!parentOf(this.pointed?.candidate ?? page.selection[0])
  }
  select({ hands, time }: Frame, locked?: Point, extend = false) {
    this.sync()
    const h = hands[0],
      map = this.map!
    if (!h || hands.length !== 1) {
      this.reset()
      return
    }
    if (h.pose === 'point') {
      map.pointing = true
      this.pinched = false
      this.progress = 0
      map.pointer = locked ? { x: locked.x, y: locked.y } : toPage(map.bounds, h)
      const item = hit(this.entries!, map.pointer)
      this.hint = item?.ambiguous
        ? 'Сложная форма. Выбери слой в Figma'
        : item
          ? 'Сделай короткий щипок'
          : 'Наведи на объект'
      const candidate = item && !item.ambiguous ? item.node : undefined
      map.ancestor = candidate ? parentOf(candidate)?.name : undefined
      map.radius =
        candidate && 'cornerRadius' in candidate && typeof candidate.cornerRadius === 'number'
          ? candidate.cornerRadius
          : 0
      map.candidate = candidate?.name
      map.candidateBox = candidate ? item?.box : undefined
      this.pointed = { id: h.id, time, candidate }
      map.parent = !!parentOf(candidate ?? figma.currentPage.selection[0])
      map.armed = !!candidate
    } else {
      map.pointing = map.armed = false
      this.lock = ''
      const p = this.pointed
      if (!p || time - p.time > 350 || p.id !== h.id) {
        this.reset()
        return
      }
      if (h.pose === 'pinch' && !this.pinched && p.candidate && eligible(p.candidate)) {
        this.pinched = true
        if (extend) {
          const selected = figma.currentPage.selection
          if (selected.some((n) => n.id === p.candidate!.id)) return
          if (selected.length && selected[0].parent?.id !== p.candidate.parent?.id) return 'differentParent'
          figma.currentPage.selection = [...selected, p.candidate]
          return 'added'
        }
        figma.currentPage.selection = [p.candidate]
        this.hint = 'Объект выбран'
      }
    }
  }
  get layers() {
    this.sync()
    return this.entries!
  }
  parent() {
    const parent = parentOf(figma.currentPage.selection[0] ?? this.pointed?.candidate)
    if (parent) figma.currentPage.selection = [parent]
    this.reset()
  }
}
