// Map sizes a new world may pick. `standard` is the shipped 120 x 80 map and changes nothing at all: the very same preset
// and rules objects come back, so hashes and save text are unchanged. A bigger size lays the preset out as k x k tiles of
// itself (fixed nodes, bots and rough discs copied per tile, scattered counts and founders times k^2), so the Eden
// densities hold, scales the map-wide absolute limits and the number of toxic food nodes by k^2, and divides `predator.prey.leaveAfter` by k^2 (and Huge alone sets `predator.prey.perPredator` to 20). Radii, ranges, `events.maxActive` / `maxCraters`,
// `population.cap` and `predator.sexes.mateRange` stay. Scenarios (presets with a script) are standard only.
//
// A saved world stores only the size id, so changing any number here changes the hashes of saved bigger worlds: bump
// SIM_VERSION (version.ts) then.

import type { MapSizeId, Preset, Rules, WorldFeature } from '../sim/types.ts'
import { featureRules, presetWithFeatures } from './features.ts'

export type { MapSizeId } from '../sim/types.ts'

export type SizeInfo = {
  id: MapSizeId
  label: string
  /** Tiles of the standard layout per side. */
  k: number
  width: number
  height: number
  /** True once the size passed both balance bars (20,000 ticks and the 60,000-tick caution bar, judged against standard). */
  tested: boolean
  /**
   * Roughly the fastest the sim runs a bigger map, in ticks per second (`--bench` on a desktop i7 in normal use, about what the running
   * app reached), with the word the picker uses for it; absent for the standard map.
   */
  speed?: { word: 'slower' | 'slow'; ticksPerSecond: number }
  /** `predator.prey.perPredator` for this size when it is not the shipped number: Huge has one predator per 20 bots, not 16. */
  preyPerPredator?: number
}

/** Every size, smallest first. */
export const SIZES: readonly SizeInfo[] = [
  { id: 'standard', label: 'Standard', k: 1, width: 120, height: 80, tested: true },
  { id: 'large', label: 'Large', k: 2, width: 240, height: 160, tested: true, speed: { word: 'slower', ticksPerSecond: 500 } },
  { id: 'huge', label: 'Huge', k: 3, width: 360, height: 240, tested: true, speed: { word: 'slow', ticksPerSecond: 200 }, preyPerPredator: 20 },
]

export function isMapSizeId(value: unknown): value is MapSizeId {
  return SIZES.some((size) => size.id === value)
}

export function findSize(id: MapSizeId): SizeInfo {
  const found = SIZES.find((size) => size.id === id)
  if (found === undefined) throw new Error(`unknown map size ${String(id)}`)
  return found
}

/** Whether a world of this preset may have this size: a scenario (a preset with a script) is standard only. */
export function sizeAllowed(preset: Preset, size: MapSizeId): boolean {
  return size === 'standard' || preset.script === undefined || preset.script.length === 0
}

/** The preset laid out on a map of this size: the same object for standard; throws for a scenario on a bigger one. */
export function presetForSize(preset: Preset, size: MapSizeId): Preset {
  if (size === 'standard') return preset
  if (!sizeAllowed(preset, size)) {
    throw new Error(`The ${preset.label} scenario uses the standard map.`)
  }
  const { k } = findSize(size)
  const area = k * k
  // Row-major: j (down) outer, i (across) inner.
  const tile = <T extends { x: number; y: number }>(items: readonly T[]): T[] => {
    const out: T[] = []
    for (let j = 0; j < k; j += 1) {
      for (let i = 0; i < k; i += 1) {
        for (const item of items) out.push({ ...item, x: item.x + i * preset.width, y: item.y + j * preset.height })
      }
    }
    return out
  }
  const sized: Preset = {
    ...preset,
    width: preset.width * k,
    height: preset.height * k,
    nodes: tile(preset.nodes),
    scatter: preset.scatter.map((group) => ({ ...group, count: group.count * area })),
    bots: tile(preset.bots),
    scatterBots: preset.scatterBots * area,
  }
  if (preset.terrain !== undefined) sized.terrain = tile(preset.terrain)
  return sized
}

/** The rules for a map of this size: the same object for standard, else a copy with the map-wide limits times k^2. */
export function rulesForSize(rules: Rules, size: MapSizeId): Rules {
  if (size === 'standard') return rules
  const { k, preyPerPredator } = findSize(size)
  const area = k * k
  const copy = structuredClone(rules)
  const { tuning } = copy
  tuning.predator.maxCount *= area
  tuning.player.maxNodes *= area
  tuning.ruin.maxCount *= area
  tuning.terrain.maxCount *= area
  tuning.lineage.maxRecords *= area
  tuning.lineage.pruneTo *= area
  tuning.logCap *= area
  tuning.poison.toxicCount *= area
  // One surplus predator leaves per `leaveAfter` ticks on the whole map, so a bigger map shortens the wait to keep the rate per area.
  tuning.predator.prey.leaveAfter = Math.max(1, Math.round(tuning.predator.prey.leaveAfter / area))
  // Huge only: with the shipped 16 bots per predator the larger population selects less for caution than Standard does (Huge median 0.380
  // against 0.405); one predator per 20 bots passed the bar (GAME_DESIGN changelog, 2026-12-02).
  if (preyPerPredator !== undefined) tuning.predator.prey.perPredator = preyPerPredator
  return copy
}

const memo = new Map<string, Rules>()

/** The shipped rules with the features on, sized; built once per combination (`featureRules` itself for standard). */
export function runRules(features: readonly WorldFeature[], size: MapSizeId): Rules {
  if (size === 'standard') return featureRules(features)
  const key = `${size}:${features.join(',')}`
  let made = memo.get(key)
  if (made === undefined) {
    made = rulesForSize(featureRules(features), size)
    memo.set(key, made)
  }
  return made
}

/** The preset a world with these features and this size starts from. Features first, so the rough belt is tiled too. */
export function runPreset(preset: Preset, features: readonly WorldFeature[], size: MapSizeId): Preset {
  return presetForSize(presetWithFeatures(preset, features), size)
}
