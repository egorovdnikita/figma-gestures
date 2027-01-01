import { Tracker, prompts } from '../../controller/tracking'
import { handView } from '../../controller/visual'
import { drawExamples } from '../../controller/examples'
import type { Sample } from '../../shared/camera'
import type { Axis, Mode, State } from '../../shared/types'
import { connection, send, type Session, type Issue } from './connection'
import { diagram } from './diagram'
import { metrics } from './metrics'

const get = (id: string) => document.getElementById(id)!
const button = (id: string) => get(id) as HTMLButtonElement
const select = (id: string) => get(id) as HTMLSelectElement
const measure = metrics(get('status'))
const groups = [...get('groups').querySelectorAll('button')]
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
const tools: Mode[][] = [
  ['browse', 'select'],
  ['move', 'size', 'rotate', 'copy'],
  ['gap', 'padding', 'radius'],
]
const lastMode = tools.map((group) => group[0])
const steps: Record<Mode, number> = {
  browse: 1,
  select: 1,
  move: 1,
  size: 1,
  rotate: 1,
  copy: 1,
  gap: 4,
  padding: 4,
  radius: 2,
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

function resize(small: boolean) {
  if (small === compact) return
  compact = small
  document.body.classList.toggle('compact', compact)
  const label = compact ? 'Развернуть' : 'Свернуть'
  button('compact').title = label
  button('compact').setAttribute('aria-label', label)
  send({ type: 'compact', compact })
}

function status(label: string, tone = '') {
  text('statusText', label)
  get('status').dataset.tone = tone
}

const errors: Record<Issue, [string, string]> = {
  offline: ['Помощник не запущен', 'Открой Gesture Controls Camera в папке «Программы» своего пользователя.'],
  main: ['Figma не отвечает', 'Перезапусти Gesture Controls в этом файле.'],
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
  occupied: ['Помощник занят', 'Отключи камеру в другой панели Gesture Controls.'],
  trust: ['Не удалось проверить подключение', 'Обнови локальную установку Gesture Controls.'],
}
let requested = false
let calibratedOnce = false
let tracker = new Tracker()
const view = handView(get('hands') as HTMLCanvasElement)
const image = get('video') as HTMLImageElement
const hold = get('hold') as HTMLProgressElement
function hideImage() {
  image.removeAttribute('src')
  image.hidden = true
  view.clear()
  get('noHand').hidden = false
}
function camera() {
  const calibrating = session.stage === 'calibration'
  const ready = session.stage === 'ready' && !!state?.ready
  const show = !compact && !document.hidden && (calibrating || (requested && ready))
  document.body.classList.toggle('watching', show && ready)
  if (get('camera').hidden === show) {
    get('camera').hidden = !show
    if (!show) hideImage()
  }
  link.show(show)
  get('cameraBar').hidden = !ready
  get('calibrate').hidden = !!state?.active
  text('show', show ? 'Скрыть камеру' : 'Показать камеру')
  get('calibration').hidden = !calibrating
}
function instruction() {
  const cal = tracker.calibration
  text('stage', 'Шаг ' + (cal.stage + 1) + ' из 5')
  text('instruction', prompts[cal.stage])
  hold.value = cal.progress
}
function pairing() {
  const { stage, error } = session
  const calibrating = stage === 'calibration'
  const waiting = stage === 'permission' || stage === 'request'
  const connecting = stage === 'connecting' || stage === 'ready'
  const [title, help] = error
    ? errors[error]
    : waiting
      ? [
          stage === 'permission' ? 'Разреши доступ к камере в macOS' : 'Включаю камеру…',
          'Доступ нужен только к видео.',
        ]
      : ['Управление жестами', 'Видео обрабатывается на этом Mac. После закрытия плагина камера выключится.']
  status(
    error
      ? 'Нет связи'
      : calibrating
        ? 'Калибровка'
        : connecting
          ? 'Подключение…'
          : waiting
            ? 'Подключаю камеру'
            : 'Камера выключена',
    calibrating ? 'on' : error || waiting ? 'wait' : '',
  )
  text('pairTitle', title)
  text('help', help)
  get('pair').hidden = calibrating
  get('moveGuide').hidden = !!error || waiting || calibrating
  text('connect', waiting ? 'Отменить' : calibrating ? 'Отключить' : error ? 'Повторить' : 'Включить камеру')
  button('connect').disabled = connecting
  button('connect').classList.toggle('primary', !waiting && !calibrating)
  if (calibrating) instruction()
}
function sample(s: Sample) {
  const now = performance.now()
  const observations = tracker.update(s.detections, s.width, s.height, now)
  const hands = observations.map((o) => o.hand)
  if (!get('camera').hidden) {
    if (s.jpeg) {
      image.src = 'data:image/jpeg;base64,' + s.jpeg
      image.hidden = false
    }
    view.draw(
      observations.map((o) => o.points),
      hands,
      tracker.calibration.stage,
      now,
      s.width,
      s.height,
    )
    get('noHand').hidden = !!hands.length
  }
  if (session.stage === 'calibration') {
    if (!tracker.calibration.ready) {
      instruction()
      return
    }
    if (!calibratedOnce) {
      calibratedOnce = true
      setTool('move')
    }
    link.calibrated()
    return
  }
  if (session.stage === 'ready' && state?.ready && !document.hidden)
    send({ type: 'frame', time: s.time, hands: state.active ? hands : [] })
}

function controls({
  mode,
  step,
  axis: selectedAxis,
  target,
}: Pick<State, 'mode' | 'step' | 'axis' | 'target'>) {
  const label = target.name || target.reason || 'Выбери объект или включи навигацию'
  text('target', label)
  get('target').title = label
  text('layerType', types[target.type] || (target.type ? 'Слой' : ''))
  get('lock').toggleAttribute('hidden', !target.locked)
  const key = [mode, step, selectedAxis].join(',')
  if (key === controlsKey) return
  controlsKey = key
  const index = tools.findIndex((group) => group.includes(mode))
  groups.forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)))
  lastMode[index] = mode
  steps[mode] = step
  if (mode === 'padding') axis = selectedAxis
  select('mode').replaceChildren(...tools[index].map((id) => new Option(names[id], id)))
  select('mode').value = mode
  const unit = mode === 'rotate' ? '°' : ' px'
  select('step').replaceChildren(
    ...(mode === 'rotate' ? [1, 15] : [1, 2, 4, 8]).map((n) => new Option('Шаг ' + n + unit, String(n))),
  )
  select('step').value = String(step)
  select('step').hidden = index === 0 || mode === 'copy'
  select('axis').hidden = mode !== 'padding'
  select('axis').value = axis
  document.body.classList.toggle('pad', mode === 'padding')
  document.body.classList.toggle('selecting', mode === 'select')
  text('tool', names[mode])
}

function moveShortcut(s: State) {
  const action = !s.preview && s.ready ? s.moveAction : undefined
  const move = button('moveSelection')
  const label = action ? 'Переместить ' + action.name : ''
  text('moveSelection', label)
  move.title = label
  move.classList.toggle('primary', s.mode === 'select' || !!s.target.reason)
  move.hidden = !action
  get('actions').classList.toggle('with-move', !!action)
  if (action?.token !== pressedMove) pressedMove = undefined
  return action
}

function readout(s: State) {
  const { active, target, mode, preview, map, tx, tracking, notice, progress } = s
  // Убираем мерцание заголовка на одиночном пустом кадре. Кнопка и
  // запись зависят от фактического tracking и блокируются сразу.
  const now = performance.now()
  if (!active) lastTracked = -Infinity
  else if (tracking) lastTracked = now
  const visible = now - lastTracked < 150
  status(
    active ? (visible ? 'Управление активно' : 'Ищу руку') : 'Камера включена · Пауза',
    active && visible ? 'on' : 'wait',
  )
  const selecting = mode === 'select'
  const moving = mode === 'browse'
  const move = moveShortcut(s)
  const value = selecting
    ? map?.candidate || (move ? 'Выбрано · ' + target.name : 'Укажи на объект')
    : preview?.value || target.value || ''
  text(
    'previewTitle',
    mode === 'move' && !target.reason
      ? 'Положение на холсте'
      : moving
        ? 'Масштаб холста'
        : selecting
          ? 'Область просмотра'
          : target.reason
            ? 'Инструмент недоступен'
            : 'Предпросмотр',
  )
  text('value', value)
  get('value').classList.toggle('long', value.length > 23)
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
  const hint =
    notice ||
    (mode === 'move' && !active && !target.reason ? 'Нажми «Начать». Щипок двигает слой на холсте.' : '') ||
    (selecting && (map?.pointer || s.hint.startsWith('Сложная форма')) ? s.hint : '') ||
    (mode !== 'move' && target.reason) ||
    guidance ||
    target.reason ||
    s.hint
  text('hint', hint === get('target').textContent ? '' : hint)
  const summary =
    (selecting && !map?.candidate ? [selectionHint, layoutHint].filter(Boolean).join(' ') : '') ||
    (move?.parent && layoutHint) ||
    value ||
    (hint.startsWith('Значение связано')
      ? 'Связано с переменной'
      : hint === 'Выбери объект или включи навигацию'
        ? 'Выбери объект'
        : hint)
  get('summaryValue').classList.toggle('dense', summary.length > 27 && summary !== map?.candidate)
  text('summaryValue', summary)
  get('summaryValue').title = value || hint
  get('parent').hidden = !selecting || !map?.parent
  get('progress').hidden = !progress
  get('progress').setAttribute('aria-valuenow', String(Math.round(progress * 100)))
  get('progress').firstElementChild!.setAttribute('style', 'transform:scaleX(' + progress + ')')
  if (!compact) diagram(s)
  text('toggle', active ? 'Пауза' : 'Начать')
  if (requested && !compact) text('layerType', names[mode])
  button('toggle').disabled = !active && !!target.reason
  button('toggle').classList.toggle('primary', !active && !(move && (selecting || target.reason)))
  button('cancel').hidden = !preview
  button('apply').hidden = !preview || mode === 'move'
  button('apply').disabled = tx === undefined || pending === tx || !preview?.changed || !active || !tracking
}

function render() {
  const ready = session.stage === 'ready' && !!state?.ready
  document.body.classList.toggle('ready', ready)
  get('pair').hidden = get('pairActions').hidden = ready
  document.querySelector<HTMLElement>('.controls')!.hidden = !ready
  camera()
  get('tools').hidden = get('actions').hidden = !ready
  button('disconnect').hidden = !ready
  button('disconnect').disabled = !ready
  button('compact').hidden = !ready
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
}

const link = connection(
  (next) => {
    session = next
    if (next.stage === 'calibration' || next.stage === 'offline') {
      tracker = new Tracker()
      requested = false
      hideImage()
    }
    if (next.stage !== 'ready') {
      lastTracked = -Infinity
      measure()
      pending = undefined
    }
    render()
  },
  (next) => {
    state = next
    if (pending !== next.tx) pending = undefined
    render()
    if (!document.hidden && session.stage === 'ready') measure(next, !get('camera').hidden)
  },
  sample,
)

function setTool(mode: Mode, step = steps[mode]) {
  send({ type: 'mode', mode, step, axis: mode === 'padding' ? axis : 'all' })
}

groups.forEach((item, index) => {
  item.onclick = () => {
    if (item.getAttribute('aria-pressed') !== 'true') setTool(lastMode[index])
  }
})
select('mode').onchange = () => setTool(select('mode').value as Mode)
select('step').onchange = () => setTool(select('mode').value as Mode, Number(select('step').value))
select('axis').onchange = () => {
  axis = select('axis').value as Axis
  setTool('padding')
}
button('compact').onclick = () => {
  resize(!compact)
  render()
}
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
  send({ type: 'moveSelection', token, step: steps.move })
  document.body.focus()
}
button('connect').onclick = (event) => {
  if (!event.isTrusted || document.hidden) return
  if (session.stage === 'standby' || session.stage === 'offline') link.start()
  else link.disconnect()
}
button('disconnect').onclick = () => link.disconnect()
button('show').onclick = () => {
  requested = !requested
  render()
}
button('calibrate').onclick = () => {
  if (!state?.active) link.restart()
}
button('reset').onclick = () => {
  tracker = new Tracker()
  hideImage()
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
  send({ type: state?.active ? 'pause' : 'start' })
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
    requested = false
    measure.suspend()
    send({ type: 'hidden' })
  }
  camera()
})
window.addEventListener('blur', () => {
  if (state?.active && state.mode === 'move') send({ type: 'blur' })
})
drawExamples()
link.connect()
