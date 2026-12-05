import { describe, expect, it } from 'vitest'

import { edenPreset, rules } from '../src/content/index.ts'
import { featureRules } from '../src/content/features.ts'
import { stateHash } from '../src/sim/hash.ts'
import { buildMateIndex, nearestMate } from '../src/sim/mating.ts'
import { pairMates } from '../src/sim/reproduction.ts'
import { step } from '../src/sim/step.ts'
import { TRAIT_NAMES } from '../src/sim/traits.ts'
import type { Alleles, Bot, Rules, Sex, World } from '../src/sim/types.ts'
import { createWorld, makeBot } from '../src/sim/world.ts'

// Speciation (SP1): mating refuses incompatible pairs, nothing changes while it is off, and the rule is deterministic.

/** Eden seed a at 5,000 ticks with diploid on and speciation off: the pin of tests/diploid.test.ts (D3, SIM_VERSION 20). */
const PIN_A_5000_DIPLOID = '3a900349a448ef6d'

const on = featureRules(['speciation'])

function run(seed: string, active: Rules, ticks: number): World {
  const w = createWorld(seed, edenPreset, active)
  while (w.tick < ticks) step(w, active)
  return w
}

/** A ready bot (fed, grown, off cooldown) whose every allele is `value`. */
function ready(id: number, sex: Sex, x: number, value: number): Bot {
  const bot = makeBot(id, x, 10, 0, on, sex)
  bot.energy = 100
  bot.age = on.tuning.fertility.primeAge
  const alleles = {} as Alleles
  for (const name of TRAIT_NAMES) {
    const { min, max } = on.tuning.mutation.bounds[name]
    const v = min + value * (max - min)
    alleles[name] = [v, v]
    bot.traits[name] = v
  }
  bot.alleles = alleles
  return bot
}

describe('shipped rules', () => {
  it('has speciation off, and Eden still hashes as pinned', () => {
    expect(rules.tuning.speciation.enabled).toBe(false)
    expect(stateHash(run('a', rules, 5000))).toBe(PIN_A_5000_DIPLOID)
  })
  it('the feature turns it on and leaves the shipped rules untouched', () => {
    expect(on.tuning.speciation.enabled).toBe(true)
    expect(on.tuning.diploid.enabled).toBe(true)
    expect(rules.tuning.speciation.enabled).toBe(false)
  })
})

describe('mating refuses incompatible pairs', () => {
  const male = ready(10, 'male', 10, 0.2)
  const near = ready(11, 'female', 14, 0.21) // a close genome, farther away
  const far = ready(12, 'female', 11, 0.9) // a distant genome, nearer

  it('nearestMate skips the incompatible female for the compatible one', () => {
    const index = buildMateIndex([near, far], on.tuning)
    expect(nearestMate(index, male, 6, null)?.id).toBe(12)
    expect(nearestMate(index, male, 6, on.tuning.mateChoice, on.tuning)?.id).toBe(11)
  })
  it('nearestMate gives null when only an incompatible female is in range (strict)', () => {
    const index = buildMateIndex([far], on.tuning)
    expect(nearestMate(index, male, 6, on.tuning.mateChoice, on.tuning)).toBeNull()
  })
  it('pairMates drops the incompatible pair and keeps the compatible one', () => {
    const made = pairMates([male, near, far], 5, on.tuning)
    expect(made).toHaveLength(1)
    expect(made[0]?.parentId).toBe(11)
    expect(pairMates([male, far], 5, on.tuning)).toHaveLength(0)
  })
  it('pairMates with the rule off pairs them anyway', () => {
    expect(pairMates([male, far], 5, rules.tuning)).toHaveLength(1)
  })
  it('also drops them with mate choice off', () => {
    const noChoice: Rules = { ...on, tuning: { ...on.tuning, mateChoice: { ...on.tuning.mateChoice, enabled: false } } }
    expect(pairMates([male, far], 5, noChoice.tuning)).toHaveLength(0)
    const index = buildMateIndex([far], noChoice.tuning)
    expect(nearestMate(index, male, 6, noChoice.tuning.mateChoice, noChoice.tuning)).toBeNull()
  })
})

describe('determinism', () => {
  it('the same seed twice gives the same hash with the feature on', { timeout: 120_000 }, () => {
    expect(stateHash(run('a', on, 3000))).toBe(stateHash(run('a', on, 3000)))
  })
  it('creating a world with speciation on and diploid off throws', () => {
    const bad: Rules = { ...on, tuning: { ...on.tuning, diploid: { ...on.tuning.diploid, enabled: false } } }
    expect(() => createWorld('a', edenPreset, bad)).toThrow(/diploid/)
  })
})
