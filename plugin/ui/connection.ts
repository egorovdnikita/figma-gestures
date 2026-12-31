import { PLUGIN_WS_URL, encode, receiver } from '../../shared/protocol'
import type { Command, FromPlugin, State } from '../../shared/types'

let outbound = 0
export function send(command: Command) {
  parent.postMessage({ pluginMessage: encode(++outbound, command) }, '*')
}

export type Session = {
  stage: 'offline' | 'connecting' | 'code' | 'paired' | 'ready'
  code?: string
  error?: string
}

export function connection(onSession: (session: Session) => void, onState: (state: State) => void) {
  const fromMain = receiver('ui')
  let lastState = 0
  let report: ((time: number) => void) | undefined
  window.addEventListener('message', (event) => {
    // Desktop может пересылать сообщения через промежуточный iframe.
    // От редактора принимаем только последовательность валидных состояний.
    if (
      event.source !== parent &&
      event.source !== null &&
      event.source !== window &&
      event.origin !== 'https://www.figma.com'
    )
      return
    const state = fromMain(event.data?.pluginMessage)
    if (state) {
      lastState = Date.now()
      onState(state)
      if (state.active && state.frameTime) report?.(state.frameTime)
    }
  })

  let socket: WebSocket | undefined
  let heartbeat = 0

  function disconnect(error?: string) {
    clearInterval(heartbeat)
    report = undefined
    const old = socket
    socket = undefined
    if (old?.readyState === WebSocket.OPEN && error?.startsWith('Figma не отвечает')) old.close(4001)
    else old?.close()
    send({ type: 'disconnect' })
    onSession({ stage: 'offline', error })
  }

  function connect() {
    if (socket) return
    const offline = 'Запусти npm start в папке проекта и повтори подключение.'
    onSession({ stage: 'connecting' })
    let current: WebSocket
    try {
      current = new WebSocket(PLUGIN_WS_URL)
    } catch {
      disconnect(offline)
      return
    }
    socket = current
    let seq = 0
    let lastPong = Date.now()
    let paired = false
    const fromBridge = receiver('plugin')
    const write = (body: FromPlugin) => current.send(encode(++seq, body))
    let rendered = 0
    report = (time) => {
      const end = Date.now()
      if (
        !paired ||
        current !== socket ||
        current.readyState !== WebSocket.OPEN ||
        time <= rendered ||
        end < time ||
        end - time > 1000
      )
        return
      rendered = time
      write({ type: 'rendered', time, end })
    }
    current.onopen = () => {
      if (current !== socket) return
      lastState = lastPong = Date.now()
      send({ type: 'connect' })
      write({ type: 'connect' })
      heartbeat = window.setInterval(() => {
        const now = Date.now()
        if (paired && now - lastPong >= 4000) return disconnect('Нет ответа от сервиса. Подключись заново.')
        if (paired && now - lastState >= 4000) return disconnect('Figma не отвечает. Перезапусти плагин.')
        if (now - lastState >= 900) send({ type: 'tick' })
        if (current.readyState === WebSocket.OPEN) write({ type: 'ping' })
      }, 1000)
    }
    current.onmessage = (event) => {
      if (current !== socket) return
      const message = fromBridge(event.data)
      if (!message) return disconnect('Ошибка обмена. Подключись заново.')
      switch (message.type) {
        case 'pong':
          lastPong = Date.now()
          break
        case 'code':
          onSession({ stage: 'code', code: message.code })
          break
        case 'paired':
        case 'ready':
          if (message.type === 'paired') {
            paired = true
            lastState = lastPong = Date.now()
          }
          onSession({ stage: message.type })
          send({ type: message.type })
          break
        case 'frame':
          send(message)
          break
        case 'error':
          disconnect(message.message)
          break
      }
    }
    current.onclose = () => {
      if (socket === current) disconnect(seq ? 'Связь прервалась. Подключись заново.' : offline)
    }
  }

  window.addEventListener('pagehide', () => disconnect())
  return { connect, disconnect }
}
