import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { encode, receiver } from '../shared/protocol'
import type { FromCamera, ToCamera } from '../shared/types'
import type { Result } from '../controller/worker'

// Исполняем реальный код страницы в изолированном процессе node:test.
// Вместо камеры и браузера используются управляемые источники событий.
class Socket {
  static OPEN = 1
  static latest: Socket
  constructor() {
    Socket.latest = this
  }
  readyState = Socket.OPEN
  bufferedAmount = 0
  onopen!: () => void
  onmessage!: (e: { data: string }) => void
  onclose!: () => void
  incoming = 0
  read = receiver('fromCamera')
  sent: FromCamera[] = []
  send(packet: string) {
    const data = this.read(packet)
    assert.ok(data)
    this.sent.push(data)
  }
  close() {
    this.readyState = 3
  }
  deliver(body: ToCamera) {
    this.onmessage({ data: encode(++this.incoming, body) })
  }
}

class Vision {
  static latest: Vision
  constructor() {
    Vision.latest = this
  }
  stopped = false
  onmessage!: (e: { data: Result }) => void
  messages: unknown[] = []
  postMessage(m: unknown) {
    this.messages.push(m)
  }
  terminate() {
    this.stopped = true
  }
  deliver(data: Result) {
    this.onmessage({ data })
  }
}

class Element {
  hidden = false
  dataset = {}
  value = ''
  textContent = ''
  srcObject: unknown
  onclick!: () => void
  onsubmit!: (event: { preventDefault(): void }) => void
  setAttribute() {}
  reportValidity() {
    return true
  }
  getContext() {
    return { clearRect() {} }
  }
}

test('Страница включает только видео после сопряжения и останавливает его даже при позднем разрешении', async (t) => {
  let permissionRequests = 0,
    released = 0,
    clock = 0
  let fireTimer!: () => void
  type Stream = { getTracks: () => unknown[]; getVideoTracks: () => unknown[] }
  let approve!: () => void
  let deny!: () => void
  const mediaDevices = {
    async getUserMedia(options: MediaStreamConstraints) {
      assert.deepEqual(options, {
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      })
      permissionRequests++
      return new Promise<Stream>((resolve, reject) => {
        const track = { getSettings: () => ({}), stop: () => released++ }
        approve = () => resolve({ getTracks: () => [track], getVideoTracks: () => [track] })
        deny = () => reject(new DOMException('', 'NotAllowedError'))
      })
    },
  }
  const elements = new Map<string, Element>()
  function get(key: string) {
    if (!elements.has(key)) elements.set(key, new Element())
    return elements.get(key)!
  }
  let onVisibility: (() => void) | undefined
  const simulated = {
    window: {
      MediaStreamTrackProcessor: class {
        readable = new ReadableStream()
      },
      setInterval: (cb: () => void) => {
        fireTimer = cb
        return 0
      },
      onpagehide: null,
    },
    document: {
      querySelector: get,
      querySelectorAll: () => [],
      hidden: false,
      addEventListener: (name: string, listener: () => void) => {
        if (name === 'visibilitychange') onVisibility = listener
      },
      removeEventListener: (name: string) => {
        if (name === 'visibilitychange') onVisibility = undefined
      },
    },
    navigator: { mediaDevices },
    WebSocket: Socket,
    Worker: Vision,
    performance: { now: () => clock },
  }
  for (const [name, value] of Object.entries(simulated)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  await import('../controller/main')
  function open() {
    get('input').value = '000123'
    get('form').onsubmit({ preventDefault() {} })
    const socket = Socket.latest
    socket.onopen()
    assert.deepEqual(socket.sent, [{ type: 'pair', code: '000123' }])
    return socket
  }
  function authorize() {
    const socket = open()
    socket.deliver({ type: 'paired' })
    Vision.latest.deliver({ type: 'loaded' })
    return socket
  }
  open().deliver({ type: 'error', message: 'Неверный код' })
  assert.equal(permissionRequests, 0)
  assert.equal(get('#hint').textContent, 'Неверный код')
  const pending = authorize()
  pending.onclose()
  approve()
  await tick()
  assert.equal(released, 1)
  assert.ok(Vision.latest.stopped)
  const denied = authorize()
  deny()
  await tick()
  assert.equal(denied.readyState, 3)
  assert.match(get('#hint').textContent, /Разреши доступ/)
  for (let i = 0; i < 3; i++) {
    const socket = authorize()
    approve()
    await tick()
    const result = { type: 'result', stage: 5, progress: 1, time: Date.now(), hands: [], points: [] } as const
    Vision.latest.deliver({ ...result, hands: [], points: [] })
    Vision.latest.deliver({ ...result, hands: [], points: [] })
    assert.equal(get('#preview').hidden, false)
    assert.equal(get('video').hidden, true)
    assert.equal(get('#moveGuide').hidden, false)
    assert.equal(get('#noHand').hidden, false)
    assert.equal(get('#toggle').textContent, 'Показать камеру')
    assert.deepEqual(Vision.latest.messages, [{ preview: true }])
    assert.deepEqual(
      socket.sent.map((e) => e.type),
      ['pair', 'ready', 'frame', 'frame'],
    )
    get('#toggle').onclick()
    assert.equal(get('video').hidden, false)
    assert.equal(get('#preview').hidden, false)
    get('#toggle').onclick()
    assert.equal(get('video').hidden, true)
    assert.equal(get('#preview').hidden, false)
    assert.deepEqual(Vision.latest.messages, [{ preview: true }])
    simulated.document.hidden = true
    onVisibility!()
    assert.deepEqual(Vision.latest.messages.at(-1), { preview: false })
    Vision.latest.deliver({ ...result, hands: [], points: [] })
    assert.equal(socket.sent.at(-1)?.type, 'frame')
    simulated.document.hidden = false
    onVisibility!()
    assert.deepEqual(Vision.latest.messages.at(-1), { preview: true })
    if (i === 0) get('#disconnect').onclick()
    else if (i === 1) socket.onclose()
    else {
      clock += 1000
      fireTimer()
      assert.equal(socket.sent.at(-1)?.type, 'ping')
      clock += 3100
      fireTimer()
    }
    assert.ok(Vision.latest.stopped)
    assert.equal(socket.readyState, 3)
    assert.equal(get('video').srcObject, null)
    assert.equal(onVisibility, undefined)
    assert.equal(get('#moveGuide').hidden, true)
    assert.equal(get('video').hidden, true)
    assert.equal(released, i + 2)
  }
  await t.test(
    'Фоновая вкладка без setInterval отвечает мосту и отпускает камеру при исчезновении ответов',
    async () => {
      const socket = authorize()
      approve()
      await tick()
      const frame = () =>
        Vision.latest.deliver({
          type: 'result',
          stage: 5,
          progress: 1,
          time: Date.now(),
          hands: [],
          points: [],
        })
      frame()
      for (let i = 0; i < 60; i++) {
        clock += 1000
        frame()
        socket.deliver({ type: 'probe' })
        assert.equal(socket.sent.at(-1)?.type, 'ping')
        socket.deliver({ type: 'pong' })
        assert.equal(socket.readyState, 1)
      }
      assert.equal(socket.sent.filter((m) => m.type === 'ping').length, 60)
      clock += 4000
      frame()
      assert.equal(socket.readyState, 3)
      assert.ok(Vision.latest.stopped)
      assert.equal(get('video').srcObject, null)
      assert.equal(released, 5)
    },
  )
})
