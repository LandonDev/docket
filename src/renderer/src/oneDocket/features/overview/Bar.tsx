import { memo, useContext, useLayoutEffect, useRef } from 'react'
import { ItemButton } from '../../../components/ui/item'
import { sessionStore } from '../../../lib/tcserver/store'
import { useSessionIfLoaded } from '../../../lib/threads/agents'
import { SessionActionsContext } from '../../../surfaces/threadChat'
import { PanelComposer } from './Composer'
import type { Item } from './model'
import { usePanelSlot } from './Tail'

/** The master's newest status post, read from its live session as a panel's is (`statusLineOf`): its block says
 *  it where the activity row has no words of the master's own. */
function Posted({ id, onStatus }: { id: string; onStatus: (line: string | undefined) => void }) {
  const session = useSessionIfLoaded(id)
  const line = session ? sessionStore.statusLineOf(session) : undefined
  useLayoutEffect(() => {
    onStatus(line)
    return () => onStatus(undefined)
  }, [line, onStatus])
  return null
}

/**
 * The master's own composer under its block's thread rows: the one its page has (`PanelComposer`), so he can
 * write to a master from Running. It is one of the four live fields (`live`, model.ts `livePanels`), and holds
 * the master's one draft while it is. Past four, it is one line that a press makes live. It shows no transcript:
 * the block's rows are its body.
 */
export const MasterBar = memo(function MasterBar({ item, visible, live, pick, onStatus }: {
  item: Item
  visible: boolean
  /** The master holds one of the four live fields. */
  live: boolean
  /** Make the master's field live. */
  pick: (key: string) => void
  onStatus: (line: string | undefined) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const actions = useContext(SessionActionsContext)
  const { ref, environmentId, title } = item.row
  const slot = usePanelSlot(item, visible && live && !!actions, box)
  // A window with no way to send (a preview, a host that draws no chat) has no field.
  if (!actions) return null
  return (
    <div ref={box} className="ov-batch-bar" data-live-key={item.key} data-live-id={ref.sessionId}>
      {slot.live ? (
        <>
          <Posted id={ref.sessionId} onStatus={onStatus} />
          <PanelComposer id={ref.sessionId} environmentId={environmentId} offline={!!slot.offline} />
        </>
      ) : (
        <ItemButton variant="outline" size="sm" className="ov-bar-field" onClick={() => pick(item.key)}>
          Message {title || 'this master'}
        </ItemButton>
      )}
    </div>
  )
})
