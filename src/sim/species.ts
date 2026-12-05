// Speciation (SP1, `Tuning.speciation`, off): with it on, two bots whose genes have drifted too far apart cannot mate, so a world can split
// into separate breeding groups. It needs diploid genes (alleles), and draws nothing: no random number, no new World key, nothing stored.
//
// geneticDistance  For each of the eight traits (TRAIT_NAMES) the mean gap between the two bots' alleles, taking the better of the two ways to
//                  match the pairs up (|a0-b0|+|a1-b1|)/2 or (|a0-b1|+|a1-b0|)/2, so swapping the order of a bot's two alleles changes nothing and
//                  the comparison reads alleles, not expressed values. Each gap is divided by that trait's range in `mutation.bounds`, and the
//                  eight are averaged: 0 for identical bots, at most 1. Only + - / abs min, so it is bit-exact. A bot without alleles counts as
//                  carrying its trait twice.
// compatible       the distance is at most `speciation.maxDistance`. Strict: no last resort, no exception.
// speciesClusters  (observation only, never stored or hashed) groups the given bots by the compatible-with-a-chain-member relation (union-find over
//                  every pair within maxDistance, O(n^2)); a group of at least `minClusterSize` is a species. Returns the count, the share of the
//                  bots in the largest group, and for every bot of a species the lowest member id (its stable group name).
// This file imports only traits (the trait list) and types.

import { TRAIT_NAMES } from './traits.ts'
import type { Bot, Tuning } from './types.ts'

/** Throws when the speciation numbers cannot work, or when the rule is on while diploid genes are off (there would be nothing to compare). */
export function checkSpeciation(tuning: Pick<Tuning, 'speciation' | 'diploid'>): void {
  const s = tuning.speciation
  if (typeof s.enabled !== 'boolean') throw new RangeError(`speciation.enabled must be true or false, received ${String(s.enabled)}`)
  if (!(Number.isFinite(s.maxDistance) && s.maxDistance >= 0 && s.maxDistance <= 1)) throw new RangeError(`speciation.maxDistance must be a number from 0 to 1, received ${s.maxDistance}`)
  if (!(Number.isInteger(s.minClusterSize) && s.minClusterSize >= 1)) throw new RangeError(`speciation.minClusterSize must be a whole number from 1, received ${s.minClusterSize}`)
  if (s.enabled && !tuning.diploid.enabled) throw new RangeError('speciation needs diploid genes: turn diploid.enabled on (or speciation off)')
}

type Pair = readonly [number, number]

function pairOf(bot: Pick<Bot, 'traits' | 'alleles'>, name: (typeof TRAIT_NAMES)[number]): Pair {
  return bot.alleles !== undefined ? bot.alleles[name] : [bot.traits[name], bot.traits[name]]
}

/** Distance between two bots' genes: 0 (identical) to 1 (every trait at opposite ends of its bounds). Symmetric. */
export function geneticDistance(a: Pick<Bot, 'traits' | 'alleles'>, b: Pick<Bot, 'traits' | 'alleles'>, tuning: Pick<Tuning, 'mutation'>): number {
  let sum = 0
  for (const name of TRAIT_NAMES) {
    const [a0, a1] = pairOf(a, name)
    const [b0, b1] = pairOf(b, name)
    const straight = (Math.abs(a0 - b0) + Math.abs(a1 - b1)) / 2
    const crossed = (Math.abs(a0 - b1) + Math.abs(a1 - b0)) / 2
    const { min, max } = tuning.mutation.bounds[name]
    sum += Math.min(straight, crossed) / (max - min)
  }
  return sum / TRAIT_NAMES.length
}

/** Whether two bots may breed: their genetic distance is at most `speciation.maxDistance`. Always true with the rule off. */
export function compatible(a: Pick<Bot, 'traits' | 'alleles'>, b: Pick<Bot, 'traits' | 'alleles'>, tuning: Pick<Tuning, 'speciation' | 'mutation'>): boolean {
  if (!tuning.speciation.enabled) return true
  return geneticDistance(a, b, tuning) <= tuning.speciation.maxDistance
}

export type SpeciesClusters = {
  /** Groups of at least `minClusterSize` bots. */
  count: number
  /** Share (0 to 1) of the given bots in the largest group; 0 with no bots. */
  largestShare: number
  /** Bot id to the lowest member id of its group, for the bots in a counted group only. */
  groupOf: Map<number, number>
  /** Bot id to the size of its group, same bots as `groupOf`. */
  sizeOf: Map<number, number>
}

/** Splits the bots into breeding groups (see the header). Observation only: call it from the harness or the UI, never from the tick. */
export function speciesClusters(bots: readonly Bot[], tuning: Pick<Tuning, 'speciation' | 'mutation'>): SpeciesClusters {
  const n = bots.length
  const parent = new Array<number>(n)
  for (let i = 0; i < n; i += 1) parent[i] = i
  const find = (i: number): number => {
    let root = i
    while (parent[root] !== root) root = parent[root]!
    while (parent[i] !== root) {
      const next = parent[i]!
      parent[i] = root
      i = next
    }
    return root
  }
  const limit = tuning.speciation.maxDistance
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const ri = find(i)
      const rj = find(j)
      if (ri === rj) continue
      if (geneticDistance(bots[i]!, bots[j]!, tuning) <= limit) parent[ri] = rj
    }
  }
  const members = new Map<number, Bot[]>()
  for (let i = 0; i < n; i += 1) {
    const root = find(i)
    const list = members.get(root)
    if (list === undefined) members.set(root, [bots[i]!])
    else list.push(bots[i]!)
  }
  const groupOf = new Map<number, number>()
  const sizeOf = new Map<number, number>()
  let count = 0
  let largest = 0
  for (const list of members.values()) {
    if (list.length < tuning.speciation.minClusterSize) continue
    count += 1
    if (list.length > largest) largest = list.length
    let lowest = list[0]!.id
    for (const bot of list) if (bot.id < lowest) lowest = bot.id
    for (const bot of list) {
      groupOf.set(bot.id, lowest)
      sizeOf.set(bot.id, list.length)
    }
  }
  return { count, largestShare: n === 0 ? 0 : largest / n, groupOf, sizeOf }
}
