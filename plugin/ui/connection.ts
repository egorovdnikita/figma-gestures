import { beginPairing } from '../../shared/pairing'
import { desktopPacket } from './desktop'
import { aimPacket } from './aim'
import { authenticate, base64, unbase64, type Control, type Sample } from '../../shared/camera'
import { PLUGIN_WS_URL, receiver, encode, validCredential } from '../../shared/protocol'
import type { Command, State } from '../../shared/types'

let outbound = 0
export function send(command: Command) {
  parent.postMessage({ pluginMessage: encode(++outbound, command) }, '*')
}
export type Issue =
  | 'cancelled'
  | 'expired'
  | 'retry'
  | 'offline'
  | 'lost'
  | 'busy'
  | 'missing'
  | 'denied'
  | 'version'
  | 'occupied'
  | 'trust'
  | 'main'
  | 'stalled'
  | 'invalid'
  | 'delayed'
export type Session = {
  code?: string
  stage: 'confirm' | 'connecting' | 'standby' | 'request' | 'permission' | 'calibration' | 'ready' | 'offline'
  error?: Issue
}
export function connection(
  onSession: (s: Session) => void,
  onState: (s: State) => void,
  onSample: (s: Sample) => void,
  key?: Uint8Array,
) {
  let restore = 0,
    restored = !!key
  const fromMain = receiver('ui')
  let stage: Session['stage'] = 'connecting',
    socket: WebSocket | undefined,
    codec: ReturnType<typeof authenticate> | undefined
  let lastMain = 0,
    lastProbe = 0,
    lastFrame = 0,
    lastStamp = 0,
    live = false
  let voice = false
  let speechHint = '',
    speechUntil = 0
  function speechMessage(value: string) {
    speechHint = value
    speechUntil = Date.now() + 4500
  }
  let loadingSince = 0
  let awaitingMain = false
  let aimStatus = 'нет указания'
  let aimCount = 0,
    cleared = 0,
    gaps = 0,
    dropped = 0
  let visibleAim = false
  let editor: number[] | undefined
  function inEditor() {
    if (document.hidden) return false
    if (!editor) return document.hasFocus()
    const rect = [window.screenX, window.screenY, window.outerWidth, window.outerHeight]
    return editor.length === 4 && editor.every((v, i) => Math.abs(v - rect[i]) <= 3)
  }
  function overlay(state?: State) {
    // Срок действия позы и срок жизни окна независимы. Только явный выход
    // из режима, потеря фокуса редактора или остановка должны снять панели.
    const pinned = state?.ready && state.active && state.handsFree && stage === 'ready' && inEditor()
    const packet =
      state &&
      stage === 'ready' &&
      (state.desktop || state.map?.pointing) &&
      !document.hidden &&
      (state.handsFree ? inEditor() : document.hasFocus())
        ? state.desktop
          ? desktopPacket(
              state,
              window,
              Date.now(),
              document.documentElement.classList.contains('figma-dark'),
            )
          : aimPacket(state, window, Date.now())
        : undefined
    if (!packet && pinned) return
    if (!packet && !visibleAim) return
    if (!packet) cleared++
    if (packet) aimCount++
    visibleAim = !!packet
    try {
      write(packet ?? 'clearAim')
    } catch {
      fail('lost')
    }
  }
  window.addEventListener('blur', () => {
    if (!editor || !inEditor()) overlay()
  })
  window.addEventListener('visibilitychange', () => {
    if (document.hidden) overlay()
  })
  const update = (next: Session['stage'], error?: Issue, code?: string) => {
    stage = next
    onSession({ stage, error, code })
  }
  function write(cmd: Control) {
    if (!codec || socket?.readyState !== WebSocket.OPEN) throw Error('closed')
    socket.send(codec.seal(cmd) as Uint8Array<ArrayBuffer>)
  }
  function drop(error?: Issue) {
    voice = false
    speechHint = ''
    const old = socket
    if (old && live && old.readyState === WebSocket.OPEN)
      try {
        write('stop')
      } catch {}
    visibleAim = false
    socket = codec = undefined
    live = awaitingMain = false
    lastFrame = lastStamp = 0
    old?.close()
    send({ type: 'disconnect' })
    editor = undefined
    aimCount = cleared = gaps = dropped = 0
    aimStatus = 'нет указания'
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
    const message = event.data?.pluginMessage
    if (
      restore &&
      message &&
      typeof message === 'object' &&
      Object.keys(message).length === 2 &&
      message.request === restore &&
      'localCamera' in message
    ) {
      restore = 0
      if (validCredential(message.localCamera)) key = unbase64(message.localCamera)
      restored = true
      connect()
      return
    }
    const s = fromMain(message)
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
    const listen = !!s.listening && s.active && s.ready && stage === 'ready' && inEditor()
    if (s.listening && !listen) send({ type: 'mute' })
    if (voice !== listen) {
      voice = listen
      if (voice) speechMessage('')
      try {
        write(listen ? 'listen' : 'mute')
      } catch {
        return fail('lost')
      }
    }
    overlay(s)
    onState(s)
  })
  function check() {
    if (restore && performance.now() - loadingSince >= 3200) {
      restore = 0
      restored = true
      connect()
    }
    if (!socket) return
    const now = performance.now()
    if (stage === 'confirm') {
      if (now - lastProbe >= 60000) fail('expired')
      return
    }
    if (now - lastProbe > 3800) return fail(live ? 'delayed' : 'offline')
    if (live && now - lastMain > 3600) return fail('main')
    if ((stage === 'calibration' || stage === 'ready') && now - lastFrame > 3300) return fail('stalled')
  }
  window.setInterval(check, 400)
  function connect(enable = false) {
    if (!restored) {
      if (!restore) {
        loadingSince = performance.now()
        restore = crypto.getRandomValues(new Uint32Array(1))[0] || 1
        send({ type: 'loadCamera', request: restore })
      }
      return
    }
    let local = key
    const remember = !local
    let hello = ''
    let pairing: ReturnType<typeof beginPairing> | undefined
    let confirmation: ReturnType<ReturnType<typeof beginPairing>['verify']> | undefined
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
      if (socket === c)
        fail(live ? 'lost' : codec ? 'trust' : confirmation ? 'cancelled' : pairing ? 'version' : 'offline')
    }
    c.onmessage = (event) => {
      if (socket !== c) return
      try {
        if (!codec) {
          const message = event.data
          if (typeof message !== 'string') return fail('version')
          if (!hello) {
            if (!message.startsWith('gc4.')) return fail('version')
            hello = message
            if (!local) {
              pairing = beginPairing(hello)
              c.send(pairing.request)
              return
            }
          } else {
            if (['occupied', 'cancelled', 'expired', 'retry'].includes(message)) return fail(message as Issue)
            if (pairing) {
              confirmation = pairing.verify(message)
              pairing = undefined
              lastProbe = performance.now()
              update('confirm', undefined, confirmation.code)
              c.send(confirmation.reveal)
              return
            }
            if (!confirmation || performance.now() - lastProbe >= 60000) return fail('expired')
            local = confirmation.open(message)
            confirmation = undefined
            lastProbe = performance.now()
            update('connecting')
          }
          codec = authenticate(local, hello)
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
          if (remember) {
            if (!local) return fail('trust')
            key = local
            send({ type: 'saveCamera', credential: base64(local) })
          }
          update('standby')
          if (enable && !remember) start()
          return
        }
        if (typeof m === 'string' && m.startsWith('aim') && (stage === 'ready' || stage === 'calibration')) {
          if (m === 'aimIdle') gaps++
          if (['aimWindow', 'aimBounds', 'aimScreen'].includes(m)) dropped++
          aimStatus = (
            {
              aimShown: 'виден',
              aimIdle: 'жду кадр',
              aimInactive: 'Figma в фоне',
              aimWindow: 'нет окна',
              aimBounds: 'границы окна',
              aimScreen: 'нет экрана',
              aimLate: 'задержка',
            } as Record<string, string>
          )[m]
          return
        }
        if (typeof m === 'string' && m.startsWith('speech')) {
          if (!voice || stage !== 'ready' || !inEditor()) return
          if (m === 'speechRequest' || m === 'speechListening') {
            speechMessage(m === 'speechRequest' ? 'Разреши доступ в macOS' : 'Слушаю · «Отступы 16»')
            return
          }
          if (m.startsWith('speech:')) {
            const time = Number(m.slice(7, 20))
            if (Math.abs(Date.now() - time) <= 1000) {
              speechMessage('')
              send({ type: 'speech', time, phrase: m.slice(21) })
              return
            }
          }
          speechMessage(
            m === 'speechDenied'
              ? 'Разреши речь и микрофон в macOS'
              : m === 'speechUnavailable'
                ? 'Локальная речь недоступна'
                : 'Не расслышал. Повтори команду',
          )
          send({ type: 'mute' })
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
        // Панель работает только с точками, в том числе при калибровке.
        delete m.jpeg
        editor = m.editor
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
  function calibrated() {
    if (stage !== 'calibration') return
    if (!live) return
    send({ type: 'ready' })
    update('ready')
  }
  function restart() {
    if (stage !== 'ready') return
    overlay()
    send({ type: 'connect' })
    send({ type: 'paired' })
    update('calibration')
  }
  function reconnect() {
    if (socket || stage !== 'offline') return
    key = undefined
    connect()
  }
  function disconnect() {
    if (stage === 'confirm') return drop('cancelled')
    drop()
    connect()
  }
  window.addEventListener('pagehide', () => drop())
  return {
    start,
    reconnect,
    connect,
    disconnect,
    calibrated,
    restart,
    check,
    inEditor,
    speechInfo: () => (voice || Date.now() < speechUntil ? speechHint : ''),
    aimInfo: () =>
      'отправлено ' +
      aimCount +
      ' · указатель: ' +
      aimStatus +
      ' · пауз кадров ' +
      gaps +
      ' · снятий ' +
      cleared +
      ' · ошибок окна ' +
      dropped,
  }
}
