import { dueClock, noFinishWords, weakRange } from '@shared/etaWords'
import { Tip } from '../../../components/tip'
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
 * track; the fill is this part's alone. Overview draws this part. The side column draws its own bar from the same
 * number (`Bar`, sidebar/ActivityLine.tsx), across the line above its words. The rules both keep: no bar without
 * a percent, since an empty track reads as nought; a master's count is `passCount` (sidebar/scope.ts: "2/4
 * threads" in a pass, the whole count between passes, where there is no percent either); and a batch with no
 * finish says "No finish yet", with the thread and the reason in that phrase's tip.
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

/** A master's percent on its progress line: its batch's estimate while a pass is on. Between passes there is a
 *  count and no pass for a percent to be of, so none is said and no bar is drawn. */
export const passPercent = (percent: number | null, pass: { total: number }): number | null => (pass.total ? percent : null)

/** What stands where the time goes while a batch has no finish. */
export const NO_FINISH = 'No finish yet'

/** When a row is done, as its progress line says it: one about-time with a weak forecast's range for its tip, or
 *  that there is none yet and why. */
export type Finish = { when: string; range: string | null } | { none: string }

/**
 * The one reading of a row's finish for a progress line, the side column's and Overview's: the host's time as
 * one instant ("~3:40 PM"), or, for a batch whose finish is held because a thread of it has no estimate, why
 * (`noFinishWords`), said as "No finish yet" with this in its tip. Null with neither, and while the row's
 * computer is out of reach: no time is made up.
 */
export function finishOf(row: Timed & Pick<ActivityRow, 'job'>, reachable: boolean, now: number): Finish | null {
  if (!reachable) return null
  if (row.heldBy) return { none: noFinishWords(row.heldBy) }
  if (!row.forecast) return null
  return { when: '~' + dueClock(row.forecast.at, now), range: weakRange(row.forecast, row.job?.weak, now) || null }
}

/**
 * The end of a progress line in words: the percent and the one about-time, or "No finish yet". The percent is the
 * caller's one number (`estimatedPercent`, a master's through `passPercent`), the same its bar is drawn from.
 */
export function FinishWords({ finish, percent, className }: { finish: Finish; percent: number | null; className?: string }) {
  if ('none' in finish)
    return (
      <Tip label={finish.none}>
        <span className={className} aria-description={finish.none} data-no-finish="">
          {NO_FINISH}
        </span>
      </Tip>
    )
  return (
    <span className={className}>
      {percent != null && (
        <strong className="text-foreground">
          <span className="sr-only">Estimated progress </span>
          {percent}%
        </strong>
      )}
      {/* One time on the line. A weak forecast's range is the tip's. */}
      <Tip label={finish.range} disabled={!finish.range}>
        <span aria-description={finish.range || undefined}>
          <span className="sr-only">Estimated finish </span>
          {finish.when}
        </span>
      </Tip>
    </span>
  )
}
