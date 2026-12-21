import { memo, useId, useState } from 'react'
import { PanelRight } from '../../../chrome/icons'
import { TruncateTip } from '../../../components/tip'
import { Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { reveal } from '../../../components/ui/reveal'
import { StatusMark } from '../../../components/ui/status'
import { tallyRender } from '../../../lib/devRenders'
import { sameData } from '../../../lib/keptValue'
import { causeWords } from '../../../surfaces/threads/master/boardModel'
import { StatusWords } from '../../../surfaces/threads/master/boardParts'
import type { ThreadRef } from '../../ports'
import { estimatedPercent, finishOf, FinishWords, passPercent } from '../activity/progress'
import { ClearNeed, clearTargets } from '../clearNeed'
import { PendingStatus } from '../PendingStatus'
import { MasterBar } from './Bar'
import { facts, timingStatus } from './facts'
import { batchThreads, reachable, type BatchThread, type Item, type Need } from './model'
import { Place } from './Place'
import { previewKeyDown, Timing, Title } from './Thread'

type Acts = {
  /** Open a thread whole. */
  open: (item: Item) => void
  /** Make a thread of the batch a live panel, or put its panel away; a master's own key makes its field live. */
  pick: (key: string) => void
  /** Peek at a thread beside the list. */
  inspect: (ref: ThreadRef) => void
}

function Chip({ thread, now, picked, place, pick, inspect }: {
  thread: BatchThread
  now: number
  /** Its panel stands under the block: the panel says its step, percent and time, so the row keeps its name alone. */
  picked: boolean
  /** The place its master names: a thread in that same repo says it again nowhere. */
  place?: string
} & Pick<Acts, 'pick' | 'inspect'>) {
  const { item, ref, title } = thread
  const lines = item && facts(item)
  const step = lines && (lines.busy || lines.status)
  // The need is said here, on the thread that has it, and cleared here.
  const targets = item ? clearTargets(item, false) : []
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
            <Title item={item} oneLine />
            {!picked && (
              <>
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
            )}
          </>
        ) : (
          <>
            <span className="ov-title" data-one-line="">
              <TruncateTip text={title || 'Untitled thread'}>
                <span className="truncate font-medium">{title || 'Untitled thread'}</span>
              </TruncateTip>
            </span>
            <span className="ov-time">
              <PendingStatus status={thread.status ?? 'queued'} />
            </span>
          </>
        )}
      </ItemButton>
      {item && targets.length > 0 && (
        <span className={'ov-chip-clear ' + reveal('row', { row: true, overlay: true })}>
          <ClearNeed targets={targets} title={title || 'Untitled thread'} />
        </span>
      )}
    </div>
  )
}

/**
 * A master whose batch is at work, read as its board at a glance (surfaces/threads/master): its name and place,
 * its newest status in its own words, one progress line, its threads at work as rows of type, name, step and
 * time, and its own composer. The progress line reads as the side column's card does for the same master, word
 * for word: both take the count from `passCount` and the percent and finish from activity/progress.tsx
 * (`passPercent`, `finishOf`, `FinishWords`). The bar is drawn only with a percent, from that one number; a
 * batch with no finish says "No finish yet" with why in its tip. A thread that waits on him says so on its own
 * row, once; the head says a need only when it is the master's own (`own`). Clear stands beside each need, drawn
 * off with why where this window may not clear (features/clearNeed.tsx). The threads that wait their turn
 * and the ones at rest are the board's alone. One surface: no box in it.
 */
type BatchProps = Acts & {
  item: Item
  own?: Need
  /** The master's newest status line as its host holds it (the brief's `line`, the board's head sentence). */
  line?: string | null
  now: number
  visible: boolean
  /** The batch threads he picked: each has a panel under the block. */
  picked: readonly string[]
  /** The master's composer holds one of the four live fields. */
  bar: boolean
}

function sameItemHead(a: Item, b: Item): boolean {
  if (a === b) return true
  return (
    a.key === b.key &&
    a.count === b.count &&
    a.group === b.group &&
    a.project === b.project &&
    a.repo === b.repo &&
    a.state === b.state &&
    a.working === b.working &&
    a.orphanResult === b.orphanResult &&
    a.unread === b.unread &&
    a.unseen === b.unseen &&
    a.held === b.held &&
    a.master === b.master &&
    a.apart === b.apart &&
    a.host?.state === b.host?.state &&
    sameData(a.pins, b.pins) &&
    sameData(a.pass, b.pass) &&
    sameData(a.space, b.space) &&
    sameData(a.mark, b.mark) &&
    sameData(a.row, b.row)
  )
}

/** Compare only what Batch renders (its head and its active/needing rows), never hundreds of unrendered rested children. */
function sameBatchProps(a: BatchProps, b: BatchProps): boolean {
  if (
    a.line !== b.line ||
    a.now !== b.now ||
    a.visible !== b.visible ||
    a.bar !== b.bar ||
    a.open !== b.open ||
    a.pick !== b.pick ||
    a.inspect !== b.inspect
  ) return false
  if (Boolean(a.own) !== Boolean(b.own) || a.own?.words !== b.own?.words) return false
  if (!sameItemHead(a.item, b.item)) return false
  const sa = batchThreads(a.item).shown
  const sb = batchThreads(b.item).shown
  if (sa.length !== sb.length) return false
  for (let i = 0; i < sa.length; i++) {
    const ta = sa[i]!
    const tb = sb[i]!
    if (ta.key !== tb.key || ta.title !== tb.title || ta.group !== tb.group || ta.status !== tb.status) return false
    if (a.picked.includes(ta.key) !== b.picked.includes(tb.key)) return false
    if (!sameData(ta.ref, tb.ref)) return false
    if (Boolean(ta.item) !== Boolean(tb.item)) return false
    if (ta.item && tb.item && !sameItemHead(ta.item, tb.item)) return false
  }
  return true
}

export const Batch = memo(function Batch({
  item,
  own,
  line,
  now,
  visible,
  picked,
  bar,
  open,
  pick,
  inspect
}: BatchProps) {
  tallyRender('overviewBatch')
  const { row } = item
  const id = useId()
  const title = row.title || 'Untitled thread'
  const [posted, setPosted] = useState<string>()
  // What the master itself needs, in the side column's words for it: its board's raised item, else its agents'
  // question, else its held send.
  const need = own ? own.words || row.askNeed || row.heldNeed : undefined
  const lines = facts(item, need)
  // One status line, the side column's for the same master: what holds it (a limit), else its row's newest step.
  // Where the row has no words of the master's own (at rest over a working batch, with no post since its turn
  // began), its newest status line as its host holds it, else its newest post from its live session, as a panel
  // reads it. A need's words stand beside its mark.
  const said = (row.wait && causeWords(row.wait, row.model ?? '')) || lines.status || (need ? undefined : lines.reason)
  const status = said || [line, posted].find((words) => words && words !== title) || undefined
  const { shown } = batchThreads(item)
  const there = reachable(item)
  const needs = own ? clearTargets(item, false) : []
  const percent = passPercent(estimatedPercent(row, there), item.pass)
  const finish = finishOf(row, there, now)
  // The one word for a computer out of reach or a run gone quiet stands where the time would.
  const word = finish ? undefined : timingStatus(item)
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
            <Title item={item} oneLine />
          </div>
          <div className="ov-batch-facts" id={id + '-facts'}>
            <Place item={item} grouped />
            {own && lines.shown && <StatusMark {...lines.shown} detail={need} />}
            {status && <StatusWords text={status} size="line" className="line-clamp-2" data-master-line="" />}
            <div className="ov-batch-progress">
              {percent != null && (
                <span className="ov-bar" data-progress={percent} aria-hidden>
                  <span style={{ width: percent + '%' }} />
                </span>
              )}
              <span>{item.count}</span>
              {finish ? <FinishWords finish={finish} percent={percent} className="ov-batch-finish" /> : word && <span>{word}</span>}
            </div>
          </div>
        </div>
        <div className="ov-acts">
          {needs.length > 0 && <ClearNeed targets={needs} title={title} />}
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
      <MasterBar item={item} visible={visible} live={bar} pick={pick} onStatus={setPosted} />
    </section>
  )
}, sameBatchProps)
