import { HTTP_URL } from '../../shared/protocol'
import type { Axis, Mode, State } from '../../shared/types'
import { connection, send, type Session } from './connection'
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
let until = 0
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

function countdown() {
  if (!until) return text('time')
  const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
  text('time', Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'))
}
setInterval(countdown, 500)

function pairing() {
  const { stage, code, error } = session
  const offline = stage === 'offline'
  const entering = stage === 'code'
  const calibrating = stage === 'paired' || stage === 'ready'
  const expired = error?.includes('новый код')
  status(
    offline ? 'Нет связи' : entering ? 'Камера не подключена' : calibrating ? 'Калибровка' : 'Подключение',
    offline ? '' : 'wait',
  )
  text('pairTitle', entering ? 'Код для Chrome' : calibrating ? 'Настройка жестов' : 'Подключение камеры')
  text(
    'help',
    error ||
      (entering
        ? 'Открой страницу в Chrome, введи код и включи камеру. Видео останется на этом устройстве.'
        : calibrating
          ? 'Заверши калибровку на странице камеры. После неё управление будет на паузе.'
          : offline
            ? 'Камера отключена. Для нового сеанса понадобится новый код.'
            : 'Связываюсь с локальным сервисом…'),
  )
  text('code', code)
  get('code').hidden = !code
  text('connect', entering ? 'Подключить камеру' : expired ? 'Получить новый код' : 'Подключиться')
  button('connect').disabled = !entering && !offline
  get('pairActions').hidden = calibrating
  get('copy').hidden = !entering
  countdown()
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
    moving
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
  button('toggle').disabled = !active && !!target.reason
  button('toggle').classList.toggle('primary', !active && !(move && (selecting || target.reason)))
  button('apply').hidden = button('cancel').hidden = !preview
  button('apply').disabled = tx === undefined || pending === tx || !preview?.changed || !active || !tracking
}

function render() {
  const ready = session.stage === 'ready' && !!state?.ready
  get('pair').hidden = get('pairActions').hidden = ready
  get('tools').hidden = get('actions').hidden = !ready
  button('disconnect').disabled = session.stage === 'offline'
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
    until = next.stage === 'code' ? Date.now() + 120000 : 0
    if (next.stage !== 'ready') {
      lastTracked = -Infinity
      measure()
      pending = undefined
      get('address').hidden = true
    }
    render()
  },
  (next) => {
    state = next
    if (pending !== next.tx) pending = undefined
    render()
    measure(next)
  },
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
button('connect').onclick = () => (session.stage === 'code' ? send({ type: 'open' }) : link.connect())
button('disconnect').onclick = () => link.disconnect()

button('copy').onclick = async () => {
  const field = get('address') as HTMLInputElement
  try {
    await navigator.clipboard.writeText(HTTP_URL)
  } catch {
    field.hidden = false
    field.value = HTTP_URL
    field.select()
    try {
      if (!document.execCommand('copy')) throw new Error()
      field.hidden = true
    } catch {
      text('help', 'Скопируй адрес через ⌘C и открой его в Chrome.')
      return
    }
  }
  text('copy', 'Адрес скопирован')
  setTimeout(() => text('copy', 'Скопировать адрес'), 2000)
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
  if (document.hidden) send({ type: 'pause' })
})
link.connect()
