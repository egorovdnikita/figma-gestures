import type { State } from '../../shared/types'

// Метрика заканчивается обновлением DOM. Координаты и содержимое документа не сохраняются.
export function metrics(status: HTMLElement) {
  let last = 0
  let started = 0
  let complete = false
  let delays: number[] = []
  return (state?: State) => {
    if (!state?.active) {
      started = 0
      last = 0
      delays = []
      if (!state?.ready || !complete) status.removeAttribute('title')
      return
    }
    const stamp = state.frameTime
    if (!stamp || stamp <= last) return
    last = stamp
    const now = Date.now()
    if (!started) {
      complete = false
      status.title = 'Измеряю частоту и задержку за 60 секунд…'
      started = now
    }
    if (now - started >= 60_000) {
      const count = delays.length
      if (count) {
        delays.sort((a, b) => a - b)
        const ms = (delays[Math.floor((count - 1) / 2)] + delays[Math.floor(count / 2)]) / 2
        status.title = `За 60 с · ${(count / 60).toFixed(1)} событий/с · медиана задержки ${ms} мс`
        complete = true
      }
      started = now
      delays = []
    }
    delays.push(now - stamp)
  }
}
