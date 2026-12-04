// Local prey (LP1, `Tuning.predator.localPrey`, off; acts only with ecology and the prey rule on, and only in a world made with all three, whose
// `ecology.local` holds `left` and `blocked`). Density is the number of bots within `radius` of a point (squared distance, boundary counts as inside, no draws).
// Cubs settle and newcomers take dens only where `cubMin` bots are near; a predator on thin ground (under `thinBelow` near its home) for `thinAfter` ticks leaves.
// The rules themselves run in predators.ts; this file holds the check, the switch test and the count, and imports only types.

import type { Bot, Tuning, World } from './types.ts'

/** Throws when the local prey numbers cannot work: `radius` above 0, `cubMin` and `thinBelow` whole numbers from 0 (`thinBelow` at most `cubMin`), `thinAfter` and `checkEvery` whole numbers from 1. */
export function checkLocalPrey(lp: Tuning['predator']['localPrey']): void {
  if (typeof lp.enabled !== 'boolean') throw new RangeError(`predator.localPrey.enabled must be true or false, received ${String(lp.enabled)}`)
  if (!(Number.isFinite(lp.radius) && lp.radius > 0)) throw new RangeError(`predator.localPrey.radius must be a number above 0, received ${lp.radius}`)
  if (!(Number.isInteger(lp.cubMin) && lp.cubMin >= 0)) throw new RangeError(`predator.localPrey.cubMin must be a whole number from 0, received ${lp.cubMin}`)
  if (!(Number.isInteger(lp.thinBelow) && lp.thinBelow >= 0 && lp.thinBelow <= lp.cubMin)) {
    throw new RangeError(`predator.localPrey.thinBelow must be a whole number from 0 to cubMin (${lp.cubMin}), received ${lp.thinBelow}`)
  }
  if (!(Number.isInteger(lp.thinAfter) && lp.thinAfter >= 1)) throw new RangeError(`predator.localPrey.thinAfter must be a whole number from 1, received ${lp.thinAfter}`)
  if (!(Number.isInteger(lp.checkEvery) && lp.checkEvery >= 1)) throw new RangeError(`predator.localPrey.checkEvery must be a whole number from 1, received ${lp.checkEvery}`)
}

/** True when this world applies the local prey rule: it is on, ecology and the prey rule are on, and the world was made with all three. */
export function localPreyOn(world: Pick<World, 'ecology'>, tuning: Pick<Tuning, 'predator'>): boolean {
  const { ecology, prey, localPrey } = tuning.predator
  return localPrey.enabled && ecology.enabled && prey.enabled && world.ecology?.local !== undefined
}

/** Bots within `radius` of (x, y); a bot exactly `radius` away counts. */
export function preyNear(bots: readonly Pick<Bot, 'x' | 'y'>[], x: number, y: number, radius: number): number {
  const r2 = radius * radius
  let n = 0
  for (const bot of bots) {
    const dx = bot.x - x
    const dy = bot.y - y
    if (dx * dx + dy * dy <= r2) n += 1
  }
  return n
}
