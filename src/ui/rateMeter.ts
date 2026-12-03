// The rate the sim really reaches, in ticks per second, from (time, tick) samples of the last second. The speed buttons ask for a rate;
// on a big map the worker may not keep up (Huge tops out near 200 ticks/s), and the readout then says how far behind it is.
// Pure: the caller passes the clock. A tick that goes backwards (a new run, a load) starts the window again.

export const RATE_WINDOW_MS = 1000
/** Less span than this is too short to divide by: no rate yet. */
export const RATE_MIN_SPAN_MS = 400
/** The readout shows the real rate only when it is below this share of the asked-for rate. */
export const BEHIND_BELOW = 0.9

export type RateSample = { t: number; tick: number }

/** The window after adding a sample: older samples dropped (one just outside the window is kept as the baseline), restarted if the tick fell. */
export function pushSample(samples: readonly RateSample[], sample: RateSample): RateSample[] {
  const last = samples[samples.length - 1]
  if (last !== undefined && (sample.tick < last.tick || sample.t < last.t)) return [sample]
  const next = [...samples, sample]
  let first = 0
  while (first + 1 < next.length && sample.t - next[first + 1]!.t >= RATE_WINDOW_MS) first += 1
  return next.slice(first)
}

/** Ticks per second over the window, or null with too little time covered or no tick moved yet. */
export function measuredRate(samples: readonly RateSample[]): number | null {
  const first = samples[0]
  const last = samples[samples.length - 1]
  if (first === undefined || last === undefined) return null
  const span = last.t - first.t
  if (span < RATE_MIN_SPAN_MS) return null
  return ((last.tick - first.tick) / span) * 1000
}

/** The figure to show: the real rate when it is clearly below the asked-for one, else the asked-for one. */
export function shownRate(asked: number, measured: number | null): { value: number; behind: boolean } {
  if (measured === null || measured >= asked * BEHIND_BELOW) return { value: asked, behind: false }
  return { value: Math.max(0, Math.round(measured)), behind: true }
}
