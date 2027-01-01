import type { Observed, Point } from './tracking'

type Aim = {
  id: number
  since: number
  last: number
  tip: Point
  center: Point
  cursor: Point
  gap: number
  closing?: number
}

// Перед щипком кончик указательного движется к большому даже у неподвижной
// кисти. Стабилизируем только указатель. Реальные суставы, поза и координаты
// контакта остаются у Tracker, чтобы движение считалось от нового захвата.
export class Pointing {
  private aim?: Aim
  update(o: Observed | undefined, width: number, height: number, at: number) {
    if (!o || o.hand.pose !== 'point') {
      this.aim = undefined
      return
    }
    const { hand, points, pinch } = o
    const tip = points[8]
    const center = {
      x: (points[5].x + points[9].x + points[17].x) / 3,
      y: (points[5].y + points[9].y + points[17].y) / 3,
    }
    const distance = (a: Point, b: Point) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)
    const palm = distance(points[5], points[17])
    const a = this.aim
    if (a && a.id === hand.id && at > a.last && at - a.last <= 150) {
      const drift = distance(a.center, center) / palm
      const reach = distance(a.tip, tip) / palm
      const closing = a.gap - pinch
      if (at - a.since >= 90 && drift < 0.16 && closing > (a.closing === undefined ? 0.04 : 0.018)) {
        a.closing ??= at
        if (at - a.closing <= 350) {
          a.last = at
          hand.x = a.cursor.x
          hand.y = a.cursor.y
          return
        }
      }
      if (a.closing === undefined && drift < 0.06 && reach < 0.06) {
        a.last = at
        a.cursor = { x: hand.x, y: hand.y }
        // При отведении большого пальца отсчитываем сближение от новой позиции.
        a.gap = Math.max(pinch, a.gap)
        return
      }
    }
    this.aim = { id: hand.id, since: at, last: at, tip, center, cursor: { x: hand.x, y: hand.y }, gap: pinch }
  }
}
