// Save format (M9). A run is fully determined by its seed, preset and the commands
// the player gave, so a save holds only that plus the tick the run had reached and
// the state hash it had there. Loading replays the commands up to `tick` and
// compares the hash (a mismatch means the simulation changed since the save).
//
//   { version: 3, seed, presetId, sim, tick, hash, commands: [{ tick, cmd }, ...], features?, size? }
//
// `features` is the optional last key: the experimental world rules the run was made with, in canonical order. It is
// written only when there is at least one, so a plain save reads as before; no `SAVE_VERSION` bump, and an older build
// refuses a save that has it (unknown field).
//
// `size` is the optional key after it: the map size of a bigger world ('large' or 'huge'). A standard world writes no key,
// so its text is as before; no `SAVE_VERSION` bump, and an older build refuses a save that has it.
//
// `sim` is the simulation (rules) version that made the save (`SIM_VERSION` in content);
// the ui compares it with the current one to word a hash mismatch.
//
// Everything read from a file, a link or localStorage is untrusted. `decodeSave`
// parses with JSON.parse only (nothing is evaluated), checks every field and
// rebuilds each command from known fields in the sim's own key order (the order
// matters: `World.commands` is part of the state hash). It never throws; a
// problem comes back as a typed `SaveError` with a message a player can read.
//
// This file knows only sim types, not content. Whether the preset exists, and
// whether the replay accepts every command, is checked by the ui when it loads.
// New formats bump `SAVE_VERSION`; an older save is upgraded in `upgradeSave`. Version 3 (M21b) only retired
// the `danger` node kind from `placeNode`: a version 1 or 2 save that places one is refused (`retired-kind`),
// any other older save is the same data. A `placeBot` may carry an optional last key `sex` (the Add bot sex picker); it
// is absent for Auto, so older saves read unchanged, but a save that has it cannot be opened by an older build.
// A `placeNode` of a predator may likewise carry an optional last key `sex` (PS1, predator sexes); no `SAVE_VERSION` bump, an older build refuses such a save as a bad command.

import type { Command, EventKind, MapSizeId, NodeKind, Sex, WorldFeature } from '../sim/types.ts'

export const SAVE_VERSION = 3

/** Highest simulation version a save may claim. */
export const MAX_SIM_VERSION = 1_000_000

/** Longest save text accepted, in characters (about 5,000 commands fit). */
export const MAX_SAVE_CHARS = 1_000_000
export const MAX_COMMANDS = 5_000
/** Highest tick a save may claim (about 28 hours at 1x speed). */
export const MAX_TICK = 1_000_000
/** Coordinates beyond this are nonsense for any map; the replay checks the real map bounds. */
export const MAX_COORD = 100_000
const MAX_ID = 1_000_000_000

/** Kinds a `placeNode` command may carry (ruins are made by the sim, danger zones were retired in M21b). Kept in step with content by tests/save.test.ts. */
export const PLACEABLE_KINDS = ['resource', 'predator', 'shelter', 'water'] as const satisfies readonly NodeKind[]
export const SEXES = ['female', 'male'] as const satisfies readonly Sex[]
export const EVENT_KINDS = ['drought', 'bounty', 'plague', 'meteor', 'blight', 'outbreak'] as const satisfies readonly EventKind[]

/** The experimental world rules a save may list, in canonical order. Kept in step with content by tests/save.test.ts. */
export const FEATURE_IDS = ['poison', 'terrain', 'culture', 'predatorSexes', 'resistance', 'localPrey', 'speciation', 'territory'] as const satisfies readonly WorldFeature[]

/** The map sizes a save may name: every size but standard, which is written as no key. Kept in step with content by tests/save.test.ts. */
export const SIZE_IDS = ['large', 'huge'] as const satisfies readonly MapSizeId[]

export type SavedCommand = { tick: number; cmd: Command }

export type Save = {
  version: number
  seed: string
  presetId: string
  /** Simulation (rules) version that made the save, 1 to MAX_SIM_VERSION. */
  sim: number
  /** The tick the run had reached when saved. */
  tick: number
  /** `stateHash` of the world at `tick`: 16 lowercase hex characters. */
  hash: string
  commands: SavedCommand[]
  /** Experimental world rules the run was made with: never empty, absent for a plain world. */
  features?: WorldFeature[]
  /** The map size of a bigger world; absent for a standard one. */
  size?: (typeof SIZE_IDS)[number]
}

export type SaveErrorCode =
  | 'too-large'
  | 'not-json'
  | 'not-a-save'
  | 'unsupported-version'
  | 'newer-version'
  | 'bad-field'
  | 'too-many-commands'
  | 'bad-command'
  | 'retired-kind'
  | 'bad-order'

export type SaveError = { code: SaveErrorCode; message: string }
export type SaveResult = { ok: true; save: Save } | { ok: false; error: SaveError }

const SEED_PATTERN = /^[A-Za-z0-9-]{1,32}$/
const PRESET_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const HASH_PATTERN = /^[0-9a-f]{16}$/
const TOP_KEYS = ['version', 'seed', 'presetId', 'sim', 'tick', 'hash', 'commands', 'features', 'size']

function fail(code: SaveErrorCode, message: string): { ok: false; error: SaveError } {
  return { ok: false, error: { code, message } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTick(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_TICK
}

function isCoord(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORD
}

function onlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key))
}

function inList<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value)
}

/** Rebuilds one command from known fields only, or null when its shape is wrong. */
function readCommand(raw: unknown): Command | null {
  if (!isRecord(raw)) return null
  switch (raw.type) {
    case 'placeNode':
      if (!onlyKeys(raw, ['type', 'kind', 'x', 'y', 'sex']) || !inList(PLACEABLE_KINDS, raw.kind)) return null
      if (!isCoord(raw.x) || !isCoord(raw.y)) return null
      if (raw.sex === undefined) return { type: 'placeNode', kind: raw.kind, x: raw.x, y: raw.y }
      // A sex (PS1) belongs to a predator only.
      if (raw.kind !== 'predator' || !inList(SEXES, raw.sex)) return null
      return { type: 'placeNode', kind: raw.kind, x: raw.x, y: raw.y, sex: raw.sex }
    case 'removeNode':
      if (!onlyKeys(raw, ['type', 'id'])) return null
      if (typeof raw.id !== 'number' || !Number.isInteger(raw.id) || raw.id < 0 || raw.id > MAX_ID) return null
      return { type: 'removeNode', id: raw.id }
    case 'placeBot':
      if (!onlyKeys(raw, ['type', 'x', 'y', 'sex']) || !isCoord(raw.x) || !isCoord(raw.y)) return null
      if (raw.sex === undefined) return { type: 'placeBot', x: raw.x, y: raw.y }
      if (!inList(SEXES, raw.sex)) return null
      return { type: 'placeBot', x: raw.x, y: raw.y, sex: raw.sex }
    case 'triggerEvent': {
      if (!onlyKeys(raw, ['type', 'event', 'x', 'y']) || !inList(EVENT_KINDS, raw.event)) return null
      if (raw.x !== undefined && !isCoord(raw.x)) return null
      if (raw.y !== undefined && !isCoord(raw.y)) return null
      const cmd: Command = { type: 'triggerEvent', event: raw.event }
      if (raw.x !== undefined) cmd.x = raw.x
      if (raw.y !== undefined) cmd.y = raw.y
      return cmd
    }
    default:
      return null
  }
}

/** The feature list rebuilt from known ids, or null unless it is non-empty, each known, once and in canonical order. */
function readFeatures(raw: unknown): WorldFeature[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const out: WorldFeature[] = []
  let last = -1
  for (const item of raw as unknown[]) {
    if (!inList(FEATURE_IDS, item)) return null
    const at = FEATURE_IDS.indexOf(item)
    if (at <= last) return null
    last = at
    out.push(item)
  }
  return out
}

/** Hook for older formats. Version 1 had no `sim` field; it was made by simulation version 1. Version 2 became 3 unchanged (see `placesDanger`). */
function upgradeSave(raw: Record<string, unknown>): Record<string, unknown> {
  let out = raw
  if (out.version === 1) {
    const { version: _version, seed, presetId, ...rest } = out
    out = { version: 2, seed, presetId, sim: 1, ...rest }
  }
  if (out.version === 2) out = { ...out, version: 3 }
  return out
}

/** True when a command list places a danger zone (M21b retired them; dropping the command would shift every later node id). */
function placesDanger(commands: unknown): boolean {
  if (!Array.isArray(commands)) return false
  return commands.some((entry: unknown) => {
    if (!isRecord(entry) || !isRecord(entry.cmd)) return false
    return entry.cmd.type === 'placeNode' && entry.cmd.kind === 'danger'
  })
}

/** Checks an already parsed value. Never throws. */
export function validateSave(value: unknown): SaveResult {
  if (!isRecord(value)) return fail('not-a-save', 'This is not a Garden of Eden save.')
  const version = value.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return fail('unsupported-version', 'This save has no usable version number, so it cannot be opened.')
  }
  if (version > SAVE_VERSION) {
    return fail(
      'newer-version',
      `This save was made by a newer version of the game (save format ${version}; this one reads up to ${SAVE_VERSION}). Update the game to open it.`,
    )
  }
  const older = version < SAVE_VERSION
  const raw = upgradeSave(value)
  if (older && placesDanger(raw.commands)) {
    return fail(
      'retired-kind',
      'This save places danger zones, which this version replaced with predators. It cannot be opened.',
    )
  }
  if (!onlyKeys(raw, TOP_KEYS)) return fail('bad-field', 'This save has fields this version does not know.')
  if (typeof raw.seed !== 'string' || !SEED_PATTERN.test(raw.seed)) {
    return fail('bad-field', 'The save has an invalid seed (1 to 32 letters, digits or dashes).')
  }
  if (typeof raw.presetId !== 'string' || !PRESET_PATTERN.test(raw.presetId)) {
    return fail('bad-field', 'The save has an invalid preset name.')
  }
  if (typeof raw.sim !== 'number' || !Number.isInteger(raw.sim) || raw.sim < 1 || raw.sim > MAX_SIM_VERSION) {
    return fail('bad-field', 'The save has an invalid simulation version.')
  }
  if (!isTick(raw.tick)) {
    return fail('bad-field', `The save has an invalid tick (a whole number from 0 to ${MAX_TICK}).`)
  }
  if (typeof raw.hash !== 'string' || !HASH_PATTERN.test(raw.hash)) {
    return fail('bad-field', 'The save has an invalid state hash.')
  }
  const features = raw.features === undefined ? undefined : readFeatures(raw.features)
  if (features === null) {
    return fail('bad-field', 'The save lists experimental rules this version does not know.')
  }
  const size = raw.size
  if (size !== undefined && !inList(SIZE_IDS, size)) {
    return fail('bad-field', 'The save has a map size this version does not know.')
  }
  if (!Array.isArray(raw.commands)) return fail('bad-field', 'The save has no list of commands.')
  if (raw.commands.length > MAX_COMMANDS) {
    return fail('too-many-commands', `The save has too many commands (the limit is ${MAX_COMMANDS}).`)
  }

  const commands: SavedCommand[] = []
  let previousTick = 0
  for (let i = 0; i < raw.commands.length; i += 1) {
    const entry: unknown = raw.commands[i]
    const label = `Command ${i + 1}`
    if (!isRecord(entry) || !onlyKeys(entry, ['tick', 'cmd'])) {
      return fail('bad-command', `${label} is not a recorded command.`)
    }
    if (!isTick(entry.tick)) return fail('bad-command', `${label} has an invalid tick.`)
    if (entry.tick > raw.tick) {
      return fail('bad-order', `${label} happens after the tick the run was saved at (${raw.tick}).`)
    }
    if (entry.tick < previousTick) {
      return fail('bad-order', `${label} is out of order: its tick is earlier than the command before it.`)
    }
    const cmd = readCommand(entry.cmd)
    if (cmd === null) return fail('bad-command', `${label} is not a command this game knows.`)
    previousTick = entry.tick
    commands.push({ tick: entry.tick, cmd })
  }

  return {
    ok: true,
    save: {
      version: SAVE_VERSION,
      seed: raw.seed,
      presetId: raw.presetId,
      sim: raw.sim,
      tick: raw.tick,
      hash: raw.hash,
      commands,
      ...(features === undefined ? {} : { features }),
      ...(size === undefined ? {} : { size }),
    },
  }
}

/** Parses and checks save text. Never throws. */
export function decodeSave(text: string): SaveResult {
  if (typeof text !== 'string') return fail('not-json', 'The save could not be read.')
  if (text.length > MAX_SAVE_CHARS) {
    return fail('too-large', 'This file is too large to be a save (over 1 MB).')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return fail('not-json', 'This is not a save file: it is not valid JSON.')
  }
  return validateSave(parsed)
}

/** The save as compact JSON text. */
export function encodeSave(save: Save): string {
  return JSON.stringify({
    version: save.version,
    seed: save.seed,
    presetId: save.presetId,
    sim: save.sim,
    tick: save.tick,
    hash: save.hash,
    commands: save.commands.map((entry) => ({ tick: entry.tick, cmd: entry.cmd })),
    ...(save.features !== undefined && save.features.length > 0 ? { features: save.features } : {}),
    ...(save.size !== undefined ? { size: save.size } : {}),
  })
}

/** Builds a save from the pieces of a live run. `hash` is `stateHash(world)` (computed by the caller, since this layer holds no sim code). */
export function makeSave(
  run: { seed: string; tick: number; commands: readonly SavedCommand[] },
  presetId: string,
  hash: string,
  sim: number,
  features: readonly WorldFeature[] = [],
  size: MapSizeId = 'standard',
): Save {
  return {
    version: SAVE_VERSION,
    seed: run.seed,
    presetId,
    sim,
    tick: run.tick,
    hash,
    commands: run.commands.map((entry) => ({ tick: entry.tick, cmd: { ...entry.cmd } })),
    ...(features.length > 0 ? { features: [...features] } : {}),
    ...(size !== 'standard' ? { size } : {}),
  }
}

/** File name for a downloaded save. Seeds are letters, digits and dashes, so this is always safe. */
export function saveFileName(save: Pick<Save, 'seed' | 'tick'>): string {
  return `garden-of-eden-${save.seed}-t${save.tick}.json`
}
