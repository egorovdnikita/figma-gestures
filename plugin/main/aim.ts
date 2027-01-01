import type { State } from '../../shared/types'

// Обе позиции относятся к одной точке окна плагина. Вычитание исключает
// собственное положение панели, в том числе после перетаскивания.
export function viewportInWindow(bounds: Rect, zoom: number, pos: ReturnType<UIAPI['getPosition']>) {
  const { windowSpace: w, canvasSpace: c } = pos
  return {
    x: w.x + (bounds.x - c.x) * zoom,
    y: w.y + (bounds.y - c.y) * zoom,
    width: bounds.width * zoom,
    height: bounds.height * zoom,
  }
}

export function aimViewport(s: State) {
  if (
    !s.ready ||
    !s.active ||
    !s.tracking ||
    s.palette ||
    s.mode !== 'select' ||
    !s.map?.pointer ||
    !s.map.pointing
  )
    return
  try {
    const box = viewportInWindow(figma.viewport.bounds, figma.viewport.zoom, figma.ui.getPosition())
    if (Object.values(box).every(Number.isFinite) && box.width > 0 && box.height > 0) return box
  } catch {
    // При недоступности геометрии остаётся миниатюра.
  }
}
