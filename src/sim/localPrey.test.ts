// Local prey (LP1) helpers: the numbers check and the bot count (boundary counts as inside).

import { describe, expect, it } from 'vitest'

import { checkLocalPrey, preyNear } from './localPrey.ts'

const ok = { enabled: true, radius: 20, cubMin: 12, thinBelow: 4, thinAfter: 1500, checkEvery: 25 }

describe('preyNear', () => {
  const bots = [{ x: 10, y: 10 }, { x: 13, y: 14 }, { x: 10, y: 15.5 }, { x: -5, y: 10 }]
  it('counts bots within the radius, boundary included', () => {
    expect(preyNear(bots, 10, 10, 5)).toBe(2) // (13,14) is exactly 5 away
    expect(preyNear(bots, 10, 10, 4.99)).toBe(1)
    expect(preyNear(bots, 10, 10, 100)).toBe(4)
    expect(preyNear([], 10, 10, 5)).toBe(0)
  })
})

describe('checkLocalPrey', () => {
  it('accepts the shipped numbers', () => {
    expect(() => checkLocalPrey(ok)).not.toThrow()
  })
  it('throws on bad numbers', () => {
    expect(() => checkLocalPrey({ ...ok, radius: 0 })).toThrow(RangeError)
    expect(() => checkLocalPrey({ ...ok, radius: Infinity })).toThrow(RangeError)
    expect(() => checkLocalPrey({ ...ok, cubMin: -1 })).toThrow(RangeError)
    expect(() => checkLocalPrey({ ...ok, cubMin: 1.5 })).toThrow(RangeError)
    expect(() => checkLocalPrey({ ...ok, thinBelow: 13 })).toThrow(RangeError)
    expect(() => checkLocalPrey({ ...ok, thinAfter: 0 })).toThrow(RangeError)
    expect(() => checkLocalPrey({ ...ok, checkEvery: 0 })).toThrow(RangeError)
    expect(() => checkLocalPrey({ ...ok, enabled: 1 as unknown as boolean })).toThrow(RangeError)
  })
})
