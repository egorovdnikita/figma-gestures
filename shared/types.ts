export const modes = [
  'browse',
  'select',
  'move',
  'size',
  'rotate',
  'copy',
  'gap',
  'padding',
  'radius',
] as const
export type Mode = (typeof modes)[number]
export type Axis = 'all' | 'horizontal' | 'vertical'
export interface Box {
  x: number
  y: number
  width: number
  height: number
  angle?: number
}
export type Target = {
  name: string
  type: string
  locked?: boolean
  reason?: string
  value?: string
  box?: Box
  children?: Box[]
  radii?: number[]
  vertical?: boolean
}
export type Change = { dx: number; dy: number; factor: number; angle: number; delta: number }
export type Preview = { value: string; box?: Box; children?: Box[]; radii?: number[]; changed: boolean }
export const poses = ['open', 'pinch', 'point', 'two', 'thumb', 'fist', 'other'] as const
export type Hand = {
  id: number
  x: number
  y: number
  pose: (typeof poses)[number]
  spread: number
  angle: number
}
export type Frame = { hands: Hand[]; time: number }
export type FromCamera =
  { type: 'pair'; code: string } | { type: 'ready' } | ({ type: 'frame' } & Frame) | { type: 'ping' }
export type FromPlugin = { type: 'connect' | 'ping' } | { type: 'rendered'; time: number; end: number }
export type ToCamera = { type: 'paired' | 'pong' | 'probe' } | { type: 'error'; message: string }
export type ToPlugin =
  | { type: 'code'; code: string }
  | { type: 'paired' | 'ready' | 'pong' | 'probe' }
  | ({ type: 'frame' } & Frame)
  | { type: 'error'; message: string }
export type Command =
  | {
      type:
        | 'connect'
        | 'disconnect'
        | 'paired'
        | 'ready'
        | 'start'
        | 'pause'
        | 'cancel'
        | 'open'
        | 'parent'
        | 'tick'
    }
  | { type: 'apply'; tx: number }
  | { type: 'moveSelection'; token: number; step: number }
  | { type: 'compact'; compact: boolean }
  | { type: 'mode'; mode: Mode; axis: Axis; step: number }
  | ({ type: 'frame' } & Frame)
export interface State {
  type: 'state'
  frameTime?: number
  active: boolean
  ready: boolean
  tracking: boolean
  mode: Mode
  axis: Axis
  step: number
  target: Target
  moveAction?: { name: string; token: number; parent: boolean }
  preview?: Preview
  tx?: number
  hint: string
  progress: number
  notice?: string
  map?: {
    bounds: Box
    boxes: Box[]
    pointer?: { x: number; y: number }
    candidate?: string
    candidateBox?: Box
    parent?: boolean
  }
}
