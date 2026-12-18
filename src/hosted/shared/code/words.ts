/**
 * The words of a mailed six-digit code, as every gate that asks for one says them (Meet's gate, a guest link's):
 * a wrong, an expired and a locked code, the digits of what was typed or pasted, and a wait as a clock. No gate's
 * own rules are here: what a refusal means past its words is the gate's to say.
 */

/** How long after a send before another may be asked for. */
export const RESEND_MS = 30_000

/** A refusal of a typed code: its words, and whether the code is dead (`stuck`: only a new code goes on). */
export type CodeRefusal = { words: string; stuck?: boolean }

/** A wrong code: how many tries are left, when the gate says; none left and the code is dead. */
export function wrongCode(left?: number): CodeRefusal {
  if (left === undefined) return { words: 'That code is not right.' }
  if (left <= 0) return { words: 'That code is not right, and no tries are left.', stuck: true }
  return { words: `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` }
}

export const EXPIRED_CODE: CodeRefusal = { words: 'That code has expired.', stuck: true }
export const LOCKED_CODE: CodeRefusal = { words: 'Too many wrong codes.', stuck: true }

/** What was typed as a code: a paste of "418 203" or "Your code: 418203" is the six digits. */
export const digitsOf = (typed: string): string => typed.replace(/\D/g, '').slice(0, 6)

/** A wait as minutes and seconds: 0:30. */
export const clock = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
