import { boundsOf, inside, scene } from './canvas'
import { eligible } from './document'
import { identity, localVector } from './geometry'
import type { Box } from '../../shared/types'

export type Destination = { parent: FrameNode; index: number; line?: Box; box: Box }
function contains(root: BaseNode, n: BaseNode) {
  for (let p: BaseNode | null = n; p; p = p.parent) if (p.id === root.id) return true
  return false
}
export function relative(parent: Transform, world: Transform): Transform {
  const x = localVector(parent, world[0][0], world[1][0]),
    y = localVector(parent, world[0][1], world[1][1])
  const t = localVector(parent, world[0][2] - parent[0][2], world[1][2] - parent[1][2])
  return [
    [x.x, y.x, t.x],
    [x.y, y.y, t.y],
  ]
}
export function destination(
  list: ReturnType<typeof scene>,
  point: { x: number; y: number },
  exclude?: SceneNode,
  frame?: Box,
): Destination | undefined {
  for (const entry of list) {
    const n = entry.node
    if (
      n.type !== 'FRAME' ||
      n.removed ||
      entry.ambiguous ||
      !eligible(n) ||
      !inside(n, point) ||
      (frame &&
        ![frame.x, frame.x + frame.width].every((x) =>
          [frame.y, frame.y + frame.height].every((y) => inside(n, { x, y })),
        )) ||
      entry.clips.some((c) => !inside(c, point)) ||
      (exclude && contains(exclude, n)) ||
      n.children.some((c) => 'isMask' in c && c.isMask) ||
      n.layoutMode === 'GRID'
    )
      continue
    const box = boundsOf(n)
    if (n.layoutMode === 'NONE') return { parent: n, index: n.children.length, box }
    const m = n.absoluteTransform,
      v = localVector(m, point.x - m[0][2], point.y - m[1][2])
    const vertical = n.layoutMode === 'VERTICAL'
    const along = vertical ? 'y' : 'x',
      span = vertical ? 'height' : 'width'
    const flow = n.children.filter(
      (c) =>
        c.visible && 'layoutPositioning' in c && c.layoutPositioning !== 'ABSOLUTE' && c.id !== exclude?.id,
    )
    const row =
      n.layoutWrap === 'WRAP' && flow.length
        ? flow.reduce((a, b) =>
            Math.abs(a.y + a.height / 2 - v.y) < Math.abs(b.y + b.height / 2 - v.y) ? a : b,
          )
        : undefined
    const items = row ? flow.filter((c) => c.y < row.y + row.height && c.y + c.height > row.y) : flow
    const next = items.find((c) => v[along] < c[along] + c[span] / 2)
    const last = items[items.length - 1]
    const index = next
      ? n.children.findIndex((c) => c.id === next.id)
      : last
        ? n.children.findIndex((c) => c.id === last.id) + 1
        : n.children.length
    const offset = next
      ? next[along]
      : last
        ? last[along] + last[span]
        : vertical
          ? n.paddingTop
          : n.paddingLeft
    const x = vertical ? n.paddingLeft : offset,
      y = vertical ? offset : (row?.y ?? n.paddingTop)
    const line = {
      x: m[0][2] + m[0][0] * x + m[0][1] * y,
      y: m[1][2] + m[1][0] * x + m[1][1] * y,
      width: vertical ? Math.max(1, n.width - n.paddingLeft - n.paddingRight) : 2,
      height: vertical ? 2 : Math.max(1, row?.height ?? n.height - n.paddingTop - n.paddingBottom),
      angle: box.angle,
    }
    return { parent: n, index, line, box }
  }
}
export function put(node: SceneNode, d: Destination | undefined, world: Transform) {
  const parent = d?.parent ?? figma.currentPage
  const local = relative(d?.parent.absoluteTransform ?? identity, world)
  if (d) d.parent.insertChild(d.index, node)
  else if (node.parent?.id !== parent.id) parent.appendChild(node)
  if (d && d.parent.layoutMode !== 'NONE' && 'layoutPositioning' in node) node.layoutPositioning = 'AUTO'
  else node.relativeTransform = local
}
export function dropTarget(node: SceneNode) {
  const world = node.absoluteBoundingBox
  if (
    !world ||
    !node.absoluteTransform ||
    !(node.parent?.type === 'PAGE' || (node.parent?.type === 'FRAME' && node.parent.layoutMode === 'NONE'))
  )
    return
  const p = { x: world.x + world.width / 2, y: world.y + world.height / 2 }
  return destination(scene(figma.currentPage, figma.viewport.bounds), p, node)
}
export function reparent(node: SceneNode) {
  const old = node.parent
  if (
    !node.absoluteBoundingBox ||
    !old ||
    !(old.type === 'PAGE' || (old.type === 'FRAME' && old.layoutMode === 'NONE'))
  )
    return
  const d = dropTarget(node)
  if ((d?.parent ?? figma.currentPage).id === old.id || old.children.some((c) => 'isMask' in c && c.isMask))
    return
  const index = old.children.findIndex((c) => c.id === node.id),
    matrix = node.relativeTransform
  try {
    put(node, d, node.absoluteTransform)
  } catch (error) {
    old.insertChild(index, node)
    node.relativeTransform = matrix
    throw error
  }
}
