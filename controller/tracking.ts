import { edgeGraceMs, occlusionGraceMs, type Hand, type PinchRange } from '../shared/types'
import { continueHand, type Continuation, type Fragment, type Visible } from './partial'
import { DrawingAnchor } from './drawing'
import { Pointing } from './pointing'
import { conflict } from './overlap'

export type Point = { x: number; y: number }
export type Detection = { side: string; score: number; points: Point[] }
export type Observed = {
  hand: Hand
  points: Point[]
  pinch: number
  pair: boolean
}
type SecondPinch = { hand: Hand; points: Point[]; enters: boolean; holds: boolean }
type Track = {
  id: number
  points: Point[]
  at: number
  pose: Hand['pose']
  edge?: Edge
  fragment?: Visible
  missed: boolean
  lastPinch?: number
}
const trackLifetime = 280
// Границы движения кончика пальца в зеркальном кадре. Панель использует
// те же размеры для подсветки рабочей области на схеме кисти.
export const pointingArea = { x: 0.26, y: 0.14, width: 0.48, height: 0.44 } as const

// Вход — точки в зеркальной системе панели. Запас у края учитывает
// размер кадра, поэтому одинаково работает для камер 4:3 и 16:9.
export type Edge = 'left' | 'right' | 'top' | 'bottom'
export function nearestEdge(points: Point[], width: number, height: number, margin = 0.11): Edge | undefined {
  let min = margin * Math.min(width, height)
  let edge: Edge | undefined
  for (const p of points) {
    const distances = [p.x * width, (1 - p.x) * width, p.y * height, (1 - p.y) * height]
    for (let i = 0; i < 4; i++)
      if (distances[i] < min) {
        min = distances[i]
        edge = (['left', 'right', 'top', 'bottom'] as const)[i]
      }
  }
  return edge
}

// После выхода за границу кисть можно вернуть ближе к центру.
// Сверяем направление возврата, масштаб и форму ладони относительно запястья.
function edgeReturn(track: Track, raw: Point[], width: number, height: number) {
  const old = track.points
  const dx = (1 - raw[0].x - old[0].x) * width,
    dy = (raw[0].y - old[0].y) * height
  const span = (p: Point[]) => Math.hypot((p[5].x - p[17].x) * width, (p[5].y - p[17].y) * height)
  const palm = span(old)
  const ratio = span(raw) / palm
  if (ratio < 0.65 || ratio > 1.55) return false
  const inward = track.edge === 'left' ? dx : track.edge === 'right' ? -dx : track.edge === 'top' ? dy : -dy
  if (inward < -palm || Math.abs(dx) > width * 0.48 || Math.abs(dy) > height * 0.48) return false
  return [5, 9, 13, 17].every(
    (i) =>
      Math.hypot((1 - raw[i].x - old[i].x) * width - dx, (raw[i].y - old[i].y) * height - dy) < palm * 0.65,
  )
}

// После разрыва проверяем запястье и костяшки по границам прежней ладони.
// Совпадения подписи Left/Right недостаточно, особенно при двух руках.
function nearbyPalm(previous: Point[], raw: Point[], width: number, height: number) {
  const distance = (p: Point, q: Point) => Math.hypot((p.x - q.x) * width, (p.y - q.y) * height)
  const span = distance(previous[5], previous[17])
  const ratio = distance(raw[5], raw[17]) / span
  if (ratio < 0.65 || ratio > 1.55) return false
  const reach = Math.min(height * 0.15, span * 0.9)
  return [0, 5, 9, 17].every((i) => distance(previous[i], { x: 1 - raw[i].x, y: raw[i].y }) < reach)
}

// При возвращении запястья сверяем четыре костяшки с последним видимым
// участком. Скачок масштаба или подмена кисти требует нового захвата.
function fromFragment(previous: Visible, raw: Point[], width: number, height: number) {
  const span = (a: Point, b: Point) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)
  const palm = span(previous[5]!, previous[17]!)
  const ratio = span(raw[5], raw[17]) / palm
  if (ratio < 0.65 || ratio > 1.55) return false
  const dx = 1 - raw[9].x - previous[9]!.x,
    dy = raw[9].y - previous[9]!.y
  if (Math.hypot(dx * width, dy * height) > Math.min(height * 0.15, palm * 0.9)) return false
  return [5, 13, 17].every(
    (i) => !previous[i] || span(previous[i], { x: 1 - raw[i].x - dx, y: raw[i].y - dy }) < 0.5 * palm,
  )
}

function clamp(x: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, x))
}

export const prompts = [
  'Покажи открытую ладонь',
  'Сведи большой и указательный пальцы',
  'Разведи большой и указательный пальцы',
  'Сведи указательный и средний пальцы. Остальные согни',
  'Разведи указательный и средний пальцы',
  'Калибровка завершена',
]

/** Вне сеанса нужны только два порога. Точки и образцы остаются в памяти. */
export class Calibration {
  stage = 0
  progress = 0
  private since = 0
  private last = -Infinity
  private id = 0
  private samples: number[] = []
  private values: number[] = []
  private preset?: PinchRange
  useRange(range: PinchRange = [0.25, 0.4]) {
    this.preset = [...range]
    this.stage = prompts.length - 1
  }
  get ready() {
    return this.stage === prompts.length - 1
  }
  get pinchRange(): PinchRange {
    if (this.preset) return this.preset
    if (this.stage < 3) return [0.25, 0.4]
    const lo = this.values[1]
    const span = this.values[2] - lo
    return [clamp(lo + span * 0.22, 0.18, 0.32), clamp(lo + span * 0.43, 0.36, 0.5)]
  }
  get spreadRange() {
    return this.ready && !this.preset ? this.values.slice(3) : null
  }
  update(observed: Observed[], at: number) {
    if (this.ready) return
    const entry = observed.length === 1 ? observed[0] : undefined
    const fits =
      entry &&
      [
        entry.hand.pose === 'open',
        entry.hand.pose === 'pinch' && entry.pinch <= 0.25,
        entry.hand.pose !== 'fist' && entry.pinch >= 0.55,
        entry.pair && entry.hand.spread < 0.4,
        entry.pair && entry.hand.spread > this.values[3] + 0.24,
      ][this.stage]
    if (!fits || !entry || at - this.last > 180 || this.id !== entry.hand.id) {
      this.samples = []
      this.progress = 0
      this.since = at
    }
    if (!fits || !entry) {
      this.last = -Infinity
      return
    }
    this.last = at
    this.id = entry.hand.id
    this.samples.push(this.stage < 3 ? entry.pinch : entry.hand.spread)
    this.progress = clamp((at - this.since) / (this.stage === 0 ? 500 : 320))
    if (this.progress === 1) {
      this.values.push(this.samples.sort((a, b) => a - b)[Math.floor(this.samples.length / 2)])
      this.stage++
      this.progress = 0
      this.last = -Infinity
    }
  }
}

/** Координаты модели — незеркальные. Отражаем один раз на входе. */
export class Tracker {
  overlap = false
  edgeIds: number[] = []
  partials: Continuation[] = []
  private pointing = new Pointing()
  private anchors = new Map<number, DrawingAnchor>()
  private nextAnchor = 1
  private drawingFrame?: { width: number; height: number; dragging: boolean }
  private previousTime = -Infinity
  private tracks = new Map<string, Track>()
  private contact?: { id: number; peer: number; since: number; last: number; frames: number }
  private next = 1
  readonly calibration = new Calibration()

  resetDrawing() {
    this.anchors.clear()
    this.drawingFrame = undefined
  }

  update(
    detections: Detection[],
    width: number,
    height: number,
    at: number,
    fragments: Fragment[] = [],
    mode: boolean | 'place' | 'drag' = false,
  ): Observed[] {
    const drawing = mode === 'drag'
    const holding = mode === true || drawing
    const shape = drawing || mode === 'place'
    const continuous = at > this.previousTime && at - this.previousTime <= 200
    this.previousTime = at
    this.edgeIds = []
    this.partials = []
    const input = [...detections, ...fragments]
    const duplicate = input.length === 2 && input[0].side === input[1].side
    if (duplicate && fragments.length) detections = []
    this.overlap = conflict(detections, width, height, at, this.tracks)
    if (fragments.length && input.length === 2) {
      const [a, b] = input.map((d) => d.points)
      const close = (p: Point, q: Point) =>
        Math.hypot((p.x - q.x) * width, (p.y - q.y) * height) < 0.2 * height
      // Если центральная костяшка уже за краем, не объявляем перекрытие
      // только из-за пропуска. Сравниваем оставшиеся видимые участки.
      const near =
        a[9] && b[9]
          ? close(a[9], b[9])
          : input.some((d) => !d.points[9] && !this.tracks.get(d.side)?.edge) ||
            a.some((p) => p && b.some((q) => q && close(p, q)))
      if (duplicate || near) this.overlap = true
    }
    if (this.overlap && (fragments.length || detections[0]?.side !== detections[1]?.side)) detections = []
    const observed: Observed[] = []
    let candidate: SecondPinch | undefined
    const active = new Map<string, Track>()
    for (const { points: raw, side, score } of detections) {
      if (
        !['Left', 'Right'].includes(side) ||
        !(score >= 0.65) ||
        raw.length !== 21 ||
        raw.some(({ x, y }) => !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) ||
        detections.filter((d) => d.side === side).length !== 1
      )
        continue

      const prior = this.tracks.get(side)
      const dt = prior ? at - prior.at : Infinity
      const returning = prior?.missed || dt > 180 || !!prior?.fragment
      const edge = continuous && !this.overlap && prior?.missed && prior.edge && dt <= edgeGraceMs
      const recovering = holding && continuous && !this.overlap && prior?.missed
      const same =
        prior &&
        dt > 0 &&
        ((edge && edgeReturn(prior, raw, width, height)) ||
          (prior.fragment &&
            (!prior.missed || recovering) &&
            dt <= (recovering ? occlusionGraceMs : 180) &&
            fromFragment(prior.fragment, raw, width, height)) ||
          (!prior.fragment &&
            dt <= (recovering ? occlusionGraceMs : trackLifetime) &&
            (returning
              ? nearbyPalm(prior.points, raw, width, height)
              : Math.hypot(prior.points[0].x - (1 - raw[0].x), prior.points[0].y - raw[0].y) < 0.18)))
      // Первый кадр после пропуска берём целиком, старую позу не дорисовываем.
      const amount = same && !returning ? 1 - Math.exp(-dt / 40) : 1
      const points = raw.map(({ x, y }, i) => ({
        x: (1 - x) * amount + (prior?.points[i].x ?? 0) * (1 - amount),
        y: y * amount + (prior?.points[i].y ?? 0) * (1 - amount),
      }))
      const dx = (a: number, b: number) => (points[a].x - points[b].x) * width
      const dy = (a: number, b: number) => (points[a].y - points[b].y) * height
      const dist = (a: number, b: number) => Math.hypot(dx(a, b), dy(a, b))
      const palm = dist(5, 17)
      if (palm < Math.max(18, height * 0.042) || palm < dist(0, 9) * 0.36) continue

      const spread = dist(8, 12) / palm
      const pinch = dist(4, 8) / palm
      // Неуверенно согнутый палец не считаем ни вытянутым, ни частью кулака.
      const tips = [8, 12, 16, 20]
      const [index, middle, ring, pinky] = tips.map(
        (tip) =>
          dist(tip, 0) > dist(tip - 2, 0) + palm * 0.12 && dist(tip, tip - 3) > dist(tip - 2, tip - 3) * 1.3,
      )
      const [iFold, mFold, rFold, pFold] = tips.map(
        (tip) => dist(tip, 0) < dist(tip - 2, 0) && dist(tip, tip - 3) < palm * 0.78,
      )
      const folded = iFold && mFold && rFold && pFold
      const thumbUp =
        dy(2, 4) > palm * 0.5 &&
        dy(3, 4) > palm * 0.18 &&
        Math.abs(dx(2, 4)) < dy(2, 4) * 0.85 &&
        dy(5, 4) > palm * 0.22 &&
        dist(4, 9) > palm * 0.8
      // Для «Интервала» кончик согнутого пальца может проецироваться чуть
      // выше его среднего сустава. Гистерезис относится только к этой позе,
      // строгие критерии кулака, открытой ладони и щипка остаются прежними.
      const holdingPair = same && prior.pose === 'two'
      const raised = (tip: number) =>
        dist(tip, 0) - dist(tip - 2, 0) > palm * (holdingPair ? 0.03 : 0.075) &&
        dist(tip, tip - 3) > dist(tip - 2, tip - 3) * (holdingPair ? 1.05 : 1.15)
      const tucked = (tip: number) =>
        dist(tip, 0) - dist(tip - 2, 0) < palm * (holdingPair ? 0.12 : 0.06) &&
        dist(tip, tip - 3) < palm * (holdingPair ? 0.95 : 0.88)
      const pair = raised(8) && raised(12) && tucked(16) && tucked(20)
      const [close, release] = this.calibration.pinchRange
      // После одного выпавшего кадра рука может вернуться уже в зоне
      // гистерезиса. Для продолжения нужны тот же ID и свежий контакт.
      const lastPinch = same ? prior.lastPinch : undefined
      const held = lastPinch !== undefined && at - lastPinch <= 160
      // Сглаженные кончики могут пересечься между двумя разомкнутыми позами.
      // Проверяем измерение только при входе, оставляя гистерезис удержания.
      const measured = (a: number, b: number) =>
        Math.hypot((raw[a].x - raw[b].x) * width, (raw[a].y - raw[b].y) * height)
      const pinching = held ? pinch <= release : pinch < close && measured(4, 8) < close * measured(5, 17)

      // Согнутый указательный при щипке и кулаке выглядит похоже.
      // В щипке его кончик выходит за край ладони вперёд либо к большому
      // пальцу. Проекции на оси кисти сохраняются при повороте и отражении.
      const forward = (dx(8, 5) * dx(9, 0) + dy(8, 5) * dy(9, 0)) / (palm * Math.max(1, dist(9, 0)))
      const outward = (dx(8, 5) * dx(5, 17) + dy(8, 5) * dy(5, 17)) / (palm * palm)
      const outside =
        dist(8, 5) > palm * (held ? 0.2 : 0.28) && (forward > 0.16 || (outward > 0.22 && forward > -0.06))
      const grip = index || (outside && (!folded || dist(4, 2) > palm * 0.33))
      const id = same ? prior.id : this.next++
      let pose: Hand['pose'] = 'other'
      if (pinching && grip) pose = 'pinch'
      else if (folded) {
        if (thumbUp && !pinching) pose = 'thumb'
        else if (!thumbUp && dist(4, 9) < palm * 0.8) pose = 'fist'
      } else if (pair) pose = 'two'
      else if (index && middle && ring && pinky && (!drawing || pinch >= 0.55)) pose = 'open'
      else if (index && mFold && rFold && pFold) pose = 'point'

      // При единичном небольшом выбросе даём следующему измерению
      // вернуться в зону удержания. Не подставляем ни жест, ни координаты.
      const jitter = held && pinch <= release + 0.08 && (pose === 'other' || (pose === 'point' && grip))
      active.set(side, {
        id,
        at,
        points,
        pose,
        edge: this.overlap
          ? undefined
          : (nearestEdge(points, width, height) ??
            nearestEdge(
              raw.map((p) => ({ x: 1 - p.x, y: p.y })),
              width,
              height,
            )),
        missed: false,
        lastPinch: pose === 'pinch' ? at : jitter ? lastPinch : undefined,
      })
      // У вытянутого пальца запястье ниже кончика. Оставляем под ним 42%
      // кадра даже у нижнего края меню, клавиатуры и миниатюры холста.
      // Масштаб щипка, ладони и координаты схемы кисти не меняются.
      const { x, y } =
        pose === 'point'
          ? {
              x: clamp((points[8].x - pointingArea.x) / pointingArea.width),
              y: clamp((points[8].y - pointingArea.y) / pointingArea.height),
            }
          : pose === 'pinch'
            ? { x: (points[4].x + points[8].x) / 2, y: (points[4].y + points[8].y) / 2 }
            : points[9]
      const angle = (Math.atan2(-dy(17, 5), dx(17, 5)) * 180) / Math.PI
      const hand: Hand = { id, pose, x, y, angle, spread: clamp(spread, 0, 10) }
      const observation = { hand, points, pinch, pair }
      observed.push(observation)
      // При повороте кисти ширина ладони в проекции уменьшается. Для
      // второй руки дополнительно сверяем длину от запястья до костяшки.
      // Одной близости пальцев недостаточно: оба кончика должны сходиться
      // вне кулака. Открытая ладонь остаётся доступной для поворота.
      if (detections.length === 2 && !folded && (pose === 'other' || pose === 'point')) {
        const span = Math.max(palm, Math.min(palm * 1.25, dist(0, 9) * 0.9))
        const limit = Math.min(0.35, (0.32 * span) / palm)
        const converging = dist(4, 8) < Math.min(dist(4, 6), dist(8, 2)) * 0.75
        const curled = forward > 0.1 && dist(8, 5) > palm * 0.2 && dist(4, 2) > palm * 0.4
        if (converging && (grip || (curled && pinch <= close))) {
          candidate = {
            hand,
            points,
            enters: pinch <= limit && measured(4, 8) / measured(5, 17) <= limit,
            holds: pinch <= Math.min(release, 0.4),
          }
        }
      }
    }
    this.checkSecondPinch(observed, candidate, at)
    this.pointing.update(input.length === 1 && !this.overlap ? observed[0] : undefined, width, height, at)
    if (continuous && !this.overlap && !duplicate && this.calibration.ready) {
      for (const { side, points } of fragments) {
        const prior = this.tracks.get(side)
        // Короткий провал у границы не требует показывать запястье заново.
        // Сам захват восстановит Gesture только после устойчивой серии.
        if (!prior || (prior.missed && !prior.edge && !drawing) || at - prior.at > 160) continue
        const next = continueHand(
          points,
          prior,
          width,
          height,
          at - prior.at,
          this.calibration.pinchRange[1],
          this.calibration.pinchRange[0],
          drawing,
        )
        if (!next) continue
        this.partials.push(next)
        active.set(side, {
          ...prior,
          missed: false,
          pose: next.hand.pose,
          fragment: next.points,
          edge: next.edge,
          at,
          lastPinch: next.hand.pose === 'pinch' ? at : undefined,
        })
      }
    }
    // Сохраняем только данные для сопоставления. Невидимую кисть в
    // observed не добавляем, срок отсчитываем от последней реальной точки.
    for (const [side, track] of this.tracks) {
      const edge = continuous && !this.overlap ? track.edge : undefined
      if (
        active.has(side) ||
        at <= track.at ||
        at - track.at >
          (edge ? edgeGraceMs : holding && continuous && !this.overlap ? occlusionGraceMs : trackLifetime)
      )
        continue
      if (duplicate && input[0].side === side) continue
      if (edge) this.edgeIds.push(track.id)
      active.set(side, { ...track, edge, missed: true })
    }
    const previous = this.drawingFrame
    if (
      !shape ||
      this.overlap ||
      !continuous ||
      previous?.width !== width ||
      previous.height !== height ||
      (previous.dragging && !drawing)
    )
      this.resetDrawing()
    if (shape && !this.overlap) {
      this.drawingFrame = { width, height, dragging: drawing }
      // При коротком пропуске оставляем опору, пока жив сам трек.
      const ids = new Set([...active.values()].map((track) => track.id))
      for (const id of this.anchors.keys()) if (!ids.has(id)) this.anchors.delete(id)
      for (const { hand, points } of [...observed, ...this.partials]) {
        let anchor = this.anchors.get(hand.id)
        if (!anchor) {
          anchor = new DrawingAnchor(this.nextAnchor++, points)
          this.anchors.set(hand.id, anchor)
        }
        hand.palm = anchor.position(points)
      }
    }
    this.tracks = active
    observed.sort((a, b) => a.hand.id - b.hand.id)
    this.calibration.update(observed, at)
    return observed
  }

  private checkSecondPinch(observed: Observed[], candidate: SecondPinch | undefined, at: number) {
    const peer = observed.find((o) => o.hand.pose === 'pinch')
    const prior = this.contact
    this.contact = undefined
    if (!candidate || !peer || observed.length !== 2 || this.overlap) return
    const { hand, points } = candidate
    const same =
      prior &&
      prior.id === hand.id &&
      prior.peer === peer.hand.id &&
      at > prior.last &&
      at - prior.last <= 120
    // Только подтверждённая непрерывная серия той же пары даёт право
    // на порог удержания. До этого контакт нужен в каждом измерении.
    const held = same && prior.frames >= 3 && prior.last - prior.since >= 80
    if (!(held ? candidate.holds : candidate.enters)) return
    const since = same ? prior.since : at
    const frames = same ? prior.frames + 1 : 1
    this.contact = { id: hand.id, peer: peer.hand.id, since, last: at, frames }
    if (frames < 3 || at - since < 80) return
    // Используем свежие кончики этой кисти. Не переносим облегчённый
    // захват в историю одиночного щипка или в калибровку.
    hand.pose = 'pinch'
    hand.x = (points[4].x + points[8].x) / 2
    hand.y = (points[4].y + points[8].y) / 2
  }
}
