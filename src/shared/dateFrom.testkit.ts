/**
 * This test file's `Date` starts at `start` and runs on from there. For a file whose words turn on the hour or the
 * weekday: "Fri 12:35 AM" past midnight, a day's rule between two updates, the week a strip of days opens on. Call it
 * once under the imports, before the file's own times are made. A file runs alone, so nothing puts it back.
 */
export function dateFrom(start: Date | number): void {
  const Real = Date
  const by = Number(start) - Real.now()
  globalThis.Date = class extends Real {
    constructor(...given: unknown[]) {
      if (given.length) super(...(given as [number]))
      else super(Real.now() + by)
    }
    static override now(): number {
      return Real.now() + by
    }
  } as DateConstructor
}
