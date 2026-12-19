import type { ActivityRow } from './activity'

type Timed = Pick<ActivityRow, 'forecast' | 'estimatedPercent' | 'heldBy'>

/**
 * How far through its work a row is, as its host estimates it: the one number every percent and every bar in One
 * Docket reads. A thread's is its own work behind it over the work expected. A master's is its batch's, for the
 * pass now on (src/shared/batchPass.ts): each thread by its expected work, one with its result whole, one done in
 * an earlier pass no part of it (eta/host.ts `batchProgress`), the same percent its board prints
 * (`percentOf(progress, asOf, now)`, src/shared/etaPercent.ts). Never the count of threads done. Null with no
 * live finish, with the finish held, and while the row's computer is out of reach: no number is made up.
 */
export function estimatedPercent(row: Timed, reachable: boolean): number | null {
  return reachable && !row.heldBy && row.forecast ? row.estimatedPercent : null
}

/**
 * The percent in words and its bar, from one number, so the two can never differ. The caller's class draws the
 * track; the fill is this part's alone.
 */
export function EstimatedProgress({ percent, barClassName }: { percent: number; barClassName: string }) {
  return (
    <>
      <strong className="text-foreground">
        <span className="sr-only">Estimated progress </span>
        {percent}%
      </strong>
      <span className={barClassName} data-progress={percent} aria-hidden>
        <span style={{ width: percent + '%' }} />
      </span>
    </>
  )
}
