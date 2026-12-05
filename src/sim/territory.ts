// Home ranges (TR1, `Tuning.territory`, off): with it on every bot keeps a fixed home point, its birthplace (a founder's start point, a placed bot's
// point, a child's spawn point). Homes never move. The rule touches only the `wander` intent and bots never sense each other, so there is no contact,
// no sharing and no tribe: it is a pull of a random walk toward a fixed place. It draws nothing: the wander step still takes its one `ai` draw.
//
// claimHome         sets bot.home to the bot's current point when the rule is on; does nothing with it off (the key stays absent).
// homeHeading       the heading a wandering bot takes: unchanged within `homeRadius` of home; beyond it the heading turns toward home by at most `pull`
//                   radians (the angle to home minus the heading, wrapped into -pi..pi, clamped to +-pull). Never changes the speed.
// homeGeneCorrelation  (observation only, never stored or hashed) the Pearson r over every pair of living bots of the pair's difference in home distance
//                   ("how far apart their homes are") against geneticDistance (species.ts), O(n^2). Positive means neighbours by birth are alike in genes.
//                   null with the rule off, fewer than 3 bots with homes, or no spread in either variable.
// This file imports only exactMath, species (the gene distance) and types.

import { atan2 } from './exactMath.ts'
import { geneticDistance } from './species.ts'
import type { Bot, Tuning } from './types.ts'

const PI = Math.PI
const TWO_PI = PI * 2

/** Throws when the territory numbers cannot work. */
export function checkTerritory(tuning: Pick<Tuning, 'territory'>): void {
  const t = tuning.territory
  if (typeof t.enabled !== 'boolean') throw new RangeError(`territory.enabled must be true or false, received ${String(t.enabled)}`)
  if (!(Number.isFinite(t.homeRadius) && t.homeRadius >= 0)) throw new RangeError(`territory.homeRadius must be a number from 0, received ${t.homeRadius}`)
  if (!(Number.isFinite(t.pull) && t.pull >= 0 && t.pull <= PI)) throw new RangeError(`territory.pull must be a number from 0 to pi, received ${t.pull}`)
}

/** Gives the bot its home (its current point) when the rule is on. Call once, where the bot gets its place. */
export function claimHome(bot: Bot, tuning: Pick<Tuning, 'territory'>): void {
  if (tuning.territory.enabled) bot.home = { x: bot.x, y: bot.y }
}

/** Distance from the bot to its home; null without one. */
export function homeDistance(bot: Pick<Bot, 'x' | 'y' | 'home'>): number | null {
  if (bot.home === undefined) return null
  const dx = bot.home.x - bot.x
  const dy = bot.home.y - bot.y
  return Math.sqrt(dx * dx + dy * dy)
}

/** The heading a wandering bot takes: `heading` itself, or turned toward home by at most `pull` radians when farther than `homeRadius` from it. */
export function homeHeading(bot: Pick<Bot, 'x' | 'y' | 'home'>, heading: number, tuning: Pick<Tuning, 'territory'>): number {
  if (bot.home === undefined) return heading
  const dx = bot.home.x - bot.x
  const dy = bot.home.y - bot.y
  const d = Math.sqrt(dx * dx + dy * dy)
  if (!(d > tuning.territory.homeRadius)) return heading
  let diff = atan2(dy, dx) - heading
  while (diff > PI) diff -= TWO_PI
  while (diff < -PI) diff += TWO_PI
  const pull = tuning.territory.pull
  return heading + Math.min(pull, Math.max(-pull, diff))
}

/** Pearson r of the distance between two bots' homes against their genetic distance over all pairs of living bots (observation only); null when undefined. */
export function homeGeneCorrelation(bots: readonly Bot[], tuning: Pick<Tuning, 'mutation'>): number | null {
  const homed = bots.filter((b) => b.home !== undefined)
  const n = homed.length
  if (n < 3) return null
  let count = 0
  let sx = 0
  let sy = 0
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < n; i += 1) {
    const a = homed[i]!
    for (let j = i + 1; j < n; j += 1) {
      const b = homed[j]!
      const dx = a.home!.x - b.home!.x
      const dy = a.home!.y - b.home!.y
      const x = Math.sqrt(dx * dx + dy * dy)
      const y = geneticDistance(a, b, tuning)
      count += 1
      sx += x
      sy += y
      sxx += x * x
      syy += y * y
      sxy += x * y
    }
  }
  const varX = sxx - (sx * sx) / count
  const varY = syy - (sy * sy) / count
  if (!(varX > 0) || !(varY > 0)) return null
  return (sxy - (sx * sy) / count) / Math.sqrt(varX * varY)
}
