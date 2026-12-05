// The page's copy of the world (M13). The simulation lives in a worker; the page keeps a
// `ViewWorld` built from the frames it sends and draws and reads from that. It has the
// fields of a `World` the panels use, with two differences: bots have no memory list (only
// counts, see ViewBot), and the big lists (samples, log, commands) are only as fresh as the
// last slow frame (about four times a second, and right after anything that changes them).
// The per-tick numbers (tick, nodes, bots, events, totals) are exact for every frame. Bots arrive packed in
// typed arrays (botColumns.ts) and `applyFrame` builds a fresh `bots` array of ViewBot objects from them on every
// frame, so identity says when the bots changed and no consumer needs to know about the packing.
//
// A ViewWorld is updated in place by `applyFrame`, like the World it mirrors was, so a
// panel's memo keyed on the object keeps working; a frame from a different run starts a
// new object. The slow lists are replaced whole (never edited), so their identity says
// when they changed.

import type { MapSizeId, Bot, World, WorldFeature } from '../sim/types.ts'
import { unpackBots } from './botColumns.ts'
import { transferListOf } from './protocol.ts'
import type { Frame, HomeLink, ResistanceStats, SpeciesStats, ViewBot } from './protocol.ts'
import { buildFrame } from './simHost.ts'

export type ViewWorld = Pick<
  World,
  | 'seed'
  | 'tick'
  | 'width'
  | 'height'
  | 'nodes'
  | 'events'
  | 'deathsByCause'
  | 'eaten'
  | 'totalBirths'
  | 'inbredBirths'
  | 'familyLearned'
  | 'samples'
  | 'log'
  | 'commands'
  | 'ecology'
  | 'disease'
  | 'culture'
> & {
  runId: number
  presetId: string
  /** Experimental world rules of the run (empty for a plain world). */
  features: WorldFeature[]
  /** The map size of the run. */
  size: MapSizeId
  /** Player commands applied so far (exact every frame; `commands` itself is only as fresh as the slow data). */
  commandCount: number
  bots: ViewBot[]
  /** The selected bot with its full memory (slow data), or null. */
  selectedBot: Bot | null
  lineageLength: number
  /** Resistance among the living (experimental rules); absent while the gene is latent. */
  resistanceStats?: ResistanceStats
  /** Species among the living (SP1); absent in a world without speciation. */
  speciesStats?: SpeciesStats
  /** Home-gene link among the living (TR1); absent in a world without home ranges. */
  homeLink?: HomeLink
}

function fresh(frame: Frame): ViewWorld {
  const { run, fast, slow } = frame
  return {
    runId: run.runId,
    presetId: run.presetId,
    features: run.features,
    size: run.size,
    seed: run.seed,
    width: run.width,
    height: run.height,
    tick: fast.tick,
    nodes: fast.nodes,
    bots: unpackBots(fast.bots),
    events: fast.events,
    deathsByCause: fast.deathsByCause,
    eaten: fast.eaten,
    totalBirths: fast.totalBirths,
    inbredBirths: fast.inbredBirths,
    familyLearned: fast.familyLearned,
    lineageLength: fast.lineageLength,
    commandCount: fast.commandCount,
    samples: slow?.samples ?? [],
    log: slow?.log ?? [],
    commands: slow?.commands ?? [],
    selectedBot: slow?.selectedBot ?? null,
    // The key stays absent without ecology, so takeSample (which checks `!== undefined`) and toEqual treat it like a World's.
    ...(fast.ecology === null ? {} : { ecology: fast.ecology }),
    ...(fast.disease === null ? {} : { disease: fast.disease }),
    ...(fast.resistance === null ? {} : { resistanceStats: fast.resistance }),
    ...(fast.culture === null ? {} : { culture: fast.culture }),
    ...(fast.species === null ? {} : { speciesStats: fast.species }),
    ...(fast.homeLink === null ? {} : { homeLink: fast.homeLink }),
  }
}

/** Puts a frame into the view. A frame from another run (or no view yet) gives a new ViewWorld; otherwise `view` is updated and returned. */
export function applyFrame(view: ViewWorld | null, frame: Frame): ViewWorld {
  if (view === null || view.runId !== frame.run.runId) return fresh(frame)
  const { fast, slow } = frame
  view.tick = fast.tick
  view.nodes = fast.nodes
  view.bots = unpackBots(fast.bots)
  view.events = fast.events
  view.deathsByCause = fast.deathsByCause
  view.eaten = fast.eaten
  view.totalBirths = fast.totalBirths
  view.inbredBirths = fast.inbredBirths
  view.familyLearned = fast.familyLearned
  view.lineageLength = fast.lineageLength
  view.commandCount = fast.commandCount
  if (fast.ecology === null) delete view.ecology
  else view.ecology = fast.ecology
  if (fast.disease === null) delete view.disease
  else view.disease = fast.disease
  if (fast.resistance === null) delete view.resistanceStats
  else view.resistanceStats = fast.resistance
  if (fast.culture === null) delete view.culture
  else view.culture = fast.culture
  if (fast.species === null) delete view.speciesStats
  else view.speciesStats = fast.species
  if (fast.homeLink === null) delete view.homeLink
  else view.homeLink = fast.homeLink
  if (slow !== null) {
    view.samples = slow.samples
    view.log = slow.log
    view.commands = slow.commands
    view.selectedBot = slow.selectedBot
  }
  return view
}

/** Copies a frame the way posting it does (structured clone, packed bots transferred). */
export function cloneFrame(frame: Frame): Frame {
  return structuredClone(frame, { transfer: transferListOf({ type: 'frame', frame }) })
}

/** A ViewWorld for a World: the first frame of a run, as the page sees it (used for the page's first paint, and by tests). */
export function toViewWorld(world: World, presetId: string, runId = 0, selectedId: number | null = null, features: WorldFeature[] = [], size: MapSizeId = 'standard'): ViewWorld {
  const run = { runId, seed: world.seed, presetId, features, size, width: world.width, height: world.height }
  return applyFrame(null, cloneFrame(buildFrame(world, run, selectedId, true)))
}
