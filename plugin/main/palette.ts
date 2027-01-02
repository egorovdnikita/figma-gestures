import { Hold } from '../../shared/handsFree'
import { presetGrid, menus, shapes, letters, keyTools, type Item, type Palette } from '../../shared/commands'
import type { Box, Frame, Hand } from '../../shared/types'
import { catalog, initialNumber, numeric, type Options, type Resource } from './workshop'
import { description, type Intent } from '../../shared/intent'
import { toPage } from './canvas'

const aim = 'Сделай щипок для выбора. Кулак — выход'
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
const firstCornerMs = 550
const stretchThreshold = 0.013
const drawHint = 'Веди кисть. Раскрой ладонь, чтобы создать'
const openHand = 'Раскрой ладонь для записи. Кулак — отмена'
export type Choice = Options & { tool: Item; box?: Box; content: string }

// Режимы меню изолированы от выбора, перетаскивания и обзора.
// Исчезновение руки никогда не заменяет отпускание.
export class PaletteGesture {
  readonly view: Palette = { menu: 'main', phase: 'menu', hint: aim, progress: 0 }
  private hold = new Hold()
  private release = new Hold()
  private point?: { id: number; at: number; index: number; cursor: Point }
  private drag?: {
    start: Point
    grip: Point
    anchor?: number
    last: number
    openAt?: number
    delta: Point
    stretched: boolean
    trail: Point[]
  }
  private fistOrigin?: Point
  private resume?: { id: number; since: number }
  private author = 0
  private lastInput = 0
  private latched = false
  private samples: Point[] = []
  constructor(readonly bounds: Box) {}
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
      if (this.hold.check('fist' + h.id, time, 320)) return 'cancel' as const
    } else if (l.step === 0 || l.step === 1) {
      if (h.pose === 'point') {
        l.x = h.x
        l.y = h.y
        l.step = Math.hypot(h.x - 0.5, h.y - 0.5) < 0.17 ? 1 : 0
      } else if (l.step === 1 && h.pose === 'pinch') {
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
    this.point = undefined
    this.view.armed = undefined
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
    this.resume = undefined
    v.progress = 0
    v.suspended = true
    v.hint = 'Размер сохранён. Повтори щипок'
  }
  interrupt(time: number) {
    if (this.drag) this.suspend()
    else if (this.view.phase === 'confirm') this.waitForHand(time)
    else this.lost()
  }
  lost() {
    this.spread = this.adjust = undefined
    this.resume = undefined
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
    this.hold.reset()
    v.armed = undefined
    v.cursor = undefined
    v.index = undefined
    v.progress = 0
    this.latched = true
    this.point = undefined
    this.samples = []
    if (v.phase === 'type') {
      const key = index < 35 ? letters[v.keyboard!][index] : keyTools[index - 35]
      const content = v.content || ''
      v.hint = 'Вводи буквы щипком. Закончи на «Готово»'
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
      v.grid = presetGrid(tool)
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
      v.hint = 'Вводи буквы щипком. Закончи на «Готово»'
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
      grip: h.palm ?? h,
      anchor: h.palm?.anchor,
      last: time,
      delta: { x: 0, y: 0 },
      stretched: false,
      trail: [],
    }
    this.point = undefined
    this.samples = []
    this.hold.reset()
    v.phase = 'drag'
    v.hint = drawHint
    v.index = undefined
    v.progress = 0
    this.move(h.palm ?? h)
  }
  private rebase(pos: Point, anchor?: number) {
    const drag = this.drag!
    drag.anchor = anchor
    drag.grip = { x: pos.x - drag.delta.x, y: pos.y - drag.delta.y }
    drag.trail = [drag.delta, drag.delta]
  }
  private move(h: Point) {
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
    if (!drag.stretched && Math.hypot(x, y) >= stretchThreshold) drag.stretched = true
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
  // Неполная кисть не выпускает захват, не подтверждает команду и не
  // выбирает слой. Ей доступна только ранее указанная цель той же руки.
  contact(frame: Frame) {
    const h = frame.hands[0],
      v = this.view
    if (h.pose !== 'pinch' && !(v.phase === 'drag' && h.pose === 'other' && h.palm)) return false
    if (v.phase === 'drag') {
      if (this.author !== h.id || !this.drag || frame.time - this.drag.last > 160) return false
      // При раскрытии кисти отдельные кончики могут пропасть между
      // двумя полными наблюдениями. Подтверждать может только полная ладонь.
      if (h.pose === 'other' && this.drag.openAt && frame.time - this.drag.openAt <= 100) return true
    } else if (
      !['menu', 'type', 'place'].includes(v.phase) ||
      (v.tool === 'text' && v.phase === 'place') ||
      !this.point ||
      this.point.id !== h.id ||
      frame.time - this.point.at > 160
    )
      return false
    this.update(frame)
    return true
  }
  update({ hands, time }: Frame): Choice | 'cancel' | undefined {
    const v = this.view
    v.armed = undefined
    if (this.lastInput && time - this.lastInput > 200) this.interrupt(time)
    this.lastInput = time
    const text = v.phase === 'place' && v.tool === 'text'
    if (this.drag && (hands.length !== 1 || hands[0].pose !== 'open')) this.drag.openAt = undefined
    const placing = v.phase === 'place' && !text
    if (hands.length !== 1 || hands[0].pose !== 'fist') this.fistOrigin = undefined
    if (!this.drag && !(placing && this.point) && hands.length === 1 && this.hold.bridgeFist(hands[0], time))
      return
    if (v.lesson) return this.practice(hands, time)
    if (v.phase === 'confirm' && !v.suspended && this.adjustValue(hands)) {
      this.point = undefined
      return
    }
    if (hands.length !== 1) {
      if (v.phase === 'confirm') this.waitForHand(time)
      else if (
        !hands.length &&
        (v.phase === 'type' || v.phase === 'menu') &&
        this.point &&
        time - this.point.at <= 120
      ) {
        // Цель остаётся подсвеченной, но пропуск не считается жестом.
        this.hold.reset()
        this.release.reset()
        v.progress = 0
      } else if (text) this.lost()
      else if (this.drag) {
        this.hold.reset()
        this.suspend()
      } else if (placing && hands.length === 0 && this.point && time - this.point.at <= firstCornerMs) {
        this.release.reset()
        v.armed = true
      } else this.lost()
      return
    }
    const h = hands[0]
    const palm = h.palm
    // При смене опоры без потери руки сохраняем размер. Если точка
    // заметно сместилась, ждём подтверждённого повторного захвата.
    if (this.drag && !v.suspended && palm && this.author === h.id && this.drag.anchor !== palm.anchor) {
      const { grip, delta } = this.drag
      if (Math.hypot(palm.x - grip.x - delta.x, palm.y - grip.y - delta.y) >= stretchThreshold) this.suspend()
      else this.rebase(palm, palm.anchor)
    }
    // В проекции согнутый щипок бывает похож на кулак. Для отмены
    // нужен неподвижный кулак, движение кисти продолжает менять размер.
    if (h.pose === 'fist' && this.drag && palm) {
      if (h.id !== this.author) {
        this.hold.reset()
        this.suspend()
        return
      }
      if (!this.fistOrigin || Math.hypot(palm.x - this.fistOrigin.x, palm.y - this.fistOrigin.y) > 0.025) {
        this.hold.reset()
        this.fistOrigin = palm
      }
      this.release.reset()
      this.resume = undefined
      if (!v.suspended) {
        this.move(palm)
        this.drag.last = time
      }
      if (this.hold.check('fist' + h.id, time, 800)) return 'cancel'
      v.hint =
        this.hold.progress >= 0.25
          ? 'Удержи кулак для отмены'
          : v.suspended
            ? 'Размер сохранён. Повтори щипок'
            : drawHint
      v.progress = this.hold.progress
      return
    }
    if (h.pose === 'fist') {
      v.hint = 'Удержи кулак для отмены'
      if (this.drag) this.suspend()
      else if (v.phase === 'confirm') {
        v.suspended = true
        v.hint = 'Укажи пальцем, чтобы продолжить'
      }
      this.release.reset()
      if (placing && this.point?.id === h.id && time - this.point.at <= firstCornerMs) v.armed = true
      else {
        this.point = undefined
        v.cursor = v.index = undefined
      }
      if (this.hold.check('fist' + h.id, time, placing && this.point ? 800 : 320)) return 'cancel'
      v.progress = this.hold.progress
      return
    }
    if (v.phase === 'confirm' && v.suspended) {
      this.hold.reset()
      if (h.pose !== 'point') return
      this.author = h.id
      v.suspended = undefined
      v.hint = openHand
    }
    if (v.grid) {
      this.hold.reset()
      if (h.pose === 'point' && Math.abs(h.x - 0.5) <= 0.26 && Math.abs(h.y - 0.5) <= 0.3) {
        this.point = { id: h.id, at: time, index: 0, cursor: h }
        v.armed = true
      } else if (
        this.point?.id === h.id &&
        time - this.point.at <= 350 &&
        (h.pose === 'pinch' || h.pose === 'other')
      ) {
        if (h.pose === 'pinch') {
          this.point = undefined
          return { ...this.options, tool: v.tool!, content: '', grid: v.grid }
        }
        v.armed = true
      } else this.point = undefined
      return
    }
    if (text && h.pose !== 'point') return this.placeText(h, time)
    if (v.phase === 'drag' || v.phase === 'confirm') {
      this.hold.reset()
      const drag = this.drag
      if (drag && (v.suspended || h.id !== this.author)) {
        if (!v.suspended) this.suspend()
        // Близкую кисть продолжаем вести сразу. Если видны только
        // координаты щипка, ждём второе наблюдение контакта.
        const pos = palm ?? h
        const nearby =
          this.author === h.id &&
          drag.anchor === palm?.anchor &&
          time - drag.last <= 160 &&
          Math.hypot(pos.x - drag.grip.x - drag.delta.x, pos.y - drag.grip.y - drag.delta.y) <= 0.08
        const follows = nearby && palm && h.pose !== 'open'
        if (h.pose !== 'pinch' && !follows) {
          this.resume = undefined
          return
        }
        if (!follows && this.resume?.id !== h.id) {
          this.resume = { id: h.id, since: time }
          return
        }
        if (!nearby && (!this.resume || time - this.resume.since < 120)) return
        this.resume = undefined
        // После длительной паузы или возврата в другую точку переносим
        // начало отсчёта. Сам контур остаётся до создания или отмены.
        this.author = h.id
        if (nearby) this.move(pos)
        else this.rebase(pos, palm?.anchor)
        drag.last = time
        v.suspended = undefined
        v.hint = drawHint
        return
      }
      if (v.phase === 'confirm' && !this.author) this.author = h.id
      if (h.id !== this.author) {
        this.waitForHand(time)
        v.suspended = true
        v.hint = 'Укажи пальцем, чтобы продолжить'
        return
      }
      if (h.pose === 'pinch' || (this.drag && palm && h.pose !== 'open')) {
        if (this.drag) {
          v.hint = drawHint
          this.drag.last = time
          this.move(h.palm ?? h)
        }
        this.release.reset()
        v.progress = 0
        return
      }
      if (h.pose !== 'open') {
        this.release.reset()
        v.progress = 0
        if (this.drag && time - this.drag.last > 240) this.suspend()
        return
      }
      if (this.drag && palm) this.drag.openAt = this.drag.last = time
      if (this.release.check('open' + h.id, time, v.tool === 'undo' ? 650 : v.tool === 'voice' ? 500 : 160))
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
      else if (placing) v.hint = 'Сделай щипок в начальной точке'
      this.hold.reset()
      this.latched = false
      const changedHand = this.point && this.point.id !== h.id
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
      // При подмене кисти сбрасываем прежнюю цель. Новая рука должна сама указать место.
      if (changedHand) return
      this.point = { id: h.id, at: time, index, cursor: p }
      v.armed = true
      if (text) v.hint = openText
      v.progress = 0
      return
    }
    const pointed =
      this.point && this.point.id === h.id && time - this.point.at <= (placing ? firstCornerMs : 350)
    if (h.pose === 'pinch' && !this.latched && this.point && pointed) {
      this.author = h.id
      if (v.phase === 'place') this.place(h, time)
      else this.pick(this.point.index)
      return
    }
    if (placing && pointed) {
      this.hold.reset()
      v.hint = 'Сделай щипок в начальной точке'
      v.progress = 0
      v.armed = true
      return
    }
    if (h.pose !== 'other' || !this.point || time - this.point.at > 350) this.lost()
    else if (this.point.id === h.id) v.armed = true
  }
}
