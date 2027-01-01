import type { Visible } from './partial'
import { handPainter } from './hand'
import type { Point } from './tracking'
import type { Hand } from '../shared/types'

type Pose = Hand['pose']
const mainHand = { blue: '#60a5fa', ink: '#fafafa', page: '#0a0a0a' }
const secondHand = { ...mainHand, blue: '#54d7ce' }
const names: Record<Pose, string> = {
  open: 'Ладонь',
  pinch: 'Щипок',
  two: 'Два пальца',
  point: 'Указательный палец',
  thumb: 'Большой палец',
  fist: 'Кулак',
  other: 'Рука в кадре',
}
const tips: Record<Pose, number[]> = {
  open: [],
  pinch: [4, 8],
  two: [8, 12],
  point: [8],
  thumb: [4],
  fist: [],
  other: [],
}
export function highlights(stage: number, pose: Pose) {
  if (stage === 1 || stage === 2) return tips.pinch
  if (stage === 3 || stage === 4) return tips.two
  return tips[pose]
}

// Вписываем координаты без растяжения. Трекер уже отразил X.
export function fit(width: number, height: number, vw: number, vh: number) {
  const scale = Math.min(width / vw, height / vh)
  const w = vw * scale,
    h = vh * scale
  return ({ x, y }: Point): Point => ({ x: (width - w) / 2 + x * w, y: (height - h) / 2 + y * h })
}

// Боковые поля схемы и границы инструментов используют одну геометрию.
export function zoneInset(width: number, height: number) {
  return fit(1600, 900, width, height)({ x: 0, y: 0 }).x / 16
}

type Grip = { since: number; origin?: Point; last: number; paused?: boolean }
// Это отметка движения пальцев в кадре. Выделение и позиция слоя остаются в Figma.
export class Grips {
  private held = new Map<number, Grip>()
  update(hands: Hand[], time: number) {
    const next = new Map<number, Grip>()
    const shown = new Map<number, Grip>()
    for (const hand of hands) {
      const old = this.held.get(hand.id)
      const recent = old && time - old.last <= 200 && time > old.last
      if (hand.pose !== 'pinch') {
        // Не рисуем щипок из прошлого кадра. Его начало пока сохраняем,
        // как и плагин при короткой ошибке классификации видимой кисти.
        if (recent && time - old.last < 200) next.set(hand.id, { ...old, paused: true })
        continue
      }
      const grip: Grip = recent ? old : { since: time, last: time }
      if (grip.paused) {
        grip.since += time - grip.last
        grip.paused = false
      }
      if (time - grip.since >= 200) grip.origin ??= { x: hand.x, y: hand.y }
      grip.last = time
      next.set(hand.id, grip)
      shown.set(hand.id, grip)
    }
    this.held = next
    return shown
  }
}

const tau = 2 * Math.PI
function ring(c: CanvasRenderingContext2D, p: Point, radius: number, fraction = 1) {
  c.beginPath()
  c.arc(p.x, p.y, radius, -Math.PI / 2, tau * fraction - Math.PI / 2)
  c.stroke()
}
function center(p: Point[]) {
  const middle = [p[0], p[5], p[9], p[13], p[17]]
  return { x: middle.reduce((n, v) => n + v.x, 0) / 5, y: middle.reduce((n, v) => n + v.y, 0) / 5 }
}

function label(
  c: CanvasRenderingContext2D,
  p: Point[],
  name: string,
  w: number,
  h: number,
  colors: typeof mainHand,
) {
  c.font = '500 12px Inter, -apple-system, sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const width = c.measureText(name).width + 18
  const x = Math.min(w - width - 6, Math.max(6, p[0].x - width / 2))
  const palm = Math.hypot(p[5].x - p[17].x, p[5].y - p[17].y)
  const y = Math.max(6, Math.min(h - 29, Math.max(...p.map((pt) => pt.y)) + 0.36 * palm + 6))
  c.fillStyle = colors.blue
  c.beginPath()
  c.roundRect(x, y, width, 23, 12)
  c.fill()
  c.fillStyle = colors.page
  c.fillText(name, x + width / 2, y + 12)
}

function span(c: CanvasRenderingContext2D, a: Point, b: Point) {
  c.save()
  c.strokeStyle = '#e5f1ffbb'
  c.lineWidth = 1.6
  c.setLineDash([4, 4])
  c.beginPath()
  c.moveTo(a.x, a.y)
  c.lineTo(b.x, b.y)
  c.stroke()
  c.restore()
}

export function handView(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d')!
  const grips = new Grips()
  let primaryId: number | undefined
  let secondaryId: number | undefined
  let paint: ReturnType<typeof handPainter> | undefined
  const clear = () => {
    c.resetTransform()
    c.clearRect(0, 0, canvas.width, canvas.height)
    grips.update([], 0)
    primaryId = secondaryId = undefined
  }
  const draw = (
    groups: Visible[],
    hands: Hand[],
    stage: number,
    time: number,
    width: number,
    height: number,
  ) => {
    if (!groups.length) return clear()
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return clear()
    const dpr = window.devicePixelRatio || 1
    const scale = w / 480
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    c.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0)
    c.clearRect(0, 0, w / scale, h / scale)
    paint ??= handPainter(c)
    const map = fit(w / scale, h / scale, width, height)
    const held = grips.update(hands, time)
    if (!hands.some((h) => h.id === primaryId)) primaryId = hands.find((h) => h.id !== secondaryId)?.id
    secondaryId = hands.find((h) => h.id !== primaryId)?.id
    if (hands.length === 2 && hands.every((h) => h.pose === 'pinch')) span(c, map(hands[0]), map(hands[1]))
    groups.forEach((group, i) => {
      if (group.length !== 21) return
      const hand = hands[i],
        pose = hand?.pose ?? 'other'
      const p = group.map((point) => point && map(point))
      const colors = hand && hand.id === secondaryId ? secondHand : mainHand
      if (pose === 'two' && p[8] && p[12]) span(c, p[8], p[12])
      const grip = hand && held.get(hand.id)
      c.save()
      c.strokeStyle = colors.blue
      c.lineWidth = 1.5
      if (grip?.origin) {
        const from = map(grip.origin),
          to = map(hand)
        ring(c, from, 5)
        c.setLineDash([4, 4])
        c.beginPath()
        c.moveTo(from.x, from.y)
        c.lineTo(to.x, to.y)
        c.stroke()
        c.setLineDash([])
      }
      paint!(p, colors, highlights(stage, pose))
      if (!p.every((pt): pt is Point => pt !== null)) {
        if (grip) ring(c, map(hand), 16)
        c.restore()
        return
      }
      const palm = center(p)
      ring(c, palm, 6)
      c.fillStyle = colors.page
      c.fill()
      c.fillStyle = colors.blue
      c.beginPath()
      c.arc(palm.x, palm.y, 2.5, 0, tau)
      c.fill()
      if (hand) {
        if (grip) {
          c.lineWidth = 3
          c.lineCap = 'round'
          ring(c, map(hand), 16, Math.min(1, (time - grip.since) / 200))
        }
        if (w > 260) label(c, p, grip?.origin ? 'Щипок удержан' : names[pose], w / scale, h / scale, colors)
      }
      c.restore()
    })
  }
  return { draw, clear }
}
