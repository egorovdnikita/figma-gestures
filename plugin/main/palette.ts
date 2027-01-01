import { Hold } from '../../shared/handsFree'
import { menus, shapes, letters, keyTools, type Item, type Palette } from '../../shared/commands'
import type { Box, Frame, Hand } from '../../shared/types'
import { catalog, initialNumber, numeric, type Options, type Resource } from './workshop'
import { description, type Intent } from '../../shared/intent'
import { toPage } from './canvas'

const aim = 'Задержи палец на команде. Кулак — выход'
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
const pointText = 'Укажи, где начнётся текст'
const openText = 'Раскрой ладонь, чтобы разместить'
const openHand = 'Раскрой ладонь для записи. Кулак — отмена'
export type Choice = Options & { tool: Item; box?: Box; content: string }

// Режимы меню изолированы от выбора, перетаскивания и обзора.
// Исчезновение руки никогда не заменяет отпускание.
export class PaletteGesture {
  readonly view: Palette = { menu: 'main', phase: 'menu', hint: aim, progress: 0 }
  private hold = new Hold()
  private release = new Hold()
  private point?: { id: number; at: number; index: number; cursor: Point }
  private drag?: { start: Point; grip: Point; last: number; delta: Point; stretched: boolean; trail: Point[] }
  private resume = new Hold()
  private author = 0
  private lastInput = 0
  private latched = false
  private samples: Point[] = []
  constructor(readonly bounds: Box) {}
  private dwell = new Hold()
  private blockedCell?: number
  private afterDwell?: Point
  private resources: Resource[] = []
  private page = 0
  private load = 0
  private demoStart?: Hand
  private practice(hands: Hand[], time: number): 'cancel' | undefined {
    const v = this.view,
      l = v.lesson!,
      h = hands[0]
    v.progress = 0
    if (hands.length !== 1 || h.id !== this.author) {
      this.hold.reset()
      this.demoStart = undefined
      l.step = 0
      l.x = 0.5
      l.y = 0.5
      if (hands.length === 1) this.author = h.id
      return
    }
    if (h.pose === 'fist') {
      if (this.hold.check('exit', time, 320)) return 'cancel' as const
    } else if (l.step === 0) {
      l.x = h.x
      l.y = h.y
      if (
        this.hold.check(
          h.pose === 'point' && Math.hypot(h.x - 0.5, h.y - 0.5) < 0.17 ? 'choose' : '',
          time,
          520,
        )
      )
        l.step = 1
    } else if (l.step === 1) {
      if (this.hold.check(h.pose === 'pinch' ? 'grip' : '', time, 160)) {
        this.demoStart = h
        l.step = 2
        l.x = l.y = 0.5
      }
    } else if (l.step === 2 && this.demoStart) {
      if (h.pose === 'pinch') {
        l.x = Math.max(0.1, Math.min(0.9, 0.5 + h.x - this.demoStart.x))
        l.y = Math.max(0.15, Math.min(0.85, 0.5 + h.y - this.demoStart.y))
      }
      if (
        this.hold.check(h.pose === 'open' && Math.hypot(l.x - 0.5, l.y - 0.5) > 0.06 ? 'open' : '', time, 160)
      )
        l.step = 3
    } else if (l.step === 3 && this.hold.check('done', time, 1200)) return 'cancel' as const
    v.progress = this.hold.progress
  }
  private adjust?: { y: number; value: number; id: number }
  private spread?: { distance: number; gap: number; pair: string }
  private options: Options = {}
  private showResources() {
    const start = this.page * 6
    this.view.labels = Array.from({ length: 6 }, (_, i) => this.resources[start + i]?.label || '—')
    this.view.detail = this.resources.length
      ? 'Страница ' + (this.page + 1) + ' из ' + Math.ceil(this.resources.length / 6)
      : 'Нет доступных токенов или стилей'
  }
  waitForHand(time: number) {
    this.lastInput = time
    this.spread = this.adjust = undefined
    this.hold.reset()
    this.release.reset()
    this.view.progress = 0
  }
  voice(intent: Intent) {
    const v = this.view
    this.options = { intent }
    v.tool = 'voice'
    v.phase = 'confirm'
    v.detail = description(intent)
    if (intent.kind === 'grid') v.grid = { ...intent.grid }
    v.hint = openHand
  }
  private adjustValue(hands: Hand[]) {
    const v = this.view
    if (v.grid && hands.length === 2 && hands.every((h) => h.pose === 'open')) {
      const [a, b] = hands,
        distance = Math.hypot(a.x - b.x, a.y - b.y),
        pair = hands
          .map((h) => h.id)
          .sort()
          .join()
      if (this.spread?.pair !== pair) this.spread = { distance, gap: v.grid.gap, pair }
      v.grid.gap = Math.max(
        0,
        Math.min(512, this.spread.gap + Math.round((distance - this.spread.distance) * 40) * 4),
      )
      this.author = 0
      this.release.reset()
      v.progress = 0
      return true
    }
    this.spread = undefined
    const h = hands[0]
    if (v.number !== undefined && hands.length === 1 && h.pose === 'point') {
      if (!this.adjust && Math.abs(h.y - 0.5) > 0.15) {
        this.release.reset()
        return true
      }
      if (this.adjust?.id !== h.id) this.adjust = { y: h.y, value: v.number, id: h.id }
      v.number = Math.max(0, Math.min(1000, this.adjust.value + Math.round((this.adjust.y - h.y) * 80)))
      this.author = h.id
      this.release.reset()
      v.progress = 0
      return true
    }
    this.adjust = undefined
    return false
  }
  private suspend() {
    const v = this.view
    this.release.reset()
    this.resume.reset()
    v.progress = 0
    v.suspended = true
    v.hint = 'Размер сохранён. Повтори щипок'
  }
  lost() {
    this.dwell.reset()
    this.spread = this.adjust = undefined
    this.resume.reset()
    this.view.suspended = undefined
    if (this.view.phase === 'place' && this.view.tool === 'text') this.view.hint = pointText
    this.hold.reset()
    this.release.reset()
    this.point = undefined
    this.samples = []
    this.view.armed = undefined
    this.view.progress = 0
    this.view.index = this.view.cursor = undefined
    if (this.view.phase === 'drag' || this.view.phase === 'confirm') {
      if (this.view.phase === 'drag') this.view.phase = 'place'
      else if (this.view.tool === 'voice') {
        this.view.tool = undefined
        this.view.phase = 'menu'
      } else if (this.view.tool === 'rename' || this.view.tool === 'edit') this.view.phase = 'type'
      else {
        this.view.phase = 'menu'
        this.view.tool = undefined
      }
      this.options = {}
      this.view.lesson = undefined
      this.view.grid = this.view.number = this.view.detail = undefined
      this.view.draft = undefined
      this.view.hint = 'Жест прерван. Укажи снова'
      this.drag = undefined
      this.latched = true
    }
  }
  private pick(index: number) {
    const v = this.view
    this.dwell.reset()
    this.hold.reset()
    v.armed = undefined
    v.cursor = undefined
    v.index = undefined
    v.progress = 0
    this.latched = true
    this.blockedCell = undefined
    this.afterDwell = undefined
    this.point = undefined
    this.samples = []
    if (v.phase === 'type') {
      const key = index < 35 ? letters[v.keyboard!][index] : keyTools[index - 35]
      const content = v.content || ''
      v.hint = 'Задержи палец на букве. Закончи на «Готово»'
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
        v.hint = v.phase === 'place' ? pointText : openHand
      } else if (content.length < 512)
        v.content = content + (key === 'Пробел' ? ' ' : v.upper ? key.toUpperCase() : key)
      return
    }
    const tool = menus[v.menu][index]
    this.options = {}
    v.detail = undefined
    ++this.load
    if (tool === 'back' || tool in menus) {
      v.menu = tool === 'back' ? 'main' : (tool as Palette['menu'])
      v.labels = undefined
      v.hint = aim
      return
    }
    if (v.menu === 'tokens') {
      const version = this.load
      v.menu = 'catalog'
      this.page = 0
      this.resources = []
      this.showResources()
      v.detail = 'Загружаю из файла…'
      void catalog(tool)
        .then((items) => {
          if (this.load !== version) return
          this.resources = items
          this.showResources()
        })
        .catch((e) => {
          if (this.load === version) v.detail = e.message || 'Не удалось загрузить'
        })
      return
    }
    if (v.menu === 'catalog') {
      if (tool === 'previousPage' || tool === 'morePage') {
        this.page = Math.max(
          0,
          Math.min(Math.ceil(this.resources.length / 6) - 1, this.page + (tool === 'morePage' ? 1 : -1)),
        )
        this.showResources()
        return
      }
      const resource = this.resources[this.page * 6 + index]
      if (!resource) {
        this.showResources()
        return
      }
      this.options.resource = resource
      v.detail = resource.label
    }
    if (tool === 'practice') v.lesson = { step: 0, x: 0.5, y: 0.5 }
    if (tool.startsWith('grid')) {
      const count = Number(tool.slice(4)),
        columns = count === 4 ? 2 : count === 12 ? 4 : Math.min(3, count)
      v.grid = { count, columns, gap: 16 }
    }
    if (numeric(tool)) {
      try {
        v.number = initialNumber(tool)
      } catch (e) {
        v.detail = (e as Error).message
        return
      }
    }
    v.tool = tool
    if (tool === 'rename' || tool === 'edit' || tool === 'text') {
      v.phase = 'type'
      v.keyboard = 'ru'
      v.content = ''
      v.hint = 'Задержи палец на букве. Закончи на «Готово»'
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
    this.drag = {
      start,
      grip: { x: h.x, y: h.y },
      last: time,
      delta: { x: 0, y: 0 },
      stretched: false,
      trail: [],
    }
    this.point = undefined
    this.samples = []
    this.hold.reset()
    v.phase = 'drag'
    v.hint = 'Тяни щипок для размера. Раскрой ладонь, чтобы создать'
    v.index = undefined
    v.progress = 0
    this.move(h)
  }
  private move(h: Hand) {
    const drag = this.drag!
    const { start, grip, trail } = drag
    const v = this.view
    trail.push({ x: h.x - grip.x, y: h.y - grip.y })
    if (trail.length > 3) trail.shift()
    const median = (key: 'x' | 'y') =>
      trail.map((p) => p[key]).sort((a, b) => a - b)[Math.floor((trail.length - 1) / 2)]
    const x = median('x'),
      y = median('y')
    // После первого растягивания размер по умолчанию больше не включается.
    if (!drag.stretched && Math.hypot(x, y) >= 0.013) drag.stretched = true
    drag.delta = { x, y }
    const dx = x * this.bounds.width,
      dy = y * this.bounds.height
    const size = (value: number, initial: number) =>
      drag.stretched ? Math.max(4, Math.min(10000, Math.round(Math.abs(value) / 4) * 4)) : initial
    const width = size(dx, v.tool === 'frame' ? 320 : 100)
    const height = size(dy, v.tool === 'frame' ? 200 : 100)
    v.draft = {
      x: Math.round(start.x - (drag.stretched && dx < 0 ? width : 0)),
      y: Math.round(start.y - (drag.stretched && dy < 0 ? height : 0)),
      width,
      height,
    }
    v.cursor = undefined
  }
  // Точка принадлежит указательному пальцу. При раскрытии кисти трекер
  // переходит на центр ладони, поэтому её координаты здесь не используем.
  private placeText(h: Hand, time: number): Choice | undefined {
    const p = this.point,
      v = this.view
    if (!p || p.id !== h.id || time - p.at > 600) {
      this.lost()
      return
    }
    v.armed = true
    v.hint = openText
    if (h.pose !== 'open') {
      this.release.reset()
      v.progress = 0
      if (time - p.at > 350) this.lost()
      return
    }
    if (this.release.check('text' + h.id, time, 160)) {
      const pos = toPage(this.bounds, p.cursor)
      const content = v.content!
      this.lost()
      return {
        tool: 'text',
        content,
        box: { x: Math.round(pos.x), y: Math.round(pos.y), width: 0, height: 0 },
      }
    }
    v.progress = this.release.progress
  }
  update({ hands, time }: Frame): Choice | 'cancel' | undefined {
    const v = this.view
    v.armed = undefined
    if (this.lastInput && time - this.lastInput > 200) this.lost()
    this.lastInput = time
    if (this.drag && time - this.drag.last > 2500) this.lost()
    const text = v.phase === 'place' && v.tool === 'text'
    if (v.lesson) return this.practice(hands, time)
    if (v.phase === 'confirm' && this.adjustValue(hands)) return
    if (hands.length !== 1) {
      if (text) this.lost()
      else if (this.drag) {
        this.hold.reset()
        this.suspend()
      } else if (v.phase === 'place' && hands.length === 0 && this.point && time - this.point.at <= 350) {
        this.release.reset()
        v.armed = true
      } else this.lost()
      return
    }
    const h = hands[0]
    if (h.pose === 'fist') {
      this.dwell.reset()
      if (text) v.hint = 'Удержи кулак для отмены'
      if (this.drag) this.suspend()
      else if (v.phase === 'confirm') {
        this.author = -1
      }
      this.release.reset()
      this.point = undefined
      v.cursor = v.index = undefined
      if (this.hold.check('exit' + h.id, time, 320)) return 'cancel'
      v.progress = this.hold.progress
      return
    }
    if (h.pose !== 'point') {
      this.dwell.reset()
      if (h.pose === 'open') {
        this.blockedCell = undefined
        this.afterDwell = undefined
      }
    }
    if (text && h.pose !== 'point') return this.placeText(h, time)
    if (v.phase === 'drag' || v.phase === 'confirm') {
      this.hold.reset()
      const drag = this.drag
      if (drag && (v.suspended || h.id !== this.author)) {
        if (!v.suspended) this.suspend()
        if (!this.resume.check(h.pose === 'pinch' ? 'grip' + h.id : '', time, 120)) return
        // Возврат на любом участке кадра. Новый щипок продолжает прежний размер,
        // пропавшая кисть и открытая ладонь не подтверждают создание.
        this.author = h.id
        drag.grip = { x: h.x - drag.delta.x, y: h.y - drag.delta.y }
        drag.trail = [drag.delta, drag.delta]
        drag.last = time
        v.suspended = undefined
        v.hint = 'Тяни щипок для размера. Раскрой ладонь, чтобы создать'
        return
      }
      if (v.phase === 'confirm' && !this.author) this.author = h.id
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
        if (this.drag && time - this.drag.last > 180) this.suspend()
        return
      }
      if (
        this.release.check(
          'open' + h.id,
          time,
          v.tool === 'undo' ? 650 : v.tool === 'voice' || v.grid ? 500 : 160,
        )
      )
        return {
          ...this.options,
          tool: v.tool!,
          box: v.draft,
          content: v.content || '',
          grid: v.grid,
          number: v.number,
        }
      v.progress = this.release.progress
      return
    }
    if (h.pose === 'point') {
      this.release.reset()
      if (text) v.hint = pointText
      this.latched = false
      if (this.point?.id !== h.id || time - this.point.at > 160) {
        this.samples = []
        this.point = undefined
      }
      this.samples.push(h)
      // При сгибании пальца два последних измерения иногда попадают на соседнюю клавишу.
      if (this.samples.length > (v.phase === 'place' && !text ? 3 : 5)) this.samples.shift()
      const mid = (k: 'x' | 'y') =>
        this.samples.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(this.samples.length / 2)]
      const p = { x: mid('x'), y: mid('y') }
      let index = 0
      if (v.phase !== 'place') {
        const cols = v.phase === 'type' ? 7 : 3
        const rows = v.phase === 'type' ? 6 : v.menu === 'main' ? 4 : 3
        const prev = this.point?.index
        const col = cell(p.x, cols, prev === undefined ? undefined : prev % cols)
        const row = cell(p.y, rows, prev === undefined ? undefined : Math.floor(prev / cols))
        index = row.index * cols + col.index
        p.x = col.cursor
        p.y = row.cursor
      }
      if (text && this.point) {
        const previous = this.point.cursor
        if (Math.hypot(p.x - previous.x, p.y - previous.y) < 0.005) Object.assign(p, previous)
      }
      v.cursor = p
      v.index = v.phase === 'place' ? undefined : index
      if (this.point?.index !== index) this.point = undefined
      if (this.point || this.hold.check('aim' + h.id + '/' + index, time, 100)) {
        this.point = { id: h.id, at: time, index, cursor: p }
        v.armed = true
        if (text) v.hint = openText
        v.progress = 0
        if (v.phase !== 'place') {
          if (this.afterDwell && Math.hypot(this.afterDwell.x - h.x, this.afterDwell.y - h.y) > 0.066)
            this.afterDwell = undefined
          if (this.blockedCell !== index) this.blockedCell = undefined
          if (this.blockedCell === undefined && !this.afterDwell) {
            const chosen = this.dwell.check(h.id + '/' + index, time, v.phase === 'type' ? 550 : 650)
            v.progress = this.dwell.progress
            if (chosen) {
              this.author = h.id
              this.pick(index)
              this.blockedCell = index
              this.afterDwell = h
            }
          }
        }
      } else {
        this.dwell.reset()
        v.progress = this.hold.progress
      }
      return
    }
    if (h.pose === 'pinch' && !this.latched && this.point?.id === h.id && time - this.point.at <= 350) {
      this.author = h.id
      if (v.phase === 'place') this.place(h, time)
      else this.pick(this.point.index)
      return
    }
    if (v.phase === 'place' && this.point?.id === h.id && time - this.point.at <= 350) {
      v.armed = true
      return
    }
    if (h.pose !== 'other' || !this.point || time - this.point.at > 200) this.lost()
    else if (this.point.id === h.id) v.armed = true
  }
}
