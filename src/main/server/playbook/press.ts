import { allows, type Principal } from '@shared/capabilities'

export const PLAYBOOK_NOT_HIM =
  'forbidden: his playbook is his own to write, from a window of his or a paired device of his; a thread, a tool or a script cannot'

/**
 * Whether this caller may write his playbook page (`playbook.set`, `playbook.addLine`). Null when it may.
 * - A computer's link (`peer`) relays a write its own host already judged, as RulesSync's forward and seed do; the
 *   link is host code. Which computer may write is the box's sync options' to say before this runs
 *   (syncPolicy.ts `policyRefusal`: a given computer holds at most follow and a managed one off, so neither link can
 *   write his page), and ownCaps.ts names the two writes for his own computers.
 * - The local socket is his only when it said this boot's window secret on a computer with his desktop
 *   (`Principal.ownWindow`, src/shared/windowProof.ts), and named no thread: any process on the machine can open the
 *   port, a thread's shell among them. The rule is needClear.ts's, for the same reason.
 * - A key is his when it is a client's (a window, the phone), holds `approve` and is not waiting for Allow; the MCP
 *   facade's keys are another agent's, whatever they hold.
 */
export function playbookPressRefusal(principal: Principal, at: { desktop: boolean; peer: boolean }): string | null {
  if (at.peer) return null
  if (principal.kind === 'local') return principal.ownWindow === true && principal.thread === undefined && at.desktop ? null : PLAYBOOK_NOT_HIM
  if (principal.audience !== 'client' || principal.caps.includes('pending') || !allows(principal.caps, 'approve')) return PLAYBOOK_NOT_HIM
  return null
}
