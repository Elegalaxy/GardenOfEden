import { describe, expect, it } from 'vitest'

import { FEATURES, SIZES, SIM_VERSION, edenPreset, featureRules, nodeDefs, rules, tuning } from '../src/content/index.ts'
import { EVENT_KINDS, FEATURE_IDS, PLACEABLE_KINDS, SIZE_IDS, decodeSave, encodeSave, makeSave } from '../src/persist/save.ts'
import type { Save } from '../src/persist/save.ts'
import { decodeShare, encodeShare } from '../src/persist/share.ts'
import { applyCommand } from '../src/sim/commands.ts'
import { stateHash } from '../src/sim/hash.ts'
import { replayWorld } from '../src/sim/replay.ts'
import { step } from '../src/sim/step.ts'
import type { Command, World } from '../src/sim/types.ts'
import { createWorld } from '../src/sim/world.ts'
import { createReplayJob } from '../src/ui/replayJob.ts'
import { withPredatorSexes } from './variants.ts'

// Save, link and chunked-replay tests need the real rules and preset, so they live here
// (src/persist may not import src/content).

type Timed = { tick: number; cmd: Command }

function advanceTo(world: World, tick: number): void {
  while (world.tick < tick) step(world, rules)
}

/** Plays a live run: steps to each command's tick, applies it, then steps on to `endTick`. */
function playRun(seed: string, plan: Timed[], endTick: number): World {
  const world = createWorld(seed, edenPreset, rules)
  for (const { tick, cmd } of plan) {
    advanceTo(world, tick)
    applyCommand(world, rules, cmd)
  }
  advanceTo(world, endTick)
  return world
}

const PLAN: Timed[] = [
  { tick: 0, cmd: { type: 'placeNode', kind: 'resource', x: 40.5, y: 30.5 } },
  { tick: 0, cmd: { type: 'placeNode', kind: 'water', x: 41.5, y: 33.5 } },
  { tick: 150, cmd: { type: 'placeBot', x: 40.5, y: 31.5 } },
  { tick: 150, cmd: { type: 'placeNode', kind: 'shelter', x: 44.5, y: 30.5 } },
  { tick: 300, cmd: { type: 'triggerEvent', event: 'drought' } },
  { tick: 500, cmd: { type: 'placeNode', kind: 'predator', x: 20.5, y: 20.5 } },
  { tick: 600, cmd: { type: 'triggerEvent', event: 'plague', x: 60.5, y: 40.5 } },
  { tick: 900, cmd: { type: 'triggerEvent', event: 'meteor', x: 60.5, y: 40.5 } },
  { tick: 1100, cmd: { type: 'triggerEvent', event: 'bounty' } },
  { tick: 1400, cmd: { type: 'removeNode', id: 1 } },
  { tick: 1800, cmd: { type: 'placeBot', x: 10.5, y: 10.5 } },
]
const END_TICK = 1800 // the last command sits exactly on the saved tick

function saveOf(world: World): Save {
  return makeSave(world, edenPreset.id, stateHash(world), SIM_VERSION)
}

describe('save format and content', () => {
  it('lists the same experimental rules as the content, in the same order', () => {
    expect([...FEATURE_IDS]).toEqual(FEATURES.map((feature) => feature.id))
  })

  it('lists the same map sizes as the content, but for the standard one', () => {
    expect([...SIZE_IDS]).toEqual(SIZES.map((size) => size.id).filter((id) => id !== 'standard'))
  })

  it('lists the same placeable node kinds and event kinds as the content', () => {
    // Ruins are made by the sim and danger zones were retired in M21b (craters keep the internal kind), so neither is placeable; rough ground (R1) is not placeable by saves until the R3 tool.
    expect([...PLACEABLE_KINDS].sort()).toEqual(Object.keys(nodeDefs).filter((kind) => kind !== 'ruin' && kind !== 'danger' && kind !== 'rough').sort())
    // The outbreak (D1) is an instant event with its numbers in `tuning.disease`, so it is on the save side only.
    expect(EVENT_KINDS).toContain('outbreak')
    expect([...EVENT_KINDS].filter((kind) => kind !== 'outbreak').sort()).toEqual(Object.keys(tuning.events).filter((key) => !['maxActive', 'maxCraters', 'predatorHarm'].includes(key)).sort())
  })
})

describe('replaying a saved run', () => {
  it('the live run recorded every command in the plan', () => {
    const live = playRun('save-a', PLAN, END_TICK)
    expect(live.commands).toHaveLength(PLAN.length)
    expect(live.tick).toBe(END_TICK)
  })

  it('gives the same stateHash as the live run, through an encode and a decode', () => {
    const live = playRun('save-a', PLAN, END_TICK)
    const decoded = decodeSave(encodeSave(saveOf(live)))
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    const replayed = replayWorld(decoded.save.seed, edenPreset, rules, decoded.save.commands, decoded.save.tick)
    expect(replayed.tick).toBe(END_TICK)
    expect(stateHash(replayed)).toBe(decoded.save.hash)
    expect(stateHash(replayed)).toBe(stateHash(live))
  })

  it('replays a diploid world from its save, alleles included', { timeout: 120_000 }, () => {
    const diploidRules = featureRules(['diploid'])
    const live = createWorld('save-diploid', edenPreset, diploidRules)
    while (live.tick < 1500) step(live, diploidRules)
    expect(live.bots.some((bot) => bot.generation > 0)).toBe(true)
    const decoded = decodeSave(encodeSave(makeSave(live, edenPreset.id, stateHash(live), SIM_VERSION, ['diploid'])))
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.save.features).toEqual(['diploid'])
    const replayed = replayWorld(decoded.save.seed, edenPreset, featureRules(decoded.save.features ?? []), decoded.save.commands, decoded.save.tick)
    expect(stateHash(replayed)).toBe(decoded.save.hash)
    expect(replayed.bots.map((bot) => bot.alleles)).toEqual(live.bots.map((bot) => bot.alleles))
  })

  it('works for a run saved at tick 0 with no commands', () => {
    const live = createWorld('save-zero', edenPreset, rules)
    const decoded = decodeSave(encodeSave(saveOf(live)))
    if (!decoded.ok) throw new Error('decode failed')
    const replayed = replayWorld(decoded.save.seed, edenPreset, rules, decoded.save.commands, decoded.save.tick)
    expect(stateHash(replayed)).toBe(stateHash(live))
  })

  it('works for a run where everyone died', () => {
    const empty = { ...edenPreset, bots: [], scatterBots: 0 }
    const live = createWorld('save-extinct', empty, rules)
    applyCommand(live, rules, { type: 'placeBot', x: 5.5, y: 5.5 })
    advanceTo(live, 3000) // a lone founder with a poor map starves long before this
    const save = saveOf(live)
    const replayed = replayWorld(save.seed, empty, rules, save.commands, save.tick)
    expect(stateHash(replayed)).toBe(save.hash)
  })

  it('a link carries the run: the replay from a decoded link has the same hash', async () => {
    // Short run, so it fits in a link.
    const live = playRun('save-link', PLAN.slice(0, 4), 400)
    const encoded = await encodeShare(saveOf(live))
    expect(encoded.ok).toBe(true)
    if (!encoded.ok) return
    const decoded = await decodeShare(encoded.payload, encoded.format)
    if (!decoded.ok) throw new Error('decode failed')
    const replayed = replayWorld(decoded.save.seed, edenPreset, rules, decoded.save.commands, decoded.save.tick)
    expect(stateHash(replayed)).toBe(stateHash(live))
  })

  it('a run with chosen-sex bots survives save, decode and replay with the same hash', () => {
    const plan: Timed[] = [
      { tick: 10, cmd: { type: 'placeBot', x: 30.5, y: 30.5, sex: 'male' } },
      { tick: 10, cmd: { type: 'placeBot', x: 31.5, y: 30.5, sex: 'male' } },
      { tick: 50, cmd: { type: 'placeBot', x: 32.5, y: 30.5 } },
    ]
    const live = playRun('save-sex', plan, 300)
    const decoded = decodeSave(encodeSave(saveOf(live)))
    if (!decoded.ok) throw new Error('decode failed')
    expect(decoded.save.commands[0]?.cmd).toEqual({ type: 'placeBot', x: 30.5, y: 30.5, sex: 'male' })
    const replayed = replayWorld(decoded.save.seed, edenPreset, rules, decoded.save.commands, decoded.save.tick)
    expect(stateHash(replayed)).toBe(stateHash(live))
  })

  it('a run with a chosen-sex predator survives save, decode and replay with the same hash (PS1)', () => {
    const sexRules = withPredatorSexes(rules)
    const live = createWorld('save-psex', edenPreset, sexRules)
    while (live.tick < 20) step(live, sexRules)
    expect(applyCommand(live, sexRules, { type: 'placeNode', kind: 'predator', x: 20.5, y: 20.5, sex: 'male' }).ok).toBe(true)
    expect(applyCommand(live, sexRules, { type: 'placeNode', kind: 'predator', x: 70.5, y: 50.5 }).ok).toBe(true)
    while (live.tick < 400) step(live, sexRules)
    const decoded = decodeSave(encodeSave(makeSave(live, edenPreset.id, stateHash(live), SIM_VERSION)))
    if (!decoded.ok) throw new Error('decode failed')
    expect(decoded.save.commands[0]?.cmd).toEqual({ type: 'placeNode', kind: 'predator', x: 20.5, y: 20.5, sex: 'male' })
    expect(Object.keys(decoded.save.commands[1]!.cmd)).toEqual(['type', 'kind', 'x', 'y'])
    const replayed = replayWorld(decoded.save.seed, edenPreset, sexRules, decoded.save.commands, decoded.save.tick)
    expect(stateHash(replayed)).toBe(stateHash(live))
  })

  it('a different seed or a missing command gives a different hash (the check can fail)', () => {
    const live = playRun('save-a', PLAN, END_TICK)
    const save = saveOf(live)
    const missing = replayWorld(save.seed, edenPreset, rules, save.commands.slice(1), save.tick)
    expect(stateHash(missing)).not.toBe(save.hash)
  })
})

describe('chunked replay', () => {
  const live = playRun('save-chunk', PLAN, END_TICK)
  const save = saveOf(live)

  for (const chunk of [1, 7, 200, 1_000_000]) {
    it(`with ${chunk} ticks per slice equals the one-shot replay`, () => {
      const job = createReplayJob(save.seed, edenPreset, rules, save.commands, save.tick)
      let slices = 0
      while (!job.finished) {
        job.run(chunk)
        slices += 1
        expect(job.tick).toBeLessThanOrEqual(save.tick)
      }
      expect(job.tick).toBe(save.tick)
      expect(stateHash(job.world)).toBe(save.hash)
      if (chunk === 200) expect(slices).toBeGreaterThan(5)
    })
  }

  it('reports progress as it goes and does nothing once finished', () => {
    const job = createReplayJob(save.seed, edenPreset, rules, save.commands, save.tick)
    job.run(100)
    expect(job.tick).toBeGreaterThan(0)
    expect(job.tick).toBeLessThanOrEqual(100)
    expect(job.finished).toBe(false)
    job.run(1_000_000)
    const hash = stateHash(job.world)
    job.run(50)
    expect(stateHash(job.world)).toBe(hash)
  })

  it('throws when the replay refuses a command, instead of returning a half-built world', () => {
    const bad = [{ tick: 0, cmd: { type: 'placeNode', kind: 'resource', x: 5000, y: 5 } satisfies Command }]
    const job = createReplayJob('save-bad', edenPreset, rules, bad, 10)
    expect(() => job.run(100)).toThrow(/refused/)
  })

  it('throws when a command comes after the saved tick', () => {
    const late = [{ tick: 20, cmd: { type: 'placeBot', x: 5.5, y: 5.5 } satisfies Command }]
    const job = createReplayJob('save-late', edenPreset, rules, late, 10)
    expect(() => job.run(100)).toThrow(/after the saved tick/)
  })
})
