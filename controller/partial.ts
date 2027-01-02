import type { Hand } from '../shared/types'
import type { Edge, Point } from './tracking'

export type Visible = (Point | null)[]
export type Fragment = { side: string; points: Visible }
export type Continuation = { hand: Hand; points: Visible; edge?: Edge }

// Только продолжение уже распознанного жеста. В шаблоне остаётся последняя
// полная кисть, в измерениях — только точки текущего кадра.
export function continueHand(
  raw: Visible,
  prior: { id: number; points: Point[]; pose: Hand['pose']; fragment?: Visible },
  width: number,
  height: number,
  dt: number,
  release: number,
  close: number,
  drawing = false,
): Continuation | undefined {
  const { id, points: reference } = prior
  let pose = prior.pose
  if (!drawing && pose !== 'pinch' && pose !== 'two' && pose !== 'open' && pose !== 'point') return
  if (raw.filter(Boolean).length < 9 || !raw[5] || !raw[9] || !raw[17]) return
  const last = prior.fragment ?? reference
  const distance = (a: Point, b: Point) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)
  const span = distance(reference[5], reference[17])
  const palm = distance(raw[5], raw[17])
  if (palm < Math.max(18, height * 0.042, span * 0.7) || palm > span * 1.35) return
  const center = { x: 1 - raw[9].x, y: raw[9].y }
  if (distance(last[9]!, center) > Math.min(height * 0.15, span * 0.9)) return

  // Пропавшие точки должны быть у верхнего или нижнего края. Пропуск
  // кончика в центре кадра не даёт разрешения удерживать позу.
  const edge = center.y < 0.5 ? 'top' : 'bottom'
  const clipped = (i: number) => {
    const y = center.y + reference[i].y - reference[9].y
    return (edge === 'top' ? y : 1 - y) * height < Math.min(height * 0.085, span * 0.46)
  }
  const atEdge = raw.some((p, i) => !p && clipped(i))
  // В центре могут перекрыться свободные пальцы. Контакт определяют только
  // видимые кончики, положение костяшек и выход указательного за ладонь.
  if (!drawing && (!atEdge || pose === 'point')) {
    if (
      (pose !== 'pinch' && pose !== 'point') ||
      !raw[0] ||
      !raw[4] ||
      !raw[8] ||
      !raw[13] ||
      raw.filter(Boolean).length < 14
    )
      return
    const x = (a: number, b: number) => (raw[a]!.x - raw[b]!.x) * width
    const y = (a: number, b: number) => (raw[a]!.y - raw[b]!.y) * height
    const forward = (x(8, 5) * x(9, 0) + y(8, 5) * y(9, 0)) / (palm * Math.max(1, distance(raw[9], raw[0])))
    const outward = (x(8, 5) * x(5, 17) + y(8, 5) * y(5, 17)) / (palm * palm)
    if (forward < 0.22 && !(forward > 0 && outward > 0.28)) return
    if (pose === 'point' && distance(raw[4], raw[8]) >= palm * close) return
    pose = 'pinch'
  }
  const follows = (i: number, tolerance: number) => {
    const p = raw[i]
    if (!p) return clipped(i)
    return (
      Math.hypot(
        (1 - p.x - center.x - reference[i].x + reference[9].x) * width,
        (p.y - center.y - reference[i].y + reference[9].y) * height,
      ) <
      span * tolerance
    )
  }
  if (![5, 13, 17].every((i) => follows(i, 0.42))) return
  // При рисовании движение задают костяшки. Неполная кисть без
  // кончиков не может ни начать, ни подтвердить, ни отменить создание.
  if (drawing) {
    if (!raw[13] || (!raw[0] && !atEdge)) return
    pose = 'other'
  } else if (pose === 'pinch') {
    if (
      !raw[4] ||
      !raw[8] ||
      distance(raw[4], raw[8]) > palm * release ||
      distance(raw[8], raw[5]) < palm * 0.2 ||
      !follows(8, prior.pose === 'point' ? 0.95 : 0.55)
    )
      return
  } else {
    // Когда кончики за границей, проверяем видимые фаланги двух пальцев.
    // Изменение формы остальных пальцев не считаем отпусканием.
    if (
      ![6, 10].every((i) => raw[i] || raw[i + 1]) ||
      ![6, 7, 8, 10, 11, 12, 16, 20].every((i) => follows(i, 0.46))
    )
      return
    if (raw[4] && raw[8] && distance(raw[4], raw[8]) < palm * 0.25) return
  }
  const alpha = prior.pose === 'point' ? 1 : 1 - Math.exp(-dt / 40)
  const points = raw.map((p, i) => {
    if (!p) return null
    const q = last[i]
    return q ? { x: q.x + (1 - p.x - q.x) * alpha, y: q.y + (p.y - q.y) * alpha } : { x: 1 - p.x, y: p.y }
  })
  const { x, y } =
    pose === 'pinch'
      ? { x: (points[4]!.x + points[8]!.x) / 2, y: (points[4]!.y + points[8]!.y) / 2 }
      : points[9]!
  const a = points[5]!,
    b = points[17]!
  const angle = (Math.atan2((a.y - b.y) * height, (b.x - a.x) * width) * 180) / Math.PI
  // Расстояние пальцев не участвует в вертикальной регулировке.
  const spread = points[8] && points[12] ? Math.min(10, distance(points[8], points[12]) / palm) : 0
  return { hand: { id, pose, x, y, angle, spread }, points, edge: atEdge ? edge : undefined }
}
