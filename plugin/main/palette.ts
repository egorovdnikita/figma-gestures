import { Hold } from '../../shared/handsFree'
import { menus, shapes, letters, keyTools, type Item, type Palette } from '../../shared/commands'
import type { Box, Frame, Hand } from '../../shared/types'
import { toPage } from './canvas'

const aim = 'Укажи на команду и сделай щипок. Кулак — выход'
type Point = { x: number; y: number }
const clamp = (n: number) => Math.min(1, Math.max(0, n))
// Когда палец начинает сгибаться, оставляем небольшой запас у границы
// уже выбранной ячейки. Маркер остаётся внутри подсвеченной плитки.
function cell(n: number, count: number, previous?: number) {
  const pos = clamp(n) * count
  const index =
    previous !== undefined && Math.abs(pos - previous - 0.5) <= 0.62
      ? previous
      : Math.min(count - 1, Math.floor(pos))
  const inset = count === 3 ? 0.14 : 0.25
  return { index, cursor: (index + Math.min(1 - inset, Math.max(inset, pos - index))) / count }
}
const openHand = 'Раскрой ладонь для записи. Кулак — отмена'
export type Choice = { tool: Item; box?: Box; content: string }

// Режимы меню изолированы от выбора, перетаскивания и обзора.
// Исчезновение руки никогда не заменяет отпускание.
export class PaletteGesture {
  readonly view: Palette = { menu: 'main', phase: 'menu', hint: aim, progress: 0 }
  private hold = new Hold()
  private release = new Hold()
  private point?: { id: number; at: number; index: number; cursor: Point }
  private drag?: { id: number; start: Point; grip: Point; last: number }
  private author = 0
  private lastInput = 0
  private latched = false
  private samples: Point[] = []
  constructor(readonly bounds: Box) {}
  lost() {
    this.hold.reset()
    this.release.reset()
    this.point = undefined
    this.samples = []
    this.view.armed = undefined
    this.view.progress = 0
    this.view.index = this.view.cursor = undefined
    if (this.view.phase === 'drag' || this.view.phase === 'confirm') {
      if (this.view.phase === 'drag') this.view.phase = 'place'
      else if (this.view.tool === 'rename' || this.view.tool === 'edit') this.view.phase = 'type'
      else {
        this.view.phase = 'menu'
        this.view.tool = undefined
      }
      this.view.draft = undefined
      this.view.hint = 'Жест прерван. Укажи снова'
      this.drag = undefined
      this.latched = true
    }
  }
  private pick(index: number) {
    const v = this.view
    v.cursor = undefined
    v.index = undefined
    v.progress = 0
    this.latched = true
    this.point = undefined
    this.samples = []
    if (v.phase === 'type') {
      const key = index < 35 ? letters[v.keyboard!][index] : keyTools[index - 35]
      const content = v.content || ''
      v.hint = 'Укажи букву и сожми пальцы. Закончи на «Готово»'
      if (key === 'Аа') v.upper = !v.upper
      else if (key === 'Язык') v.keyboard = v.keyboard === 'ru' ? 'en' : 'ru'
      else if (key === '123') v.keyboard = v.keyboard === 'num' ? 'ru' : 'num'
      else if (key === 'Стереть') v.content = Array.from(content).slice(0, -1).join('')
      else if (key === 'Назад') {
        v.phase = 'menu'
        v.hint = aim
        v.tool = v.keyboard = v.content = undefined
      } else if (key === 'Готово') {
        if (!content.trim()) {
          v.hint = 'Сначала введи текст'
          return
        }
        v.phase = v.tool === 'text' ? 'place' : 'confirm'
        v.hint = v.phase === 'place' ? 'Укажи место для текста и сделай щипок' : openHand
      } else if (content.length < 512)
        v.content = content + (key === 'Пробел' ? ' ' : v.upper ? key.toUpperCase() : key)
      return
    }
    const tool = menus[v.menu][index]
    if (tool === 'layers' || tool === 'canvas' || tool === 'fill' || tool === 'back') {
      v.menu = tool === 'back' ? 'main' : tool
      v.hint = aim
      return
    }
    v.tool = tool
    if (tool === 'rename' || tool === 'edit' || tool === 'text') {
      v.phase = 'type'
      v.keyboard = 'ru'
      v.content = ''
      v.hint = 'Укажи букву и сожми пальцы. Закончи на «Готово»'
    } else if (shapes.some((s) => s === tool)) {
      v.phase = 'place'
      v.hint = 'Укажи место. Сделай щипок и растяни фигуру'
    } else {
      v.phase = 'confirm'
      v.hint = tool === 'undo' ? 'Удержи ладонь 0,7 с. Кулак — отмена' : openHand
    }
  }
  private place(h: Hand, time: number) {
    const v = this.view
    const p = this.point!
    const start = toPage(this.bounds, p.cursor)
    this.drag = { id: h.id, start, grip: { x: h.x, y: h.y }, last: time }
    v.phase = 'drag'
    v.hint = v.tool === 'text' ? openHand : 'Тяни щипок для размера. Раскрой ладонь, чтобы создать'
    v.index = undefined
    v.progress = 0
    this.move(h)
  }
  private move(h: Hand) {
    const { start, grip } = this.drag!
    const v = this.view
    const dx = (h.x - grip.x) * this.bounds.width,
      dy = (h.y - grip.y) * this.bounds.height
    const text = v.tool === 'text'
    const fixed = text || Math.hypot(h.x - grip.x, h.y - grip.y) < 0.025
    const width = fixed
      ? text
        ? Math.min(800, Math.max(28, (v.content?.length || 1) * 14))
        : v.tool === 'frame'
          ? 320
          : 100
      : Math.max(4, Math.min(10000, Math.round(Math.abs(dx) / 4) * 4))
    const height = fixed
      ? text
        ? 30
        : v.tool === 'frame'
          ? 200
          : 100
      : Math.max(4, Math.min(10000, Math.round(Math.abs(dy) / 4) * 4))
    v.draft = {
      x: Math.round(start.x + (text ? dx : !fixed && dx < 0 ? -width : 0)),
      y: Math.round(start.y + (text ? dy : !fixed && dy < 0 ? -height : 0)),
      width,
      height,
    }
    v.cursor = undefined
  }
  update({ hands, time }: Frame): Choice | 'cancel' | undefined {
    const v = this.view
    v.armed = undefined
    if (this.lastInput && time - this.lastInput > 200) this.lost()
    this.lastInput = time
    if (hands.length !== 1) {
      this.lost()
      return
    }
    const h = hands[0]
    if (h.pose === 'fist') {
      if (v.phase === 'drag' || v.phase === 'confirm') this.lost()
      this.release.reset()
      this.point = undefined
      v.cursor = v.index = undefined
      if (this.hold.check('exit' + h.id, time, 320)) return 'cancel'
      v.progress = this.hold.progress
      return
    }
    if (v.phase === 'drag' || v.phase === 'confirm') {
      if (h.id !== this.author) {
        this.lost()
        return
      }
      if (h.pose === 'pinch') {
        if (this.drag) {
          this.drag.last = time
          this.move(h)
        }
        this.release.reset()
        v.progress = 0
        return
      }
      if (h.pose !== 'open') {
        this.release.reset()
        v.progress = 0
        if (this.drag && time - this.drag.last > 180) this.lost()
        return
      }
      if (this.release.check('open' + h.id, time, v.tool === 'undo' ? 650 : 160))
        return { tool: v.tool!, box: v.draft, content: v.content || '' }
      v.progress = this.release.progress
      return
    }
    if (h.pose === 'point') {
      this.latched = false
      if (this.point?.id !== h.id || time - this.point.at > 160) {
        this.samples = []
        this.point = undefined
      }
      this.samples.push(h)
      if (this.samples.length > 3) this.samples.shift()
      const mid = (k: 'x' | 'y') =>
        this.samples.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(this.samples.length / 2)]
      const p = { x: mid('x'), y: mid('y') }
      let index = 0
      if (v.phase !== 'place') {
        const cols = v.phase === 'type' ? 7 : 3
        const rows = v.phase === 'type' ? 6 : 3
        const prev = this.point?.index
        const col = cell(p.x, cols, prev === undefined ? undefined : prev % cols)
        const row = cell(p.y, rows, prev === undefined ? undefined : Math.floor(prev / cols))
        index = row.index * cols + col.index
        p.x = col.cursor
        p.y = row.cursor
      }
      v.cursor = p
      v.index = v.phase === 'place' ? undefined : index
      if (this.point?.index !== index) this.point = undefined
      if (this.point || this.hold.check('aim' + h.id + '/' + index, time, 100)) {
        this.point = { id: h.id, at: time, index, cursor: p }
        v.armed = true
        v.progress = 0
      } else v.progress = this.hold.progress
      return
    }
    if (h.pose === 'pinch' && !this.latched && this.point?.id === h.id && time - this.point.at <= 350) {
      this.author = h.id
      if (v.phase === 'place') this.place(h, time)
      else this.pick(this.point.index)
      return
    }
    if (h.pose !== 'other' || !this.point || time - this.point.at > 200) this.lost()
    else if (this.point.id === h.id) v.armed = true
  }
}
