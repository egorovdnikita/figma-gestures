import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { hmac } from '@noble/hashes/hmac.js'
import type { Fragment } from '../controller/partial'
import type { Detection } from '../controller/tracking'

const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf8', { fatal: true })
export const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
export const unbase64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
export type Control =
  | 'listen'
  | 'mute'
  | 'start'
  | 'stop'
  | 'show'
  | 'hide'
  | 'pong'
  | 'clearAim'
  | `aim:${string}`
  | `hud:${string}`
export const statuses = [
  'speechRequest',
  'speechListening',
  'speechDenied',
  'speechUnavailable',
  'speechEmpty',
  'aimShown',
  'aimIdle',
  'aimInactive',
  'aimWindow',
  'aimBounds',
  'aimScreen',
  'aimLate',
  'online',
  'permission',
  'running',
  'stopped',
  'denied',
  'busy',
  'missing',
  'occupied',
  'probe',
] as const
export type CameraStatus = (typeof statuses)[number] | `speech:${number}:${string}`
export interface Sample {
  time: number
  width: number
  height: number
  detections: Detection[]
  fragments?: Fragment[]
  jpeg?: string
  editor?: number[]
}
const valid = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 1
export function observation(s: any): Sample {
  if (
    !s ||
    typeof s !== 'object' ||
    Object.keys(s).some((k) => !['time', 'width', 'height', 'hands', 'jpeg', 'editor'].includes(k)) ||
    (s.editor !== undefined &&
      (!Array.isArray(s.editor) || ![0, 4].includes(s.editor.length) || !s.editor.every(Number.isFinite))) ||
    !Number.isSafeInteger(s.time) ||
    s.time <= 0 ||
    ![s.width, s.height].every((n) => Number.isSafeInteger(n) && n >= 1 && n <= 8192) ||
    !Array.isArray(s.hands) ||
    s.hands.length > 2 ||
    (s.jpeg !== undefined &&
      (typeof s.jpeg !== 'string' || s.jpeg.length > 180000 || !/^\/9j\/[a-zA-Z0-9+/=]+$/.test(s.jpeg)))
  )
    throw Error('sample')
  const detections: Detection[] = []
  const fragments: Fragment[] = []
  for (const h of s.hands) {
    if (
      !h ||
      Object.keys(h).sort().join() !== 'joints,side' ||
      !['Left', 'Right'].includes(h.side) ||
      !Array.isArray(h.joints) ||
      h.joints.length !== 21 ||
      !h.joints.every(
        (p: unknown) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite) && valid(p[2]),
      )
    )
      throw Error('joints')
    // Vision даёт категорию стороны, а уверенность относится к отдельным точкам.
    // Пропуск остаётся пропуском и никогда не превращается в точку (0, 0).
    const points = h.joints.map(([x, y, score]: number[], i: number) =>
      valid(x) && valid(y) && score >= ([0, 4, 5, 8, 9, 12, 17].includes(i) ? 0.35 : 0.15) ? { x, y } : null,
    )
    if (points.includes(null)) fragments.push({ side: h.side, points })
    else detections.push({ side: h.side, score: 1, points })
  }
  return {
    width: s.width,
    height: s.height,
    time: s.time,
    detections,
    fragments,
    jpeg: s.jpeg,
    editor: s.editor,
  }
}
export function authenticate(key: Uint8Array, hello: string) {
  if (key.length !== 32 || !/^gc4\.[A-Za-z0-9+/]{43}=$/.test(hello)) throw Error('version')
  const nonce = base64(crypto.getRandomValues(new Uint8Array(32)))
  const derive = (use: string) =>
    hmac(sha256, key, encoder.encode('gc4|' + use + '|' + hello.slice(4) + '|' + nonce))
  const incoming = derive('camera'),
    outgoing = derive('panel')
  let tx = 0,
    rx = 0
  function iv(seq: number) {
    const data = new Uint8Array(12)
    new DataView(data.buffer).setBigUint64(4, BigInt(seq))
    return data
  }
  return {
    proof: 'gc4.' + nonce + '.' + base64(derive('proof')),
    seal: (cmd: Control) => chacha20poly1305(outgoing, iv(++tx)).encrypt(encoder.encode(cmd)),
    open: (data: ArrayBuffer): CameraStatus | Sample => {
      if (data.byteLength > 200000 || data.byteLength <= 16) throw Error('size')
      const body = decoder.decode(chacha20poly1305(incoming, iv(++rx)).decrypt(new Uint8Array(data)))
      if ((statuses as readonly string[]).includes(body)) return body as CameraStatus
      if (/^speech:\d{13}:[^\x00-\x1f]{1,160}$/.test(body)) return body as CameraStatus
      return observation(JSON.parse(body))
    },
  }
}
