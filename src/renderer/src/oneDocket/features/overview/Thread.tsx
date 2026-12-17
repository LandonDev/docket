import { dueClock, noFinishWords } from '@shared/etaWords'
import { HostGlyph } from '../../../chrome/HostGlyph'
import { Info, Pin, Star } from '../../../chrome/icons'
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
      {row.isMaster ? <Star aria-label="Master" className="size-4 shrink-0" /> : <TypeGlyph type={row.threadType} className="size-4" />}
      <span className={unread ? 'font-semibold' : 'font-medium'}>{row.title || 'Untitled thread'}</span>
      {unread && <span className="sr-only">Unread</span>}
      {item.pins.length > 0 && <Pin aria-label="Saved" className="size-3 shrink-0 text-muted-foreground" />}
    </span>
  )
}

export function Host({ item }: { item: Item }) {
  const { host, row } = item
  return (
    <span className="ov-host">
      <HostGlyph environmentId={row.environmentId} bare />
      <span className="truncate">{host?.name || row.ref.host}</span>
    </span>
  )
}

export function detail({ row, state }: Item) {
  if (row.heldBy) return noFinishWords(row.heldBy)
  if (row.wait) return causeWords(row.wait, row.model ?? '')
  return row.currentTask || row.latestStep || state
}
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
export function Timing({ item, now }: { item: Item; now: number }) {
  const { row, host, state } = item
  const offline = !host || host.state === 'offline' || host.state === 'stale'
  const eta = liveForecast(item)
  const status = offline
    ? 'Offline'
    : row.stalled
      ? 'Stalled'
      : state === 'Needs me'
        ? state
        : row.phase === 'finishing' || row.forecast?.finishing
          ? 'Finishing'
          : state === 'Waiting'
            ? row.status === 'error'
              ? 'Failed'
              : row.status === 'paused'
                ? 'Paused'
                : row.status === 'queued'
                  ? 'Queued'
                  : row.status === 'stopped'
                    ? 'Stopped'
                    : state
            : null
  return (
    <span className="ov-time">
      {status && <span>{status}</span>}
      {row.activeElapsed != null && <span className="ov-duration">{duration(row.activeElapsed)}</span>}
      {eta && row.estimatedPercent != null && <strong className="text-foreground">{row.estimatedPercent}%</strong>}
      {eta ? (
        <span>
          <span className="sr-only">Estimated finish </span>~{dueClock(eta.at, now)}
        </span>
      ) : state === 'Finished' ? (
        <span title={new Date(row.updatedAt).toLocaleDateString() + ' ' + clockTime(row.updatedAt)}>
          {new Date(row.updatedAt).toDateString() === new Date(now).toDateString() ? clockTime(row.updatedAt) : day.format(row.updatedAt)}
        </span>
      ) : (
        !status && state === 'Running' && <span>No estimate</span>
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
  const step = detail(item)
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
          <span className="ov-space truncate" title={item.space.name}>
            {item.space.name}
          </span>
        )}
        <Title item={item} />
        <span className="ov-model">
          <ModelMark meta={row} />
        </span>
        {step !== title && step !== item.state && (
          <span className="ov-detail" title={step}>
            {step}
          </span>
        )}
        {context && <span className="ov-context truncate">{context}</span>}
        <Host item={item} />
        {view === 'Timeline' && <Axis item={item} scale={scale} now={now} />}
        <Timing item={item} now={now} />
        {grouped && liveForecast(item) && row.estimatedPercent != null && (
          <span className="ov-progress" aria-hidden>
            <span style={{ width: row.estimatedPercent + '%' }} />
          </span>
        )}
      </ItemButton>
      <Button size="icon-sm" variant="ghost" aria-label={'Preview ' + title} onClick={preview}>
        <Info />
      </Button>
    </div>
  )
}
