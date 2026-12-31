import { once } from 'node:events'
import { WebSocket } from 'ws'
import { host } from '../tests/host'
import { encode, receiver, HOST } from '../shared/protocol'
import { makeBridge } from '../bridge/server'
import type { FromCamera, FromPlugin } from '../shared/types'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'node:net'

const h = await host(Date.now)
const free = createServer().listen(0, HOST)
await once(free, 'listening')
const addr = free.address()
if (!addr || typeof addr === 'string') throw Error()
await new Promise<void>((r) => free.close(() => r()))
const port = addr.port
const b = makeBridge({ port, log: () => {} })
b.server.listen(port, HOST)
await once(b.server, 'listening')
try {
  const endpoint = HOST + ':' + port,
    url = 'ws://' + endpoint
  const panel = new WebSocket(url, { origin: 'null' }),
    camera = new WebSocket(url, { origin: 'http://' + endpoint })
  const readPanel = receiver('plugin'),
    readCamera = receiver('camera')
  const times: number[] = []
  let maxPause = 0,
    previous = 0,
    previews = 0
  let i = 0,
    j = 0
  const sendCamera = (body: FromCamera) => camera.send(encode(++i, body))
  const sendPanel = (body: FromPlugin) => panel.send(encode(++j, body))
  await Promise.all([once(panel, 'open'), once(camera, 'open')])
  const ready = new Promise<void>((resolve) => {
    panel.on('message', (raw) => {
      const m = readPanel(raw.toString())
      if (!m) throw Error('Неизвестное сообщение')
      if (m.type === 'code') sendCamera({ type: 'pair', code: m.code })
      if (m.type === 'paired' || m.type === 'ready') h.send({ type: m.type })
      if (m.type === 'frame') h.send(m)
      if (m.type === 'ready') {
        h.send({ type: 'start' })
        resolve()
      }
      if (m.type === 'frame' && h.state.frameTime === m.time) {
        times.push(Date.now() - m.time)
        if (previous) maxPause = Math.max(maxPause, m.time - previous)
        previous = m.time
        if (h.state.tx) previews++
      }
    })
    camera.on('message', (raw) => {
      if (readCamera(raw.toString())?.type === 'paired') sendCamera({ type: 'ready' })
    })
  })
  h.send({ type: 'connect' })
  sendPanel({ type: 'connect' })
  await ready
  const start = performance.now()
  let count = 0
  while (performance.now() - start < 60_000) {
    if (count % 30 === 0) {
      sendPanel({ type: 'ping' })
      sendCamera({ type: 'ping' })
    }
    sendCamera({
      type: 'frame',
      time: Date.now(),
      hands: [{ id: 1, x: 0.5, y: 0.5, angle: 20, pose: 'two', spread: count % 120 < 50 ? 0.5 : 0.62 }],
    })
    count++
    await sleep(Math.max(1, start + (count * 1000) / 30 - performance.now()))
  }
  times.sort((a, b) => a - b)
  console.log({
    seconds: (performance.now() - start) / 1000,
    sent: count,
    maxPause,
    previews,
    received: times.length,
    rate: times.length / 60,
    medianMs: times[Math.floor(times.length / 2)],
    p95Ms: times[Math.floor(times.length * 0.95)],
    preview: h.state.preview?.value,
    commits: h.commits,
  })
} finally {
  b.stop()
}
