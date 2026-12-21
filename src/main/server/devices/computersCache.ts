/**
 * Single-flight, short-TTL, timeout-bounded cache for `devices.computers` remote reads.
 * Prevents concurrent callers from stacking duplicate `devices.list` / `devices.giver` RPCs
 * and prevents a slow peer link from blocking `devices.computers` for 7–16 s, without
 * caching degraded timeout/error fallbacks (falling back to the last good value when available).
 */
export const COMPUTERS_TTL_MS = 5_000
export const COMPUTERS_REMOTE_TIMEOUT_MS = 2_500

export type TimedRead<T> = { value: T; ok: boolean }

export function withTimeoutStatus<T>(
  promise: Promise<T>,
  fallback: T,
  ms = COMPUTERS_REMOTE_TIMEOUT_MS
): Promise<TimedRead<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise.then(
      (value) => ({ value, ok: true }),
      () => ({ value: fallback, ok: false })
    ),
    new Promise<TimedRead<T>>((resolve) => {
      timer = setTimeout(() => resolve({ value: fallback, ok: false }), ms)
    })
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

export function withTimeout<T>(promise: Promise<T>, fallback: T, ms = COMPUTERS_REMOTE_TIMEOUT_MS): Promise<T> {
  return withTimeoutStatus(promise, fallback, ms).then((r) => r.value)
}

export class ComputersReadCache<T> {
  private cached: { at: number; value: T } | null = null
  private lastGood: T | null = null
  private flight: Promise<T> | null = null
  private generation = 0

  constructor(
    private readonly ttlMs = COMPUTERS_TTL_MS,
    private readonly now = Date.now
  ) {}

  get(load: () => Promise<{ value: T; cacheable: boolean }>): Promise<T> {
    if (this.cached && this.now() - this.cached.at < this.ttlMs) {
      return Promise.resolve(this.cached.value)
    }
    if (this.flight) return this.flight
    const gen = this.generation
    const run = load()
      .then(({ value, cacheable }) => {
        if (cacheable) {
          if (this.generation === gen) {
            this.lastGood = value
            this.cached = { at: this.now(), value }
          }
          return value
        }
        // Degraded read (timeout or remote error): never cache for TTL, and keep last good value if valid for this generation.
        return this.generation === gen && this.lastGood !== null ? this.lastGood : value
      })
      .finally(() => {
        if (this.flight === run) this.flight = null
      })
    this.flight = run
    return run
  }

  invalidate(): void {
    this.generation++
    this.cached = null
    this.lastGood = null
    this.flight = null
  }
}
