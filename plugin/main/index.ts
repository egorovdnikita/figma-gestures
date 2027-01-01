import { receiver, encode, validRange, validCredential } from '../../shared/protocol'
import {
  edgeGraceMs,
  occlusionGraceMs,
  type State,
  type Command,
  type Frame,
  type Mode,
  type Hand,
} from '../../shared/types'
import { defaultSteps, Hold, toolFor } from '../../shared/handsFree'
import { Gesture, prompts } from '../../shared/gesture'
import {
  inspect,
  moveCandidate,
  liveMove,
  apply,
  capture,
  preview,
  isCurrent,
  type Snapshot,
} from './document'
import { Canvas } from './canvas'
import { aimViewport } from './aim'
import { PaletteGesture, type Choice } from './palette'
import { perform, frameContents } from './commands'
import { toPage } from './canvas'
import { destination, reparent, dropTarget } from './nesting'
import { controls, nearest, HandleDrag, type Handle, labels } from './handles'
import { workshop, checkVoice } from './workshop'
import { parseVoice } from '../../shared/intent'

import { layout, launchSize } from './surfaces'
figma.showUI(__html__, { ...launchSize, themeColors: true })
const read = receiver('main'),
  gesture = new Gesture(),
  canvas = new Canvas()
const state: State = {
  type: 'state',
  active: false,
  ready: false,
  tracking: false,
  mode: 'gap',
  step: 4,
  axis: 'all',
  target: inspect('gap', 'all'),
  progress: 0,
  hint: '',
}
const names: Record<Mode, string> = {
  gap: 'Интервал',
  radius: 'Радиус',
  padding: 'Отступы',
  copy: 'Копия создана',
  move: 'Положение',
  rotate: 'Поворот',
  size: 'Размер',
  browse: 'Обзор',
  select: 'Выбор',
}
let snap: Snapshot | undefined,
  seq = 0,
  approval = 0,
  selectionVersion = 0,
  last = 0,
  busy = false,
  zoom = 0,
  started = 0,
  noticeUntil = 0

let session: 'offline' | 'waiting' | 'paired' | 'ready' = 'offline'
let fatal = false,
  uiLoaded = false
const cameraKey = 'camera-local-v1'
let requestedCamera = false
const rangeKey = 'pinch-range-v1'
// Камера и управление не зависят от доступности локальных настроек.
if (figma.clientStorage) {
  void figma.clientStorage
    .getAsync(rangeKey)
    .then((value) => {
      if (!state.range && validRange(value)) {
        state.range = value
        if (!state.active) render()
      }
    })
    .catch(() => {})
}
const isCanvas = () => state.mode === 'browse' || state.mode === 'select'
function notice(message?: string, ms = 3000) {
  state.notice = message
  noticeUntil = Date.now() + ms
}
const actionHold = new Hold()
const menuHold = new Hold()
let palette: PaletteGesture | undefined
let confirmingHand: number | undefined
let contents: { parent: string; inside: ReturnType<typeof frameContents> } | undefined
let ownSelection: string | undefined
const emptyAfterFocus = new Hold()
let autoHint = ''
let voiceStart = 0,
  voicePalm = false
let lastCommand = ''
let pointedAt = 0
const pointerSamples: Hand[] = []
let pairedAt = 0

let hovered: Handle | undefined, direct: HandleDrag | undefined
let gripLast = 0,
  gripView = ''
let gripAt = 0,
  gripId = 0
let adding = false
function forgetPoint() {
  hovered = undefined
  gripAt = gripLast = 0
  gripView = ''
}
function gripContext() {
  const { bounds: b, zoom } = figma.viewport
  return [figma.currentPage.selection[0]?.id, zoom, b.x, b.y, b.width, b.height].join('/')
}
function sameHandle(a: Handle, b: Handle) {
  return a.kind === b.kind && a.x === b.x && a.y === b.y
}
function aimHandle(m: Frame) {
  const h = m.hands[0]
  if (h.pose !== 'point' || adding) return
  const view = gripContext()
  const points = controls()
  const p = toPage(figma.viewport.bounds, h)
  const previous = gripId === h.id && gripView === view ? hovered : undefined
  const handle = nearest(points, p, previous)
  if (previous && handle && sameHandle(previous, handle)) {
    gripLast = m.time
  } else if (
    previous &&
    !handle &&
    gripLast > gripAt &&
    m.time - gripLast <= 180 &&
    points.some((r) => sameHandle(r, previous)) &&
    Math.hypot(previous.x - p.x, previous.y - p.y) * figma.viewport.zoom <= 100
  ) {
    // Короткий уход кончика при сгибании. Этот запас не продлевается
    // новыми промахами и не даёт захватить ручку другой кистью.
    return previous
  } else {
    hovered = handle
    gripId = h.id
    gripView = view
    gripAt = gripLast = m.time
  }
  return hovered
}
function beginDirect(handle: Handle, h: Hand, time: number) {
  clear()
  state.mode = handle.mode
  state.axis = 'all'
  state.step = 1
  refresh()
  if (state.target.reason) {
    lastCommand = 'pick'
    return
  }
  snap = capture(handle.mode, 'all')
  zoom = figma.viewport.zoom
  if (handle.mode === 'move') moving = liveMove(snap)
  direct = new HandleDrag(handle, h)
  gesture.start = [h]
  gesture.phase = 'drag'
  gesture.hint = 'Веди кисть. Раскрой ладонь для записи'
  state.target = snap.target
  state.preview = preview(snap, gesture.change)
  last = time
  notice()
}
function dragHandle(m: Frame) {
  if (!direct || !snap) return
  const h = m.hands.find((h) => h.id === gesture.start[0].id)
  if (!h) {
    lose()
    return
  }
  const kind = direct.update(h, m.time)
  if (kind === 'lost') {
    lose()
    return
  }
  if (kind === 'wait') {
    if (!edgeUntil && h.pose !== 'open' && m.time - last >= 200) {
      direct.lost()
      edgeUntil = m.time + occlusionGraceMs
    }
    if (edgeUntil) state.tracking = false
    return
  }
  last = m.time
  edgeUntil = 0
  gesture.change = direct.change
  const next = (state.preview = preview(snap, gesture.change))
  if (moving && next.box) moving.update(next.box)
  if (kind !== 'finish') return
  if (moving) {
    moving.finish(reparent)
    moving = undefined
    clear()
    canvas.invalidate()
    refresh()
    notice('Положение сохранено', 900)
  } else if (!next.changed) {
    clear()
    refresh()
  } else {
    gesture.phase = 'review'
    state.tx = ++approval
    void confirm(state.tx, true).catch(fail)
  }
}
let edgeUntil = 0
let zoomPair: number[] = []
let browsing: number[] = []
let moving: ReturnType<typeof liveMove> | undefined
let fineUntil = 0,
  fine = false
function clear(wait = false) {
  direct = undefined
  forgetPoint()
  adding = false
  state.listening = undefined
  contents = undefined
  palette = undefined
  menuHold.reset()
  state.palette = undefined
  edgeUntil = 0
  zoomPair = []
  browsing = []
  pointerSamples.length = 0
  actionHold.reset()
  autoHint = ''
  pointedAt = 0
  const current = moving
  moving = undefined
  current?.cancel()
  fineUntil = 0
  fine = false
  gesture.reset(wait)
  canvas.reset()
  snap = undefined
  state.tx = undefined
  state.preview = undefined
}
let shortcut: { key: string; token: number } | undefined
let actionNumber = 0
function updateMoveAction() {
  const candidate =
    state.ready && !state.handsFree && !busy && !snap && (state.mode !== 'move' || state.target.reason)
      ? moveCandidate()
      : undefined
  if (!candidate || (state.mode === 'move' && candidate.node.id === candidate.source)) {
    state.moveAction = shortcut = undefined
    return
  }
  const { node, source } = candidate
  const key = JSON.stringify([
    figma.currentPage.id,
    selectionVersion,
    state.mode,
    source,
    node.id,
    node.name,
    state.active,
  ])
  if (shortcut?.key !== key) shortcut = { key, token: ++actionNumber }
  state.moveAction = { token: shortcut.token, name: node.name, parent: node.id !== source }
  return node
}
function render() {
  if (!uiLoaded) return
  updateMoveAction()
  if (state.mode === 'select' || palette?.view.phase === 'place' || palette?.view.phase === 'drag')
    canvas.sync()
  state.map = state.mode === 'select' ? canvas.map : undefined
  state.hint = autoHint || (isCanvas() ? canvas.hint : gesture.hint) || prompts[state.mode]
  state.edgeRemaining = edgeUntil ? Math.min(edgeGraceMs, Math.max(0, edgeUntil - Date.now())) : undefined
  state.dial = state.tracking && !autoHint && gesture.phase === 'drag' ? gesture.dial : undefined
  state.progress = autoHint ? actionHold.progress : isCanvas() ? canvas.progress : gesture.progress
  if (palette) {
    state.palette = palette.view
    state.map = canvas.map
    state.progress = palette.view.progress
    state.hint = palette.view.hint
  } else if (menuHold.progress) {
    state.progress = menuHold.progress
    state.hint = 'Удержи ладонь и указательный палец для меню'
  }
  if (state.map) state.map.viewport = !autoHint && !lastCommand ? aimViewport(state) : undefined
  state.handles = undefined
  state.handle = undefined
  state.drop = undefined
  state.enclosed = undefined
  state.hasSelection = figma.currentPage.selection.length > 0
  state.adding = adding || undefined
  if (state.active && state.handsFree) {
    if (!palette && state.mode === 'select' && !adding && !state.listening) {
      state.handles = controls().map((h) => [h.x, h.y, h.kind])
      state.handle = hovered?.kind
    }
    if (direct) state.handle = direct.handle.kind
    const v = palette?.view,
      b = v?.draft
    const pos = b
      ? { x: b.x + b.width / 2, y: b.y + b.height / 2 }
      : v?.phase === 'place' && v.cursor
        ? toPage(palette!.bounds, v.cursor)
        : undefined
    const dest = pos
      ? destination(canvas.layers, pos, undefined, v?.tool === 'frame' ? b : undefined)
      : moving && state.preview?.changed
        ? dropTarget(figma.currentPage.selection[0])
        : undefined
    if (v?.tool === 'frame' && v.phase === 'drag' && b) {
      const parent = dest?.parent ?? figma.currentPage
      if (contents?.parent !== parent.id) contents = { parent: parent.id, inside: frameContents(parent) }
      state.enclosed = contents.inside(b).length
    } else contents = undefined
    if (dest) state.drop = { name: dest.parent.name, box: dest.box, line: dest.line }
  }
  layout(state)
  figma.ui.postMessage(encode(++seq, state))
}
function stop() {
  clear()
  emptyAfterFocus.reset()
  state.handsFree = false
  lastCommand = ''
  pairedAt = 0
  state.active = false
  state.tracking = false
  state.frameTime = undefined
  last = 0
}
function refresh() {
  const [node] = figma.currentPage.selection
  state.radiusOnly =
    figma.currentPage.selection.length === 1 &&
    (node.type === 'RECTANGLE' || (node.type === 'FRAME' && node.layoutMode === 'NONE'))
  state.target = inspect(state.mode, state.axis)
  if (state.mode === 'browse') state.target.value = Math.round(figma.viewport.zoom * 100) + '%'
  if (state.target.reason && state.active && !state.handsFree) stop()
}
function interrupt(message?: string) {
  const hadDraft = !!snap
  clear(!!moving)
  refresh()
  if (!fatal) notice(hadDraft ? message : undefined)
  render()
}
function fail(e: unknown) {
  stop()
  fatal ||= !!(e as { fatal?: boolean })?.fatal
  notice(e instanceof Error ? e.message : 'Операция недоступна. Проверь выделение', fatal ? Infinity : 4500)
  if (fatal) {
    figma.notify(state.notice!, { error: true, timeout: 12000 })
    figma.closePlugin(state.notice)
    return
  }
  render()
}
function lose(resetGesture = true) {
  if (hovered) lastCommand = 'aimLost'
  else if (state.handsFree && pointedAt && !snap) lastCommand = 'pointLost'
  forgetPoint()
  direct?.lost()
  menuHold.reset()
  palette?.interrupt(Date.now())
  pointerSamples.length = 0
  actionHold.reset()
  autoHint = ''
  pointedAt = 0
  if (resetGesture) gesture.lost()
  canvas.reset()
  state.tracking = false
  state.tx = undefined
}
function expire() {
  const now = Date.now()
  // Только непрерывные свежие кадры с камеры разрешают держать правку
  // у границы. Таймеры пропавшего потока и подтверждения не меняются.
  if (edgeUntil && now < edgeUntil && state.frameTime && now - state.frameTime <= 200) return false
  if (palette && last && now - last > (palette.view.tool === 'voice' ? 8000 : 2500)) {
    closeMenu('Меню закрыто. Покажи ладонь')
    return true
  }
  if (last && !state.listening && !palette && (now - last > 500 || (edgeUntil && now >= edgeUntil))) {
    const hadDraft = !!snap
    lose()
    clear()
    last = 0
    if (hadDraft) {
      if (state.handsFree) lastCommand = 'lost'
      refresh()
      notice('Рука потеряна. Повтори жест')
    }
    return true
  }
  return false
}
function route(m: Frame): Frame | undefined {
  const { hands, time } = m
  const [h] = hands
  autoHint = ''
  // После сорванного захвата нельзя трактовать тот же щипок как
  // самостоятельное перемещение выделенного слоя.
  if (hovered && time - gripLast > 350) {
    forgetPoint()
    canvas.reset()
    lastCommand = 'aimLost'
  }
  if (!snap && state.mode === 'select' && pointedAt && time - pointedAt > 350 && !hovered && !adding) {
    pointedAt = 0
    canvas.reset()
    lastCommand = 'pointLost'
  }
  if (lastCommand === 'aimLost' || lastCommand === 'pointLost') {
    if (hands.length === 1 && (h.pose === 'other' || h.pose === 'pinch')) {
      autoHint = lastCommand === 'aimLost' ? 'Укажи на ручку заново' : 'Укажи на слой заново'
      return
    }
    lastCommand = ''
  }
  // Жест, который уже был зажат при возвращении в окно, не начинает правку.
  if (lastCommand === 'wake') {
    if (!hands.every((x) => x.pose === 'open' || x.pose === 'point')) {
      autoHint = 'Раскрой ладонь перед новым жестом'
      return
    }
    lastCommand = ''
  }
  if (hands.length === 2) pairedAt = time
  const ids = hands.map((x) => x.id).join(',')
  const fist = hands.length === 1 && h.pose === 'fist'
  const parent = !snap && hands.length === 2 && hands.every((x) => x.pose === 'point')
  if (hands.length === 1 && actionHold.bridgeFist(h, time)) {
    autoHint = snap ? 'Удержи кулак, чтобы отменить' : 'Удержи кулак для паузы'
    return
  }
  if (fist || parent) {
    forgetPoint()
    const command = fist ? 'pause' : 'parent'
    if (!snap) last = time
    if (lastCommand === command) return
    autoHint = fist ? 'Удержи кулак для паузы' : 'Удержи оба пальца для выбора родителя'
    if (fist && snap && !gesture.start.some((s) => s.id === h.id)) {
      lose()
      return
    }
    if (fist && snap) {
      gesture.interruptRelease()
      direct?.lost()
    }
    if (snap) autoHint = 'Удержи кулак, чтобы отменить'
    if (actionHold.check((fist ? 'fist' : command) + ids, time, fist && snap ? 320 : 700)) {
      if (fist && snap) {
        closeMenu('Изменение отменено')
        return
      }
      if (fist) {
        stop()
        refresh()
        notice('Пауза. Покажи ладонь для старта')
      } else {
        clear()
        canvas.parent()
        ownSelection = figma.currentPage.selection.map((n) => n.id).join(',')
        refresh()
        notice('Выбран ' + (figma.currentPage.selection[0]?.name || 'слой'))
        lastCommand = command
      }
    }
    return
  }
  if (direct) {
    dragHandle(m)
    return
  }
  if (adding && !(hands.length === 1 && h.pose === 'point')) {
    last = time
    if (hands.length === 1 && h.pose === 'pinch' && pointedAt && time - pointedAt <= 350) {
      const result = canvas.select(m, undefined, true)
      if (result === 'added') {
        ownSelection = figma.currentPage.selection.map((n) => n.id).join(',')
        refresh()
      } else if (result === 'differentParent') notice('Нужны слои одного родителя')
    }
    if (hands.length !== 1 || h.pose !== 'other') pointedAt = 0
    if (hands.length === 1 && actionHold.check(h.pose === 'open' ? 'finish' + h.id : '', time, 350)) {
      adding = false
      clear()
      state.mode = 'browse'
      refresh()
      notice('Выбрано слоёв · ' + figma.currentPage.selection.length)
    }
    return
  }
  if (lastCommand === 'lost') {
    if (!actionHold.check(hands.every((x) => x.pose === 'open') ? 'return' + ids : '', time, 200)) {
      autoHint = 'Раскрой ладонь для нового захвата'
      return
    }
  }
  if (
    (lastCommand === 'pick' || lastCommand === 'release') &&
    hands.some((x) => x.pose === 'pinch' || x.pose === 'other')
  ) {
    autoHint = lastCommand === 'pick' ? 'Отпусти щипок. Следующий двигает слой' : 'Отпусти второй щипок'
    return
  }
  const mode = toolFor(hands, state.radiusOnly)
  if (!snap && mode === 'move' && (lastCommand === 'partial' || time - pairedAt < 200)) {
    // При потере второй кисти во время захвата не превращаем тот же
    // непрерывный щипок в перенос, даже если рука пропала надолго.
    lastCommand = 'partial'
    gesture.reset()
    autoHint = 'Верни второй щипок или раскрой ладонь'
    return
  }
  lastCommand = ''
  // Vision может распознать второй щипок позже первого. Пока захват
  // формируется, замораживаем перенос и ждём устойчивой пары с исходной кистью.
  if (
    snap &&
    !direct &&
    mode === 'size' &&
    (state.mode === 'move' || state.mode === 'rotate') &&
    gesture.canJoin(m) &&
    Math.hypot(gesture.change.dx, gesture.change.dy) * figma.viewport.zoom <= 12 &&
    Math.abs(gesture.change.angle) <= 4
  ) {
    gesture.interruptRelease()
    if (!actionHold.check('size' + ids, time, 100)) {
      autoHint = 'Вижу два щипка. Удержи для размера'
      return
    }
    if (!(moving ? moving.current() : isCurrent(snap))) {
      interrupt('Объект изменился. Начни жест заново')
      return
    }
    // clear возвращает исходную позицию без commitUndo. Размер пройдёт
    // штатную проверку цели и захватится по свежим точкам обеих рук.
    clear()
  }
  actionHold.reset()
  if (snap) return m
  if (state.mode === 'size' && (mode === 'move' || mode === 'rotate')) {
    gesture.reset()
    autoHint = 'Верни второй щипок или раскрой ладонь'
    return
  }
  if (mode === 'select') pointedAt = time
  else pointerSamples.length = 0
  if (state.mode === 'select' && pointedAt && time - pointedAt <= 350 && mode === 'move') {
    // Щипок после указания предназначен только для выбора. Пустое попадание
    // не должно сдвигать предыдущую цель.
    if (
      hovered &&
      gripId === h.id &&
      time - gripLast <= 350 &&
      gripView === gripContext() &&
      controls().some((r) => sameHandle(r, hovered!))
    ) {
      beginDirect(hovered, h, time)
      return
    }
    if (!hovered) canvas.select(m)
    forgetPoint()
    pointedAt = 0
    lastCommand = 'pick'
    refresh()
    return
  }
  if (!mode) {
    if (gesture.phase === 'hold') gesture.reset()
    if (isCanvas() && time - pointedAt > 350) canvas.reset()
    return
  }
  if (
    mode !== state.mode &&
    !(gesture.phase === 'hold' && h.pose === 'two' && ['gap', 'padding', 'radius'].includes(state.mode))
  ) {
    const correction = mode === 'browse' || mode === 'move' ? fineUntil : 0
    clear()
    fineUntil = correction
    if (mode !== 'browse') notice()
    state.mode = mode
    if (mode === 'select') pointedAt = time
    state.step = defaultSteps[mode]
    state.axis = 'all'
    refresh()
  }
  if (state.target.reason) {
    autoHint = state.target.reason
    return
  }
  if (mode === 'rotate') return { ...m, hands: hands.filter((x) => x.pose === 'pinch') }
  if (mode === 'select') {
    // В момент сведения пальцев указатель может на один кадр уйти на
    // соседний слой. На миниатюре и при выборе используем одну точку.
    if (pointerSamples[0]?.id !== h.id) pointerSamples.length = 0
    pointerSamples.push(h)
    if (pointerSamples.length > 3) pointerSamples.shift()
    if (pointerSamples.length === 3) {
      const median = (key: 'x' | 'y') => pointerSamples.map((p) => p[key]).sort((a, b) => a - b)[1]
      return { time, hands: [{ ...h, x: median('x'), y: median('y') }] }
    }
  }
  return m
}
function sameView(active: PaletteGesture) {
  const a = active.bounds,
    b = figma.viewport.bounds
  const epsilon = 0.5 / figma.viewport.zoom
  return (
    Math.abs(a.x - b.x) <= epsilon &&
    Math.abs(a.y - b.y) <= epsilon &&
    Math.abs(a.width - b.width) <= epsilon &&
    Math.abs(a.height - b.height) <= epsilon
  )
}
function closeMenu(message?: string) {
  clear()
  state.mode = 'browse'
  state.step = 1
  lastCommand = 'wake'
  last = 0
  canvas.invalidate()
  refresh()
  notice(message, 1800)
}
async function runChoice(menu: PaletteGesture, choice: Choice, handId: number) {
  const version = selectionVersion
  const page = figma.currentPage.id
  const valid = () =>
    palette === menu &&
    state.active &&
    state.ready &&
    state.tracking &&
    version === selectionVersion &&
    figma.currentPage.id === page &&
    sameView(menu) &&
    Date.now() - last <= 200
  const before = figma.currentPage.selection.map((n) => n.id).join(',')
  busy = true
  confirmingHand = handId
  try {
    if (!valid()) {
      closeMenu('Повтори команду')
      return
    }
    if (choice.tool === 'listen') {
      closeMenu()
      state.mode = 'select'
      voicePalm = false
      voiceStart = Date.now()
      state.listening = true
      return
    }
    if (choice.tool === 'multi') {
      closeMenu('Щипок добавит слой. Ладонь завершит выбор')
      adding = true
      state.mode = 'select'
      lastCommand = ''
      return
    }
    const extra =
      choice.intent ||
      choice.resource ||
      choice.grid ||
      choice.number !== undefined ||
      ['layout', 'alignment', 'sizing', 'repeat', 'sides'].includes(menu.view.menu)
    const message =
      choice.intent?.kind === 'rect'
        ? await perform('rect', choice.box, '', valid)
        : extra
          ? await workshop(choice.tool, choice, valid)
          : await perform(choice.tool, choice.box, choice.content, valid)
    if (palette !== menu) return
    const after = figma.currentPage.selection.map((n) => n.id).join(',')
    ownSelection = after !== before ? after : undefined
    closeMenu(message || 'Команда отменена. Повтори жест')
  } catch (error) {
    if (palette === menu) closeMenu(error instanceof Error ? error.message : 'Команда недоступна')
  } finally {
    confirmingHand = undefined
    busy = false
    render()
  }
}
function commands(m: Frame & { partial?: true; edgeIds?: number[] }) {
  if (!state.handsFree || snap) return false
  if (!palette) {
    const request =
      !adding &&
      !m.partial &&
      !m.edgeIds &&
      m.hands.length === 2 &&
      m.hands.some((h) => h.pose === 'point') &&
      m.hands.some((h) => h.pose === 'open')
    if (!request) {
      menuHold.reset()
      return false
    }
    last = m.time
    state.tracking = true
    gesture.reset()
    canvas.reset()
    pointedAt = 0
    actionHold.reset()
    if (menuHold.check(m.hands.map((h) => h.id + h.pose).join(','), m.time, 550)) {
      clear()
      notice()
      lastCommand = ''
      state.mode = 'browse'
      state.step = 1
      refresh()
      palette = new PaletteGesture({ ...figma.viewport.bounds })
    }
    return true
  }
  if (!sameView(palette)) {
    closeMenu('Холст изменился. Открой меню снова')
    return true
  }
  if (m.partial && m.hands.length === 1 && m.hands[0].pose === 'pinch' && palette.contact(m)) {
    last = m.time
    state.tracking = true
    return true
  }
  if (m.partial || !m.hands.length) {
    state.tracking = false
    palette.update({ time: m.time, hands: [] })
    if (palette.view.phase === 'drag' || palette.view.phase === 'place') last = m.time
    return true
  }
  last = m.time
  state.tracking = true
  const result = palette.update(m)
  if (result === 'cancel')
    closeMenu(palette.view.lesson?.step === 3 ? 'Получилось · выбери слой на холсте' : 'Меню закрыто')
  else if (result) void runChoice(palette, result, m.hands[0].id)
  return true
}
function frame(m: Frame & { edgeIds?: number[]; partial?: true }) {
  const age = Date.now() - m.time
  if (!state.active || busy || age > 250 || age < -50 || m.time < started || m.time <= (state.frameTime || 0))
    return
  if (state.frameTime && m.time - state.frameTime > 200) {
    edgeUntil = 0
    lose()
  }
  if (state.listening) {
    if (m.hands.length) voicePalm = m.hands.some((h) => h.pose === 'open')
    if (
      actionHold.check(
        m.hands.length === 1 && !m.partial && m.hands[0].pose === 'fist' ? 'mute' + m.hands[0].id : '',
        m.time,
        320,
      )
    ) {
      closeMenu('Прослушивание остановлено')
      return
    }
    const h = m.hands[0]
    if (m.hands.length === 1 && !m.partial && h.pose === 'point') {
      canvas.select(m)
      state.tracking = true
    } else if (canvas.map) canvas.map.pointing = false
    state.frameTime = m.time
    last = m.time
    return
  }
  expire()
  state.frameTime = m.time
  if (snap && zoom !== figma.viewport.zoom) {
    interrupt('Масштаб изменился. Повтори жест')
    return
  }
  if (canvas.map) canvas.map.pointing = false
  if (commands(m)) return
  const edgeIds = m.edgeIds
  if (edgeIds?.length) {
    if (snap && gesture.phase === 'drag' && gesture.start.some((h) => edgeIds.includes(h.id))) {
      if (!edgeUntil) edgeUntil = m.time + edgeGraceMs
      lose()
      return
    }
    // Пока вторая ладонь за краем, не превращаем масштаб в панорамирование.
    if (
      state.mode === 'browse' &&
      zoomPair.some((id) => edgeIds.includes(id)) &&
      m.hands.every((h) => h.pose === 'open' && zoomPair.includes(h.id))
    ) {
      last = m.time
      lose()
      return
    }
    if (state.handsFree && state.mode === 'select' && pointedAt && !m.hands.length) lastCommand = 'pick'
  }
  if (!m.hands.length) {
    if (state.handsFree && snap && gesture.phase === 'drag' && !edgeUntil)
      edgeUntil = m.time + occlusionGraceMs
    // Один пропуск распознавания не должен разрешить старый щипок.
    if (lastCommand === 'wake' && emptyAfterFocus.check('empty', m.time, 200)) lastCommand = ''
    lose()
    return
  }
  emptyAfterFocus.reset()
  // Частичная кисть может только вести уже захваченный инструмент.
  // Запуск, смена инструмента, отпускание и команды требуют полной кисти.
  if (m.partial) {
    const continuing =
      snap &&
      gesture.phase === 'drag' &&
      gesture.start.every((h) => m.hands.some((p) => p.id === h.id && p.pose === h.pose)) &&
      ['move', 'size', 'rotate', 'gap', 'padding', 'radius'].includes(state.mode)
    const navigating =
      state.mode === 'browse' &&
      state.tracking &&
      browsing.length === m.hands.length &&
      m.hands.every((h) => h.pose === 'open' && browsing.includes(h.id))
    if (direct) {
      // У неполной кисти разрешён только уже захваченный щипок.
      if (continuing && !edgeUntil) {
        state.tracking = true
        dragHandle(m)
      } else {
        if (!edgeUntil) edgeUntil = m.time + edgeGraceMs
        lose()
      }
      return
    }
    if (!state.handsFree || (!continuing && !navigating)) {
      if (snap && !edgeUntil) edgeUntil = m.time + edgeGraceMs
      lose()
      return
    }
    actionHold.reset()
  }
  state.tracking = true
  if (state.handsFree && !m.partial) {
    const input = route(m)
    if (!input) return
    m = input
  }
  if (isCanvas()) {
    if (state.mode === 'browse') {
      browsing = m.hands.map((h) => h.id)
      zoomPair =
        m.hands.length === 2 && m.hands.every((h) => h.pose === 'open') ? m.hands.map((h) => h.id) : []
      canvas.browse(m, figma.viewport)
      state.target.value = Math.round(figma.viewport.zoom * 100) + '%'
    } else {
      const locked = state.handsFree ? aimHandle(m) : undefined
      canvas.select(m, locked)
      if (locked) canvas.hint = labels[locked.kind] + ' · Сведи пальцы'
    }
    last = m.time
    return
  }
  const b = figma.viewport.bounds
  const scale = fine ? 0.25 : 1
  const kind = gesture.update(
    m,
    state.mode,
    state.step,
    b.width * scale,
    b.height * scale,
    snap?.target.box.width,
    !!state.handsFree,
  )
  if (edgeUntil) {
    if (kind === 'preview') edgeUntil = 0
    else {
      state.tracking = false
      state.tx = undefined
      return
    }
  }
  if (kind === 'regrip') state.tx = undefined
  if (kind === 'uncertain') return
  if (kind === 'lost') {
    if (state.handsFree && snap && gesture.phase === 'drag' && gesture.hasHands(m.hands) && !edgeUntil)
      edgeUntil = m.time + occlusionGraceMs
    lose(false)
    return
  }
  last = m.time
  if (kind === 'cancel' || kind === 'abandon') {
    clear(kind === 'cancel')
    notice(kind === 'cancel' ? 'Изменение отменено' : undefined)
    return
  }
  if (kind === 'capture') {
    snap = capture(state.mode, state.axis)
    if (state.mode === 'move') {
      moving = liveMove(snap)
      fine = m.time < fineUntil
    }
    state.target = snap.target
    zoom = figma.viewport.zoom
    notice()
  }
  if (snap && (kind === 'preview' || kind === 'capture')) {
    const next = preview(snap, gesture.change)
    state.preview = next
    if (state.handsFree && snap.values.length && next.limit && gesture.phase === 'drag') {
      // После перекрытия новый отсчёт должен начинаться с видимого значения.
      const upper =
        snap.mode === 'radius' ? Math.min(snap.target.box.width, snap.target.box.height) / 2 : Infinity
      gesture.change.delta =
        next.limit === 'min' ? -Math.min(...snap.values) : upper - Math.max(...snap.values)
      gesture.hint =
        next.limit === 'min'
          ? 'Достигнут минимум. Подними кисть или раскрой ладонь'
          : 'Достигнут максимум. Опусти кисть или раскрой ладонь'
    }
    if (state.handsFree && !moving && gesture.phase === 'drag' && !snap.values.length) {
      gesture.hint =
        state.mode === 'copy'
          ? 'Опусти большой палец и раскрой ладонь для копии'
          : state.mode === 'rotate'
            ? 'Поверни кисть. Отпусти щипок для записи'
            : next.limit === 'min'
              ? 'Меньше нельзя. Разведи кисти или раскрой ладони'
              : next.limit === 'max'
                ? 'Достигнут максимум. Сблизь кисти или раскрой ладони'
                : 'Сблизь кисти для уменьшения, разведи для увеличения. Раскрой ладони'
    }
    if (moving && next.box) {
      moving.update(next.box)
      if (gesture.phase === 'review') {
        const moved = moving.finish(state.handsFree ? reparent : undefined)
        moving = undefined
        clear()
        refresh()
        if (moved) {
          fineUntil = m.time + 2200
          notice('Перемещено. Ещё щипок для точной настройки', 1600)
        } else notice('Дождись захвата, затем двигай кисть', 900)
      } else
        gesture.hint = fine
          ? 'Точная настройка. Отпусти щипок, чтобы закончить'
          : 'Двигай кисть. Отпусти щипок, чтобы закончить'
      return
    }
    if (gesture.phase === 'review') {
      if (state.handsFree && state.mode === 'size' && m.hands.some((h) => h.pose === 'pinch')) {
        lastCommand = 'release'
      }
      // После нового захвата старый клик из очереди UI больше не действителен.
      if (next.changed) {
        state.tx = ++approval
        if (state.handsFree) {
          autoHint = 'Применяю изменение…'
          void confirm(state.tx, true).catch(fail)
        }
      } else {
        clear(!state.handsFree)
        notice('Значение не изменилось. Повтори жест', 1300)
      }
    }
  }
  // В ручном режиме кулак не даёт права на запись.
  if (kind === 'confirm') void confirm(state.tx, false)
}
async function confirm(tx: number | undefined, local: boolean) {
  if (
    !snap ||
    tx === undefined ||
    tx !== state.tx ||
    !state.preview?.changed ||
    busy ||
    !state.active ||
    !state.ready ||
    !state.tracking ||
    Date.now() - last > 200 ||
    gesture.phase !== 'review'
  )
    return
  if (!local) {
    gesture.hint = 'Жест принят. Нажми «Применить» в этом файле'
    return
  }
  const current = snap
  const version = selectionVersion
  busy = true
  state.tx = undefined
  render()
  try {
    await apply(
      current,
      { ...gesture.change },
      () =>
        snap === current &&
        selectionVersion === version &&
        state.active &&
        state.tracking &&
        Date.now() - last <= 200 &&
        figma.viewport.zoom === zoom,
    )
    clear(!state.handsFree)
    refresh()
    canvas.invalidate()
    notice(
      names[current.mode] +
        (current.mode === 'copy' ? '' : ' ' + (state.target.value ?? '')) +
        ' · Отменить в Figma ⌘Z',
    )
  } finally {
    busy = false
  }
}
async function handle(m: Command) {
  if (fatal) return
  uiLoaded = true
  switch (m.type) {
    case 'cameraGuide':
      if (!state.ready)
        figma.openExternal('https://github.com/egorovdnikita/figma-gestures/blob/main/docs/camera.md')
      return
    case 'loadCamera': {
      if (requestedCamera || session !== 'offline') return
      requestedCamera = true
      const value = await figma.clientStorage.getAsync(cameraKey).catch(() => undefined)
      // Ответ только на запрос своей панели. Ключ не входит в состояние документа и в кадры.
      if (session === 'offline')
        figma.ui.postMessage({ request: m.request, localCamera: validCredential(value) ? value : null })
      return
    }
    case 'saveCamera':
      if (requestedCamera && session === 'waiting') {
        await figma.clientStorage
          .setAsync(cameraKey, m.credential)
          .catch(() =>
            figma.notify('Figma не сохранила подключение. При следующем запуске выбери файл ещё раз.'),
          )
      }
      return
    case 'connect':
    case 'disconnect':
      session = m.type === 'connect' ? 'waiting' : 'offline'
      state.ready = false
      if (m.type === 'disconnect') layout(state, false)
      stop()
      notice()
      break
    case 'paired':
      if (session === 'waiting') session = 'paired'
      break
    case 'listen':
      if (!state.active || !state.handsFree || busy || palette || snap) return
      clear()
      state.mode = 'select'
      voicePalm = false
      voiceStart = Date.now()
      state.listening = true
      notice()
      break
    case 'mute':
      if (state.listening) closeMenu('Прослушивание остановлено')
      break
    case 'speech': {
      if (!state.listening || m.time < voiceStart) return
      if (
        !state.ready ||
        !state.active ||
        !state.handsFree ||
        busy ||
        snap ||
        palette ||
        Date.now() - m.time > 1000 ||
        m.time < started ||
        m.time > Date.now() + 50
      ) {
        closeMenu('Ответ устарел. Повтори команду')
        break
      }
      const intent = parseVoice(m.phrase)
      const point = canvas.map?.pointing ? canvas.map.pointer : undefined
      if (!intent) {
        closeMenu('Нет команды «' + m.phrase.slice(0, 30) + '»')
        break
      }
      try {
        checkVoice(intent)
      } catch (e) {
        closeMenu((e as Error).message)
        break
      }
      clear()
      state.mode = 'browse'
      refresh()
      notice()
      palette = new PaletteGesture({ ...figma.viewport.bounds })
      last = Date.now()
      if (intent.kind === 'rect') {
        const b = figma.viewport.bounds
        const x = point?.x ?? b.x + (b.width - intent.width) / 2,
          y = point?.y ?? b.y + (b.height - intent.height) / 2
        palette.voice(intent)
        palette.view.draft = { x, y, width: intent.width, height: intent.height }
      } else palette.voice(intent)
      if (voicePalm && !palette.view.grid) palette.view.suspended = true
      break
    }
    case 'calibration':
      if (session !== 'paired' || state.active) return
      state.range = m.range
      void figma.clientStorage.setAsync(rangeKey, m.range).catch(() => {
        notice('Настройка щипка доступна только в этом сеансе')
        render()
      })
      break
    case 'ready':
      if (session !== 'paired') return

      session = 'ready'
      stop()
      state.ready = true
      refresh()
      break
    case 'compact':
      layout(state, m.compact, m.windowWidth)
      return
    case 'awaitFocus':
    case 'focus':
    case 'handsFree':
      if (!state.ready || busy || state.active) return
      // handsFree без active означает временный уход из окна. Команда
      // focus не может отменить ручную паузу или оживить прежний сеанс.
      if (m.type === 'focus' && !state.handsFree) return
      clear()
      notice()
      lastCommand = m.type === 'focus' ? 'wake' : ''
      state.handsFree = true
      state.mode = 'browse'
      state.step = 1
      state.axis = 'all'
      state.active = m.type !== 'awaitFocus'
      state.frameTime = undefined
      started = Date.now()
      refresh()
      break
    case 'mode':
      state.handsFree = false
      clear()
      notice()
      state.mode = m.mode
      state.axis = m.axis
      state.step = m.step
      started = Date.now()
      refresh()
      break
    case 'moveSelection': {
      const node = updateMoveAction()
      if (!node || m.token !== shortcut?.token) {
        refresh()
        break
      }
      state.handsFree = false
      clear()
      notice()
      if (node.id !== figma.currentPage.selection[0]?.id) figma.currentPage.selection = [node]
      state.mode = 'move'
      state.axis = 'all'
      state.step = m.step
      started = Date.now()
      state.frameTime = undefined
      state.tracking = false
      last = 0
      refresh()
      state.active = !state.target.reason
      break
    }
    case 'start':
      if (!state.ready || busy || state.active) return
      refresh()
      if (!state.target.reason) {
        state.active = true
        started = Date.now()
        state.frameTime = undefined
        notice()
      }
      break
    case 'hidden':
    case 'blur':
      if (!state.active) return
      if (m.type === 'blur' && state.mode !== 'move' && !state.handsFree) return
      if (state.handsFree) {
        stop()
        state.handsFree = true
        state.mode = 'browse'
        state.step = 1
        state.axis = 'all'
        refresh()
        notice()
      } else if (state.mode === 'browse') {
        // От скрытой панели нет кадров. При возврате нужен новый захват ладони.
        lose()
        last = 0
        state.frameTime = undefined
      } else {
        stop()
        refresh()
        notice(
          m.type === 'blur' ? 'Панель потеряла фокус. Нажми «Начать»' : 'Панель была скрыта. Нажми «Начать»',
          Infinity,
        )
      }
      break
    case 'pause':
      stop()
      refresh()
      notice()
      break
    case 'cancel':
      if (state.handsFree || palette) {
        closeMenu(palette?.view.phase === 'menu' ? 'Меню закрыто' : 'Действие отменено')
        break
      }
      clear(true)
      refresh()
      notice('Изменение отменено')
      break
    case 'deselect':
    case 'parent':
      if (busy || snap || palette || state.listening || adding || !state.active) return
      if (state.handsFree) {
        const message = await perform(m.type === 'parent' ? 'parent' : 'clear', undefined, '', () => true)
        ownSelection = figma.currentPage.selection.map((n) => n.id).join(',')
        closeMenu(message)
      } else if (m.type === 'parent' && state.mode === 'select') canvas.parent()
      break
    case 'apply':
      if (state.handsFree) return
      await confirm(m.tx, true)
      break
    case 'frame':
      if (!state.active) {
        // На паузе только подтверждаем время пустого кадра для замера.
        const age = Date.now() - m.time
        if (!state.ready || m.hands.length || age > 250 || age < -50 || m.time <= (state.frameTime || 0))
          return
        state.frameTime = m.time
        break
      }
      if (busy) {
        const age = Date.now() - m.time
        if (age > 250 || age < -50 || m.time <= (state.frameTime || 0)) return
        state.frameTime = m.time
        const present =
          !m.partial &&
          !m.edgeIds?.length &&
          (palette
            ? m.hands.length === 1 && m.hands[0].id === confirmingHand && m.hands[0].pose === 'open'
            : gesture.hasHands(m.hands))
        if (m.time - last > 200 || !present) lose()
        else if (state.tracking) last = m.time
        return
      }
      frame(m)
      break
  }
  render()
}
figma.ui.onmessage = (raw) => {
  const msg = read(raw)
  if (msg) void handle(msg).catch(fail)
  else {
    stop()
    notice('Ошибка сообщения. Перезапусти плагин')
    render()
  }
}
function changed() {
  canvas.invalidate()
  if (busy) return
  if (!direct) forgetPoint()
  if (palette && (palette.view.phase === 'confirm' || palette.view.phase === 'drag')) {
    closeMenu('Макет изменился. Открой меню снова')
    render()
    return
  }
  if (snap && !(moving ? moving.current() : isCurrent(snap))) {
    interrupt('Объект изменился. Начни жест заново')
    return
  }
  if (!moving) refresh()
  render()
}
let page = figma.currentPage
page.on('nodechange', changed)
figma.on('selectionchange', () => {
  selectionVersion++
  const own = ownSelection
  ownSelection = undefined
  if (own !== undefined && figma.currentPage.selection.map((n) => n.id).join(',') === own) {
    refresh()
    render()
    return
  }
  if (!busy) {
    if (gesture.phase === 'wait' && !snap) {
      refresh()
      render()
      return
    }
    interrupt('Выделение изменилось. Начни жест заново')
  }
})
figma.on('currentpagechange', () => {
  page.off('nodechange', changed)
  page = figma.currentPage
  page.on('nodechange', changed)
  stop()
  canvas.invalidate()
  refresh()
  notice('Страница изменена. Нажми «Начать»', Infinity)
  render()
})
const timer = setInterval(() => {
  try {
    if (state.notice && Date.now() > noticeUntil) {
      notice()
      render()
    }
    if (!state.active || busy) return
    if (expire()) render()
    else if (state.tracking && state.frameTime && Date.now() - state.frameTime > 200) {
      lose()
      render()
    }
    if (snap && zoom !== figma.viewport.zoom) interrupt('Масштаб изменился. Повтори жест')
    if (state.mode === 'select' && canvas.map) {
      const b = figma.viewport.bounds,
        a = canvas.map.bounds
      if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) render()
    }
  } catch (e) {
    fail(e)
  }
}, 80)
figma.on('close', () => {
  clearInterval(timer)
  stop()
})
