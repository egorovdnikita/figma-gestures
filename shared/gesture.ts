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
  move: 'Сведи большой и указательный пальцы',
  size: 'Сделай щипок обеими руками',
  rotate: 'Сделай щипок и поверни кисть',
  copy: 'Подними большой палец на 0,5 с',
  gap: 'Покажи указательный и средний пальцы',
  padding: 'Покажи указательный и средний пальцы',
  radius: 'Покажи указательный и средний пальцы',
}
type Result = 'lost' | 'cancel' | 'capture' | 'preview' | 'confirm' | 'abandon' | undefined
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
  reset(wait = false) {
    this.phase = wait ? 'wait' : 'idle'
    this.progress = 0
    this.start = []
    this.change = initial()
    this.confirm = ''
    this.confirmed = false
    this.hint = ''
    this.idleAt = 0
    this.frozen = false
    this.held = this.lastPose
  }
  lost() {
    this.confirm = ''
    this.progress = 0
    this.idleAt = 0
    if (this.phase === 'hold') this.reset()
    if (this.phase === 'drag' || this.phase === 'review') this.frozen = true
  }
  private review() {
    this.phase = 'review'
    this.progress = 0
    this.hint = 'Кулак — подтвердить, ладонь — отменить'
  }
  update(
    { hands, time: t }: Frame,
    mode: Mode,
    step: number,
    width: number,
    height: number,
    objectWidth = 1,
  ): Result {
    const hand = hands[0]
    if (!hand) {
      this.lost()
      return 'lost'
    }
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
    if (this.frozen) {
      this.reset()
      return 'abandon'
    }
    if (this.start.some((h, i) => hands[i]?.id !== h.id)) {
      this.lost()
      return 'lost'
    }
    if (this.phase === 'review') {
      if (pose !== 'fist' && pose !== 'open') {
        this.confirm = ''
        this.progress = 0
        return
      }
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
    const two = mode === 'size'
    const layout = mode === 'gap' || mode === 'padding' || mode === 'radius'
    const required = layout ? 'two' : mode === 'copy' ? 'thumb' : 'pinch'
    const match = hands.length === (two ? 2 : 1) && hands.every((h) => h.pose === required)
    if (!match) {
      if (
        this.phase === 'drag' &&
        !layout &&
        hands.length === this.start.length &&
        hands.some((h) => h.pose !== 'pinch' && h.pose !== 'fist')
      ) {
        this.review()
        return 'preview'
      }
      if (this.phase !== 'idle') {
        this.reset()
        return 'abandon'
      }
      return
    }
    if (this.phase === 'idle') {
      this.since = t
      this.start = hands
      this.phase = 'hold'
    }
    if (this.phase === 'hold') {
      this.hint = 'Удерживай жест'
      this.progress = Math.min(1, (t - this.since) / (mode === 'copy' ? 500 : 200))
      if (this.progress < 1) return
      if (two && distance(hands) < 0.08) {
        this.reset()
        return
      }
      this.phase = 'drag'
      this.start = hands
      this.progress = 0
      this.moved = t
      this.turn = 0
      this.previous = hand.angle
      this.stableSpread = hand.spread
      this.hint = layout ? 'Измени расстояние между пальцами' : 'Измени положение и отпусти щипок'
      if (mode === 'copy') this.review()
      return 'capture'
    }
    const base = this.start[0]
    if (layout) {
      const delta = spreadSteps(hand.spread - base.spread, this.change.delta / step) * step
      if (this.change.delta !== delta || Math.abs(hand.spread - this.stableSpread) > 0.024) {
        this.change.delta = delta
        this.moved = t
        this.stableSpread = hand.spread
      }
      if (delta && t - this.moved >= 450) this.review()
    } else if (mode === 'move') {
      this.change.dx = Math.round(((hand.x - base.x) * width) / step) * step
      this.change.dy = Math.round(((hand.y - base.y) * height) / step) * step
    } else if (mode === 'rotate') {
      this.turn += angleDelta(hand.angle - this.previous)
      this.previous = hand.angle
      this.change.angle = Math.round(this.turn / step) * step
    } else if (two) {
      const ratio = distance(hands) / distance(this.start)
      this.change.factor = 1 + (Math.round(((ratio - 1) * objectWidth) / step) * step) / objectWidth
    }
    return 'preview'
  }
}
