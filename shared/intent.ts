export type Grid = { count: number; columns: number; gap: number }
export type Intent =
  | { kind: 'front'; number: number }
  | { kind: 'grid'; grid: Grid }
  | { kind: 'gap' | 'padding' | 'radius' | 'font' | 'copies'; value: number }
  | { kind: 'rect'; width: number; height: number }
  | { kind: 'vertical' | 'horizontal' | 'wrapFrame' | 'primary' }
export const validGrid = (g: Grid) =>
  !!g &&
  Number.isInteger(g.count) &&
  g.count >= 2 &&
  g.count <= 36 &&
  Number.isInteger(g.columns) &&
  g.columns >= 1 &&
  g.columns <= g.count &&
  Number.isInteger(g.gap) &&
  g.gap >= 0 &&
  g.gap <= 512
const digits: Record<string, number> = {}
for (const [base, step, words] of [
  [
    0,
    1,
    'ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать',
  ],
  [20, 10, 'двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто'],
  [100, 100, 'сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот'],
  [1, 1, 'одну две три четыре пяти шести семи восьми девяти десяти'],
] as const)
  words.split(' ').forEach((w, i) => (digits[w] = base + i * step))
Object.assign(digits, { одна: 1, двух: 2, трех: 3, четырех: 4, двенадцати: 12, шестнадцати: 16 })
function normalize(text: string) {
  const result: string[] = []
  let value = 0,
    last = 0
  function flush() {
    if (last) result.push(String(value))
    last = value = 0
  }
  for (const word of text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,!?]/g, ' ')
    .replace(/(\d)\s*[×хx]\s*(\d)/g, '$1 на $2')
    .trim()
    .split(/\s+/)) {
    const n = digits[word]
    if (typeof n !== 'number') {
      flush()
      result.push(word)
      continue
    }
    const rank = n >= 100 ? 3 : n >= 20 ? 2 : 1
    if (last && rank >= last) flush()
    last = rank
    value += n
  }
  flush()
  return result
    .join(' ')
    .replace(/^(сделай|создай|установи|задай|собери) /, '')
    .replace(/ (пиксел(я|ей|ь)|px)$/, '')
}
export function parseVoice(raw: string): Intent | undefined {
  const t = normalize(raw).replace(/^(?:за|с)круглени[ея] /, 'радиус ')
  const front = t.match(
    /^(?:перенеси|подними) (?:фрейм|frame) (\d{1,5}) (?:наверх|на верх|на передний план)$/,
  )
  if (front) return { kind: 'front', number: +front[1] }
  if (
    /^(вертикальный|горизонтальный) авто ?(лейаут|лей аут|лэйаут|лаут|layout)$/.test(t) ||
    /^(vertical|horizontal) auto layout$/.test(t) ||
    /^(вертикально|горизонтально)$/.test(t)
  )
    return { kind: t.startsWith('вер') || t.startsWith('vertical') ? 'vertical' : 'horizontal' }
  if (/^(фреймом|оберни во? фрейм)$/.test(t)) return { kind: 'wrapFrame' }
  if (/^(привяжи )?основной цвет$/.test(t)) return { kind: 'primary' }
  let m = t.match(/^(отступы|интервал|радиус|размер(?: текста)?|шрифт) (\d{1,4})$/)
  if (m && +m[2] <= 1024) {
    const kind =
      m[1] === 'отступы' ? 'padding' : m[1] === 'интервал' ? 'gap' : m[1] === 'радиус' ? 'radius' : 'font'
    if (kind === 'font' && !+m[2]) return
    return { kind, value: +m[2] }
  }
  m = t.match(/^прямоугольник (\d{1,4}) на (\d{1,4})$/)
  if (m && +m[1] && +m[2]) return { kind: 'rect', width: +m[1], height: +m[2] }
  m = t.match(/^(?:еще )?(\d{1,2}) копи(?:и|ю|й)$/)
  if (m && +m[1] && +m[1] <= 12) return { kind: 'copies', value: +m[1] }
  m = t.match(/^сетк[ау] (?:из )?(\d+)(?: карточ(?:ек|ки)| слоев)? по (\d+)(?: в ряд)?(?: интервал (\d+))?$/)
  if (m) {
    const grid = { count: +m[1], columns: +m[2], gap: Number(m[3] ?? 16) }
    if (validGrid(grid)) return { kind: 'grid', grid }
  }
}
export function description(i: Intent) {
  switch (i.kind) {
    case 'front':
      return 'Frame ' + i.number + ' · На передний план'
    case 'grid':
      return i.grid.count + ' слоёв · ' + i.grid.columns + ' в ряд · ' + i.grid.gap + ' px'
    case 'rect':
      return 'Прямоугольник ' + i.width + ' × ' + i.height
    case 'vertical':
      return 'Вертикальный Auto Layout'
    case 'horizontal':
      return 'Горизонтальный Auto Layout'
    case 'wrapFrame':
      return 'Обернуть во фрейм'
    case 'primary':
      return 'Привязать основной цвет'
    default:
      return (
        { padding: 'Отступы', gap: 'Интервал', font: 'Размер текста', radius: 'Радиус', copies: 'Копии' }[
          i.kind
        ] +
        ' · ' +
        i.value +
        (i.kind === 'copies' ? '' : ' px')
      )
  }
}
