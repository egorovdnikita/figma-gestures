import type { Box } from '../../shared/types'

// Матрицы Figma сдвигают левый верхний угол. Угол в Box измеряется по часовой стрелке.
export const identity: Transform = [
  [1, 0, 0],
  [0, 1, 0],
]

export function localVector([[a, b], [c, d]]: Transform, dx: number, dy: number) {
  const det = a * d - b * c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) throw new Error('Вырожденная матрица родителя')
  return { x: (d * dx - b * dy) / det, y: (a * dy - c * dx) / det }
}

export function basis(box: Box): Transform {
  const angle = ((box.angle || 0) * Math.PI) / 180
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  return [
    [cos, -sin, box.x],
    [sin, cos, box.y],
  ]
}

export function center([[a, b, x], [c, d, y]]: Transform, w: number, h: number) {
  return { x: x + (a * w + b * h) / 2, y: y + (c * w + d * h) / 2 }
}

export function centered(
  matrix: Transform,
  original: Box,
  width: number,
  height: number,
  angle: number,
): Transform {
  const [[a, b], [c, d]] = matrix
  const { x, y } = center(matrix, original.width, original.height)
  const cos = Math.cos((angle * Math.PI) / 180),
    sin = Math.sin((angle * Math.PI) / 180)
  // Положительный rotation в Figma направлен против часовой стрелки.
  const u = cos * a + sin * c,
    v = cos * b + sin * d
  const w = cos * c - sin * a,
    z = cos * d - sin * b
  return [
    [u, v, x - (u * width + v * height) / 2],
    [w, z, y - (w * width + z * height) / 2],
  ]
}

export function wrap(angle: number) {
  return ((((angle + 180) % 360) + 360) % 360) - 180
}

export function addDelta(values: number[], delta: number, upper = Infinity) {
  const min = -Math.min(...values)
  const max = upper - Math.max(...values)
  if (max < min) throw new Error('Нельзя сохранить разницу между значениями')
  const actual = Math.max(min, Math.min(max, delta))
  return values.map((value) => value + actual)
}

export function proportionalLimits(
  n: Pick<FrameNode, 'width' | 'height' | 'minWidth' | 'maxWidth' | 'minHeight' | 'maxHeight'>,
) {
  const min = Math.max(1 / n.width, 1 / n.height, (n.minWidth ?? 0) / n.width, (n.minHeight ?? 0) / n.height)
  const max = Math.min((n.maxWidth ?? Infinity) / n.width, (n.maxHeight ?? Infinity) / n.height)
  return { min, max }
}
