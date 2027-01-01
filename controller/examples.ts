import { handPainter } from './hand'

// Учебные позы используются только в иллюстрациях под живой областью.
export const fingers = [
  [74, 92],
  [54, 80],
  [42, 69],
  [30, 58],
  [22, 47],
  [50, 51],
  [47, 34],
  [45, 21],
  [43, 11],
  [65, 46],
  [65, 34],
  [66, 48],
  [66, 58],
  [80, 48],
  [81, 37],
  [81, 51],
  [80, 60],
  [94, 56],
  [96, 45],
  [95, 55],
  [94, 63],
]
export const pinch = [
  [74, 92],
  [54, 82],
  [40, 70],
  [32, 55],
  [31, 40],
  [52, 52],
  [51, 33],
  [41, 30],
  [32, 38],
  ...fingers.slice(9),
]
export function drawExamples() {
  const canvas = document.querySelectorAll<HTMLCanvasElement>('#moveGuide canvas')
  canvas.forEach((item, i) => {
    const dpr = window.devicePixelRatio || 1
    item.width = 176 * dpr
    item.height = 72 * dpr
    const c = item.getContext('2d')!
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    const paint = handPainter(c)
    const colors = { blue: '#60a5fa', ink: '#fafafa', page: '#0a0a0a' }
    const points = (i === 2 ? fingers : pinch).map(([x, y]) => ({
      x: x * 0.55 + (i === 0 ? 54 : i === 1 ? 78 : 56),
      y: y * 0.55 + 5,
    }))
    c.save()
    c.scale(0.55, 0.55)
    paint(
      points.map((p) => ({ x: p.x / 0.55, y: p.y / 0.55 })),
      colors,
      i === 2 ? [] : [4, 8],
    )
    c.restore()
    if (i === 1) {
      c.strokeStyle = colors.blue
      c.lineWidth = 1.5
      c.beginPath()
      c.arc(44, 27, 4, 0, Math.PI * 2)
      c.stroke()
      c.beginPath()
      c.moveTo(48, 27)
      c.lineTo(82, 27)
      c.moveTo(76, 21)
      c.lineTo(82, 27)
      c.lineTo(76, 33)
      c.stroke()
    }
  })
}
