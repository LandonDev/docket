import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { borrowComposerDraft } from '../../../lib/composerDrafts'
import type { Session } from '../../../lib/session'
import { useSessionById } from '../../../lib/threads/agents'
import { workDockPort, workOpenPort } from '../../../lib/workSwitch'
import { SessionActionsContext, useSessionActions, useThreadChat } from '../../../surfaces/threadChat'
import { ChatFooter } from '../../../surfaces/threads/chatSlots'

/**
 * The covered tab can still own a mounted field. Read it just before the
 * shared composer takes its draft. After the composer saves on unmount,
 * return edits to that same field if it is still there.
 */
export function CoveredDraft({ id }: { id: string }) {
  const release = useRef<() => void>(undefined)
  useLayoutEffect(() => {
    release.current = borrowComposerDraft(id)
  }, [id])
  useEffect(() => () => {
    release.current?.()
    release.current = undefined
  }, [id])
  return null
}

const noop = () => {}

function Bar({ session, offline }: { session: Session; offline: boolean }) {
  const actions = useSessionActions()
  const root = useRef<HTMLDivElement>(null)
  const [focused, focus] = useState(false)
  const port = workDockPort.get()
  const chat = useThreadChat({
    session, actions, rootRef: root, visible: true, focused: focused && !offline, composerFocused: false,
    onFocusPane: noop,
    onOpenFile: port?.openFile ?? noop,
    onOpenDiff: port?.openDiff ?? noop,
    onOpenSession: id => workOpenPort.get()?.(id)
  })
  const slots = chat.renderSlots()
  const paused = session.status === 'paused' || (!session.parentId && !!session.treeHasPaused)
  return (
    <div className="ov-composer" ref={root} data-session-drop={session.id}
      onFocus={() => focus(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) focus(false) }}>
      <CoveredDraft id={session.id} />
      <ChatFooter placement="hidden" slots={{
        ...slots,
        transcript: null,
        // The panel's own line says the step, the time and the percent once. The strip stays only for its
        // Stop and Continue while the thread or its tree is paused.
        strip: !offline && paused ? slots.strip : null,
        composer: <div inert={offline} aria-disabled={offline || undefined}>{slots.composer}</div>
      }} />
    </div>
  )
}

/**
 * The thread's own composer at the foot of a live panel: the one a thread's
 * page has (threadChat.tsx), with its files, model and access, its steer and
 * queue while a turn runs, and Stop. It holds the thread's one draft while
 * the panel is live (lib/composerDrafts.ts), and gives it back to the peek or
 * the thread's page when the panel leaves. A panel with no live transcript
 * has none: a field that could not say what it answers.
 */
export const PanelComposer = memo(function PanelComposer({ id, environmentId, offline }: {
  id: string
  environmentId: string
  /** The thread's computer is out of reach: the bar shows, and takes nothing. */
  offline: boolean
}) {
  // A window with no way to send (a preview, a host that draws no chat) has no bar.
  const actions = useContext(SessionActionsContext)
  const session = useSessionById(actions ? id : null)
  const loaded = session && session.environmentId === environmentId &&
    (session.loaded || session.load?.phase === 'loaded' || session.blocks.length > 0)
  return loaded ? <Bar key={id} session={session} offline={offline} /> : null
})
