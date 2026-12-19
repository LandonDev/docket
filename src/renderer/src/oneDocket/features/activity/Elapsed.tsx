import { useRef } from 'react'
import { useDocumentVisible, usePaneVisible } from '../../../hooks/paneVisibility'
import { tallyRender } from '../../../lib/devRenders'
import { duration } from '../../../lib/duration'
import { useOnScreen } from '../../../lib/onScreen'
import { useClock, useSlowClock, useStillClock } from '../../../lib/turnClock'
import { elapsedAt, type ActivityRow } from './activity'

/**
 * A row's working time: the one part of a row the second hand moves. While
 * its clock runs and the text can be seen (on screen or near it, the window
 * and its pane shown) it reads the shared second hand, so a tick renders this
 * span alone; out of sight in a shown window the half-minute hand keeps its
 * text, and in a hidden window no hand moves at all. A still span reads no
 * clock. Mount it only for a row that has a time (`clocked`): a span that
 * comes after the mount is never watched, and would tick off screen.
 */
export function Elapsed({ row }: { row: Pick<ActivityRow, 'activeSince' | 'activeElapsed'> }) {
  tallyRender('activityElapsed')
  const ref = useRef<HTMLSpanElement>(null)
  const onScreen = useOnScreen(ref)
  const shown = useDocumentVisible()
  const pane = usePaneVisible()
  const runs = row.activeSince != null
  const seen = runs && onScreen && shown && pane
  const second = useClock(seen)
  const half = useSlowClock(runs && !seen && shown)
  const still = useStillClock(runs && !shown)
  const ms = elapsedAt(row, second || half || still)
  return ms == null ? null : <span ref={ref}>{duration(ms)}</span>
}
