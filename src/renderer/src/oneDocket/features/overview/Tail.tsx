import { memo, useLayoutEffect, useRef, type RefObject } from 'react'
import { hostWords } from '@shared/hostState'
import type { EventsPage } from '@shared/wire'
import { tallyRender } from '../../../lib/devRenders'
import { hostStateNow } from '../../../lib/hostState'
import { COLD_OPEN_TAIL_ROWS, sessionStore, useSessionMetaValue } from '../../../lib/tcserver/store'
import { transcriptTailCache } from '../../../lib/tcserver/tailCache'
import type { EventRow } from '../../../lib/tcserver/types'
import { useSessionById } from '../../../lib/threads/agents'
import { AgentTranscript } from '../../../surfaces/AgentTranscript'
import { SurfaceSkeleton } from '../../../surfaces/SurfaceSkeleton'
import type { TailProps } from './Panel'
import { snapshot, useLivePanel } from './live'
import './tail.css'

type Post = { id: string; environmentId: string; through: number; seq: number; line?: string }

type Props = Pick<TailProps, 'onStatus'> & {
  id: string
  live: boolean
  environmentId: string
  offline?: string
  lastPost: RefObject<Post | null>
  paged: RefObject<string | null>
}

// A status post advances the event cursor but makes no transcript block.
// Read the remote page the store kept, then follow posts as they fold.
function useStatus({ id, environmentId, onStatus, lastPost, live }: Props, loaded: boolean) {
  useLayoutEffect(() => {
    if (!live) return
    const previous = lastPost.current
    const post: Post = previous?.id === id && previous.environmentId === environmentId
      ? previous
      : { id, environmentId, through: 0, seq: 0 }
    lastPost.current = post
    onStatus(post.line)
    // A warm cache can span 180 events. Use the same window as a cold
    // open, including when the next push ages the last post out of it.
    function advance(through: number, row?: EventRow) {
      post.through = Math.max(post.through, through)
      const before = post.line
      if (row?.event.type === 'status-update' && row.seq > post.seq) {
        post.seq = row.seq
        post.line = row.event.line.trim() || undefined
      }
      if (post.through - post.seq >= COLD_OPEN_TAIL_ROWS) post.line = undefined
      if (before !== post.line) onStatus(post.line)
    }
    function latest(rows: EventRow[]) {
      const end = rows.findLast(row => !row.ephemeral)
      if (end) advance(end.seq, rows.findLast(row => !row.ephemeral && row.event.type === 'status-update'))
    }
    const off = sessionStore.onEvent((key, row, session) => {
      if (key === id && session.environmentId === environmentId && !row.ephemeral) advance(row.seq, row)
    })
    const cached = transcriptTailCache.getSync(environmentId, id)
    const link = sessionStore.linkFor(id)
    if (cached) latest(cached.rows)
    // Local loads discard the raw rows. Ask only for this tail, once,
    // without a second subscription. A late reply cannot replace a push.
    const controller = new AbortController()
    if (!cached && loaded && link?.profile === 'local' && link.connected) {
      void link.request<EventsPage | EventRow[]>('session.events',
        { sessionId: id, afterSeq: 0, tail: COLD_OPEN_TAIL_ROWS },
        { retry: false, signal: controller.signal }
      ).then(page => {
        if (!controller.signal.aborted) latest(Array.isArray(page) ? page : page.rows)
      }).catch(() => {}) // The tile still has latestStep.
    }
    return () => {
      controller.abort()
      off()
      onStatus(undefined)
    }
  }, [id, environmentId, onStatus, loaded, lastPost, live])
}

// AgentTranscript owns row measurement. A panel follows the end even when a
// new prompt would normally park at the top of a conversation.
function useEnd(hasText: boolean, pageId: string | null, paged: Props['paged']) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const region = box.current
    if (!region) return
    const scroller = region.querySelector<HTMLElement>('.agent-transcript')
    const viewport = scroller ?? region
    let frame = 0
    function fill() {
      frame = 0
      if (!pageId || paged.current === pageId || !viewport.clientHeight ||
          viewport.scrollHeight > viewport.clientHeight) return
      const before = sessionStore.olderBefore(pageId)
      if (!before || before <= 1 || sessionStore.awaitingLocalHead(pageId)) return
      // Stop after the page containing the very next older row. An
      // untargeted loadOlder may keep going to match the full loaded log.
      paged.current = pageId
      void sessionStore.loadOlder(pageId, before - 1)
    }
    const pin = () => {
      const end = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
      scroller?.toggleAttribute('data-clipped', end > 0)
      if (Math.abs(viewport.scrollTop - end) > 1) viewport.scrollTop = end
      if (!end && pageId && paged.current !== pageId && !frame) frame = requestAnimationFrame(fill)
    }
    pin()
    const resize = new ResizeObserver(pin)
    resize.observe(viewport)
    for (const child of viewport.children) resize.observe(child)
    viewport.addEventListener('scroll', pin)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      viewport.removeEventListener('scroll', pin)
    }
  }, [hasText, pageId, paged])
  return box
}

const Transcript = memo(function Transcript(props: Props) {
  const { id, environmentId, offline, live } = props
  if (live) tallyRender('overviewTail')
  const active = useSessionById(live ? id : null)
  const session = live ? active : sessionStore.get(id)
  const current = session?.environmentId === environmentId ? session : undefined
  const phase = current?.load?.phase
  const loaded = !!current?.loaded || phase === 'loaded'
  const blocks = current?.blocks
  useStatus(props, loaded)
  const box = useEnd(!!blocks?.length, live && loaded && !offline ? id : null, props.paged)
  const failed = phase === 'failed' || phase === 'gone'
  return (
    <>
      {offline && <div className="ov-tail-line truncate" title={offline}>{offline}</div>}
      <div className="ov-tail-text" ref={box}>
        {blocks?.length ? (
          // No sessionId here. A glance must not take a saved jump or a
          // scroll position from the full conversation, or load older rows.
          <div inert className="h-full">
            <AgentTranscript blocks={blocks} busy={current?.busy} cwd={current?.cwd}
              harness={current?.harness} liveState={false} />
          </div>
        ) : offline || !live ? null : failed ? (
          <div className="ov-tail-line">Couldn’t load the transcript. Open the thread to retry.</div>
        ) : !loaded ? <SurfaceSkeleton kind="transcript" label="Loading transcript" /> : null}
      </div>
    </>
  )
})

export function Tail({ item, visible, onStatus }: TailProps) {
  const panel = useRef<HTMLDivElement>(null)
  const paged = useRef<string | null>(null)
  const lastPost = useRef<Post | null>(null)
  const { environmentId, ref } = item.row
  const owner = useSessionMetaValue(visible ? ref.sessionId : null, meta => meta.environmentId)
  const matches = owner === environmentId && sessionStore.hostIdOf(environmentId) === ref.host
  const slot = useLivePanel(visible && matches ? ref.sessionId : null, panel)
  const host = item.host
  const away = !host || host.state === 'offline' || host.state === 'stale'
  const state = visible && away ? hostStateNow(environmentId) : null
  const offline = away ? hostWords(state && state.link.is !== 'online' && state.link.is !== 'locked' ? state :
    { name: state?.name || 'The computer', own: false, link: { is: 'offline', since: null } }).sentence : undefined
  return (
    <div ref={panel} className="ov-live">
      {slot ? (
        <Transcript key={item.key} id={ref.sessionId} live={slot !== snapshot}
          {...{ environmentId, offline, onStatus, lastPost, paged }} />
      ) : visible && !matches && (offline || owner ? (
        <div className="ov-tail-line">{offline ?? 'Transcript unavailable'}</div>
      ) : <SurfaceSkeleton kind="transcript" label="Loading transcript" />)}
    </div>
  )
}
