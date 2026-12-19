import { memo, useId } from 'react'
import { dueClock, weakRange } from '@shared/etaWords'
import { PanelRight } from '../../../chrome/icons'
import { TruncateTip } from '../../../components/tip'
import { Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { reveal } from '../../../components/ui/reveal'
import { StatusMark } from '../../../components/ui/status'
import { tallyRender } from '../../../lib/devRenders'
import { sameData } from '../../../lib/keptValue'
import { StatusWords } from '../../../surfaces/threads/master/boardParts'
import type { ThreadRef } from '../../ports'
import { estimatedPercent, PassProgress } from '../activity/progress'
import { ClearNeed, clearTargets, useClearable } from '../clearNeed'
import { PendingStatus } from '../PendingStatus'
import { facts, timingStatus } from './facts'
import { batchThreads, liveForecast, reachable, type BatchThread, type Item, type Need } from './model'
import { Place } from './Place'
import { previewKeyDown, Timing, Title } from './Thread'

type Acts = {
  /** Open a thread whole. */
  open: (item: Item) => void
  /** Make a thread of the batch a live panel, or put its panel away. */
  pick: (key: string) => void
  /** Peek at a thread beside the list. */
  inspect: (ref: ThreadRef) => void
}

function Chip({ thread, now, picked, place, pick, inspect }: {
  thread: BatchThread
  now: number
  picked: boolean
  /** The place its master names: a thread in that same repo says it again nowhere. */
  place?: string
} & Pick<Acts, 'pick' | 'inspect'>) {
  const { item, ref, title } = thread
  const lines = item && facts(item)
  const step = lines && (lines.busy || lines.status)
  // The need is said here, on the thread that has it, and cleared here.
  const clear = useClearable()(item ? clearTargets(item, false) : [])
  return (
    <div className="ov-chip-cell group/row" role="listitem">
      <ItemButton
        className="ov-chip"
        data-overview-key={thread.key}
        aria-pressed={item ? picked : undefined}
        aria-keyshortcuts="Space"
        onClick={() => (item ? pick(thread.key) : inspect(ref))}
        onKeyDown={(event) => previewKeyDown(event, () => inspect(ref))}
      >
        {item ? (
          <>
            <Title item={item} />
            <Timing item={item} now={now} compact />
            {item.project !== place && <Place item={item} grouped />}
            {lines?.shown ? (
              <span className="ov-chip-step">
                <StatusMark {...lines.shown} detail={lines.reason} />
              </span>
            ) : (
              step && (
                <TruncateTip text={step}>
                  <span className="ov-chip-step truncate">{step}</span>
                </TruncateTip>
              )
            )}
          </>
        ) : (
          <>
            <span className="ov-title">
              <span className="font-medium">{title || 'Untitled thread'}</span>
            </span>
            <span className="ov-time">
              <PendingStatus status={thread.status ?? 'queued'} />
            </span>
          </>
        )}
      </ItemButton>
      {clear && (
        <span className={'ov-chip-clear ' + reveal('row', { row: true, overlay: true })}>
          <ClearNeed targets={clear} title={title || 'Untitled thread'} />
        </span>
      )}
    </div>
  )
}

/**
 * A master whose batch is at work, read as its board at a glance (surfaces/threads/master): its name and place,
 * its newest status in its own words, one progress line (activity/progress.tsx `PassProgress`: the bar and the
 * percent as one number, the host's estimate for the pass now on that its board prints, the pass's count, and
 * about when the batch is done), and its threads at work as rows of type, name, step and time. A thread that waits
 * on him says so on its own row, once; the master's head says a need only when it is the master's own (`own`).
 * The threads that wait their turn and the ones at rest are the board's alone. One surface: no box in it.
 */
export const Batch = memo(function Batch({
  item,
  own,
  now,
  picked,
  open,
  pick,
  inspect
}: Acts & { item: Item; own?: Need; now: number; picked: readonly string[] }) {
  tallyRender('overviewBatch')
  const { row } = item
  const id = useId()
  const title = row.title || 'Untitled thread'
  const lines = facts(item, own?.words)
  // The master's own status keeps its line; a need's words stand beside its mark.
  const status = lines.status ?? (own?.words ? undefined : lines.reason)
  const { shown } = batchThreads(item)
  const eta = liveForecast(item)
  // About when the batch is done; with no finish, why its computer or its run gives none.
  const when = eta ? weakRange(eta, row.job?.weak, now) || '~' + dueClock(eta.at, now) : timingStatus(item)
  const clear = useClearable()(own ? clearTargets(item, false) : [])
  return (
    <section className="ov-batch" aria-labelledby={id} data-batch={item.key}>
      <div className="ov-batch-head">
        <ItemButton
          className="ov-hit"
          data-overview-key={item.key}
          aria-labelledby={id}
          aria-describedby={id + '-facts'}
          aria-keyshortcuts="Space"
          onClick={() => open(item)}
          onKeyDown={(event) => previewKeyDown(event, () => inspect(row.ref))}
        />
        <div className="ov-batch-words">
          <div id={id}>
            <Title item={item} />
          </div>
          <div className="ov-batch-facts" id={id + '-facts'}>
            <Place item={item} grouped />
            {own && lines.shown && <StatusMark {...lines.shown} detail={own.words} />}
            {status && <StatusWords text={status} size="line" className="line-clamp-2" />}
            <div className="ov-batch-progress">
              <PassProgress pass={item.pass} percent={estimatedPercent(row, reachable(item))} when={when} barClassName="ov-bar" />
            </div>
          </div>
        </div>
        <div className="ov-acts">
          {clear && <ClearNeed targets={clear} title={title} />}
          <Button size="icon-sm" variant="ghost" tabIndex={-1} aria-label={'Preview ' + title} onClick={() => inspect(row.ref)}>
            <PanelRight />
          </Button>
        </div>
      </div>
      {shown.length > 0 && (
        <div className="ov-threads" role="list" aria-label={'Threads at work in ' + title}>
          {shown.map((thread) => (
            <Chip key={thread.key} thread={thread} now={now} picked={picked.includes(thread.key)} place={item.project} pick={pick} inspect={inspect} />
          ))}
        </div>
      )}
    </section>
  )
}, sameData)
