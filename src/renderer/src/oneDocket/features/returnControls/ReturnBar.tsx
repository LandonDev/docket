import { useLayoutEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight } from '../../../chrome/icons'
import { IconButton } from '../../../chrome/TitleBar'
import { Button } from '../../../components/ui/button'
import { adjacent, type Result, type Sequence } from './sequence'
import './return.css'

export function ReturnBar({ sequence, back, open }: {
  sequence?: Sequence
  back: () => void
  open: (result: Result) => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  const previous = sequence && adjacent(sequence, -1)
  const next = sequence && adjacent(sequence, 1)
  useLayoutEffect(() => {
    button.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div className="ov-return flex shrink-0 items-center gap-1" role="group" aria-label="Overview results">
      <Button ref={button} variant="ghost" size="sm" aria-label="Back to Overview" onClick={back}>
        <ChevronLeft />
        <span className="ov-back-long">Back to Overview</span>
        <span className="ov-back-short">Overview</span>
        <span className="ov-back-small">Back</span>
      </Button>
      {sequence && (
        <>
          <span role="status" className="ms-1 text-xs tabular-nums text-muted-foreground">
            {sequence.index + 1} of {sequence.order.length}
          </span>
          <IconButton label="Previous result" disabled={!previous} onClick={() => previous && open(previous)}>
            <ChevronLeft />
          </IconButton>
          <IconButton label="Next result" disabled={!next} onClick={() => next && open(next)}>
            <ChevronRight />
          </IconButton>
        </>
      )}
    </div>
  )
}
