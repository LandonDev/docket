import { memo, useId } from 'react'
import { PanelRight } from '../../../chrome/icons'
import { BusyLabel, Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { StatusMark } from '../../../components/ui/status'
import { sameData } from '../../../lib/keptValue'
import { linkMay } from '../../../lib/linkMayCore'
import { actionFailed } from '../../../lib/threadActionToast'
import { rowVerb, useBusy } from '../../../surfaces/threads/master/MasterRow'
import type { ThreadRef } from '../../ports'
import { HeldTip } from '../../../components/heldTip'
import type { NeedTarget } from '../activity/activity'
import { CLEAR_NEED, ClearNeed, clearHeld, clearTargets, useClearable } from '../clearNeed'
import { facts } from './facts'
import type { Need } from './model'
import { owner } from './owner'
import { Place } from './Place'
import { previewKeyDown, Title } from './Thread'

/** The way on a held thread has: Continue for a paused one, Resume for a stopped one, in the board's own words. */
function useFix(need: Need) {
  const { item } = need
  const meta = item.host?.state === 'online' ? owner(item) : undefined
  const held = meta && (meta.status === 'stopped' || meta.status === 'paused') && linkMay(meta.environmentId, 'session.pause')
  const verb = held ? rowVerb(meta) : null
  const title = item.row.title || 'Untitled thread'
  return { verb, ...useBusy(verb ? () => verb.run().catch((error: unknown) => actionFailed(verb.failed, title, error)) : undefined) }
}

/** Clear where this window may not clear: drawn off, the reason its tip, so the row never jumps when it may. */
function ClearOff({ targets, title }: { targets: readonly NeedTarget[]; title: string }) {
  const why = clearHeld(targets) ?? 'This window may not clear it. Clear it from a computer that manages this one.'
  return (
    <HeldTip held={why}>
      <Button variant="ghost" size="sm" disabled aria-label={`${CLEAR_NEED} for ${title}`} aria-description={why}>
        {CLEAR_NEED}
      </Button>
    </HeldTip>
  )
}

/**
 * One thread that waits on him, in the side column's shape at every width: its name, and under it on the name's
 * text edge its place and what it needs in words (the row's own line, as its tab says it); at the row's end the
 * one act and Clear, both at rest. The view is named Needs you, so a plain ask keeps its amber mark and its
 * words and drops the mark's word; Failed, Stopped and the rest keep theirs. A press on the row opens the
 * thread, where its question or its held item is; a held thread's way on is a press here. Clear puts away the
 * row's own need and performs nothing (features/clearNeed.tsx); where this window may not clear, it is drawn
 * off with the reason in its tip.
 */
export const NeedRow = memo(function NeedRow({ need, open, inspect }: {
  need: Need
  open: (need: Need) => void
  inspect: (ref: ThreadRef) => void
}) {
  const { item, words } = need
  const { row } = item
  const id = useId()
  const title = row.title || 'Untitled thread'
  // What it needs, never why its batch has no finish: that is its block's progress line to say.
  const lines = facts(row.heldBy ? { ...item, row: { ...row, heldBy: null } } : item, words)
  const targets = clearTargets(item, false)
  const clear = useClearable()(targets)
  const fix = useFix(need)
  const asks = row.status === 'waiting' || !!row.askNeed
  const mark = lines.shown ?? { state: 'waiting' as const }
  // "Needs you" is the view's name: the mark and what it needs say the rest.
  const plain = mark.state === 'waiting' && !mark.word && !!lines.reason
  return (
    <div className="ov-need" data-thread-row="">
      <ItemButton
        className="ov-hit"
        data-overview-key={item.key}
        aria-labelledby={id}
        aria-describedby={id + '-need'}
        aria-keyshortcuts="Space"
        onClick={() => open(need)}
        onKeyDown={(event) => previewKeyDown(event, () => inspect(row.ref))}
      />
      <div className="ov-need-name">
        <div id={id}>
          <Title item={item} oneLine />
        </div>
        <div className="ov-need-words" id={id + '-need'}>
          <Place item={item} grouped />
          <StatusMark {...mark} word={plain ? false : mark.word} detail={lines.reason} />
        </div>
      </div>
      <div className="ov-acts">
        {fix.verb ? (
          <Button size="sm" variant="secondary" onClick={fix.press} aria-label={fix.verb.label + ' ' + title}>
            <BusyLabel busy={fix.busy} label={fix.verb.label} />
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => open(need)} aria-label={(asks ? 'Answer ' : 'Open ') + title}>
            {asks ? 'Answer' : 'Open'}
          </Button>
        )}
        {clear ? <ClearNeed words targets={clear} title={title} /> : targets.length > 0 && <ClearOff targets={targets} title={title} />}
        <Button size="icon-sm" variant="ghost" tabIndex={-1} aria-label={'Preview ' + title} onClick={() => inspect(row.ref)}>
          <PanelRight />
        </Button>
      </div>
    </div>
  )
}, sameData)
