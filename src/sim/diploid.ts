// Diploid genes (D1, `Tuning.diploid`, off). With the switch on, each of the eight traits (TRAIT_NAMES) has two alleles, one from each parent.
// `Bot.traits` stays the EXPRESSED value, so the brain, metabolism, frames, charts and lineage need no change; `Bot.alleles` holds the pair
// (index 0 from the mother, 1 from the father). The invariant: bot.traits[n] === express(alleles[n][0], alleles[n][1], dominance[n]).
//
// express          lo + d * (hi - lo), lo / hi the smaller / larger allele (only + - * and min / max, so bit-exact). d = 0.5 blends them, d = 1 lets the
//                  larger allele win, d = 0 the smaller. Two equal alleles give that value exactly.
// homozygous       founders and placed bots: [t, t] for every trait, no draw.
// inheritAlleles   a child's alleles, from the world's own `diploid` stream (`deriveStream(seed, 'diploid')`, not one of the named streams, so the
//                  birth, ai, gene, world and predator streams are untouched; the birth stream takes only angle, reach, heading and sex). Per trait,
//                  in TRAIT_NAMES order, always all draws:
//                    sexual   one draw picks one of the mother's alleles (< 0.5 the first), one draw picks one of the father's, then for each of the
//                             two alleles (mother's first) a roll and an amount: 6 draws per trait, 48 per child.
//                    asexual  both of the parent's alleles are copied, then a roll and an amount for each: 4 draws per trait, 32 per child.
//                  Mutation is the haploid rule (changed when roll < mutation.rate, multiplied by 1 + (2 * amount - 1) * strength, clamped into
//                  mutation.bounds) with strength times `mutationScale`.
// diploidStats     for the harness: `het` the share of (bot, trait) pairs whose alleles differ by more than `hetTolerance` of the expressed value,
//                  `carriers` the share of bots with such a hidden pair on a gene whose dominance is not 0.5.
// This file imports only rng, traits (the trait list) and types.

import { nextFloat } from './rng.ts'
import { TRAIT_NAMES } from './traits.ts'
import type { Alleles, Bot, RngStream, TraitName, Traits, Tuning, World } from './types.ts'

/** Throws when the diploid numbers cannot work: dominance 0 to 1 for every trait, scale from 0 (with the rule on, strength x scale below 1), tolerance from 0. */
export function checkDiploid(tuning: Pick<Tuning, 'diploid' | 'mutation'>): void {
  const t = tuning.diploid
  if (typeof t.enabled !== 'boolean') throw new RangeError(`diploid.enabled must be true or false, received ${String(t.enabled)}`)
  for (const name of TRAIT_NAMES) {
    const d = t.dominance[name]
    if (!(Number.isFinite(d) && d >= 0 && d <= 1)) throw new RangeError(`diploid.dominance.${name} must be a number from 0 to 1, received ${d}`)
  }
  if (!(Number.isFinite(t.mutationScale) && t.mutationScale >= 0)) throw new RangeError(`diploid.mutationScale must be a finite number from 0, received ${t.mutationScale}`)
  if (t.enabled && !(tuning.mutation.strength * t.mutationScale < 1)) {
    throw new RangeError(`diploid.mutationScale x mutation.strength must be below 1, received ${tuning.mutation.strength * t.mutationScale}`)
  }
  if (!(Number.isFinite(t.hetTolerance) && t.hetTolerance >= 0)) throw new RangeError(`diploid.hetTolerance must be a finite number from 0, received ${t.hetTolerance}`)
}

export function diploidOn(world: Pick<World, 'diploid'>): boolean {
  return world.diploid !== undefined
}

/** Alleles with both copies of each trait equal to the given value. */
export function homozygous(traits: Traits): Alleles {
  const alleles = {} as Alleles
  for (const name of TRAIT_NAMES) alleles[name] = [traits[name], traits[name]]
  return alleles
}

/** The expressed value of one trait from its two alleles and its dominance. */
export function express(a: number, b: number, dominance: number): number {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  return lo + dominance * (hi - lo)
}

/** The expressed traits of a pair of alleles per trait. */
export function expressAll(alleles: Alleles, dominance: Record<TraitName, number>): Traits {
  const traits = {} as Traits
  for (const name of TRAIT_NAMES) traits[name] = express(alleles[name][0], alleles[name][1], dominance[name])
  return traits
}

function mutateAllele(value: number, name: TraitName, tuning: Tuning, stream: RngStream): number {
  const roll = nextFloat(stream)
  const amount = nextFloat(stream)
  if (roll < tuning.mutation.rate) value *= 1 + (2 * amount - 1) * (tuning.mutation.strength * tuning.diploid.mutationScale)
  const { min, max } = tuning.mutation.bounds[name]
  return Math.min(max, Math.max(min, value))
}

/** A child's alleles from its mother's and (when sexual) its father's; see the header for the draws. */
export function inheritAlleles(mother: Alleles, father: Alleles | null, tuning: Tuning, stream: RngStream): Alleles {
  const child = {} as Alleles
  for (const name of TRAIT_NAMES) {
    let first: number
    let second: number
    if (father !== null) {
      first = mother[name][nextFloat(stream) < 0.5 ? 0 : 1]
      second = father[name][nextFloat(stream) < 0.5 ? 0 : 1]
    } else {
      first = mother[name][0]
      second = mother[name][1]
    }
    first = mutateAllele(first, name, tuning, stream)
    second = mutateAllele(second, name, tuning, stream)
    child[name] = [first, second]
  }
  return child
}

/** Heterozygosity and hidden-carrier shares of the bots that have alleles; both 0 with none. */
export function diploidStats(bots: readonly Pick<Bot, 'traits' | 'alleles'>[], tuning: Pick<Tuning, 'diploid'>): { het: number; carriers: number } {
  const tiny = 1e-9
  const tol = tuning.diploid.hetTolerance
  let pairs = 0
  let hetPairs = 0
  let withAlleles = 0
  let carriers = 0
  for (const bot of bots) {
    if (bot.alleles === undefined) continue
    withAlleles += 1
    let hidden = false
    for (const name of TRAIT_NAMES) {
      const [a, b] = bot.alleles[name]
      pairs += 1
      if (Math.abs(a - b) / Math.max(bot.traits[name], tiny) > tol) {
        hetPairs += 1
        if (tuning.diploid.dominance[name] !== 0.5) hidden = true
      }
    }
    if (hidden) carriers += 1
  }
  return { het: pairs === 0 ? 0 : hetPairs / pairs, carriers: withAlleles === 0 ? 0 : carriers / withAlleles }
}
