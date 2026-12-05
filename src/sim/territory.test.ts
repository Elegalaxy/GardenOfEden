import { describe, expect, it } from 'vitest'

import { checkTerritory, claimHome, homeGeneCorrelation, homeHeading } from './territory.ts'
import { TRAIT_NAMES } from './traits.ts'
import type { Alleles, Bot, Traits, Tuning } from './types.ts'

// Unit tests of territory.ts on small hand-made tuning objects (sim files cannot import content).

function tuningWith(over: Partial<Tuning['territory']> = {}): Tuning {
  const bounds = {} as Record<(typeof TRAIT_NAMES)[number], { min: number; max: number }>
  for (const name of TRAIT_NAMES) bounds[name] = { min: 0, max: 10 }
  return {
    mutation: { rate: 0.1, strength: 0.1, bounds },
    territory: { enabled: true, homeRadius: 5, pull: 0.2, ...over },
  } as unknown as Tuning
}

function at(x: number, y: number, home?: { x: number; y: number }): Bot {
  const bot = { id: 1, x, y } as unknown as Bot
  if (home !== undefined) bot.home = home
  return bot
}

describe('homeHeading', () => {
  it('does not turn a bot inside homeRadius, or without a home', () => {
    expect(homeHeading(at(13, 10, { x: 10, y: 10 }), 1.234, tuningWith())).toBe(1.234)
    expect(homeHeading(at(15, 10, { x: 10, y: 10 }), 1.234, tuningWith())).toBe(1.234)
    expect(homeHeading(at(50, 10), 1.234, tuningWith())).toBe(1.234)
  })
  it('turns toward home by at most pull', () => {
    // Home is straight west (angle pi); heading east (0) is pi away: the turn is the full pull, either side.
    const t = tuningWith()
    const turned = homeHeading(at(30, 10, { x: 10, y: 10 }), 0.5, t)
    expect(Math.abs(turned - 0.5)).toBeCloseTo(0.2, 12)
    // Heading nearly toward home turns only the remaining angle (here 0.05, below pull).
    const near = homeHeading(at(30, 10, { x: 10, y: 10 }), Math.PI - 0.05, t)
    expect(near).toBeCloseTo(Math.PI, 6)
  })
  it('turns the short way round the wrap-around', () => {
    // Home straight west (pi), heading just below -pi + 0.1 (i.e. pointing west-ish from the other side): the short way is a turn of -0.1 .. +0.1 across the seam.
    const t = tuningWith({ pull: 1 })
    const turned = homeHeading(at(30, 10, { x: 10, y: 10 }), -Math.PI + 0.1, t)
    expect(turned).toBeCloseTo(-Math.PI, 6)
    const other = homeHeading(at(30, 10, { x: 10, y: 10 }), Math.PI + 0.3, t)
    expect(other).toBeCloseTo(Math.PI, 6)
  })
  it('pulls north-east home from the south-west', () => {
    const t = tuningWith({ pull: 3 })
    expect(homeHeading(at(0, 0, { x: 10, y: 10 }), 0, t)).toBeCloseTo(Math.PI / 4, 6)
  })
})

describe('claimHome', () => {
  it('sets the key only with the rule on', () => {
    const on = at(3, 4)
    claimHome(on, tuningWith())
    expect(on.home).toEqual({ x: 3, y: 4 })
    const off = at(3, 4)
    claimHome(off, tuningWith({ enabled: false }))
    expect('home' in off).toBe(false)
  })
})

describe('checkTerritory', () => {
  it('accepts the defaults and rejects bad numbers', () => {
    expect(() => checkTerritory(tuningWith())).not.toThrow()
    expect(() => checkTerritory(tuningWith({ homeRadius: -1 }))).toThrow(RangeError)
    expect(() => checkTerritory(tuningWith({ pull: 4 }))).toThrow(RangeError)
    expect(() => checkTerritory(tuningWith({ pull: Number.NaN }))).toThrow(RangeError)
  })
})

function geneBot(id: number, x: number, allele: number): Bot {
  const alleles = {} as Alleles
  const traits = {} as Traits
  for (const name of TRAIT_NAMES) {
    alleles[name] = [allele, allele]
    traits[name] = allele
  }
  return { id, x, y: 0, traits, alleles, home: { x, y: 0 } } as unknown as Bot
}

describe('homeGeneCorrelation', () => {
  it('is +1 when genes change with home position and null when nothing varies', () => {
    const t = tuningWith()
    const bots = [geneBot(1, 0, 1), geneBot(2, 10, 2), geneBot(3, 20, 3), geneBot(4, 30, 4)]
    expect(homeGeneCorrelation(bots, t)).toBeCloseTo(1, 9)
    expect(homeGeneCorrelation([geneBot(1, 0, 1), geneBot(2, 10, 1), geneBot(3, 20, 1)], t)).toBeNull()
    expect(homeGeneCorrelation([geneBot(1, 0, 1), geneBot(2, 10, 2)], t)).toBeNull()
  })
})
