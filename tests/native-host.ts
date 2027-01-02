import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import WebSocket from 'ws'
import { authenticate, type Control, type Sample, type CameraStatus } from '../shared/camera'
import assert from 'node:assert/strict'

export async function helper(mode?: 'approve' | 'deny' | 'expire' | 'wait') {
  const key = randomBytes(32)
  const process = spawn('.tmp/CameraTests', mode ? ['0', mode] : ['0'])
  let log = ''
  process.stdout.on('data', (b) => (log += b))
  process.stderr.on('data', (b) => console.error(b.toString().slice(0, 180)))
  process.stdin.end(key)
  const [start] = await once(process.stdout, 'data')
  const port = Number(start.toString().trim().split(' ')[1])
  assert.ok(port)
  const clients = new Set<WebSocket>()
  function client(secret: Uint8Array = key) {
    const ws = new WebSocket('ws://127.0.0.1:' + port)
    clients.add(ws)
    let session: ReturnType<typeof authenticate>
    let auth = ''
    const packets: (Sample | CameraStatus | 'closed')[] = []
    let beat = true
    ws.binaryType = 'arraybuffer'
    ws.on('message', (d, binary) => {
      if (!binary) {
        session = authenticate(secret, d.toString())
        auth = session.proof
        ws.send(auth)
        return
      }
      const m = session.open(d as ArrayBuffer)
      if (m === 'probe') {
        if (beat) ws.send(session.seal('pong'))
      } else packets.push(m)
    })
    ws.on('close', () => {
      clients.delete(ws)
      packets.push('closed')
    })
    async function next(timeout = 1900) {
      const end = performance.now() + timeout
      while (!packets.length && performance.now() < end) await new Promise((r) => setTimeout(r, 4))
      assert.ok(packets.length, 'Не дождались ответа')
      return packets.shift()!
    }
    const send = (cmd: Control) => {
      const sealed = session.seal(cmd)
      ws.send(sealed)
      return sealed
    }
    return {
      ws,
      next,
      send,
      packets,
      silence: () => {
        beat = false
      },
      get auth() {
        return auth
      },
    }
  }
  return {
    client,
    port,
    get log() {
      return log
    },
    close() {
      for (const ws of clients) ws.terminate()
      process.kill()
    },
  }
}
