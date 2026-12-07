/**
 * What a forecast may cost (docs/agents/etas.md "Bounds"). Every loop of the engine counts its passes against the
 * size of what it walks, and every pass reads the forecast's clock: a loop that goes past its count, or a forecast
 * that runs past its time, stops with `ForecastStopped`, and host.ts gives that batch no time and writes one line
 * to the stall log. On 2026-12-07 the box's loop stopped for 49 minutes 30 s after a boot, the moment of the first
 * look at every batch; whatever stops a forecast next costs that batch its time, never the host.
 */

/** A forecast past this has stopped being worth its answer: its batch shows no time. */
export const FORECAST_BUDGET_MS = 1_000

export class ForecastStopped extends Error {
  constructor(
    readonly loop: string,
    readonly why: 'bound' | 'time'
  ) {
    super(`${loop}: ${why === 'bound' ? 'more passes than what it walks has things' : `past ${FORECAST_BUDGET_MS} ms`}`)
  }
}

let clock: () => number = () => performance.now()
let deadline = Infinity

/** Tests: the forecast's clock. */
export function setForecastClock(next: (() => number) | null): void {
  clock = next ?? (() => performance.now())
}

/** Runs one forecast inside its time; a forecast inside another keeps the outer one's end. */
export function budgeted<T>(ms: number, fn: () => T): T {
  const outer = deadline
  deadline = Math.min(outer, clock() + ms)
  try {
    return fn()
  } finally {
    deadline = outer
  }
}

/** One pass of a loop: `n` passes made so far, `max` the most its input allows. */
export function pass(loop: string, n: number, max: number): void {
  if (n > max) throw new ForecastStopped(loop, 'bound')
  if (deadline !== Infinity && clock() > deadline) throw new ForecastStopped(loop, 'time')
}
