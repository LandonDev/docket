import { dueClock, noFinishWords, stageWords, weakRange } from '@shared/etaWords'
import { Info, Pin, Star } from '../../../chrome/icons'
import { Tip, TruncateTip } from '../../../components/tip'
import { StatusMark, threadStateOf, STATUS_WORD } from '../../../components/ui/status'
import { Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { clockTime, duration } from '../../../lib/duration'
import { chordKey } from '../../../lib/keys'
import { ModelMark } from '../../../surfaces/threads/ModelMark'
import { TypeGlyph } from '../../../surfaces/threads/TypeGlyph'
import { causeWords } from '../../../surfaces/threads/master/boardModel'
import { liveForecast, timeline, type Item, type View } from './model'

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

function stepOf(row: Item['row']) {
  return [row.latestStep, row.currentTask].find(line => line && line !== row.title)
}
export function detail({ row, state, held }: Item) {
  if (held) return held === 1 ? '1 item in Outbox' : held + ' items in Outbox'
  if (row.heldBy) return noFinishWords(row.heldBy)
  if (row.wait) return causeWords(row.wait, row.model ?? '')
  return stepOf(row) || state
}
export function attention({ row, state }: Item) {
  const own = threadStateOf(row.status)
  const mark = ['idle', 'done', 'working', 'watching'].includes(own) && state === 'Needs you' ? 'waiting' : own
  return ['waiting', 'failed', 'queued', 'stopped', 'paused'].includes(mark) ? mark : null
}
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
export function Timing({ item, now, grouped = false }: { item: Item; now: number; grouped?: boolean }) {
  const { row, host, state } = item
  const offline = !host || host.state === 'offline' || host.state === 'stale'
  const eta = liveForecast(item)
  const mark = attention(item)
  if (grouped && item.group === 'Needs you' && item.held && mark === 'waiting') {
    return <span className="ov-time">{detail(item)}</span>
  }
  const status = offline
    ? 'Offline'
    : row.stalled
      ? 'Stalled'
      : row.phase === 'finishing' || row.forecast?.finishing
        ? 'Finishing'
        : (eta && stageWords(row.job?.now)) || null
  const noEstimate = !eta && !status && !mark && state === 'Running'
  const reason = row.status === 'error' ? row.latestStep || detail(item) : detail(item)
  return (
    <span className="ov-time" data-held={item.held || undefined}>
      {mark && (
        <StatusMark
          state={mark}
          detail={reason !== state && reason !== STATUS_WORD[mark] && reason !== row.title ? reason : undefined}
        />
      )}
      {status && <span>{status}</span>}
      {row.activeElapsed != null && (
        <span className="ov-duration">
          {duration(row.activeElapsed)}
          {noEstimate && ', no estimate'}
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
          <span>
            {new Date(row.updatedAt).toDateString() === new Date(now).toDateString()
              ? clockTime(row.updatedAt)
              : day.format(row.updatedAt)}
          </span>
        </Tip>
      ) : (
        noEstimate && row.activeElapsed == null && <span>No estimate</span>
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
  open,
  preview
}: {
  item: Item
  view: View
  now: number
  scale: number
  active: boolean
  open: () => void
  preview: () => void
}) {
  const { row } = item
  const grouped = view === 'Workspaces'
  const title = row.title || 'Untitled thread'
  const context = item.master || item.project
  const step = stepOf(row) || detail(item)
  const inTiming = attention(item) && step === (row.status === 'error' ? row.latestStep || detail(item) : detail(item))
  return (
    <div className="ov-line" data-active={active || undefined}>
      <ItemButton
        className="ov-row"
        data-overview-key={item.key}
        aria-keyshortcuts="Space"
        onClick={open}
        onKeyDown={(event) => previewKeyDown(event, preview)}
      >
        {!grouped && (
          <TruncateTip text={item.space.name}>
            <span className="ov-space truncate">{item.space.name}</span>
          </TruncateTip>
        )}
        <Title item={item} />
        <span className="ov-model">
          <ModelMark meta={row} />
        </span>
        {!inTiming && step !== title && step !== item.state && (
          <TruncateTip text={step}>
            <span className="ov-detail">{step}</span>
          </TruncateTip>
        )}
        {context && <span className="ov-context truncate">{context}</span>}
        {view === 'Timeline' && <Axis item={item} scale={scale} now={now} />}
        <Timing item={item} now={now} grouped={grouped} />
        {grouped && liveForecast(item) && row.estimatedPercent != null && (
          <span className="ov-progress" aria-hidden>
            <span style={{ width: row.estimatedPercent + '%' }} />
          </span>
        )}
      </ItemButton>
      <Button tabIndex={-1} size="icon-sm" variant="ghost" aria-label={'Preview ' + title} onClick={preview}>
        <Info />
      </Button>
    </div>
  )
}
