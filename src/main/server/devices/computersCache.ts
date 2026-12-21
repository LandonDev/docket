/**
 * Single-flight, short-TTL, timeout-bounded cache for `devices.computers` remote reads.
 * Prevents concurrent callers from stacking duplicate `devices.list` / `devices.giver` RPCs
 * and prevents a slow peer link from blocking `devices.computers` for 7–16 s.
 */
export const COMPUTERS_TTL_MS = 5_000
export const COMPUTERS_REMOTE_TIMEOUT_MS = 2_500

export function withTimeout<T>(promise: Promise<T>, fallback: T, ms = COMPUTERS_REMOTE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms)
    })
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

export class ComputersReadCache<T> {
  private cached: { at: number; value: T } | null = null
  private flight: Promise<T> | null = null
  private generation = 0

  constructor(
    private readonly ttlMs = COMPUTERS_TTL_MS,
    private readonly now = Date.now
  ) {}

  get(load: () => Promise<T>): Promise<T> {
    if (this.cached && this.now() - this.cached.at < this.ttlMs) {
      return Promise.resolve(this.cached.value)
    }
    if (this.flight) return this.flight
    const gen = this.generation
    const run = load()
      .then((value) => {
        if (this.generation === gen) {
          this.cached = { at: this.now(), value }
        }
        return value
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
    this.flight = null
  }
}
