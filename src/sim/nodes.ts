// How nodes act on bots and on themselves. Resources are eaten down and regrow
// by `regen` per tick up to `capacity`; ruins are eaten the same way (`eat`)
// but never regrow (they decay, see ruins.ts). A water node is a permanent
// spring: `drink` raises a bot's thirst and takes nothing from the node. Danger nodes hurt and shelter
// nodes heal everything standing inside their radius; `exposureAt` adds up
// what one spot receives from the real nodes (not from any bot's memory), and
// from any plague zone covering it (a world event, see worldEvents.ts). A drought
// or bounty scales how fast resources regrow (`regrowthMultiplier`, events only); the season (seasons.ts, S1) scales it too,
// and `regrow` multiplies the two. A predator (M21a) bites a bot outside
// every shelter that stands within `predator.biteRange` of its centre while it is not resting; pass the
// tuning to `exposureAt` to count it (without, predators are ignored). With predator ecology on (E1) only a hungry one bites.
// `step` passes `exposureAt` a node index (spatial.ts) so that only the nodes near the spot are looked at, with the same
// tests in the same order.
// Toxic food (T1, poison.ts): `eat` returns the health dose of the bite (take x the node's `toxin`, 0 for a clean node), counts the units in
// `eaten.toxic` and makes the bot remember the node as toxic; the energy gained is the same as for clean food.

import { hypot } from './exactMath.ts'
import { isHungry } from './predators.ts'
import { learnToxic } from './poison.ts'
import { seasonAt } from './seasons.ts'
import { nodesNear } from './spatial.ts'
import type { NodeIndex } from './spatial.ts'
import type { Bot, Tuning, World, WorldNode } from './types.ts'

/** What one spot on the map does to a bot this tick. */
export type Exposure = {
  /** Total health damage from danger nodes covering the spot. */
  damage: number
  /** Total health damage from active plague events covering the spot (kept apart so a death can be told apart). */
  plague: number
  /** Total bite damage from predators in biting range (0 inside a shelter; kept apart so a death can be told apart). */
  predator: number
  /** The predator that gets the credit for a kill: the lowest id among those biting, or null. */
  predatorId: number | null
  /** Total health healed by shelter nodes covering the spot. */
  heal: number
  /** Energy-loss multiplier: the lowest `drainMult` of any covering shelter, else 1. */
  drainMult: number
  /** Nearest covering shelter, or null when the spot is not in one. */
  shelterId: number | null
}

export function exposureAt(world: World, x: number, y: number, tuning: Pick<Tuning, 'predator'> | null = null, index?: NodeIndex): Exposure {
  const exposure: Exposure = { damage: 0, plague: 0, predator: 0, predatorId: null, heal: 0, drainMult: 1, shelterId: null }
  let shelterDistance = Infinity
  const biters: WorldNode[] = []
  // A node counts only within its radius, a predator only within the bite range.
  const candidates =
    index === undefined ? world.nodes : nodesNear(index, x, y, Math.max(index.maxRadius, tuning?.predator.biteRange ?? 0) + 1)
  for (const node of candidates) {
    if (node.kind === 'predator') {
      const hunt = node.hunt
      if (tuning !== null && hunt !== null && world.tick > hunt.restUntil && isHungry(hunt, tuning) && hypot(x - node.x, y - node.y) <= tuning.predator.biteRange) {
        biters.push(node)
      }
      continue
    }
    if (node.kind !== 'danger' && node.kind !== 'shelter') continue
    const d = hypot(x - node.x, y - node.y)
    if (d > node.radius) continue
    if (node.kind === 'danger') {
      exposure.damage += node.damage
    } else {
      exposure.heal += node.heal
      exposure.drainMult = Math.min(exposure.drainMult, node.drainMult)
      if (d < shelterDistance) {
        shelterDistance = d
        exposure.shelterId = node.id
      }
    }
  }
  if (exposure.shelterId === null) {
    // Nodes are in ascending id order, so the first biter has the lowest id.
    for (const node of biters) {
      exposure.predator += node.damage
      if (exposure.predatorId === null) exposure.predatorId = node.id
    }
  }
  for (const event of world.events) {
    if (event.kind === 'plague' && hypot(x - event.x, y - event.y) <= event.radius) exposure.plague += event.magnitude
  }
  return exposure
}

/**
 * The bot takes food from a resource or ruin it stands in, up to `eatRate` and up to its room for
 * energy. An emptied resource stays and regrows; an emptied ruin is removed at the end of the tick.
 * Returns the poison dose of the bite: take x `node.toxin`, or 0 for a clean node or when nothing was taken.
 */
export function eat(world: World, bot: Bot, node: WorldNode, tuning: Tuning): number {
  const t = tuning.bot
  const room = (t.maxEnergy - bot.energy) / t.energyPerUnit
  const take = Math.min(t.eatRate, node.amount, room)
  if (take <= 0) return 0
  node.amount = Math.max(0, node.amount - take)
  bot.energy = Math.min(t.maxEnergy, bot.energy + take * t.energyPerUnit)
  world.eaten[node.kind === 'ruin' ? 'ruin' : 'resource'] += take
  if (node.toxin === undefined) return 0
  world.eaten.toxic = (world.eaten.toxic ?? 0) + take
  learnToxic(bot, node.id)
  return take * node.toxin
}

/** The bot drinks `drinkRate` at a water node it stands in (up to full). The spring is not used up. */
export function drink(bot: Bot, tuning: Tuning): void {
  const t = tuning.bot
  bot.thirst = Math.min(t.maxThirst, bot.thirst + t.drinkRate)
}

/** Regrowth is multiplied by every drought and bounty in progress (both at once multiply). 1 when there are none. */
export function regrowthMultiplier(world: World): number {
  let mult = 1
  for (const event of world.events) {
    if (event.kind === 'drought' || event.kind === 'bounty') mult *= event.magnitude
  }
  return mult
}

/** Resources regrow by `regen` x the events multiplier x the season multiplier (exactly 1 while seasons are off). */
export function regrow(world: World, tuning: Pick<Tuning, 'seasons'>): void {
  const mult = regrowthMultiplier(world) * seasonAt(world.tick, tuning).multiplier
  // Blight (B1): resource nodes inside a blight disc do not regrow and lose its drain. The list exists only while an event runs,
  // and a node outside every blight runs the same expression as before, so event-free runs are bit-identical.
  const blights = world.events.length > 0 ? world.events.filter((event) => event.kind === 'blight') : []
  for (const node of world.nodes) {
    if (node.kind !== 'resource') continue
    let drain = 0
    let blighted = false
    for (const event of blights) {
      if (hypot(node.x - event.x, node.y - event.y) <= event.radius) {
        blighted = true
        drain += event.magnitude
      }
    }
    if (blighted) node.amount = Math.max(0, node.amount - drain)
    else node.amount = Math.min(node.capacity, node.amount + node.regen * mult)
  }
}
