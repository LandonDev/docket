import { createHash, timingSafeEqual } from 'node:crypto'
import { allows, type Principal } from '@shared/capabilities'

export const NEED_CLEAR_NOT_HIM =
  'forbidden: only the owner clears a Needs you, from a window of his; a thread, a tool or a computer cannot'

/**
 * Whether this socket is his window, for `session.clearNeed`: clearing hides a need from him, so nothing that
 * raised one may clear it. Null when it is.
 * - A socket that registered as a computer's link (`peer`: `peer.register`) is host code, never a press. The
 *   listener's "peer endpoint" mark is no such test: the phone's socket carries it too (a ticket, no Origin).
 * - The local socket is his window only on a computer that has his desktop and only when it said this boot's
 *   window secret (`Principal.ownWindow`, src/shared/windowProof.ts). The port alone proves nothing: any process
 *   on the machine can open it, a thread's shell among them, with or without a `?thread=` on the URL. On the
 *   headless box no socket is marked: there it is the threads' tool.
 * - A key is his when it is a client's (a window, the phone), holds `approve` and is not waiting for Allow;
 *   the MCP facade's keys are another agent's, whatever they hold. A relayed lane carries the caller's own
 *   audience and capabilities (relayServe.ts), so the same reading holds there.
 * The capability table asks `approve` before this runs for a key; the local socket passes that table whole,
 * which is why the check sits here too.
 */
export function needClearRefusal(principal: Principal, at: { desktop: boolean; peer: boolean }): string | null {
  if (at.peer) return NEED_CLEAR_NOT_HIM
  // An isolated copy's owner (`ownerKey`, src/main/ownerKey.ts) presses as its window would: a proof's script, never on his data.
  if (principal.kind === 'local') return (principal.ownWindow === true && at.desktop) || principal.ownerKey === true ? null : NEED_CLEAR_NOT_HIM
  if (principal.audience !== 'client' || principal.caps.includes('pending') || !allows(principal.caps, 'approve')) return NEED_CLEAR_NOT_HIM
  return null
}

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()

/**
 * Whether `said` is this boot's window secret. Both sides are hashed first, so the compare takes the same time
 * whatever was said and however long it was. A host with no secret (headless, a test that names none) marks no one.
 */
export const saysWindowSecret = (said: string, secret: string | undefined): boolean =>
  !!secret && timingSafeEqual(digest(said), digest(secret))

/**
 * Mark a local socket as his window once it has said the secret (index.ts, the `#window` frame). Only a socket's
 * own principal can carry the mark: never the shared `LOCAL_PRINCIPAL` the host's in-process calls use, never a
 * socket that named a thread, never a key's. A wrong word changes nothing and the socket stays open.
 */
export function markOwnWindow(principal: Principal, shared: Principal, said: string, secret: string | undefined): boolean {
  if (principal.kind !== 'local' || principal === shared || principal.thread !== undefined) return false
  if (!saysWindowSecret(said, secret)) return false
  principal.ownWindow = true
  return true
}
