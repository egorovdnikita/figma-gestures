// За один раз worker получает один кадр. Новейший кадр ждёт в очереди
// MediaStreamTrackProcessor (maxBufferSize = 1), остальные отбрасывает Chrome.
export function framePump<Frame extends { close(): void }>(
  input: ReadableStream<Frame>,
  process: (frame: Frame) => void,
  fail: () => void,
) {
  const reader = input.getReader()
  let stopped = false
  let reading = false
  async function next() {
    if (stopped || reading) return
    reading = true
    try {
      const { value, done } = await reader.read()
      if (done) {
        if (!stopped) fail()
        return
      }
      try {
        if (!stopped) process(value)
      } finally {
        // У переданного кадра close() идемпотентен. Если передача не удалась,
        // этот же вызов освобождает ресурс со стороны страницы.
        value.close()
      }
    } catch {
      if (!stopped) fail()
    } finally {
      reading = false
    }
  }
  return {
    next,
    stop() {
      if (stopped) return
      stopped = true
      void reader.cancel().catch(() => {})
    },
  }
}
