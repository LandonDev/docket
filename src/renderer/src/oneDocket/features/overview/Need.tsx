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
import { ClearNeed, clearTargets, useClearable } from '../clearNeed'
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

/**
 * One thread that waits on him: whose it is, what it needs in words (the
 * row's own line, the one its tab says), the one act, and Clear, plain at
 * rest. A press on the row opens the thread, where its question or its
 * held item is; Answer says so for a question. A held thread's way on is a
 * press here. Clear puts away the row's own need and performs nothing
 * (features/clearNeed.tsx).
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
  const lines = facts(item, words)
  const clear = useClearable()(clearTargets(item, false))
  const fix = useFix(need)
  const asks = row.status === 'waiting' || !!row.askNeed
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
          <Title item={item} />
        </div>
        <Place item={item} grouped />
      </div>
      <div className="ov-need-words" id={id + '-need'}>
        {lines.shown ? <StatusMark {...lines.shown} detail={lines.reason} wrap /> : <StatusMark state="waiting" />}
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
        {clear && <ClearNeed words targets={clear} title={title} />}
        <Button size="icon-sm" variant="ghost" tabIndex={-1} aria-label={'Preview ' + title} onClick={() => inspect(row.ref)}>
          <PanelRight />
        </Button>
      </div>
    </div>
  )
}, sameData)
