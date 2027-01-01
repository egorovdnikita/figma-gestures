import test from 'node:test'
import assert from 'node:assert/strict'
import { helper } from './native-host'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { observation } from '../shared/camera'

test('Swift и панель · один клиент, три цикла, превью по требованию, перехват и повтор', async (t) => {
  const h = await helper()
  t.after(() => h.close())
  assert.equal(await h.client(randomBytes(32)).next(), 'closed')
  const a = h.client()
  assert.equal(await a.next(), 'online')
  assert.equal(h.log.includes('started'), false)
  assert.equal(await h.client().next(), 'occupied')
  for (let i = 0; i < 3; i++) {
    a.send('start')
    assert.equal(await a.next(), 'running')
    const no = await a.next()
    assert.ok(typeof no === 'object' && !no.jpeg)
    a.send(`aim:[${Date.now()},0,0,1200,800,2,240,0,720,760,300,180,260,140,200,100,0,4,1]`)
    a.send('clearAim')
    a.send('show')
    let pic = await a.next()
    for (let n = 0; n < 6 && typeof pic === 'object' && !pic.jpeg; n++) pic = await a.next()
    assert.ok(typeof pic === 'object' && pic.jpeg)
    a.send('hide')
    for (let n = 0; n < 4; n++) {
      const frame = await a.next()
      assert.ok(typeof frame === 'object' && !frame.jpeg)
    }
    a.send('stop')
    let m = await a.next()
    while (typeof m === 'object') m = await a.next()
    assert.equal(m, 'stopped')
  }
  assert.equal(h.log.match(/aim\nclear/g)?.length, 3)
  const packet = a.send('pong')
  a.ws.send(packet)
  assert.equal(await a.next(), 'closed')
  const b = h.client()
  assert.equal(await b.next(), 'online')
  b.ws.send(packet)
  assert.equal(await b.next(), 'closed')
  const c = h.client()
  assert.equal(await c.next(), 'online')
  c.send('start')
  assert.equal(await c.next(), 'running')
  c.ws.close()
  await once(c.ws, 'close')
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(h.log.match(/stopped/g)?.length, 4)
})
test('Занятый порт и потеря контроля основного кода выключают источник до 5 секунд', async (t) => {
  const h = await helper()
  t.after(() => h.close())
  const other = spawn('.tmp/CameraTests', [String(h.port)])
  other.stdin.end(randomBytes(32))
  t.after(() => other.kill())
  assert.equal((await once(other.stdout, 'data'))[0].toString().trim(), 'busy')
  const c = h.client()
  assert.equal(await c.next(), 'online')
  c.send('start')
  assert.equal(await c.next(), 'running')
  c.silence()
  const t0 = performance.now()
  await once(c.ws, 'close')
  assert.ok(performance.now() - t0 < 5000)
  assert.ok(h.log.includes('stopped'))
})

test('Vision проверяет формат, все суставы, достоверность и категорию стороны отдельно', () => {
  const joints = Array.from({ length: 21 }, () => [0.3, 0.4, 0.9])
  const hand = { side: 'Right', joints }
  const msg = { time: Date.now(), width: 640, height: 480, hands: [hand] }
  const result = observation(msg)
  assert.equal(result.detections.length, 1)
  assert.deepEqual(result.detections[0].points[8], { x: 0.3, y: 0.4 })
  joints[8][2] = 0.18
  assert.deepEqual(observation(msg).detections, [])
  joints[8][2] = 0.92
  assert.equal(observation({ ...msg, hands: [hand, { side: 'Left', joints }] }).detections.length, 2)
  for (const patch of [
    { id: 'card' },
    { hands: [{ side: 'unknown', joints }] },
    { hands: [{ ...hand, joints: joints.slice(1) }] },
    { hands: [hand, hand, hand] },
    { width: 0 },
    { jpeg: 'external' },
    { time: 0 },
    { type: 'apply' },
  ])
    assert.throws(() => observation({ ...msg, ...patch }))
})

test('Выход пальца за кадр не обрывает сеанс и не прячет вторую руку', () => {
  const joints = Array.from({ length: 21 }, () => [0.3, 0.4, 0.9])
  const left = { side: 'Left', joints: structuredClone(joints) }
  const right = { side: 'Right', joints }
  const frame = { time: Date.now(), width: 1280, height: 720, hands: [left, right] }
  left.joints[8][0] = -0.002
  assert.deepEqual(
    observation(frame).detections.map((d) => d.side),
    ['Right'],
  )
  right.joints[4][1] = 1.004
  assert.deepEqual(observation(frame).detections, [])
  left.joints[8][0] = 0.05
  assert.deepEqual(
    observation(frame).detections.map((d) => d.side),
    ['Left'],
  )
  right.joints[4][1] = NaN
  assert.throws(() => observation(frame))
})

test('Неизвестная версия, чужие команды и неавторизованный старый сеанс не открывают камеру', async (t) => {
  const h = await helper()
  t.after(() => h.close())
  const WebSocket = (await import('ws')).default
  for (const packet of ['gc1.bad', 'start', '{"type":"apply"}']) {
    const ws = new WebSocket('ws://127.0.0.1:' + h.port)
    await once(ws, 'message')
    ws.send(packet)
    await once(ws, 'close')
  }
  const a = h.client()
  assert.equal(await a.next(), 'online')
  const proof = a.auth
  a.ws.close()
  await once(a.ws, 'close')
  const replay = new WebSocket('ws://127.0.0.1:' + h.port)
  await once(replay, 'message')
  replay.send(proof)
  await once(replay, 'close')
  assert.equal(h.log.includes('started'), false)
})
