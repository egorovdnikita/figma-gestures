import test from 'node:test'
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { makeBridge } from '../bridge/server'
import { encode, receiver, HOST } from '../shared/protocol'
import { Gesture } from '../shared/gesture'
import type { FromCamera, FromPlugin } from '../shared/types'
import { createServer } from 'node:net'
async function fixture(t: test.TestContext) {
  let time = Date.now()
  const free = createServer().listen(0, HOST)
  await once(free, 'listening')
  const addr = free.address()
  if (!addr || typeof addr === 'string') throw Error()
  await new Promise<void>((r) => free.close(() => r()))
  const port = addr.port
  const bridge = makeBridge({ port, now: () => time, log: () => {} })
  bridge.server.listen(port, HOST)
  await once(bridge.server, 'listening')
  t.after(bridge.stop)
  const host = HOST + ':' + port
  async function peer(kind: 'plugin' | 'camera') {
    const socket = new WebSocket('ws://' + host, { origin: kind === 'plugin' ? 'null' : 'http://' + host })
    const receive = receiver(kind)
    let seq = 0
    const messages: any[] = [],
      waiters: ((v: any) => void)[] = []
    socket.on('message', (raw) => {
      const msg = receive(raw.toString())
      const cb = waiters.shift()
      if (cb) cb(msg)
      else messages.push(msg)
    })
    await once(socket, 'open')
    return {
      socket,
      send: (b: FromCamera | FromPlugin) => socket.send(encode(++seq, b)),
      next: async () => (messages.length ? messages.shift() : new Promise<any>((r) => waiters.push(r))),
    }
  }
  const panel = await peer('plugin')
  panel.send({ type: 'connect' })
  const { code } = await panel.next()
  assert.match(code, /^\d{6}$/)
  const pair = async (c = code) => {
    const cam = await peer('camera')
    cam.send({ type: 'pair', code: c })
    return cam
  }
  return {
    panel,
    peer,
    pair,
    code,
    advance: (dt: number) => {
      time += dt
      return time
    },
    check: bridge.check,
  }
}
test(
  'WebSocket → передача жеста Gap, запрет перехвата и остановка при выходе',
  { timeout: 4500 },
  async (t) => {
    const { panel, peer, pair, advance } = await fixture(t)
    const cam = await pair()
    assert.equal((await cam.next()).type, 'paired')
    assert.equal((await panel.next()).type, 'paired')
    const second = await peer('plugin')
    second.send({ type: 'connect' })
    assert.equal((await second.next()).type, 'error')
    assert.equal((await (await pair()).next()).type, 'error')
    cam.send({ type: 'ready' })
    assert.equal((await panel.next()).type, 'ready')
    const g = new Gesture()
    for (let i = 0; i <= 16; i++) {
      cam.send({
        type: 'frame',
        time: advance(50),
        hands: [{ id: 1, x: 0.2, y: 0.2, angle: 0, spread: i > 5 ? 0.62 : 0.5, pose: 'two' }],
      })
      const frame = await panel.next()
      assert.equal(frame.type, 'frame')
      g.update(frame, 'gap', 4, 100, 100)
    }
    assert.equal(g.phase, 'review')
    assert.equal(g.change.delta, 4)
    panel.socket.close()
    assert.equal((await cam.next()).type, 'error')
    assert.equal((await (await pair()).next()).type, 'error')
  },
)
test('После 5 ошибок даже правильный код не принимается', { timeout: 3000 }, async (t) => {
  const { pair, panel, code } = await fixture(t)
  for (let i = 0; i < 5; i++)
    assert.equal((await (await pair(code === '000000' ? '123456' : '000000')).next()).type, 'error')
  assert.equal((await panel.next()).type, 'error')
  assert.equal((await (await pair()).next()).type, 'error')
})
test('Срок кода — 120 секунд', { timeout: 3000 }, async (t) => {
  const { pair, panel, advance } = await fixture(t)
  advance(120000)
  assert.equal((await (await pair()).next()).type, 'error')
  assert.equal((await panel.next()).type, 'error')
})
test('Последовательность, назначение, версия, формат, запрет посторонних полей', () => {
  const read = receiver('fromCamera')
  const valid = encode(1, { type: 'pair', code: '123456' })
  assert.equal(read(encode(2, { type: 'ping' })), null)
  assert.equal(read(valid.replace('"v":1', '"v":2')), null)
  assert.equal(read(encode(1, { type: 'apply', tx: 1 })), null)
  assert.equal(read(encode(1, { type: 'pair', code: '123456', nodeId: '42' } as any)), null)
  assert.ok(read(valid))
  assert.equal(read(valid), null)
  assert.equal(
    read(
      encode(2, {
        type: 'frame',
        time: 1,
        hands: [{ id: 1, x: 2, y: 0.4, pose: 'open', angle: 0, spread: 1 }],
      }),
    ),
    null,
  )
  assert.equal(receiver('main')(encode(1, { type: 'ready', code: 'abc' } as any)), null)
})
test('Действующий код принимается на 119-й секунде при живой панели', { timeout: 3000 }, async (t) => {
  const { pair, panel, advance, check } = await fixture(t)
  for (let i = 0; i < 119; i++) {
    advance(1000)
    panel.send({ type: 'ping' })
    assert.equal((await panel.next()).type, 'pong')
    check()
  }
  const peer = await pair()
  assert.equal((await peer.next()).type, 'paired')
  assert.equal((await panel.next()).type, 'paired')
  peer.socket.close()
  assert.equal((await panel.next()).type, 'error')
})
test(
  'Мост закрывает сеанс при попытке передать ID слоя или команду из камеры',
  { timeout: 3000 },
  async (t) => {
    const { pair, panel } = await fixture(t)
    const peer = await pair()
    await panel.next()
    await peer.next()
    peer.socket.send(encode(2, { type: 'apply', tx: 1 }))
    assert.equal((await peer.next()).type, 'error')
    assert.equal((await panel.next()).type, 'error')
  },
)
test(
  'Фоновая панель без JS-таймеров сохраняет код 119 с, после сопряжения проверка связи обязательна',
  { timeout: 3000 },
  async (t) => {
    const { pair, panel, advance, check } = await fixture(t)
    advance(119000)
    check()
    const peer = await pair()
    assert.equal((await peer.next()).type, 'paired')
    assert.equal((await panel.next()).type, 'paired')
    check()
    advance(4600)
    peer.send({ type: 'ping' })
    assert.equal((await peer.next()).type, 'pong')
    check()
    assert.equal((await peer.next()).type, 'error')
  },
)
