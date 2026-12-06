import { modelInfo } from './catalog'

/**
 * When a thread compacts itself: one rule for every window size, read by the
 * Claude driver (the CLI's autoCompactWindow) and by the context meter (its
 * warning colour). A thread compacts at 85% of its window, or lower when the
 * window is small enough that 15% would not leave room for the request
 * itself: a 1M window compacts at 850k, a 200k window at 157k.
 */

/** The share of the window a thread fills before it compacts. */
export const COMPACT_SHARE = 0.85

/** Room a request needs above its prompt: Claude Code's 32k max_tokens and an
 *  11k margin for what one turn adds between the CLI's checks. Below a
 *  ~287k window this, not the share, sets the point. */
export const COMPACT_RESERVE = 43_000

/** Claude Code (2.1.280 to 2.1.311) compacts at its autoCompactWindow less
 *  min(max output, 20k) less a 13k summary buffer. */
export const CLAUDE_COMPACT_OFFSET = 33_000

/** The CLI refuses an autoCompactWindow outside these bounds, and a refused
 *  value would leave it compacting only when the API refuses a request. */
export const CLAUDE_COMPACT_WINDOW_MIN = 100_000
export const CLAUDE_COMPACT_WINDOW_MAX = 1_000_000

/** A Standard Claude thread (the 1M window off) keeps itself under 200k. */
export const STANDARD_WINDOW = 200_000

/** The token count at which a thread of this window compacts. */
export function compactionPoint(window: number): number {
  return Math.round(Math.min(window * COMPACT_SHARE, window - COMPACT_RESERVE))
}

/** The autoCompactWindow that makes Claude Code compact at `compactionPoint(window)`. */
export function claudeCompactWindow(window: number): number {
  return clampCompactWindow(compactionPoint(window) + CLAUDE_COMPACT_OFFSET)
}

export function clampCompactWindow(value: number): number {
  return Math.min(CLAUDE_COMPACT_WINDOW_MAX, Math.max(CLAUDE_COMPACT_WINDOW_MIN, Math.round(value)))
}

/** A Claude thread's window: the model's own with the 1M window on, else
 *  Standard's. The driver's compaction point, its context readings and the
 *  meter all read this one. */
export function claudeWindow(session: { model: string; context1m?: boolean }): number {
  if (!session.context1m) return STANDARD_WINDOW
  return modelInfo('claude', session.model.replace(/\[1m\]$/, ''))?.context ?? 1_000_000
}
