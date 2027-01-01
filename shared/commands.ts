import type { Box } from './types'

export const shapes = ['frame', 'rect', 'ellipse', 'triangle', 'star', 'text'] as const
export type Shape = (typeof shapes)[number]
export const colors = {
  blue: '#3276ed',
  purple: '#9462db',
  red: '#ed5151',
  orange: '#ff9238',
  green: '#28ad7e',
  black: '#202124',
  gray: '#b7bdc6',
  white: '#ffffff',
}
export const menus = {
  main: [...shapes, 'fill', 'layers', 'canvas', 'layout', 'tokens', 'repeat'],
  layout: ['horizontal', 'vertical', 'wrapFrame', 'alignment', 'sizing', 'wrap', 'sides', 'multi', 'back'],
  alignment: [
    'startAlign',
    'centerAlign',
    'endAlign',
    'topAlign',
    'middleAlign',
    'bottomAlign',
    'between',
    'centerBoth',
    'layout',
  ],
  sizing: ['hugW', 'fillW', 'fixedW', 'hugH', 'fillH', 'fixedH', 'hugBoth', 'fixedBoth', 'layout'],
  sides: ['leftPad', 'topPad', 'rightPad', 'bottomPad', 'padAll', 'spacing', 'corners', 'layout', 'back'],
  tokens: [
    'colorToken',
    'paintStyle',
    'typeStyle',
    'gapToken',
    'padToken',
    'radiusToken',
    'fontToken',
    'effectStyle',
    'back',
  ],
  catalog: ['slot0', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'previousPage', 'morePage', 'tokens'],
  repeat: ['grid4', 'grid6', 'grid9', 'grid2', 'grid3', 'grid12', 'listen', 'practice', 'back'],
  fill: [...(Object.keys(colors) as (keyof typeof colors)[]), 'back'],
  layers: ['front', 'forward', 'parent', 'rear', 'backward', 'clear', 'rename', 'edit', 'back'],
  canvas: ['fit', 'focus', 'actual', 'out', 'in', 'undo', 'prev', 'next', 'back'],
} as const
export type Menu = keyof typeof menus
export type Item = 'copies' | 'voice' | 'catalog' | (typeof menus)[Menu][number]
// Схема на плитке и реальное число строк берутся из одного пресета.
export function presetGrid(tool: Item) {
  const count = Number(tool.slice(4))
  const columns = count === 4 ? 2 : count === 12 ? 4 : Math.min(3, count)
  return { count, columns, gap: 16 }
}
export const titles: Record<Item, string> = {
  layout: 'Макет',
  tokens: 'Токены и стили',
  repeat: 'Сетки и голос',
  horizontal: 'По горизонтали',
  vertical: 'По вертикали',
  wrapFrame: 'Во фрейм',
  alignment: 'Выравнивание',
  sizing: 'Размеры',
  wrap: 'Перенос строк',
  sides: 'Отступы и шаг',
  multi: 'Выбрать ещё',
  startAlign: 'Слева',
  centerAlign: 'По центру X',
  endAlign: 'Справа',
  topAlign: 'Сверху',
  middleAlign: 'По центру Y',
  bottomAlign: 'Снизу',
  between: 'Space between',
  centerBoth: 'В центр',
  hugW: 'Ширина Hug',
  fillW: 'Ширина Fill',
  fixedW: 'Ширина Fixed',
  hugH: 'Высота Hug',
  fillH: 'Высота Fill',
  fixedH: 'Высота Fixed',
  hugBoth: 'Hug по осям',
  fixedBoth: 'Fixed по осям',
  leftPad: 'Слева',
  topPad: 'Сверху',
  rightPad: 'Справа',
  bottomPad: 'Снизу',
  padAll: 'Все отступы',
  spacing: 'Интервал',
  corners: 'Радиус',
  colorToken: 'Цвет',
  paintStyle: 'Стиль заливки',
  typeStyle: 'Стиль текста',
  gapToken: 'Интервал',
  padToken: 'Отступы',
  radiusToken: 'Радиус',
  fontToken: 'Кегль',
  effectStyle: 'Эффекты',
  previousPage: 'Назад',
  morePage: 'Дальше',
  catalog: 'Из файла',
  grid4: 'Сетка 2 × 2',
  grid6: 'Сетка 3 × 2',
  grid9: 'Сетка 3 × 3',
  grid2: 'Два в ряд',
  grid3: 'Три в ряд',
  grid12: 'Сетка 4 × 3',
  copies: 'Ещё одна копия',
  practice: 'Тренировка',
  listen: 'Голос',
  voice: 'Голос',
  slot0: '—',
  slot1: '—',
  slot2: '—',
  slot3: '—',
  slot4: '—',
  slot5: '—',
  frame: 'Фрейм',
  rect: 'Прямоугольник',
  ellipse: 'Эллипс',
  triangle: 'Треугольник',
  star: 'Звезда',
  text: 'Текст',
  fill: 'Заливка',
  layers: 'Слои',
  canvas: 'Холст',
  front: 'На передний план',
  forward: 'На слой выше',
  rear: 'На задний план',
  backward: 'На слой ниже',
  parent: 'Родитель',
  clear: 'Снять выделение',
  rename: 'Имя слоя',
  edit: 'Изменить текст',
  fit: 'Показать всё',
  focus: 'К выделению',
  actual: 'Масштаб 100%',
  out: 'Отдалить',
  in: 'Приблизить',
  undo: 'Отменить правку',
  prev: 'Предыдущий',
  next: 'Следующий',
  back: 'Назад',
  blue: 'Синий',
  purple: 'Фиолетовый',
  red: 'Красный',
  orange: 'Оранжевый',
  green: 'Зелёный',
  black: 'Чёрный',
  gray: 'Серый',
  white: 'Белый',
}
export const letters = {
  ru: 'йцукенгшщзхъфывапролджэячсмитьбюё.,',
  en: "qwertyuiopasdfghjklzxcvbnm.,!?'-_@/",
  num: '1234567890.,:!?-+×=/()[]%#@&*_$<>№"',
}
export type Keyboard = keyof typeof letters
export const keyTools = ['Аа', 'Язык', '123', 'Пробел', 'Стереть', 'Назад', 'Готово']
export type Palette = {
  lesson?: { step: number; x: number; y: number }
  labels?: string[]
  detail?: string
  grid?: import('./intent').Grid
  number?: number
  menu: Menu
  cursor?: { x: number; y: number }
  index?: number
  armed?: true
  tool?: Item
  keyboard?: Keyboard
  upper?: boolean
  content?: string
  draft?: Box
  suspended?: true
  phase: 'menu' | 'place' | 'drag' | 'type' | 'confirm'
  hint: string
  progress: number
}
