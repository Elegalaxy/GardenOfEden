// Reproduction. A bot is ready to breed when all of these hold: energy at or above its
// `reproThreshold` trait, fertility above 0 (see `fertilityAt`: 0 below `adultAge` and past
// `fertileUntil`), cooldown over, and standing in a shelter (a male in sexual mode only needs to be near a mother). There must also be room under the
// population cap. After a birth the parent's cooldown is `reproCooldown` divided by its
// fertility at that moment, rounded up, so a young or old parent waits longer. No random
// numbers are drawn for any of this.
//
// Two sexes (M17, `tuning.sex.enabled`): a birth needs a ready female standing in a shelter and a
// ready male within `sex.mateRange` cells of her (males find females by sensing, see mating.ts). `pairMates` runs once after the bot loop (step.ts
// collects the ready bots): the closest female-male pairs within range are matched first (ties: lowest
// female id, then lowest male id), each bot at most once, so a female takes the nearest free male and when
// two females want one male the nearer one wins; one pairing per bot per tick. The mother pays like a lone parent did
// (`payMother`: childEnergyShare of her energy goes to the child, plus birthCost, cooldown
// reproCooldown / fertility); the father pays `sex.maleCost` energy and waits
// `sex.maleCooldown` / fertility (`payFather`). No random draws in pairing. With sex off a bot breeds alone
// in the bot loop through `conceive`, as before M17.
//
// Mate choice (G1, `tuning.mateChoice`, off): with it on, pairing ranks unrelated pairs first and a kin pair
// (kin.ts) forms only as a last resort, or never without `lastResort`. Off, pairing is exactly as before.
//
// Inbreeding (M18, `tuning.inbreeding`): there is no bar on pairing unless mate choice is on, but a child of close relatives
// (score from `lineage.relatedness`: parent and child or full siblings 1, half siblings 0.5, else 0)
// starts with less energy and health and has a shorter `lifespan`, each cut by its loss fraction times
// the score. Nothing is drawn for it. The energy the mother paid stays paid; the cut part is lost.
//
// A newborn starts with full health and full thirst (water, unlike energy, is not
// handed down: a child costs the parent no thirst).
//
// A birth happens in two parts. `conceive` (asexual) or `pairMates` (sexual) moves
// `childEnergyShare` of the mother's energy into a `Conception`, so the energy is already
// lower when the next step runs. `spawnChildren` runs after the loop and creates the bots, using
// the `birth` random stream. Draws per child, in order: angle, distance, heading; sexual mode
// only: the child's sex (female when below `sex.femaleChance`) and eight crossover draws (one per
// trait: mother's or father's value, see traits.ts); then sixteen mutation draws (two per trait; eight traits since M22).
// That is 28 draws per sexual child and 19 per asexual child (whose sex is autoSex, no draw).
// Disease resistance (R1, resistance.ts): once `World.resistance` exists a child also takes 3 draws (sexual) or 2 (asexual) from that world's own
// resistance stream, none from the named streams.
// Diploid genes (D1, diploid.ts): with `World.diploid` the child's traits are expressed from alleles inherited with 48 (sexual) or 32 (asexual) draws from that
// world's own diploid stream; the birth stream then takes only angle, reach, heading and the sex draw (sexual), and the crossover and mutation draws above are skipped.
// Longevity (M22) scales the child's `lifespan` and, through `fertilityAt`'s scale, every age threshold of its fertility.
// A child inherits traits (crossed, then mutated), clamped into the bounds in `tuning.mutation`.
// Its bloodline hue (genes.ts, M20) comes from the separate `gene` stream: two draws per sexual child, one per asexual child.
// Its generation is one more than the older parent's. It starts with the shareable part of its
// mother's memory as it was at conception, then its father's merged in (`family.inheritFromParents`,
// see family.ts); that draws no random numbers. Each child also gets a lineage record, and both
// parents' records count one more child (lineage.ts).

import { homozygous, expressAll, inheritAlleles } from './diploid.ts'
import { cos, sin } from './exactMath.ts'
import { inheritFromParents, inheritMemory } from './family.ts'
import { childHue } from './genes.ts'
import { kinship } from './kin.ts'
import { compatible } from './species.ts'
import { claimHome } from './territory.ts'
import { addRecord, findRecord, relatedness } from './lineage.ts'
import { nextFloat } from './rng.ts'
import { distance } from './perception.ts'
import { inheritResist } from './resistance.ts'
import { crossTraits, mutateTraits } from './traits.ts'
import type { Alleles, Bot, MemoryEntry, Sex, Tuning, Traits, World } from './types.ts'
import { autoSex, pushEvent } from './world.ts'

const TWO_PI = Math.PI * 2

/** A birth that has been paid for but not yet placed in the world. */
export type Conception = {
  /** The mother (or the only parent when sex is off). */
  parentId: number
  /** The father; null when sex is off. */
  fatherId: number | null
  /** The older parent's generation; the child is one more. */
  generation: number
  traits: Traits
  fatherTraits: Traits | null
  /** The mother's disease resistance (R1); present only once `World.resistance` exists. */
  resist?: number
  /** The father's resistance (R1); present only with a father and a resistance world. */
  fatherResist?: number
  /** The mother's alleles (D1); present only in a diploid world. */
  alleles?: Alleles
  /** The father's alleles (D1); present only with a father in a diploid world. */
  fatherAlleles?: Alleles
  /** The mother's bloodline hue (M20). */
  hue: number
  /** The father's hue; null when sex is off. */
  fatherHue: number | null
  /** Copy of the mother's memory at conception (family.ts picks what the child keeps). */
  memory: MemoryEntry[]
  /** Copy of the father's memory (empty when sex is off). */
  fatherMemory: MemoryEntry[]
  x: number
  y: number
  energy: number
}

/**
 * Fertility (0 to 1) at an age: 0 below adultAge, startFraction at adultAge rising to 1 at primeAge,
 * 1 until declineAge, falling to 0 at fertileUntil, 0 from there. Only + - * / are used. A zero-length
 * segment is skipped: primeAge <= adultAge means 1 from adultAge; fertileUntil <= declineAge means 1
 * until fertileUntil, then 0.
 */
export function fertilityAt(age: number, tuning: Pick<Tuning, 'bot' | 'fertility'>, scale = 1): number {
  // M22: every age threshold is multiplied by the bot's `longevity` (`scale`), so a long-lived bot matures and ages later.
  const adultAge = tuning.bot.adultAge * scale
  const primeAge = tuning.fertility.primeAge * scale
  const declineAge = tuning.fertility.declineAge * scale
  const fertileUntil = tuning.fertility.fertileUntil * scale
  const { startFraction } = tuning.fertility
  if (age < adultAge || age >= fertileUntil) return 0
  if (age < primeAge) {
    return startFraction + ((1 - startFraction) * (age - adultAge)) / (primeAge - adultAge)
  }
  if (age < declineAge) return 1
  return (fertileUntil - age) / (fertileUntil - declineAge)
}

/** The bot-only conditions: energy, fertility and cooldown. Shelter and cap are checked by the caller. */
export function meetsReproductionNeeds(bot: Bot, tuning: Tuning): boolean {
  return bot.energy >= bot.traits.reproThreshold && fertilityAt(bot.age, tuning, bot.traits.longevity) > 0 && bot.cooldown <= 0
}

/** The mother's side of a birth: takes the child's energy (returned) plus the birth cost, and starts her cooldown. */
export function payMother(bot: Bot, tuning: Tuning): number {
  const energy = bot.energy * tuning.bot.childEnergyShare
  bot.energy -= energy + tuning.bot.birthCost
  bot.cooldown = Math.ceil(tuning.bot.reproCooldown / fertilityAt(bot.age, tuning, bot.traits.longevity))
  return energy
}

/** The father's side of a birth: burns `sex.maleCost` energy and starts his (shorter) cooldown. */
export function payFather(bot: Bot, tuning: Tuning): void {
  bot.energy -= tuning.sex.maleCost
  bot.cooldown = Math.ceil(tuning.sex.maleCooldown / fertilityAt(bot.age, tuning, bot.traits.longevity))
}

/** Asexual mode: takes the child's energy from the parent and starts its cooldown; null when the bot is not eligible. */
export function conceive(bot: Bot, inShelter: boolean, hasRoom: boolean, tuning: Tuning): Conception | null {
  if (!inShelter || !hasRoom || !meetsReproductionNeeds(bot, tuning)) return null
  const energy = payMother(bot, tuning)
  const conception: Conception = {
    parentId: bot.id,
    fatherId: null,
    generation: bot.generation,
    traits: { ...bot.traits },
    fatherTraits: null,
    hue: bot.hue,
    fatherHue: null,
    memory: bot.memory.map((entry) => ({ ...entry })),
    fatherMemory: [],
    x: bot.x,
    y: bot.y,
    energy,
  }
  if (bot.resist !== undefined) conception.resist = bot.resist
  if (bot.alleles !== undefined) conception.alleles = bot.alleles
  return conception
}

/**
 * Sexual mode: pairs the ready bots (in a shelter, energy, fertility and cooldown already checked by
 * the caller, given in ascending id order) and pays for each pairing. Every female-male pair within
 * `sex.mateRange` is ranked by distance (ties: lowest female id, then lowest male id) and matched greedily,
 * each bot at most once. Stops once `roomLeft` children are conceived. Draws nothing.
 */
export function pairMates(candidates: readonly Bot[], roomLeft: number, tuning: Tuning): Conception[] {
  const conceptions: Conception[] = []
  const females = candidates.filter((bot) => bot.sex === 'female')
  const males = candidates.filter((bot) => bot.sex === 'male')
  if (roomLeft <= 0 || females.length === 0 || males.length === 0) return conceptions
  const options: { female: Bot; male: Bot; d: number }[] = []
  for (const female of females) {
    for (const male of males) {
      const d = distance(female.x, female.y, male.x, male.y)
      if (d <= tuning.sex.mateRange) options.push({ female, male, d })
    }
  }
  if (tuning.speciation.enabled) {
    // Speciation (SP1): a pair whose genes are too far apart never forms (strict).
    for (let i = options.length - 1; i >= 0; i -= 1) if (!compatible(options[i]!.female, options[i]!.male, tuning)) options.splice(i, 1)
  }
  if (!tuning.mateChoice.enabled) {
    options.sort((a, b) => a.d - b.d || a.female.id - b.female.id || a.male.id - b.male.id)
  } else {
    // Mate choice (G1): unrelated pairs first (by distance), kin pairs after them, and only with lastResort.
    const avoidAt = tuning.mateChoice.avoidAt
    const kinOf = new Map<{ female: Bot; male: Bot; d: number }, boolean>()
    for (const option of options) kinOf.set(option, kinship(option.female, option.male) >= avoidAt)
    options.sort((a, b) => Number(kinOf.get(a)) - Number(kinOf.get(b)) || a.d - b.d || a.female.id - b.female.id || a.male.id - b.male.id)
    if (!tuning.mateChoice.lastResort) {
      for (let i = options.length - 1; i >= 0; i -= 1) if (kinOf.get(options[i])) options.splice(i, 1)
    }
  }
  const paired = new Set<number>()
  for (const { female, male } of options) {
    if (conceptions.length >= roomLeft) break
    if (paired.has(female.id) || paired.has(male.id)) continue
    paired.add(female.id)
    paired.add(male.id)
    const conception: Conception = {
      parentId: female.id,
      fatherId: male.id,
      generation: Math.max(female.generation, male.generation),
      traits: { ...female.traits },
      fatherTraits: { ...male.traits },
      hue: female.hue,
      fatherHue: male.hue,
      memory: female.memory.map((entry) => ({ ...entry })),
      fatherMemory: male.memory.map((entry) => ({ ...entry })),
      x: female.x,
      y: female.y,
      energy: 0,
    }
    if (female.resist !== undefined) conception.resist = female.resist
    if (male.resist !== undefined) conception.fatherResist = male.resist
    if (female.alleles !== undefined) conception.alleles = female.alleles
    if (male.alleles !== undefined) conception.fatherAlleles = male.alleles
    conception.energy = payMother(female, tuning)
    payFather(male, tuning)
    conceptions.push(conception)
  }
  return conceptions
}

/** Adds the children after the bot loop, in the order they were conceived. */
export function spawnChildren(world: World, conceptions: Conception[], tuning: Tuning): void {
  const stream = world.rng.birth
  let live: Set<number> | null = null
  for (const c of conceptions) {
    const angle = nextFloat(stream) * TWO_PI
    const reach = nextFloat(stream) * tuning.bot.spawnSpread
    const heading = nextFloat(stream) * TWO_PI
    let sex: Sex
    let traits: Traits
    let alleles: Alleles | undefined
    if (world.diploid !== undefined) {
      // Diploid genes (D1): the birth stream takes only the sex here; the alleles come from the world's own diploid stream (diploid.ts).
      sex = c.fatherTraits !== null ? (nextFloat(stream) < tuning.sex.femaleChance ? 'female' : 'male') : autoSex(world.bots)
      const fatherAlleles = c.fatherTraits === null ? null : (c.fatherAlleles ?? homozygous(c.fatherTraits))
      alleles = inheritAlleles(c.alleles ?? homozygous(c.traits), fatherAlleles, tuning, world.diploid.stream)
      traits = expressAll(alleles, tuning.diploid.dominance)
    } else {
      let crossed = c.traits
      if (c.fatherTraits !== null) {
        sex = nextFloat(stream) < tuning.sex.femaleChance ? 'female' : 'male'
        crossed = crossTraits(c.traits, c.fatherTraits, stream)
      } else {
        sex = autoSex(world.bots)
      }
      traits = mutateTraits(crossed, tuning.mutation, stream)
    }
    // Bloodline hue (M20): from the separate `gene` stream, so the birth draws above are untouched.
    const hue = childHue(c.hue, c.fatherHue, tuning, world.rng.gene)
    // Inbreeding (M18): scored from the parents' lineage records, no draw.
    const inbreeding = c.fatherId === null ? 0 : relatedness(world, c.parentId, c.fatherId)
    const loss = tuning.inbreeding
    const x = Math.min(world.width, Math.max(0, c.x + cos(angle) * reach))
    const y = Math.min(world.height, Math.max(0, c.y + sin(angle) * reach))
    const child: Bot = {
      id: world.nextId,
      x,
      y,
      px: x,
      py: y,
      energy: c.energy * (1 - loss.energyLoss * inbreeding),
      health: tuning.bot.maxHealth * (1 - loss.healthLoss * inbreeding),
      thirst: tuning.bot.maxThirst,
      age: 0,
      cooldown: tuning.bot.reproCooldown,
      generation: c.generation + 1,
      parentId: c.parentId,
      fatherId: c.fatherId,
      sex,
      inbreeding,
      lifespan: Math.round(tuning.bot.maxAge * traits.longevity * (1 - loss.lifespanLoss * inbreeding)),
      hue,
      traits,
      memory: [],
      intent: { kind: 'wander', targetId: null },
      heading,
    }
    if (tuning.family.inherit) {
      if (c.fatherId === null) {
        child.memory = inheritMemory(c.memory, c.parentId, tuning)
      } else {
        if (live === null) live = new Set(world.nodes.map((node) => node.id))
        child.memory = inheritFromParents(c.memory, c.parentId, c.fatherMemory, c.fatherId, tuning, live)
      }
    }
    // Disease resistance (R1): only once the first outbreak has activated it (conception and spawning share a step, outbreaks fall between steps).
    if (world.resistance !== undefined) {
      child.resist = inheritResist(c.resist ?? 1, c.fatherId === null ? null : (c.fatherResist ?? 1), tuning.resistance, world.resistance.stream)
    }
    // Diploid genes (D1): last key of the bot.
    if (alleles !== undefined) child.alleles = alleles
    // Home ranges (TR1): the child's home is where it is born; the last key of the bot.
    claimHome(child, tuning)
    world.familyLearned += child.memory.length
    world.nextId += 1
    world.bots.push(child)
    addRecord(world, child.id, child.parentId, child.fatherId, child.sex, child.generation, child.traits, hue, inbreeding)
    const parentRecord = c.parentId === null ? undefined : findRecord(world, c.parentId)
    if (parentRecord !== undefined) parentRecord.children += 1
    const fatherRecord = c.fatherId === null ? undefined : findRecord(world, c.fatherId)
    if (fatherRecord !== undefined) fatherRecord.children += 1
    world.totalBirths += 1
    if (inbreeding > 0) world.inbredBirths += 1
    pushEvent(world, tuning, { tick: world.tick, type: 'birth', botId: child.id, x, y })
  }
}
