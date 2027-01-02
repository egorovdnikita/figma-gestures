import { validGrid } from './intent'
import { menus, titles, letters } from './commands'
import { edgeGraceMs, modes, poses, type Command, type State, type PinchRange } from './types'
export const PORT = 38471
// Валидатор Desktop не принимает числовой хост в devAllowedDomains.
export const PLUGIN_WS_URL = 'ws://localhost:' + PORT
type Routes = { main: Command; ui: State }
type Body = Routes[keyof Routes]
export function encode(seq: number, body: Body) {
  return JSON.stringify({ v: 1, seq, body })
}
type Obj = Record<string, any>
const obj = (x: any): x is Obj => x !== null && typeof x === 'object' && !Array.isArray(x)
const exact = (x: Obj, keys: string) => Object.keys(x).sort().join(' ') === keys.split(' ').sort().join(' ')
const between = (n: unknown, min: number, max: number) => typeof n === 'number' && n >= min && n <= max
const id = (n: number) => Number.isSafeInteger(n) && n > 0
export function validRange(v: unknown): v is PinchRange {
  return Array.isArray(v) && v.length === 2 && between(v[0], 0.18, 0.32) && between(v[1], 0.36, 0.5)
}
function frame(b: Obj) {
  return (
    exact(b, 'type hands time' + (b.partial === true ? ' partial' : '') + (b.edgeIds ? ' edgeIds' : '')) &&
    (b.edgeIds === undefined ||
      (Array.isArray(b.edgeIds) &&
        b.edgeIds.length > 0 &&
        b.edgeIds.length <= 2 &&
        b.edgeIds.every(id) &&
        new Set(b.edgeIds).size === b.edgeIds.length)) &&
    id(b.time) &&
    Array.isArray(b.hands) &&
    b.hands.length <= 2 &&
    (!b.partial || b.hands.length > 0) &&
    b.hands.every(
      (h: any) =>
        obj(h) &&
        exact(h, 'id x y angle pose spread' + (h.palm ? ' palm' : '')) &&
        (h.palm === undefined ||
          (obj(h.palm) &&
            exact(h.palm, h.palm.anchor === undefined ? 'x y' : 'x y anchor') &&
            (h.palm.anchor === undefined || id(h.palm.anchor)) &&
            between(h.palm.x, 0, 1) &&
            between(h.palm.y, 0, 1))) &&
        id(h.id) &&
        between(h.x, 0, 1) &&
        between(h.y, 0, 1) &&
        between(h.spread, 0, 10) &&
        between(h.angle, -180, 180) &&
        poses.includes(h.pose),
    ) &&
    (!b.edgeIds ||
      (b.hands.length + b.edgeIds.length <= 2 && b.hands.every((h: any) => !b.edgeIds.includes(h.id)))) &&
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
function validPalette(p: Obj) {
  return (
    obj(p) &&
    Object.keys(menus).includes(p.menu) &&
    (p.grid === undefined || (obj(p.grid) && validGrid(p.grid as import('./intent').Grid))) &&
    (p.number === undefined || between(p.number, -100000, 100000)) &&
    (p.detail === undefined || typeof p.detail === 'string') &&
    (p.lesson === undefined ||
      (obj(p.lesson) &&
        Number.isInteger(p.lesson.step) &&
        between(p.lesson.step, 0, 3) &&
        between(p.lesson.x, 0, 1) &&
        between(p.lesson.y, 0, 1))) &&
    (p.labels === undefined ||
      (Array.isArray(p.labels) &&
        p.labels.length === 6 &&
        p.labels.every((x: unknown) => typeof x === 'string'))) &&
    ['menu', 'place', 'drag', 'type', 'confirm'].includes(p.phase) &&
    typeof p.hint === 'string' &&
    between(p.progress, 0, 1) &&
    (p.tool === undefined || Object.keys(titles).includes(p.tool)) &&
    (p.armed === undefined ||
      (p.armed === true &&
        ((p.phase === 'confirm' && !!p.grid) ||
          (p.cursor !== undefined && ['menu', 'type', 'place'].includes(p.phase))))) &&
    (p.index === undefined ||
      (Number.isInteger(p.index) &&
        between(p.index, 0, p.phase === 'type' ? 41 : p.menu === 'main' ? 11 : 8))) &&
    (p.cursor === undefined || (obj(p.cursor) && between(p.cursor.x, 0, 1) && between(p.cursor.y, 0, 1))) &&
    (p.suspended === undefined ||
      (p.suspended === true && ((p.phase === 'drag' && !!p.draft) || p.phase === 'confirm'))) &&
    (p.draft === undefined || box(p.draft)) &&
    (p.keyboard === undefined || Object.keys(letters).includes(p.keyboard)) &&
    (p.content === undefined || (typeof p.content === 'string' && p.content.length <= 512)) &&
    (p.upper === undefined || typeof p.upper === 'boolean')
  )
}
export function validCredential(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length === 44 && /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(value)
  )
}
function valid(dest: keyof Routes, b: Obj): boolean {
  const plain = (...names: string[]) => exact(b, 'type') && names.includes(b.type)
  switch (dest) {
    case 'main':
      return (
        (b.type === 'loadCamera' && exact(b, 'type request') && id(b.request)) ||
        (b.type === 'saveCamera' && exact(b, 'type credential') && validCredential(b.credential)) ||
        plain(
          'cameraGuide',
          'listen',
          'mute',
          'connect',
          'disconnect',
          'paired',
          'ready',
          'start',
          'handsFree',
          'awaitFocus',
          'focus',
          'pause',
          'cancel',
          'parent',
          'deselect',
          'tick',
          'hidden',
          'blur',
        ) ||
        (b.type === 'speech' &&
          exact(b, 'type time phrase') &&
          id(b.time) &&
          typeof b.phrase === 'string' &&
          b.phrase.length > 0 &&
          b.phrase.length <= 160) ||
        (b.type === 'calibration' && exact(b, 'type range') && validRange(b.range)) ||
        (b.type === 'moveSelection' &&
          exact(b, 'type token step') &&
          id(b.token) &&
          [1, 2, 4, 8].includes(b.step)) ||
        (b.type === 'apply' && exact(b, 'type tx') && id(b.tx)) ||
        (b.type === 'compact' &&
          typeof b.compact === 'boolean' &&
          (exact(b, 'type compact') ||
            (exact(b, 'type compact windowWidth') && between(b.windowWidth, 1, 100000)))) ||
        (b.type === 'mode' && exact(b, 'type mode axis step') && options(b)) ||
        (b.type === 'frame' && frame(b))
      )
    case 'ui':
      return (
        b.type === 'state' &&
        (b.listening === undefined || typeof b.listening === 'boolean') &&
        (b.adding === undefined || typeof b.adding === 'boolean') &&
        (b.hasSelection === undefined || typeof b.hasSelection === 'boolean') &&
        (b.handle === undefined || (Number.isInteger(b.handle) && between(b.handle, 0, 9))) &&
        (b.handles === undefined ||
          (Array.isArray(b.handles) &&
            b.handles.length <= 20 &&
            b.handles.every(
              (v: unknown) =>
                Array.isArray(v) &&
                v.length === 3 &&
                v.every(Number.isFinite) &&
                Number.isInteger(v[2]) &&
                between(v[2], 0, 9),
            ))) &&
        (b.enclosed === undefined ||
          (typeof b.enclosed === 'number' && Number.isSafeInteger(b.enclosed) && b.enclosed >= 0)) &&
        (b.drop === undefined ||
          (obj(b.drop) &&
            box(b.drop.box) &&
            typeof b.drop.name === 'string' &&
            (b.drop.line === undefined || box(b.drop.line)))) &&
        (!b.desktop ||
          (box(b.desktop.viewport) &&
            box(b.desktop.panel) &&
            box(b.desktop.bounds) &&
            (!b.desktop.selectedBox || box(b.desktop.selectedBox)) &&
            (!b.desktop.measure ||
              (b.desktop.measure.length === 5 && b.desktop.measure.every(Number.isFinite))) &&
            (!b.desktop.typeface ||
              (b.desktop.typeface.length === 6 && b.desktop.typeface.every(Number.isFinite))) &&
            (b.desktop.parent === undefined || typeof b.desktop.parent === 'string'))) &&
        (b.palette === undefined || validPalette(b.palette)) &&
        (b.range === undefined || validRange(b.range)) &&
        (b.radiusOnly === undefined || typeof b.radiusOnly === 'boolean') &&
        (b.handsFree === undefined || typeof b.handsFree === 'boolean') &&
        options(b) &&
        ['active', 'ready', 'tracking'].every((k) => typeof b[k] === 'boolean') &&
        typeof b.hint === 'string' &&
        (b.edgeRemaining === undefined || between(b.edgeRemaining, 0, edgeGraceMs)) &&
        (b.dial === undefined || between(b.dial, -14, 14)) &&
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
            (b.preview.contentScale === undefined || between(b.preview.contentScale, 0.01, 100)) &&
            (b.preview.limit === undefined || ['min', 'max'].includes(b.preview.limit)) &&
            typeof b.preview.value === 'string' &&
            typeof b.preview.changed === 'boolean')) &&
        (!b.map ||
          (box(b.map.bounds) &&
            Array.isArray(b.map.boxes) &&
            b.map.boxes.every(box) &&
            (!b.map.viewport || box(b.map.viewport)) &&
            (!b.map.candidateBox || box(b.map.candidateBox)) &&
            (!b.map.pointer || (Number.isFinite(b.map.pointer.x) && Number.isFinite(b.map.pointer.y))) &&
            (b.map.armed === undefined || typeof b.map.armed === 'boolean') &&
            (b.map.pointing === undefined || typeof b.map.pointing === 'boolean') &&
            (b.map.ancestor === undefined || typeof b.map.ancestor === 'string') &&
            (b.map.radius === undefined || between(b.map.radius, 0, 1e9)))) &&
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
