import { illustration, type Example } from '../../controller/examples'
import { modes, type Mode, type State } from '../../shared/types'

export const guide: Record<Mode, [string, string, Example]> = {
  browse: ['Обзор', 'Ладонь', 'pan'],
  select: ['Выбор', 'Палец → щипок', 'choose'],
  move: ['Перенос', 'Щипок', 'move'],
  size: ['Размер', 'Два щипка', 'size'],
  rotate: ['Поворот', 'Ладонь + щипок', 'rotate'],
  copy: ['Копия', 'Палец вверх', 'thumb'],
  gap: ['Интервал', 'Два слева', 'two'],
  padding: ['Отступы', 'Два по центру', 'two'],
  radius: ['Радиус', 'Два справа', 'two'],
}
export const examples: Record<Mode, string> = {
  browse: 'Веди открытую ладонь, чтобы двигать холст. Две ладони меняют масштаб.',
  select: 'Укажи на слой в миниатюре. Когда появится его имя, соедини большой и указательный пальцы.',
  move: 'На выбранном слое удержи щипок 0,2 с и веди кисть. Отпусти щипок, чтобы закончить.',
  size: 'Сделай два щипка. Сближай кисти, чтобы уменьшить слой, разводи, чтобы увеличить. Раскрой ладони.',
  rotate: 'Оставь одну ладонь открытой. Второй рукой сделай щипок, поверни кисть и отпусти.',
  copy: 'Оставь одну руку в кадре. Подними большой палец на полсекунды и раскрой ладонь.',
  gap: 'Два пальца слева. Веди кисть вверх для +4 px, вниз для −4 px. Раскрой ладонь для записи.',
  padding: 'Два пальца по центру. Веди кисть вверх для +4 px, вниз для −4 px. Раскрой ладонь для записи.',
  radius: 'Два пальца справа. Веди кисть вверх для +2 px, вниз для −2 px. Раскрой ладонь для записи.',
}
export const calibrationPoses: Example[] = ['open', 'pinch', 'open', 'narrow', 'wide']
type Cue = [Example, string]
export function cueFor(s: State, count: number, overlap: boolean, off: boolean, auto: boolean): Cue {
  if (off) return ['stop', 'Выключение камеры']
  if (overlap) return ['apart', 'Разведи кисти']
  if (s.hint === 'Удержи кулак для паузы' || s.hint === 'Удержи кулак, чтобы отменить')
    return ['fist', s.preview ? 'Отмена правки' : 'Пауза']
  if (s.handsFree && !s.active) return ['open', 'Управление приостановлено']
  if (!s.active && auto) return ['open', 'Продолжить управление']
  if (s.tx !== undefined) return [guide[s.mode][2], 'Проверь изменение']
  if (s.target.reason) return ['point', 'Проверь выбранный слой']
  if (!s.tracking && s.active && !s.preview) return ['open', 'Начни с открытой ладони']
  if (s.preview && !s.tracking) return [guide[s.mode][2], 'Верни руку в кадр']
  if (s.mode === 'browse') return count === 2 ? ['zoom', 'Масштаб холста'] : ['pan', 'Двигай холст ладонью']
  if (s.mode === 'select')
    return s.map?.candidate ? ['choose', 'Выбери слой щипком'] : ['point', 'Укажи на слой']
  if (s.mode === 'move') return s.preview ? ['move', 'Веди кисть со щипком'] : ['pinch', 'Соедини два пальца']
  if (s.mode === 'rotate' && !auto) return ['pinch', 'Поверни кисть со щипком']
  if (s.mode === 'rotate') return ['rotate', s.preview ? 'Поверни кисть со щипком' : 'Удержи щипок и ладонь']
  if (s.mode === 'size' && s.preview?.paddingDelta !== undefined) {
    const delta = s.preview.paddingDelta
    return [
      'size',
      'Hug · отступы ' +
        (delta > 0 ? '+' : delta < 0 ? '−' : '') +
        Number(Math.abs(delta).toFixed(2)) +
        ' px',
    ]
  }
  if (s.mode === 'size')
    return ['size', s.preview ? 'Меняй расстояние между кистями' : 'Задержи два щипка на месте']
  if (s.mode === 'copy')
    return s.preview && auto ? ['release', 'Создай копию справа'] : ['thumb', 'Подними большой палец']
  if (s.hint.startsWith('Раскрой ладонь')) return ['open', 'Сохрани изменение']
  if (s.handsFree) return ['two', s.preview ? 'Веди кисть вверх или вниз' : 'Задержи два пальца']
  return ['spread', guide[s.mode][0] + ' · шаг ' + s.step + ' px']
}
export function createGuide(onExample: (mode?: Mode) => void) {
  const root = document.getElementById('guide')!
  const items = modes.map((mode) => {
    const [label, pose, example] = guide[mode]
    const row = document.createElement('div')
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    const title = document.createElement('b'),
      caption = document.createElement('span')
    title.textContent = label
    caption.textContent = pose
    row.append(canvas, title, caption)
    root.append(row)
    row.onpointerenter = () => onExample(mode)
    row.onfocus = () => onExample(mode)
    row.onblur = () => onExample()
    row.onclick = () => onExample(mode)
    row.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onExample(mode)
      }
      if (event.key === 'Escape') onExample()
    }
    return { mode, row, caption, example, draw: illustration(canvas) }
  })
  root.onpointerleave = () => onExample()
  const hero = illustration(document.querySelector('#demo')!)
  const coach = illustration(document.querySelector('#example')!)
  const cal = illustration(document.querySelector('#calPose')!)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let last = '',
    frame = 0
  function show(
    type: 'demo' | 'coach' | 'calibration' | 'none',
    name: Example,
    mode?: Mode,
    radiusOnly = false,
  ) {
    const key = [
      type,
      name,
      mode,
      radiusOnly,
      root.parentElement!.hidden,
      document.documentElement.className,
      reduced.matches,
    ].join('/')
    if (last === key) return
    last = key
    cancelAnimationFrame(frame)
    for (const item of items) {
      item.row.classList.toggle('current', item.mode === mode)
      if (type === 'demo') {
        item.row.setAttribute('role', 'button')
        item.row.tabIndex = 0
        item.row.setAttribute('aria-label', 'Показать жест «' + guide[item.mode][0] + '»')
      } else {
        item.row.removeAttribute('role')
        item.row.removeAttribute('aria-label')
        item.row.removeAttribute('tabindex')
      }
      if (item.mode === 'gap' || item.mode === 'padding') item.row.classList.toggle('dim', radiusOnly)
      if (item.mode === 'radius') item.caption.textContent = radiusOnly ? 'Два пальца' : guide.radius[1]
      item.draw(item.example, item.example === 'choose' ? 0.15 : 0.5)
    }
    if (type === 'none') return
    if (type === 'demo' && mode === 'copy') name = 'release'
    const draw = type === 'demo' ? hero : type === 'coach' ? coach : cal
    const center =
      type === 'demo' && mode === 'gap' ? 0.18 : type === 'demo' && mode === 'radius' ? 0.82 : 0.5
    const start = performance.now()
    let painted = -Infinity
    const animate =
      !reduced.matches &&
      ['pan', 'size', 'choose', 'two', 'spread', 'move', 'rotate', 'zoom', 'release', 'apart'].includes(name)
    function next(now: number) {
      if (now - painted >= 62) {
        painted = now
        draw(name, animate ? ((now - start) % 2400) / 2400 : 0.5, type === 'demo', center)
      }
      if (animate) frame = requestAnimationFrame(next)
    }
    next(start)
  }
  return show
}
