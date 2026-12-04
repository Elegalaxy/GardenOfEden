import { describe, expect, it } from 'vitest'

import { edenPreset, rules, runPreset, runRules } from '../src/content/index.ts'
import { makeScript, parseEventSpec } from '../src/harness/script.ts'
import { withoutCone, withoutDiploid } from '../src/harness/survey.ts'
import { stateHash } from '../src/sim/hash.ts'
import { exposureAt } from '../src/sim/nodes.ts'
import { perceive } from '../src/sim/perception.ts'
import { buildNodeIndex, nodesNear } from '../src/sim/spatial.ts'
import { step } from '../src/sim/step.ts'
import type { MapSizeId, Preset, Rules, World, WorldFeature } from '../src/sim/types.ts'
import { createWorld } from '../src/sim/world.ts'

// The node index (src/sim/spatial.ts) is a speed-up only: with it, every bot's `perceive` and `exposureAt` give exactly what
// the walk over every node gives, ids in the same order. The pinned hashes were recorded before the index existed.

/** Compares every bot with and without the index; returns what the comparisons saw, so a scene cannot pass by being empty. */
function compare(world: World, active: Rules): { sensed: number; sheltered: number; plagued: number; harmed: number; bitten: number } {
  const index = buildNodeIndex(world.nodes)
  const seen = { sensed: 0, sheltered: 0, plagued: 0, harmed: 0, bitten: 0 }
  for (const bot of world.bots) {
    const linear = perceive(world, bot, active.tuning)
    const indexed = perceive(world, bot, active.tuning, index)
    expect(indexed.map((node) => node.id)).toEqual(linear.map((node) => node.id))
    const spot = exposureAt(world, bot.x, bot.y, active.tuning)
    expect(exposureAt(world, bot.x, bot.y, active.tuning, index)).toEqual(spot)
    expect(exposureAt(world, bot.x, bot.y, null, index)).toEqual(exposureAt(world, bot.x, bot.y))
    seen.sensed += linear.length
    if (spot.shelterId !== null) seen.sheltered += 1
    if (spot.plague > 0) seen.plagued += 1
    if (spot.damage > 0) seen.harmed += 1
    if (spot.predator > 0) seen.bitten += 1
  }
  // Spots on top of every node and on the map's corners, where the biting, healing and damage tests do pass.
  const spots = [
    ...world.nodes.map((node) => ({ x: node.x, y: node.y })),
    ...world.nodes.map((node) => ({ x: node.x + node.radius, y: node.y })),
    ...world.nodes.map((node) => ({ x: node.x, y: node.y - active.tuning.predator.biteRange })),
    { x: 0, y: 0 },
    { x: world.width, y: world.height },
  ]
  for (const { x, y } of spots) {
    const spot = exposureAt(world, x, y, active.tuning)
    expect(exposureAt(world, x, y, active.tuning, index)).toEqual(spot)
    if (spot.damage > 0) seen.harmed += 1
    if (spot.predator > 0) seen.bitten += 1
    if (spot.plague > 0) seen.plagued += 1
  }
  return seen
}

type Scene = { name: string; size: MapSizeId; features: WorldFeature[]; cone: boolean; events: string[] }

const SCENES: Scene[] = [
  { name: 'eden', size: 'standard', features: [], cone: true, events: [] },
  { name: 'eden without the cone', size: 'standard', features: [], cone: false, events: [] },
  { name: 'rough ground, a plague and a crater', size: 'standard', features: ['terrain'], cone: true, events: ['plague@900:60,40', 'meteor@950:30,20', 'plague@2900:30,20', 'meteor@2950:90,60'] },
  { name: 'large', size: 'large', features: [], cone: true, events: [] },
  { name: 'large without the cone, rough ground, a plague and a crater', size: 'large', features: ['terrain'], cone: false, events: ['plague@900:180,120', 'meteor@950:150,100', 'plague@2900:30,20', 'meteor@2950:210,140'] },
]

describe('the node index', () => {
  for (const scene of SCENES) {
    it(`matches the linear walk: ${scene.name}`, () => {
      const sized = runRules(scene.features, scene.size)
      const active = scene.cone ? sized : withoutCone(sized)
      const preset: Preset = runPreset(edenPreset, scene.features, scene.size)
      const world = createWorld('a', preset, active)
      const script = makeScript(scene.events.map((text) => parseEventSpec(text)))
      const totals = { sensed: 0, sheltered: 0, plagued: 0, harmed: 0, bitten: 0 }
      // Tick 1 as well: the founding predators are hungry and awake then, so the biting test passes somewhere.
      for (const tick of [0, 1, 1000, 3000]) {
        while (world.tick < tick) {
          script.due(world, active)
          step(world, active)
        }
        const seen = compare(world, active)
        for (const name of Object.keys(totals) as (keyof typeof totals)[]) totals[name] += seen[name]
      }
      expect(totals.sensed).toBeGreaterThan(0)
      expect(totals.sheltered).toBeGreaterThan(0)
      expect(totals.bitten).toBeGreaterThan(0)
      if (scene.events.length > 0) {
        expect(totals.plagued).toBeGreaterThan(0)
        expect(totals.harmed).toBeGreaterThan(0)
      }
    }, 120_000)
  }

  it('returns candidates in world.nodes order and leaves rough ground out', () => {
    const active = runRules(['terrain'], 'standard')
    const world = createWorld('a', runPreset(edenPreset, ['terrain'], 'standard'), active)
    const all = nodesNear(buildNodeIndex(world.nodes), 60, 40, 1000)
    expect(all).toEqual(world.nodes.filter((node) => node.kind !== 'rough'))
    expect(all.length).toBeLessThan(world.nodes.length)
  })
})

describe('hashes recorded before the index', () => {
  const run = (preset: Preset, active: Rules, ticks: number): string => {
    const world = createWorld('a', preset, active)
    for (let i = 0; i < ticks; i += 1) step(world, active)
    return stateHash(world)
  }

  it('large seed a at 6,000 ticks', () => {
    // The pin predates the shorter predator leave wait of bigger maps (SIM_VERSION 18), so it runs with the wait of that time.
    const active = withoutDiploid(structuredClone(runRules([], 'large'))) // and before diploid genes (D3)
    active.tuning.predator.prey.leaveAfter = rules.tuning.predator.prey.leaveAfter
    expect(run(runPreset(edenPreset, [], 'large'), active, 6000)).toBe('ee747cb703372c7c')
  }, 300_000)

  it('eden seed a at 20,000 ticks, with and without the cone and on rough ground', () => {
    // The pins predate diploid genes (D3): they run on the haploid control.
    const haploid = withoutDiploid(rules)
    expect(run(edenPreset, haploid, 20000)).toBe('11db4a04b9f9a128')
    expect(run(edenPreset, withoutCone(haploid), 20000)).toBe('82d9fd8e64858803')
    expect(run(runPreset(edenPreset, ['terrain'], 'standard'), withoutDiploid(runRules(['terrain'], 'standard')), 20000)).toBe('182cb0d400939bb8')
  }, 600_000)
})
