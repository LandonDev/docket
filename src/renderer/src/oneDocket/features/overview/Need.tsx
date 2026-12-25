import { memo, useId } from 'react'
import { PanelRight } from '../../../chrome/icons'
import { BusyLabel, Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { StatusMark } from '../../../components/ui/status'
import { sameData } from '../../../lib/keptValue'
import { linkMay } from '../../../lib/linkMayCore'
import { actionFailed } from '../../../lib/threadActionToast'
import { rowVerb, useBusy } from '../../../surfaces/threads/master/MasterRow'
import { serverWaitsChunk } from '../../../surfaces/chunks'
import type { ThreadRef } from '../../ports'
import { ClearNeed, clearTargets } from '../clearNeed'
import { facts } from './facts'
import type { Need } from './model'
import { owner } from './owner'
import { Place } from './Place'
import { previewKeyDown, Title } from './Thread'

/** An act on a server that waits, answered in the row (surfaces/servers/ThreadWaits.tsx). */
const ThreadWaits = serverWaitsChunk.surface('ThreadWaits')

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
 * One thread that waits on him, in the side column's shape at every width: its name, and under it on the name's
 * text edge its place and what it needs in words (the row's own line, as its tab says it); at the row's end the
 * one act and Clear, both at rest. The view is named Needs you, so a plain ask keeps its amber mark and its
 * words and drops the mark's word; Failed, Stopped and the rest keep theirs. A press on the row opens the
 * thread, where its question or its held item is; a held thread's way on is a press here. Clear puts away the
 * row's own need and performs nothing; where a press would clear nothing, it is drawn off with the reason in its
 * tip (features/clearNeed.tsx).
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
  const fix = useFix(need)
  // an act on a server is answered on its card, here
  const asks = row.status === 'waiting' || (!!row.askNeed && !row.serverAsks)
  const mark = lines.shown ?? { state: 'waiting' as const }
  // "Needs you" is the view's name: the mark and what it needs say the rest.
  const plain = mark.state === 'waiting' && !mark.word && !!lines.reason
  const targets = clearTargets(item, false)
  const said = <StatusMark {...mark} word={plain ? false : mark.word} detail={lines.reason} />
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
          {row.serverAsks ? <ThreadWaits threadId={row.ref.sessionId} fallback={said} className="ov-need-waits" /> : said}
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
        <ClearNeed words targets={targets} title={title} />
        <Button size="icon-sm" variant="ghost" tabIndex={-1} aria-label={'Preview ' + title} onClick={() => inspect(row.ref)}>
          <PanelRight />
        </Button>
      </div>
    </div>
  )
}, sameData)
