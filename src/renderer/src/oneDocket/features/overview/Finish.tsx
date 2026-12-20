import { dueClock, weakRange } from '@shared/etaWords'
import { useLiveReview } from '../../../lib/threads/reviewPort'
import { dayTime } from '../../../lib/duration'
import { Elapsed } from '../activity/Elapsed'
import { EstimatedProgress, estimatedPercent } from '../activity/progress'
import { timingStatus } from './facts'
import { liveForecast, reachable, type Item } from './model'

/**
 * A thread's or a master's progress on one line: how long it has worked, the host's percent and its bar
 * (activity/progress.tsx, one number for both), and about when it is done. A master's is its batch's for the pass
 * now on, the numbers its board prints. With no estimate there is no percent and no bar.
 */
export function Finish({ item, now, elapsed, panel }: { item: Item; now: number; elapsed: boolean; panel: boolean }) {
  const { row } = item
  const eta = liveForecast(item)
  const percent = estimatedPercent(row, reachable(item))
  // A bone's sample row has no ref: it has no review.
  const review = useLiveReview(row.ref?.host, row.ref?.sessionId ?? '')
  const status = timingStatus(item, review, now)
  const state = panel && status === 'Offline' ? null : status
  const when = eta
    ? weakRange(eta, row.job?.weak, now) || '~' + dueClock(eta.at, now)
    : item.state === 'Finished'
      ? dayTime(row.updatedAt, now)
      : !status && item.working
        ? 'No estimate'
        : null
  if (!state && !when && !elapsed) return null
  return (
    <div className="ov-finish">
      {state && <span>{state}</span>}
      {elapsed && <Elapsed row={row} />}
      {percent != null && <EstimatedProgress percent={percent} barClassName="ov-bar" />}
      {when && <span>{when}</span>}
    </div>
  )
}
