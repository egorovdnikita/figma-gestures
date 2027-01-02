import type { Visible } from './partial'
import type { Point } from './tracking'

const knuckles = [5, 9, 13, 17]

// Опора неизменна от указания угла до конца рисования. Сравниваем
// каждую костяшку с ней же, чтобы ошибка одной точки не уводила контур.
export class DrawingAnchor {
  private readonly reference: (Point | null)[]
  private readonly origin: Point

  constructor(
    readonly id: number,
    points: Visible,
  ) {
    this.reference = knuckles.map((i) => points[i] && { ...points[i] })
    const a = points[5]!,
      b = points[9]!,
      c = points[17]!
    this.origin = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 }
  }

  position(points: Visible) {
    const coordinate = (axis: 'x' | 'y') => {
      const shifts: number[] = []
      for (const [index, joint] of knuckles.entries()) {
        const start = this.reference[index],
          current = points[joint]
        // Полная кисть и continueHand гарантируют 5, 9, 17. Точка 13 может отсутствовать.
        if (start && current) shifts.push(current[axis] - start[axis])
      }
      shifts.sort((a, b) => a - b)
      const median = shifts.length === 4 ? (shifts[1] + shifts[2]) / 2 : shifts[1]
      return Math.min(1, Math.max(0, this.origin[axis] + median))
    }
    return { x: coordinate('x'), y: coordinate('y'), anchor: this.id }
  }
}
