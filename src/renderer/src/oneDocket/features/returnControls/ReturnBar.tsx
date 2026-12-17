import { useLayoutEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, MessageMultiple, Star } from '../../../chrome/icons'
import { ModelMark, modelMarkName } from '../../../surfaces/threads/ModelMark'
import { TypeGlyph } from '../../../surfaces/threads/TypeGlyph'
import { WorkspaceGlyph, workspaceLook } from '../../../chrome/WorkspaceGlyph'
import { HostGlyph } from '../../../chrome/HostGlyph'
import { Tip } from '../../../components/tip'
import { Button } from '../../../components/ui/button'
import { adjacent, type Result, type Sequence } from './sequence'
import './return.css'

export function ReturnBar({ sequence, back, open }: { sequence?: Sequence; back: () => void; open: (result: Result) => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const previous = sequence && adjacent(sequence, -1)
  const next = sequence && adjacent(sequence, 1)
  useLayoutEffect(() => {
    const back = button.current
    if (!back) return
    back.focus({ preventScroll: true })
    // A cold pane focuses its composer after this bar mounts. Keep the
    // return control until the reader picks a destination.
    const guard = new AbortController()
    const stop = () => guard.abort()
    const options = { capture: true, signal: guard.signal }
    window.addEventListener('pointerdown', stop, options)
    window.addEventListener('keydown', stop, options)
    window.addEventListener('blur', stop, { signal: guard.signal })
    window.addEventListener(
      'focusin',
      (event) => {
        const field = event.target
        if (!(field instanceof Element) || !field.closest('[data-composer-input]')) return stop()
        queueMicrotask(() => {
          if (!guard.signal.aborted && document.activeElement === field) back.focus({ preventScroll: true })
          stop()
        })
      },
      options
    )
    return stop
  }, [])
  const item = sequence?.identities?.[sequence.index]
  const total = sequence?.total ?? sequence?.order.length ?? 0
  const rank = sequence && (sequence.ranks?.[sequence.index] ?? sequence.index + 1)
  const more = !next && sequence && (sequence.ranks?.at(-1) ?? total) < total
  const title = item?.title || 'Untitled thread'
  return (
    <div
      className="ov-return flex items-center gap-1 border-b border-border bg-sidebar px-3"
      role="group"
      aria-label="Overview results"
    >
      <Button ref={button} className="mr-2" variant="ghost" size="sm" aria-label="Back to Overview" onClick={back}>
        <ChevronLeft />
        <span>
          Back<span className="ov-back-long"> to Overview</span>
        </span>
      </Button>
      {item && (
        <>
          {item.isMaster ? (
            <Star aria-label="Master" className="size-4 shrink-0" />
          ) : (
            <TypeGlyph type={item.threadType} className="size-4 shrink-0" />
          )}
          <Tip
            side="bottom"
            label={[title, item.space, item.host, modelMarkName(item.provider, item.model)].filter(Boolean).join(', ')}
          >
            <span className="ov-return-title min-w-0 flex-1 truncate font-medium">{title}</span>
          </Tip>
          <span className="ov-return-facts flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              {item.glyph && item.workspaceId ? (
                <WorkspaceGlyph
                  {...workspaceLook(item.glyph)}
                  projectKey={item.glyph}
                  workspaceId={item.workspaceId}
                  className="size-3.5"
                />
              ) : (
                <MessageMultiple className="size-3.5" />
              )}
              <span className="max-w-40 truncate">{item.space}</span>
            </span>
            {item.host && (
              <span className="flex items-center gap-1">
                <HostGlyph bare environmentId={item.environmentId} />
                <span className="max-w-40 truncate">{item.host}</span>
              </span>
            )}
            <ModelMark meta={item} />
          </span>
        </>
      )}
      {sequence && (
        <>
          <Tip label="Previous result">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-disabled={!previous}
              aria-label="Previous result"
              className="aria-disabled:opacity-50"
              onClick={() => previous && open(previous)}
            >
              <ChevronLeft />
            </Button>
          </Tip>
          <span
            role="status"
            className="text-center text-xs tabular-nums text-muted-foreground"
            style={{ minWidth: `calc(${String(total).length * 2}ch + var(--ov-between, 4ch))` }}
          >
            <span className="ov-rank">{rank}</span>
            <span className="ov-of"> of </span>
            {total}
          </span>
          <Tip label={more ? 'More results are in Overview' : 'Next result'}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-disabled={!next}
              aria-label="Next result"
              aria-description={more ? 'More results are in Overview' : undefined}
              className="aria-disabled:opacity-50"
              onClick={() => next && open(next)}
            >
              <ChevronRight />
            </Button>
          </Tip>
        </>
      )}
    </div>
  )
}
