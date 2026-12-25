import { afterEach, beforeEach, vi } from 'vitest'

const REAL = { immediate: setImmediate, now: performance.now.bind(performance) }
const STEP_MS = 50
const HELD_MS = 250

/** File reads and child processes this process still waits on, as Node counts them. */
const underWay = (): number => process.getActiveResourcesInfo().filter((r) => r.startsWith('FSReq') || r === 'ProcessWrap').length

/** Lets the real work under way go on: a few turns of the event loop, and more while a file read or a child process is
 *  still out. A process that lives on (a server, a watcher) is not waited for past `HELD_MS`. */
export async function turns(n = 6): Promise<void> {
  const until = REAL.now() + HELD_MS
  for (let i = 0; i < n || (underWay() > 0 && REAL.now() < until); i++) await new Promise<void>((r) => void REAL.immediate(r))
}

/**
 * A clock the test moves. Call it at the top of a test file whose tests wait for the host's own timers: from then on
 * `setTimeout`, `setInterval` and `Date` stand still, and the `sleep` it answers moves them on at once, letting the
 * work each timer starts go on before and after. A test that slept 450 ms for a 250 ms timer takes a few, and a busy
 * computer cannot make it late. `vi.waitFor` moves the same clock. Not for a test that waits on another process.
 */
export function movedClock(): (ms: number) => Promise<void> {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }))
  afterEach(() => void vi.useRealTimers())
  return async (ms) => {
    await turns()
    // In steps, so a timer that starts real work which sets the next timer still has both inside one sleep.
    for (let left = ms; left > 0; left -= STEP_MS) {
      await vi.advanceTimersByTimeAsync(Math.min(STEP_MS, left))
      await turns()
    }
  }
}
