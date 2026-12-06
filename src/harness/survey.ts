// Many-seed survey of one preset: run each seed for N ticks and summarise the
// population. Used by `npm run sim -- --seeds a,b,c --ticks 20000` and by the
// survival test, so both judge the same numbers.
//
// min and max are taken over ticks after `warmup` (the founders settling in is
// not a swing). `final` is the population at the last tick. `traits` is the
// mean of each trait over the bots alive at the last tick (null if none).
// `eaten` is the food units eaten over the whole run, from resources and from
// ruins; `ruin%` in the table is the ruins' share of it. A `script` (see script.ts)
// applies player commands, such as world events, at their ticks; `refused` lists
// the ones the sim refused. `learned` is how many memory entries bots took from a
// parent or child over the run (M10); `lineage` and `pruned` are the lineage records kept at the end and
// dropped over the run (M11). `pAge` (M16) is the mean parent age at a birth: child.born - parent.born over
// the kept lineage records whose parent record is also kept (a dash when there are none; with sexes it is the
// mother's age). `fem` (M17) is the number of females among the bots alive at the end.
// `inb` (M18) is the number of births whose parents were close relatives (inbreeding score above 0).
// The E1 columns come after `inb`: `preds` is the predators alive at the end, `pMin`/`pMax` their range after the warmup, `pBorn`/`pArr`/`pStarve`/`pAged`
// the cubs born, newcomers arrived and predators starved or dead of age (0 with ecology off, which `--static-predators` gives). `huntGap` is the mean ticks between one
// predator's kills (its first kill has no gap before it; read from `hunt.kills` once a tick) and `idle` the mean of gap minus `predator.digestTicks`,
// so it is how long a predator spent looking for the next bot; both are null (a dash) when no predator killed twice.
// E2 adds `pZero` (the longest run of ticks after the warmup with no predator at all) and `pCap%` (the share of ticks after the warmup with
// `predator.maxCount` predators), the two bars that show a predator population dying out or filling the map; both after `idle`.
// H1 adds `pSense pSpeed pStam pGen` last: the mean sense, speed and stamina of the predators alive at the end and the highest predator generation seen (a dash with predator traits off, or when no predator is alive for the means).
// P1 adds `pCorr`, `pCorrL`, `pLag` and `pLeft` after `pCap%`: the Pearson correlation between the predator count and the bot count, taken every
// `stats.sampleEvery` ticks after the warmup, at lag 0 and at the best of the lags in `PREY_LAGS` (predators now against bots that many ticks earlier,
// with that lag), and the predators that left the map under the prey rule (0 with it off; `withoutPrey` and `--no-prey` switch it off). A dash
// means the series had no variance or was too short.
// T1 adds `pois tox toxK` last (toxic food, `--set poison.enabled=true`; a dash for each with poison off): bots dead of poison, the food units eaten from toxic
// nodes, and the share (percent) of the bots alive at the end that remember at least one toxic node. `withoutPoison` and `--no-poison` switch it off.
// EP1 appends `pEvt` after `inb%` (predators killed by a meteor or drained to death by a plague; a dash with the harm rule or ecology off); `withoutPredatorHarm` and `--no-predator-harm` switch it off.
// R1 appends `rgh%` and `pRgh%` last (rough ground, `--set terrain.enabled=true`; a dash with terrain off): the share of bot-ticks, and of predator-ticks, after the warmup
// that began on rough ground. `withoutTerrain` and `--no-terrain` switch it off.
// PS1 appends `pFem pMale pMated pAlone 1sex%` last (predator sexes, `--predator-sexes` or `--set predator.sexes.enabled=true`; dashes with the rule off): females and males alive at
// the end, cubs made by a pair and by a lone parent, and the percentage of ticks after the warmup with only one sex alive. `withoutPredatorSexes` and `--no-predator-sexes` switch it off.
// LP1 appends `lLeft lBlock lConc` last (local prey, `--local-prey` or `--set predator.localPrey.enabled=true`): predators that left thin ground and territory spots a cub
// rejected (dashes with the rule off), and the concentration, sampled every 500 ticks after the warmup (for every run, rule on or off): the mean over living predators of
// the bots within `localPrey.radius` of the home divided by the bots a uniform spread would put there (bots * pi * r^2 / (w * h)); 1 is no clustering, a dash with no sample.
// `withoutLocalPrey` and `--no-local-prey` switch the rule off.
// SP1 (speciation, `--feature speciation`) appends `spp sppMax big%` after those: the species (breeding groups of at least `minClusterSize` bots, species.ts) alive at the end, the most seen in
// the samples taken every 1000 ticks, and the share of the living bots in the largest group (dashes with the rule off; `--no-speciation` switches it off).
// TR1 (home ranges, `--feature territory`) appends `homeD ibd` last: the mean distance of the living bots from their homes at the end, and the correlation (territory.ts homeGeneCorrelation) of two bots'
// home distance with their genetic distance (positive: bots born near each other are alike; dashes with the rule off or nobody to measure; `--no-territory` switches it off).
// C3 (`--set culture.heedFull=0.6`) appends `refused` after `ibd`: lessons a pupil refused for being too bold (a dash with heedFull 0 or culture off).
// D1 (diploid genes) appends `het% carr% cSD` last: the percentage of (bot, trait) pairs whose two alleles differ by more than `diploid.hetTolerance` of the expressed value, the percentage
// of living bots with such a hidden pair on a gene whose dominance is not 0.5 (dashes with diploid off; `--diploid` or `--set diploid.enabled=true` switch it on, `withoutDiploid` and `--no-diploid` off),
// and the standard deviation of caution among the bots alive at the end (for every run, diploid or not; a dash with nobody alive).
// `withoutFamily` gives the rules with that
// sharing switched off, for an A/B comparison (`--no-family`); `withoutSex` gives the rules with sexes off (`--asexual`); `withoutSeasons` switches seasons off (`--no-seasons`); `withoutEcology` switches predator ecology off (`--static-predators`); `withoutCone` switches the V1 vision cone off (`--no-cone`).

import { isElder } from '../sim/culture.ts'
import { diploidStats } from '../sim/diploid.ts'
import { speciesClusters } from '../sim/species.ts'
import { homeDistance, homeGeneCorrelation } from '../sim/territory.ts'
import { stateHash } from '../sim/hash.ts'
import { step } from '../sim/step.ts'
import { harmOn } from '../sim/predators.ts'
import { preyNear } from '../sim/localPrey.ts'
import { predatorSexCounts } from '../sim/predatorSexes.ts'
import { predatorTraitStats } from '../sim/predatorTraits.ts'
import { onRough, roughNodes } from '../sim/terrain.ts'
import { meanTraits } from '../sim/traits.ts'
import { findRecord } from '../sim/lineage.ts'
import type { DeathsByCause, Eaten, Preset, Rules, Traits, World } from '../sim/types.ts'
import { createWorld } from '../sim/world.ts'
import { makeScript } from './script.ts'
import type { ScriptedCommand } from './script.ts'

export type SeedSurvey = {
  seed: string
  ticks: number
  /** The warmup the min, max and predator columns skip. */
  warmup: number
  final: number
  min: number
  max: number
  births: number
  deaths: DeathsByCause
  traits: Traits | null
  eaten: Eaten
  /** Memory entries learned from a parent or child (birth and exchange). */
  learned: number
  /** Lineage records kept at the end, and records pruned over the run (M11). */
  lineage: number
  pruned: number
  /** Mean parent age at a birth over the kept lineage records (M16); null when none qualify. */
  parentAge: number | null
  /** Females among the bots alive at the end (M17). */
  females: number
  /** Births with an inbreeding score above 0 (M18). */
  inbred: number
  /** Predators alive at the end, and their lowest and highest count after the warmup (E1). */
  preds: number
  predMin: number
  predMax: number
  /** Predator ecology counters (E1): cubs born, newcomers arrived, starved, dead of age. 0 with ecology off. */
  predBorn: number
  predArrived: number
  predStarved: number
  predAged: number
  /** Mean ticks between one predator's kills, and that minus `predator.digestTicks`; null when no predator killed twice. */
  huntGap: number | null
  idle: number | null
  /** Longest run of ticks after the warmup with no predator alive (E2). */
  predZeroRun: number
  /** Ticks after the warmup with `predator.maxCount` predators alive (E2). */
  predCapTicks: number
  /** Correlation of the predator count with the bot count at the same time (P1), and the best one over `PREY_LAGS` with its lag in ticks; null without variance. */
  predCorr: number | null
  predCorrBest: number | null
  predLag: number | null
  /** Predators that left the map under the prey rule (P1). */
  predLeft: number
  /** Mean sense, speed and stamina of the predators alive at the end, and the highest generation seen over the run (H1); null with predator traits off. */
  predTraits: { sense: number; speed: number; stamina: number } | null
  predMaxGen: number | null
  /** Toxic food (T1): poison deaths, units eaten from toxic nodes and the percentage of living bots that know a toxic node; null with poison off. */
  poison: { deaths: number; eaten: number; knowing: number } | null
  /** Predators killed by world events (EP1: meteor strikes and plague drain); null with the rule off. */
  predEventDeaths: number | null
  /** Rough ground (R1): percentage of bot-ticks and of predator-ticks after the warmup spent on rough ground; null with terrain off. */
  roughShare: { bots: number; predators: number } | null
  /** Disease (D1): bots sick at the end, bots infected over the run, bots recovered and disease deaths; null with disease off. */
  disease: { sick: number; infected: number; recovered: number; deaths: number } | null
  /** Culture (C1): memory entries taught by elders over the run, and the percentage of bot-ticks after the warmup spent as an elder; null with culture off. */
  culture: { taught: number; elderShare: number; refused: number | null } | null
  /** Predator sexes (PS1): females and males alive at the end, cubs made by a pair and by a lone parent over the run, and the percentage of ticks after the warmup with only one sex alive; null with the rule off. */
  predSexes: { females: number; males: number; mated: number; alone: number; oneSexShare: number } | null
  /** Disease resistance (R1): the founders' mean, and the mean and highest resist of the bots alive at the end; null with the rule off, never activated, or nobody alive. */
  resistance: { founderMean: number; mean: number; max: number } | null
  /** Local prey (LP1): predators that left thin ground and cub spots rejected (null with the rule off), and the mean concentration of bots around predator homes (null with no sample). */
  localPrey: { left: number; blocked: number } | null
  concentration: number | null
  /** Diploid genes (D1): percentage of heterozygous (bot, trait) pairs and of bots carrying a hidden allele on the living bots; null with the rule off. */
  diploid: { het: number; carriers: number } | null
  /** Standard deviation of caution among the bots alive at the end; null with nobody alive. */
  cautionSd: number | null
  /** Speciation (SP1): species at the end, the most species seen in a sample every 1000 ticks, and the percentage of living bots in the largest group; null with the rule off. */
  species: { count: number; max: number; bigShare: number } | null
  /** Home ranges (TR1): mean distance of the living bots from home, and the home-distance / gene-distance correlation, at the end; null with the rule off (ibd null with too little to measure). */
  territory: { homeD: number | null; ibd: number | null } | null
  hash: string
  /** Scripted commands the sim refused. */
  refused: string[]
}

/** Mean of child.born - parent.born over kept records whose parent record is kept; null when none. */
export function meanParentAge(world: Pick<World, 'lineage'>): number | null {
  let sum = 0
  let count = 0
  for (const record of world.lineage) {
    if (record.parentId === null) continue
    const parent = findRecord(world as World, record.parentId)
    if (parent === undefined) continue
    sum += record.born - parent.born
    count += 1
  }
  return count === 0 ? null : sum / count
}

/** The mean parent age for a table cell: whole ticks, or a dash. */
export function parentAgeCell(value: number | null): string {
  return value === null ? '-' : value.toFixed(0)
}

/** The ruins' share of all food eaten, as a percentage with one decimal; a dash when nothing was eaten. */
export function ruinShareCell(eaten: Eaten): string {
  const total = eaten.resource + eaten.ruin
  return total <= 0 ? '-' : `${((100 * eaten.ruin) / total).toFixed(1)}`
}

/** The same rules with the two sexes off: every bot breeds alone, as before M17. */
export function withoutSex(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, sex: { ...rules.tuning.sex, enabled: false } } }
}

/** The same rules with family knowledge sharing off: newborns start empty and nobody exchanges. */
export function withoutFamily(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, family: { ...rules.tuning.family, inherit: false, shareRadius: 0 } } }
}

/** The same rules with the V1 vision cone off (all-round sensing): `--no-cone`. */
export function withoutCone(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, perception: { ...rules.tuning.perception, cone: { ...rules.tuning.perception.cone, enabled: false } } } }
}

/** The same rules with the seasons off (food regrowth back to the fixed rate): `--no-seasons`. */
export function withoutSeasons(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, seasons: { ...rules.tuning.seasons, enabled: false } } }
}

/** The same rules with predator ecology off (fixed predators): `--static-predators`. */
export function withoutEcology(rules: Rules): Rules {
  const { predator } = rules.tuning
  return { ...rules, tuning: { ...rules.tuning, predator: { ...predator, ecology: { ...predator.ecology, enabled: false } } } }
}

/** The same rules with the P1 prey rule off: `--no-prey`. */
export function withoutPrey(rules: Rules): Rules {
  const { predator } = rules.tuning
  return { ...rules, tuning: { ...rules.tuning, predator: { ...predator, prey: { ...predator.prey, enabled: false } } } }
}

/** The same rules with toxic food off: `--no-poison`. */
export function withoutPoison(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, poison: { ...rules.tuning.poison, enabled: false } } }
}

/** The same rules with culture off: `--no-culture` (C1). */
export function withoutCulture(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, culture: { ...rules.tuning.culture, enabled: false } } }
}

/** The same rules with speciation off: `--no-speciation` (SP1). */
export function withoutSpeciation(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, speciation: { ...rules.tuning.speciation, enabled: false } } }
}

/** The same rules with home ranges off: `--no-territory` (TR1). */
export function withoutTerritory(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, territory: { ...rules.tuning.territory, enabled: false } } }
}

/** The same rules with diploid genes off: `--no-diploid` (D1). */
export function withoutDiploid(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, diploid: { ...rules.tuning.diploid, enabled: false } } }
}

/** The same rules with diploid genes on: `--diploid` (D1). */
export function withDiploid(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, diploid: { ...rules.tuning.diploid, enabled: true } } }
}

/** The same rules with disease resistance off: `--no-resistance` (R1). */
export function withoutResistance(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, resistance: { ...rules.tuning.resistance, enabled: false } } }
}

/** The same rules with disease off: `--no-disease` (D1). */
export function withoutDisease(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, disease: { ...rules.tuning.disease, enabled: false } } }
}

/** The same rules with rough ground off: `--no-terrain` (R1). */
export function withoutTerrain(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, terrain: { ...rules.tuning.terrain, enabled: false } } }
}

/** The same rules with predators safe from world events: `--no-predator-harm` (EP1). */
export function withoutPredatorHarm(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, events: { ...rules.tuning.events, predatorHarm: { ...rules.tuning.events.predatorHarm, enabled: false } } } }
}

/** The same rules with mate choice off: `--no-mate-choice` (G1). */
export function withoutMateChoice(rules: Rules): Rules {
  return { ...rules, tuning: { ...rules.tuning, mateChoice: { ...rules.tuning.mateChoice, enabled: false } } }
}

/** The same rules with predator sexes off: `--no-predator-sexes` (PS1). */
export function withoutPredatorSexes(rules: Rules): Rules {
  const { predator } = rules.tuning
  return { ...rules, tuning: { ...rules.tuning, predator: { ...predator, sexes: { ...predator.sexes, enabled: false } } } }
}

/** The same rules with predator sexes (and ecology, which they need) on: `--predator-sexes` (PS1). */
export function withPredatorSexes(rules: Rules): Rules {
  const { predator } = rules.tuning
  return { ...rules, tuning: { ...rules.tuning, predator: { ...predator, ecology: { ...predator.ecology, enabled: true }, sexes: { ...predator.sexes, enabled: true } } } }
}

/** The same rules with local prey off: `--no-local-prey` (LP1). */
export function withoutLocalPrey(rules: Rules): Rules {
  const { predator } = rules.tuning
  return { ...rules, tuning: { ...rules.tuning, predator: { ...predator, localPrey: { ...predator.localPrey, enabled: false } } } }
}

/** The same rules with local prey (and ecology and the prey rule, which it needs) on: `--local-prey` (LP1). */
export function withLocalPrey(rules: Rules): Rules {
  const { predator } = rules.tuning
  return {
    ...rules,
    tuning: {
      ...rules.tuning,
      predator: { ...predator, ecology: { ...predator.ecology, enabled: true }, prey: { ...predator.prey, enabled: true }, localPrey: { ...predator.localPrey, enabled: true } },
    },
  }
}

/** Lags (ticks) at which the predator count is compared with the bot count (P1). */
export const PREY_LAGS = [0, 500, 1000, 1500, 2000, 3000]

/** Pearson correlation of two equal-length series; null when shorter than 2 or either has no variance. */
export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length)
  if (n < 2) return null
  let sx = 0
  let sy = 0
  for (let i = 0; i < n; i += 1) {
    sx += xs[i]
    sy += ys[i]
  }
  const mx = sx / n
  const my = sy / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    sxx += dx * dx
    syy += dy * dy
    sxy += dx * dy
  }
  if (sxx === 0 || syy === 0) return null
  return sxy / Math.sqrt(sxx * syy)
}

/** The lag (in samples, from `lags`) at which predators(t) correlates best (highest value) with bots(t - lag); null when no lag gives a correlation. */
export function bestLag(pred: readonly number[], bots: readonly number[], lags: readonly number[]): { lag: number; corr: number } | null {
  let best: { lag: number; corr: number } | null = null
  for (const lag of lags) {
    if (lag >= pred.length) continue
    const corr = pearson(pred.slice(lag), bots.slice(0, bots.length - lag))
    if (corr !== null && (best === null || corr > best.corr)) best = { lag, corr }
  }
  return best
}

/** Remembers each predator's kill count and last kill tick; `record` is called once a tick and returns the gaps between kills seen this tick. */
export function createGapTracker(): { record: (world: Pick<World, 'tick' | 'nodes'>) => number[] } {
  const seen = new Map<number, { kills: number; last: number | null }>()
  return {
    record(world) {
      const gaps: number[] = []
      for (const node of world.nodes) {
        const hunt = node.hunt
        if (node.kind !== 'predator' || hunt === null) continue
        const entry = seen.get(node.id)
        if (entry === undefined) {
          // First sighting: kills it already has give no gap.
          seen.set(node.id, { kills: hunt.kills, last: null })
          continue
        }
        if (hunt.kills > entry.kills) {
          if (entry.last !== null) gaps.push(world.tick - entry.last)
          entry.last = world.tick
          entry.kills = hunt.kills
        }
      }
      return gaps
    },
  }
}

/** A gap for a table cell: whole ticks, or a dash. */
export function gapCell(value: number | null): string {
  return value === null ? '-' : value.toFixed(0)
}

/** The share of ticks after the warmup spent at the predator cap, as a whole percentage; a dash when no tick was counted. */
function capCell(r: SeedSurvey): string {
  const counted = r.ticks - r.warmup
  return counted <= 0 ? '-' : ((100 * r.predCapTicks) / counted).toFixed(0)
}

/** A correlation for a table cell: two decimals, or a dash. */
export function corrCell(value: number | null): string {
  return value === null ? '-' : value.toFixed(2)
}

/** A mean trait for a table cell: two decimals, or a dash when nobody is alive. */
export function traitCell(traits: Traits | null, name: keyof Traits): string {
  return traits === null ? '-' : traits[name].toFixed(2)
}

export function surveySeed(
  seed: string,
  preset: Preset,
  rules: Rules,
  ticks: number,
  warmup: number,
  script: readonly ScriptedCommand[] = [],
): SeedSurvey {
  const world = createWorld(seed, preset, rules)
  const scripted = makeScript(script)
  const refused: string[] = []
  let min = Infinity
  let max = -Infinity
  let predMin = Infinity
  let predMax = -Infinity
  let zeroRun = 0
  let predZeroRun = 0
  let predCapTicks = 0
  let predMaxGen = 0
  const traitsTracked = rules.tuning.predator.traits.enabled
  const terrainTracked = rules.tuning.terrain.enabled
  let botTicks = 0
  let botTicksRough = 0
  let predTicks = 0
  let predTicksRough = 0
  const cultureTracked = rules.tuning.culture.enabled
  let elderBotTicks = 0
  let allBotTicks = 0
  let oneSexTicks = 0
  let speciesMax = 0
  let concSum = 0
  let concSamples = 0
  const gapTracker = createGapTracker()
  const gaps: number[] = []
  const botSeries: number[] = []
  const predSeries: number[] = []
  const predatorCount = (): number => world.nodes.filter((node) => node.kind === 'predator').length
  for (let i = 0; i < ticks; i += 1) {
    refused.push(...scripted.due(world, rules))
    step(world, rules)
    gaps.push(...gapTracker.record(world))
    if (traitsTracked) {
      for (const node of world.nodes) {
        const generation = node.hunt?.generation
        if (generation !== undefined && generation > predMaxGen) predMaxGen = generation
      }
    }
    if (world.tick > warmup) {
      if (cultureTracked) {
        for (const bot of world.bots) {
          allBotTicks += 1
          if (isElder(bot, rules.tuning)) elderBotTicks += 1
        }
      }
      if (terrainTracked) {
        // Positions after the step; close enough to "where the step began" for a share over thousands of ticks.
        const rough = roughNodes(world)
        for (const bot of world.bots) {
          botTicks += 1
          if (onRough(rough, bot.x, bot.y)) botTicksRough += 1
        }
        for (const node of world.nodes) {
          if (node.kind !== 'predator') continue
          predTicks += 1
          if (onRough(rough, node.x, node.y)) predTicksRough += 1
        }
      }
      if (rules.tuning.speciation.enabled && world.tick % 1000 === 0) speciesMax = Math.max(speciesMax, speciesClusters(world.bots, rules.tuning).count)
      if ((world.tick - warmup) % 500 === 0 && world.bots.length > 0) {
        const radius = rules.tuning.predator.localPrey.radius
        const expected = (world.bots.length * Math.PI * radius * radius) / (world.width * world.height)
        let sum = 0
        let n = 0
        for (const node of world.nodes) {
          if (node.kind !== 'predator' || node.hunt === null) continue
          sum += preyNear(world.bots, node.hunt.homeX, node.hunt.homeY, radius) / expected
          n += 1
        }
        if (n > 0) {
          concSum += sum / n
          concSamples += 1
        }
      }
      const sexState = world.ecology?.sexes
      if (sexState !== undefined && sexState.oneSexSince !== null) oneSexTicks += 1
      min = Math.min(min, world.bots.length)
      max = Math.max(max, world.bots.length)
      const predators = predatorCount()
      predMin = Math.min(predMin, predators)
      predMax = Math.max(predMax, predators)
      zeroRun = predators === 0 ? zeroRun + 1 : 0
      predZeroRun = Math.max(predZeroRun, zeroRun)
      if (predators >= rules.tuning.predator.maxCount) predCapTicks += 1
      if ((world.tick - warmup) % rules.tuning.stats.sampleEvery === 0) {
        botSeries.push(world.bots.length)
        predSeries.push(predators)
      }
    }
  }
  if (min === Infinity) {
    min = world.bots.length
    max = world.bots.length
  }
  if (predMin === Infinity) {
    predMin = predatorCount()
    predMax = predMin
  }
  const stats = world.ecology?.stats
  const traitSummary = predatorTraitStats(world.nodes)
  const every = rules.tuning.stats.sampleEvery
  const best = bestLag(predSeries, botSeries, PREY_LAGS.map((lag) => lag / every))
  const gapMean = gaps.length === 0 ? null : gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
  return {
    seed,
    ticks,
    warmup,
    final: world.bots.length,
    min,
    max,
    births: world.totalBirths,
    deaths: { ...world.deathsByCause },
    traits: meanTraits(world.bots),
    eaten: { ...world.eaten },
    learned: world.familyLearned,
    lineage: world.lineage.length,
    pruned: world.lineagePruned,
    parentAge: meanParentAge(world),
    females: world.bots.filter((bot) => bot.sex === 'female').length,
    inbred: world.inbredBirths,
    preds: predatorCount(),
    predMin,
    predMax,
    predBorn: stats?.births ?? 0,
    predArrived: stats?.arrivals ?? 0,
    predStarved: stats?.starved ?? 0,
    predAged: stats?.aged ?? 0,
    huntGap: gapMean,
    idle: gapMean === null ? null : gapMean - rules.tuning.predator.digestTicks,
    predZeroRun,
    predCapTicks,
    predCorr: pearson(predSeries, botSeries),
    predCorrBest: best === null ? null : best.corr,
    predLag: best === null ? null : best.lag * every,
    predLeft: world.ecology?.prey?.left ?? 0,
    predTraits: traitSummary === null ? null : { sense: traitSummary.stats.sense.mean, speed: traitSummary.stats.speed.mean, stamina: traitSummary.stats.stamina.mean },
    predMaxGen: traitsTracked ? predMaxGen : null,
    poison:
      world.eaten.toxic === undefined
        ? null
        : {
            deaths: world.deathsByCause.poison ?? 0,
            eaten: world.eaten.toxic,
            knowing: world.bots.length === 0 ? 0 : (100 * world.bots.filter((bot) => bot.memory.some((entry) => entry.toxic === true)).length) / world.bots.length,
          },
    predEventDeaths: harmOn(world, rules.tuning) ? (world.ecology?.stats.eventDeaths ?? 0) : null,
    roughShare: terrainTracked ? { bots: botTicks === 0 ? 0 : (100 * botTicksRough) / botTicks, predators: predTicks === 0 ? 0 : (100 * predTicksRough) / predTicks } : null,
    disease: rules.tuning.disease.enabled
      ? {
          sick: world.bots.filter((bot) => bot.illness?.stage === 'sick').length,
          infected: world.disease?.infected ?? 0,
          recovered: world.disease?.recovered ?? 0,
          deaths: world.deathsByCause.disease ?? 0,
        }
      : null,
    culture: cultureTracked ? { taught: world.culture?.taught ?? 0, elderShare: allBotTicks === 0 ? 0 : (100 * elderBotTicks) / allBotTicks, refused: world.culture?.refused ?? null } : null,
    predSexes:
      world.ecology?.sexes === undefined
        ? null
        : {
            ...predatorSexCounts(world.nodes),
            mated: world.ecology.sexes.mated,
            alone: world.ecology.sexes.alone,
            oneSexShare: ticks > warmup ? (100 * oneSexTicks) / (ticks - warmup) : 0,
          },
    resistance: resistanceSummary(world, rules),
    localPrey: world.ecology?.local === undefined ? null : { left: world.ecology.local.left, blocked: world.ecology.local.blocked },
    concentration: concSamples === 0 ? null : concSum / concSamples,
    diploid: world.diploid === undefined ? null : diploidPercent(world, rules),
    cautionSd: cautionSd(world),
    species: speciesSummary(world, rules, speciesMax),
    territory: territorySummary(world, rules),
    hash: stateHash(world),
    refused,
  }
}

/** Mean distance from home and the home-gene correlation of the living bots (TR1); null with the rule off. */
function territorySummary(world: World, rules: Rules): SeedSurvey['territory'] {
  if (!rules.tuning.territory.enabled) return null
  let sum = 0
  let n = 0
  for (const bot of world.bots) {
    const d = homeDistance(bot)
    if (d !== null) {
      sum += d
      n += 1
    }
  }
  return { homeD: n === 0 ? null : sum / n, ibd: homeGeneCorrelation(world.bots, rules.tuning) }
}

/** Species at the end, the most seen in a sample, and the largest group's share of the living bots (SP1); null with the rule off. */
function speciesSummary(world: World, rules: Rules, seenMax: number): SeedSurvey['species'] {
  if (!rules.tuning.speciation.enabled) return null
  const clusters = speciesClusters(world.bots, rules.tuning)
  return { count: clusters.count, max: Math.max(seenMax, clusters.count), bigShare: 100 * clusters.largestShare }
}

/** Heterozygosity and carrier shares of the living bots as percentages (D1). */
function diploidPercent(world: World, rules: Rules): { het: number; carriers: number } {
  const stats = diploidStats(world.bots, rules.tuning)
  return { het: 100 * stats.het, carriers: 100 * stats.carriers }
}

/** Population standard deviation of caution among the living bots; null with none. */
function cautionSd(world: World): number | null {
  if (world.bots.length === 0) return null
  let sum = 0
  for (const bot of world.bots) sum += bot.traits.caution
  const mean = sum / world.bots.length
  let sq = 0
  for (const bot of world.bots) sq += (bot.traits.caution - mean) * (bot.traits.caution - mean)
  return Math.sqrt(sq / world.bots.length)
}

/** Founder mean, living mean and living max of `resist`; null with the rule off, before the first outbreak, or with no bot alive. */
function resistanceSummary(world: World, rules: Rules): SeedSurvey['resistance'] {
  if (!rules.tuning.resistance.enabled || world.resistance === undefined) return null
  let sum = 0
  let max = -Infinity
  let count = 0
  for (const bot of world.bots) {
    if (bot.resist === undefined) continue
    sum += bot.resist
    if (bot.resist > max) max = bot.resist
    count += 1
  }
  if (count === 0) return null
  return { founderMean: world.resistance.founderMean, mean: sum / count, max }
}

export function formatSurvey(rows: SeedSurvey[]): string {
  const head = ['seed', 'final', 'min', 'max', 'births', 'starve', 'thirst', 'danger', 'plague', 'meteor', 'predator', 'age', 'sense', 'caution', 'reproAt', 'metab', 'sprint', 'longev', 'hardy', 'wary', 'ruin%', 'learned', 'lineage', 'pruned', 'pAge', 'fem', 'inb', 'preds', 'pMin', 'pMax', 'pBorn', 'pArr', 'pStarve', 'pAged', 'huntGap', 'idle', 'pZero', 'pCap%', 'pCorr', 'pCorrL', 'pLag', 'pLeft', 'pSense', 'pSpeed', 'pStam', 'pGen', 'pois', 'tox', 'toxK', 'inb%', 'pEvt', 'rgh%', 'pRgh%', 'sick', 'inf', 'rec', 'dis', 'taught', 'eld%', 'pFem', 'pMale', 'pMated', 'pAlone', '1sex%', 'res0', 'res', 'resMax', 'lLeft', 'lBlock', 'lConc', 'het%', 'carr%', 'cSD', 'spp', 'sppMax', 'big%', 'homeD', 'ibd', 'refused']
    .map((c) => c.padStart(9))
    .join('')
  const lines = rows.map((r) =>
    [
      r.seed,
      r.final,
      r.min,
      r.max,
      r.births,
      r.deaths.starve,
      r.deaths.thirst,
      r.deaths.danger,
      r.deaths.plague,
      r.deaths.meteor,
      r.deaths.predator,
      r.deaths.age,
      traitCell(r.traits, 'senseRadius'),
      traitCell(r.traits, 'caution'),
      traitCell(r.traits, 'reproThreshold'),
      traitCell(r.traits, 'metabolism'),
      traitCell(r.traits, 'sprint'),
      traitCell(r.traits, 'longevity'),
      traitCell(r.traits, 'hardiness'),
      traitCell(r.traits, 'wariness'),
      ruinShareCell(r.eaten),
      r.learned,
      r.lineage,
      r.pruned,
      parentAgeCell(r.parentAge),
      r.females,
      r.inbred,
      r.preds,
      r.predMin,
      r.predMax,
      r.predBorn,
      r.predArrived,
      r.predStarved,
      r.predAged,
      gapCell(r.huntGap),
      gapCell(r.idle),
      r.predZeroRun,
      capCell(r),
      corrCell(r.predCorr),
      corrCell(r.predCorrBest),
      r.predLag === null ? '-' : r.predLag,
      r.predLeft,
      r.predTraits === null ? '-' : r.predTraits.sense.toFixed(2),
      r.predTraits === null ? '-' : r.predTraits.speed.toFixed(2),
      r.predTraits === null ? '-' : r.predTraits.stamina.toFixed(2),
      r.predMaxGen === null ? '-' : r.predMaxGen,
      r.poison === null ? '-' : r.poison.deaths,
      r.poison === null ? '-' : r.poison.eaten.toFixed(0),
      r.poison === null ? '-' : r.poison.knowing.toFixed(0),
      r.births === 0 ? '-' : ((100 * r.inbred) / r.births).toFixed(1),
      r.predEventDeaths === null ? '-' : r.predEventDeaths,
      r.roughShare === null ? '-' : r.roughShare.bots.toFixed(1),
      r.roughShare === null ? '-' : r.roughShare.predators.toFixed(1),
      r.disease === null ? '-' : r.disease.sick,
      r.disease === null ? '-' : r.disease.infected,
      r.disease === null ? '-' : r.disease.recovered,
      r.disease === null ? '-' : r.disease.deaths,
      r.culture === null ? '-' : r.culture.taught,
      r.culture === null ? '-' : r.culture.elderShare.toFixed(1),
      r.predSexes === null ? '-' : r.predSexes.females,
      r.predSexes === null ? '-' : r.predSexes.males,
      r.predSexes === null ? '-' : r.predSexes.mated,
      r.predSexes === null ? '-' : r.predSexes.alone,
      r.predSexes === null ? '-' : r.predSexes.oneSexShare.toFixed(1),
      r.resistance === null ? '-' : r.resistance.founderMean.toFixed(3),
      r.resistance === null ? '-' : r.resistance.mean.toFixed(3),
      r.resistance === null ? '-' : r.resistance.max.toFixed(3),
      r.localPrey === null ? '-' : r.localPrey.left,
      r.localPrey === null ? '-' : r.localPrey.blocked,
      r.concentration === null ? '-' : r.concentration.toFixed(2),
      r.diploid === null ? '-' : r.diploid.het.toFixed(1),
      r.diploid === null ? '-' : r.diploid.carriers.toFixed(1),
      r.cautionSd === null ? '-' : r.cautionSd.toFixed(3),
      r.species === null ? '-' : r.species.count,
      r.species === null ? '-' : r.species.max,
      r.species === null ? '-' : r.species.bigShare.toFixed(0),
      r.territory === null || r.territory.homeD === null ? '-' : r.territory.homeD.toFixed(1),
      r.territory === null || r.territory.ibd === null ? '-' : r.territory.ibd.toFixed(3),
      r.culture === null || r.culture.refused === null ? '-' : r.culture.refused,
    ]
      .map((cell) => String(cell).padStart(9))
      .join(''),
  )
  return [head, ...lines].join('\n')
}
