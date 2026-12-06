// Bots as typed arrays (the frame's per-tick bot data, protocol.ts `PackedBots`). Pure and DOM-free.
//
// Why: a frame used to carry every bot as a plain object (about 580 bytes each as JSON-like data), and
// structuredClone of that cost about 12 ms at 2,000 bots. Packed, a bot is one row of two typed
// arrays (96 + 36 bytes) and the arrays are transferred, not copied. The page then builds the same
// `ViewBot` objects from the rows (`unpackBots`), so no panel, picker or drawing routine changes.
//
// Layout (row-major, one row per bot, in the world's order, ascending id):
//   f64, F64_STRIDE = 18 per bot: x, y, px, py, energy, health, thirst, heading, then the four traits
//        in `TRAIT_NAMES` order (senseRadius, caution, reproThreshold, metabolism), then the inbreeding score, then the bloodline hue (M20, degrees), then the four M22 traits (sprint, longevity, hardiness, wariness; columns 14-17). Float64 everywhere: positions feed picking and interpolation, and
//        keeping every float exact means the page computes the same means and samples as the World.
//   i32, I32_STRIDE = 13 per bot: id, age, cooldown, generation, parentId (the mother; -1 = none), intent kind
//        (index into `INTENT_KINDS`), intent target id (-1 = none), memoryCount, learnedCount,
//        fatherId (-1 = none), sex (index into `SEX_CODES`), lifespan, illness (D3: 0 none, 1 exposed, 2 sick, 3 immune).
//        These are whole numbers (ids and ticks), so Int32 is exact up to 2,147,483,647.
//   home (TR1, optional array, only in a world with home ranges): Float32, 2 per bot in the same row order: the bot's home x and y (NaN without a home). Float32 is plenty for a colour block and a ring.
//   resist (R1, optional array, only in a run whose resistance gene exists): Float32, 1 per bot in the same row order: the bot's resist (NaN without one). A colour value only; the exact number comes from the Inspector's query.
//   species (SP1, optional third array, only in a world with speciation): Int32, 2 per bot in the same row order: the species group (lowest member id, -1 outside any) and its size.

import type { Bot, IntentKind, Sex } from '../sim/types.ts'
import type { IllnessStage, PackedBots, ViewBot } from './protocol.ts'

/** The species of each bot in a frame (SP1): bot id to its group (lowest member id) and the group's size. Only bots in a counted species are in the maps. */
export type SpeciesColumn = { groupOf: ReadonlyMap<number, number>; sizeOf: ReadonlyMap<number, number> }

/** The code of each intent kind in the packed data is its index here. */
export const INTENT_KINDS: readonly IntentKind[] = ['wander', 'seekFood', 'seekWater', 'flee', 'rest', 'reproduce', 'seekMate']

/** The code of each sex in the packed data is its index here. */
export const SEX_CODES: readonly Sex[] = ['female', 'male']

/** The code of each illness stage in the packed data is its index + 1 (0 is healthy). */
export const ILLNESS_STAGES: readonly IllnessStage[] = ['exposed', 'sick', 'immune']

export const F64_STRIDE = 18
export const I32_STRIDE = 13

/** Packs bots (any list of bots with a memory) into typed arrays. */
export function packBots(bots: readonly Bot[], species: SpeciesColumn | null = null, homes = false, resists = false): PackedBots {
  const count = bots.length
  const f64 = new Float64Array(count * F64_STRIDE)
  const i32 = new Int32Array(count * I32_STRIDE)
  const speciesColumn = species === null ? undefined : new Int32Array(count * 2)
  const homeColumn = homes ? new Float32Array(count * 2) : undefined
  const resistColumn = resists ? new Float32Array(count) : undefined
  for (let i = 0; i < count; i += 1) {
    const bot = bots[i]!
    const f = i * F64_STRIDE
    f64[f] = bot.x
    f64[f + 1] = bot.y
    f64[f + 2] = bot.px
    f64[f + 3] = bot.py
    f64[f + 4] = bot.energy
    f64[f + 5] = bot.health
    f64[f + 6] = bot.thirst
    f64[f + 7] = bot.heading
    f64[f + 8] = bot.traits.senseRadius
    f64[f + 9] = bot.traits.caution
    f64[f + 10] = bot.traits.reproThreshold
    f64[f + 11] = bot.traits.metabolism
    f64[f + 12] = bot.inbreeding
    f64[f + 13] = bot.hue
    f64[f + 14] = bot.traits.sprint
    f64[f + 15] = bot.traits.longevity
    f64[f + 16] = bot.traits.hardiness
    f64[f + 17] = bot.traits.wariness
    let learned = 0
    for (const entry of bot.memory) if (entry.learnedFrom !== null) learned += 1
    const n = i * I32_STRIDE
    i32[n] = bot.id
    i32[n + 1] = bot.age
    i32[n + 2] = bot.cooldown
    i32[n + 3] = bot.generation
    i32[n + 4] = bot.parentId ?? -1
    i32[n + 5] = INTENT_KINDS.indexOf(bot.intent.kind)
    i32[n + 6] = bot.intent.targetId ?? -1
    i32[n + 7] = bot.memory.length
    i32[n + 8] = learned
    i32[n + 9] = bot.fatherId ?? -1
    i32[n + 10] = SEX_CODES.indexOf(bot.sex)
    i32[n + 11] = bot.lifespan
    i32[n + 12] = bot.illness === undefined ? 0 : ILLNESS_STAGES.indexOf(bot.illness.stage) + 1
    if (homeColumn !== undefined) {
      homeColumn[i * 2] = bot.home === undefined ? Number.NaN : bot.home.x
      homeColumn[i * 2 + 1] = bot.home === undefined ? Number.NaN : bot.home.y
    }
    if (resistColumn !== undefined) resistColumn[i] = bot.resist === undefined ? Number.NaN : bot.resist
    if (speciesColumn !== undefined && species !== null) {
      speciesColumn[i * 2] = species.groupOf.get(bot.id) ?? -1
      speciesColumn[i * 2 + 1] = species.sizeOf.get(bot.id) ?? 0
    }
  }
  return { count, f64, i32, ...(speciesColumn === undefined ? {} : { species: speciesColumn }), ...(homeColumn === undefined ? {} : { home: homeColumn }), ...(resistColumn === undefined ? {} : { resist: resistColumn }) }
}

/** Builds the page's `ViewBot` objects from packed rows. Fresh objects on every call. */
export function unpackBots(packed: PackedBots): ViewBot[] {
  const { count, f64, i32, species, home, resist } = packed
  const out: ViewBot[] = new Array<ViewBot>(count)
  for (let i = 0; i < count; i += 1) {
    const f = i * F64_STRIDE
    const n = i * I32_STRIDE
    const parent = i32[n + 4]!
    const target = i32[n + 6]!
    const father = i32[n + 9]!
    const illness = i32[n + 12]!
    out[i] = {
      id: i32[n]!,
      x: f64[f]!,
      y: f64[f + 1]!,
      px: f64[f + 2]!,
      py: f64[f + 3]!,
      energy: f64[f + 4]!,
      health: f64[f + 5]!,
      thirst: f64[f + 6]!,
      age: i32[n + 1]!,
      cooldown: i32[n + 2]!,
      generation: i32[n + 3]!,
      parentId: parent < 0 ? null : parent,
      fatherId: father < 0 ? null : father,
      sex: SEX_CODES[i32[n + 10]!] ?? 'female',
      inbreeding: f64[f + 12]!,
      lifespan: i32[n + 11]!,
      hue: f64[f + 13]!,
      traits: {
        senseRadius: f64[f + 8]!,
        caution: f64[f + 9]!,
        reproThreshold: f64[f + 10]!,
        metabolism: f64[f + 11]!,
        sprint: f64[f + 14]!,
        longevity: f64[f + 15]!,
        hardiness: f64[f + 16]!,
        wariness: f64[f + 17]!,
      },
      intent: { kind: INTENT_KINDS[i32[n + 5]!] ?? 'wander', targetId: target < 0 ? null : target },
      heading: f64[f + 7]!,
      memoryCount: i32[n + 7]!,
      learnedCount: i32[n + 8]!,
      ...(illness === 0 ? {} : { illnessStage: ILLNESS_STAGES[illness - 1]! }),
      ...(home === undefined || Number.isNaN(home[i * 2]!) ? {} : { home: { x: home[i * 2]!, y: home[i * 2 + 1]! } }),
      ...(resist === undefined || Number.isNaN(resist[i]!) ? {} : { resist: resist[i]! }),
      ...(species === undefined || species[i * 2]! < 0 ? {} : { speciesGroup: species[i * 2]!, speciesSize: species[i * 2 + 1]! }),
    }
  }
  return out
}

/** The buffers of a packed set, for a postMessage / structuredClone transfer list. */
export function packedBuffers(packed: PackedBots): ArrayBuffer[] {
  const list = [packed.f64.buffer as ArrayBuffer, packed.i32.buffer as ArrayBuffer]
  if (packed.species !== undefined) list.push(packed.species.buffer as ArrayBuffer)
  if (packed.home !== undefined) list.push(packed.home.buffer as ArrayBuffer)
  if (packed.resist !== undefined) list.push(packed.resist.buffer as ArrayBuffer)
  return list
}
