import { describe, expect, it } from 'vitest'

import { edenPreset, rules } from '../src/content/index.ts'
import { stateHash } from '../src/sim/hash.ts'
import { preyNear } from '../src/sim/localPrey.ts'
import { predatorLife } from '../src/sim/predators.ts'
import { step } from '../src/sim/step.ts'
import type { Preset, Rules, World, WorldNode } from '../src/sim/types.ts'
import { createWorld } from '../src/sim/world.ts'
import { noDiploid, withLocalPrey } from './variants.ts'

// Local prey (LP1, off): the shipped world is untouched, the rule is deterministic, and its three parts (cub spots, thin-ground leaving, den arrivals)
// act as written. Scene tests call `predatorLife` directly with the tick set by hand; bots in a scene stay where the preset puts them.

// Eden seed a at 5,000 ticks on the shipped rules, taken on origin/main before LP1 existed (the same pin as tests/features.test.ts).
const PIN_A_5000 = '03cc23ee3c4d0701'

const eco = rules.tuning.predator.ecology

function scene(over: Partial<Preset>): Preset {
  return { id: 'test', label: 'Test scene', width: 200, height: 200, nodes: [], scatter: [], bots: [], scatterBots: 0, ...over }
}

const predatorsOf = (world: World): WorldNode[] => world.nodes.filter((node) => node.kind === 'predator')
const lifeOf = (node: WorldNode) => node.hunt!.life!

function lifeTick(world: World, r: Rules): void {
  world.tick += 1
  predatorLife(world, r)
}

/** `n` bots in a tight cluster around (cx, cy). */
function cluster(cx: number, cy: number, n: number): { x: number; y: number }[] {
  return Array.from({ length: n }, (_, i) => ({ x: cx + (i % 5) * 0.5, y: cy + Math.floor(i / 5) * 0.5 }))
}

describe('rule off', () => {
  it('Eden seed a at 5,000 ticks hashes as it did before LP1, with no local or thinSince key', () => {
    const haploid = noDiploid(rules)
    const world = createWorld('a', edenPreset, haploid)
    let thin = false
    while (world.tick < 5000) {
      step(world, haploid)
      for (const node of predatorsOf(world)) if ('thinSince' in lifeOf(node)) thin = true
    }
    expect(stateHash(world)).toBe(PIN_A_5000)
    expect('local' in world.ecology!).toBe(false)
    expect(Object.keys(world.ecology!)).toEqual(['dens', 'stats', 'prey'])
    expect(thin).toBe(false)
  })
})

describe('rule on', () => {
  it('two runs with the same seed hash the same, and the world has a local key', () => {
    const r = withLocalPrey(rules)
    const a = createWorld('a', edenPreset, r)
    const b = createWorld('a', edenPreset, r)
    expect(a.ecology!.local).toEqual({ left: 0, blocked: 0 })
    for (let i = 0; i < 3000; i += 1) {
      step(a, r)
      step(b, r)
    }
    expect(stateHash(a)).toBe(stateHash(b))
  })

  it('a cub settles only where bots are plentiful', () => {
    const r = withLocalPrey(rules, { cubMin: 12, thinBelow: 4 })
    const open = { ...r, tuning: { ...r.tuning, predator: { ...r.tuning.predator, prey: { ...r.tuning.predator.prey, minCount: 5, leaveAfter: 1_000_000 }, ecology: { ...eco, drain: 0, homeTries: 50 } } } }
    const world = createWorld('a', scene({ nodes: [{ kind: 'predator', x: 100, y: 100 }], bots: cluster(140, 100, 20) }), open)
    const parent = predatorsOf(world)[0]!
    const life = lifeOf(parent)
    life.kidsKills = eco.killsPerCub
    life.age = eco.adultAge
    life.energy = eco.cubCost + eco.huntBelow
    lifeTick(world, open)
    const all = predatorsOf(world)
    expect(all).toHaveLength(2)
    const cub = all.find((node) => node.id !== parent.id)!
    expect(preyNear(world.bots, cub.hunt!.homeX, cub.hunt!.homeY, open.tuning.predator.localPrey.radius)).toBeGreaterThanOrEqual(12)
    expect(world.ecology!.local!.blocked).toBeGreaterThan(0)
  })
})

describe('thin ground', () => {
  // Two predators far from every bot, a limit that never fires the global leaving, leaving after 110 ticks thin (checked every 25).
  const base = withLocalPrey(rules, { thinAfter: 110, checkEvery: 25 })
  const make = (minCount: number): Rules => ({
    ...base,
    tuning: { ...base.tuning, predator: { ...base.tuning.predator, prey: { ...base.tuning.predator.prey, minCount, leaveAfter: 1_000_000 }, ecology: { ...eco, drain: 0 } } },
  })
  const twoThin = (r: Rules): World => createWorld('a', scene({ nodes: [{ kind: 'predator', x: 40, y: 40 }, { kind: 'predator', x: 160, y: 160 }], bots: cluster(100, 100, 15) }), r)

  it('a thin predator leaves at the first check tick after thinAfter, lowest energy first', () => {
    const r = make(1)
    const world = twoThin(r)
    const [a, b] = predatorsOf(world)
    lifeOf(a!).energy = 50
    lifeOf(b!).energy = 40
    for (let i = 0; i < 149; i += 1) lifeTick(world, r)
    expect(predatorsOf(world)).toHaveLength(2)
    expect(lifeOf(a!).thinSince).toBe(25)
    lifeTick(world, r) // tick 150: thin for 125 >= 110 on a check tick
    expect(predatorsOf(world).map((node) => node.id)).toEqual([a!.id])
    expect(world.ecology!.local!.left).toBe(1)
    // minCount holds: the last predator stays however long it is thin.
    for (let i = 0; i < 400; i += 1) lifeTick(world, r)
    expect(predatorsOf(world)).toHaveLength(1)
    expect(world.ecology!.local!.left).toBe(1)
  })

  it('a placed predator never leaves, and minCount keeps the count up', () => {
    const r = make(1)
    const world = twoThin(r)
    for (const node of predatorsOf(world)) lifeOf(node).origin = 'placed'
    for (let i = 0; i < 400; i += 1) lifeTick(world, r)
    expect(predatorsOf(world)).toHaveLength(2)
    expect('thinSince' in lifeOf(predatorsOf(world)[0]!)).toBe(false)
    const held = make(2)
    const w2 = twoThin(held)
    for (let i = 0; i < 400; i += 1) lifeTick(w2, held)
    expect(predatorsOf(w2)).toHaveLength(2)
  })

  it('a predator with bots near its home is not thin', () => {
    const r = make(1)
    const world = createWorld('a', scene({ nodes: [{ kind: 'predator', x: 100, y: 100 }, { kind: 'predator', x: 160, y: 160 }], bots: cluster(100, 100, 15) }), r)
    for (let i = 0; i < 400; i += 1) lifeTick(world, r)
    const [a, b] = predatorsOf(world)
    expect(a).toBeDefined()
    expect(b).toBeUndefined()
    expect(a!.hunt!.homeX).toBe(100)
    expect('thinSince' in lifeOf(a!)).toBe(false)
  })
})

describe('dens', () => {
  const make = (minCount: number, local: boolean): Rules => {
    const on = withLocalPrey(rules, { cubMin: 12, thinBelow: 4, checkEvery: 25 })
    const base = { ...on, tuning: { ...on.tuning, predator: { ...on.tuning.predator, localPrey: { ...on.tuning.predator.localPrey, enabled: local } } } }
    return {
      ...base,
      tuning: {
        ...base.tuning,
        predator: { ...base.tuning.predator, prey: { ...base.tuning.predator.prey, perPredator: 5, minCount, leaveAfter: 1_000_000 }, ecology: { ...eco, drain: 0, recolonizeTicks: 5 } },
      },
    }
  }
  // A predator at (40,40) among the bots, and a vacant den at (160,160) with none near. The limit is 3 (15 bots / 5).
  const vacant = (r: Rules): World => {
    const world = createWorld('a', scene({ nodes: [{ kind: 'predator', x: 40, y: 40 }, { kind: 'predator', x: 160, y: 160 }], bots: cluster(40, 40, 15) }), r)
    world.nodes = world.nodes.filter((node) => !(node.kind === 'predator' && node.x === 160))
    return world
  }

  it('a thin den stays vacant past recolonizeTicks, unless the count is under minCount', () => {
    const thin = make(1, true)
    const world = vacant(thin)
    for (let i = 0; i < 120; i += 1) lifeTick(world, thin)
    expect(predatorsOf(world)).toHaveLength(1)
    expect(world.ecology!.stats.arrivals).toBe(0)
    const waived = make(2, true)
    const w2 = vacant(waived)
    for (let i = 0; i < 120; i += 1) lifeTick(w2, waived)
    expect(predatorsOf(w2)).toHaveLength(2)
    expect(w2.ecology!.stats.arrivals).toBe(1)
  })

  it('with the rule off the same den is taken as soon as it is due', () => {
    const off = make(1, false)
    const world = vacant(off)
    for (let i = 0; i < 120; i += 1) lifeTick(world, off)
    expect(predatorsOf(world)).toHaveLength(2)
  })

  it('a newcomer comes only on a check tick, to a den with bots near it', () => {
    const r = make(1, true)
    const world = createWorld('a', scene({ nodes: [{ kind: 'predator', x: 40, y: 40 }, { kind: 'predator', x: 160, y: 160 }], bots: [...cluster(40, 40, 15), ...cluster(160, 160, 15)] }), r)
    world.nodes = world.nodes.filter((node) => !(node.kind === 'predator' && node.x === 160))
    let arrivedAt = -1
    for (let i = 0; i < 120 && arrivedAt < 0; i += 1) {
      lifeTick(world, r)
      if (predatorsOf(world).length === 2) arrivedAt = world.tick
    }
    expect(arrivedAt).toBeGreaterThan(0)
    expect(arrivedAt % 25).toBe(0)
  })
})
