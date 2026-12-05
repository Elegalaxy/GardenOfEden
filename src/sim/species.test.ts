import { describe, expect, it } from 'vitest'

import { checkSpeciation, compatible, geneticDistance, speciesClusters } from './species.ts'
import { TRAIT_NAMES } from './traits.ts'
import type { Alleles, Bot, TraitName, Traits, Tuning } from './types.ts'

// Unit tests of species.ts on small hand-made tuning objects (sim files cannot import content).

function tuningWith(over: Partial<Tuning['speciation']> = {}, diploidOn = true): Tuning {
  const bounds = {} as Record<TraitName, { min: number; max: number }>
  for (const name of TRAIT_NAMES) bounds[name] = { min: 0, max: 10 }
  return {
    mutation: { rate: 0.1, strength: 0.1, bounds },
    diploid: { enabled: diploidOn },
    speciation: { enabled: true, maxDistance: 0.06, minClusterSize: 2, ...over },
  } as unknown as Tuning
}

/** A bot whose every trait has the two given alleles. */
function bot(id: number, a: number, b: number = a): Bot {
  const alleles = {} as Alleles
  const traits = {} as Traits
  for (const name of TRAIT_NAMES) {
    alleles[name] = [a, b]
    traits[name] = (a + b) / 2
  }
  return { id, traits, alleles } as unknown as Bot
}

describe('geneticDistance', () => {
  const tuning = tuningWith()
  it('is zero for identical bots and for the same bot', () => {
    expect(geneticDistance(bot(1, 4, 5), bot(2, 4, 5), tuning)).toBe(0)
  })
  it('is symmetric', () => {
    const a = bot(1, 2, 7)
    const b = bot(2, 3, 4)
    expect(geneticDistance(a, b, tuning)).toBe(geneticDistance(b, a, tuning))
  })
  it('does not change when a bot\'s two alleles swap places', () => {
    const a = bot(1, 2, 7)
    const swapped = bot(1, 7, 2)
    const b = bot(2, 3, 4)
    expect(geneticDistance(swapped, b, tuning)).toBe(geneticDistance(a, b, tuning))
  })
  it('reads alleles, not the expressed value (same blend, different alleles)', () => {
    expect(geneticDistance(bot(1, 4, 6), bot(2, 5, 5), tuning)).toBeGreaterThan(0)
  })
  it('is the allele gap over the trait range, and stays within 0..1', () => {
    expect(geneticDistance(bot(1, 5), bot(2, 6), tuning)).toBeCloseTo(0.1, 12)
    expect(geneticDistance(bot(1, 0), bot(2, 10), tuning)).toBe(1)
  })
  it('treats a bot without alleles as carrying its trait twice', () => {
    const plain = { id: 3, traits: bot(3, 5).traits } as unknown as Bot
    expect(geneticDistance(plain, bot(4, 5), tuning)).toBe(0)
  })
})

describe('compatible', () => {
  it('is true within maxDistance (inclusive) and false beyond; always true with the rule off', () => {
    const tuning = tuningWith({ maxDistance: 0.1 })
    expect(compatible(bot(1, 5), bot(2, 5.5), tuning)).toBe(true)
    expect(compatible(bot(1, 5), bot(2, 7), tuning)).toBe(false)
    expect(compatible(bot(1, 0), bot(2, 10), tuningWith({ enabled: false }))).toBe(true)
  })
})

describe('speciesClusters', () => {
  it('groups chains, names a group by its lowest id, and shares the largest', () => {
    const tuning = tuningWith({ maxDistance: 0.06, minClusterSize: 2 })
    // 5.0, 5.5 and 6.0 chain (each step 0.05); 9 and 9.2 form a second group; 0 is alone.
    const bots = [bot(7, 6), bot(3, 5), bot(5, 5.5), bot(9, 9), bot(2, 9.2), bot(4, 0)]
    const out = speciesClusters(bots, tuning)
    expect(out.count).toBe(2)
    expect(out.largestShare).toBe(3 / 6)
    expect(out.groupOf.get(7)).toBe(3)
    expect(out.groupOf.get(5)).toBe(3)
    expect(out.groupOf.get(9)).toBe(2)
    expect(out.groupOf.has(4)).toBe(false)
    expect(out.sizeOf.get(3)).toBe(3)
  })
  it('counts only groups of at least minClusterSize', () => {
    const bots = [bot(1, 1), bot(2, 1), bot(3, 5), bot(4, 9)]
    expect(speciesClusters(bots, tuningWith({ minClusterSize: 2 })).count).toBe(1)
    expect(speciesClusters(bots, tuningWith({ minClusterSize: 3 })).count).toBe(0)
    expect(speciesClusters(bots, tuningWith({ minClusterSize: 1 })).count).toBe(3)
  })
  it('handles no bots', () => {
    const out = speciesClusters([], tuningWith())
    expect(out.count).toBe(0)
    expect(out.largestShare).toBe(0)
  })
})

describe('checkSpeciation', () => {
  it('accepts good numbers', () => {
    expect(() => checkSpeciation(tuningWith())).not.toThrow()
  })
  it('rejects bad numbers', () => {
    expect(() => checkSpeciation(tuningWith({ maxDistance: -0.1 }))).toThrow(RangeError)
    expect(() => checkSpeciation(tuningWith({ maxDistance: 1.5 }))).toThrow(RangeError)
    expect(() => checkSpeciation(tuningWith({ maxDistance: Number.NaN }))).toThrow(RangeError)
    expect(() => checkSpeciation(tuningWith({ minClusterSize: 0 }))).toThrow(RangeError)
    expect(() => checkSpeciation(tuningWith({ minClusterSize: 2.5 }))).toThrow(RangeError)
  })
  it('throws when the rule is on while diploid is off, but not when the rule is off', () => {
    expect(() => checkSpeciation(tuningWith({}, false))).toThrow(/diploid/)
    expect(() => checkSpeciation(tuningWith({ enabled: false }, false))).not.toThrow()
  })
})
