import { describe, expect, it } from 'vitest'

import { measuredRate, pushSample, shownRate } from './rateMeter.ts'
import type { RateSample } from './rateMeter.ts'

const feed = (rate: number, seconds: number, step = 100): RateSample[] => {
  let samples: RateSample[] = []
  for (let t = 0; t <= seconds * 1000; t += step) samples = pushSample(samples, { t, tick: (t / 1000) * rate })
  return samples
}

describe('measuredRate', () => {
  it('is null with no samples or too short a span', () => {
    expect(measuredRate([])).toBeNull()
    expect(measuredRate([{ t: 0, tick: 0 }, { t: 200, tick: 20 }])).toBeNull()
  })

  it('reads a steady rate', () => {
    expect(measuredRate(feed(40, 3))).toBeCloseTo(40, 6)
  })

  it('follows a change within a second', () => {
    let samples = feed(100, 2)
    const last = samples[samples.length - 1]!
    for (let i = 1; i <= 12; i += 1) samples = pushSample(samples, { t: last.t + i * 100, tick: last.tick + i * 5 })
    expect(measuredRate(samples)).toBeCloseTo(50, 6)
  })
})

describe('pushSample', () => {
  it('keeps about a second of samples', () => {
    expect(feed(10, 5).length).toBeLessThanOrEqual(12)
  })

  it('starts again when the tick goes backwards (a new run or a load)', () => {
    const samples = pushSample(feed(10, 2), { t: 2100, tick: 3 })
    expect(samples).toEqual([{ t: 2100, tick: 3 }])
  })
})

describe('shownRate', () => {
  it('shows the asked-for rate while keeping up or before there is a measure', () => {
    expect(shownRate(100, null)).toEqual({ value: 100, behind: false })
    expect(shownRate(100, 95)).toEqual({ value: 100, behind: false })
    expect(shownRate(100, 90)).toEqual({ value: 100, behind: false })
  })

  it('shows the real rate when clearly behind', () => {
    expect(shownRate(100, 38.4)).toEqual({ value: 38, behind: true })
    expect(shownRate(100, 0)).toEqual({ value: 0, behind: true })
  })
})
