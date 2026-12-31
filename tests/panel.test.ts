import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { runInNewContext } from 'node:vm'
import { encode, receiver, PLUGIN_WS_URL } from '../shared/protocol'
import type { State, ToPlugin } from '../shared/types'
import { metrics } from '../plugin/ui/metrics'

async function setup() {
  const code = (
    await build({
      entryPoints: ['plugin/ui/connection.ts'],
      bundle: true,
      format: 'iife',
      globalName: 'link',
      write: false,
    })
  ).outputFiles[0].text
  let now = 10000
  let id = 0,
    seq = 0
  const read = receiver('main'),
    readWS = receiver('fromPlugin')
  const callbacks: Record<string, Function> = {}
  const events: string[] = []
  const window = {
    setInterval: (f: Function) => {
      callbacks.beat = f
      return 1
    },
    addEventListener: (n: string, f: Function) => {
      callbacks[n] = f
    },
  }
  const parent = {
    postMessage: ({ pluginMessage }: { pluginMessage: string }) => {
      const m = read(pluginMessage)
      assert.ok(m)
      events.push(m.type)
    },
  }
  let socket: Socket
  class Socket {
    static OPEN = 1
    readyState = 1
    reply = true
    status?: number
    onmessage!: (e: { data: string }) => void
    onopen!: () => void
    packets: any[] = []
    constructor(url: string) {
      assert.equal(url, PLUGIN_WS_URL)
      socket = this
    }
    send(s: string) {
      const m = readWS(s)
      assert.ok(m)
      this.packets.push(m)
      if (m.type === 'ping' && this.reply) this.emit({ type: 'pong' })
    }
    emit(m: ToPlugin) {
      this.onmessage({ data: encode(++seq, m) })
    }
    close(status?: number) {
      this.status = status
      this.readyState = 3
    }
  }
  const states: State[] = []
  const api = runInNewContext(code + ';link', {
    window,
    parent,
    WebSocket: Socket,
    clearInterval: () => {},
    Date: { now: () => now },
  })
  const panel = api.connection(
    () => {},
    (s: State) => states.push(s),
  )
  panel.connect()
  socket!.onopen()
  const tick = () => {
    now += 1000
    callbacks.beat()
  }
  const update = (active = false) => {
    const state: State = {
      type: 'state',
      active,
      ready: true,
      tracking: active,
      mode: 'gap',
      axis: 'all',
      step: 4,
      target: { name: 'Card', type: 'FRAME' },
      hint: '',
      progress: 0,
      frameTime: active ? now - 10 : undefined,
    }
    callbacks.message({ source: null, data: { pluginMessage: encode(++id, state) } })
  }
  return {
    socket: socket!,
    tick,
    events,
    update,
    states,
    advance: (ms: number) => {
      now += ms
    },
  }
}
test('Панель сохраняет код всё время ожидания и отключается при зависании main после сопряжения', async () => {
  const { tick, socket, events } = await setup()
  socket.emit({ type: 'code', code: '000123' })
  for (let i = 0; i < 119; i++) tick()
  assert.equal(socket.readyState, 1)
  socket.emit({ type: 'paired' })
  for (let i = 0; i < 4; i++) tick()
  assert.equal(socket.readyState, 3)
  assert.equal(events.at(-1), 'disconnect')
})
test('Панель принимает пересланный ответ Desktop без source, наружу уходят только отметки времени', async () => {
  const { tick, socket, update, states } = await setup()
  socket.emit({ type: 'code', code: '000123' })
  socket.emit({ type: 'paired' })
  socket.emit({ type: 'ready' })
  for (let i = 0; i < 8; i++) {
    tick()
    update(true)
  }
  assert.equal(socket.readyState, 1)
  assert.equal(states.length, 8)
  const stamps = socket.packets.filter((p) => p.type === 'rendered')
  assert.equal(stamps.length, 8)
  assert.deepEqual(Object.keys(stamps[0]).sort(), ['end', 'time', 'type'])
  assert.equal(stamps[0].end - stamps[0].time, 10)
})
test('Панель без setInterval отвечает на probe, проверяет main и отключается при его зависании', async () => {
  const { socket, advance, events, update } = await setup()
  socket.emit({ type: 'code', code: '000123' })
  socket.emit({ type: 'paired' })
  for (let i = 0; i < 60; i++) {
    advance(1000)
    socket.emit({ type: 'probe' })
    assert.equal(events.at(-1), 'tick')
    update()
    assert.equal(socket.readyState, 1)
  }
  assert.equal(events.filter((e) => e === 'tick').length, 60)
  assert.equal(socket.packets.filter((p) => p.type === 'ping').length, 60)
  for (let i = 0; i < 4; i++) {
    advance(1000)
    socket.emit({ type: 'probe' })
  }
  assert.equal(socket.readyState, 3)
  assert.equal(socket.status, 4001)
  assert.equal(events.at(-1), 'disconnect')
})
test('Запросы без ответного pong не маскируют отказ канала панели', async () => {
  const { socket, advance, update } = await setup()
  socket.emit({ type: 'code', code: '000123' })
  socket.emit({ type: 'paired' })
  socket.reply = false
  for (let i = 0; i < 4; i++) {
    advance(1000)
    update()
    socket.emit({ type: 'probe' })
  }
  assert.equal(socket.readyState, 3)
  assert.equal(socket.status, 4002)
})
test('Метрика обновления панели считает только новые состояния за 60 секунд', (t) => {
  let now = 10000
  t.mock.method(Date, 'now', () => now)
  const label = {
    title: '',
    removeAttribute(this: { title: string }) {
      this.title = ''
    },
  } as unknown as HTMLElement
  const measure = metrics(label)
  for (let i = 0; i <= 1200; i++) {
    now += 50
    const s = { active: true, ready: true, frameTime: now - 28 } as State
    measure(s)
    measure(s)
  }
  assert.match(label.title, /20.0 событий\/с.*28 мс/)
})

test('Переход к перемещению разрешён только из панели по действующему формату', () => {
  const body = { type: 'moveSelection', token: 7, step: 1 } as const
  const raw = encode(1, body)
  assert.deepEqual(receiver('main')(raw), body)
  for (const dest of ['fromPlugin', 'fromCamera', 'plugin', 'camera', 'ui'] as const)
    assert.equal(receiver(dest)(raw), null)
  for (const invalid of [{ token: 0 }, { step: 0 }, { step: 15 }, { id: 'card' }, { token: undefined }])
    assert.equal(receiver('main')(JSON.stringify({ v: 1, seq: 1, body: { ...body, ...invalid } })), null)
})
