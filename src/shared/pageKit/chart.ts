/** Scales for the kit's charts: no library, round steps a reader can count in. */

/** Ticks from 0 to a round top at or above `max`, about `count` steps of 1, 2, 2.5 or 5 times a power of ten. */
export function ticks(max: number, count = 5): number[] {
  if (!(max > 0)) return [0, 1]
  const raw = max / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw - 1e-9)!
  const steps = Math.ceil(max / step - 1e-9)
  return Array.from({ length: steps + 1 }, (_, i) => Number((i * step).toFixed(10)))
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
