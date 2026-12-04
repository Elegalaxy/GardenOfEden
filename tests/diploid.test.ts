import { describe, expect, it } from 'vitest'

import { edenPreset, rules } from '../src/content/index.ts'
import { applyCommand } from '../src/sim/commands.ts'
import { diploidStats, express, expressAll, homozygous } from '../src/sim/diploid.ts'
import { stateHash } from '../src/sim/hash.ts'
import { replayWorld } from '../src/sim/replay.ts'
import { spawnChildren } from '../src/sim/reproduction.ts'
import { deriveStream, nextFloat } from '../src/sim/rng.ts'
import { step } from '../src/sim/step.ts'
import { TRAIT_NAMES } from '../src/sim/traits.ts'
import type { Conception } from '../src/sim/reproduction.ts'
import type { Preset, Rules, World } from '../src/sim/types.ts'
import { createWorld } from '../src/sim/world.ts'
import { noDiploid, withDiploid } from './variants.ts'

// Diploid genes (D1 mechanics, switched ON in Eden by D3). These need the real rules, so they live here.

/** Eden seed a at 5,000 ticks and seed b at 20,000, measured on main before any D1 change: the haploid control (`noDiploid`) must still give them. */
const PIN_A_5000 = '03cc23ee3c4d0701'
const PIN_B_20000 = 'a44d483eff987840'
/** The same two runs on the shipped rules with diploid genes on (D3, SIM_VERSION 20). */
const PIN_A_5000_DIPLOID = '3a900349a448ef6d'
const PIN_B_20000_DIPLOID = 'a444362578f4f393'

const off = noDiploid(rules)

const on = withDiploid(rules)

function scene(over: Partial<Preset> = {}): Preset {
  return { id: 'test', label: 'Test scene', width: 60, height: 60, nodes: [], scatter: [], bots: [], scatterBots: 0, ...over }
}

function run(seed: string, active: Rules, ticks: number): World {
  const w = createWorld(seed, edenPreset, active)
  while (w.tick < ticks) step(w, active)
  return w
}

function advance(stream: ReturnType<typeof deriveStream>, draws: number): void {
  for (let i = 0; i < draws; i += 1) nextFloat(stream)
}

describe('shipped on, with its pins', () => {
  it('ships on with every dominance 0.5 and mutationScale 1', () => {
    expect(rules.tuning.diploid.enabled).toBe(true)
    expect(rules.tuning.diploid.mutationScale).toBe(1)
    for (const name of TRAIT_NAMES) expect(rules.tuning.diploid.dominance[name]).toBe(0.5)
  })

  it('hashes Eden seed a at 5,000 ticks as pinned, with alleles on every bot', () => {
    const w = run('a', rules, 5000)
    expect(stateHash(w)).toBe(PIN_A_5000_DIPLOID)
    expect(w.diploid).toBeDefined()
    expect(w.bots.every((b) => b.alleles !== undefined)).toBe(true)
  })

  it('hashes Eden seed b at 20,000 ticks as pinned', { timeout: 600_000 }, () => {
    expect(stateHash(run('b', rules, 20000))).toBe(PIN_B_20000_DIPLOID)
  })
})

describe('with diploid off (the haploid control)', () => {

  it('leaves Eden seed a at 5,000 ticks bit-identical, with no diploid key and no alleles', () => {
    const w = run('a', off, 5000)
    expect(stateHash(w)).toBe(PIN_A_5000)
    expect('diploid' in w).toBe(false)
    expect(w.bots.some((b) => 'alleles' in b)).toBe(false)
  })

  it('leaves Eden seed b at 20,000 ticks bit-identical', { timeout: 600_000 }, () => {
    const w = run('b', off, 20000)
    expect(stateHash(w)).toBe(PIN_B_20000)
    expect('diploid' in w).toBe(false)
  })
})

describe('checkDiploid through createWorld', () => {
  it('does not mind a wild mutation strength with the rule off, but refuses it with the rule on', () => {
    const wild = { ...rules, tuning: { ...rules.tuning, mutation: { ...rules.tuning.mutation, strength: 0.9 } } }
    expect(() => createWorld('a', edenPreset, wild)).not.toThrow()
    const wildOn = withDiploid(wild)
    const scaled = { ...wildOn, tuning: { ...wildOn.tuning, diploid: { ...wildOn.tuning.diploid, mutationScale: 1.2 } } }
    expect(() => createWorld('a', edenPreset, scaled)).toThrow(RangeError)
  })

  it('refuses a bad dominance even with the rule off', () => {
    const bad = { ...rules, tuning: { ...rules.tuning, diploid: { ...rules.tuning.diploid, dominance: { ...rules.tuning.diploid.dominance, caution: 2 } } } }
    expect(() => createWorld('a', edenPreset, bad)).toThrow(RangeError)
  })
})

describe('founders and placed bots', () => {
  it('founders are homozygous and no draw is taken at creation', () => {
    const w = createWorld('a', edenPreset, on)
    expect(w.diploid).toBeDefined()
    expect(w.diploid?.stream).toEqual(deriveStream('a', 'diploid'))
    expect(w.bots.length).toBeGreaterThan(0)
    for (const bot of w.bots) {
      expect(bot.alleles).toEqual(homozygous(bot.traits))
      for (const name of TRAIT_NAMES) expect(bot.alleles?.[name][0]).toBe(bot.alleles?.[name][1])
    }
  })

  it('a placed bot is homozygous too', () => {
    const w = createWorld('a', scene(), on)
    const result = applyCommand(w, on, { type: 'placeBot', x: 10, y: 10 })
    expect(result.ok).toBe(true)
    expect(w.bots[0].alleles).toEqual(homozygous(w.bots[0].traits))
    expect(w.diploid?.stream).toEqual(deriveStream('a', 'diploid'))
  })

  it('refuses nothing about a placed bot when the rule is off', () => {
    const w = createWorld('a', scene(), off)
    applyCommand(w, off, { type: 'placeBot', x: 10, y: 10 })
    expect('alleles' in w.bots[0]).toBe(false)
  })
})

describe('draw counts through spawnChildren', () => {
  function conception(w: World, father: boolean): Conception {
    const mother = w.bots[0]
    const dad = w.bots[1]
    return {
      parentId: mother.id,
      fatherId: father ? dad.id : null,
      generation: 0,
      traits: { ...mother.traits },
      fatherTraits: father ? { ...dad.traits } : null,
      hue: mother.hue,
      fatherHue: father ? dad.hue : null,
      memory: [],
      fatherMemory: [],
      x: 30,
      y: 30,
      energy: 20,
      alleles: mother.alleles,
      ...(father ? { fatherAlleles: dad.alleles } : {}),
    }
  }

  it('a sexual child takes 48 diploid draws and 4 birth draws (angle, reach, heading, sex)', () => {
    const w = createWorld('a', scene({ bots: [{ x: 30, y: 30 }, { x: 31, y: 30 }] }), on)
    const birth = structuredClone(w.rng.birth)
    const dip = structuredClone(w.diploid!.stream)
    spawnChildren(w, [conception(w, true)], on.tuning)
    advance(birth, 4)
    advance(dip, 48)
    expect(w.rng.birth).toEqual(birth)
    expect(w.diploid?.stream).toEqual(dip)
    expect(w.bots).toHaveLength(3)
  })

  it('an asexual child takes 32 diploid draws and 3 birth draws', () => {
    const w = createWorld('a', scene({ bots: [{ x: 30, y: 30 }, { x: 31, y: 30 }] }), on)
    const birth = structuredClone(w.rng.birth)
    const dip = structuredClone(w.diploid!.stream)
    spawnChildren(w, [conception(w, false)], on.tuning)
    advance(birth, 3)
    advance(dip, 32)
    expect(w.rng.birth).toEqual(birth)
    expect(w.diploid?.stream).toEqual(dip)
  })

  it('the child expresses its alleles', () => {
    const w = createWorld('a', scene({ bots: [{ x: 30, y: 30 }, { x: 31, y: 30 }] }), on)
    spawnChildren(w, [conception(w, true)], on.tuning)
    const child = w.bots[2]
    expect(child.alleles).toBeDefined()
    expect(child.traits).toEqual(expressAll(child.alleles!, on.tuning.diploid.dominance))
    expect(Object.keys(child).at(-1)).toBe('alleles')
  })
})

describe('the expressed-value invariant', () => {
  function check(w: World, active: Rules): void {
    for (const bot of w.bots) {
      expect(bot.alleles).toBeDefined()
      for (const name of TRAIT_NAMES) {
        const [a, b] = bot.alleles![name]
        expect(bot.traits[name]).toBe(express(a, b, active.tuning.diploid.dominance[name]))
        const { min, max } = active.tuning.mutation.bounds[name]
        expect(a >= min && a <= max && b >= min && b <= max).toBe(true)
        expect(bot.traits[name] >= min && bot.traits[name] <= max).toBe(true)
      }
    }
  }

  it('holds for every living bot after 5,000 ticks (blended)', { timeout: 120_000 }, () => {
    const w = run('a', on, 5000)
    expect(w.bots.length).toBeGreaterThan(0)
    expect(w.bots.some((b) => b.generation > 0)).toBe(true)
    check(w, on)
    const stats = diploidStats(w.bots, on.tuning)
    expect(stats.het).toBeGreaterThan(0)
  })

  it('holds with longevity and metabolism dominance 0.8', { timeout: 120_000 }, () => {
    const dom = withDiploid(rules, { dominance: { ...rules.tuning.diploid.dominance, longevity: 0.8, metabolism: 0.8 } })
    const w = run('a', dom, 5000)
    expect(w.bots.length).toBeGreaterThan(0)
    check(w, dom)
    expect(diploidStats(w.bots, dom.tuning).carriers).toBeGreaterThan(0)
  })

  it('holds without the two sexes too', { timeout: 120_000 }, () => {
    const solo = { ...on, tuning: { ...on.tuning, sex: { ...on.tuning.sex, enabled: false } } }
    const w = run('a', solo, 3000)
    expect(w.bots.some((b) => b.generation > 0)).toBe(true)
    check(w, solo)
  })
})

describe('determinism and saves', () => {
  it('two runs give the same hash, which differs from the haploid run', { timeout: 120_000 }, () => {
    const a = stateHash(run('a', on, 2500))
    expect(stateHash(run('a', on, 2500))).toBe(a)
    expect(stateHash(run('a', off, 2500))).not.toBe(a)
  })

  it('a JSON round trip of the world continues to the same hash', { timeout: 120_000 }, () => {
    const w = run('a', on, 2000)
    const copy = JSON.parse(JSON.stringify(w)) as World
    expect(stateHash(copy)).toBe(stateHash(w))
    while (w.tick < 2600) step(w, on)
    while (copy.tick < 2600) step(copy, on)
    expect(stateHash(copy)).toBe(stateHash(w))
    expect(copy.bots.map((b) => b.alleles)).toEqual(w.bots.map((b) => b.alleles))
  })

  it('a replay from the seed and commands reproduces the hash', { timeout: 120_000 }, () => {
    const live = createWorld('a', edenPreset, on)
    const cmds: { tick: number; cmd: { type: 'placeBot'; x: number; y: number } }[] = []
    while (live.tick < 1500) {
      step(live, on)
      if (live.tick === 700) {
        applyCommand(live, on, { type: 'placeBot', x: 40, y: 40 })
        cmds.push({ tick: 700, cmd: { type: 'placeBot', x: 40, y: 40 } })
      }
    }
    expect(stateHash(replayWorld('a', edenPreset, on, cmds, 1500))).toBe(stateHash(live))
  })
})
