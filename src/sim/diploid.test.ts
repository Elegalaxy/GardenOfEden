import { describe, expect, it } from 'vitest'

import { checkDiploid, diploidStats, express, expressAll, homozygous, inheritAlleles } from './diploid.ts'
import { deriveStream, nextFloat } from './rng.ts'
import { TRAIT_NAMES } from './traits.ts'
import type { Alleles, TraitName, Traits, Tuning } from './types.ts'

// Unit tests of diploid.ts on small hand-made tuning objects (sim files cannot import content).

const BOUNDS = { min: 0.1, max: 10 }

function tuningWith(over: Partial<Tuning['diploid']> = {}, mutation: { rate: number; strength: number } = { rate: 0.5, strength: 0.1 }): Tuning {
  const dominance = {} as Record<TraitName, number>
  const bounds = {} as Record<TraitName, { min: number; max: number }>
  for (const name of TRAIT_NAMES) {
    dominance[name] = 0.5
    bounds[name] = { ...BOUNDS }
  }
  return { mutation: { ...mutation, bounds }, diploid: { enabled: true, dominance, mutationScale: 1.5, hetTolerance: 0.02, ...over } } as unknown as Tuning
}

function traits(value: number): Traits {
  const t = {} as Traits
  for (const name of TRAIT_NAMES) t[name] = value
  return t
}

function advance(seed: string, draws: number) {
  const stream = deriveStream(seed, 'diploid')
  for (let i = 0; i < draws; i += 1) nextFloat(stream)
  return stream
}

describe('express', () => {
  it('blends at 0.5, takes the larger allele at 1 and the smaller at 0', () => {
    expect(express(1, 3, 0.5)).toBe(2)
    expect(express(3, 1, 0.5)).toBe(2)
    expect(express(1, 3, 1)).toBe(3)
    expect(express(3, 1, 0)).toBe(1)
    expect(express(1, 3, 0)).toBe(1)
  })
  it('gives equal alleles exactly, whatever the dominance', () => {
    for (const d of [0, 0.3, 0.5, 1]) expect(express(1.2345678, 1.2345678, d)).toBe(1.2345678)
  })
  it('expressAll uses each trait\'s own dominance', () => {
    const alleles = homozygous(traits(1))
    alleles.caution = [1, 2]
    const dominance = tuningWith().diploid.dominance
    dominance.caution = 1
    const out = expressAll(alleles, dominance)
    expect(out.caution).toBe(2)
    expect(out.senseRadius).toBe(1)
  })
})

describe('inheritAlleles draw counts', () => {
  const t = tuningWith()
  it('takes 48 draws for a sexual child and 32 for an asexual one', () => {
    const mother = homozygous(traits(1))
    const father = homozygous(traits(2))
    const sexual = deriveStream('x', 'diploid')
    inheritAlleles(mother, father, t, sexual)
    expect(sexual).toEqual(advance('x', 48))
    const asexual = deriveStream('x', 'diploid')
    inheritAlleles(mother, null, t, asexual)
    expect(asexual).toEqual(advance('x', 32))
  })
  it('takes the same draws with mutation off', () => {
    const stream = deriveStream('x', 'diploid')
    inheritAlleles(homozygous(traits(1)), homozygous(traits(2)), tuningWith({}, { rate: 0, strength: 0 }), stream)
    expect(stream).toEqual(advance('x', 48))
  })
})

describe('inheritAlleles values', () => {
  it('with no mutation a child gets one allele from each parent', () => {
    const t = tuningWith({}, { rate: 0, strength: 0 })
    const mother = homozygous(traits(1))
    const father = homozygous(traits(2))
    const child = inheritAlleles(mother, father, t, deriveStream('y', 'diploid'))
    for (const name of TRAIT_NAMES) expect(child[name]).toEqual([1, 2])
  })
  it('with no mutation an asexual child copies both alleles', () => {
    const t = tuningWith({}, { rate: 0, strength: 0 })
    const mother = homozygous(traits(1))
    mother.caution = [1, 3]
    const child = inheritAlleles(mother, null, t, deriveStream('y', 'diploid'))
    expect(child.caution).toEqual([1, 3])
  })
  it('holds every allele inside the bounds under heavy mutation', () => {
    const t = tuningWith({ mutationScale: 1 }, { rate: 1, strength: 0.9 })
    const stream = deriveStream('z', 'diploid')
    let alleles: Alleles = homozygous(traits(0.2))
    for (let i = 0; i < 200; i += 1) {
      alleles = inheritAlleles(alleles, alleles, t, stream)
      for (const name of TRAIT_NAMES) for (const v of alleles[name]) expect(v >= BOUNDS.min && v <= BOUNDS.max).toBe(true)
    }
  })
  it('is deterministic for a stream', () => {
    const t = tuningWith()
    const a = inheritAlleles(homozygous(traits(1)), homozygous(traits(2)), t, deriveStream('q', 'diploid'))
    const b = inheritAlleles(homozygous(traits(1)), homozygous(traits(2)), t, deriveStream('q', 'diploid'))
    expect(a).toEqual(b)
  })
})

describe('diploidStats', () => {
  it('counts heterozygous pairs and hidden carriers', () => {
    const t = tuningWith()
    t.diploid.dominance.caution = 1
    const homo = { traits: traits(1), alleles: homozygous(traits(1)) }
    const alleles = homozygous(traits(1))
    alleles.caution = [1, 2]
    alleles.metabolism = [1, 1.5] // blended gene: het but not a carrier
    const het = { traits: { ...traits(1), caution: 2, metabolism: 1.25 }, alleles }
    const stats = diploidStats([homo, het, { traits: traits(1) }], t)
    expect(stats.het).toBeCloseTo(2 / 16, 10)
    expect(stats.carriers).toBeCloseTo(0.5, 10)
  })
  it('is 0 with no bots or no alleles', () => {
    expect(diploidStats([], tuningWith())).toEqual({ het: 0, carriers: 0 })
    expect(diploidStats([{ traits: traits(1) }], tuningWith())).toEqual({ het: 0, carriers: 0 })
  })
  it('ignores gaps within the tolerance', () => {
    const alleles = homozygous(traits(1))
    alleles.caution = [1, 1.01]
    const stats = diploidStats([{ traits: traits(1), alleles }], tuningWith())
    expect(stats.het).toBe(0)
  })
})

describe('checkDiploid', () => {
  it('accepts the defaults', () => {
    expect(() => checkDiploid(tuningWith())).not.toThrow()
  })
  it('refuses bad numbers', () => {
    const bad = (over: Partial<Tuning['diploid']>) => () => checkDiploid(tuningWith(over))
    expect(bad({ mutationScale: -1 })).toThrow(RangeError)
    expect(bad({ mutationScale: 20 })).toThrow(RangeError)
    expect(bad({ mutationScale: Number.NaN })).toThrow(RangeError)
    expect(bad({ hetTolerance: -0.1 })).toThrow(RangeError)
    expect(bad({ enabled: 1 as unknown as boolean })).toThrow(RangeError)
    const dominance = tuningWith().diploid.dominance
    expect(bad({ dominance: { ...dominance, caution: 1.1 } })).toThrow(RangeError)
    expect(bad({ dominance: { ...dominance, longevity: -0.1 } })).toThrow(RangeError)
    expect(bad({ dominance: { ...dominance, wariness: Number.NaN } })).toThrow(RangeError)
  })
})
