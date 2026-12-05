// Carrying out the chosen intent: one move (or one bite) per tick.
//
// Movement is greedy, with no path search. A bot steers toward its target at
// `speed` cells per tick. If the next step would end inside a remembered
// danger's radius (plus `avoidMargin`) it tries headings turned further and
// further to each side until one is safe, and stands still if none is. A step
// that moves away from a danger is always allowed, so a bot already inside the
// margin can leave. A desperate seeker (see brain.ts) skips avoidance.
//
// Seeking water works like seeking food: walk to the spring (steering around
// remembered danger unless desperate) and drink once inside its radius. Drinking
// does not move the bot, so it costs no move energy.
//
// Fleeing walks straight away from every remembered danger the bot is at or
// near. Wandering is a random walk with small turns and one `ai` draw per
// tick, taken even when avoidance changes the step, so the draw order never
// depends on where danger is. A bot that reaches the map edge turns around. With home ranges on (TR1, territory.ts) a bot on the wander intent
// farther than `homeRadius` from its home turns that heading toward it (after the draw).
//
// Steps are `speedOf(bot)` cells long: the base speed scaled by the metabolism
// trait (metabolism.ts). `act` works that out once per tick; with rough ground on (R1, terrain.ts) and the
// bot's position at the start of its step inside a rough disc, it is also times `terrain.botSpeedMult`
// (a flee step then is speed x mult x sprint, unless `terrain.fleeExempt` is on, R2b: then a flee step ignores rough ground; with `terrain.wanderOnly` on, R2c, only a wander step is slowed: every walk toward a target and every flee step keeps the full speed). With terrain off `rough` is null and nothing is multiplied.
//
// `act` returns whether the bot moved (moving costs extra energy). Its optional last argument `intake` receives the poison dose of
// the bite it took this tick (toxic food, T1); the caller resets it before each bot.

import { atan2, cos, sin } from './exactMath.ts'
import { isDesperate } from './brain.ts'
import { findBotById } from './mating.ts'
import { speedOf } from './metabolism.ts'
import { drink, eat } from './nodes.ts'
import { distance, knownDangers } from './perception.ts'
import { nextFloat } from './rng.ts'
import { onRough } from './terrain.ts'
import { homeHeading } from './territory.ts'
import type { Bot, MemoryEntry, Rules, World, WorldNode } from './types.ts'

/** Where a step along `heading` lands, kept on the map. `clamped` is true if the map edge stopped it. */
function stepAlong(world: World, bot: Bot, heading: number, length: number): { x: number; y: number; clamped: boolean } {
  const rawX = bot.x + cos(heading) * length
  const rawY = bot.y + sin(heading) * length
  const x = Math.min(world.width, Math.max(0, rawX))
  const y = Math.min(world.height, Math.max(0, rawY))
  return { x, y, clamped: x !== rawX || y !== rawY }
}

/** A step is safe if it ends outside every remembered predator or crater or does not bring the bot closer to one it is in. */
function isSafe(bot: Bot, x: number, y: number, dangers: MemoryEntry[], margin: number): boolean {
  for (const danger of dangers) {
    const after = distance(x, y, danger.x, danger.y)
    if (after >= danger.radius + margin) continue
    if (after > distance(bot.x, bot.y, danger.x, danger.y)) continue
    return false
  }
  return true
}

/**
 * Try the wanted heading, then headings turned by 1, -1, 2, -2, ... `steerStep`
 * radians, up to a half turn. Takes the first safe step. Returns false if none is.
 */
function steer(world: World, bot: Bot, heading: number, length: number, dangers: MemoryEntry[], rules: Rules): boolean {
  const { avoidMargin, steerStep } = rules.tuning.brain
  const tries = Math.ceil(Math.PI / steerStep)
  for (let i = 0; i <= 2 * tries; i += 1) {
    const turn = Math.ceil(i / 2) * steerStep * (i % 2 === 1 ? 1 : -1)
    const candidate = heading + turn
    const next = stepAlong(world, bot, candidate, length)
    if (next.x === bot.x && next.y === bot.y) continue
    if (!isSafe(bot, next.x, next.y, dangers, avoidMargin)) continue
    bot.x = next.x
    bot.y = next.y
    bot.heading = next.clamped ? candidate + Math.PI : candidate
    return true
  }
  return false
}

function walkToward(world: World, bot: Bot, tx: number, ty: number, dangers: MemoryEntry[], rules: Rules, speed: number): boolean {
  const d = distance(bot.x, bot.y, tx, ty)
  const heading = atan2(ty - bot.y, tx - bot.x)
  const length = Math.min(speed, d)
  // Aim exactly at the target while the straight step is safe, so a bot can arrive on it.
  const straight = stepAlong(world, bot, heading, length)
  if (isSafe(bot, straight.x, straight.y, dangers, rules.tuning.brain.avoidMargin)) {
    bot.x = straight.x
    bot.y = straight.y
    bot.heading = heading
    return true
  }
  return steer(world, bot, heading, speed, dangers, rules)
}

/** Walk straight away from every remembered danger the bot is at or near. */
function flee(world: World, bot: Bot, rules: Rules, speed: number): boolean {
  const { fleeMargin } = rules.tuning.brain
  let awayX = 0
  let awayY = 0
  for (const danger of knownDangers(bot)) {
    const d = distance(bot.x, bot.y, danger.x, danger.y)
    if (d - danger.radius >= fleeMargin) continue
    // Nearer to the centre pushes harder; exactly on the centre pushes along the heading.
    const weight = 1 / Math.max(d, 0.1)
    if (d < 1e-9) {
      awayX += cos(bot.heading)
      awayY += sin(bot.heading)
    } else {
      awayX += ((bot.x - danger.x) / d) * weight
      awayY += ((bot.y - danger.y) / d) * weight
    }
  }
  if (awayX === 0 && awayY === 0) return false
  const heading = atan2(awayY, awayX)
  // M22: a fleeing bot runs at `sprint` times its normal speed.
  const next = stepAlong(world, bot, heading, speed * bot.traits.sprint)
  if (next.x === bot.x && next.y === bot.y) return false
  bot.x = next.x
  bot.y = next.y
  bot.heading = heading
  return true
}

function wander(world: World, bot: Bot, dangers: MemoryEntry[], rules: Rules, speed: number): boolean {
  const t = rules.tuning.bot
  let heading = bot.heading + (nextFloat(world.rng.ai) * 2 - 1) * t.turnRate
  // Home ranges (TR1): on the wander intent only, beyond `homeRadius` from home the heading turns toward it (no draw, no speed change).
  if (bot.home !== undefined && bot.intent.kind === 'wander') heading = homeHeading(bot, heading, rules.tuning)
  if (steer(world, bot, heading, speed, dangers, rules)) return true
  bot.heading = heading + Math.PI
  return false
}

/** Does the bot move this tick? Used by the energy cost. */
export function act(world: World, bot: Bot, rules: Rules, nodesById: Map<number, WorldNode>, intake: { poison: number } | null = null, rough: readonly WorldNode[] | null = null): boolean {
  const { tuning } = rules
  const baseSpeed = speedOf(bot, tuning)
  let speed = baseSpeed
  if (rough !== null && onRough(rough, bot.x, bot.y)) speed *= tuning.terrain.botSpeedMult
  // R2c: with `terrain.wanderOnly` a bot heading somewhere (fleeing, or walking to food, water, shelter, a mate) keeps its full speed; only a wander step is slowed.
  const goSpeed = tuning.terrain.wanderOnly ? baseSpeed : speed
  bot.px = bot.x
  bot.py = bot.y
  const dangers = isDesperate(bot, tuning) ? [] : knownDangers(bot)
  const target = bot.intent.targetId === null ? undefined : nodesById.get(bot.intent.targetId)

  switch (bot.intent.kind) {
    case 'flee':
      // R2b: with `terrain.fleeExempt` a flee step keeps the full speed (rough ground slows only walking and wandering).
      if (flee(world, bot, rules, tuning.terrain.fleeExempt ? baseSpeed : goSpeed)) return true
      break
    case 'seekFood':
      if (target) {
        if (distance(bot.x, bot.y, target.x, target.y) <= target.radius) {
          const dose = eat(world, bot, target, tuning)
          if (intake !== null) intake.poison = dose
          return false
        }
        return walkToward(world, bot, target.x, target.y, dangers, rules, goSpeed)
      }
      break
    case 'seekWater':
      if (target) {
        if (distance(bot.x, bot.y, target.x, target.y) <= target.radius) {
          drink(bot, tuning)
          return false
        }
        return walkToward(world, bot, target.x, target.y, dangers, rules, goSpeed)
      }
      break
    case 'rest':
    case 'reproduce':
      if (target) {
        if (distance(bot.x, bot.y, target.x, target.y) <= target.radius * tuning.brain.settleFraction) return false
        return walkToward(world, bot, target.x, target.y, dangers, rules, goSpeed)
      }
      break
    case 'seekMate': {
      const mate = bot.intent.targetId === null ? undefined : findBotById(world.bots, bot.intent.targetId)
      if (mate !== undefined) {
        // Stop within half the mating range: close enough to pair, not stacked on her.
        if (distance(bot.x, bot.y, mate.x, mate.y) <= tuning.sex.mateRange / 2) return false
        return walkToward(world, bot, mate.x, mate.y, dangers, rules, goSpeed)
      }
      break
    }
    case 'wander':
      break
  }
  return wander(world, bot, dangers, rules, speed)
}
