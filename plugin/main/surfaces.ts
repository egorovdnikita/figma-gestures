import type { State } from '../../shared/types'
import { viewportInWindow } from './aim'
import { boundsOf, parentOf } from './canvas'

export const launchSize = { width: 328, height: 224 }
export const panelSize = { width: 448, height: 704 }
export function surface(s: State) {
  switch (s.palette?.phase) {
    case 'type':
      return { width: 576, height: 466 }
    case 'menu':
      return { width: 456, height: s.palette.menu === 'main' ? 482 : 398 }
    case 'confirm':
      return { width: 456, height: s.palette.grid || s.palette.lesson ? 332 : 236 }
    default:
      return { width: 472, height: 56 }
  }
}

let anchor: { x: number; y: number; width: number; height: number } | undefined
let floating = false,
  placement = ''
let editorWidth: number | undefined
export function layout(s: State, compact?: boolean, windowWidth?: number) {
  if (compact !== undefined) {
    editorWidth = windowWidth
    floating = compact
    anchor = undefined
    placement = ''
  }
  s.desktop = undefined
  if (!floating && compact === undefined) return
  const size = floating ? surface(s) : s.ready ? panelSize : launchSize
  const { bounds: b, zoom: z } = figma.viewport
  // Панорамирование и дробный масштаб меняют canvasSpace, но не границы окна.
  const sameSize =
    anchor && Math.abs(b.width * z - anchor.width) < 2 && Math.abs(b.height * z - anchor.height) < 2
  const w = sameSize ? anchor!.width : Math.round(b.width * z),
    h = sameSize ? anchor!.height : Math.round(b.height * z)
  const key = [size.width, size.height, w, h].join('/')
  if (placement !== key) {
    placement = key
    figma.ui.resize(size.width, size.height)
    if (typeof figma.ui.reposition === 'function') {
      // Figma центрирует собственную панель по окну. Сохраняем привязку
      // только при изменении размера, чтобы панорамирование её не сдвигало.
      let center = w / 2
      if (editorWidth && typeof figma.ui.getPosition === 'function') {
        try {
          const left = sameSize && anchor ? anchor.x : viewportInWindow(b, z, figma.ui.getPosition()).x
          if (Number.isFinite(left)) center = editorWidth / 2 - Math.round(left)
        } catch {
          /* До первого измерения используем середину холста. */
        }
      }
      const x = Math.max(0, Math.min(w - size.width, Math.round(center - size.width / 2)))
      const y = size.height === 56 ? 24 : Math.max(0, (h - size.height - 40) / 2 - 20)
      figma.ui.reposition(b.x + x / z, b.y + y / z)
    }
  }
  if (!s.ready || !floating || !s.active) return
  try {
    const position = figma.ui.getPosition()
    const raw = viewportInWindow(b, z, position)
    if (!sameSize || !anchor) anchor = { x: Math.round(raw.x), y: Math.round(raw.y), width: w, height: h }
    const viewport = anchor
    const panel = {
      x: position.windowSpace.x - viewport.x,
      y: position.windowSpace.y - viewport.y,
      width: size.width,
      height: size.height + 40,
    }
    if (s.map?.viewport) s.map.viewport = viewport
    const selected = figma.currentPage.selection
    const node = selected.length === 1 ? selected[0] : undefined
    const selectedBox = node ? boundsOf(node) : undefined
    const parent = node ? parentOf(node) : undefined
    const measure =
      node?.type === 'FRAME' && node.layoutMode !== 'NONE'
        ? [node.itemSpacing, node.paddingLeft, node.paddingTop, node.paddingRight, node.paddingBottom]
        : undefined
    let typeface: number[] | undefined
    if (node?.type === 'TEXT') {
      const font = node.fontName,
        fill = node.fills !== figma.mixed ? node.fills[0] : undefined
      typeface = [
        typeof node.fontSize === 'number' ? node.fontSize : 0,
        font !== figma.mixed && font.family === 'Inter' && font.style === 'Regular' ? 1 : 0,
        ...(fill?.type === 'SOLID'
          ? [fill.color.r, fill.color.g, fill.color.b, fill.opacity ?? 1]
          : [-1, -1, -1, 0]),
      ]
    }
    s.desktop = {
      viewport,
      panel,
      bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
      selectedBox,
      measure,
      typeface,
      parent: parent?.name,
    }
  } catch {
    /* Если геометрия недоступна, оставляем управление в окне Figma. */
  }
}
