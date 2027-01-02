import { keyTools, letters, menus, titles, type Palette } from '../../shared/commands'
import { pointingArea } from '../../controller/tracking'
import { fit } from '../../controller/visual'
import type { Example } from '../../controller/examples'

function quantity(n: number, one: string, few: string, many: string) {
  const digit = n % 10
  const noun =
    n % 100 >= 11 && n % 100 <= 14 ? many : digit === 1 ? one : digit >= 2 && digit <= 4 ? few : many
  return n + ' ' + noun
}
export const layersLabel = (n: number) => quantity(n, 'слой', 'слоя', 'слоёв')
export const copiesLabel = (n: number) => quantity(n, 'копия', 'копии', 'копий')

// Сетка размечена в координатах кадра, а не растянутого окна камеры.
export function reachBox(width: number, height: number) {
  const map = fit(1600, 900, width, height)
  const a = map(pointingArea)
  const b = map({ x: pointingArea.x + pointingArea.width, y: pointingArea.y + pointingArea.height })
  return { left: a.x / 16, top: a.y / 9, width: (b.x - a.x) / 16, height: (b.y - a.y) / 9 }
}

export function keyLabel(p: Palette, i: number) {
  const layout = p.keyboard || 'ru'
  if (i === 36) return layout === 'ru' ? 'EN' : 'РУ'
  if (i === 37 && layout === 'num') return 'АБВ'
  if (i >= 35) return keyTools[i - 35]
  const letter = letters[layout][i]
  return p.upper ? letter.toUpperCase() : letter
}

type Prompt = [Example, string, string]
export function menuCue(p: Palette, hands: number): Prompt {
  if (p.lesson) {
    if (hands !== 1) return ['point', 'Оставь одну руку в кадре', 'Тренировка не меняет файл']
    return (
      [
        ['point', 'Укажи на квадрат', 'Наведи кольцо на квадрат'],
        ['pinch', 'Захвати квадрат', 'Соедини два пальца'],
        ['open', 'Сдвинь и отпусти', 'Веди щипок, затем раскрой ладонь'],
        ['open', 'Получилось', 'Теперь попробуй на холсте'],
      ] as Prompt[]
    )[p.lesson.step]
  }
  if (p.phase === 'confirm' && p.grid)
    return p.armed && !p.suspended
      ? ['pinch', 'Щипок создаст Grid', 'Шаг меняется двумя ладонями']
      : ['point', 'Укажи на схему и сделай щипок', 'Две ладони меняют шаг']
  if (p.phase === 'confirm' && p.suspended) return ['point', 'Покажи один палец', 'Затем раскрой ладонь']
  if (hands > 1) return ['point', 'Оставь одну руку', 'Вытяни указательный палец']
  if (p.phase === 'confirm' && p.number !== undefined)
    return ['point', 'От центра вверх или вниз', 'Раскрой ладонь для записи']
  if (p.phase === 'confirm' && p.tool === 'listen')
    return ['open', 'Ладонь включит микрофон', 'Говори после «Слушаю»']
  if (p.phase === 'drag' && p.suspended) return ['pinch', 'Размер сохранён', 'Повтори щипок для продолжения']
  if (!hands && p.phase !== 'confirm') return ['point', 'Верни руку в кадр', 'Вытяни указательный палец']
  if (p.phase === 'confirm')
    return p.tool === 'undo'
      ? ['open', 'Отменить последнюю правку?', 'Удержи открытую ладонь 0,7 с']
      : ['open', 'Раскрой ладонь', 'Команда выполнится один раз']
  if (p.phase === 'place' && p.tool === 'text')
    return p.armed
      ? ['open', 'Раскрой ладонь', 'Текст появится у синей метки']
      : ['point', 'Укажи место для текста', 'Веди указательный палец']
  if (p.phase === 'drag') return ['open', 'Раскрой ладонь для создания', 'Веди кисть, чтобы изменить размер']
  if (p.phase === 'place')
    return p.armed
      ? ['pinch', 'Сделай щипок', 'Потяни по диагонали, чтобы задать размер']
      : ['point', 'Укажи место на холсте', 'Перемести крестик указательным пальцем']
  if (p.phase === 'type') {
    if ((p.index === 41 || (p.index === undefined && p.hint === 'Сначала введи текст')) && !p.content?.trim())
      return ['point', 'Сначала введи текст', 'Укажи на букву и сделай щипок']
    if (p.armed && p.index !== undefined) {
      const label = keyLabel(p, p.index)
      const action = p.index < 35 ? 'Ввести «' + label + '»' : label
      return ['pinch', action, 'Сделай щипок, затем вытяни палец']
    }
    return ['point', 'Укажи на клавишу', 'Вводи буквы щипком']
  }
  if (p.menu === 'repeat' && p.armed && p.index !== undefined && p.index < 6) {
    const n = Number(menus.repeat[p.index].slice(4))
    return [
      'pinch',
      'Предпросмотр Grid · ' + layersLabel(n),
      'Оригинал + ' + copiesLabel(n - 1) + ' · Auto Layout',
    ]
  }
  if (p.armed && p.index !== undefined)
    return ['pinch', p.labels?.[p.index] || titles[menus[p.menu][p.index]], 'Сделай щипок, чтобы выбрать']
  return ['point', 'Выбери команду', 'Укажи на плитку и сделай щипок']
}
