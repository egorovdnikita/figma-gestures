import { authenticate, unbase64, type Control, type Sample } from '../../shared/camera'
import { PLUGIN_WS_URL, receiver, encode } from '../../shared/protocol'
import type { Command, State } from '../../shared/types'

declare const __INSTALLATION__: string
let outbound = 0
export function send(command: Command) {
  parent.postMessage({ pluginMessage: encode(++outbound, command) }, '*')
}
export type Issue =
  'offline' | 'lost' | 'busy' | 'missing' | 'denied' | 'version' | 'occupied' | 'trust' | 'main' | 'stalled' | 'invalid' | 'delayed'
export type Session = {
  stage: 'connecting' | 'standby' | 'request' | 'permission' | 'calibration' | 'ready' | 'offline'
  error?: Issue
}
export function connection(
  onSession: (s: Session) => void,
  onState: (s: State) => void,
  onSample: (s: Sample) => void,
  key = unbase64(__INSTALLATION__),
) {
  const fromMain = receiver('ui')
  let stage: Session['stage'] = 'connecting',
    socket: WebSocket | undefined,
    codec: ReturnType<typeof authenticate> | undefined
  let lastMain = 0,
    lastProbe = 0,
    lastFrame = 0,
    lastStamp = 0,
    live = false,
    visible = false
  let awaitingMain = false
  const update = (next: Session['stage'], error?: Issue) => {
    stage = next
    onSession({ stage, error })
  }
  function write(cmd: Control) {
    if (!codec || socket?.readyState !== WebSocket.OPEN) throw Error('closed')
    socket.send(codec.seal(cmd) as Uint8Array<ArrayBuffer>)
  }
  function drop(error?: Issue) {
    const old = socket
    if (old && live && old.readyState === WebSocket.OPEN)
      try {
        write('stop')
      } catch {}
    socket = codec = undefined
    visible = live = awaitingMain = false
    lastFrame = lastStamp = 0
    old?.close()
    send({ type: 'disconnect' })
    update('offline', error)
  }
  const fail = (error: Issue) => drop(error)
  window.addEventListener('message', (event) => {
    if (
      event.source !== parent &&
      event.source !== null &&
      event.source !== window &&
      event.origin !== 'https://www.figma.com'
    )
      return
    const s = fromMain(event.data?.pluginMessage)
    if (!s) return
    lastMain = performance.now()
    if (awaitingMain && live) {
      awaitingMain = false
      try {
        write('pong')
      } catch {
        return fail('lost')
      }
    }
    onState(s)
  })
  function check() {
    if (!socket) return
    const now = performance.now()
    if (now - lastProbe > 3800) return fail(live ? 'delayed' : 'offline')
    if (live && now - lastMain > 3600) return fail('main')
    if ((stage === 'calibration' || stage === 'ready') && now - lastFrame > 3300) return fail('stalled')
  }
  window.setInterval(check, 400)
  function connect(enable = false) {
    if (socket) return
    update('connecting')
    lastProbe = lastMain = performance.now()
    let c: WebSocket
    try {
      c = new WebSocket(PLUGIN_WS_URL)
    } catch {
      return fail('offline')
    }
    socket = c
    c.binaryType = 'arraybuffer'
    c.onclose = () => {
      if (socket === c) fail(live ? 'lost' : codec ? 'trust' : 'offline')
    }
    c.onmessage = (event) => {
      if (socket !== c) return
      try {
        if (!codec) {
          if (typeof event.data !== 'string' || !event.data.startsWith('gc2.')) return fail('version')
          codec = authenticate(key, event.data)
          c.send(codec.proof)
          return
        }
        if (!(event.data instanceof ArrayBuffer)) return fail('version')
        const m = codec.open(event.data)
        if (!live) {
          if (m === 'occupied') return fail('occupied')
          if (m !== 'online') return fail('trust')
          lastProbe = lastMain = performance.now()
          live = true
          send({ type: 'connect' })
          update('standby')
          if (enable) start()
          return
        }
        if (m === 'probe') {
          check()
          if (!live) return
          lastProbe = performance.now()
          awaitingMain = true
          send({ type: 'tick' })
          return
        }
        if (m === 'busy' || m === 'missing' || m === 'denied') return fail(m)
        if (m === 'permission' && stage === 'request') return update('permission')
        if (m === 'running' && (stage === 'request' || stage === 'permission')) {
          lastFrame = performance.now()
          send({ type: 'paired' })
          send({ type: 'ready' })
          update('ready')
          return
        }
        if (typeof m === 'string' || (stage !== 'calibration' && stage !== 'ready')) return fail('version')
        const age = Date.now() - m.time
        if (m.time <= lastStamp || age > 200 || age < -50) return
        lastStamp = m.time
        lastFrame = performance.now()
        if (!visible) delete m.jpeg
        onSample(m)
      } catch {
        return fail(live ? 'invalid' : 'trust')
      }
    }
  }
  function start() {
    if (!live) {
      connect(true)
      return
    }
    if (stage !== 'standby') return
    update('request')
    try {
      write('start')
    } catch {
      fail('lost')
    }
  }
  function show(value: boolean) {
    if (!live || visible === value || !['calibration', 'ready'].includes(stage)) return
    visible = value
    try {
      write(value ? 'show' : 'hide')
    } catch {
      fail('lost')
    }
  }
  function calibrated() {
    if (stage !== 'calibration') return
    show(false)
    if (!live) return
    send({ type: 'ready' })
    update('ready')
  }
  function restart() {
    if (stage !== 'ready') return
    send({ type: 'connect' })
    send({ type: 'paired' })
    update('calibration')
  }
  function disconnect() {
    drop()
    connect()
  }
  window.addEventListener('pagehide', () => drop())
  return { start, connect, disconnect, show, calibrated, restart, check }
}
