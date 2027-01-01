import { eligible, inspect } from './document'
import type { Hand, Mode, Change } from '../../shared/types'
import { angleDelta, initial } from '../../shared/gesture'
import { localVector } from './geometry'
import { Hold } from '../../shared/handsFree'
export const tools = [
  'move',
  'size',
  'rotate',
  'gap',
  'padding',
  'radius',
  'size',
  'size',
  'size',
  'size',
] as const
export const labels = [
  'Перемещение',
  'Размер',
  'Поворот',
  'Интервал',
  'Отступы',
  'Радиус',
  'Левый край',
  'Правый край',
  'Верхний край',
  'Нижний край',
]
export type Handle = { x: number; y: number; kind: number; mode: Mode }
export function controls(): Handle[] {
  const s = figma.currentPage.selection,
    n = s[0]
  if (s.length !== 1 || !eligible(n) || !n.absoluteTransform) return []
  const m = n.absoluteTransform,
    w = n.width,
    h = n.height,
    z = figma.viewport.zoom
  const result: Handle[] = []
  function add(kind: number, x: number, y: number) {
    const wx = m[0][0] * x + m[0][1] * y + m[0][2],
      wy = m[1][0] * x + m[1][1] * y + m[1][2]
    if (result.some((r) => Math.hypot(r.x - wx, r.y - wy) * z < 19)) return
    result.push({ x: wx, y: wy, kind, mode: tools[kind] })
  }
  if (!inspect('size', 'all').reason) for (const x of [0, w]) for (const y of [0, h]) add(1, x, y)
  if (!inspect('rotate', 'all').reason) add(2, w / 2, -32 / z)
  if ('topLeftRadius' in n && typeof n.topLeftRadius === 'number' && !inspect('radius', 'all').reason)
    add(5, Math.min(24 / z, w / 3), Math.min(24 / z, h / 3))
  if (n.type === 'FRAME' && n.layoutMode !== 'NONE') {
    if (!inspect('gap', 'all').reason) {
      const children = n.children.filter(
        (c) => c.visible && (!('layoutPositioning' in c) || c.layoutPositioning !== 'ABSOLUTE'),
      )
      for (let i = 1; i < Math.min(children.length, 5); i++) {
        const a = children[i - 1],
          b = children[i]
        if (n.layoutMode === 'VERTICAL') add(3, w / 2, (a.y + a.height + b.y) / 2)
        else add(3, (a.x + a.width + b.x) / 2, h / 2)
      }
    }
    if (!inspect('padding', 'all').reason) {
      add(4, w / 2, n.paddingTop / 2)
      add(4, n.paddingLeft / 2, h / 2)
      add(4, w - n.paddingRight / 2, h / 2)
      add(4, w / 2, h - n.paddingBottom / 2)
    }
  }
  if (
    n.type === 'FRAME' &&
    n.layoutSizingHorizontal === 'FIXED' &&
    n.layoutSizingVertical === 'FIXED' &&
    !inspect('size', 'all').reason
  ) {
    const y = n.layoutMode === 'NONE' ? h / 2 : h / 3,
      x = n.layoutMode === 'NONE' ? w / 2 : w / 3
    add(6, 0, y)
    add(7, w, y)
    add(8, x, 0)
    add(9, x, h)
  }
  if (!inspect('move', 'all').reason) add(0, w / 2, h / 2)
  return result
}
export function nearest(points: Handle[], p: { x: number; y: number }, previous?: Handle) {
  const distance = (h: Handle) => Math.hypot(h.x - p.x, h.y - p.y) * figma.viewport.zoom
  const first = points.slice().sort((a, b) => distance(a) - distance(b))[0]
  if (
    previous &&
    points.some((h) => h.x === previous.x && h.y === previous.y && h.kind === previous.kind) &&
    distance(previous) < 19 &&
    (!first || distance(first) + 4 >= distance(previous))
  )
    return previous
  return first && distance(first) <= 15 ? first : undefined
}
export class HandleDrag {
  private release = new Hold()
  private start: Hand
  private base = initial()
  private frozen = false
  private trail: Hand[] = []
  change: Change = initial()
  constructor(
    readonly handle: Handle,
    h: Hand,
  ) {
    this.start = h
  }
  lost() {
    this.frozen = true
    this.trail = []
    this.release.reset()
  }
  update(h: Hand, time: number) {
    if (h.id !== this.start.id) {
      this.lost()
      return 'lost'
    }
    if (h.pose === 'open' && !this.frozen) return this.release.check('open', time, 160) ? 'finish' : 'wait'
    this.release.reset()
    if (h.pose !== 'pinch') return 'wait'
    if (this.frozen) {
      this.start = h
      this.base = { ...this.change }
      this.frozen = false
    }
    this.trail.push(h)
    if (this.trail.length > 3) this.trail.shift()
    const mid = (k: 'x' | 'y') =>
      this.trail.length === 3 ? this.trail.map((p) => p[k]).sort((a, b) => a - b)[1] : h[k]
    const dx = mid('x') - this.start.x,
      dy = mid('y') - this.start.y
    const step = (v: number) => (Math.abs(v) < 0.006 ? 0 : v)
    switch (this.handle.mode) {
      case 'move': {
        const b = figma.viewport.bounds
        this.change.dx = this.base.dx + Math.round(step(dx) * b.width)
        this.change.dy = this.base.dy + Math.round(step(dy) * b.height)
        break
      }
      case 'size': {
        const b = figma.viewport.bounds
        const n = figma.currentPage.selection[0],
          m = n.absoluteTransform
        if (this.handle.kind >= 6) {
          const v = localVector(m, step(dx) * b.width, step(dy) * b.height)
          this.change.edge = this.handle.kind
          this.change.delta = this.base.delta + Math.round(this.handle.kind < 8 ? v.x : v.y)
          break
        }
        const x = this.handle.x - m[0][2] - (m[0][0] * n.width + m[0][1] * n.height) / 2
        const y = this.handle.y - m[1][2] - (m[1][0] * n.width + m[1][1] * n.height) / 2
        this.change.factor = Math.max(
          0.01,
          Math.min(
            100,
            this.base.factor +
              (x * step(dx) * b.width + y * step(dy) * b.height) / Math.max(x * x + y * y, 1),
          ),
        )
        this.change.factor = Math.max(0.01, Math.round(n.width * this.change.factor) / n.width)
        break
      }
      case 'rotate':
        this.change.angle = Math.round(this.base.angle + angleDelta(h.angle - this.start.angle))
        break
      default:
        this.change.delta = this.base.delta + Math.round(-step(dy) * 90)
    }
    return 'preview'
  }
}
