// Player commands. `checkCommand` says whether a command would be accepted
// (the UI uses it to preview a placement); `applyCommand` checks it, changes
// the world, records `{ tick, cmd }` in `World.commands` and logs a `command`
// event (a scenario script's events are applied with `record` false, so they are not in the list: scenario.ts). A rejected command changes nothing and is not recorded, so replaying
// the recorded list always reproduces the run.
//
// Ruins are made by the sim when a bot dies, so the player cannot place them
// (they can remove one). Ruins, meteor craters and predators do not count toward `player.maxNodes`;
// predators have their own cap, `predator.maxCount` (M21a). With predator ecology on (E1) a placed predator gets a life and a den,
// and removing one removes its den (unless another predator is homed there).
// `triggerEvent` starts a world event (drought, bounty, plague, meteor); the rules
// are in worldEvents.ts.
//
// A command is applied between two ticks: at world.tick = T, after step T and
// before step T+1. Placed nodes use the numbers for their kind from
// `rules.nodeDefs`. A placed bot gets the default traits, full health and a
// heading drawn from the `world` stream (never `ai`, so a placement does not
// shift the random draws bots make while wandering). It also gets a lineage record (no parent, born now).
// A placed bot takes whichever sex there are fewer of among the living bots (a tie gives female; no draw),
// so the command itself carries no sex.

import { homozygous } from './diploid.ts'
import { hypot } from './exactMath.ts'
import { addRecord } from './lineage.ts'
import { claimHome } from './territory.ts'
import { nextFloat } from './rng.ts'
import type { Command, Rules, World } from './types.ts'
import { goldenHue } from './genes.ts'
import { addDen, releaseDen, startLife } from './predators.ts'
import { predatorAutoSex, sexesOn, startSex } from './predatorSexes.ts'
import { DEFAULT_PREDATOR_TRAITS, startTraits, traitsOn } from './predatorTraits.ts'
import { autoSex, makeBot, makeNode, placedNodeCount, pushEvent } from './world.ts'
import { checkEvent, startEvent } from './worldEvents.ts'
import type { CheckableWorld } from './worldEvents.ts'

export type CommandResult = { ok: true; id: number } | { ok: false; reason: string }

function insideMap(world: Pick<World, 'width' | 'height'>, x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= world.width && y <= world.height
}

/** null when the command would be accepted, otherwise a short reason a player can read. */
export function checkCommand(world: CheckableWorld, rules: Rules, cmd: Command): string | null {
  const { tuning } = rules
  switch (cmd.type) {
    case 'placeNode': {
      if (!insideMap(world, cmd.x, cmd.y)) return 'That spot is outside the map.'
      if (cmd.sex !== undefined) {
        if (cmd.kind !== 'predator') return 'Only a predator can have a sex.'
        if (cmd.sex !== 'female' && cmd.sex !== 'male') return 'The sex must be female or male.'
      }
      if (cmd.kind === 'ruin') return 'Ruins are left by dead bots. They cannot be placed.'
      if (cmd.kind === 'danger') return 'Danger zones were replaced by predators.'
      if (cmd.kind === 'rough') {
        if (!tuning.terrain.enabled) return 'Rough ground is switched off.'
        let rough = 0
        for (const node of world.nodes) {
          if (node.kind === 'rough') rough += 1
        }
        if (rough >= tuning.terrain.maxCount) return `Too much rough ground (${tuning.terrain.maxCount}).`
        if (placedNodeCount(world) >= tuning.player.maxNodes) return `The map is full (${tuning.player.maxNodes} nodes).`
      } else if (cmd.kind === 'predator') {
        let predators = 0
        for (const node of world.nodes) {
          if (node.kind === 'predator') predators += 1
        }
        if (predators >= tuning.predator.maxCount) return `Too many predators (${tuning.predator.maxCount}).`
      } else if (placedNodeCount(world) >= tuning.player.maxNodes) {
        return `The map is full (${tuning.player.maxNodes} nodes).`
      }
      for (const node of world.nodes) {
        if (node.kind === cmd.kind && hypot(node.x - cmd.x, node.y - cmd.y) < tuning.player.minNodeGap) {
          return `Too close to another ${cmd.kind} node.`
        }
      }
      return null
    }
    case 'removeNode':
      return world.nodes.some((node) => node.id === cmd.id) ? null : 'There is no such node.'
    case 'placeBot':
      if (!insideMap(world, cmd.x, cmd.y)) return 'That spot is outside the map.'
      if (cmd.sex !== undefined && cmd.sex !== 'female' && cmd.sex !== 'male') return 'The sex must be female or male.'
      if (world.bots.length >= tuning.population.cap) {
        return `The population cap (${tuning.population.cap}) is reached.`
      }
      return null
    case 'triggerEvent':
      return checkEvent(world, rules, cmd)
  }
}

/** `record` is false only for a scenario script's events (scenario.ts): the sim re-creates them from the preset, so they stay out of `World.commands`. */
export function applyCommand(world: World, rules: Rules, cmd: Command, record = true): CommandResult {
  const reason = checkCommand(world, rules, cmd)
  if (reason !== null) return { ok: false, reason }
  const { tuning } = rules
  let id: number
  switch (cmd.type) {
    case 'placeNode': {
      id = world.nextId
      world.nextId += 1
      const placed = makeNode(id, cmd.kind, cmd.x, cmd.y, rules.nodeDefs[cmd.kind])
      world.nodes.push(placed)
      if (cmd.kind === 'predator' && world.ecology !== undefined) {
        startLife(world, placed, tuning, 'placed', null)
        if (traitsOn(world, tuning)) startTraits(placed.hunt, DEFAULT_PREDATOR_TRAITS, 0)
        if (sexesOn(world, tuning)) startSex(placed.hunt, cmd.sex ?? predatorAutoSex(world.nodes))
        addDen(world, cmd.x, cmd.y, tuning)
      }
      pushEvent(world, tuning, {
        tick: world.tick,
        type: 'command',
        command: cmd.type,
        nodeKind: cmd.kind,
        nodeId: id,
        x: cmd.x,
        y: cmd.y,
      })
      break
    }
    case 'removeNode': {
      const index = world.nodes.findIndex((node) => node.id === cmd.id)
      const [removed] = world.nodes.splice(index, 1)
      id = cmd.id
      if (removed?.kind === 'predator' && removed.hunt !== null && world.ecology !== undefined) {
        // Its den goes with it, unless another predator is still homed there.
        releaseDen(world, removed, tuning)
        world.ecology.stats.removed += 1
      }
      pushEvent(world, tuning, {
        tick: world.tick,
        type: 'command',
        command: cmd.type,
        nodeKind: removed?.kind,
        nodeId: id,
        x: removed?.x ?? 0,
        y: removed?.y ?? 0,
      })
      break
    }
    case 'placeBot': {
      id = world.nextId
      world.nextId += 1
      const heading = nextFloat(world.rng.world) * Math.PI * 2
      // New ids are the largest so far, so pushing keeps `bots` in ascending id order.
      const bot = makeBot(id, cmd.x, cmd.y, heading, rules, cmd.sex ?? autoSex(world.bots), goldenHue(id))
      if (world.resistance !== undefined) bot.resist = 1
      if (world.diploid !== undefined) bot.alleles = homozygous(bot.traits)
      claimHome(bot, tuning)
      world.bots.push(bot)
      addRecord(world, id, null, null, bot.sex, bot.generation, bot.traits, bot.hue)
      pushEvent(world, tuning, {
        tick: world.tick,
        type: 'command',
        command: cmd.type,
        botId: id,
        x: cmd.x,
        y: cmd.y,
      })
      break
    }
    case 'triggerEvent':
      id = startEvent(world, rules, cmd)
      break
  }
  if (record) world.commands.push({ tick: world.tick, cmd: { ...cmd } })
  return { ok: true, id }
}
