import { dueClock, weakRange } from '@shared/etaWords'
import { PanelRight, Pin, Star } from '../../../chrome/icons'
import { Tip, TruncateTip } from '../../../components/tip'
import { StatusMark, STATUS_WORD } from '../../../components/ui/status'
import { Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { clockTime, dayTime } from '../../../lib/duration'
import { clocked } from '../activity/activity'
import { Elapsed } from '../activity/Elapsed'
import { chordKey } from '../../../lib/keys'
import { ModelMark } from '../../../surfaces/threads/ModelMark'
import { TypeGlyph } from '../../../surfaces/threads/TypeGlyph'
import { attention, detail, timingStatus, facts, quietNeed, useMasterNeed } from './facts'
import { needMark } from '../needMark'
import { ClearNeed, useClear } from '../clearNeed'
import { reveal, yields } from '../../../components/ui/reveal'
import { cn } from '../../../lib/cn'
export { attention, detail } from './facts'
import { liveForecast, timeline, type Item, type View } from './model'
import { Place } from './Place'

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
      {eta && row.estimatedPercent != null && <strong className="text-foreground">{row.estimatedPercent}%</strong>}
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

function Axis({ item, scale, now }: { item: Item; scale: number; now: number }) {
  const { elapsed, forecast, completed } = timeline(item, now, scale)
  return (
    <span className="ov-axis" aria-hidden>
      {item.state === 'Finished' ? (
        <span className="ov-dot" style={{ left: completed * 100 + '%' }} />
      ) : (
        <>
          <span className="ov-elapsed" style={{ width: elapsed * 100 + '%' }} />
          <span className="ov-forecast" style={{ width: forecast * 100 + '%' }} />
        </>
      )}
    </span>
  )
}

export function previewKeyDown(event: React.KeyboardEvent, preview: () => void) {
  if (event.key !== ' ' || event.nativeEvent.isComposing || chordKey(event)) return
  event.preventDefault()
  if (!event.repeat) preview()
}

export function Thread({
  item,
  view,
  now,
  scale,
  active,
  visible,
  open,
  preview
}: {
  item: Item
  view: View
  now: number
  scale: number
  active: boolean
  visible: boolean
  open: () => void
  preview: () => void
}) {
  const { row } = item
  const grouped = view === 'Workspaces'
  const title = row.title || 'Untitled thread'
  const context = item.master || item.project
  const {mark, shown, reason, busy, status} = facts(item, useMasterNeed(item, now, visible))
  // The place line names the project. A batch thread's row falls back to its master.
  const step = busy || status || (grouped && item.master !== row.title ? item.master : undefined)
  const percent = liveForecast(item) ? row.estimatedPercent : undefined
  // Clear stands where the amber mark stands: an Overview row speaks for the threads under it.
  const clear = useClear(item, item.state === 'Needs you')
  return (
    <div className={cn('ov-line', clear && 'group/row')} data-active={active || undefined}>
      <div className="ov-main">
      <ItemButton
        className="ov-row"
        data-resting={(grouped && !context && item.state === 'Finished' && !clocked(row)) || undefined}
        data-overview-key={item.key}
        aria-keyshortcuts="Space"
        onClick={open}
        onKeyDown={(event) => previewKeyDown(event, preview)}
      >
        <Title item={item} />
        <Place item={item} grouped={grouped} />
        <span className="ov-model">
          <ModelMark meta={row} className={clear ? yields('row') : undefined} />
        </span>
        {mark && shown ? (
          <span className="ov-detail">
            <StatusMark {...shown} word={grouped && item.group === (shown.word ?? STATUS_WORD[mark]) ? false : shown.word} detail={reason} />
          </span>
        ) : step && (
          <TruncateTip text={step}>
            <span className="ov-detail">
              {step}
            </span>
          </TruncateTip>
        )}
        {view === 'Timeline' && <Axis item={item} scale={scale} now={now} />}
        <Timing item={item} now={now} compact />
        {percent != null && (
          <span className="ov-progress" aria-hidden><span style={{width: percent + '%'}} /></span>
        )}
      </ItemButton>
      {clear && (
        <span className={cn('ov-clear', reveal('row', { row: true, overlay: true }))}>
          <ClearNeed targets={clear} title={title} />
        </span>
      )}
      </div>
      <Button tabIndex={-1} size="icon-sm" variant="ghost" aria-label={'Preview ' + title} onClick={preview}>
        <PanelRight />
      </Button>
    </div>
  )
}
