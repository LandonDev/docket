import { allows, type Principal } from '@shared/capabilities'
import { pressesAsHim } from './localCaller'

/**
 * Whether a call is his own press (docs/agents/run-plan.md "Only his press"), for every call that decides in his
 * name what threads start: Start, a round's release, a go given with his message (`runPlan.*`). It stands on the
 * local socket's proof (localCaller.ts, plan slice A1), which also refuses these calls a bare socket at the door:
 *
 * - A socket that registered as another computer's link (`peer`) is host code, never a press.
 * - The local socket is his only once it proved it (`pressesAsHim`): his window said this start's window secret, or,
 *   on an isolated copy alone, a proof's script said the copy's owner key; on a host with no window, root opened the
 *   operator's door. The port proves nothing: any process of the machine opens it, a thread's shell among them, and
 *   a socket that names a thread is that thread's whatever else it says.
 * - A paired key is his when it is a client's (his window on another computer, the phone), holds `approve` and is
 *   not waiting for Allow. The MCP facade's keys are another agent's, whatever they hold. A bare local socket
 *   mints no key that holds `approve` (localCaller.ts `BARE_MINT`), so no thread's shell makes itself such a key.
 * - A thread's tool never reaches this: `plan_threads` and the rest run in process as the thread, not on a socket.
 *
 * Rules, not walls (said in the doc too): on the box a thread runs as the same Unix user as the app and can write
 * the database itself, or read a saved key of his from disk (the model plan's slice A3); and a press relayed from
 * his phone through the box to a master on a Mac is the box's word on who pressed (remote/relayServe.ts).
 */
export type Press = { via: string } | { refused: string }

export const notHisPress = (what: string): string => `forbidden: ${what} is his own press, from his window or a paired device of his; a thread, a tool, a script or another computer cannot make it`

export function hisPress(principal: Principal, at: { peer: boolean; operator: boolean }, what: string): Press {
  const no = { refused: notHisPress(what) }
  if (at.peer) return no
  if (principal.kind === 'local') {
    if (!pressesAsHim(principal, at)) return no
    return { via: principal.ownWindow ? 'window' : principal.ownerKey ? 'owner-key' : 'operator' }
  }
  if (principal.audience !== 'client' || principal.caps.includes('pending') || !allows(principal.caps, 'approve')) return no
  return { via: `key:${principal.keyId}` }
}
