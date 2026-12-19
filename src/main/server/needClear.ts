import { allows, type Principal } from '@shared/capabilities'

export const NEED_CLEAR_NOT_HIM =
  'forbidden: only the owner clears a Needs you, from a window of his; a thread, a tool or a computer cannot'

/**
 * Whether this socket is his window, for `session.clearNeed`: clearing hides a need from him, so nothing that
 * raised one may clear it. Null when it is.
 * - A socket that registered as a computer's link (`peer`: `peer.register`) is host code, never a press. The
 *   listener's "peer endpoint" mark is no such test: the phone's socket carries it too (a ticket, no Origin).
 * - The local socket is his window only on a computer that has his desktop and only when no thread's shell
 *   opened it (`Principal.thread`); on the headless box it is the threads' tool.
 * - A key is his when it is a client's (a window, the phone), holds `approve` and is not waiting for Allow;
 *   the MCP facade's keys are another agent's, whatever they hold. A relayed lane carries the caller's own
 *   audience and capabilities (relayServe.ts), so the same reading holds there.
 * The capability table asks `approve` before this runs for a key; the local socket passes that table whole,
 * which is why the check sits here too.
 */
export function needClearRefusal(principal: Principal, at: { desktop: boolean; peer: boolean }): string | null {
  if (at.peer) return NEED_CLEAR_NOT_HIM
  if (principal.kind === 'local') return principal.thread === undefined && at.desktop ? null : NEED_CLEAR_NOT_HIM
  if (principal.audience !== 'client' || principal.caps.includes('pending') || !allows(principal.caps, 'approve')) return NEED_CLEAR_NOT_HIM
  return null
}
