// One tick of the world. First the tick counter goes up and the predators move (predators.ts, M21a; one `predator`
// draw each, none when there are none). Then bots act in id order, and each bot goes through the
// same phases: perceive -> memory -> decide -> act -> metabolise -> death check
// (then, if it lived, a reproduction check: fertility, M16). Bots never read each other, with one
// exception: a parent and its own child share what they remember (family.ts, M10), and two bots
// can mate (M17, below: a ready male senses ready females and walks to one waiting in a shelter). Otherwise they only share nodes, so the order
// matters only when two bots reach the same food in one tick (the lower id eats first).
//
// Reproduction (reproduction.ts): with `sex.enabled` the loop only collects the survivors that
// end their turn ready to breed (id order; a female must be in a shelter, a male only near her); after the loop, once dead bots are
// removed, `pairMates` pairs females with males and the children are spawned. With sex off each
// ready bot breeds alone inside the loop, as before M17.
//
// After the loop, in this order: dead bots are removed, (sexual mode: mates are paired,) children are added, the lineage store is
// pruned if it holds more than `lineage.maxRecords` records (lineage.ts), each dead bot leaves a ruin (in id order), resources regrow, ruins decay and
// the emptied ones are removed, world events and meteor craters whose time is up are
// removed (logging each), then predator ecology runs (predators.ts, E1: ageing, starvation, leaving under the P1 prey rule, cubs, dens; nothing while it is off), then family knowledge is shared (a living parent and child close
// together swap memory on every `family.shareEvery`-th tick), then a stats row is recorded every
// `stats.sampleEvery` ticks. A plague hurts inside the bot loop (metabolise); a drought or
// bounty acts in the regrow phase (the season multiplies it too, seasons.ts, off by default); both are still in force on their last tick. A ruin made this tick is already decaying by its
// end, and a ruin eaten empty this tick is gone before the next one; a bot
// that was heading for it simply finds the node missing and wanders.
//
// The phases live in perception.ts, brain.ts, movement.ts, metabolism.ts,
// reproduction.ts, ruins.ts, nodes.ts, worldEvents.ts, family.ts and lineage.ts. `step` changes the world it is
// given. Random draws: the `ai` stream (one per wandering bot per tick), the `predator` stream (one per predator per tick, plus two per territory try when predator ecology is on and a cub is attempted) and
// the `birth` stream (nineteen per asexual child, twenty-eight per sexual one). Ruins, family sharing and lineage records draw nothing.
// Rough ground (R1, terrain.ts): with it on, one list of rough nodes is built per tick and passed to `movePredators` and `act`, which shorten
// a step that starts inside one; no draws, and nothing changes with terrain off.
// Toxic food (T1, poison.ts): `act` reports the poison dose of the bite a bot took (`intake`, reset before each bot), which `metabolise` and
// `deathCause` then count with the other health damage; a poison death adds to `deathsByCause.poison`. Nothing changes with poison off.
// Disease (D1, disease.ts): a sick bot's `sickDrain` is counted the same way (cause 'disease'); `spreadDisease` runs last, after the family
// sharing, and returns at once until the player has started an outbreak. No draws.
// Scenario script (scenario.ts): `applyScript` is the last statement of `step`, after the stats row, so a scripted event at tick T starts after step T and before any player command at T (as a command would). It returns at once for a world with no script. No draws of its own.
// Culture (C1, culture.ts): `teachElders` runs right after the family sharing (before `spreadDisease`) and returns at once with culture off. No draws.

import { decide } from './brain.ts'
import { sickDamage, spreadDisease } from './disease.ts'
import { buildMateIndex } from './mating.ts'
import { teachElders } from './culture.ts'
import { shareFamilyKnowledge } from './family.ts'
import { pruneLineage, recordDeath } from './lineage.ts'
import { deathCause, metabolise } from './metabolism.ts'
import { act } from './movement.ts'
import { exposureAt, regrow } from './nodes.ts'
import { perceive, remember } from './perception.ts'
import { creditKill, movePredators, predatorLife } from './predators.ts'
import { conceive, meetsReproductionNeeds, pairMates, spawnChildren } from './reproduction.ts'
import type { Conception } from './reproduction.ts'
import { decayRuins, leaveRuin } from './ruins.ts'
import { buildNodeIndex } from './spatial.ts'
import { roughNodes } from './terrain.ts'
import type { Bot, Rules, World, WorldNode } from './types.ts'
import { applyScript } from './scenario.ts'
import { pushEvent, takeSample } from './world.ts'
import { expireEvents } from './worldEvents.ts'

export function step(world: World, rules: Rules): void {
  const { tuning } = rules
  world.tick += 1
  // Rough ground (R1): one list per tick for every mover; null with terrain off, so no step is ever multiplied.
  const rough = tuning.terrain.enabled ? roughNodes(world) : null
  movePredators(world, rules, rough)
  // Built after the predators have moved: no node moves again before the bot loop ends (spatial.ts). A speed-up only.
  const nodeIndex = buildNodeIndex(world.nodes)

  const live = new Set<number>()
  const nodesById = new Map<number, WorldNode>()
  for (const node of world.nodes) {
    live.add(node.id)
    nodesById.set(node.id, node)
  }

  const dead = new Set<number>()
  const fallen: Bot[] = []
  const conceptions: Conception[] = []
  const ready: Bot[] = []
  const sexual = tuning.sex.enabled
  const intake = { poison: 0 }
  // Ready females as the tick starts, for the males that look for one (mating.ts).
  const mates = sexual ? buildMateIndex(world.bots, tuning) : null
  for (const bot of world.bots) {
    const sensed = perceive(world, bot, tuning, nodeIndex)
    remember(world, bot, sensed, tuning, live)
    decide(world, bot, tuning, mates)
    intake.poison = 0
    const moved = act(world, bot, rules, nodesById, intake, rough)
    const exposure = exposureAt(world, bot.x, bot.y, tuning, nodeIndex)
    // Disease (D1): a sick bot's drain is one more health damage, counted like the poison dose (0 for everyone with no illness key).
    const sickness = bot.illness === undefined ? 0 : sickDamage(bot, tuning, world.resistance)
    metabolise(bot, moved, exposure, tuning, intake.poison, sickness)
    const cause = deathCause(bot, exposure, intake.poison, sickness)
    if (cause !== null) {
      dead.add(bot.id)
      fallen.push(bot)
      world.deathsByCause[cause] = (world.deathsByCause[cause] ?? 0) + 1
      recordDeath(world, bot.id, cause)
      if (cause === 'predator' && exposure.predatorId !== null) creditKill(world, exposure.predatorId, world.tick, tuning)
      pushEvent(world, tuning, { tick: world.tick, type: 'death', botId: bot.id, cause, x: bot.x, y: bot.y })
      continue
    }
    if (sexual) {
      // A female must stand in a shelter; a male only has to be near her (he walks to her).
      if ((exposure.shelterId !== null || bot.sex === 'male') && meetsReproductionNeeds(bot, tuning)) ready.push(bot)
      continue
    }
    // Count the bots that will be alive after this loop, so the cap is never passed.
    const hasRoom = world.bots.length - dead.size + conceptions.length < tuning.population.cap
    const conception = conceive(bot, exposure.shelterId !== null, hasRoom, tuning)
    if (conception !== null) conceptions.push(conception)
  }
  if (dead.size > 0) world.bots = world.bots.filter((bot) => !dead.has(bot.id))
  if (sexual) conceptions.push(...pairMates(ready, tuning.population.cap - world.bots.length, tuning))
  spawnChildren(world, conceptions, tuning)
  pruneLineage(world, tuning)
  for (const bot of fallen) leaveRuin(world, bot, rules)

  regrow(world, tuning)
  decayRuins(world, tuning)
  expireEvents(world, tuning)
  predatorLife(world, rules)
  shareFamilyKnowledge(world, tuning)
  teachElders(world, tuning)
  spreadDisease(world, tuning)

  if (world.tick % tuning.stats.sampleEvery === 0) {
    world.samples.push(takeSample(world))
    if (world.samples.length > tuning.stats.maxSamples) {
      world.samples.splice(0, world.samples.length - tuning.stats.maxSamples)
    }
  }
  applyScript(world, rules)
}
