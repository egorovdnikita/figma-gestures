import {
  modes,
  poses,
  type Command,
  type ToCamera,
  type ToPlugin,
  type FromCamera,
  type FromPlugin,
  type State,
} from './types'

export const PORT = 38471
export const HOST = '127.0.0.1'
export const HTTP_URL = 'http://' + HOST + ':' + PORT
export const WS_URL = 'ws://' + HOST + ':' + PORT
// Валидатор Desktop не принимает числовой хост в devAllowedDomains.
export const PLUGIN_WS_URL = 'ws://localhost:' + PORT
type Routes = {
  camera: ToCamera
  plugin: ToPlugin
  ui: State
  main: Command
  fromCamera: FromCamera
  fromPlugin: FromPlugin
}
type Body = Routes[keyof Routes]
export function encode(seq: number, body: Body) {
  return JSON.stringify({ v: 1, seq, body })
}
type Obj = Record<string, any>
const obj = (x: any): x is Obj => x !== null && typeof x === 'object' && !Array.isArray(x)
const exact = (x: Obj, keys: string) => Object.keys(x).sort().join(' ') === keys.split(' ').sort().join(' ')
const between = (n: unknown, min: number, max: number) => typeof n === 'number' && n >= min && n <= max
const id = (n: number) => Number.isSafeInteger(n) && n > 0
const code = (b: Obj) => exact(b, 'type code') && typeof b.code === 'string' && /^\d{6}$/.test(b.code)
function frame(b: Obj) {
  return (
    exact(b, 'type hands time') &&
    id(b.time) &&
    Array.isArray(b.hands) &&
    b.hands.length <= 2 &&
    b.hands.every(
      (h: any) =>
        obj(h) &&
        exact(h, 'id x y angle pose spread') &&
        id(h.id) &&
        between(h.x, 0, 1) &&
        between(h.y, 0, 1) &&
        between(h.spread, 0, 10) &&
        between(h.angle, -180, 180) &&
        poses.includes(h.pose),
    ) &&
    (b.hands.length < 2 || b.hands[0].id !== b.hands[1].id)
  )
}
function options(b: Obj) {
  return (
    modes.includes(b.mode) &&
    ['all', 'horizontal', 'vertical'].includes(b.axis) &&
    (b.mode === 'rotate' ? [1, 15] : [1, 2, 4, 8]).includes(b.step)
  )
}
function box(b: any) {
  return (
    obj(b) &&
    ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(b[k])) &&
    (b.angle === undefined || Number.isFinite(b.angle))
  )
}
function geometry(t: any) {
  return (
    obj(t) && (!t.box || box(t.box)) && (!t.children || (Array.isArray(t.children) && t.children.every(box)))
  )
}
function valid(dest: keyof Routes, b: Obj): boolean {
  const plain = (...names: string[]) => exact(b, 'type') && names.includes(b.type)
  switch (dest) {
    case 'fromPlugin':
      return (
        plain('connect', 'ping') ||
        (b.type === 'rendered' &&
          exact(b, 'type time end') &&
          id(b.time) &&
          id(b.end) &&
          between(b.end - b.time, 0, 1000))
      )
    case 'fromCamera':
      return plain('ping', 'ready') || (b.type === 'pair' && code(b)) || (b.type === 'frame' && frame(b))
    case 'camera':
    case 'plugin':
      return (
        plain('paired', 'pong', 'probe') ||
        (b.type === 'error' &&
          exact(b, 'type message') &&
          typeof b.message === 'string' &&
          b.message.length <= 240) ||
        (dest === 'plugin' &&
          (plain('ready') || (b.type === 'code' && code(b)) || (b.type === 'frame' && frame(b))))
      )
    case 'main':
      return (
        plain(
          'connect',
          'disconnect',
          'paired',
          'ready',
          'start',
          'pause',
          'cancel',
          'open',
          'parent',
          'tick',
        ) ||
        (b.type === 'moveSelection' &&
          exact(b, 'type token step') &&
          id(b.token) &&
          [1, 2, 4, 8].includes(b.step)) ||
        (b.type === 'apply' && exact(b, 'type tx') && id(b.tx)) ||
        (b.type === 'compact' && exact(b, 'type compact') && typeof b.compact === 'boolean') ||
        (b.type === 'mode' && exact(b, 'type mode axis step') && options(b)) ||
        (b.type === 'frame' && frame(b))
      )
    case 'ui':
      return (
        b.type === 'state' &&
        options(b) &&
        ['active', 'ready', 'tracking'].every((k) => typeof b[k] === 'boolean') &&
        typeof b.hint === 'string' &&
        between(b.progress, 0, 1) &&
        (b.moveAction === undefined ||
          (obj(b.moveAction) &&
            exact(b.moveAction, 'name token parent') &&
            typeof b.moveAction.name === 'string' &&
            typeof b.moveAction.parent === 'boolean' &&
            id(b.moveAction.token))) &&
        geometry(b.target) &&
        typeof b.target.name === 'string' &&
        typeof b.target.type === 'string' &&
        (!b.preview ||
          (geometry(b.preview) &&
            typeof b.preview.value === 'string' &&
            typeof b.preview.changed === 'boolean')) &&
        (!b.map || (box(b.map.bounds) && Array.isArray(b.map.boxes) && b.map.boxes.every(box))) &&
        (b.tx === undefined || id(b.tx)) &&
        (b.frameTime === undefined || id(b.frameTime))
      )
  }
}
// Независимое состояние порядка на каждом направлении и на каждом новом сокете.
export function receiver<D extends keyof Routes>(dest: D) {
  let next = 1
  return (raw: unknown): Routes[D] | null => {
    if (typeof raw !== 'string' || raw.length > (dest === 'ui' ? 256000 : 2048)) return null
    try {
      const msg = JSON.parse(raw)
      if (
        !obj(msg) ||
        !exact(msg, 'v seq body') ||
        msg.v !== 1 ||
        msg.seq !== next ||
        !obj(msg.body) ||
        !valid(dest, msg.body)
      )
        return null
      next++
      return msg.body as Routes[D]
    } catch {
      return null
    }
  }
}
