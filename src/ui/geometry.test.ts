import { describe, expect, it } from 'vitest'

import type { Bot, WorldNode } from '../sim/types.ts'
import { clampCamera } from './camera.ts'
import { PREDATOR_BODY_CELLS, PREDATOR_MIN_DRAWN_PX, PREDATOR_SEXED_SCALE, botAt,cellAtPixel, cellCenter, findBot, nodeAt, pickAt, predatorClickFloor, predatorPosition } from './geometry.ts'
import { computeLayout } from './render.ts'

const world = { width: 10, height: 8 }
const layout = { scale: 20, offsetX: 10, offsetY: 5 }

function node(id: number, kind: WorldNode['kind'], x: number, y: number, radius: number): WorldNode {
  return { id, kind, x, y, radius, amount: 0, capacity: 0, regen: 0, damage: 0, heal: 0, drainMult: 1, decay: 0, expires: 0, hunt: null }
}

function bot(id: number, x: number, y: number, px = x, py = y): Bot {
  return {
    id, x, y, px, py, energy: 1, health: 1, thirst: 1, age: 0, cooldown: 0, generation: 0, parentId: null, fatherId: null, sex: 'female', inbreeding: 0, lifespan: 3000, hue: 0,
    traits: { senseRadius: 1, caution: 0, reproThreshold: 1, metabolism: 1, sprint: 1, longevity: 1, hardiness: 1, wariness: 1 }, memory: [],
    intent: { kind: 'wander', targetId: null }, heading: 0,
  }
}

describe('cellAtPixel', () => {
  it('maps pixels to cells and back to the cell centre', () => {
    const cell = cellAtPixel(layout, world, 10 + 3 * 20 + 5, 5 + 2 * 20 + 19)
    expect(cell).toEqual({ cx: 3, cy: 2 })
    expect(cellCenter(cell!)).toEqual({ x: 3.5, y: 2.5 })
  })

  it('returns null outside the map, including the letterbox and the far edges', () => {
    expect(cellAtPixel(layout, world, 5, 50)).toBeNull()
    expect(cellAtPixel(layout, world, 50, 2)).toBeNull()
    expect(cellAtPixel(layout, world, 10 + 10 * 20, 50)).toBeNull()
    expect(cellAtPixel(layout, world, 50, 5 + 8 * 20)).toBeNull()
    expect(cellAtPixel(layout, world, 10, 5)).toEqual({ cx: 0, cy: 0 })
  })
})

describe('nodeAt', () => {
  it('prefers the smallest node, so a grove resource beats its danger', () => {
    const w = { nodes: [node(1, 'danger', 5, 5, 4), node(2, 'resource', 5, 5, 2)] }
    expect(nodeAt(w, 5.5, 5)?.id).toBe(2)
    expect(nodeAt(w, 8, 5)?.id).toBe(1)
    expect(nodeAt(w, 12, 5)).toBeUndefined()
  })

  it('prefers the newest among equal sizes', () => {
    const w = { nodes: [node(1, 'danger', 5, 5, 4), node(9, 'danger', 6, 5, 4)] }
    expect(nodeAt(w, 5.5, 5)?.id).toBe(9)
  })

  it('never picks rough ground, but does pick what stands on it', () => {
    const w = { nodes: [node(1, 'resource', 5, 5, 2), node(2, 'rough', 5, 5, 8.75)] }
    expect(nodeAt(w, 5.5, 5)?.id).toBe(1)
    expect(nodeAt(w, 11, 5)).toBeUndefined()
  })
})

describe('botAt and pickAt', () => {
  const w = { bots: [bot(3, 4, 4), bot(7, 4.5, 4)], nodes: [node(1, 'shelter', 4, 4, 3)] }

  it('picks the nearest bot within reach', () => {
    expect(botAt(w, 4.4, 4, 1, 1)?.id).toBe(7)
    expect(botAt(w, 9, 9, 1, 1)).toBeUndefined()
  })

  it('uses the blended position', () => {
    const moving = { bots: [bot(9, 6, 4, 2, 4)] }
    expect(botAt(moving, 2, 4, 0, 0.5)?.id).toBe(9)
    expect(botAt(moving, 6, 4, 1, 0.5)?.id).toBe(9)
  })

  it('selects a bot over a node, a node over nothing, and null when empty', () => {
    expect(pickAt(w, 4, 4, 1, 1)).toEqual({ kind: 'bot', id: 3 })
    expect(pickAt(w, 6, 4, 1, 0.2)).toEqual({ kind: 'node', id: 1 })
    expect(pickAt(w, 9, 9, 1, 1)).toBeNull()
  })
})

describe('findBot', () => {
  it('finds by id in an ascending list', () => {
    const w = { bots: [bot(2, 0, 0), bot(5, 0, 0), bot(9, 0, 0), bot(11, 0, 0)] }
    expect(findBot(w, 9)?.id).toBe(9)
    expect(findBot(w, 2)?.id).toBe(2)
    expect(findBot(w, 4)).toBeUndefined()
    expect(findBot({ bots: [] }, 1)).toBeUndefined()
  })
})

describe('predators', () => {
  const hunter = (id: number, x: number, y: number, px = x, py = y): WorldNode => ({
    ...node(id, 'predator', x, y, 4),
    hunt: { px, py, heading: 0, homeX: x, homeY: y, targetId: null, chase: 0, restUntil: 0, kills: 0 },
  })

  it('is hit by its body, not its threat ring', () => {
    const w = { nodes: [hunter(1, 5, 5)] }
    expect(nodeAt(w, 5 + PREDATOR_BODY_CELLS - 0.05, 5)?.id).toBe(1)
    expect(nodeAt(w, 5 + PREDATOR_BODY_CELLS + 0.1, 5)).toBeUndefined()
    expect(nodeAt(w, 7, 5)).toBeUndefined()
  })

  it('gives a predator with a sex a larger body, as it is drawn larger', () => {
    const plain = hunter(1, 5, 5)
    const sexed: WorldNode = { ...plain, hunt: { ...plain.hunt!, sex: 'female' } }
    const x = 5 + PREDATOR_BODY_CELLS * PREDATOR_SEXED_SCALE - 0.05
    expect(nodeAt({ nodes: [sexed] }, x, 5)?.id).toBe(1)
    expect(nodeAt({ nodes: [plain] }, x, 5)).toBeUndefined()
  })

  it('picks the predator on a click on its body', () => {
    const w = { bots: [bot(3, 8, 5)], nodes: [hunter(1, 5, 5)] }
    expect(pickAt(w, 5.2, 5, 1, 0.6)).toEqual({ kind: 'node', id: 1 })
  })

  it('keeps a bot inside the threat ring clickable, and a click in the ring on bare ground selects nothing', () => {
    const w = { bots: [bot(3, 7, 5)], nodes: [hunter(1, 5, 5)] }
    expect(pickAt(w, 7, 5, 1, 0.6)).toEqual({ kind: 'bot', id: 3 })
    expect(pickAt(w, 7, 6.5, 1, 0.6)).toBeNull()
  })

  it('still lets a resource inside the ring be picked', () => {
    const w = { nodes: [hunter(1, 5, 5), node(2, 'resource', 7, 5, 1.5)] }
    expect(nodeAt(w, 7, 5)?.id).toBe(2)
  })

  it('uses the blended position', () => {
    const w = { nodes: [hunter(1, 6, 5, 2, 5)] }
    expect(predatorPosition(w.nodes[0]!, 0.5)).toEqual({ x: 4, y: 5 })
    expect(nodeAt(w, 2, 5, 0)?.id).toBe(1)
    expect(nodeAt(w, 6, 5, 0)).toBeUndefined()
  })
})

describe('the predator click floor on a wider map', () => {
  it('is off on the standard map, and follows the drawn minimum on a wider one', () => {
    expect(predatorClickFloor({ width: 120 }, 2)).toBe(0)
    expect(predatorClickFloor({ width: 360 }, 0)).toBe(0)
    expect(predatorClickFloor({ width: 360 }, 2)).toBeCloseTo(PREDATOR_MIN_DRAWN_PX / 1.4 / 2, 12)
    // Zoomed in, the real body is the larger one again.
    expect(predatorClickFloor({ width: 360 }, 20)).toBeLessThan(PREDATOR_BODY_CELLS)
  })

  it('widens only what a click hits, not which of two covered nodes wins', () => {
    const hunt = { px: 5, py: 5, heading: 0, homeX: 5, homeY: 5, targetId: null, chase: 0, restUntil: 0, kills: 0 }
    const w = { nodes: [{ ...node(1, 'predator', 5, 5, 4), hunt }] }
    expect(nodeAt(w, 6.5, 5)).toBeUndefined()
    expect(nodeAt(w, 6.5, 5, 1, 2)?.id).toBe(1)
    expect(pickAt({ ...w, bots: [] }, 6.5, 5, 1, 1, 2)).toEqual({ kind: 'node', id: 1 })
  })
})

describe('picking under a zoomed camera (F1)', () => {
  // A 4x zoom of a 48x32 map in a 960x640 view, centred on (10, 8) (inside the map, so unchanged): 80 px per cell.
  const big = { width: 48, height: 32 }
  const zoomed = computeLayout({ width: 960, height: 640 }, big, clampCamera({ zoom: 4, cx: 10, cy: 8, follow: false }, big))

  it('finds the cell under a pixel', () => {
    expect(zoomed.scale).toBe(80)
    expect(cellAtPixel(zoomed, big, 480, 320)).toEqual({ cx: 10, cy: 8 })
    expect(cellAtPixel(zoomed, big, 479, 319)).toEqual({ cx: 9, cy: 7 })
    expect(cellAtPixel(zoomed, big, 0, 0)).toEqual({ cx: 4, cy: 4 })
  })

  it('a click reach in pixels is fewer cells when zoomed, so only a near bot is hit', () => {
    const reach = 14 / zoomed.scale
    const w = { bots: [bot(1, 10, 8), bot(2, 10.6, 8)], nodes: [] as WorldNode[] }
    expect(reach).toBeLessThan(0.2)
    expect(botAt(w, 10.05, 8, 1, reach)?.id).toBe(1)
    expect(botAt(w, 10.2, 8, 1, reach)).toBeUndefined()
  })
})
