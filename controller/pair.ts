import type { Hand } from '../shared/types'

// Видимость пары и совпадение ID — разные величины. Если Vision отдаёт
// одну кисть, нельзя заключить, что это именно перекрытие.
export class PairStats {
  private pair = ''
  private seenAt = 0
  private missing = false
  private blocked = false
  breaks = 0
  returns = 0
  conflicts = 0
  changes = 0
  private pinchSince?: number
  longestPinch = 0
  observe(hands: Hand[], ambiguous: boolean, at: number) {
    if (ambiguous && !this.blocked) this.conflicts++
    this.blocked = ambiguous
    if (hands.length === 2) {
      const ids = hands
        .map((h) => h.id)
        .sort((a, b) => a - b)
        .join(',')
      if (hands.every((h) => h.pose === 'pinch')) {
        if (this.pair !== ids || at - this.seenAt > 160) this.pinchSince = at
        this.pinchSince ??= at
        this.longestPinch = Math.max(this.longestPinch, Math.round(at - this.pinchSince))
      } else this.pinchSince = undefined
      if (this.pair && at - this.seenAt <= 500) {
        if (ids !== this.pair) this.changes++
        else if (this.missing) this.returns++
      }
      this.pair = ids
      this.seenAt = at
      this.missing = false
    } else if (this.pair && !this.missing) {
      this.pinchSince = undefined
      this.missing = true
      this.breaks++
    }
    return (
      'Кистей в кадре ' +
      hands.length +
      ' · пропаданий пары ' +
      this.breaks +
      ' · возвратов до 0,5 с ' +
      this.returns +
      ' · смен ID ' +
      this.changes +
      ' · неоднозначных пересечений ' +
      this.conflicts +
      ' · два щипка до ' +
      this.longestPinch +
      ' мс'
    )
  }
}
