// The messages between the page and the simulation worker (M13). Types, plus `framesTransferList`: the
// simulation runs behind `SimHost` (simHost.ts), in a Web Worker in the browser, and the
// page talks to it through a `SimClient` (simClient.ts). Every message is plain data that
// survives structured clone (no functions, no class instances).
//
// To the worker:
//   advance{ticks, slow?}   run that many ticks, reply with a frame. `slow: true` asks for the slow
//                           data too (the page sets it while paused). At most one is in flight (the
//                           page's clock waits for the frame), so a slow worker throttles itself.
//   command{reqId, cmd}     apply a player command between two ticks, in message order.
//   commands{reqId, cmds}   place many nodes or bots at once (bulk placing, M19): applied one after another in order with
//                           applyCommand, so each is recorded exactly as a single command would be (saves, replays and
//                           hashes are the same as for the same commands sent one by one). Only placeNode and placeBot
//                           are accepted, at most MAX_BATCH (simHost.ts) per message. One frame, one heat snapshot and one
//                           commandsResult answer the whole batch.
//   reset{seed, presetId?, features?, size?}
//                           start a new world (the eden preset when no preset is given; `features` are the experimental
//                           world rules to switch on, none when absent).
//   load{save}              rebuild a saved run in slices; progress comes back as messages.
//   cancelLoad              stop that load; the current run is kept.
//   exportSave{reqId}       the run as a Save (the state hash is computed here, off the page's thread).
//   select{id}              the bot whose full record (with memory) rides along with slow data, or null.
//   query{reqId, kind, ...} read-only family-tree questions (lineage.ts), for the tree view (M14).
//   heat{layer, range}      which heatmap layer the page shows (heat.ts), or layer null for none. The host always
//                           accumulates the heat; this only says what to send. It answers with a heatSnapshot at once.
//   sync{reqId}             answered with `synced` once every earlier message has been answered.
//
// From the worker:
//   ready                   the worker started (the page falls back to running the host itself if it never comes).
//   frame{frame, ack?}      the picture of the world (see Frame). `ack: 'advance'` answers an advance. Its fast data carries
//                           `ecology` (E3: predator dens and counters, null when the world has none) every frame.
//   commandResult{...}      the command's result (the frame showing its effect is sent just before).
//   commandsResult{...}     one result per command of a batch, in order (the one frame showing the effect is sent just before).
//   loadProgress, loadDone  the load's progress, and how it ended (a loaded run's frame is sent just before).
//   heatSnapshot{heat}      one layer of the heat grid (6,144 numbers) with its summary. Sent only while a layer is
//                           on: right after a `heat` request, a command, a reset or a load, whenever an advance asks
//                           for slow data (paused), and otherwise at most about four times a second while running.
//                           It rides after the frame it belongs to, never inside it, so the frame channel costs
//                           nothing when the heatmap is off. It carries its run id so a late one is ignored.
//   save, queryResult, synced, error

import type { CommandResult } from '../sim/commands.ts'
import type { FamilyView, FounderLine } from '../sim/lineage.ts'
import type { Save } from '../persist/save.ts'
import type { HeatLayer, HeatRange, HeatSnapshot } from './heat.ts'
import type {
  ActiveEvent,
  Bot,
  Command,
  MapSizeId,
  DeathsByCause,
  Eaten,
  PredatorEcology,
  Sample,
  SimEvent,
  WorldFeature,
  WorldNode,
} from '../sim/types.ts'

export type IllnessStage = NonNullable<Bot['illness']>['stage']

/**
 * A bot as the page sees it every frame: everything except the memory list, which is bulky and only the inspector wants, and
 * the illness record (D3): the frame carries only its stage (`illnessStage`, absent for a healthy bot); the ticks left and the
 * dose come with the selected bot (`ViewWorld.selectedBot`).
 */
export type ViewBot = Omit<Bot, 'memory' | 'illness' | 'resist'> & {
  /** Disease stage (D3), absent for a healthy bot. */
  illnessStage?: IllnessStage
  /** Entries in the bot's memory. */
  memoryCount: number
  /** ...of which were learned from a parent or child. */
  learnedCount: number
  /** Speciation (SP1): the lowest id of the bot's species, absent outside any species or without the rule. */
  speciesGroup?: number
  /** ...and the size of that species. */
  speciesSize?: number
  /** Disease resistance (R1): present only with the packed resist column, i.e. in a run whose gene exists and for a bot that carries it. Float32 precision: a colour value, not the exact gene. */
  resist?: number
}

/**
 * The bots of a frame as two row-major typed arrays (layout in botColumns.ts); the page turns them back into `ViewBot`
 * objects (`unpackBots`). The buffers are transferred with the frame, so a posted frame's arrays are the receiver's.
 */
export type PackedBots = {
  count: number
  f64: Float64Array
  i32: Int32Array
  /** Speciation (SP1), only in a world with the rule on: two numbers per bot, in the same order: its species group (the lowest member id, -1 outside any species) and the group's size (0 outside). */
  species?: Int32Array
  /** Home ranges (TR1), only in a world with the rule on: two Float32 numbers per bot in the same order: its home x and y (NaN without a home). */
  home?: Float32Array
  /** Disease resistance (R1), only in a run whose gene exists (World.resistance, after the first outbreak): one Float32 per bot in the same order (NaN for a bot without the gene). */
  resist?: Float32Array
}

/** Species among the living (SP1): the groups of at least `minClusterSize` bots, and the largest group's share of the living (0 to 1). */
export type SpeciesStats = { count: number; largestShare: number }

/** The home-gene link of the living (TR1): Pearson r of home distance against gene distance, or null when it cannot be measured. */
export type HomeLink = { r: number | null }

/** Which run the frame is from, and the few facts that never change within one. */
export type RunInfo = {
  /** Changes whenever a different run replaces the current one (new world, or a load). */
  runId: number
  seed: string
  presetId: string
  /** Experimental world rules the run was made with, in canonical order (empty for a plain world). */
  features: WorldFeature[]
  /** The map size of the run ('standard' unless a bigger one was picked). */
  size: MapSizeId
  width: number
  height: number
}

/** Disease resistance as the page shows it: the founders' mean, and the mean and highest value alive (null with nobody alive to carry it). */
export type ResistanceStats = { founderMean: number; mean: number | null; max: number | null }

/** Sent with every frame. */
export type FastData = {
  tick: number
  nodes: WorldNode[]
  bots: PackedBots
  events: ActiveEvent[]
  totalBirths: number
  /** Births of an inbred child so far (G3), for the Inbred births line. */
  inbredBirths: number
  deathsByCause: DeathsByCause
  eaten: Eaten
  familyLearned: number
  /** Player commands applied so far in this run. */
  commandCount: number
  /** Records in the lineage store. */
  lineageLength: number
  /** Predator ecology (E3): the dens and counters, or null in a world made without it. Small, so it rides every frame. */
  ecology: PredatorEcology | null
  /** Disease counters (D3), or null until the first outbreak. Small, so it rides every frame. */
  disease: { infected: number; recovered: number } | null
  /** Resistance among the living (experimental rules), or null while the gene is latent. Small, so it rides every frame. */
  resistance: ResistanceStats | null
  /** Places elders have taught so far (experimental rules), or null in a world made without them. */
  culture: { taught: number } | null
  /** Species (SP1), refreshed every 250 ticks, or null in a world made without speciation. Small, so it rides every frame. */
  species: SpeciesStats | null
  /** Home ranges (TR1), refreshed every 250 ticks, or null in a world made without them: the correlation of home distance with gene distance (null inside when it cannot be measured). */
  homeLink: HomeLink | null
}

/** Sent at most about four times a second, when paused, and right after a command, a selection or a new run. */
export type SlowData = {
  samples: Sample[]
  log: SimEvent[]
  commands: { tick: number; cmd: Command }[]
  /** The selected bot with its full memory, or null when none is selected (or it is gone). */
  selectedBot: Bot | null
}

export type Frame = {
  run: RunInfo
  fast: FastData
  slow: SlowData | null
}

/** How a load ended. A loaded run is already on screen (its frame came first); a failed one carries the sentence to show. */
export type LoadResult =
  | { status: 'loaded'; hashMatches: boolean; seed: string; tick: number; commandCount: number }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

export type FamilyQuery = {
  kind: 'family'
  id: number
  up: number
  down: number
  maxNodes: number
  maxChildren?: number
}

export type FoundersQuery = { kind: 'founders' }

export type Query = FamilyQuery | FoundersQuery

export type QueryAnswer =
  | { kind: 'family'; view: FamilyView | null }
  | { kind: 'founders'; lines: FounderLine[] }

export type HeatRequest = { layer: HeatLayer | null; range: HeatRange }

export type ToWorker =
  | { type: 'advance'; ticks: number; slow?: boolean }
  | { type: 'command'; reqId: number; cmd: Command }
  | { type: 'commands'; reqId: number; cmds: Command[] }
  | { type: 'reset'; seed: string; presetId?: string; features?: WorldFeature[]; size?: MapSizeId }
  | { type: 'load'; save: Save }
  | { type: 'cancelLoad' }
  | { type: 'exportSave'; reqId: number }
  | { type: 'select'; id: number | null }
  | ({ type: 'query'; reqId: number } & Query)
  | ({ type: 'heat' } & HeatRequest)
  | { type: 'sync'; reqId: number }

export type FromWorker =
  | { type: 'ready' }
  | { type: 'frame'; frame: Frame; ack?: 'advance' }
  | { type: 'commandResult'; reqId: number; result: CommandResult; meteorKills: number }
  | { type: 'commandsResult'; reqId: number; results: CommandResult[] }
  | { type: 'loadProgress'; tick: number; target: number }
  | { type: 'loadDone'; outcome: LoadResult }
  | { type: 'heatSnapshot'; heat: HeatSnapshot }
  | { type: 'save'; reqId: number; save: Save }
  | ({ type: 'queryResult'; reqId: number } & QueryAnswer)
  | { type: 'synced'; reqId: number }
  | { type: 'error'; message: string }

/** The ArrayBuffers a message carries that should be transferred (moved, not copied) when it is posted: a frame's packed bots. */
export function transferListOf(msg: FromWorker): ArrayBuffer[] {
  if (msg.type !== 'frame') return []
  const { bots } = msg.frame.fast
  const list = [bots.f64.buffer as ArrayBuffer, bots.i32.buffer as ArrayBuffer]
  if (bots.species !== undefined) list.push(bots.species.buffer as ArrayBuffer)
  if (bots.home !== undefined) list.push(bots.home.buffer as ArrayBuffer)
  if (bots.resist !== undefined) list.push(bots.resist.buffer as ArrayBuffer)
  return list
}
