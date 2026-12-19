import { allows, type Principal } from '@shared/capabilities'

/**
 * Whether a call is his own press (docs/agents/run-plan.md "Only his press"): the check `session.clearNeed` makes
 * (needClear.ts), given a general name for every call that decides in his name what threads start: Start, a round's
 * release, a go given with his message (`runPlan.*`).
 *
 * - A socket that registered as another computer's link (`peer`) is host code, never a press.
 * - The local socket is his only on a computer with his desktop, and only once it said this boot's window secret
 *   (`ownWindow`, src/shared/windowProof.ts). Any process of the machine can open the port, a thread's shell among
 *   them. On the headless box nothing on the local socket is his. An isolated copy's proof script may say the copy's
 *   owner key (`ownerKey`, plan slice A1), which exists only where the data is not his.
 * - A paired key is his when it is a client's (his window on another computer, the phone), holds `approve` and is
 *   not waiting for Allow. The MCP facade's keys are another agent's, whatever they hold. A relayed lane carries the
 *   caller's own audience and capabilities (relayServe.ts), so the same reading holds there.
 * - A thread's tool never reaches this: `plan_threads` and the rest run in process as the thread, not on a socket.
 *
 * What it does not close: on the box a thread runs as the same Unix user as the app and can read and write the
 * database itself. The press is a wall on the socket and a rule on the disk (the model plan's slice A3).
 */
export type Press = { via: string } | { refused: string }

export const notHisPress = (what: string): string => `forbidden: ${what} is his own press, from his window or a paired device of his; a thread, a tool, a script or another computer cannot make it`

export function hisPress(principal: Principal, at: { desktop: boolean; peer: boolean }, what: string): Press {
  const no = { refused: notHisPress(what) }
  if (at.peer) return no
  if (principal.kind === 'local') {
    if (principal.thread !== undefined) return no
    if (principal.ownWindow === true && at.desktop) return { via: 'window' }
    // The isolated copy's owner key (slice A1): read loosely until that field lands on the type.
    if ((principal as { ownerKey?: unknown }).ownerKey === true) return { via: 'owner-key' }
    return no
  }
  if (principal.audience !== 'client' || principal.caps.includes('pending') || !allows(principal.caps, 'approve')) return no
  return { via: `key:${principal.keyId}` }
}
