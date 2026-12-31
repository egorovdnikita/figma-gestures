import type { Point } from './tracking'

type Paint = { blue: string; ink: string; page: string }
type Joint = Point & { r: number }
const tau = 2 * Math.PI
const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const bones = [
  [0, 1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
]
const radii = [
  0.36, 0.25, 0.175, 0.133, 0.117, 0.17, 0.123, 0.105, 0.096, 0.17, 0.122, 0.11, 0.098, 0.16, 0.112, 0.101,
  0.093, 0.14, 0.099, 0.089, 0.08,
]

// Все части контура обходятся по часовой стрелке. При перекрытии
// фаланг правило nonzero сохраняет цельный силуэт.
function polygon(path: Path2D, points: Point[]) {
  const area = points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]
    return sum + p.x * q.y - p.y * q.x
  }, 0)
  if (area < 0) points.reverse()
  path.moveTo(points[0].x, points[0].y)
  for (const p of points.slice(1)) path.lineTo(p.x, p.y)
  path.closePath()
}
function bridge(path: Path2D, a: Joint, b: Joint) {
  const d = length(a, b)
  if (d < 0.5 || d <= Math.abs(a.r - b.r)) return
  // Внешние касательные к окружностям дают плавный переход между суставами разной ширины.
  const x = (b.x - a.x) / d,
    y = (b.y - a.y) / d
  const along = (a.r - b.r) / d
  const across = Math.sqrt(1 - along * along)
  const edge = (p: Joint, s: number) => ({
    x: p.x + (x * along + y * across * s) * p.r,
    y: p.y + (y * along - x * across * s) * p.r,
  })
  polygon(path, [edge(a, 1), edge(b, 1), edge(b, -1), edge(a, -1)])
}
function silhouette(points: Point[], width: number) {
  const path = new Path2D()
  const joints = points.map((p, i) => ({ ...p, r: Math.max(2.2, width * radii[i]) }))
  for (const { x, y, r } of joints) {
    path.moveTo(x + r, y)
    path.arc(x, y, r, 0, tau)
    path.closePath()
  }
  // Две мягкие опоры по краям ладони сохраняют объём при сгибе.
  const base = (i: number, u: number, r: number) => ({
    x: points[0].x * (1 - u) + points[i].x * u,
    y: points[0].y * (1 - u) + points[i].y * u,
    r: r * width,
  })
  joints.push(base(17, 0.48, 0.36), base(5, 0.42, 0.37))
  for (const { x, y, r } of joints.slice(21)) {
    path.moveTo(x + r, y)
    path.arc(x, y, r, 0, tau)
    path.closePath()
  }
  const palm = [0, 22, 1, 5, 9, 13, 17, 21, 0]
  polygon(
    path,
    palm.map((i) => joints[i]),
  )
  for (const chain of [...bones, palm]) {
    for (let j = 1; j < chain.length; j++) bridge(path, joints[chain[j - 1]], joints[chain[j]])
  }
  return path
}

export function handPainter(ctx: CanvasRenderingContext2D) {
  // Отдельный буфер скрывает внутренние линии пересекающихся фаланг.
  // Размер и положение видимого холста задаёт вызывающий код.
  const layer = document.createElement('canvas')
  const pen = layer.getContext('2d')!
  return function paint(points: Point[], colors: Paint, activeTips: number[]) {
    if (points.length !== 21) return
    const width = Math.max(16, Math.min(length(points[5], points[17]), length(points[0], points[9]) * 1.25))
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y),
      pad = width * 0.36 + 6
    const x = Math.floor(Math.min(...xs) - pad),
      y = Math.floor(Math.min(...ys) - pad)
    const sw = Math.ceil(Math.max(...xs) - x + pad),
      sh = Math.ceil(Math.max(...ys) - y + pad)
    const transform = ctx.getTransform()
    const dpr = Math.hypot(transform.a, transform.b) || 1
    if (layer.width < sw * dpr || layer.height < sh * dpr) {
      layer.width = Math.ceil((sw * dpr) / 128) * 128
      layer.height = Math.ceil((sh * dpr) / 128) * 128
    }
    pen.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr)
    pen.clearRect(x, y, sw, sh)
    const shape = silhouette(points, width)
    pen.save()
    pen.strokeStyle = colors.blue
    pen.lineJoin = 'round'
    pen.lineWidth = 2.8
    pen.stroke(shape)
    pen.globalCompositeOperation = 'destination-out'
    pen.fill(shape)
    pen.globalCompositeOperation = 'source-over'
    pen.fillStyle = colors.blue
    pen.globalAlpha = activeTips.length ? 0.27 : 0.14
    pen.fill(shape)
    pen.restore()
    ctx.save()
    ctx.drawImage(layer, 0, 0, sw * dpr, sh * dpr, x, y, sw, sh)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (let i = 0; i < bones.length; i++) {
      const active = activeTips.includes(bones[i][bones[i].length - 1])
      const chain = bones[i].slice(i === 0 ? 1 : 0)
      const [a, b, d, e] = chain.map((j) => points[j])
      ctx.strokeStyle = colors.blue
      ctx.globalAlpha = active ? 0.75 : 0.32
      ctx.lineWidth = active ? Math.max(3, width * 0.09) : 1.25
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.quadraticCurveTo(b.x, b.y, (b.x + d.x) / 2, (b.y + d.y) / 2)
      ctx.quadraticCurveTo(d.x, d.y, e.x, e.y)
      ctx.stroke()
      ctx.globalAlpha = 1
      for (const p of [b, d]) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, 1.8, 0, tau)
        ctx.fillStyle = colors.blue
        ctx.fill()
      }
      ctx.beginPath()
      ctx.arc(e.x, e.y, active ? 6 : i === 0 ? 4.5 : 3, 0, tau)
      ctx.fillStyle = active ? colors.ink : colors.blue
      ctx.fill()
      if (active || i === 0) {
        ctx.beginPath()
        ctx.arc(e.x, e.y, active ? 10 : 8, 0, tau)
        ctx.lineWidth = active ? 2 : 1
        ctx.stroke()
      }
    }
    ctx.restore()
  }
}
