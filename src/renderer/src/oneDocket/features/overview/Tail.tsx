import { memo, useLayoutEffect, useRef, type RefObject } from 'react'
import { hostWords } from '@shared/hostState'
import { TruncateTip } from '../../../components/tip'
import { tallyRender } from '../../../lib/devRenders'
import { hostStateNow } from '../../../lib/hostState'
import { restoreScrollTop } from '../../../lib/scrollActivity'
import { sessionStore, useSessionMetaValue } from '../../../lib/tcserver/store'
import { useSessionById } from '../../../lib/threads/agents'
import { AgentTranscript } from '../../../surfaces/AgentTranscript'
import { SurfaceSkeleton } from '../../../surfaces/SurfaceSkeleton'
import type { TailProps } from './Panel'
import { snapshot, useLivePanel } from './live'
import { PanelComposer } from './Composer'
import './tail.css'

type Props = Pick<TailProps, 'onStatus'> & {
  id: string
  live: boolean
  environmentId: string
  offline?: string
  paged: RefObject<string | null>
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
    let pinFrame = 0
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
      const clipped = end > 0
      if (scroller && scroller.hasAttribute('data-clipped') !== clipped) scroller.toggleAttribute('data-clipped', clipped)
      if (Math.abs(viewport.scrollTop - end) > 1) restoreScrollTop(viewport, end)
      if (!end && pageId && paged.current !== pageId && !frame) frame = requestAnimationFrame(fill)
    }
    // Defer ResizeObserver pins by one frame so mutating data-clipped or
    // scrollTop never fights AgentTranscript's own ResizeObserver in the same
    // observation cycle (which causes ResizeObserver loop errors under streaming).
    const schedulePin = () => {
      if (!pinFrame) pinFrame = requestAnimationFrame(() => { pinFrame = 0; pin() })
    }
    pin()
    const resize = new ResizeObserver(schedulePin)
    resize.observe(viewport)
    for (const child of viewport.children) resize.observe(child)
    viewport.addEventListener('scroll', pin)
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(pinFrame)
      resize.disconnect()
      viewport.removeEventListener('scroll', pin)
    }
  }, [hasText, pageId, paged])
  return box
}

const Transcript = memo(function Transcript(props: Props) {
  const { id, environmentId, offline, live, onStatus } = props
  if (live) tallyRender('overviewTail')
  const active = useSessionById(live ? id : null)
  const session = live ? active : sessionStore.get(id)
  const current = session?.environmentId === environmentId ? session : undefined
  const phase = current?.load?.phase
  const loaded = !!current?.loaded || phase === 'loaded'
  const blocks = current?.blocks
  const line = live && current ? sessionStore.statusLineOf(current) : undefined
  useLayoutEffect(() => {
    onStatus(line)
    return () => onStatus(undefined)
  }, [line, onStatus])
  const box = useEnd(!!blocks?.length, live && loaded && !offline ? id : null, props.paged)
  const failed = phase === 'failed' || phase === 'gone'
  return (
    <>
      {offline && <TruncateTip text={offline}><div className="ov-tail-line truncate">{offline}</div></TruncateTip>}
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

/** A panel's live slot for its thread, and the words for a computer out of reach. The slot is one of the four
 *  live.ts shares; a thread whose record this window holds under another computer gets none. */
export function usePanelSlot(item: Pick<TailProps['item'], 'row' | 'host'>, visible: boolean, panel: RefObject<HTMLElement | null>) {
  const { environmentId, ref } = item.row
  const owner = useSessionMetaValue(visible ? ref.sessionId : null, meta => meta.environmentId)
  const matches = owner === environmentId && sessionStore.hostIdOf(environmentId) === ref.host
  const slot = useLivePanel(visible && matches ? ref.sessionId : null, panel)
  const host = item.host
  const away = !host || host.state === 'offline' || host.state === 'stale'
  const state = visible && away ? hostStateNow(environmentId) : null
  const offline = away ? hostWords(state && state.link.is !== 'online' && state.link.is !== 'locked' ? state :
    { name: state?.name || 'The computer', own: false, link: { is: 'offline', since: null } }).sentence : undefined
  return { slot, live: !!slot && slot !== snapshot, matches, owner, offline }
}

export function Tail({ item, visible, onStatus }: TailProps) {
  const panel = useRef<HTMLDivElement>(null)
  const paged = useRef<string | null>(null)
  const { environmentId, ref } = item.row
  const { slot, live, matches, owner, offline } = usePanelSlot(item, visible, panel)
  return (
    <div ref={panel} className="ov-live">
      {slot ? (
        <Transcript key={item.key} id={ref.sessionId} live={live}
          {...{ environmentId, offline, onStatus, paged }} />
      ) : visible && !matches && (offline || owner ? (
        <div className="ov-tail-line">{offline ?? 'Transcript unavailable'}</div>
      ) : <SurfaceSkeleton kind="transcript" label="Loading transcript" />)}
      {live && <PanelComposer id={ref.sessionId} environmentId={environmentId} offline={!!offline} />}
    </div>
  )
}
