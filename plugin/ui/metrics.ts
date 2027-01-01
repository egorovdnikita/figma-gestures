import type { State } from '../../shared/types'

// Метрика заканчивается обновлением DOM. Координаты и содержимое документа не сохраняются.
export function metrics(status: HTMLElement) {
  let last = 0
  let started = 0
  let video = false
  let delays: number[] = []
  return (state?: State, shown = false) => {
    if (!state?.ready || video !== shown) {
      video = shown
      started = 0
      last = 0
      delays = []
      status.removeAttribute('title')
      if (!state?.ready) return
    }
    const stamp = state.frameTime
    if (!stamp || stamp <= last) return
    last = stamp
    const now = Date.now()
    if (!started) {
      status.title = 'Измеряю частоту и задержку за 60 секунд…'
      started = now
    }
    if (now - started >= 60_000) {
      const count = delays.length
      if (count) {
        delays.sort((a, b) => a - b)
        const ms = (delays[Math.floor((count - 1) / 2)] + delays[Math.floor(count / 2)]) / 2
        status.title = `За 60 с ${video ? 'с видео' : 'без видео'} · ${(count / 60).toFixed(1)} событий/с · медиана задержки ${ms} мс`
      }
      started = now
      delays = []
    }
    delays.push(now - stamp)
  }
}
