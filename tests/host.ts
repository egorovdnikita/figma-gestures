import { build } from 'esbuild'
import { runInNewContext } from 'node:vm'
import { receiver, encode } from '../shared/protocol'
import type { Command, State } from '../shared/types'

// Песочница с реальным JS плагина и управляемыми часами. Сеть и камера здесь не нужны.
export async function host(
  clock: () => number,
  clientStorage?: {
    getAsync(key: string): Promise<unknown>
    setAsync(key: string, value: unknown): Promise<void>
  },
) {
  const code = (
    await build({
      entryPoints: ['plugin/main/index.ts'],
      write: false,
      minify: true,
      bundle: true,
      format: 'iife',
      target: 'es2017',
    })
  ).outputFiles[0].text
  const events: Record<string, () => void> = {}
  const on = (name: string, fn: () => void) => (events[name] = fn)
  const page: any = { type: 'PAGE', id: 'page', on, off: () => {} }
  const child = { type: 'RECTANGLE', visible: true, x: 12, width: 100, height: 28, rotation: 0 }
  const card = {
    id: 'card',
    name: 'Card',
    type: 'FRAME',
    parent: page,
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    width: 160,
    height: 100,
    rotation: 0,
    topLeftRadius: 0,
    topRightRadius: 0,
    bottomRightRadius: 0,
    bottomLeftRadius: 0,
    layoutMode: 'VERTICAL',
    layoutWrap: 'NO_WRAP',
    layoutSizingHorizontal: 'FIXED',
    layoutSizingVertical: 'FIXED',
    primaryAxisAlignItems: 'MIN',
    itemSpacing: 12,
    paddingTop: 8,
    paddingRight: 20,
    paddingLeft: 12,
    paddingBottom: 16,
    children: [
      { ...child, id: 'a', y: 8 },
      { ...child, id: 'b', y: 48 },
    ],
  }
  page.children = page.selection = [card]
  const receive = receiver('ui')
  let state: State,
    seq = 0,
    commits = 0
  const sizes: number[][] = []
  const figma = {
    clientStorage,
    currentPage: page,
    viewport: { zoom: 1, center: { x: 500, y: 250 }, bounds: { x: 0, y: 0, width: 1000, height: 500 } },
    showUI: (_html: string, size: { width: number; height: number }) => sizes.push([size.width, size.height]),
    on,
    commitUndo: () => {
      commits++
    },
    getNodeByIdAsync: async () => card,
    ui: {
      onmessage: (_raw: string) => {},
      resize: (width: number, height: number) => sizes.push([width, height]),
      postMessage: (raw: string) => {
        const s = receive(raw)
        if (!s) throw Error('Ошибка формата состояния')
        state = s
      },
    },
  }
  runInNewContext(code, {
    figma,
    __html__: '',
    Date: { now: clock },
    setInterval: (fn: () => void) => on('timer', fn),
    clearInterval: () => {},
  })
  const send = (c: Command) => figma.ui.onmessage(encode(++seq, c))
  return {
    figma,
    sizes,
    page,
    card,
    events,
    send,
    get state() {
      return state
    },
    get commits() {
      return commits
    },
  }
}
