import { dueClock, weakRange } from '@shared/etaWords'
import { Pin, Star } from '../../../chrome/icons'
import { Tip } from '../../../components/tip'
import { StatusMark, STATUS_WORD } from '../../../components/ui/status'
import { clockTime, dayTime } from '../../../lib/duration'
import { clocked } from '../activity/activity'
import { Elapsed } from '../activity/Elapsed'
import { chordKey } from '../../../lib/keys'
import { TypeGlyph } from '../../../surfaces/threads/TypeGlyph'
import { attention, detail, timingStatus, quietNeed } from './facts'
import { needMark } from '../needMark'
export { attention, detail } from './facts'
import { estimatedPercent } from '../activity/progress'
import { liveForecast, reachable, type Item } from './model'

export function Title({ item }: { item: Item }) {
  const { row, unread } = item
  return (
    <span className="ov-title">
      {row.isMaster ? (
        <Star aria-label="Master" className="size-4 shrink-0" />
      ) : (
        <TypeGlyph type={row.threadType} className="size-4" />
      )}
      <span className={unread ? 'font-semibold' : 'font-medium'}>{row.title || 'Untitled thread'}</span>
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
  const eta = liveForecast(item)
  const percent = estimatedPercent(row, reachable(item))
  const mark = attention(item)
  if (!compact && grouped && item.group === 'Needs you' && (item.held || row.askNeed) && mark === 'waiting') {
    return <span className="ov-time">{detail(item)}</span>
  }
  const status = timingStatus(item)
  const showElapsed = !compact || (!status && !eta && state !== 'Finished')
  const noEstimate = showNoEstimate && !eta && !status && !mark && state === 'Running'
  const reason = row.status === 'error' ? row.latestStep || detail(item) : detail(item)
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
