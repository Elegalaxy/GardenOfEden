import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { blankPreset, edenPreset, FEATURES, featureRules, presetForSize, presets, rules, rulesForSize, runPreset, runRules, SIZES } from '../src/content/index.ts'
import { surveySeed } from '../src/harness/survey.ts'
import { stateHash } from '../src/sim/hash.ts'
import { step } from '../src/sim/step.ts'
import type { MapSizeId, Preset, Rules, World } from '../src/sim/types.ts'
import { createWorld } from '../src/sim/world.ts'

// Map sizes (src/content/sizes.ts): standard changes nothing at all; large and huge tile the preset (densities held) and
// scale the map-wide limits; scenarios are standard only.

const ids: MapSizeId[] = ['standard', 'large', 'huge']

function run(preset: Preset, active: Rules, seed: string, ticks: number): World {
  const world = createWorld(seed, preset, active)
  for (let i = 0; i < ticks; i += 1) step(world, active)
  return world
}

describe('the size list', () => {
  it('lists the three sizes, k tiles of the 120 x 80 map per side', () => {
    expect(SIZES.map((size) => size.id)).toEqual(ids)
    expect(SIZES.map((size) => size.k)).toEqual([1, 2, 3])
    for (const size of SIZES) {
      expect(size.width).toBe(edenPreset.width * size.k)
      expect(size.height).toBe(edenPreset.height * size.k)
    }
  })
})

describe('the standard size', () => {
  it('hands back the very same rules and preset', () => {
    for (const preset of presets) expect(presetForSize(preset, 'standard')).toBe(preset)
    expect(rulesForSize(rules, 'standard')).toBe(rules)
    expect(runRules([], 'standard')).toBe(rules)
    expect(runRules(['poison'], 'standard')).toBe(featureRules(['poison']))
    expect(runPreset(edenPreset, [], 'standard')).toBe(edenPreset)
  })

  it('prints the same run and hash with and without --size standard', () => {
    const cli = resolve(process.cwd(), 'src/harness/cli.ts')
    const call = (extra: string[]): string =>
      execFileSync(process.execPath, ['--import', 'tsx', cli, '--seed', 'a', '--ticks', '300', ...extra], { encoding: 'utf8' })
    const plain = call([])
    expect(call(['--size', 'standard'])).toBe(plain)
    expect(plain).toContain(`hash ${stateHash(run(edenPreset, rules, 'a', 300))}`)
  }, 60_000)
})

describe('a bigger size', () => {
  it('tiles the preset and keeps every node on the map', () => {
    for (const id of ['large', 'huge'] as const) {
      const { k, width, height } = SIZES.find((size) => size.id === id)!
      const area = k * k
      const sized = presetForSize(edenPreset, id)
      expect(sized.id).toBe(edenPreset.id)
      expect([sized.width, sized.height]).toEqual([width, height])
      expect(sized.nodes).toHaveLength(edenPreset.nodes.length * area)
      expect(sized.terrain).toHaveLength(edenPreset.terrain!.length * area)
      expect(sized.scatterBots).toBe(edenPreset.scatterBots * area)
      expect(sized.scatter.map((group) => group.count)).toEqual(edenPreset.scatter.map((group) => group.count * area))
      // Row-major tiles: the second copy of the first node is one tile to the right, the (k + 1)th one tile down.
      const first = edenPreset.nodes[0]!
      expect(sized.nodes[edenPreset.nodes.length]).toEqual({ ...first, x: first.x + 120 })
      expect(sized.nodes[k * edenPreset.nodes.length]).toEqual({ ...first, y: first.y + 80 })

      const world = createWorld('a', sized, rulesForSize(rules, id))
      const base = createWorld('a', edenPreset, rules)
      expect(world.bots).toHaveLength(base.bots.length * area)
      expect(world.nodes).toHaveLength(base.nodes.length * area)
      for (const node of world.nodes) {
        expect(node.x).toBeGreaterThanOrEqual(0)
        expect(node.x).toBeLessThanOrEqual(width)
        expect(node.y).toBeGreaterThanOrEqual(0)
        expect(node.y).toBeLessThanOrEqual(height)
      }
    }
  })

  it('scales the map-wide limits by the area and leaves the rest', () => {
    const large = rulesForSize(rules, 'large')
    const t = rules.tuning
    expect(large).not.toBe(rules)
    expect(large.tuning.predator.maxCount).toBe(t.predator.maxCount * 4)
    expect(large.tuning.player.maxNodes).toBe(t.player.maxNodes * 4)
    expect(large.tuning.ruin.maxCount).toBe(t.ruin.maxCount * 4)
    expect(large.tuning.terrain.maxCount).toBe(t.terrain.maxCount * 4)
    expect(large.tuning.lineage).toEqual({ maxRecords: t.lineage.maxRecords * 4, pruneTo: t.lineage.pruneTo * 4 })
    expect(large.tuning.logCap).toBe(t.logCap * 4)
    expect(large.tuning.poison.toxicCount).toBe(t.poison.toxicCount * 4)
    expect(large.tuning.predator.prey).toEqual({ ...t.predator.prey, leaveAfter: 125 })
    expect(rulesForSize(rules, 'huge').tuning.predator.prey.leaveAfter).toBe(56)
    expect(rulesForSize(rules, 'huge').tuning.predator.prey.perPredator).toBe(20)
    expect(large.tuning.predator.prey.perPredator).toBe(t.predator.prey.perPredator)
    expect(large.tuning.population.cap).toBe(t.population.cap)
    expect(large.tuning.events).toEqual(t.events)
    expect(large.tuning.predator.sexes).toEqual(t.predator.sexes)
    // The shipped rules are untouched, and a combination is built once.
    expect(rules.tuning.predator.maxCount).toBe(8)
    expect(runRules([], 'large')).toBe(runRules([], 'large'))
    expect(runRules([], 'large').tuning.predator.maxCount).toBe(32)
    expect(runRules([], 'huge').tuning.predator.maxCount).toBe(72)
  })

  it('tiles the rough belt of a featured world and scales its limit', () => {
    expect(runPreset(blankPreset, ['terrain'], 'large').terrain).toHaveLength(16)
    const active = runRules(FEATURES.map((feature) => feature.id), 'large')
    expect(active.tuning.terrain.enabled).toBe(true)
    expect(active.tuning.terrain.maxCount).toBe(96)
  })

  it('keeps toxic food as common per area on a bigger map', () => {
    const base = runRules(['poison'], 'standard').tuning.poison.toxicCount
    for (const [size, area] of [['large', 4], ['huge', 9]] as const) {
      const world = createWorld('a', runPreset(edenPreset, ['poison'], size), runRules(['poison'], size))
      expect(world.nodes.filter((node) => node.toxin !== undefined)).toHaveLength(base * area)
    }
  })

  it('is deterministic', () => {
    const preset = presetForSize(edenPreset, 'large')
    const active = rulesForSize(rules, 'large')
    const first = run(preset, active, 'a', 200)
    expect(stateHash(run(preset, active, 'a', 200))).toBe(stateHash(first))
    expect(surveySeed('a', preset, active, 200, 50).hash).toBe(stateHash(first))
  })

  it('refuses a scripted preset', () => {
    for (const preset of presets) {
      if (preset.script === undefined) {
        expect(() => presetForSize(preset, 'huge')).not.toThrow()
      } else {
        expect(() => presetForSize(preset, 'large')).toThrow(/standard map/)
        expect(() => presetForSize(preset, 'huge')).toThrow(/standard map/)
      }
    }
  })
})
