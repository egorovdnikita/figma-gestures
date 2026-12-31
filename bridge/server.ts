import { createServer } from 'node:http'
import { randomInt } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'
import { encode, receiver, HOST, PORT, WS_URL } from '../shared/protocol'
import type { ToCamera, ToPlugin } from '../shared/types'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const root = resolve('dist/controller')
const pluginOrigins = ['null', 'https://www.figma.com', 'https://figma.com', 'figma://figma']
interface Peer {
  ws: WebSocket
  seq: number
  last: number
}
function send(p: Peer, body: ToCamera | ToPlugin) {
  if (p.ws.readyState === WebSocket.OPEN) p.ws.send(encode(++p.seq, body))
}
function finish(p: Peer, message?: string) {
  if (message) send(p, { type: 'error', message })
  p.ws.close()
}
export function makeBridge({ port = PORT, now = Date.now, log = console.log } = {}) {
  const host = HOST + ':' + port,
    origin = 'http://' + host
  const server = createServer(async (req, res) => {
    const path = req.url === '/' ? '/index.html' : (req.url ?? '')
    const mime = types[extname(path)]
    if (
      req.headers.host !== host ||
      req.method !== 'GET' ||
      !mime ||
      !/^\/(?:assets\/|wasm\/)?[a-zA-Z0-9_.-]+$/.test(path)
    ) {
      res.writeHead(404).end()
      return
    }
    try {
      const bytes = await readFile(root + path)
      res
        .writeHead(200, {
          'Content-Type': mime,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Permissions-Policy': 'microphone=(), camera=(self)',
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' " +
            WS_URL +
            "; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
        })
        .end(bytes)
    } catch {
      res.writeHead(404).end()
    }
  })
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false })
  const peers = new Set<Peer>()
  let panel: Peer | undefined,
    camera: Peer | undefined,
    code = '',
    until = 0,
    attempts = 0,
    lastTime = 0,
    lastProbe = 0,
    ready = false
  // Только отметки времени. После агрегирования и при разрыве буфер очищается.
  let sampleStart = 0,
    reported = 0
  const delays: number[] = []
  function clear(message: string) {
    sampleStart = reported = delays.length = 0
    const pair = [panel, camera]
    panel = camera = undefined
    code = ''
    ready = false
    lastTime = 0
    for (const p of pair) if (p) finish(p, message)
    // Причина формируется в сервисе. Текст закрытия сокета от клиента не записываем.
    log('Сеанс завершён · ' + message)
  }
  function check() {
    const t = now()
    if (panel && code && t >= until) clear('Код истёк. Получи новый код в плагине.')
    // Пока человек вводит код в Chrome, Desktop может замедлить таймеры iframe.
    // До сопряжения нет камеры и команд. Код живёт до закрытия сокета или истечения срока.
    for (const p of peers) {
      if ((p === panel && code) || t - p.last <= 4500) continue
      if (p === panel || p === camera) {
        clear(
          p === panel
            ? 'Нет ответа от панели. Подключи плагин заново.'
            : 'Нет ответа от страницы камеры. Подключись заново.',
        )
      }
      p.ws.terminate()
    }
    // События WebSocket продолжают обрабатываться при замедлении таймеров
    // в фоновых вкладках. Проверяем JS обеих сторон, а не только сетевой стек.
    if (panel && camera && t - lastProbe >= 1000) {
      lastProbe = t
      send(panel, { type: 'probe' })
      send(camera, { type: 'probe' })
    }
  }
  const timer = setInterval(check, 500)
  server.once('close', () => clearInterval(timer))
  server.on('upgrade', (req, socket, head) => {
    const src = req.headers.origin
    if (
      !src ||
      req.url !== '/' ||
      (req.headers.host !== host && req.headers.host !== 'localhost:' + port) ||
      !(src === origin || pluginOrigins.includes(src)) ||
      peers.size >= 12
    ) {
      socket.destroy()
      return
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const p: Peer = { ws, seq: 0, last: now() }
      peers.add(p)
      const parse = src === origin ? receiver('fromCamera') : receiver('fromPlugin')
      ws.on('error', () => ws.terminate())
      ws.on('close', (status) => {
        peers.delete(p)
        if (p === panel || p === camera) {
          if (p === panel && status === 4001) return clear('Figma не отвечает. Перезапусти плагин.')
          if (status === 4002)
            return clear(
              p === panel
                ? 'Панель потеряла связь с сервисом. Подключись заново.'
                : 'Страница камеры потеряла связь с сервисом. Подключись заново.',
            )
          if (p === camera && status === 4003) return clear('Распознавание остановилось. Перезапусти камеру.')
          clear(
            p === panel
              ? 'Панель отключилась. Получи новый код в Figma.'
              : 'Камера отключена. Подключись заново.',
          )
        }
      })
      ws.on('message', (raw, binary) => {
        if (ws.readyState !== WebSocket.OPEN) return
        const m = binary ? null : parse(raw.toString())
        if (!m) return finish(p, 'Неверный формат данных. Подключись заново.')
        p.last = now()
        if (p !== panel && p !== camera) {
          if (m.type === 'connect') {
            if (panel) return finish(p, 'Другой плагин уже подключён. Отключи его и повтори.')
            panel = p
            code = String(randomInt(1_000_000)).padStart(6, '0')
            until = now() + 120000
            attempts = 5
            log('Плагин подключён. Жду камеру')
            return send(p, { type: 'code', code })
          }
          if (m.type !== 'pair') return finish(p)
          if (camera) return finish(p, 'Камера уже подключена в другой вкладке.')
          if (!panel || now() >= until) {
            if (panel) check()
            return finish(p, 'Код истёк. Получи новый код в плагине.')
          }
          if (code !== m.code) {
            if (--attempts === 0) {
              const error = 'Попытки закончились. Получи новый код в плагине.'
              clear(error)
              return finish(p, error)
            }
            return finish(p, 'Неверный код. Введи код из плагина ещё раз.')
          }
          camera = p
          panel.last = lastProbe = now()
          code = ''
          send(panel, { type: 'paired' })
          log('Камера подключена. Калибровка')
          return send(p, { type: 'paired' })
        }
        if (m.type === 'ping') return send(p, { type: 'pong' })
        if (p === panel && m.type === 'rendered' && ready) {
          if (m.time <= reported || m.time > lastTime || m.end > now() + 50) return
          if (!sampleStart || m.time - reported > 1000) {
            sampleStart = m.time
            delays.length = 0
          }
          reported = m.time
          if (m.time - sampleStart >= 60000 && delays.length) {
            delays.sort((a, b) => a - b)
            const mid = (delays.length - 1) / 2
            const median = (delays[Math.floor(mid)] + delays[Math.ceil(mid)]) / 2
            log(
              'Панель за 60 с · ' +
                (delays.length / 60).toFixed(1) +
                ' событий/с · медиана ' +
                median +
                ' мс',
            )
            delays.length = 0
            sampleStart = m.time
          }
          delays.push(m.end - m.time)
          return
        }
        if (p === camera && panel) {
          if (m.type === 'ready' && !ready) {
            ready = true
            log('Калибровка завершена')
            return send(panel, m)
          }
          if (m.type === 'frame' && ready) {
            if (m.time <= lastTime || now() - m.time > 250 || m.time - now() > 50) return
            lastTime = m.time
            if (panel.ws.bufferedAmount > 8192) return clear('Панель не отвечает. Подключись заново.')
            return send(panel, m)
          }
        }
        finish(p, 'Нарушен порядок событий. Подключись заново.')
      })
    })
  })
  return {
    server,
    check,
    stop: () => {
      clearInterval(timer)
      for (const p of peers) p.ws.terminate()
      server.close()
    },
  }
}
