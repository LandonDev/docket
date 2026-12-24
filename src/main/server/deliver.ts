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
  opts: { forward?: boolean; attachments?: Attachment[]; onRow?: (how?: 'steered') => void; behind?: Promise<unknown> | null } = {}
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
    const outcome = await registry.send(target.id, text, marks, () => opts.onRow?.())
    if (outcome === 'failed') throw new Error('the message was not delivered')
    return outcome
  }
  // `behind`: an earlier message of the same senders still waits for the thread's harness, so this one waits in the
  // thread's queue for that, then goes the same way.
  const added = registry.queueAdd(target.id, text, { ...(opts.behind ? {} : { steer: true }), ...marks })
  if (added.kind === 'steered') {
    opts.onRow?.('steered')
    // Into the turn as far as the host knows at once; the harness may still refuse it (Cursor takes no words mid-turn)
    // and it goes back to the queue: the answer waits for that.
    const outcome = await registry.steerOutcome?.(added.id)
    if (outcome === 'failed') throw new Error('the message was not delivered')
    return outcome === 'queued' ? 'queued' : outcome === 'sent' ? 'sent' : 'steered'
  }
  // Send now on the item, its own outcome the answer: held or put back (a compaction ahead of it, a Stop awaiting its
  // receipt, a harness that takes no words mid-turn) is queued; taken into the turn, steered; stopped before a harness
  // took it, or gone from the queue before it went, is no send. Nothing is read off the queue afterwards.
  if (opts.behind) {
    opts.onRow?.()
    await opts.behind
  }
  const outcome = await registry.queueSteer(target.id, added.item.id, () => opts.onRow?.())
  if (outcome === 'failed') throw new Error('the message was not delivered')
  if (outcome === null) throw new Error(LEFT_QUEUE)
  return outcome === 'queued' ? 'queued' : 'steered'
}

/** Why a queued message has no outcome of its own: the queue let it go at a turn's end, or someone took it out. */
export const LEFT_QUEUE = 'the message left the queue before it went; the thread shows where it stands'

/** A thread's message its host answered for (`acceptAsPerson`): where it went at once, or that it is on the thread
 *  (`stored`) and where it went after that (`went`, which rejects with why it was not delivered). */
export type Accepted = { kind: ForwardResult['kind']; went?: undefined } | { kind: 'stored'; went: Promise<ForwardResult['kind']> }

/** The last message each thread is taking in, and the one still on its way to a harness that boots. */
const taking = new Map<string, Promise<unknown>>()
const booting = new Map<string, Promise<unknown>>()

/**
 * `deliverAsPerson` for a thread that writes to another (send_to_agent, here or from another computer): answered once
 * the message is on the thread, as a row or in its queue, and any refusal is known. The harness boots and takes it
 * behind the answer; the caller keeps `went` and tells the sender of a message that did not go. One thread takes
 * messages in one at a time, so two sends land in the order they were made.
 */
export function acceptAsPerson(
  registry: Parameters<typeof deliverAsPerson>[0] & Pick<SessionRegistry, 'get' | 'lastEvents'>,
  target: Pick<SessionMeta, 'id' | 'status'>,
  text: string,
  by: UserTextBy
): Promise<Accepted> {
  const { id } = target
  const take = async (): Promise<Accepted> => {
    let onRow = (_how?: 'steered'): void => {}
    const row = new Promise<'row' | 'steered'>((resolve) => (onRow = (how) => resolve(how ?? 'row')))
    // Its status now, not when the call came in: the message ahead of this one may have opened a turn.
    const went = deliverAsPerson(registry, registry.get(id) ?? target, text, by, { onRow, behind: booting.get(id) ?? null }).catch((err: unknown) => {
      if (err instanceof Error && err.message === LEFT_QUEUE) return tookByQueue(registry, id, text, err)
      throw err
    })
    const first = await Promise.race([row, went])
    if (first !== 'row' && first !== 'steered') return { kind: first }
    // One step of the loop: a message whose outcome is known by now (it waits behind the running cap) says so.
    const quick = await Promise.race([went, new Promise<null>((resolve) => setImmediate(() => resolve(null)))])
    if (quick) return { kind: quick }
    if (first === 'row') {
      const out = went.then(() => {}, () => {})
      booting.set(id, out)
      void out.then(() => booting.get(id) === out && booting.delete(id))
    }
    return { kind: 'stored', went }
  }
  const mine = (taking.get(id) ?? Promise.resolve()).then(take)
  const settled = mine.catch(() => {})
  taking.set(id, settled)
  void settled.then(() => taking.get(id) === settled && taking.delete(id))
  return mine
}

/** Off the queue with no outcome of its own: a turn's end let it go, so its row comes, or someone took it out. */
async function tookByQueue(registry: Pick<SessionRegistry, 'lastEvents'>, id: string, text: string, gone: Error): Promise<'sent'> {
  for (let tries = 0; tries < 10; tries++) {
    if (registry.lastEvents(id, 200).some((r) => r.event.type === 'user-text' && r.event.text === text)) return 'sent'
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw gone
}

/** What send_to_agent says of a message the thread's host kept in its queue: why it waits. */
export const queuedNote = (paused: boolean): string =>
  paused ? 'queued: the thread is paused; it goes when the person continues it' : 'queued: it goes when the turn it waits behind ends'
