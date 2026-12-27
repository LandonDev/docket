import type { ForwardResult } from '@shared/contract'
import type { Attachment, SessionMeta, UserTextBy } from '@shared/events'
import type { SessionRegistry } from './sessions'

/**
 * A message into a thread, whatever the thread is doing, as his own composer would send it (his forward, Also send
 * to's copy, and a master's or a parent's message to its thread, whose `by` names it): queued behind a
 * pause, the next turn of a thread at rest, and a steer into an open turn (where the host only queued it, a card
 * being open, sent now). The row is in the thread from here; whether the harness reads a steer now or at the turn's
 * end is the steer's own stamp on that row, which lands later than this answer.
 */
export async function deliverAsPerson(
  registry: Pick<SessionRegistry, 'queueAdd' | 'queueSteer' | 'send'> & Partial<Pick<SessionRegistry, 'steerOutcome'>>,
  target: Pick<SessionMeta, 'id' | 'status'>,
  text: string,
  by: UserTextBy,
  opts: { forward?: boolean; attachments?: Attachment[] } = {}
): Promise<ForwardResult['kind']> {
  // Each send here reports where it went, so each asks the harness's own receipt (a Codex turn/start taken or refused).
  const marks = { by, receipt: true, ...(opts.forward ? { forward: true } : {}), ...(opts.attachments?.length ? { attachments: opts.attachments } : {}) }
  if (target.status === 'paused') {
    registry.queueAdd(target.id, text, marks)
    return 'queued'
  }
  if (target.status !== 'running' && target.status !== 'starting' && target.status !== 'waiting') {
    // The send's own record: handed to a harness, kept in a queue (the running cap, a harness that would not start), or
    // nowhere (stopped while it booted), which is no send at all.
    const outcome = await registry.send(target.id, text, marks)
    if (outcome === 'failed') throw new Error('the message was not delivered')
    return outcome
  }
  const added = registry.queueAdd(target.id, text, { steer: true, ...marks })
  if (added.kind === 'steered') {
    // Into the turn as far as the host knows at once; the harness may still refuse it (Cursor takes no words mid-turn)
    // and it goes back to the queue: the answer waits for that.
    const outcome = await registry.steerOutcome?.(added.id)
    if (outcome === 'failed') throw new Error('the message was not delivered')
    return outcome === 'queued' ? 'queued' : outcome === 'sent' ? 'sent' : 'steered'
  }
  // Send now on the item, its own outcome the answer: held or put back (a compaction ahead of it, a Stop awaiting its
  // receipt, a harness that takes no words mid-turn) is queued; taken into the turn, steered; stopped before a harness
  // took it, or gone from the queue before it went, is no send. Nothing is read off the queue afterwards.
  const outcome = await registry.queueSteer(target.id, added.item.id)
  if (outcome === 'failed') throw new Error('the message was not delivered')
  if (outcome === null) throw new Error('the message left the queue before it went; the thread shows where it stands')
  return outcome === 'queued' ? 'queued' : 'steered'
}


/** What send_to_agent says of a message the thread's host kept in its queue, which is on disk: why it waits. */
export const queuedNote = (paused: boolean): string =>
  paused ? 'queued: the thread is paused; it goes when the person continues it' : 'queued: it goes when the turn it waits behind ends'
