import type { Hand, Mode } from './types'

// Отсчёт идёт только по свежим кадрам одной и той же кисти.
export class Hold {
  private key = ''
  private since = 0
  private last = 0
  progress = 0
  reset() {
    this.key = ''
    this.progress = 0
  }
  check(key: string, time: number, duration: number) {
    if (!key) {
      this.reset()
      return false
    }
    if (key !== this.key || time - this.last > 160 || time <= this.last) {
      this.since = time
      this.key = key
    }
    this.last = time
    this.progress = Math.min(1, (time - this.since) / duration)
    if (this.progress < 1) return false
    this.reset()
    return true
  }
}

export const defaultSteps: Record<Mode, number> = {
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

// Жест определяет инструмент до захвата. После захвата режим и цель неизменны.
export function toolFor(hands: Hand[]): Mode | undefined {
  if (!hands.length) return
  if (hands.every((h) => h.pose === 'open')) return 'browse'
  if (hands.length === 2) {
    if (hands.every((h) => h.pose === 'pinch')) return 'size'
    if (hands.some((h) => h.pose === 'open') && hands.some((h) => h.pose === 'pinch')) return 'rotate'
    return
  }
  const [h] = hands
  if (h.pose === 'point') return 'select'
  if (h.pose === 'pinch') return 'move'
  if (h.pose === 'thumb') return 'copy'
  if (h.pose === 'two') return h.x < 0.36 ? 'gap' : h.x > 0.64 ? 'radius' : 'padding'
}
