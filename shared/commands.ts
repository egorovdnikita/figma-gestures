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
  main: [...shapes, 'fill', 'layers', 'canvas'],
  fill: [...(Object.keys(colors) as (keyof typeof colors)[]), 'back'],
  layers: ['front', 'forward', 'parent', 'rear', 'backward', 'clear', 'rename', 'edit', 'back'],
  canvas: ['fit', 'focus', 'actual', 'out', 'in', 'undo', 'prev', 'next', 'back'],
} as const
export type Menu = keyof typeof menus
export type Item = (typeof menus)[Menu][number]
export const titles: Record<Item, string> = {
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
