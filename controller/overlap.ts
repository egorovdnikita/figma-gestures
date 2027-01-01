import type { Detection, Point } from './tracking'

const anchors = [0, 5, 9, 13, 17]
// Для проверки используем сырые точки до сглаживания. В истории X уже отражён.
export function conflict(
  input: Detection[],
  width: number,
  height: number,
  at: number,
  previous: ReadonlyMap<string, { points: Point[]; at: number }>,
) {
  const hands = input.filter((d) => d.points.length === 21 && d.score >= 0.65)
  const dist = (a: Point, b: Point) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)
  const palm = (p: Point[]) => dist(p[5], p[17])
  if (hands.length === 2) {
    const [a, b] = hands.map((h) => h.points)
    const span = Math.min(palm(a), palm(b))
    const near = anchors.filter((i) => dist(a[i], b[i]) < 0.8 * span).length
    // Одиночное пересечение кончиков не означает потерю идентичности кисти.
    if (near >= 3 || (dist(a[9], b[9]) < span * 0.55 && dist(a[0], b[0]) < span * 1.2)) return true
  }
  for (const { points, side } of hands) {
    const own = previous.get(side)
    const other = previous.get(side === 'Left' ? 'Right' : 'Left')
    if (!own || !other || at - own.at > 280 || at - other.at > 280) continue
    const score = (p: Point[]) =>
      anchors.reduce((sum, i) => sum + dist(points[i], { x: 1 - p[i].x, y: p[i].y }), 0) / anchors.length
    const alternative = score(other.points)
    if (alternative < palm(points) * 0.65 && score(own.points) > alternative + palm(points) * 0.45)
      return true
  }
  return false
}
