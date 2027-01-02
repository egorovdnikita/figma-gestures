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
export type Change = { edge?: number; dx: number; dy: number; factor: number; angle: number; delta: number }
export type Preview = {
  contentScale?: number
  limit?: 'min' | 'max'
  value: string
  box?: Box
  children?: Box[]
  radii?: number[]
  changed: boolean
}
export const poses = ['open', 'pinch', 'point', 'two', 'thumb', 'fist', 'other'] as const
export type Hand = {
  id: number
  x: number
  y: number
  palm?: { x: number; y: number; anchor?: number }
  pose: (typeof poses)[number]
  spread: number
  angle: number
}
export const edgeGraceMs = 2500
export const occlusionGraceMs = 1200
export type Frame = { hands: Hand[]; time: number }
export type PinchRange = [number, number]
export type Command =
  | { type: 'cameraGuide' }
  | { type: 'loadCamera'; request: number }
  | { type: 'saveCamera'; credential: string }
  | {
      type:
        | 'listen'
        | 'mute'
        | 'connect'
        | 'disconnect'
        | 'paired'
        | 'ready'
        | 'start'
        | 'handsFree'
        | 'awaitFocus'
        | 'focus'
        | 'pause'
        | 'cancel'
        | 'parent'
        | 'deselect'
        | 'tick'
        | 'hidden'
        | 'blur'
    }
  | { type: 'speech'; phrase: string; time: number }
  | { type: 'apply'; tx: number }
  | { type: 'calibration'; range: PinchRange }
  | { type: 'moveSelection'; token: number; step: number }
  | { type: 'compact'; compact: boolean; windowWidth?: number }
  | { type: 'mode'; mode: Mode; axis: Axis; step: number }
  | ({ type: 'frame'; edgeIds?: number[]; partial?: true } & Frame)
export interface State {
  desktop?: {
    viewport: Box
    panel: Box
    bounds: Box
    selectedBox?: Box
    measure?: number[]
    typeface?: number[]
    parent?: string
  }
  type: 'state'
  palette?: import('./commands').Palette
  handles?: number[][]
  handle?: number
  enclosed?: number
  drop?: { name: string; box: Box; line?: Box }
  adding?: boolean
  listening?: boolean
  frameTime?: number
  handsFree?: boolean
  range?: PinchRange
  radiusOnly?: boolean
  active: boolean
  ready: boolean
  tracking: boolean
  mode: Mode
  axis: Axis
  step: number
  target: Target
  hasSelection?: boolean
  moveAction?: { name: string; token: number; parent: boolean }
  preview?: Preview
  tx?: number
  hint: string
  edgeRemaining?: number
  dial?: number
  progress: number
  notice?: string
  map?: {
    bounds: Box
    boxes: Box[]
    pointer?: { x: number; y: number }
    pointing?: boolean
    armed?: boolean
    ancestor?: string
    radius?: number
    viewport?: Box
    candidate?: string
    candidateBox?: Box
    parent?: boolean
  }
}
