import { dueClock, weakRange } from '@shared/etaWords'
import { useLiveReview } from '../../../lib/threads/reviewPort'
import { Pin, Star } from '../../../chrome/icons'
import { Tip, TruncateTip } from '../../../components/tip'
import { StatusMark, STATUS_WORD } from '../../../components/ui/status'
import { clockTime, dayTime } from '../../../lib/duration'
import { clocked } from '../activity/activity'
import { Elapsed } from '../activity/Elapsed'
import { chordKey } from '../../../lib/keys'
import { TypeGlyph } from '../../../surfaces/threads/TypeGlyph'
import { attention, needDetail, timingStatus, quietNeed } from './facts'
import { needMark } from '../needMark'
export { attention, detail } from './facts'
import { estimatedPercent } from '../activity/progress'
import { liveForecast, reachable, type Item } from './model'

/** A thread's type glyph and name. `oneLine` cuts the name at the end of one line, whole in its tip. */
export function Title({ item, oneLine = false }: { item: Item; oneLine?: boolean }) {
  const { row, unread } = item
  const title = row.title || 'Untitled thread'
  const weight = unread ? 'font-semibold' : 'font-medium'
  return (
    <span className="ov-title" data-one-line={oneLine || undefined}>
      {row.isMaster ? (
        <Star aria-label="Master" className="size-4 shrink-0" />
      ) : (
        <TypeGlyph type={row.threadType} className="size-4" />
      )}
      {oneLine ? (
        <TruncateTip text={title}>
          <span className={weight + ' truncate'}>{title}</span>
        </TruncateTip>
      ) : (
        <span className={weight}>{title}</span>
      )}
      {unread && <span className="sr-only">Unread</span>}
      {item.pins.length > 0 && <Pin aria-label="Saved" className="size-3 shrink-0 text-muted-foreground" />}
    </span>
  )
}

export function Timing({ item, now, grouped = false, compact = false, showNoEstimate = true }: {
  item: Item
  now: number
  grouped?: boolean
  compact?: boolean
  showNoEstimate?: boolean
}) {
  const { row, state } = item
  const review = useLiveReview(row.ref?.host, row.ref?.sessionId ?? '')
  const eta = liveForecast(item)
  const percent = estimatedPercent(row, reachable(item))
  const mark = attention(item)
  if (!compact && grouped && item.group === 'Needs you' && (item.held || row.askNeed) && mark === 'waiting') {
    return <span className="ov-time">{needDetail(item)}</span>
  }
  const status = timingStatus(item, review, now)
  const showElapsed = !compact || (!status && !eta && state !== 'Finished')
  const noEstimate = showNoEstimate && !eta && !status && !mark && state === 'Running'
  const reason = row.status === 'error' ? row.latestStep || needDetail(item) : needDetail(item)
  return (
    <span className="ov-time" data-held={item.held || undefined}>
      {!compact && mark && (
        <StatusMark
          {...needMark(mark, quietNeed(item))}
          detail={reason !== state && reason !== STATUS_WORD[mark] && reason !== row.title ? reason : undefined}
        />
      )}
      {status && <span className="truncate">{status}</span>}
      {showElapsed && clocked(row) && (
        <span className="ov-duration">
          <Elapsed row={row} />
          {noEstimate && <span className={compact ? 'sr-only' : undefined}>, no estimate</span>}
        </span>
      )}
      {percent != null && <strong className="text-foreground">{percent}%</strong>}
      {eta ? (
        <span>
          <span className="sr-only">Estimated finish </span>
          {weakRange(eta, row.job?.weak, now) || `~${dueClock(eta.at, now)}`}
        </span>
      ) : state === 'Finished' ? (
        <Tip label={new Date(row.updatedAt).toLocaleDateString() + ' ' + clockTime(row.updatedAt)}>
          <span>{dayTime(row.updatedAt, now)}</span>
        </Tip>
      ) : (
        noEstimate && !clocked(row) && <span>No estimate</span>
      )}
    </span>
  )
}

export function previewKeyDown(event: React.KeyboardEvent, preview: () => void) {
  if (event.key !== ' ' || event.nativeEvent.isComposing || chordKey(event)) return
  event.preventDefault()
  if (!event.repeat) preview()
}
