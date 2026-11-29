// Headless timing of the sim: `npm run sim -- --bench [--size large] [--seeds a,b,c] [--warmup 5000] [--ticks 2000]` (cli.ts).
// Each seed is warmed up, then timed over `ticks` steps; only `step` is inside the clock (performance.now is allowed in the harness).
// The counts are means over the timed ticks, and the JSON size is the world's at the end, in KB of 1024 characters.
// Timings depend on the machine and its load, so tests assert nothing about them.

import { step } from '../sim/step.ts'
import type { Preset, Rules } from '../sim/types.ts'
import { createWorld } from '../sim/world.ts'
import { makeScript } from './script.ts'
import type { ScriptedCommand } from './script.ts'

export type BenchRow = {
  seed: string
  bots: number
  predators: number
  nodes: number
  ticksPerSecond: number
  msPerTick: number
  jsonKB: number
}

export function benchSeed(
  seed: string,
  preset: Preset,
  rules: Rules,
  warmup: number,
  ticks: number,
  script: readonly ScriptedCommand[] = [],
): BenchRow {
  const world = createWorld(seed, preset, rules)
  const scripted = makeScript(script)
  for (let i = 0; i < warmup; i += 1) {
    scripted.due(world, rules)
    step(world, rules)
  }
  let ms = 0
  let bots = 0
  let predators = 0
  let nodes = 0
  for (let i = 0; i < ticks; i += 1) {
    scripted.due(world, rules)
    const before = performance.now()
    step(world, rules)
    ms += performance.now() - before
    bots += world.bots.length
    nodes += world.nodes.length
    for (const node of world.nodes) if (node.kind === 'predator') predators += 1
  }
  return {
    seed,
    bots: bots / ticks,
    predators: predators / ticks,
    nodes: nodes / ticks,
    ticksPerSecond: ms > 0 ? (1000 * ticks) / ms : 0,
    msPerTick: ms / ticks,
    jsonKB: JSON.stringify(world).length / 1024,
  }
}

function cells(row: BenchRow): string[] {
  return [
    row.seed,
    row.bots.toFixed(0),
    row.predators.toFixed(1),
    row.nodes.toFixed(0),
    row.ticksPerSecond.toFixed(0),
    row.msPerTick.toFixed(3),
    row.jsonKB.toFixed(0),
  ]
}

/** The table, with a mean row when there is more than one seed. */
export function formatBench(rows: readonly BenchRow[]): string {
  const head = ['seed', 'bots', 'preds', 'nodes', 'ticks/s', 'ms/tick', 'worldKB']
  const line = (list: string[]): string => list.map((cell) => cell.padStart(9)).join('')
  const lines = [head, ...rows.map(cells)]
  if (rows.length > 1) {
    const mean = (pick: (row: BenchRow) => number): number => rows.reduce((sum, row) => sum + pick(row), 0) / rows.length
    lines.push(
      cells({
        seed: 'mean',
        bots: mean((r) => r.bots),
        predators: mean((r) => r.predators),
        nodes: mean((r) => r.nodes),
        ticksPerSecond: mean((r) => r.ticksPerSecond),
        msPerTick: mean((r) => r.msPerTick),
        jsonKB: mean((r) => r.jsonKB),
      }),
    )
  }
  return lines.map(line).join('\n')
}
