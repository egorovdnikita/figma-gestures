import type { State } from '../../shared/types'

// В помощник попадают только экранные координаты, время кадра и состояние
// кольца. Не сериализуем map: в нём есть имена и остальные объекты файла.
export function aimPacket(
  s: State,
  host: Pick<Window, 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight' | 'devicePixelRatio'>,
  now: number,
): `aim:${string}` | undefined {
  const m = s.map,
    v = m?.viewport,
    p = m?.pointer
  if (
    !m?.pointing ||
    !v ||
    !p ||
    !s.frameTime ||
    s.mode !== 'select' ||
    s.palette ||
    !s.active ||
    !s.ready ||
    !s.tracking ||
    now - s.frameTime > 200 ||
    s.frameTime - now > 50
  )
    return
  const { bounds: b, candidateBox: c } = m
  if (!(b.width > 0 && b.height > 0 && v.width > 0 && v.height > 0)) return
  const z = v.width / b.width
  const x = (p.x - b.x) * z,
    y = (p.y - b.y) * z
  if (x < 0 || x > v.width + 0.5 || y < 0 || y > v.height + 0.5) return
  const a = [
    s.frameTime,
    host.screenX,
    host.screenY,
    host.outerWidth,
    host.outerHeight,
    host.devicePixelRatio,
    v.x,
    v.y,
    v.width,
    v.height,
    x,
    y,
    c ? (c.x - b.x) * z : 0,
    c ? (c.y - b.y) * z : 0,
    c ? c.width * z : 0,
    c ? c.height * z : 0,
    c?.angle ?? 0,
    (m.radius ?? 0) * z,
    c && m.armed ? 1 : 0,
  ]
  if (!a.every(Number.isFinite) || a.slice(1).some((n) => Math.abs(n) > 1e7)) return
  return ('aim:' + JSON.stringify(a.map((n) => Math.round(n * 100) / 100))) as `aim:${string}`
}
