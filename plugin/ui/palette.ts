import { colors, letters, keyTools, menus, titles, type Item, type Palette } from '../../shared/commands'
import type { State } from '../../shared/types'

const el = (id: string) => document.getElementById(id)!
const grid = el('choices')
const surface = el('drawing') as HTMLCanvasElement
const cursor = el('finger')
const symbols: Partial<Record<Item, string>> = {
  frame: '⌗',
  rect: '▭',
  ellipse: '○',
  triangle: '△',
  star: '☆',
  text: 'T',
  fill: '●',
  layers: '▤',
  canvas: '⤢',
  front: '↑↑',
  forward: '↑',
  rear: '↓↓',
  backward: '↓',
  parent: '↰',
  clear: '×',
  rename: 'Aa',
  edit: 'T',
  back: '←',
  actual: '1:1',
  fit: '⤢',
  focus: '⌖',
  out: '−',
  in: '+',
  undo: '↶',
  prev: '←',
  next: '→',
}
let last = ''
function place(p: Palette, map: NonNullable<State['map']>) {
  const c = surface.getContext('2d')!
  const w = surface.width / 2,
    h = surface.height / 2
  const { bounds: b } = map
  const k = Math.min((w - 24) / b.width, (h - 24) / b.height)
  const x = (w - b.width * k) / 2,
    y = (h - b.height * k) / 2
  const theme = getComputedStyle(document.body)
  c.setTransform(2, 0, 0, 2, 0, 0)
  c.clearRect(0, 0, w, h)
  c.save()
  c.beginPath()
  c.rect(x, y, b.width * k, b.height * k)
  c.clip()
  c.fillStyle = theme.getPropertyValue('--bg')
  c.fillRect(x, y, b.width * k, b.height * k)
  c.strokeStyle = theme.getPropertyValue('--muted')
  c.globalAlpha = 0.6
  for (const r of map.boxes) {
    c.save()
    c.translate(x + (r.x - b.x) * k, y + (r.y - b.y) * k)
    c.rotate(((r.angle || 0) * Math.PI) / 180)
    c.strokeRect(0, 0, r.width * k, r.height * k)
    c.restore()
  }
  c.globalAlpha = 1
  c.strokeStyle = c.fillStyle = theme.getPropertyValue('--accent')
  c.lineWidth = 2
  if (p.draft) {
    const r = p.draft
    const a = x + (r.x - b.x) * k,
      d = y + (r.y - b.y) * k,
      rw = r.width * k,
      rh = r.height * k
    c.beginPath()
    if (p.tool === 'ellipse') c.ellipse(a + rw / 2, d + rh / 2, rw / 2, rh / 2, 0, 0, Math.PI * 2)
    else if (p.tool === 'star' || p.tool === 'triangle') {
      const count = p.tool === 'star' ? 10 : 3
      for (let i = 0; i < count; i++) {
        const angle = (i * 2 * Math.PI) / count
        const f = count === 10 && i % 2 ? 0.45 : 1
        c.lineTo(a + rw * (0.5 + 0.5 * f * Math.sin(angle)), d + rh * (0.5 - 0.5 * f * Math.cos(angle)))
      }
      c.closePath()
    } else if (p.tool === 'text') {
      c.font = Math.max(10, 24 * k) + 'px Inter, sans-serif'
      c.textBaseline = 'top'
      c.fillText(p.content || '', a, d)
    } else c.rect(a, d, rw, rh)
    c.stroke()
    c.globalAlpha = 0.22
    c.fill()
  } else if (p.cursor) {
    const a = x + p.cursor.x * b.width * k,
      d = y + p.cursor.y * b.height * k
    c.beginPath()
    c.moveTo(a - 10, d)
    c.lineTo(a + 10, d)
    c.moveTo(a, d - 10)
    c.lineTo(a, d + 10)
    c.stroke()
  }
  c.restore()
}
export function paletteView(p: Palette, s: State) {
  const typing = p.phase === 'type'
  const drawing = p.phase === 'place' || p.phase === 'drag'
  const confirm = p.phase === 'confirm'
  const label = p.tool ? titles[p.tool] : p.menu === 'main' ? 'Инструменты' : titles[p.menu]
  const selected = p.index === undefined ? '' : titles[menus[p.menu][p.index]]
  el('commandTitle').textContent = typing
    ? p.content || 'Введи текст'
    : drawing
      ? label
      : confirm
        ? label
        : p.menu === 'main'
          ? 'Создать слой'
          : label
  el('commandValue').textContent = typing
    ? String((p.content || '').length) + '/512'
    : p.draft && p.tool !== 'text'
      ? p.draft.width + ' × ' + p.draft.height + ' px'
      : drawing
        ? 'На странице'
        : confirm
          ? 'Кулак — отмена'
          : selected || 'Кулак — выход'
  surface.hidden = !drawing
  grid.hidden = drawing || confirm
  el('confirmation').hidden = !confirm
  if (confirm) {
    el('confirmValue').textContent =
      p.content || (p.tool === 'undo' ? 'Последнее действие в Figma' : s.target.name || 'Текущий холст')
    el('confirmChoice').textContent = label
    el('swatch').hidden = !(p.tool! in colors)
    el('swatch').style.background = colors[p.tool as keyof typeof colors] || ''
  }
  if (drawing && s.map) place(p, s.map)
  cursor.hidden = !p.cursor || grid.hidden
  if (grid.hidden) return
  const key = [p.menu, p.phase, p.keyboard, p.upper].join('/')
  if (key !== last) {
    last = key
    grid.classList.toggle('keyboard', typing)
    const items = typing ? [...letters[p.keyboard!], ...keyTools] : menus[p.menu]
    grid.replaceChildren(
      ...items.map((key, i) => {
        const item = document.createElement('div')
        if (typing) {
          item.textContent =
            i === 37 && p.keyboard === 'num'
              ? 'АБВ'
              : i === 36
                ? p.keyboard === 'ru'
                  ? 'EN'
                  : 'РУ'
                : i < 35 && p.upper
                  ? key.toUpperCase()
                  : key
          if (i >= 35) item.className = 'keyTool'
        } else {
          const mark = document.createElement('b')
          const tool = key as Item
          if (tool in colors) {
            mark.className = 'paint'
            mark.style.background = colors[tool as keyof typeof colors]
          } else mark.textContent = symbols[tool] || ''
          const title = document.createElement('span')
          title.textContent = titles[tool]
          item.append(mark, title)
        }
        return item
      }),
    )
  }
  for (let i = 0; i < grid.children.length; i++) grid.children[i].classList.toggle('chosen', i === p.index)
  if (p.cursor) {
    cursor.style.left = p.cursor.x * 100 + '%'
    cursor.style.top = p.cursor.y * 100 + '%'
  }
}
