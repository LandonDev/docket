import type { EtaProgress } from './contract-eta'

/**
 * How far through its run a thread is, or a batch through its work, as a
 * whole percent (docs/agents/etas.md "The percent"): the work behind it
 * over that and what the estimator expects is left, on the worked clock
 * the times are made on. The host sends what it is made of and every
 * reader says it with this one function (the desktop, the phone's twin, a
 * master's digest), so it moves between pushes: `rate` clocks run from
 * `asOf` (the instant of the time it rides with: `Eta.asOf`).
 *
 * Never 100: a thread is done when it is done, and until then the most is
 * 99. Never under `floor`: a percent falls only when the host told a move
 * of the time, and holds where it stood until the work catches up.
 */
export function percentOf(progress: EtaProgress, asOf: number, now: number): number {
  const behind = progress.worked + progress.rate * Math.max(now - asOf, 0)
  const raw = progress.total > 0 ? Math.floor((100 * behind) / progress.total) : 0
  return Math.min(Math.max(raw, progress.floor ?? 0, 0), PERCENT_MOST)
}

/** The most a percent says before the work is done. */
export const PERCENT_MOST = 99

/** The percent as it is written: "62%". */
export const percentWords = (progress: EtaProgress, asOf: number, now: number): string => `${percentOf(progress, asOf, now)}%`

/**
 * The cases every reader's function is held to (etaPercent.test.ts here;
 * the phone's twin reads the same rows): progress, asOf, now, the percent.
 */
export const PERCENT_CASES: readonly [progress: EtaProgress, asOf: number, now: number, percent: number][] = [
  // Half the expected work behind it, the clock running: a minute on, a sixtieth more of an hour's work.
  [{ worked: 1_800_000, total: 3_600_000, rate: 1 }, 1_000, 1_000, 50],
  [{ worked: 1_800_000, total: 3_600_000, rate: 1 }, 1_000, 61_000, 51],
  // Each point, not fives: 37 minutes of 60.
  [{ worked: 2_220_000, total: 3_600_000, rate: 0 }, 0, 0, 61],
  // Not started: nothing behind it.
  [{ worked: 0, total: 3_600_000, rate: 0 }, 0, 500_000, 0],
  // At the instant of its time and past it: 99, never 100.
  [{ worked: 1_800_000, total: 3_600_000, rate: 1 }, 0, 1_800_000, 99],
  [{ worked: 1_800_000, total: 3_600_000, rate: 1 }, 0, 9_000_000, 99],
  // A clock that stands still (stopped on a limit, waiting to start) says the same later.
  [{ worked: 900_000, total: 3_600_000, rate: 0 }, 0, 7_200_000, 25],
  // Held where it stood while the time slipped a little: the floor, until the work catches up and passes it.
  [{ worked: 1_800_000, total: 4_000_000, rate: 1, floor: 50 }, 0, 0, 50],
  [{ worked: 1_800_000, total: 4_000_000, rate: 1, floor: 50 }, 0, 200_000, 50],
  [{ worked: 1_800_000, total: 4_000_000, rate: 1, floor: 50 }, 0, 400_000, 55],
  // A batch: three clocks running.
  [{ worked: 3_600_000, total: 14_400_000, rate: 3 }, 0, 1_200_000, 50],
  // A reader whose clock is behind the host's: nothing is taken off.
  [{ worked: 1_800_000, total: 3_600_000, rate: 1 }, 5_000, 0, 50],
  // The clock stood still for part of the time since `asOf`: counted back, the work behind it is below zero there, and right now.
  [{ worked: -300_000, total: 3_600_000, rate: 1 }, 0, 420_000, 3],
  [{ worked: -300_000, total: 3_600_000, rate: 1 }, 0, 0, 0],
  // Nothing expected: no division by nothing.
  [{ worked: 0, total: 0, rate: 0 }, 0, 0, 0]
]
