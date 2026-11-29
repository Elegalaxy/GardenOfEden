// A coarse grid over the nodes, so that `perceive` (perception.ts) and `exposureAt` (nodes.ts) look only at the nodes
// near a point instead of every node on the map. It is a speed-up and nothing else: it must never leave out a node that
// could pass the caller's own test, the caller runs its unchanged test on what comes back, and candidates come back in
// `world.nodes` order (floating-point sums and first-found tie-breaks depend on that order). No random draws, nothing in
// the World, so no hash changes.
//
// A node sits in the one cell that holds its centre, so a query must reach `maxRadius` further than the distance it
// tests. Rough nodes are left out (neither caller reads them). `maxRadius` covers every other node but predators, which
// both callers measure to the centre.
//
// The index holds the node objects themselves and their positions as they were when it was built. `step` builds it once
// per tick, after the predators have moved: until the bot loop ends no node moves and `world.nodes` is not replaced
// (what a kill changes, `hunt`, is read through the object).

import type { WorldNode } from './types.ts'

// Cell side in map cells. Speed only: any positive number gives the same results.
const CELL = 8

type Entry = { order: number; node: WorldNode }

export type NodeIndex = {
  cells: Map<number, Entry[]>
  /** The largest radius of an indexed node that is not a predator. */
  maxRadius: number
}

function key(cx: number, cy: number): number {
  return cx * 4096 + cy
}

export function buildNodeIndex(nodes: readonly WorldNode[]): NodeIndex {
  const cells = new Map<number, Entry[]>()
  let maxRadius = 0
  for (let order = 0; order < nodes.length; order += 1) {
    const node = nodes[order]!
    if (node.kind === 'rough') continue
    if (node.kind !== 'predator' && node.radius > maxRadius) maxRadius = node.radius
    const k = key(Math.floor(node.x / CELL), Math.floor(node.y / CELL))
    const list = cells.get(k)
    if (list === undefined) cells.set(k, [{ order, node }])
    else list.push({ order, node })
  }
  return { cells, maxRadius }
}

/**
 * Every indexed node whose centre is within `half` of (x, y) along both axes, and possibly more (whole cells are
 * taken), in `world.nodes` order.
 */
export function nodesNear(index: NodeIndex, x: number, y: number, half: number): WorldNode[] {
  const found: Entry[] = []
  const x0 = Math.floor((x - half) / CELL)
  const x1 = Math.floor((x + half) / CELL)
  const y0 = Math.floor((y - half) / CELL)
  const y1 = Math.floor((y + half) / CELL)
  for (let cx = x0; cx <= x1; cx += 1) {
    for (let cy = y0; cy <= y1; cy += 1) {
      const list = index.cells.get(key(cx, cy))
      if (list === undefined) continue
      for (const entry of list) {
        // Insertion sort by order: the lists are short.
        let at = found.length
        while (at > 0 && found[at - 1]!.order > entry.order) {
          found[at] = found[at - 1]!
          at -= 1
        }
        found[at] = entry
      }
    }
  }
  const out: WorldNode[] = []
  for (const entry of found) out.push(entry.node)
  return out
}
