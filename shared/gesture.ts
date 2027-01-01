import { Hold } from './handsFree'
import type { Change, Frame, Hand, Mode } from './types'

export const initial = (): Change => ({ dx: 0, dy: 0, factor: 1, angle: 0, delta: 0 })
export function spreadSteps(distance: number, previous: number) {
  const n = distance / 0.12
  if (n >= previous + 0.6) return Math.floor(n + 0.4 + 1e-9)
  if (n <= previous - 0.6) return Math.ceil(n - 0.4 - 1e-9) || 0
  return previous
}
export const angleDelta = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180
export const distance = ([a, b]: Hand[]) => Math.hypot(((a.x - b.x) * 16) / 9, a.y - b.y)
export const prompts: Record<Mode, string> = {
  browse: 'Открой ладонь для обзора или две для масштаба',
  select: 'Укажи на слой, затем сделай щипок',
  move: 'Сведи большой и указательный пальцы на 0,2 с',
  size: 'Сделай щипок обеими руками',
  rotate: 'Сделай щипок и поверни кисть',
  copy: 'Подними большой палец на 0,5 с',
  gap: 'Покажи указательный и средний пальцы',
  padding: 'Покажи указательный и средний пальцы',
  radius: 'Покажи указательный и средний пальцы',
}
type Result =
  'regrip' | 'uncertain' | 'lost' | 'cancel' | 'capture' | 'preview' | 'confirm' | 'abandon' | undefined
// Положение и исходная величина запоминаются только по завершении захвата.
export class Gesture {
  phase: 'idle' | 'hold' | 'drag' | 'review' | 'wait' = 'idle'
  progress = 0
  hint = ''
  change = initial()
  start: Hand[] = []
  since = 0
  moved = 0
  confirm = ''
  confirmed = false
  private idleAt = 0
  private turn = 0
  private previous = 0
  private held = ''
  private lastPose = ''
  private frozen = false
  private stableSpread = 0
  private readonly stepHold = new Hold()
  private level = 0
  private sizeOrigin = 0
  dial?: number
  private samples: number[] = []
  private offset = initial()
  private lastMatch = 0
  private releaseAt?: number
  private uncertain = false
  private recoveringAt?: number
  private regripAt?: number
  private fine = false
  private palmArmed = false
  private palmExit?: number
  private motion: Hand[] = []
  private position = { x: 0, y: 0 }
  reset(wait = false) {
    this.stepHold.reset()
    this.dial = undefined
    this.releaseAt = undefined
    this.phase = wait ? 'wait' : 'idle'
    this.progress = 0
    this.start = []
    this.change = initial()
    this.confirm = ''
    this.confirmed = false
    this.hint = ''
    this.idleAt = 0
    this.frozen = false
    this.uncertain = false
    this.recoveringAt = undefined
    this.samples = []
    this.regripAt = this.palmExit = undefined
    this.fine = false
    this.motion = []
    this.held = this.lastPose
  }
  interruptRelease() {
    this.stepHold.reset()
    this.releaseAt = undefined
  }
  lost() {
    this.stepHold.reset()
    this.releaseAt = undefined
    this.confirm = ''
    this.progress = 0
    this.idleAt = 0
    if (this.phase === 'hold') this.reset()
    if (this.phase === 'drag' || this.phase === 'review') {
      if (this.samples.length) this.samples = []
      this.frozen = true
      this.regripAt = this.palmExit = undefined
      this.recoveringAt = undefined
      this.uncertain = this.confirmed = false
      this.hint = 'Верни руку в кадр. Предпросмотр приостановлен'
    }
  }
  // Дополнительная кисть не перехватывает начатое действие.
  hasHands(hands: Hand[]) {
    return this.start.every((h) => hands.some((current) => current.id === h.id))
  }
  canJoin({ time, hands }: Frame) {
    return (
      this.phase === 'drag' &&
      !this.frozen &&
      this.start.length === 1 &&
      this.hasHands(hands) &&
      time - this.since <= 900 &&
      distance(hands) >= 0.08
    )
  }
  private sample(value: number) {
    this.samples.push(value)
    if (this.samples.length > 3) this.samples.shift()
    return this.samples.length < 3 ? value : [...this.samples].sort((a, b) => a - b)[1]
  }
  private anchor(hands: Hand[], t: number, layout: boolean, mode: Mode, direct: boolean, step: number) {
    this.start = layout && !direct ? [{ ...hands[0], spread: this.stableSpread }] : hands
    this.motion = []
    if (mode === 'size') this.sizeOrigin = distance(hands)
    this.position = { x: hands[0].x, y: hands[0].y }
    this.offset = { ...this.change }
    this.lastMatch = this.moved = t
    this.progress = 0
    this.turn = this.offset.angle
    this.previous = hands[0].angle
    this.samples =
      mode === 'size'
        ? [this.offset.factor, this.offset.factor]
        : mode === 'rotate'
          ? [this.turn, this.turn]
          : []
    if (layout && direct) {
      this.stepHold.reset()
      this.level = 0
      this.samples = [hands[0].y, hands[0].y]
      this.adjustLayout(hands[0].y, step, t)
      return
    }
    this.hint = layout
      ? 'Измени расстояние между пальцами'
      : mode === 'move'
        ? this.fine
          ? 'Точная настройка. Сдвиг в 4 раза меньше'
          : 'Двигай кисть. Отпусти щипок для проверки'
        : 'Измени положение и отпусти щипок'
  }
  // Одна отметка — 8,5% высоты кадра. Положение костяшки среднего пальца
  // не зависит от того, насколько широко раздвинуты кончики пальцев.
  private adjustLayout(y: number, step: number, t: number) {
    const position = (this.start[0].y - y) / 0.085
    const offset = position - this.level
    const next = Math.abs(offset) >= 0.7 ? Math.round(position) : this.level
    if (this.stepHold.check(next !== this.level ? String(next) : '', t, 110)) {
      this.level = next
    }
    this.change.delta = this.offset.delta + this.level * step
    this.dial = position
    this.progress = this.stepHold.progress
    this.hint = `Вверх +${step} px · Вниз −${step} px. Раскрой ладонь, чтобы сохранить`
  }
  private reviewHint(mode: Mode) {
    if (this.confirmed) return 'Жест принят. Нажми «Применить»'
    return mode === 'move'
      ? 'Держи руку в кадре. Повтори щипок для точной настройки или нажми «Применить»'
      : 'Сожми кулак или нажми «Применить»'
  }
  private review(mode: Mode) {
    this.phase = 'review'
    this.regripAt = this.palmExit = undefined
    this.palmArmed = mode !== 'move'
    this.confirm = ''
    this.progress = 0
    this.hint = this.reviewHint(mode)
  }
  private move(hand: Hand, width: number, height: number, step: number) {
    this.motion.push(hand)
    if (this.motion.length > 3) this.motion.shift()
    // Медиана убирает рывок кончиков в момент отпускания. Небольшое
    // дрожание вокруг уже показанной позиции не меняет ни одну из осей.
    const axis = (key: 'x' | 'y', size: number, tolerance: number) => {
      const values = this.motion.map((p) => p[key]).sort((a, b) => a - b)
      const value = values.length === 3 ? values[1] : hand[key]
      // После сдвига сглаживание догоняет руку малыми шагами. Учитываем
      // остаток, только если три свежих измерения почти совпали.
      const settled =
        this.position[key] !== this.start[0][key] &&
        values.length === 3 &&
        values[2] - values[0] < tolerance / 4
      if (Math.abs(value - this.position[key]) > tolerance || settled) this.position[key] = value
      const scale = this.fine ? size / 4 : size
      return Math.round(((this.position[key] - this.start[0][key]) * scale) / step) * step
    }
    this.change.dx = this.offset.dx + axis('x', width, 0.0025)
    this.change.dy = this.offset.dy + axis('y', height, 0.0045)
  }
  update(
    { hands, time: t }: Frame,
    mode: Mode,
    step: number,
    width: number,
    height: number,
    objectWidth = 1,
    direct = false,
  ): Result {
    if (!hands.length || !this.hasHands(hands)) {
      this.lost()
      return 'lost'
    }
    if (this.start.length) hands = this.start.map((h) => hands.find((current) => current.id === h.id)!)
    else if (mode === 'move' && this.phase === 'idle' && hands.length > 1) {
      const gripping = hands.filter((h) => h.pose === 'pinch')
      if (gripping.length !== 1) {
        this.hint = 'Сделай щипок одной рукой'
        return
      }
      hands = gripping
    }
    if (this.phase === 'idle') this.hint = ''
    const hand = hands[0]
    const pose = hand.pose
    this.lastPose = pose
    if (this.phase === 'wait') {
      if (pose === this.held || pose === 'fist') {
        this.idleAt = 0
      } else if (!this.idleAt) this.idleAt = t
      else if (t - this.idleAt >= 300) {
        this.reset()
        return
      }
      this.hint = 'Отпусти жест на 0,3 с'
      return
    }
    const two = mode === 'size'
    const layout = mode === 'gap' || mode === 'padding' || mode === 'radius'
    const required = layout ? 'two' : mode === 'copy' ? 'thumb' : 'pinch'
    const match = hands.length === (two ? 2 : 1) && hands.every((h) => h.pose === required)
    if (this.frozen) {
      // Потеря руки запрещает и применение, и движение. Отсчитываем
      // новый захват, не прибавляя перемещение за пропущенные кадры.
      if (this.phase !== 'review' && (!match || (two && distance(hands) < 0.08))) {
        this.lost()
        this.hint = prompts[mode]
        return 'lost'
      }
      if (layout && !direct && this.phase === 'drag') this.stableSpread = this.sample(hand.spread)
      // Время с раскрытой кистью не засчитывается в новый щипок.
      if (this.phase === 'review' && mode === 'move') {
        if (match) this.regripAt ??= t
        else this.regripAt = undefined
      }
      this.recoveringAt ??= t
      this.progress = Math.min(1, (t - this.recoveringAt) / 200)
      this.hint = 'Удерживай руку, чтобы продолжить'
      if (this.progress < 1) return
      this.frozen = false
      this.recoveringAt = undefined
      if (this.phase !== 'review') {
        this.phase = 'drag'
        this.anchor(hands, t, layout, mode, direct, step)
        return 'preview'
      }
      if (mode !== 'move' || !match) {
        this.review(mode)
        return 'preview'
      }
    }
    if (this.phase === 'review') {
      if (mode === 'move') {
        if (match) {
          this.regripAt ??= t
          this.confirm = ''
          this.confirmed = false
          this.progress = Math.min(1, (t - this.regripAt) / 200)
          this.hint = 'Удерживай щипок, чтобы продолжить'
          if (this.progress === 1) {
            this.phase = 'drag'
            this.regripAt = undefined
            this.fine = true
            this.anchor(hands, t, layout, mode, direct, step)
          }
          return 'regrip'
        }
        if (this.regripAt !== undefined) {
          this.review(mode)
          return 'preview'
        }
        // Раскрытие пальцев завершает перетаскивание. Для отмены нужна
        // отдельная открытая ладонь после выхода из позы отпускания.
        if (!this.palmArmed) {
          if (pose === 'open') {
            this.palmExit = undefined
            this.confirm = ''
            this.progress = 0
            this.hint = this.reviewHint(mode)
            return
          }
          this.palmExit ??= t
          if (t - this.palmExit >= 150) this.palmArmed = true
        }
      }
      if (pose !== 'fist' && pose !== 'open') {
        this.confirm = ''
        this.progress = 0
        this.hint = this.reviewHint(mode)
        return
      }
      this.hint =
        pose === 'open'
          ? 'Удерживай ладонь для отмены'
          : this.confirmed
            ? this.reviewHint(mode)
            : 'Удерживай кулак'
      if (this.confirm !== pose) {
        this.confirm = pose
        this.since = t
      }
      this.progress = Math.min(1, (t - this.since) / 600)
      if (this.progress === 1) {
        if (pose === 'open') return 'cancel'
        if (!this.confirmed) {
          this.confirmed = true
          this.hint = 'Жест принят. Нажми «Применить» в этом файле'
          return 'confirm'
        }
      }
      return
    }
    // В автоматическом режиме отпускание должно быть видно. Отсутствие руки,
    // кулак и неопределённая поза никогда не означают запись.
    if (direct && this.phase === 'drag' && !match) {
      if (layout) {
        this.stepHold.reset()
        this.progress = 0
        this.samples = []
      }
      // При разгибании большого пальца указательный часто распознаётся
      // первым. Копию подтверждает только явно раскрытая исходная ладонь.
      const released =
        mode === 'copy'
          ? hand.pose === 'open'
          : hands.some((h) => h.pose === 'open' || h.pose === 'point' || (!layout && h.pose === 'two'))
      if (!released || hands.some((h) => h.pose === 'other' || h.pose === 'fist')) {
        this.releaseAt = undefined
        this.hint = 'Раскрой ладонь в кадре, чтобы завершить'
        if (t - this.lastMatch >= (mode === 'copy' ? 320 : 200)) {
          this.lost()
          return 'lost'
        }
        return 'uncertain'
      }
      this.releaseAt ??= t
      this.hint = 'Отпусти жест'
      if (t - this.releaseAt < (mode === 'move' ? 160 : 100)) return 'uncertain'
      this.review(mode)
      return 'preview'
    }
    this.releaseAt = undefined
    if (!match) {
      if (this.phase === 'idle') return
      const release =
        this.phase === 'drag' &&
        !layout &&
        (mode === 'move' || hands.some((h) => h.pose !== 'pinch' && h.pose !== 'fist'))
      // Одно неверное распознавание позы не завершает щипок и не
      // обнуляет интервал. Пропущенное время не идёт в зачёт удержания.
      if (mode !== 'copy' && t - this.lastMatch < (mode === 'move' ? 200 : release ? 100 : 180)) {
        this.uncertain = true
        return 'uncertain'
      }
      if (this.phase === 'drag' && layout) {
        this.lost()
        this.hint = 'Покажи снова два пальца'
        return 'lost'
      }
      if (release) {
        this.review(mode)
        return 'preview'
      }
      this.reset()
      return 'abandon'
    }
    if (this.uncertain) {
      this.since += t - this.lastMatch
      this.moved += t - this.lastMatch
      this.uncertain = false
    }
    this.lastMatch = t
    if (this.phase === 'idle') {
      this.since = t
      this.start = hands
      this.phase = 'hold'
    }
    if (this.phase === 'hold') {
      // Сохраняем начало движения, даже если кисти начали расходиться
      // до конца удержания. Одиночный выброс отсекает медиана трёх кадров.
      if (direct && (two || layout) && this.samples.length < 3) this.sample(two ? distance(hands) : hand.y)
      if (layout && !direct) this.stableSpread = this.sample(hand.spread)
      this.hint =
        layout && direct
          ? 'Держи два пальца на месте до появления шкалы'
          : mode === 'move'
            ? 'Держи щипок на месте'
            : 'Удерживай жест'
      this.progress = Math.min(1, (t - this.since) / (mode === 'copy' ? 500 : 200))
      if (this.progress < 1) return
      if (two && distance(hands) < 0.08) {
        this.reset()
        return
      }
      this.phase = 'drag'
      const origin =
        direct && (two || layout) && this.samples.length === 3
          ? [...this.samples].sort((a, b) => a - b)[1]
          : undefined
      this.anchor(hands, t, layout, mode, direct, step)
      if (origin !== undefined) {
        if (two && origin >= 0.08) this.sizeOrigin = origin
        if (layout) this.start = [{ ...hand, y: origin }]
      }
      if (mode === 'copy' && !direct) this.review(mode)
      return 'capture'
    }
    const base = this.start[0]
    if (layout) {
      if (direct) {
        this.adjustLayout(this.sample(hand.y), step, t)
        return 'preview'
      }
      const spread = this.sample(hand.spread)
      const delta =
        spreadSteps(spread - base.spread + (0.12 * this.offset.delta) / step, this.change.delta / step) * step
      if (this.change.delta !== delta || Math.abs(spread - this.stableSpread) > 0.035) {
        this.change.delta = delta
        this.moved = t
        this.stableSpread = spread
      }
      this.hint = delta ? 'Замри на полсекунды' : 'Измени расстояние между пальцами'
      this.progress = delta ? Math.min(1, (t - this.moved) / 450) : 0
      if (this.progress === 1) this.review(mode)
    } else if (mode === 'move') {
      this.move(hand, width, height, step)
    } else if (mode === 'rotate') {
      this.turn += angleDelta(hand.angle - this.previous)
      this.previous = hand.angle
      const turn = direct ? this.sample(this.turn) : this.turn
      if (!direct || Math.abs(turn - this.change.angle) >= 1.25)
        this.change.angle = Math.round(turn / step) * step
    } else if (two) {
      const ratio = (this.offset.factor * distance(hands)) / this.sizeOrigin
      const factor = direct ? this.sample(ratio) : ratio
      if (!direct || Math.abs(factor - this.change.factor) >= Math.min(0.009, 2 / objectWidth))
        this.change.factor = 1 + (Math.round(((factor - 1) * objectWidth) / step) * step) / objectWidth
    }
    return 'preview'
  }
}
