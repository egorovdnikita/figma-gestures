import { desktopUI, handGeometry, installIcons } from './desktop'
import { PairStats, secondPinchHint } from '../../controller/pair'
import { Hold, defaultSteps } from '../../shared/handsFree'
import { Tracker, prompts, nearestEdge } from '../../controller/tracking'
import { handView, zoneInset } from '../../controller/visual'
import { calibrationPoses, createGuide, cueFor, guide, examples } from './guide'
import type { Sample } from '../../shared/camera'
import { modes, type Axis, type Mode, type State } from '../../shared/types'
import { connection, send, type Session, type Issue } from './connection'
import { diagram } from './diagram'
import { paletteView } from './palette'
import { menuCue, reachBox } from './feedback'
import { titles } from '../../shared/commands'
import { metrics } from './metrics'

const get = (id: string) => document.getElementById(id)!
const button = (id: string) => get(id) as HTMLButtonElement
const select = (id: string) => get(id) as HTMLSelectElement
const measure = metrics(get('status'))
const names: Record<Mode, string> = {
  browse: 'Обзор',
  select: 'Выбор',
  move: 'Перемещение',
  size: 'Размер',
  rotate: 'Поворот',
  copy: 'Копия',
  gap: 'Интервал',
  padding: 'Отступы',
  radius: 'Радиус',
}
select('mode').replaceChildren(...modes.map((id) => new Option(names[id], id)))
const steps = { ...defaultSteps }
const startHold = new Hold()
let demoMode: Mode | undefined
const showGuide = createGuide((mode) => {
  if (session.stage !== 'standby' || demoMode === mode) return
  demoMode = mode
  pairing()
})
let handCount = 0,
  lastVisible = 0
let lastSample = -Infinity
let pairs = new PairStats()
const offHold = new Hold()
function resetHands() {
  startHold.reset()
  offHold.reset()
  pairs = new PairStats()
  text('pairStats', '')
}
const types: Record<string, string> = {
  FRAME: 'Фрейм',
  RECTANGLE: 'Прямоугольник',
  TEXT: 'Текст',
  GROUP: 'Группа',
  INSTANCE: 'Экземпляр',
  COMPONENT: 'Компонент',
  COMPONENT_SET: 'Варианты',
  SECTION: 'Секция',
  VECTOR: 'Вектор',
  LINE: 'Линия',
  ELLIPSE: 'Эллипс',
  STAR: 'Звезда',
  POLYGON: 'Многоугольник',
  BOOLEAN_OPERATION: 'Булева группа',
}
let axis: Axis = 'all'
let state: State | undefined
let autoStart = true
let startOnReady = false
let gripHint = ''
let gripCount = ''
let session: Session = { stage: 'connecting' }
let compact = false

let pending: number | undefined
let controlsKey = ''
let lastTracked = -Infinity
let pressedMove: number | undefined

function text(id: string, value = '') {
  const el = get(id)
  if (el.textContent !== value) el.textContent = value
}

let panelWindowWidth = 0
function resize(small: boolean) {
  if (small === compact && (!small || panelWindowWidth === window.outerWidth)) return
  panelWindowWidth = window.outerWidth
  compact = small
  document.body.classList.toggle('compact', compact)
  const label = compact ? 'Развернуть' : 'Свернуть'
  button('compact').title = label
  button('compact').setAttribute('aria-label', label)
  send({ type: 'compact', compact, windowWidth: panelWindowWidth || undefined })
}

function status(label: string, tone = '') {
  text('statusText', label)
  get('status').dataset.tone = tone
}

const errors: Record<Issue, [string, string]> = {
  cancelled: ['Подключение отменено', 'Открой Figma и нажми «Повторить», чтобы получить новый код.'],
  expired: ['Время вышло', 'Нажми «Повторить» и сверь новый код в течение минуты.'],
  retry: ['Подожди пару секунд', 'Затем нажми «Повторить», чтобы получить новый код.'],
  offline: ['Помощник не найден', 'Установи или открой Gesture Controls Camera на Mac и нажми «Повторить».'],
  main: ['Figma не отвечает', 'Перезапусти Gestures Control в этом файле.'],
  lost: ['Связь потеряна', 'Подключи камеру заново. Управление останется на паузе.'],
  delayed: ['Связь потеряна', 'Помощник перестал отвечать. Подключи камеру заново.'],
  stalled: ['Связь потеряна', 'Нет свежих кадров с камеры. Подключи её заново.'],
  invalid: ['Связь потеряна', 'Не удалось обработать данные камеры. Подключи её заново.'],
  busy: ['Камера занята', 'Останови видео в другом приложении и повтори подключение.'],
  missing: ['Камера не найдена', 'Подключи камеру и повтори подключение.'],
  denied: [
    'Нет доступа',
    'Системные настройки → Конфиденциальность и безопасность → Камера → Gesture Controls Camera. Разреши доступ и нажми «Повторить».',
  ],
  version: ['Несовместимая версия', 'Обнови помощника и плагин из одной сборки.'],
  occupied: ['Помощник занят', 'Отключи камеру в другой панели Gestures Control.'],
  trust: ['Подключись заново', 'Нажми «Подключить» и сверь новый код в окне помощника на Mac.'],
}
let tracker = new Tracker()
const view = handView(get('hands') as HTMLCanvasElement)
const hold = get('hold') as HTMLProgressElement
function clearView() {
  lastSample = -Infinity
  handCount = 0
  lastVisible = 0
  gripCount = ''
  gripHint = ''
  delete get('camera').dataset.edge
  get('dial').hidden = true
  view.clear()
  reach.hidden = true
  get('noHand').hidden = get('hands').hidden
  text('emptyLabel', 'Покажи руку в кадре')
  text('cameraInfo', '')
}
const reach = get('reach')
let frameRatio = 0
function positionReach(width: number, height: number) {
  if (frameRatio === width / height) return
  frameRatio = width / height
  const box = reachBox(width, height)
  for (const [key, value] of Object.entries(box)) reach.style.setProperty(key, value + '%')
}
positionReach(16, 9)

function showReach(s?: State) {
  const p = s?.palette
  const keys = p?.phase === 'type'
  const tiles = p?.phase === 'menu'
  reach.hidden =
    !s?.active ||
    !handCount ||
    tracker.overlap ||
    !(p ? keys || tiles || p.phase === 'place' : s.mode === 'select')
  if (reach.hidden) return
  const cols = keys ? 7 : tiles ? 3 : 1
  const rows = keys ? 6 : cols
  reach.style.setProperty('--cols', String(cols))
  reach.style.setProperty('--rows', String(rows))
  const marker = reach.firstElementChild as HTMLElement
  const index = p?.index
  marker.hidden = index === undefined || handCount !== 1
  if (!marker.hidden && index !== undefined) {
    marker.style.transform =
      'translate(' + (index % cols) * 100 + '%, ' + Math.floor(index / cols) * 100 + '%)'
    marker.classList.toggle('armed', !!p?.armed)
  }
}

function camera() {
  const calibrating = session.stage === 'calibration'
  const ready = session.stage === 'ready' && !!state?.ready
  const live = calibrating || ready
  document.body.classList.toggle('calibrating', calibrating)
  if (live && !get('demo').hidden) text('cameraInfo', gripCount)
  get('demo').hidden = live
  get('hands').hidden = !live
  get('noHand').hidden = !live || !!handCount

  get('cameraBar').hidden = !ready || !!state?.active || !!state?.handsFree
  get('calibrate').hidden = autoStart || !!state?.active
  text('settings', autoStart ? 'Настройки' : 'К жестам')
  get('calibration').hidden = !calibrating
  const dial = get('dial')
  const level = state?.dial
  dial.hidden = !ready || !state?.active || !state.tracking || level === undefined || !handCount
  if (!dial.hidden && level !== undefined) {
    dial.classList.toggle('left', state?.mode === 'radius')
    dial.style.setProperty('--position', Math.max(0, Math.min(100, 50 - level * 10)) + '%')
  }
  showReach(ready ? state : undefined)
  const zones =
    ready &&
    !state?.palette &&
    autoStart &&
    !compact &&
    !state?.radiusOnly &&
    state?.target.type === 'FRAME' &&
    ['browse', 'gap', 'padding', 'radius'].includes(state.mode)
  get('zones').hidden = get('boundaries').hidden = !zones
  if (zones) {
    const mode = state?.active && (state.tracking || state.edgeRemaining !== undefined) ? state.mode : ''
    for (const [index, key] of ['gap', 'padding', 'radius'].entries()) {
      get('zones').children[index].classList.toggle('current', mode === key)
    }
  }
  if (document.hidden && live) clearView()
}
// Если кадры перестали приходить, не оставляем на экране последнюю успешную позу.
window.setInterval(() => {
  if (lastSample !== -Infinity && performance.now() - lastSample > 250) clearView()
}, 150)
function instruction() {
  const cal = tracker.calibration
  text('stage', 'Шаг ' + (cal.stage + 1) + ' из 5')
  text('instruction', prompts[cal.stage])
  hold.value = cal.progress
  showGuide('calibration', calibrationPoses[cal.stage] || 'open')
}
function pairing() {
  const { stage, error } = session
  const confirming = stage === 'confirm'
  const calibrating = stage === 'calibration'
  const waiting = stage === 'permission' || stage === 'request'
  const connecting = stage === 'connecting' || stage === 'ready'
  const [title, help] = error
    ? errors[error]
    : confirming
      ? ['Сверь код на Mac', 'Если код в окне Gesture Controls Camera совпадает, нажми там «Разрешить».']
      : connecting
        ? ['Ищу помощника…', '']
        : waiting
          ? [
              stage === 'permission' ? 'Разреши доступ к камере в macOS' : 'Включаю камеру…',
              'Доступ нужен только к видео.',
            ]
          : [
              'Управляй прямо на холсте',
              'Укажи на слой и сделай щипок. Чтобы открыть меню, покажи ладонь и указательный палец другой руки.',
            ]
  status(
    confirming
      ? 'Первый запуск'
      : error
        ? 'Нет связи'
        : calibrating
          ? 'Калибровка'
          : connecting
            ? 'Подключение…'
            : waiting
              ? 'Подключаю камеру'
              : 'Камера выключена',
    calibrating ? 'on' : error || waiting || confirming ? 'wait' : '',
  )
  text('pairTitle', title)
  text('pairCode', session.code ?? '')
  get('pairCode').hidden = !confirming
  text('help', help)
  get('pair').hidden = calibrating
  get('privacy').hidden = stage !== 'standby'
  document.body.classList.toggle('intro', !calibrating)
  get('quickStart').hidden = stage !== 'standby'
  get('help').hidden = stage === 'standby'
  get('automatic').hidden = !!error || waiting || calibrating
  if (!calibrating) {
    const demo = stage === 'standby' ? demoMode : undefined
    const [label, , example] = demo ? guide[demo] : (['Выбор слоя', '', 'choose'] as const)
    text('guideNote', 'Наведи на жест, чтобы увидеть пример')
    text('cameraInfo', 'Пример · ' + label)
    get('stageView').style.setProperty('--inset', '0%')
    get('boundaries').hidden = example !== 'two'
    if (demo) {
      text('pairTitle', names[demo])
      text('help', examples[demo])
    }
    showGuide('none', example, demo)
  }
  get('cameraGuide').hidden = error !== 'offline' && error !== 'version'
  text(
    'connect',
    error === 'trust'
      ? 'Подключить'
      : waiting || confirming
        ? 'Отменить'
        : calibrating
          ? 'Отключить'
          : error
            ? 'Повторить'
            : 'Включить камеру',
  )
  button('connect').disabled = connecting
  button('connect').classList.toggle('primary', !waiting && !calibrating && !confirming)
  if (calibrating) instruction()
}
let pointFrames = 0,
  focusedPoints = 0,
  aimFrames = 0,
  targetFrames = 0
function sample(s: Sample) {
  const now = performance.now()
  const allowPartial =
    state?.active &&
    state.handsFree &&
    (state.palette
      ? ['menu', 'type', 'drag', 'place'].includes(state.palette.phase)
      : state.preview || state.mode === 'browse')
  const phase = allowPartial && state?.palette?.tool !== 'text' && state?.palette?.phase
  const observations = tracker.update(
    s.detections,
    s.width,
    s.height,
    now,
    allowPartial ? s.fragments : undefined,
    phase === 'drag' || phase === 'place' ? phase : !!(state?.active && state.handsFree && state.preview),
  )
  const visible = [...observations, ...tracker.partials].sort((a, b) => a.hand.id - b.hand.id)
  const partial = tracker.partials.length > 0
  const hands = visible.map((o) => o.hand)
  handGeometry(visible, s.width / s.height, s.time)
  if (session.stage === 'ready') {
    if (hands.length === 1 && hands[0].pose === 'point') {
      pointFrames++
      if (link.inEditor() && state?.active) focusedPoints++
    }
    text(
      'pairStats',
      pairs.observe(hands, tracker.overlap, now) +
        ' · палец ' +
        pointFrames +
        ' · в фокусе ' +
        focusedPoints +
        ' · холст ' +
        aimFrames +
        ' · на слое ' +
        targetFrames +
        ' · ' +
        link.aimInfo(),
    )
  }
  const pinches = hands.filter((h) => h.pose === 'pinch').length
  if (hands.length) lastVisible = now
  if (hands.length || now - lastVisible >= 110 || tracker.overlap) handCount = hands.length
  gripCount = handCount
    ? (handCount === 1 ? '1 кисть' : '2 кисти') +
      (pinches ? ' · ' + (pinches === 1 ? '1 щипок' : '2 щипка') : '')
    : ''
  if (!document.hidden) {
    lastSample = now
    positionReach(s.width, s.height)
    const inset = zoneInset(s.width, s.height) + '%'
    if (get('stageView').style.getPropertyValue('--inset') !== inset)
      get('stageView').style.setProperty('--inset', inset)
    const edge =
      state?.active && !tracker.overlap
        ? (tracker.partials[0]?.edge ??
          observations.map((o) => nearestEdge(o.points, s.width, s.height, 0.075)).find(Boolean))
        : undefined
    if (edge) get('camera').dataset.edge = edge
    else delete get('camera').dataset.edge
    text('cameraInfo', gripCount)
    view.draw(
      visible.map((o) => o.points),
      hands,
      tracker.calibration.stage,
      now,
      s.width,
      s.height,
    )
    text(
      'emptyLabel',
      tracker.overlap
        ? 'Разведи кисти'
        : state?.handsFree && !state.active
          ? 'Жесты на паузе'
          : state?.preview
            ? 'Верни руку в кадр'
            : 'Покажи руку в кадре',
    )
    get('noHand').hidden = !!hands.length
  }
  if (session.stage === 'calibration') {
    if (!tracker.calibration.ready) {
      instruction()
      return
    }
    send({ type: 'calibration', range: tracker.calibration.pinchRange })
    link.calibrated()
    return
  }
  if (session.stage !== 'ready' || !state?.ready || document.hidden) return
  const focused = state.handsFree ? link.inEditor() : document.hasFocus()
  if (state.handsFree && !state.active && focused) {
    send({ type: 'focus' })
    return
  }
  if (state.handsFree && state.active && !focused) {
    send({ type: 'blur' })
    return
  }
  gripHint = partial
    ? ''
    : hands.length === 2 && pinches === 2
      ? 'Размер · оба щипка. Удержи 0,2 с'
      : hands.length === 2 && pinches === 1
        ? secondPinchHint(observations)
        : hands.length === 2
          ? 'Ладони — масштаб. Два щипка — размер слоя'
          : ''
  const power =
    !partial && focused && !state.preview && hands.length === 2 && hands.every((h) => h.pose === 'fist')
  if (offHold.check(power ? hands.map((h) => h.id).join(',') : '', now, 1500)) {
    link.disconnect()
    return
  }
  const palm =
    !partial && focused && autoStart && !state.active && hands.length === 1 && hands[0].pose === 'open'
  if (startHold.check(palm ? String(hands[0].id) : '', now, 450)) {
    send({ type: 'handsFree' })
    return
  }
  // Полусогнутые пальцы на самой границе Vision иногда принимает за
  // указание. Такое наблюдение не должно завершать активную правку.
  const edgeIds = [...tracker.edgeIds]
  if (state.preview && !tracker.overlap) {
    for (const { hand, points } of observations)
      if ((hand.pose === 'point' || hand.pose === 'other') && nearestEdge(points, s.width, s.height, 0.025))
        edgeIds.push(hand.id)
  }
  send({
    type: 'frame',
    time: s.time,
    partial: partial || undefined,
    hands: state.active ? hands.filter((h) => !edgeIds.includes(h.id)) : [],
    edgeIds: state.active && edgeIds.length ? edgeIds : undefined,
  })
}

function controls({
  mode,
  step,
  axis: selectedAxis,
  target,
}: Pick<State, 'mode' | 'step' | 'axis' | 'target'>) {
  const label = target.name || (autoStart ? 'Укажи на слой' : 'Выбери объект или включи навигацию')
  text('target', label)
  get('target').title = label
  text('layerType', types[target.type] || (target.type ? 'Слой' : ''))
  get('lock').toggleAttribute('hidden', !target.locked)
  const key = [mode, step, selectedAxis].join(',')
  if (key === controlsKey) return
  controlsKey = key
  if (!autoStart) {
    steps[mode] = step
    if (mode === 'padding') axis = selectedAxis
  }
  select('mode').value = mode
  const unit = mode === 'rotate' ? '°' : ' px'
  select('step').replaceChildren(
    ...(mode === 'rotate' ? [1, 15] : [1, 2, 4, 8]).map((n) => new Option('Шаг ' + n + unit, String(n))),
  )
  select('step').value = String(step)
  select('step').hidden = mode === 'browse' || mode === 'select' || mode === 'copy'
  select('axis').hidden = mode !== 'padding'
  select('axis').value = axis
  document.body.classList.toggle('pad', mode === 'padding')
  document.body.classList.toggle('selecting', mode === 'select')
}

function moveShortcut(s: State) {
  const action = !autoStart && !s.preview && s.ready ? s.moveAction : undefined
  const move = button('moveSelection')
  const label = action ? 'Переместить ' + action.name : ''
  text('moveSelection', label)
  move.title = label
  move.classList.toggle('primary', !autoStart && (s.mode === 'select' || !!s.target.reason))
  move.hidden = !action
  get('actions').classList.toggle('with-move', !!action)
  if (action?.token !== pressedMove) pressedMove = undefined
  return action
}

function readout(s: State) {
  const { active, target, mode, preview, map, tx, tracking, notice } = s
  const waitingForFocus = s.handsFree && !active
  const progress = offHold.progress || startHold.progress || s.progress
  // Убираем мерцание заголовка на одиночном пустом кадре. Кнопка и
  // запись зависят от фактического tracking и блокируются сразу.
  const now = performance.now()
  if (!active) lastTracked = -Infinity
  else if (tracking) lastTracked = now
  const visible = now - lastTracked < 150
  status(
    waitingForFocus
      ? 'Авто · Ожидание'
      : tracker.overlap
        ? 'Разведи руки'
        : s.handsFree
          ? 'Авто · ' + names[mode]
          : active
            ? visible
              ? 'Вручную · ' + names[mode]
              : 'Ищу руку'
            : 'Камера включена · Пауза',
    active && visible ? 'on' : 'wait',
  )
  const selecting = mode === 'select'
  const moving = mode === 'browse'
  const move = moveShortcut(s)
  if (compact && selecting && map?.candidate) text('target', 'Под пальцем')
  const value = selecting
    ? (map?.candidate && map.ancestor ? map.ancestor + ' › ' + map.candidate : map?.candidate) ||
      (move ? 'Выбрано · ' + target.name : 'Укажи на объект')
    : preview?.value || target.value || ''
  text(
    'previewTitle',
    mode === 'move' && !target.reason
      ? 'Положение на холсте'
      : moving
        ? 'Масштаб холста'
        : selecting
          ? map?.candidate
            ? 'Под пальцем'
            : 'Область просмотра'
          : target.reason
            ? 'Инструмент недоступен'
            : 'Предпросмотр',
  )
  if (preview && !compact) {
    text('layerType', get('previewTitle').textContent || '')
    text('previewTitle', '')
  }
  const output = get('value')
  const split = preview && !compact ? value.indexOf('→') : -1
  if (split > 0) {
    if (output.textContent !== value || !output.firstElementChild) {
      const before = document.createElement('span')
      before.textContent = value.slice(0, split + 1)
      output.replaceChildren(before, value.slice(split + 1))
    }
  } else if (output.firstElementChild || output.textContent !== value) output.textContent = value
  get('value').classList.toggle('long', value.length > 18)
  get('value').classList.toggle('candidate', selecting)
  get('value').title = value
  const asymmetric =
    value
      .split('→')[0]
      .trim()
      .split(' ')
      .filter((s) => s && s !== 'px').length > 1
  text(
    'order',
    !asymmetric
      ? ''
      : mode === 'radius'
        ? 'От левого верхнего угла по часовой стрелке'
        : mode !== 'padding'
          ? ''
          : s.axis === 'all'
            ? 'Сверху, справа, снизу, слева'
            : s.axis === 'horizontal'
              ? 'Слева, справа'
              : 'Сверху, снизу',
  )
  const selectionHint = selecting && move ? 'Щипок выделяет слой.' : ''
  const describeMove = selecting || mode === 'move'
  const layoutHint = move?.parent && describeMove ? 'Положение слоя задаёт Auto Layout.' : ''
  const startHint = move && describeMove && !active ? '«Переместить» сразу включит управление.' : ''
  const guidance = [selectionHint, layoutHint, startHint].filter(Boolean).join(' ')
  const resume = s.edgeRemaining !== undefined && !tracking && !!preview
  const required =
    s.handle !== undefined
      ? 'щипок'
      : mode === 'size'
        ? 'два щипка'
        : mode === 'copy'
          ? 'большой палец вверх'
          : mode === 'rotate' && s.handsFree
            ? 'ладонь и щипок'
            : mode === 'move' || mode === 'rotate'
              ? 'щипок'
              : 'два пальца'
  const hint =
    (waitingForFocus ? 'Вернись в Figma. Обзор включится сам' : '') ||
    (offHold.progress ? 'Держи оба кулака для отключения камеры' : '') ||
    (tracker.overlap ? 'Кисти перекрылись. Разведи руки' : '') ||
    (resume
      ? s.progress
        ? 'Удержи жест, чтобы продолжить'
        : 'Покажи снова ' + required + ' ближе к центру'
      : '') ||
    (startHold.progress ? 'Держи ладонь для старта без кнопок' : '') ||
    (s.handsFree && active && tracking && target.reason) ||
    notice ||
    (!active && autoStart && !document.hasFocus() ? 'Вернись в Figma для управления жестами' : '') ||
    (!active && autoStart ? 'Для продолжения покажи ладонь на полсекунды' : '') ||
    (s.handsFree && !tracking && !preview ? 'Ладонью двигай холст, указательным пальцем выбирай слой' : '') ||
    (s.handsFree && !tracking && preview ? 'Повтори прежний жест. Правка приостановлена' : '') ||
    (s.handsFree && !preview && !target.reason && mode !== 'rotate' && mode !== 'size' && gripHint) ||
    (s.handsFree && mode === 'size' && !preview && s.hint === 'Удерживай жест'
      ? 'Сближай кисти для уменьшения, разводи для увеличения'
      : '') ||
    (s.handsFree && mode === 'browse' && s.hint === 'Перемещай ладонь'
      ? 'Две открытые ладони меняют масштаб'
      : '') ||
    (s.handsFree && mode === 'rotate' && !preview && !target.reason
      ? 'Держи одну ладонь открытой, другой рукой сделай щипок'
      : '') ||
    (s.handsFree && mode === 'move' && preview && s.hint === 'Двигай кисть. Отпусти щипок, чтобы закончить'
      ? 'Слой следует за рукой. Отпусти щипок, чтобы закончить'
      : '') ||
    (s.handsFree ? s.hint : '') ||
    (selecting && (map?.pointer || s.hint.startsWith('Сложная форма')) ? s.hint : '') ||
    (mode !== 'move' && target.reason) ||
    guidance ||
    target.reason ||
    s.hint
  const [example, title] = cueFor(s, handCount, tracker.overlap, !!offHold.progress, autoStart)
  const detail =
    selecting && map?.candidate && hint === 'Сделай короткий щипок' && !compact
      ? 'Сомкни большой и указательный пальцы'
      : hint === get('target').textContent
        ? ''
        : hint
  const countdown = resume ? (Math.ceil(s.edgeRemaining! / 100) / 10).toFixed(1).replace('.', ',') + ' с' : ''
  text('cue', resume ? 'Пауза у края · ' + countdown : title)
  text(
    'hint',
    compact && resume
      ? countdown + ' · ' + detail
      : compact
        ? detail || title
        : detail === title
          ? ''
          : detail,
  )
  text(
    'guideNote',
    !preview
      ? 'Меню · ладонь + указательный палец'
      : ['gap', 'padding', 'radius'].includes(mode)
        ? s.radiusOnly
          ? 'Любая зона · ↑ больше  ↓ меньше'
          : 'Два пальца · ↑ больше  ↓ меньше'
        : 'Кулак · отменить правку',
  )
  if (!s.palette) get('keyPreview').hidden = true
  if (s.palette) {
    const p = s.palette
    const label =
      p.phase === 'type' && p.tool === 'text'
        ? 'Набор текста'
        : p.phase === 'confirm' && p.menu !== 'main'
          ? titles[p.menu]
          : p.tool
            ? titles[p.tool]
            : 'Меню'
    status('Авто · ' + label, tracking ? 'on' : 'wait')
    const [pose, action, note] = tracker.overlap
      ? ['apart' as const, 'Разведи кисти', 'Оставь в кадре одну руку']
      : menuCue(p, handCount)
    text('cue', action)
    text('hint', note)
    showGuide('coach', pose)
    paletteView(p, s)
  } else if (
    s.handsFree &&
    active &&
    !preview &&
    (s.hint.includes('для меню') || (!tracking && !notice && !tracker.overlap))
  ) {
    text('cue', 'Покажи руку')
    text('hint', 'Укажи на слой для выбора. Ладонь и указательный палец другой руки откроют меню.')
    showGuide(compact ? 'none' : 'coach', 'menu')
  } else {
    showGuide(
      compact ? 'none' : 'coach',
      example,
      active && (tracking || resume) ? mode : undefined,
      s.radiusOnly,
    )
  }
  get('parent').hidden = autoStart || !selecting || !map?.parent
  get('progress').hidden = !progress
  get('progress').setAttribute('aria-valuenow', String(Math.round(progress * 100)))
  get('progress').firstElementChild!.setAttribute('style', 'transform:scaleX(' + progress + ')')
  if (!compact && !s.palette) diagram(s)
  else get('diagram').setAttribute('hidden', '')
  text('toggle', active || waitingForFocus ? 'Пауза' : autoStart ? 'Продолжить' : 'Начать')
  button('toggle').disabled = !active && !autoStart && !!target.reason
  button('toggle').classList.toggle(
    'primary',
    !active && !waitingForFocus && (autoStart || !(move && (selecting || target.reason))),
  )
  button('cancel').hidden = !preview && !s.palette
  button('apply').hidden = !!s.handsFree || !preview || mode === 'move'
  button('apply').disabled = tx === undefined || pending === tx || !preview?.changed || !active || !tracking
}

function render() {
  const ready = session.stage === 'ready' && !!state?.ready
  const menu = ready && !!state?.palette
  const floating = ready && autoStart && !!(state?.handsFree || menu)
  resize(floating)
  const dialog = floating && menu && ['type', 'menu', 'confirm'].includes(state!.palette!.phase)
  document.body.dataset.surface = dialog ? state!.palette!.phase : floating ? 'tool' : 'standard'
  get('toolBar').hidden = !floating || dialog
  get('modalHead').hidden = get('modalFoot').hidden = !dialog
  if (dialog && get('keyPreview').parentElement !== get('commandBar'))
    get('commandBar').append(get('keyPreview'))
  if (!dialog && get('keyPreview').parentElement !== get('coach')) get('coach').append(get('keyPreview'))
  get('palette').hidden = !menu
  document.body.classList.toggle('ready', ready)
  if (ready) document.body.classList.remove('intro')
  document.body.classList.toggle('hands-free', autoStart)
  get('automatic').hidden = menu || !ready || !autoStart || (!state?.active && !state?.handsFree)
  get('manual').hidden = autoStart
  get('pair').hidden = get('pairActions').hidden = ready
  document.querySelector<HTMLElement>('.controls')!.hidden = !ready || autoStart
  get('coach').hidden = !ready
  camera()
  get('tools').hidden = !ready || menu
  get('actions').hidden = !ready
  button('disconnect').hidden = !ready
  button('disconnect').disabled = !ready
  button('compact').hidden = true
  button('compact').disabled = !ready
  if (state) controls(state)
  else if (!controlsKey) controls({ mode: 'gap', step: 4, axis: 'all', target: { name: '', type: '' } })
  if (!ready || !state) {
    pressedMove = undefined
    resize(false)
    get('progress').hidden = true
    pairing()
    return
  }
  readout(state)
  if (floating) {
    desktopUI(state, handCount, get('hint').textContent || state.hint)
    const abort = !!(state.palette || state.preview || state.adding || state.listening)
    const idle = state.active && !abort
    get('abortTool').hidden = !abort
    get('clearLayer').hidden =
      !idle || !(state.desktop?.selectedBox || state.target.name || state.hasSelection)
    get('upLayer').hidden = !idle || !state.desktop?.parent
    text('upLayer', '↑ ' + (state.desktop?.parent || 'Родитель'))
    button('upLayer').title =
      'Выбрать ' + (state.desktop?.parent || 'родителя') + ' · два указательных пальца'
    text('modalClose', state.palette?.phase === 'menu' ? 'Выйти' : 'Отмена')
    const voice = button('voice')
    voice.hidden = abort && !state.listening
    voice.disabled = !state.active || !!state.preview
    voice.setAttribute('aria-pressed', String(!!state.listening))
    voice.title = state.listening ? 'Остановить микрофон' : 'Голосовая команда · только на Mac'
    if (state.listening || link.speechInfo()) {
      text('toolTitle', state.listening ? 'Голос · одна команда' : 'Голос')
      text('toolHint', link.speechInfo() || 'Включаю микрофон…')
    }
  }
}

const link = connection(
  (next) => {
    session = next
    demoMode = undefined
    if (next.stage === 'offline' || next.stage === 'standby') startOnReady = false
    if (next.stage === 'request') {
      pointFrames = focusedPoints = aimFrames = targetFrames = 0
      startOnReady = true
    }
    if (next.stage === 'calibration' || next.stage === 'offline' || next.stage === 'standby') {
      autoStart = true
      resetHands()
      tracker = new Tracker()
      clearView()
    }
    if (next.stage !== 'ready') {
      lastTracked = -Infinity
      measure()
      pending = undefined
    }
    render()
  },
  (next) => {
    const firstReady = next.ready && !state?.ready
    if (
      !next.active ||
      !next.palette ||
      next.palette.tool !== state?.palette?.tool ||
      (state?.palette?.phase === 'drag' && next.palette.phase !== 'drag')
    )
      tracker.resetDrawing()
    state = next
    if (next.map?.pointing) {
      aimFrames++
      if (next.map.candidateBox) targetFrames++
    }
    if (firstReady && session.stage === 'ready') {
      if (!tracker.calibration.ready) tracker.calibration.useRange(next.range)

      if (startOnReady) send({ type: !document.hidden && document.hasFocus() ? 'handsFree' : 'awaitFocus' })
      startOnReady = false
    }
    if (next.handsFree) autoStart = true
    if (pending !== next.tx) pending = undefined
    render()
    if (!document.hidden && session.stage === 'ready') measure(next)
  },
  sample,
)

function setTool(mode: Mode, step = steps[mode]) {
  autoStart = false
  send({ type: 'mode', mode, step, axis: mode === 'padding' ? axis : 'all' })
}

button('settings').onclick = () => {
  if (!state || state.active) return
  startHold.reset()
  if (autoStart) setTool(state.mode)
  else autoStart = true
  render()
}
select('mode').onchange = () => setTool(select('mode').value as Mode)
select('step').onchange = () => setTool(select('mode').value as Mode, Number(select('step').value))
select('axis').onchange = () => {
  axis = select('axis').value as Axis
  setTool('padding')
}
button('abortTool').onclick = () => send({ type: 'cancel' })
button('upLayer').onclick = () => send({ type: 'parent' })
button('clearLayer').onclick = () => send({ type: 'deselect' })
button('voice').onclick = () => send({ type: state?.listening ? 'mute' : 'listen' })
button('toolPause').onclick = () => {
  document.body.focus()
  send({ type: 'pause' })
}
button('toolOff').onclick = () => link.disconnect()
button('modalClose').onclick = () => {
  document.body.focus()
  send({ type: 'cancel' })
}
button('modalOff').onclick = () => link.disconnect()
button('parent').onclick = () => send({ type: 'parent' })
const moveButton = button('moveSelection')
// При двойном клике под указателем может уже оказаться другая кнопка.
let lastFooterClick: { at: number; x: number; y: number; move: boolean } | undefined
get('actions').addEventListener(
  'click',
  (event) => {
    if (!event.detail) return
    const move = event.target === moveButton
    const last = lastFooterClick
    if (
      last &&
      (move || last.move) &&
      event.timeStamp - last.at < 400 &&
      Math.hypot(last.x - event.clientX, last.y - event.clientY) < 6
    ) {
      event.stopImmediatePropagation()
      event.preventDefault()
      pressedMove = undefined
      return
    }
    lastFooterClick = { at: event.timeStamp, x: event.clientX, y: event.clientY, move }
  },
  true,
)
// Не меняем цель, если между нажатием и отпусканием сменились слой или режим.
moveButton.onpointerdown = () => {
  pressedMove = state?.moveAction?.token
}
moveButton.onpointercancel = () => {
  pressedMove = undefined
}
moveButton.onkeydown = (event) => {
  if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) pressedMove = state?.moveAction?.token
}
moveButton.onclick = (event) => {
  const token = pressedMove
  pressedMove = undefined
  if (!event.isTrusted || event.detail > 1 || document.hidden || !document.hasFocus()) return
  if (
    session.stage !== 'ready' ||
    !state?.ready ||
    state.preview ||
    !state.moveAction ||
    token !== state.moveAction.token
  )
    return
  autoStart = false
  send({ type: 'moveSelection', token, step: steps.move })
  document.body.focus()
}
button('cameraGuide').onclick = (e) => {
  if (e.isTrusted) send({ type: 'cameraGuide' })
}
button('connect').onclick = (event) => {
  if (!event.isTrusted || document.hidden) return
  document.body.focus()
  if (session.error === 'trust') return link.reconnect()
  if (
    session.stage === 'offline' &&
    ['cancelled', 'expired', 'retry', 'version', 'offline', 'occupied'].includes(session.error ?? '')
  )
    return link.connect()
  if (session.stage === 'standby' || session.stage === 'offline') link.start()
  else link.disconnect()
}
button('disconnect').onclick = () => link.disconnect()
button('calibrate').onclick = () => {
  if (!state?.active) link.restart()
}
button('reset').onclick = () => {
  tracker = new Tracker()
  clearView()
  instruction()
}
function apply(event: MouseEvent | KeyboardEvent) {
  if (!event.isTrusted || !document.hasFocus() || document.hidden || session.stage !== 'ready') return
  if (
    !state?.active ||
    !state.tracking ||
    state.tx === undefined ||
    !state.preview?.changed ||
    pending === state.tx
  )
    return
  pending = state.tx
  button('apply').disabled = true
  send({ type: 'apply', tx: state.tx })
}

button('toggle').onclick = (event) => {
  send({ type: state?.active || state?.handsFree ? 'pause' : autoStart ? 'handsFree' : 'start' })
  if (event.detail) document.body.focus()
}
button('cancel').onclick = () => send({ type: 'cancel' })
button('apply').onclick = apply
document.addEventListener('keydown', (event) => {
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    event.isComposing ||
    !event.isTrusted
  )
    return
  if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return
  if (event.key === 'Enter' && event.repeat) {
    event.preventDefault()
    return
  }
  if (!state?.preview || !document.hasFocus()) return
  if (event.key === 'Escape') {
    event.preventDefault()
    if (!event.repeat) send({ type: 'cancel' })
  } else if (event.key === 'Enter' && (event.target === document.body || event.target === button('apply'))) {
    event.preventDefault()
    apply(event)
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    startHold.reset()
    offHold.reset()
    measure.suspend()
    send({ type: 'hidden' })
  }
  camera()
})
window.addEventListener('blur', () => {
  offHold.reset()
  startHold.reset()
  if (state?.active && (state.handsFree ? !link.inEditor() : state.mode === 'move')) send({ type: 'blur' })
})
new MutationObserver(() => render()).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['class'],
})
installIcons()
link.connect()
