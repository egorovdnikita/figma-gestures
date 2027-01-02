import { modes, poses, type State, type Hand, type Box } from '../../shared/types'
import { shapes, titles } from '../../shared/commands'
import { guide } from './guide'
import { menuCue, layersLabel } from './feedback'
import { aimPacket } from './aim'
import type { Visible } from '../../controller/partial'

let live: number[][] = []
let aspect = 16 / 9,
  stamp = 0
export function handGeometry(hands: { hand: Hand; points: Visible }[], ratio: number, time: number) {
  // Только силуэт. Не обновляем время измерения и не возвращаем его в Tracker.
  if (!hands.length && ratio === aspect && time > stamp && time - stamp < 110) return
  stamp = time
  aspect = ratio
  live = hands.slice(0, 2).map(({ hand, points }) => [
    poses.indexOf(hand.pose),
    ...Array.from({ length: 21 }, (_, i) => {
      const p = points[i]
      return p ? [p.x, p.y] : [-1, -1]
    }).flat(),
  ])
}
const box = (b?: Box) => (b ? [b.x, b.y, b.width, b.height, b.angle ?? 0] : [])
const first = (s?: string) => Number.parseFloat(s ?? '') || 0
export function desktopPacket(
  s: State,
  host: Parameters<typeof aimPacket>[1],
  now: number,
  dark: boolean,
): `hud:${string}` | undefined {
  const d = s.desktop,
    t = s.frameTime
  if (!s.ready || !s.active || !d || !t || now - t > 200 || t - now > 50) return
  const p = s.palette,
    v = d.viewport,
    b = d.bounds,
    z = v.width / b.width
  const aim = aimPacket(s, host, now)
  const base = aim
    ? JSON.parse(aim.slice(4))
    : [
        t,
        host.screenX,
        host.screenY,
        host.outerWidth,
        host.outerHeight,
        host.devicePixelRatio,
        v.x,
        v.y,
        v.width,
        v.height,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
      ]
  const phase = p ? ['menu', 'type', 'confirm', 'place', 'drag'].indexOf(p.phase) + 1 : 0
  const toScreen = (r?: Box) =>
    r ? [(r.x - b.x) * z, (r.y - b.y) * z, r.width * z, r.height * z, r.angle ?? 0] : []
  const preview = s.preview,
    original = s.target.box,
    current = preview?.box ?? original
  const selected = d.selectedBox
  const before = first(s.target.value)
  const value = preview ? first(preview.value.split('→')[1]) : before
  const child = preview?.children ?? s.target.children
  const screen =
    selected && current && original && preview && s.mode !== 'move'
      ? {
          x: selected.x + current.x - original.x,
          y: selected.y + current.y - original.y,
          width: current.width,
          height: current.height,
          angle: (selected.angle ?? 0) + (current.angle ?? 0) - (original.angle ?? 0),
        }
      : selected
  // Закрытый список числовых полей. Текст, имена, ID и содержимое документа остаются в Figma.
  const data = {
    base,
    dark,
    rows: p?.menu === 'main' ? 4 : 3,
    marks: s.handles?.map(([x, y, k]) => [(x - b.x) * z, (y - b.y) * z, k]) ?? [],
    hot: s.handle ?? -1,
    container: toScreen(s.drop?.box),
    insertion: toScreen(s.drop?.line),
    panel: box(d.panel),
    mode: modes.indexOf(s.mode),
    phase,
    hands: Math.abs(stamp - t) < 110 ? live : [],
    aspect,
    index: p?.index ?? -1,
    armed: !!(p?.armed || s.map?.armed),
    point: !!aim,
    parent: !!d.parent,
    holding: !!p?.suspended || (/об[ао]/.test(s.hint) && s.hint.includes('родител')),
    progress: s.progress,
    edge: s.edgeRemaining ?? 0,
    step: s.step,
    before,
    value,
    preview: !!preview,
    valid: !!preview?.changed,
    vertical: !!s.target.vertical,
    measure: d.measure ?? [],
    zoom: z,
    typeface: d.typeface ?? [],
    original: box(original),
    local: box(current),
    selected: toScreen(screen),
    radius: preview?.radii?.[0] ?? s.target.radii?.[0] ?? 0,
    children: child?.slice(0, 2).flatMap(box) ?? [],
    draft: toScreen(p?.draft),
    cursor: p?.cursor && phase === 4 ? [p.cursor.x * v.width, p.cursor.y * v.height] : [],
    shape: shapes.findIndex((k) => k === p?.tool),
    blocked: !!s.target.reason,
  }
  const raw = JSON.stringify(data, (key, n) => (typeof n === 'number' ? Math.round(n * 10000) / 10000 : n))
  if (raw.length > 4000 || raw.includes('null')) return
  return `hud:${raw}`
}
const el = (id: string) => document.getElementById(id)!
const set = (id: string, text: string) => {
  if (el(id).textContent !== text) el(id).textContent = text
}
export function edgeReadout(handle: number, start: Box, end: Box) {
  const field = handle < 8 ? 'width' : 'height'
  const format = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',')
  return format(start[field]) + ' → ' + format(end[field]) + ' px'
}
export function desktopUI(s: State, count: number, hint: string) {
  const p = s.palette,
    mode = s.mode,
    name = s.target.name
  const modal = p && ['menu', 'type', 'confirm'].includes(p.phase)
  const title =
    p?.phase === 'type'
      ? p.tool === 'rename'
        ? 'Имя слоя'
        : p.tool === 'edit'
          ? 'Изменить текст'
          : 'Новый текст'
      : p?.phase === 'confirm'
        ? 'Подтверждение'
        : p?.menu && p.menu !== 'main'
          ? titles[p.menu]
          : 'Инструменты'
  if (modal && p) {
    icon(el('modalHead').firstElementChild!, p.phase)
    set('dialogTitle', p.lesson ? 'Тренировка' : (p.phase === 'menu' && p.detail) || title)
    el('modalFoot').style.setProperty('--done', String(p.progress))
    const [pose, action, note] = menuCue(p, count)
    set('nextAction', action)
    el('nextAction').title = action
    set('nextNote', note)
    el('nextIcon').dataset.pose = pose
    return
  }
  let heading = guide[mode][0] + (name ? ' · ' + name : '')
  let subtitle = hint
  if (mode === 'select') {
    const m = s.map
    heading =
      m?.pointing && m.candidate
        ? [m.ancestor, m.candidate].filter(Boolean).join(' › ')
        : name
          ? 'Выбран ' + name
          : 'Выбор слоя'
    if (m?.pointing && m.candidate) subtitle = m.candidate === name ? 'Наведи на ручку' : 'Выбери щипком'
    else if (s.hint.includes('родителя')) heading = 'Выбор родителя'
    else if (s.hint.includes('Отпусти')) subtitle = 'Отпусти щипок'
    else if (dParent(s)) subtitle = 'Родитель · два указательных'
    else subtitle = 'Наведи кольцо на слой'
  }
  if (mode === 'browse')
    subtitle =
      count > 1 ? 'Своди и разводи ладони' : count ? 'Веди ладонь по холсту' : 'Укажи пальцем на слой'
  if (s.hint.startsWith('Удержи ') || s.hint.startsWith('Раскрой ладонь перед')) subtitle = s.hint
  if (s.preview) {
    if (mode === 'move') subtitle = 'Отпусти щипок, чтобы закончить'
    if (['gap', 'padding', 'radius'].includes(mode)) subtitle = 'Веди кисть вверх или вниз'
  }
  if (p?.tool === 'text') {
    heading = 'Текст · ' + (p.content || '')
    subtitle = count > 1 ? 'Оставь одну руку в кадре' : p.hint
  } else if (p) {
    heading = p.tool ? titles[p.tool] : 'Создание'
    subtitle =
      p.hint === 'Удержи кулак для отмены'
        ? p.hint
        : p.suspended
          ? 'Повтори щипок для продолжения'
          : p.phase === 'drag'
            ? 'Веди кисть · раскрой ладонь для создания'
            : p.armed
              ? 'Сделай щипок в начальной точке'
              : 'Укажи первый угол на холсте'
  }
  if (s.handle !== undefined) {
    const value =
      s.handle >= 6 && s.target.box && s.preview?.box
        ? edgeReadout(s.handle, s.target.box, s.preview.box)
        : s.preview?.value
    heading =
      [
        'Перемещение',
        'Размер',
        'Поворот',
        'Интервал',
        'Отступы',
        'Радиус',
        'Левый край',
        'Правый край',
        'Верхний край',
        'Нижний край',
      ][s.handle] + (value ? ' · ' + value : '')
    subtitle = !s.preview
      ? 'Сделай щипок и тяни'
      : !s.tracking
        ? 'Верни щипок'
        : s.handle === 2
          ? 'Поверни кисть · ладонь сохранит'
          : s.handle === 6 || s.handle === 7
            ? 'Влево или вправо · ладонь сохранит'
            : s.handle >= 3
              ? 'Вверх или вниз · ладонь сохранит'
              : 'Тяни · ладонь сохранит'
  }
  if (s.active && !p && !s.preview && s.handle === undefined && !count && s.hasSelection && mode === 'browse')
    subtitle = s.radiusOnly ? 'Два пальца · радиус' : 'Два пальца · макет'
  if (s.hint === 'Укажи на ручку заново' || s.hint === 'Укажи на слой заново') subtitle = s.hint
  if (s.adding) {
    heading = 'Выбрать ещё'
    subtitle = 'Щипок добавит · ладонь завершит'
  }
  if (s.drop) heading = 'Внутри ' + s.drop.name + (s.drop.line ? ' · Auto Layout' : '')
  if (s.enclosed !== undefined && p?.tool === 'frame' && p.draft) {
    const { width, height } = p.draft
    heading =
      'Фрейм ' +
      width +
      ' × ' +
      height +
      ' · ' +
      (s.enclosed ? layersLabel(s.enclosed) + ' внутри' : 'пустой') +
      (s.drop ? ' · ' + s.drop.name : '')
  }
  if (s.target.reason && !p) subtitle = s.target.reason
  if (s.notice && !p && s.handle === undefined) {
    subtitle = s.notice
    if (s.notice.startsWith('Нет команды')) heading = 'Попробуй «Радиус 16»'
  }
  if (s.edgeRemaining) {
    heading = 'Пауза · ' + (s.preview?.value || guide[mode][0])
    subtitle = s.handle !== undefined ? 'Повтори щипок для продолжения' : hint
  }
  if (!s.active) {
    heading = s.handsFree ? 'Жесты на паузе' : 'Камера включена · Пауза'
    subtitle = s.handsFree ? 'Вернись в окно Figma' : 'Покажи открытую ладонь'
  }
  set('toolTitle', heading)
  set('toolHint', subtitle)
  el('toolInfo').title = heading + '\n' + subtitle
  const symbol = s.handle !== undefined && s.handle >= 6 ? (s.handle < 8 ? 'width' : 'height') : mode
  icon(el('toolIcon'), p?.tool === 'text' ? 'type' : p ? 'place' : symbol)
  el('toolPause').setAttribute('aria-label', s.active || s.handsFree ? 'Пауза' : 'Продолжить')
  el('toolPause').title = s.active || s.handsFree ? 'Пауза' : 'Продолжить'
  el('toolPause').classList.toggle('paused', !s.active && !s.handsFree)
}
const dParent = (s: State) => s.desktop?.parent

const symbols: Record<string, string> = {
  browse:
    'M5 11V6a1.3 1.3 0 0 1 2.6 0v4-6a1.3 1.3 0 0 1 2.6 0v6-5a1.3 1.3 0 0 1 2.6 0v6-4a1.3 1.3 0 0 1 2.6 0v5q0 6-5 6H9q-2 0-4-2L2 12q-1-3 1-2l2 1Z',
  select: 'M3 2l14 6-6 2-2 6z M11 10l6 7',
  move: 'M10 2v16M2 10h16M7 5l3-3 3 3M7 15l3 3 3-3M5 7l-3 3 3 3M15 7l3 3-3 3',
  width: 'M2 4v12M18 4v12M5 10h10M8 7l-3 3 3 3M12 7l3 3-3 3',
  height: 'M4 2h12M4 18h12M10 5v10M7 8l3-3 3 3M7 12l3 3 3-3',
  size: 'M3 12v5h5M12 3h5v5M3 17L17 3',
  rotate: 'M4 8a7 7 0 1 1 1 7M4 3v5h5',
  copy: 'M7 7h10v10H7zM4 13H3V3h10v1',
  gap: 'M4 4v3h12V4M4 16v-3h12v3M8 10h4',
  padding: 'M2 4h16v12H2zM6 7h8v6H6z',
  radius: 'M4 17V9a6 6 0 0 1 6-6h7',
  place: 'M3 10h14M10 3v14M5 5h10v10H5z',
  pause: 'M5 4h3v12H5zM12 4h3v12h-3z',
  off: 'M4 5h8v10H3V6M12 8l5-3v10l-5-3M2 2l16 16',
  menu: 'M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h5v5h-5z',
  type: 'M2 5h16v10H2zM5 8h1m2 0h1m2 0h1m2 0h1M6 12h8',
}
function icon(node: Element, mode: string) {
  if (node.getAttribute('data-symbol') === mode) return
  node.setAttribute('data-symbol', mode)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', symbols[mode] || symbols.menu)
  svg.append(path)
  node.replaceChildren(svg)
}
export function installIcons() {
  icon(el('toolPause'), 'pause')
  document.querySelectorAll('.offIcon').forEach((n) => icon(n, 'off'))
}
