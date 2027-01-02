import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { helper } from './native-host'
import WebSocket from 'ws'
import { setTimeout as pause } from 'node:timers/promises'
import { build } from 'esbuild'
import { runInNewContext } from 'node:vm'
import { receiver, encode, PLUGIN_WS_URL } from '../shared/protocol'
import type { State } from '../shared/types'
import type { Sample } from '../shared/camera'
import type { Session } from '../plugin/ui/connection'
const bundle = build({
  entryPoints: ['plugin/ui/connection.ts'],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'panel',
})
async function setup(hasFocus = true, provisioned = true, port?: number) {
  let now = 10000,
    seq = 0
  const main = receiver('main')
  const events: string[] = [],
    commands: string[] = [],
    sessions: Session[] = [],
    samples: Sample[] = []
  let data: Socket
  const key = randomBytes(32)
  function iv(n: number) {
    const nonce = Buffer.alloc(12)
    nonce.writeUInt32BE(n, 8)
    return nonce
  }
  class Socket {
    static OPEN = 1
    readyState = 1
    hello = randomBytes(32).toString('base64')
    tx = 0
    rx = 0
    nonce = ''
    onmessage!: (m: { data: any }) => void
    onclose!: () => void
    constructor(url: string) {
      assert.equal(url, PLUGIN_WS_URL)
      data = this
    }
    derive(label: string) {
      return createHmac('sha256', key)
        .update('gc4|' + label + '|' + this.hello + '|' + this.nonce)
        .digest()
    }
    send(packet: string | Uint8Array) {
      if (typeof packet === 'string') {
        const [version, nonce, proof] = packet.split('.')
        this.nonce = nonce
        assert.equal(version, 'gc4')
        assert.equal(proof, this.derive('proof').toString('base64'))
      } else {
        const bytes = Buffer.from(packet)
        const d = createDecipheriv('chacha20-poly1305', this.derive('panel'), iv(++this.rx), {
          authTagLength: 16,
        })
        d.setAuthTag(bytes.subarray(-16))
        commands.push(Buffer.concat([d.update(bytes.subarray(0, -16)), d.final()]).toString())
      }
    }
    emit(value: string | object) {
      const c = createCipheriv('chacha20-poly1305', this.derive('camera'), iv(++this.tx), {
        authTagLength: 16,
      })
      const b = Buffer.concat([
        c.update(typeof value === 'string' ? value : JSON.stringify(value)),
        c.final(),
        c.getAuthTag(),
      ])
      this.onmessage({ data: Uint8Array.from(b).buffer })
    }
    authenticate() {
      this.onmessage({ data: 'gc4.' + this.hello })
      this.emit('online')
    }
    close() {
      this.readyState = 3
    }
  }
  const callbacks: Record<string, Function> = {}
  const window = {
    screenX: 1680,
    screenY: 31,
    outerWidth: 1920,
    outerHeight: 942,
    devicePixelRatio: 1,
    setInterval: (cb: Function) => (callbacks.interval = cb),
    addEventListener: (s: string, cb: Function) => (callbacks[s] = cb),
  }
  let saved = ''
  let request = 0
  const parent = {
    postMessage: ({ pluginMessage }: any) => {
      const v = main(pluginMessage)
      assert.ok(v)
      if (v.type === 'loadCamera') request = v.request
      if (v.type === 'saveCamera') saved = v.credential
      events.push(v.type)
    },
  }
  const ctx = {
    crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    atob,
    btoa,
    performance: { now: () => now },
    Date: { now: () => now },
    parent,
    document: {
      hidden: false,
      hasFocus: () => hasFocus,
      documentElement: { classList: { contains: () => false } },
    },
    window,
    WebSocket: port
      ? class extends WebSocket {
          constructor(url: string) {
            assert.equal(url, PLUGIN_WS_URL)
            super('ws://127.0.0.1:' + port)
          }
        }
      : Socket,
  }
  const api = runInNewContext((await bundle).outputFiles[0].text + ';panel', ctx)
  const link = api.connection(
    (s: Session) => sessions.push(s),
    () => {},
    (s: Sample) => samples.push(s),
    provisioned ? key : undefined,
  )
  const update = (patch: Partial<State> = {}) => {
    const s: State = {
      type: 'state',
      mode: 'move',
      axis: 'all',
      step: 1,
      target: { name: 'Never send me', type: 'FRAME' },
      hint: '',
      progress: 0,
      active: false,
      tracking: false,
      ready: false,
      ...patch,
    }
    callbacks.message({ source: null, data: { pluginMessage: encode(++seq, s) } })
  }
  link.connect()
  return {
    link,
    key,
    restore: (localCamera: string | null) =>
      callbacks.message({ source: null, data: { pluginMessage: { request, localCamera } } }),
    callbacks,
    sessions,
    get saved() {
      return saved
    },
    get socket() {
      return data
    },
    events,
    commands,
    get session() {
      return sessions.at(-1)!
    },
    samples,
    update,
    advance: (ms: number) => {
      now += ms
    },
  }
}
test('Обычный старт сразу готов к работе. Пять шагов только при ручной настройке', async () => {
  const h = await setup()
  h.socket.authenticate()
  assert.equal(h.session.stage, 'standby')
  assert.deepEqual(h.commands, [])
  h.link.start()
  h.socket.emit('permission')
  h.socket.emit('running')
  assert.equal(h.session.stage, 'ready')
  assert.deepEqual(h.events, ['connect', 'paired', 'ready'])
  assert.deepEqual(h.commands, ['start'])
  h.link.restart()
  assert.equal(h.session.stage, 'calibration')
  h.link.calibrated()
  h.callbacks.pagehide()
  assert.deepEqual(h.commands, ['start', 'stop'])
  assert.deepEqual(h.events, ['connect', 'paired', 'ready', 'connect', 'paired', 'ready', 'disconnect'])
})
test('Отмена системного запроса игнорирует запоздалый ответ. Новое соединение ждёт явного старта', async () => {
  const h = await setup(),
    old = h.socket
  old.authenticate()
  h.link.start()
  old.emit('permission')
  h.link.disconnect()
  old.emit('running')
  h.socket.authenticate()
  assert.equal(h.session.stage, 'standby')
  assert.deepEqual(h.commands, ['start', 'stop'])
  assert.equal(h.events.includes('ready'), false)
})
test('Контрольные ответы зависят от основного кода. Потеря UI или помощника очищает сеанс', async () => {
  const h = await setup()
  h.socket.authenticate()
  h.link.start()
  h.socket.emit('probe')
  assert.deepEqual(h.commands, ['start'])
  h.update()
  assert.deepEqual(h.commands, ['start', 'pong'])
  for (let n = 0; n < 4; n++) {
    h.advance(1000)
    h.socket.emit('probe')
  }
  assert.equal(h.session.error, 'main')
  assert.equal(h.events.at(-1), 'disconnect')
  const b = await setup()
  b.socket.authenticate()
  b.advance(3900)
  b.update()
  b.link.check()
  assert.equal(b.session.error, 'delayed')
})
test('Задержанные и повторные кадры игнорируются, панель не получает изображения даже при калибровке', async () => {
  const h = await setup()
  h.socket.authenticate()
  h.link.start()
  h.socket.emit('running')
  const sample = { width: 1280, height: 720, hands: [], jpeg: '/9j/AA==' }
  for (const time of [9700, 10060, 10000, 10000, 9999]) h.socket.emit({ ...sample, time })
  assert.equal(h.samples.length, 1)
  assert.equal(h.samples[0].jpeg, undefined)
  h.link.restart()
  h.advance(40)
  h.socket.emit({ ...sample, time: 10040 })
  assert.equal(h.samples.length, 2)
  assert.equal(h.samples[1].jpeg, undefined)
  assert.deepEqual(h.commands, ['start'])
  h.socket.onclose()
  assert.equal(h.session.error, 'lost')
})
for (const error of ['busy', 'denied', 'missing'] as const)
  test('Ошибка камеры · ' + error, async () => {
    const h = await setup()
    h.socket.authenticate()
    h.link.start()
    h.socket.emit(error)
    assert.equal(h.session.error, error)
    assert.equal(h.events.at(-1), 'disconnect')
  })
test('Неизвестная версия не получает данные установки', async () => {
  const h = await setup()
  h.socket.onmessage({ data: 'gc1.bad' })
  assert.equal(h.session.error, 'version')
  assert.equal(h.socket.nonce, '')
})

test('Пропуск камеры отличается от молчания помощника. Перед повтором сбрасывается управление', async () => {
  for (const error of ['stalled', 'delayed', 'invalid'] as const) {
    const h = await setup()
    h.socket.authenticate()
    h.link.start()
    h.socket.emit('running')
    h.link.calibrated()
    if (error === 'invalid') h.socket.emit({ time: 10000, hands: [] })
    else {
      h.advance(error === 'stalled' ? 3400 : 3900)
      h.link.check()
    }
    assert.equal(h.session.error, error)
    assert.equal(h.events.at(-1), 'disconnect')
    assert.equal(h.commands.at(-1), 'stop')
  }
})

test('Состояние выбора проходит в защищённый канал без имени слоя. Уход и пауза скрывают рамку', async () => {
  const h = await setup()
  h.socket.authenticate()
  h.link.start()
  h.socket.emit('running')
  const bounds = { x: 0, y: 0, width: 1000, height: 500 }
  const patch: Partial<State> = {
    mode: 'select',
    active: true,
    ready: true,
    tracking: true,
    frameTime: 10000,
    map: {
      bounds,
      boxes: [],
      pointing: true,
      armed: true,
      pointer: { x: 40, y: 60 },
      viewport: { ...bounds, x: 330 },
      candidate: 'Never send me',
      candidateBox: { x: 20, y: 20, width: 60, height: 80 },
    },
  }
  h.update(patch)
  assert.equal(h.commands.at(-1), 'aim:[10000,1680,31,1920,942,1,330,0,1000,500,40,60,20,20,60,80,0,0,1]')
  h.socket.emit('aimShown')
  assert.equal(h.session.stage, 'ready')
  assert.match(h.link.aimInfo(), /отправлено 1 .*виден/)
  h.callbacks.blur()
  assert.equal(h.commands.at(-1), 'clearAim')
  h.update(patch)
  h.update({ ...patch, active: false })
  h.update({ ...patch, active: false })
  assert.deepEqual(
    h.commands.map((s) => s.split(':')[0]),
    ['start', 'aim', 'clearAim', 'aim', 'clearAim'],
  )
})

test('UI3 · клик по холсту сохраняет панели, другое окно и выход из Figma останавливают показ', async () => {
  const h = await setup(false)
  h.socket.authenticate()
  h.link.start()
  h.socket.emit('running')
  const bounds = { x: 0, y: 0, width: 1347, height: 904 }
  const state: Partial<State> = {
    ready: true,
    active: true,
    handsFree: true,
    mode: 'browse',
    frameTime: 10000,
    desktop: {
      viewport: { ...bounds, x: 330 },
      bounds,
      panel: { x: 497, y: 24, width: 352, height: 96 },
    },
  }
  const frame = (time: number, editor: number[]) => {
    h.socket.emit({ width: 1280, height: 720, hands: [], time, editor })
    h.update({ ...state, frameTime: time })
  }
  frame(9994, [1680, 31, 1920, 942])
  assert.equal(h.link.inEditor(), true)
  h.callbacks.blur()
  assert.match(h.commands.at(-1)!, /^hud:/)
  const count = h.commands.length
  h.update({ ...state, frameTime: 9400 })
  h.update({ ...state, desktop: undefined })
  assert.equal(h.commands.length, count, 'повторный рендер без свежего кадра не снимает панели')
  h.socket.emit('aimIdle')
  assert.match(h.link.aimInfo(), /пауз кадров 1 · снятий 0/)
  frame(9995, [1680, 31, 1920, 942])
  assert.match(h.commands.at(-1)!, /^hud:/)
  h.update({ ...state, active: false, handsFree: false })
  assert.equal(h.commands.at(-1), 'clearAim')
  h.update({ ...state, frameTime: 9995 })
  frame(9996, [0, 31, 1920, 942])
  assert.equal(h.link.inEditor(), false)
  assert.equal(h.commands.at(-1), 'clearAim')
  frame(9997, [1680, 31, 1920, 942])
  assert.match(h.commands.at(-1)!, /^hud:/)
  frame(9998, [])
  assert.equal(h.link.inEditor(), false)
  assert.equal(h.commands.at(-1), 'clearAim')
  frame(9999, [1, 2])
  assert.equal(h.session.error, 'invalid')
})

test('Микрофон · только явный запрос, шифрованный ответ, поздняя фраза игнорируется', async () => {
  const h = await setup()
  h.socket.authenticate()
  h.link.start()
  h.socket.emit('running')
  h.advance(1700000000000 - 10000)
  const state = { ready: true, active: true, handsFree: true }
  h.update(state)
  h.socket.emit('speech:1700000000000:Отступы 16')
  assert.equal(h.events.includes('speech'), false)
  h.update({ ...state, listening: true })
  h.update({ ...state, listening: true })
  assert.deepEqual(h.commands, ['start', 'listen'])
  h.socket.emit('speechListening')
  h.socket.emit('speech:1700000000000:Отступы 16')
  assert.equal(h.events.at(-1), 'speech')
  h.update(state)
  assert.equal(h.commands.at(-1), 'mute')
  h.socket.emit('speech:1700000000000:Отступы 16')
  assert.equal(h.events.filter((x) => x === 'speech').length, 1)
})

test('Community · повторный запуск восстанавливает только локальное подключение', async () => {
  const h = await setup(true, false)
  h.restore(h.key.toString('base64'))
  h.socket.authenticate()
  h.restore(null)
  assert.deepEqual(h.events, ['loadCamera', 'connect'])
  assert.equal(h.session.stage, 'standby')
  assert.deepEqual(h.commands, [])
})

async function until(check: () => boolean) {
  const end = performance.now() + 3000
  while (!check() && performance.now() < end) await pause(10)
  assert.ok(check(), 'Не дождались состояния подключения')
}

test('Первый запуск · Swift и панель показывают один код, после согласия сохраняется доступ без запуска камеры', async (t) => {
  const mac = await helper('approve')
  t.after(mac.close)
  const h = await setup(true, false, mac.port)
  assert.deepEqual(h.events, ['loadCamera'])
  h.restore(null)
  await until(() => h.session?.stage === 'standby')
  const code = h.sessions.find((s) => s.stage === 'confirm')?.code
  assert.match(code!, /^\d{6}$/)
  assert.ok(mac.log.includes('confirm ' + code))
  assert.deepEqual(h.events, ['loadCamera', 'connect', 'saveCamera'])
  assert.equal(Buffer.from(h.saved, 'base64').length, 32)
  assert.ok(!mac.log.includes('started'))
  const other = await setup(true, false, mac.port)
  other.restore(null)
  await until(() => other.session?.error === 'occupied')
  assert.equal(other.saved, '')
  h.callbacks.pagehide()
  await pause(100)
  const next = await setup(true, false, mac.port)
  next.restore(h.saved)
  await until(() => next.session?.stage === 'standby')
  assert.deepEqual(next.events, ['loadCamera', 'connect'])
  assert.equal(mac.log.match(/confirm /g)?.length, 1)
  assert.ok(!mac.log.includes('started'))
  next.link.start()
  await until(() => next.session?.stage === 'ready')
  next.callbacks.pagehide()
})

for (const mode of ['deny', 'expire', 'cancel', 'close', 'timeout'] as const)
  test('Первый запуск · без разрешения нет доступа · ' + mode, async (t) => {
    const mac = await helper(mode === 'deny' || mode === 'expire' ? mode : 'wait')
    t.after(mac.close)
    const h = await setup(true, false, mac.port)
    h.restore(null)
    await until(() => mac.log.includes('confirm '))
    if (mode === 'close') h.callbacks.pagehide()
    if (mode === 'cancel') h.link.disconnect()
    if (mode === 'timeout') {
      h.advance(60001)
      h.link.check()
    }
    await until(() => mac.log.includes('dismiss') && h.session?.stage === 'offline')
    if (mode !== 'close')
      assert.equal(h.session.error, mode === 'expire' || mode === 'timeout' ? 'expired' : 'cancelled')
    assert.equal(h.saved, '')
    assert.ok(!h.events.includes('connect'))
    assert.ok(!mac.log.includes('started'))
    if (mode === 'cancel') {
      h.link.connect()
      await until(() => (mac.log.match(/confirm /g)?.length ?? 0) === 2)
      assert.equal(h.session.stage, 'confirm')
      h.callbacks.pagehide()
    }
  })

test('После смены установки можно заново сверить код, старый доступ заменяется после согласия', async (t) => {
  const mac = await helper('approve')
  t.after(mac.close)
  const h = await setup(true, false, mac.port)
  h.restore(h.key.toString('base64'))
  await until(() => h.session?.error === 'trust')
  assert.equal(h.saved, '')
  h.link.reconnect()
  await until(() => h.session?.stage === 'standby')
  assert.ok(h.saved && h.saved !== h.key.toString('base64'))
  assert.ok(!mac.log.includes('started'))
  h.callbacks.pagehide()
})
