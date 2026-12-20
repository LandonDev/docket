/** Scales for the kit's charts: no library, round steps a reader can count in. */

/** Ticks from 0 to a round top at or above `max`, about `count` steps of 1, 2, 2.5 or 5 times a power of ten. */
export function ticks(max: number, count = 5, steps: readonly number[] = [1, 2, 2.5, 5, 10]): number[] {
  if (!(max > 0)) return [0, 1]
  const raw = max / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = steps.map((m) => m * power).find((s) => s >= raw - 1e-9)!
  const n = Math.ceil(max / step - 1e-9)
  return Array.from({ length: n + 1 }, (_, i) => Number((i * step).toFixed(10)))
}

/** A number as a tick or a value shows it: grouped thousands, at most two decimals. */
export function formatNumber(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** A number with its unit: "220 min", "31%". */
export function withUnit(value: number, unit?: string): string {
  if (!unit) return formatNumber(value)
  return /^[%‰°]/.test(unit) ? `${formatNumber(value)}${unit}` : `${formatNumber(value)} ${unit}`
}

/** Finer steps for a chart of three hairlines, so its top sits near the data: 52 tops out at 60, not 100. */
const FINE = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]

/** Three or so round ticks over a range that may go below 0: 0 is always one of them. */
export function span(min: number, max: number): number[] {
  const lo = Math.min(0, min)
  const hi = Math.max(0, max)
  if (lo === 0) return ticks(hi, 2, FINE)
  if (hi === 0) return ticks(-lo, 2, FINE).map((t) => 0 - t || 0).reverse()
  const step = ticks(hi - lo, 2, FINE)[1]!
  const from = Math.floor(lo / step - 1e-9)
  const to = Math.ceil(hi / step - 1e-9)
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toFixed(10)))
}

/** Labels at the end of lines, nudged apart so none touch: their places as fractions of the plot's height from
 *  the top, or undefined when one would sit more than `drift` from its line, and a legend reads better. */
export function endLabels(ends: readonly number[], gap: number, drift: number): number[] | undefined {
  const order = ends.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y)
  const at = order.map((o) => o.y)
  for (let pass = 0; pass < 20; pass++) {
    let moved = false
    for (let k = 1; k < at.length; k++) {
      const overlap = gap - (at[k]! - at[k - 1]!)
      if (overlap > 1e-9) {
        at[k - 1]! -= overlap / 2
        at[k]! += overlap / 2
        moved = true
      }
    }
    // Held inside the plot.
    const low = Math.min(0, at[0]!)
    const high = Math.max(1, at.at(-1)!) - 1
    for (let k = 0; k < at.length; k++) at[k]! -= low + high
    if (!moved) break
  }
  const out: number[] = []
  order.forEach((o, k) => (out[o.i] = at[k]!))
  return out.every((y, i) => Math.abs(y - ends[i]!) <= drift) ? out : undefined
}

/** A table cell's words as a key to sort by: a number, a share or a length of time ("1 hr 5 min") as a number;
 *  anything else has none and sorts by its words. */
export function sortKey(text: string): number | undefined {
  const t = text.trim().replace(/,/g, '')
  if (/^[-+]?\d+(?:\.\d+)?\s*(?:%|[A-Za-z]{0,3})?$/.test(t) && !/^\d+\s*(?:h|hr|hrs|m|min|s|sec|d)$/i.test(t)) return Number.parseFloat(t)
  const UNITS: Record<string, number> = { d: 86_400, day: 86_400, days: 86_400, h: 3_600, hr: 3_600, hrs: 3_600, hour: 3_600, hours: 3_600, m: 60, min: 60, mins: 60, minute: 60, minutes: 60, s: 1, sec: 1, secs: 1, second: 1, seconds: 1 }
  const parts = [...t.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)]
  if (parts.length === 0 || parts.map((p) => p[0]).join(' ').replace(/\s+/g, '') !== t.replace(/\s+/g, '')) return undefined
  let seconds = 0
  for (const [, n, unit] of parts) {
    const each = UNITS[unit!.toLowerCase()]
    if (each === undefined) return undefined
    seconds += Number(n) * each
  }
  return seconds
}
