/**
 * What the estimator has learned (docs/agents/etas.md "What it learns"):
 * for each kind of thing it times, how long it has run, kept as the count,
 * mean and spread of the logarithm of each sample. Durations of work are
 * close to log-normal (a few steps run ten times the usual), so the middle
 * of the logs is the usual length and their spread is the doubt.
 *
 * A key is a path from the general to the particular, `step/review/opus`:
 * a reading that has few samples at its own key is pulled toward its
 * parent's (`step/review`, then `step`), so a new model or a rare kind
 * starts from what is known of the rest and leaves it as its own samples
 * come in.
 *
 * The table starts from the seed (seed.json, made from the threads already
 * in the database by scripts/eta-replay.ts --write) and takes every sample
 * this host records after. A seed key counts for at most SEED_WEIGHT
 * samples, so what this host sees soon outweighs it.
 */

export interface Stat {
  /** how many samples (a seed's count is capped, a decayed one is a fraction) */
  n: number
  /** the mean of ln(value) */
  mean: number
  /** the sum of squared distances from the mean */
  m2: number
}

export type Stats = Record<string, Stat>

/** The most a seed key counts for. */
export const SEED_WEIGHT = 40
/** How many samples of its own a key needs before it stands half on them. */
export const SHRINK = 8
/** The spread taken for a key with no samples at all (ln units: about a factor of 3 either way). */
export const DEFAULT_SD = 1.1

export class Model {
  private readonly stats = new Map<string, Stat>()

  /** `cap`: a seed's keys count for SEED_WEIGHT samples at most (the replay passes false to take a table as it stood). */
  constructor(seed?: Stats, cap = true) {
    if (seed) for (const [key, s] of Object.entries(seed)) this.stats.set(key, cap && s.n > SEED_WEIGHT ? { n: SEED_WEIGHT, mean: s.mean, m2: (s.m2 / s.n) * SEED_WEIGHT } : { ...s })
  }

  /** One sample of `value` (> 0) at `key` and at each of its parents, counting for `weight`. */
  add(key: string, value: number, weight = 1): void {
    if (!(value > 0) || !(weight > 0) || !Number.isFinite(value)) return
    const x = Math.log(value)
    const parts = key.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const at = parts.slice(0, i).join('/')
      const s = this.stats.get(at) ?? { n: 0, mean: 0, m2: 0 }
      const n = s.n + weight
      const d = x - s.mean
      const mean = s.mean + (d * weight) / n
      this.stats.set(at, { n, mean, m2: s.m2 + weight * d * (x - mean) })
    }
  }

  get(key: string): Stat | undefined {
    return this.stats.get(key)
  }

  /**
   * The reading at `key`: the middle (as a value, not its log), the spread
   * of the logs, and how many samples stand behind it, the key's own first
   * and each parent's weighed in by how few the key has. Null when neither
   * the key nor any parent has a sample.
   */
  read(key: string): { median: number; sd: number; n: number } | null {
    const parts = key.split('/')
    let mean = 0
    let variance = DEFAULT_SD * DEFAULT_SD
    let any = false
    // From the most general down: each level pulls the reading toward itself by its own count.
    for (let i = 1; i <= parts.length; i++) {
      const s = this.stats.get(parts.slice(0, i).join('/'))
      if (!s || s.n <= 0) continue
      const w = any ? s.n / (s.n + SHRINK) : 1
      mean = mean + (s.mean - mean) * w
      if (s.n >= 2) {
        const own = s.m2 / (s.n - 1)
        variance = variance + (own - variance) * (any ? w : s.n / (s.n + 2))
      }
      any = true
    }
    if (!any) return null
    return { median: Math.exp(mean), sd: Math.sqrt(Math.max(variance, 0.01)), n: this.stats.get(key)?.n ?? 0 }
  }

  /** The whole table, for the seed file and the host's store. */
  dump(): Stats {
    return Object.fromEntries([...this.stats].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, s]) => [k, { n: round(s.n), mean: round(s.mean), m2: round(s.m2) }]))
  }
}

const round = (x: number): number => Math.round(x * 1e4) / 1e4

/** The key a subagent's sample is kept under: a tree of its own beside the root threads' (`sub-step/build/opus`). */
export const subKey = (key: string): string => `sub-${key}`

/**
 * The table as a subagent reads it (docs/agents/etas.md "Subagents"). A
 * subagent's lengths are kept in trees of their own (`subKey`): its steps,
 * its runs, how its minutes run and how the answer has missed are no
 * sample of a root thread's, so nothing a subagent does moves a root
 * thread's time. Read, a key answers from the subagents' tree, pulled
 * toward the root threads' reading of the same key by how few samples the
 * subagents' tree has (SHRINK), so a host that has timed no subagent yet
 * starts from what it knows of threads. A count (`get`: how the answer
 * has missed, how a model's minutes run) is the subagents' own alone: a
 * root thread's lean is no lean of a subagent's.
 */
export class SubModel extends Model {
  constructor(private readonly base: Model) {
    super()
  }

  override add(key: string, value: number, weight = 1): void {
    this.base.add(subKey(key), value, weight)
  }

  override get(key: string): Stat | undefined {
    return this.base.get(subKey(key))
  }

  override read(key: string): { median: number; sd: number; n: number } | null {
    const own = this.base.read(subKey(key))
    const root = this.base.read(key)
    if (!own || !root) return own ?? (root ? { ...root, n: 0 } : null)
    const n = this.base.get(subKey(key.split('/')[0]))?.n ?? 0
    const w = n / (n + SHRINK)
    const mean = Math.log(root.median) + (Math.log(own.median) - Math.log(root.median)) * w
    const variance = root.sd * root.sd + (own.sd * own.sd - root.sd * root.sd) * w
    return { median: Math.exp(mean), sd: Math.sqrt(Math.max(variance, 0.01)), n: own.n }
  }

  override dump(): Stats {
    return this.base.dump()
  }
}

// ── the log-normal's two functions ───────────────────────────────────

/** The standard normal's cumulative distribution (Abramowitz and Stegun 7.1.26, within 1.5e-7). */
export function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf)
}

/** Its inverse (Acklam's rational approximation, within 1.2e-9). */
export function phiInv(p: number): number {
  if (p <= 0) return -Infinity
  if (p >= 1) return Infinity
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239]
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1]
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416]
  const lo = 0.02425
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p))
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  if (p > 1 - lo) return -phiInv(1 - p)
  const q = p - 0.5
  const r = q * q
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

/**
 * What is left of something whose whole length is log-normal (middle
 * `median`, spread `sd`) once `elapsed` of it has passed with no end: the
 * `at` point (0.5 the middle) of the lengths that are still possible, less
 * what has passed. It never reaches zero: a step that has outrun its usual
 * length is expected to run on, the longer the further it is over.
 */
export function leftOf(median: number, sd: number, elapsed: number, at = 0.5): number {
  if (!(median > 0)) return 0
  if (!(elapsed > 0)) return median * Math.exp(sd * phiInv(at))
  const passed = phi((Math.log(elapsed) - Math.log(median)) / sd)
  // Past the far tail the arithmetic runs out: take a share of what has passed.
  if (passed > 0.9999) return elapsed * 0.25 * (at / 0.5)
  const q = passed + (1 - passed) * at
  return Math.max(median * Math.exp(sd * phiInv(q)) - elapsed, 0)
}
