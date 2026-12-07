/** A message that is the /compact command, alone or with its instructions
 *  after it. It runs between turns as the command, never as words inside a
 *  running turn (a steer wraps it, and the harness reads it as text). */
export function isCompactCommand(text: string): boolean {
  return /^\/compact(\s|$)/.test(text.trim())
}

/** What "Compact, then send" puts in the queue: the command, then his message. */
export const COMPACT_COMMAND = '/compact'
