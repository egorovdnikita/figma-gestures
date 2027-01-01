import type { State } from '../../shared/types'

// В памяти сеанса остаётся по одному завершённому замеру для каждого режима видео.
export function metrics(status: HTMLElement) {
  let last = 0
  let started: number | undefined
  let video = false
  let delays: number[] = []
  let seconds = -1
  const results = new Map<boolean, string>()

  function suspend() {
    started = undefined
    delays = []
    seconds = -1
    if (results.size) status.title = [...results.values()].join('\n')
    else status.removeAttribute('title')
  }

  function measure(state?: State, shown = false) {
    if (!state?.ready) {
      results.clear()
      last = 0
      suspend()
      return
    }
    if (shown !== video) {
      video = shown
      suspend()
    }
    const stamp = state.frameTime
    if (!stamp || stamp <= last) return
    last = stamp
    const now = Date.now()
    started ??= now
    const elapsed = now - started
    if (elapsed >= 60_000 || elapsed < 0) {
      const count = delays.length
      if (count && elapsed >= 60_000) {
        delays.sort((a, b) => a - b)
        const ms = (delays[Math.floor((count - 1) / 2)] + delays[Math.floor(count / 2)]) / 2
        results.set(
          video,
          `За 60 с ${video ? 'с видео' : 'без видео'} · ${(count / 60).toFixed(1)} событий/с · медиана задержки ${ms} мс`,
        )
      }
      suspend()
      started = now
    }
    delays.push(now - stamp)
    const progress = Math.floor((now - started) / 1000)
    if (!results.has(video) && progress !== seconds) {
      seconds = progress
      status.title = [
        `Измеряю ${video ? 'с видео' : 'без видео'} · ${seconds} из 60 с`,
        ...results.values(),
      ].join('\n')
    }
  }
  return Object.assign(measure, { suspend })
}
