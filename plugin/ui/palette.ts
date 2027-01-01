import { colors, letters, keyTools, menus, titles, type Item, type Palette } from '../../shared/commands'
import type { State } from '../../shared/types'
import { keyLabel, layersLabel, copiesLabel } from './feedback'
import { menuIcon } from './menuIcons'

const el = (id: string) => document.getElementById(id)!
const grid = el('choices')
const surface = el('drawing') as HTMLCanvasElement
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
  const title = el('commandTitle')
  const content = p.content || ''
  const name = typing
    ? content || (p.tool === 'rename' ? 'Новое имя слоя' : 'Введи текст')
    : confirm
      ? p.content && s.target.name
        ? s.target.name
        : 'Подтверждение'
      : label
  el('commandBar').classList.toggle('typing', typing)
  title.classList.toggle('empty', typing && !content)
  const value = typing
    ? content.length + ' / 512'
    : p.draft && p.tool !== 'text'
      ? p.draft.width + ' × ' + p.draft.height + ' px'
      : drawing || confirm
        ? 'Кулак — отмена'
        : 'Кулак — выход'
  const info = el('commandValue')
  if (info.textContent !== value) info.textContent = value
  // Сначала обновляем счётчик, чтобы учесть его ширину при прокрутке.
  if (title.textContent !== name) {
    title.textContent = name
    if (typing) title.scrollLeft = title.scrollWidth
  }
  const preview = el('keyPreview')
  preview.hidden = !typing || p.index === undefined || p.index >= 35
  if (!preview.hidden) {
    const key = keyLabel(p, p.index!)
    if (preview.textContent !== key) preview.textContent = key
    preview.classList.toggle('armed', !!p.armed)
  }
  surface.hidden = !drawing
  grid.hidden = drawing || confirm
  el('confirmation').hidden = !confirm
  if (confirm) {
    el('confirmValue').textContent =
      p.content || (p.tool === 'undo' ? 'Последнее действие в Figma' : s.target.name || 'Текущий холст')
    const lesson = el('lesson')
    lesson.hidden = !p.lesson
    if (p.lesson) {
      const l = p.lesson
      lesson.dataset.step = String(l.step)
      lesson.style.setProperty('--x', l.x * 100 + '%')
      lesson.style.setProperty('--y', l.y * 100 + '%')
      el('confirmValue').textContent =
        l.step === 3 ? 'Тренировка завершена' : l.step + 1 + ' из 3 · файл не меняется'
    }
    const demo = el('gridDemo')
    demo.hidden = !p.grid
    if (p.grid) {
      const { columns, count, gap } = p.grid
      if (demo.childElementCount !== count)
        demo.replaceChildren(...Array.from({ length: count }, () => document.createElement('i')))
      demo.style.gridTemplateColumns = 'repeat(' + columns + ',1fr)'
      demo.style.gridTemplateRows = 'repeat(' + Math.ceil(count / columns) + ',1fr)'
      demo.style.gap = Math.min(14, Math.max(1, gap / 3), 65 / Math.ceil(count / columns)) + 'px'
      el('confirmValue').textContent =
        'Оригинал + ' + copiesLabel(count - 1) + ' · ' + columns + ' в ряд · шаг ' + gap + ' px'
      demo.classList.toggle('ready', !!p.armed)
    } else if (p.detail) el('confirmValue').textContent = p.detail
    else if (p.number !== undefined) el('confirmValue').textContent = p.number + ' px'
    else if (p.tool === 'listen') el('confirmValue').textContent = 'Например, «Закругление 16»'
    el('confirmChoice').textContent = p.grid
      ? 'Grid · Auto Layout · ' + layersLabel(p.grid.count)
      : p.tool === 'voice' && s.target.name && !p.draft
        ? s.target.name
        : p.tool?.startsWith('slot')
          ? 'Привязать'
          : label
    el('swatch').hidden = !(p.tool! in colors)
    el('swatch').style.background = colors[p.tool as keyof typeof colors] || ''
  }
  if (drawing && s.map) place(p, s.map)
  if (grid.hidden) return
  grid.classList.toggle('expanded', p.menu === 'main' && !typing)
  const key = [p.menu, p.phase, p.keyboard, p.upper, p.labels?.join('|')].join('/')
  if (key !== last) {
    last = key
    grid.classList.toggle('keyboard', typing)
    const items = typing ? [...letters[p.keyboard!], ...keyTools] : menus[p.menu]
    grid.replaceChildren(
      ...items.map((key, i) => {
        const item = document.createElement('div')
        if (typing) {
          item.textContent = keyLabel(p, i)
          if (i >= 35) item.className = 'keyTool'
        } else {
          const mark = document.createElement('b')
          const tool = key as Item
          if (tool in colors) {
            mark.className = 'paint'
            mark.style.background = colors[tool as keyof typeof colors]
          } else mark.append(menuIcon(tool))
          if (p.menu === 'main' && i >= 6) item.className = 'sectionLink'
          const title = document.createElement('span')
          title.textContent = p.labels?.[i] || titles[tool]
          if (tool.startsWith('slot')) {
            mark.hidden = true
            item.className = 'token'
            item.title = title.textContent
          }
          item.append(mark, title)
        }
        return item
      }),
    )
  }
  grid.classList.toggle('armed', !!p.armed && !(typing && p.index === 41 && !content.trim()))
  grid.classList.toggle('upper', !!p.upper)
  for (let i = 0; i < grid.children.length; i++) grid.children[i].classList.toggle('chosen', i === p.index)
}
