import { X } from '../../../chrome/icons'
import { HeldTip } from '../../../components/heldTip'
import { Button } from '../../../components/ui/button'
import type { NeedTarget } from '../activity/activity'
import { CLEAR_NEED, ClearNeed, clearHeld, useClearable } from '../clearNeed'

const NOT_HERE = 'This window may not clear it. Clear it from a computer that manages this one.'

/**
 * Clear on a row of Overview: the app's own control (features/clearNeed.tsx) where this window may clear, else
 * the same button drawn off with why in its tip, so a row keeps its shape and he sees the need can be cleared
 * elsewhere. Nothing where the row has no need of its own. The off half is a stand-in kept here alone: once the
 * shared control draws itself off, this is that control and no more.
 */
export function Clear({ targets, title, words = false, online }: {
  targets: readonly NeedTarget[]
  title: string
  /** Say "Clear Needs you" in place of the cross, where a bare cross would read as Close. */
  words?: boolean
  /** The thread's computer is in reach, so it is this window's key that may not clear, not the computer. */
  online: boolean
}) {
  const clear = useClearable()(targets)
  if (clear) return <ClearNeed targets={clear} title={title} words={words} />
  if (targets.length === 0) return null
  const why = (!online && clearHeld(targets)) || NOT_HERE
  return (
    <HeldTip held={why}>
      <Button variant="ghost" size={words ? 'sm' : 'icon-xs'} disabled aria-label={`${CLEAR_NEED} for ${title}`} aria-description={why}>
        {words ? CLEAR_NEED : <X />}
      </Button>
    </HeldTip>
  )
}
