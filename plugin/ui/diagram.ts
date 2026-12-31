import type { Box, State, Target, Preview } from '../../shared/types'

const svg = document.querySelector<SVGSVGElement>('#diagram')!
const ns = 'http://www.w3.org/2000/svg'
const scene = document.createElementNS(ns, 'g')
const pointer = document.createElementNS(ns, 'g')
let previous = ''

function shape(tag: string, attributes: Record<string, number | string>) {
  const el = document.createElementNS(ns, tag)
  for (const key in attributes) el.setAttribute(key, String(attributes[key]))
  return el
}

function rounded(w: number, h: number, radii: number[]) {
  const [a, b, c, d] = radii.map((r) => Math.max(0, Math.min(r, w / 2, h / 2)))
  return `M ${a} 0 H ${w - b} A ${b} ${b} 0 0 1 ${w} ${b}
          V ${h - c} A ${c} ${c} 0 0 1 ${w - c} ${h}
          H ${d} A ${d} ${d} 0 0 1 0 ${h - d}
          V ${a} A ${a} ${a} 0 0 1 ${a} 0 Z`
}

function rectangle(box: Box, accent = false, radii?: number[]) {
  const { width, height, x, y, angle = 0 } = box
  const rect =
    radii?.length === 4
      ? shape('path', { d: rounded(width, height, radii) })
      : shape('rect', { width, height })
  const color = accent ? 'var(--accent)' : 'var(--muted)'
  rect.setAttribute('transform', `translate(${x} ${y}) rotate(${angle})`)
  rect.setAttribute('vector-effect', 'non-scaling-stroke')
  rect.setAttribute('fill', color)
  rect.setAttribute('fill-opacity', accent ? '.1' : '.04')
  rect.setAttribute('stroke', color)
  rect.setAttribute('stroke-width', accent ? '1.8' : '1')
  scene.append(rect)
}

function view({ x, y, width, height }: Box) {
  svg.setAttribute('viewBox', `${x} ${y} ${Math.max(width, 1)} ${Math.max(height, 1)}`)
}

function viewport(map: NonNullable<State['map']>) {
  const { bounds, boxes, candidateBox } = map
  view(bounds)
  const clip = shape('clipPath', { id: 'bounds' })
  clip.append(shape('rect', { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }))
  scene.append(clip)
  scene.setAttribute('clip-path', 'url(#bounds)')
  rectangle(bounds)
  boxes.forEach((box) => rectangle(box))
  if (candidateBox) rectangle(candidateBox, true)
}

// Дочерние слои в локальных координатах. Схема и окаймляющая рамка используют одно преобразование.
function project(parent: Box, x: number, y: number) {
  const rad = ((parent.angle || 0) * Math.PI) / 180
  const c = Math.cos(rad),
    s = Math.sin(rad)
  return { x: parent.x + x * c - y * s, y: parent.y + x * s + y * c }
}

function selection(target: Target, preview?: Preview, moving = false) {
  const xs: number[] = [],
    ys: number[] = []
  function add(box: Box, accent: boolean, radii?: number[]) {
    for (const dx of [0, box.width])
      for (const dy of [0, box.height]) {
        const { x, y } = project(box, dx, dy)
        xs.push(x)
        ys.push(y)
      }
    rectangle(box, accent, radii)
  }
  for (const layer of [target, preview]) {
    if (!layer?.box || (layer === preview && !preview.changed)) continue
    const box = layer.box
    add(box, layer === preview, layer.radii)
    for (const child of layer.children || []) {
      add(
        {
          ...child,
          ...project(box, child.x, child.y),
          angle: (box.angle || 0) + (child.angle || 0),
        },
        layer === preview,
      )
    }
  }
  if (!xs.length) return
  const x = Math.min(...xs),
    y = Math.min(...ys)
  const w = Math.max(...xs) - x,
    h = Math.max(...ys) - y
  if (moving && target.box) {
    // При сдвиге точка отсчёта остаётся в центре. Масштаб схемы
    // не меняется на каждом пикселе движения.
    const b = target.box
    const pivot = project(b, b.width / 2, b.height / 2)
    const minH = Math.max(1, b.height * 1.65, b.width * 0.64)
    const needed =
      Math.max(
        ...xs.map((u) => (Math.abs(u - pivot.x) * 2) / 2.85),
        ...ys.map((v) => Math.abs(v - pivot.y) * 2),
      ) * 1.08
    const height = Math.max(minH, needed)
    view({ x: pivot.x - height * 1.425, y: pivot.y - height / 2, width: height * 2.85, height })
    return
  }
  const margin = Math.max(w / 3, h, 1) * 0.07
  view({ x: x - margin, y: y - margin, width: w + 2 * margin, height: h + 2 * margin })
}

export function diagram({ target, preview, map, mode }: State) {
  const canvas = mode === 'browse' || mode === 'select'
  svg.toggleAttribute('hidden', canvas ? !map : !target.box)
  if (svg.hasAttribute('hidden')) return
  const key = JSON.stringify(canvas ? [map?.bounds, map?.boxes, map?.candidateBox] : [mode, target, preview])
  if (previous !== key) {
    previous = key
    svg.replaceChildren(scene, pointer)
    scene.removeAttribute('clip-path')
    scene.replaceChildren()
    if (canvas && map) viewport(map)
    else selection(target, preview, mode === 'move')
  }
  const location = canvas && map?.pointer
  pointer.toggleAttribute('hidden', !location)
  if (!location) return
  if (!pointer.childNodes.length) {
    pointer.append(
      shape('circle', { r: 5, stroke: 'var(--bg)', 'stroke-width': 2, fill: 'var(--accent)' }),
      shape('circle', { r: 1.5, fill: 'var(--bg)' }),
    )
  }
  const unit = Math.max(map.bounds.width / svg.clientWidth, map.bounds.height / svg.clientHeight)
  pointer.setAttribute('transform', `translate(${location.x} ${location.y}) scale(${unit})`)
}
