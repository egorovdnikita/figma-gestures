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

// Координаты учебной кисти. Они не попадают в Tracker и не заменяют наблюдения.
const open = [
  [72, 102],
  [49, 90],
  [34, 77],
  [22, 65],
  [11, 58],
  [47, 58],
  [42, 39],
  [39, 24],
  [36, 13],
  [64, 53],
  [64, 32],
  [64, 17],
  [64, 5],
  [81, 55],
  [85, 36],
  [87, 22],
  [89, 12],
  [97, 62],
  [104, 49],
  [109, 39],
  [114, 31],
]
const thumb = [
  [99, 81],
  [73, 73],
  [53, 49],
  [52, 29],
  [56, 12],
  [47, 52],
  [24, 53],
  [36, 60],
  [52, 62],
  [48, 66],
  [23, 66],
  [36, 73],
  [53, 74],
  [53, 80],
  [27, 79],
  [39, 85],
  [55, 86],
  [60, 92],
  [36, 91],
  [44, 97],
  [61, 96],
]
const fist = fingers.map((p) => [...p])
fist.splice(1, 8, [50, 83], [41, 64], [56, 55], [75, 56], [47, 57], [46, 39], [49, 52], [53, 61])
export type Example =
  | 'menu'
  | 'open'
  | 'point'
  | 'pinch'
  | 'two'
  | 'spread'
  | 'thumb'
  | 'fist'
  | 'pan'
  | 'zoom'
  | 'move'
  | 'size'
  | 'rotate'
  | 'stop'
  | 'release'
  | 'choose'
  | 'narrow'
  | 'wide'
  | 'apart'
function pair(width: number) {
  const h = fingers.map((p) => [...p])
  h.splice(1, 4, [55, 82], [45, 71], [57, 64], [72, 64])
  h.splice(
    5,
    8,
    [47, 56],
    [49 - width * 6, 36],
    [49 - width * 11, 21],
    [49 - width * 15, 10],
    [66, 52],
    [65 + width * 6, 32],
    [65 + width * 11, 17],
    [65 + width * 16, 6],
  )
  return h
}
const tau = 2 * Math.PI
export function illustration(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const draw = handPainter(ctx)
  return (name: Example, phase = 0.5, hero = false, center = 0.5) => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    const dpr = Math.max(2, window.devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    const ink = hero ? '#eef6ff' : getComputedStyle(canvas).color
    const blue = hero ? '#6db6ff' : ink
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const p = (1 - Math.cos(phase * tau)) / 2
    const double = ['size', 'rotate', 'zoom', 'stop', 'apart', 'menu'].includes(name)
    const s = Math.min(h / (hero ? 173 : 130), w / (double ? 249 : 132))
    const paint = (shape: number[][], x: number, sign: number, angle = 0, color = blue) => {
      ctx.save()
      const dy = name === 'two' ? s * (7 + (p - 0.5) * (hero ? 46 : 20)) : 0
      ctx.translate(x, h / 2 + (hero ? 3 : 0) + dy)
      ctx.scale(s * sign, s)
      ctx.rotate(angle)
      ctx.translate(-63, -60)
      draw(
        shape.map(([x, y]) => ({ x, y })),
        { blue: color, page: '#101720', ink },
        shape === open || shape === fist
          ? []
          : shape === pinch
            ? [4, 8]
            : shape === fingers
              ? [8]
              : shape === thumb
                ? [4]
                : [8, 12],
      )
      ctx.restore()
    }
    if (double) {
      const pose = name === 'size' ? pinch : name === 'stop' ? fist : open
      const gap = hero
        ? w * (0.193 + 0.053 * p)
        : s * (54 + (['size', 'zoom', 'apart'].includes(name) ? 14 * p : 6))
      paint(pose, w / 2 - gap, -1, 0, hero ? '#54d7ce' : blue)
      paint(
        name === 'menu' ? fingers : name === 'rotate' ? pinch : pose,
        w / 2 + gap,
        1,
        name === 'rotate' ? 0.8 * p - 0.4 : 0,
      )
      if (hero && name === 'size') {
        const a = w / 2 - gap + 31 * s,
          b = w / 2 + gap - 31 * s,
          y = h / 2 - 21 * s + 3
        ctx.strokeStyle = '#a8c9e9'
        ctx.lineWidth = 1.5
        ctx.setLineDash([3, 5])
        ctx.beginPath()
        ctx.moveTo(a + 15, y)
        ctx.lineTo(b - 15, y)
        ctx.stroke()
        ctx.setLineDash([])
        for (const [x, direction] of [
          [a + 15, 1],
          [b - 15, -1],
        ]) {
          ctx.beginPath()
          ctx.moveTo(x + 6 * direction, y - 5)
          ctx.lineTo(x, y)
          ctx.lineTo(x + 6 * direction, y + 5)
          ctx.stroke()
        }
      }
      return
    }
    const shape =
      name === 'move' || name === 'pinch' || (name === 'choose' && phase > 0.55)
        ? pinch
        : name === 'point' || name === 'choose'
          ? fingers
          : name === 'thumb' || (name === 'release' && phase < 0.45)
            ? thumb
            : name === 'fist'
              ? fist
              : name === 'two'
                ? pair(0.62)
                : name === 'spread'
                  ? pair(p)
                  : name === 'wide'
                    ? pair(1)
                    : name === 'narrow'
                      ? pair(0)
                      : open
    const dx = name === 'move' || name === 'pan' ? s * (p - 0.5) * (hero ? 94 : 25) : 0
    paint(shape, w * center + dx, 1)
  }
}
