import { describe, expect, it } from 'vitest'

import { edenPreset, rules } from '../src/content/index.ts'
import { featureRules } from '../src/content/features.ts'
import { stateHash } from '../src/sim/hash.ts'
import { act } from '../src/sim/movement.ts'
import { step } from '../src/sim/step.ts'
import type { Rules, World } from '../src/sim/types.ts'
import { createWorld } from '../src/sim/world.ts'

// Home ranges (TR1): every bot gets its birthplace as a home, nothing changes while the rule is off, and the rule is deterministic.

/** Eden seed a at 5,000 ticks with diploid on and the rule off: the pin of tests/diploid.test.ts (D3, SIM_VERSION 20). */
const PIN_A_5000_DIPLOID = '3a900349a448ef6d'

const on = featureRules(['territory'])

function run(seed: string, active: Rules, ticks: number): World {
  const w = createWorld(seed, edenPreset, active)
  while (w.tick < ticks) step(w, active)
  return w
}

describe('shipped rules', () => {
  it('has the rule off, and Eden still hashes as pinned', () => {
    expect(rules.tuning.territory.enabled).toBe(false)
    expect(stateHash(run('a', rules, 5000))).toBe(PIN_A_5000_DIPLOID)
  })
  it('the feature turns it on and leaves the shipped rules untouched', () => {
    expect(on.tuning.territory.enabled).toBe(true)
    expect(rules.tuning.territory.enabled).toBe(false)
  })
})

describe('homes', () => {
  it('every bot of a world with the rule has a home, none without it', () => {
    const withRule = run('a', on, 600)
    expect(withRule.bots.length).toBeGreaterThan(0)
    expect(withRule.bots.every((b) => b.home !== undefined)).toBe(true)
    const without = run('a', rules, 600)
    expect(without.bots.every((b) => !('home' in b))).toBe(true)
  })
  it('a founder keeps its start point as home and a child is born at home', () => {
    const w = createWorld('a', edenPreset, on)
    for (const bot of w.bots) expect(bot.home).toEqual({ x: bot.x, y: bot.y })
    while (w.tick < 1500) step(w, on)
    const children = w.bots.filter((b) => b.parentId !== null && b.age < 5)
    for (const child of children) expect(Math.hypot(child.home!.x - child.x, child.home!.y - child.y)).toBeLessThan(2)
    // Homes never move: a founder still alive has its first home.
    const founder = createWorld('a', edenPreset, on)
    const first = new Map(founder.bots.map((b) => [b.id, { ...b.home! }]))
    for (const bot of w.bots) {
      const was = first.get(bot.id)
      if (was !== undefined) expect(bot.home).toEqual(was)
    }
  })
  it('a wander step draws from the ai stream exactly as before', () => {
    const a = createWorld('a', edenPreset, on)
    const b = structuredClone(a)
    const botA = a.bots[0]!
    const botB = b.bots[0]!
    botA.intent = { kind: 'wander', targetId: null }
    botB.intent = { kind: 'wander', targetId: null }
    botA.home = { x: botA.x + 60, y: botA.y }
    delete botB.home
    act(a, botA, on, new Map())
    act(b, botB, on, new Map())
    expect(a.rng.ai).toEqual(b.rng.ai)
  })
  it('a bot far from home drifts back over time', () => {
    const strong: Rules = { ...on, tuning: { ...on.tuning, territory: { enabled: true, homeRadius: 12, pull: 0.5 } } }
    const w = createWorld('a', edenPreset, strong)
    const bot = w.bots[0]!
    const home = { x: bot.x, y: bot.y }
    bot.home = home
    bot.x = Math.min(w.width - 1, home.x + 40)
    bot.px = bot.x
    bot.heading = 0
    const start = Math.hypot(bot.x - home.x, bot.y - home.y)
    for (let i = 0; i < 60; i += 1) {
      bot.intent = { kind: 'wander', targetId: null }
      act(w, bot, strong, new Map())
    }
    expect(Math.hypot(bot.x - home.x, bot.y - home.y)).toBeLessThan(start)
  })
})

describe('determinism', () => {
  it('the same seed gives the same hash', () => {
    expect(stateHash(run('b', on, 2000))).toBe(stateHash(run('b', on, 2000)))
  })
})
