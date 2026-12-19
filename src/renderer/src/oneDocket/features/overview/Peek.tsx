import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { hostWords } from '@shared/hostState'
import type { EventsPage } from '@server/shared/wire'
import { useEnvironmentBlock } from '../../../chrome/ConnectionLine'
import { Check, ChevronLeft, Pin, X } from '../../../chrome/icons'
import { Button } from '../../../components/ui/button'
import { Kbd } from '../../../components/ui/kbd'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuGroup } from '../../../components/ui/lazy-menus'
import { borrowComposerDraft } from '../../../lib/composerDrafts'
import { clockTime } from '../../../lib/duration'
import { DUR } from '../../../lib/ease'
import { bareKey, keyHint } from '../../../lib/keys'
import type { Session } from '../../../lib/session'
import { markSessionsSeen } from '../../../lib/sessionSeen'
import { sessionStore } from '../../../lib/tcserver/store'
import { transcriptTailCache } from '../../../lib/tcserver/tailCache'
import type { EventRow } from '../../../lib/tcserver/types'
import { useMetaById, useSessionById, useSessionIfLoaded } from '../../../lib/threads/agents'
import { pendingTranscriptJump, requestTranscriptJump, takeTranscriptJump } from '../../../lib/transcriptJump'
import { workDockPort, workOpenPort } from '../../../lib/workSwitch'
import { LoadLine } from '../../../surfaces/SessionPane'
import { SurfaceSkeleton } from '../../../surfaces/SurfaceSkeleton'
import { useSessionActions, useThreadChat } from '../../../surfaces/threadChat'
import { ChatColumn } from '../../../surfaces/threads/chatSlots'
import { ModelMark } from '../../../surfaces/threads/ModelMark'
import type { FramePorts, ResultRef } from '../../ports'
import { ClearNeed, useClear } from '../clearNeed'
import { PendingStatus } from '../PendingStatus'
import type { ResultsSnapshot } from '../results/entry'
import { useLivePeek } from './live'
import { flatten, type Item } from './model'
import { peekKey } from './SideList'
import { Title } from './Thread'
import './peek.css'

function owner({ row }: Item) {
  const { sessionId, host } = row.ref
  const meta = sessionStore.metaOf(sessionId)
  const current = sessionStore.get(sessionId)
  if (meta?.environmentId !== row.environmentId || sessionStore.hostIdOf(row.environmentId) !== host ||
    (current && (current.id !== sessionId || current.environmentId !== row.environmentId))) return
  return meta
}

function durableResult(rows: readonly EventRow[], sessionId: string) {
  let completion: number | undefined
  for (let i = rows.length - 1; i >= 0; i--) {
    const { seq, event, ephemeral, sessionId: id } = rows[i]
    if (id !== sessionId || ephemeral || !Number.isSafeInteger(seq) || seq <= 0) continue
    if (event.type === 'user-text') break
    if (event.type === 'assistant-text' && !event.delta && event.text.trim()) return seq
    if (event.type === 'turn-complete') {
      if (completion) break
      completion = seq
    }
  }
  return completion
}

// The fold keeps the durable assistant sequence on the block. A turn
// without text can still have a completion row in the cached remote tail.
function loadedResult(session: Session) {
  const { blocks, environmentId, id } = session
  let after = 0
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i]
    if (block.role === 'user') {
      if (!block.seq) return
      after = block.seq
      break
    }
    if (block.role === 'assistant' && !block.streaming && block.text.trim() &&
      block.seq && block.seq > 0 && Number.isSafeInteger(block.seq)) return block.seq
  }
  const cached = transcriptTailCache.getSync(environmentId, id)
  const seq = cached && durableResult(cached.rows, id)
  return seq && seq > after ? seq : undefined
}

async function observe(item: Item) {
  const { sessionId } = item.row.ref
  const link = sessionStore.linkFor(sessionId)
  if (!link || !owner(item)) return
  const page = await link.request<EventRow[] | EventsPage>('session.events', { sessionId, afterSeq: 0, tail: 8 }, { retry: false })
  if (owner(item) && sessionStore.linkFor(sessionId) === link)
    return durableResult(Array.isArray(page) ? page : page.rows, sessionId)
}

async function updatePin(results: NonNullable<FramePorts['results']>, ref: ResultRef, saved: boolean, revision: number) {
  try {
    const outcome = await results.set(ref, saved, revision, crypto.randomUUID())
    if (outcome === 'applied') return
    if (outcome === 'conflict') return 'Saved results changed. Check the list and retry.'
  } catch {
    // A lost connection and a rejected write both allow a fresh attempt.
  }
  return 'Couldn’t update Review later. Check the connection and retry.'
}

function ResultActions({
  item,
  ports,
  results,
  open
}: {
  item: Item
  ports: FramePorts
  results?: ResultsSnapshot
  open: (seq?: number) => void
}) {
  const { row, pins } = item
  const [observed, show] = useState<number>()
  const session = useSessionIfLoaded(row.ref.sessionId)
  const loaded = session?.loaded || session?.load?.phase === 'loaded'
  const [message, say] = useState('')
  const [pending, setPending] = useState(false)
  const host = results?.hosts.find((h) => h.host === row.ref.host)
  const canEdit = host?.state === 'online' && host.writable && host.revision != null
  const eligible = canEdit && item.state === 'Finished' && item.host?.state === 'online'
  const latest = !eligible || !owner(item) ? undefined : loaded ? loadedResult(session) : observed
  useEffect(() => {
    let active = true
    if (eligible && !loaded)
      void observe(item)
        .then((result) => {
          if (active) show(result)
        })
        .catch(() => {
          if (active) say('Couldn’t load this result. Open the thread to retry.')
        })
    return () => {
      active = false
    }
  }, [eligible, loaded, item.key, row.updatedAt])
  async function save(ref: ResultRef, saved: boolean) {
    if (!canEdit || !ports.results || pending) return
    say('')
    setPending(true)
    const error = await updatePin(ports.results, ref, saved, host.revision!)
    if (error) say(error)
    setPending(false)
  }
  const offer = canEdit && latest !== undefined && !pins.some(p => p.ref.seq === latest)
  const label = <><Pin /><span className="ov-action-label">Review later</span></>
  const clear = useClear(item, item.state === 'Needs you')
  return (
    <>
      {clear && <ClearNeed words targets={clear} title={row.title || 'Untitled thread'} />}
      {item.unread && item.host?.state === 'online' && (
        <Button size="sm" variant="ghost" aria-label="Mark read" onClick={() => {
          const meta = owner(item)
          // A master's mark may be one it holds for a thread of its batch (`hushed`): reading the master reads those too.
          const held = flatten(item.children).filter((c) => c.unread && c.row.ref.host === row.ref.host)
          if (meta) markSessionsSeen([row.ref.sessionId, ...held.map((c) => c.row.ref.sessionId)], Math.max(meta.updatedAt, ...held.map((c) => c.row.updatedAt)))
          else say('This thread changed. Check the latest update.')
        }}>
          <Check /><span className="ov-action-label">Mark read</span>
        </Button>
      )}
      {pins.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" aria-label="Review later" />}>
            {label}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {offer && <DropdownMenuItem disabled={pending} onClick={() => save({ ...row.ref, seq: latest }, true)}>
              Save latest result
            </DropdownMenuItem>}
            {pins.map(({ ref, available, ts }) => {
              const time = new Date(ts).toLocaleDateString(undefined, { dateStyle: 'medium' }) + ' ' + clockTime(ts)
              return (
                <DropdownMenuGroup key={ref.seq}>
                  <DropdownMenuItem disabled={!available} onClick={() => open(ref.seq)}>
                    {available ? 'Saved result' : 'Unavailable result'} <time className="tabular-nums" dateTime={new Date(ts).toISOString()}>{time}</time>
                  </DropdownMenuItem>
                  {canEdit && <DropdownMenuItem disabled={pending} aria-label={'Remove saved result from ' + time}
                    onClick={() => save(ref, false)}>Remove</DropdownMenuItem>}
                </DropdownMenuGroup>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : offer ? (
        <Button variant="outline" size="sm" aria-label="Review later" disabled={pending}
          onClick={() => save({ ...row.ref, seq: latest }, true)}>{label}</Button>
      ) : null}
      {message && <p className="ov-action-message" role="status">{message}</p>}
    </>
  )
}

// The covered tab can still own a mounted field. Read it just before
// the shared composer takes its draft. After the composer saves on
// unmount, return edits to that same field if it is still there.
function CoveredDraft({ id }: { id: string }) {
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
function Conversation({ session, offline, anchor }: { session: Session; offline: boolean; anchor?: number }) {
  const actions = useSessionActions()
  const rootRef = useRef<HTMLDivElement>(null)
  const [focused, focus] = useState(false)
  const port = workDockPort.get()
  const chat = useThreadChat({
    session, actions, rootRef, visible: true, focused: focused && !offline, composerFocused: false,
    onFocusPane: noop,
    onOpenFile: port?.openFile ?? noop,
    onOpenDiff: port?.openDiff ?? noop,
    onOpenSession: id => workOpenPort.get()?.(id)
  })
  const slots = chat.renderSlots()
  useLayoutEffect(() => {
    if (anchor === undefined) return
    requestTranscriptJump(session.id, anchor)
    const request = pendingTranscriptJump(session.id)
    return () => {
      if (pendingTranscriptJump(session.id) === request) takeTranscriptJump(session.id)
    }
  }, [session.id, anchor])
  return (
    <div className="flex min-h-0 flex-1 flex-col" ref={rootRef} data-session-drop={session.id}
      onFocus={() => focus(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) focus(false) }}>
      <CoveredDraft id={session.id} />
      <ChatColumn slots={{
        ...slots,
        strip: offline ? null : slots.strip,
        composer: <div inert={offline} aria-disabled={offline || undefined}>{slots.composer}</div>
      }} />
    </div>
  )
}

function ThreadBody({ item, anchor, gone }: { item: Item; anchor?: number; gone: () => void }) {
  const { row, host } = item
  const id = row.ref.sessionId
  const meta = useMetaById(id)
  const block = useEnvironmentBlock(row.environmentId)
  const offline = host?.state !== 'online'
  const matches = meta?.environmentId === row.environmentId && sessionStore.hostIdOf(row.environmentId) === row.ref.host
  const liveId = useLivePeek(matches ? id : null)
  const session = useSessionById(liveId)
  const known = useRef(false)
  useLayoutEffect(() => {
    if (!offline && session?.load?.phase === 'gone') gone()
    else if (matches) known.current = true
    else if (!offline && (known.current || meta)) gone()
  }, [matches, offline, gone, !!meta, session?.load?.phase])
  const loaded = session && session.environmentId === row.environmentId &&
    (session.loaded || session.load?.phase === 'loaded' || session.blocks.length > 0)
  return (
    <>
      {offline && !(loaded && block.degraded) && <p className="px-4 py-2 text-muted-foreground" role="status">
        {hostWords({ name: block.name, own: false, link: { is: 'offline', since: null } }).sentence}
      </p>}
      {loaded ? <Conversation session={session} offline={offline && !block.degraded} anchor={anchor} /> : !offline && (
        <div className="flex min-h-0 flex-1 flex-col">
          {session?.load && <LoadLine name={block.name} load={session.load} onRetry={() => sessionStore.retryLoad(id)} />}
          <div className="min-h-0 flex-1"><SurfaceSkeleton kind="transcript" label="Loading thread" /></div>
        </div>
      )}
    </>
  )
}

type Props = {
  ports: FramePorts
  results?: ResultsSnapshot
  item?: Item
  queued?: Item['pending'][number]
  anchor?: number
  unavailable?: boolean
  pointer: boolean
  open: (seq?: number) => void
  close: () => void
  focusRow: () => void
  gone: () => void
}

export function Peek({ item, queued, ports, results, anchor, unavailable, open, close, focusRow, gone, pointer }: Props) {
  const pane = useRef<HTMLElement>(null)
  const dismiss = (e: React.MouseEvent) => {
    if (e.detail && pane.current) fadePeek(pane.current)
    close()
  }
  return (
    <aside ref={pane} data-thread-preview="" aria-label="Thread peek" className="ov-peek" data-slide={pointer || undefined}
      onKeyDown={e => {
        if (peekKey(e.key, 'peek', false) !== 'focus' || e.defaultPrevented || !bareKey(e) || e.nativeEvent.isComposing ||
          !e.currentTarget.contains(e.target as Node)) return
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) focusRow()
      }}>
      <header className="ov-peek-head">
        <Button size="sm" variant="ghost" className="ov-peek-back" onClick={dismiss}><ChevronLeft />Overview</Button>
        <h2 className="min-w-0 flex-1 truncate">{item ? <Title item={item} /> : queued?.title}</h2>
        {item?.row.model && <span className="ov-peek-model"><ModelMark meta={item.row} effort /></span>}
        {item && <ResultActions key={JSON.stringify([item.key, item.row.updatedAt, item.host?.state, item.state])}
          {...{ item, ports, results, open }} />}
        {!unavailable && <Button size="sm" aria-label="Open thread" onClick={() => open()}>
          Open <Kbd size="sm" aria-hidden>{keyHint('enter')}</Kbd>
        </Button>}
        <Button size="icon-sm" variant="ghost" aria-label="Close peek" onClick={dismiss}><X /></Button>
      </header>
      {queued ? <p className="p-4"><PendingStatus status={queued.status} /></p> :
        unavailable ? <p className="p-4 text-muted-foreground">Unavailable result</p> :
        item && <ThreadBody key={item.key} {...{ item, anchor, gone }} />}
    </aside>
  )
}

// Release the live slot and composer immediately. Only the last painted
// contents fade over the restored list, with their scroll position intact.
function fadePeek(pane: HTMLElement) {
  if (!pane.animate || !pane.parentElement) return
  const copy = pane.cloneNode(true) as HTMLElement
  copy.inert = true
  copy.removeAttribute('data-thread-preview')
  copy.removeAttribute('data-slide')
  copy.setAttribute('aria-hidden', 'true')
  copy.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'))
  copy.classList.add('ov-peek-exit')
  copy.style.width = pane.offsetWidth + 'px'
  pane.parentElement.append(copy)
  const transcript = copy.querySelector('.agent-transcript')
  if (transcript) transcript.scrollTop = pane.querySelector('.agent-transcript')!.scrollTop
  const animation = copy.animate([{ opacity: getComputedStyle(pane).opacity }, { opacity: 0 }], {
    duration: DUR.fast * 1000, easing: getComputedStyle(pane).getPropertyValue('--ease-exit').trim()
  })
  animation.onfinish = animation.oncancel = () => copy.remove()
}
