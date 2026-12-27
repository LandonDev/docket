import { writtenByOwner, type Attachment, type SessionMeta, type UserTextBy } from '@shared/events'
import type { ClientRequest, ForwardFilesLeft, ForwardResult } from '@shared/contract'
import { composeForward, forwardedPlain, parseForward, type ForwardFrom } from '@shared/forward'
import { sessionScopeOf } from '@shared/work/ids'
import { materialOrigin } from './apptools'
import { deliverAsPerson } from './deliver'
import type { SessionRegistry } from './sessions'
import { scopeFactsOf, withinFence } from './work/scope'

/**
 * "Send to thread…" and "Report to Docket" (session.forward): one message of
 * one thread put into another as the person's own message there, by his
 * press alone. Asked of the RECEIVING thread's host.
 *
 * - The message. A thread of this host is read from its own log by `seq`;
 *   one on another host comes with its words, carried by the window that
 *   holds both.
 * - His send. A caller that is not the owner is refused; the row is stamped
 *   as his (`by`), and it lands as anything he types does: into an open turn
 *   as a steer, into a paused thread's queue, else as a turn of its own.
 * - The fence (docs/agents/work-scope.md). His press carries the quoted words
 *   across it and nothing more: the reference (the thread and the row, which
 *   `app_read_thread` opens) goes only where the receiver may already read
 *   that thread (`withinFence`; on another host, only a thread
 *   `app_read_thread` already answers it for). A Work thread's words go
 *   under the material line to every receiver, fenced or not, and the block
 *   keeps where they came from, so that goes on with the stored row however
 *   many threads it passes through. A press opens no read the fence does not.
 * - Whose send it is rests on the socket's principal, as `session.send`'s
 *   does: a local socket that names no thread is his window. A process on
 *   this machine that connects as one can already send any words as his;
 *   this method gives it nothing more.
 */

/** The request's params (src/shared/contract.ts): `from.text` beside `from.seq` is a whole reply of several rows, `seq` its last. */
export type ForwardArgs = Extract<ClientRequest, { method: 'session.forward' }>['params']

export interface ForwardDeps {
  registry: SessionRegistry
  /** this host */
  environmentId: string
  /** another host by name */
  hostName?: (environmentId: string) => string | null | undefined
  /** what `app_read_thread` takes for a thread on another host that `target` reads there (one it started, or holds in its batch); null when it reads none */
  farRef?: (target: SessionMeta, environmentId: string, sessionId: string) => string | null
}

export const FORWARD_NOT_OWNER = 'forbidden: only the owner sends a message on to another thread'

/**
 * A person's message that was itself sent on, as it goes on again: its plain
 * words (the first thread's id, row and read line stay behind), and what the
 * quote inside it still is: a thread's words (or of no recorded writer)
 * where it was, and material where it came as material. Sending it on through a thread of his own never
 * makes a Work thread's words his.
 */
function sentOn(text: string): { quote: string; wrote?: 'thread' | 'unknown'; material?: string } {
  const inner = parseForward(text)
  if (!inner) return { quote: text }
  return { quote: forwardedPlain(inner), ...(inner.from.wrote !== 'person' ? { wrote: inner.from.wrote } : {}), ...(inner.material ? { material: inner.material } : {}) }
}

/** The message, its writer, what the receiver may know of its thread, and its files where they ride. */
function sourceOf(deps: ForwardDeps, target: SessionMeta, from: ForwardArgs['from']): { quote: string; from: ForwardFrom; material: string | null; files?: Attachment[] } {
  const { registry } = deps
  if (from.environmentId && from.environmentId !== deps.environmentId) {
    if (!from.text?.trim()) throw new Error('a message from another computer comes with its words')
    const threadId = from.seq !== undefined ? (deps.farRef?.(target, from.environmentId, from.sessionId) ?? null) : null
    const host = deps.hostName?.(from.environmentId)
    // His own message there may be one he sent on: the window carries it as it is stored, with its row's mark, and it is
    // read here as a local row is (marked false: his words, whatever their shape).
    const again = from.wrote === 'person' && from.forward !== false ? sentOn(from.text) : { quote: from.text }
    // Where a Work thread's words first came from stays, whatever thread they passed through since.
    const material = again.material ?? (from.work ? 'Work' : null)
    return {
      quote: again.quote,
      from: { title: from.title ?? '', wrote: again.wrote ?? from.wrote ?? 'unknown', ...(threadId ? { ref: { threadId, seq: from.seq! } } : {}), ...(host ? { host } : {}) },
      material
    }
  }
  const source = registry.get(from.sessionId)
  if (!source) throw new Error(`unknown session: ${from.sessionId}`)
  if (source.id === target.id) throw new Error('a message is sent on to another thread, not back into its own')
  let quote = from.text ?? ''
  let wrote: ForwardFrom['wrote'] = from.wrote ?? 'unknown'
  let carried: string | null = null
  let files: Attachment[] = []
  if (from.seq !== undefined) {
    const event = registry.eventAt(source.id, from.seq)?.event
    // The row says who wrote it, and gives the words unless the caller carried more than the one row (a whole reply, which ends on it).
    if (event?.type === 'user-text') {
      // A row with no stamp is from before rows said who wrote them: his or a thread's, not known.
      wrote = !event.by ? 'unknown' : writtenByOwner(event.by) ? 'person' : 'thread'
      // His own message may be one he sent on: only a row stamped his, and marked a forward (or from before the mark),
      // is read as one; his own text shaped like one is his words.
      const again = wrote === 'person' && event.forward !== false ? sentOn(event.text) : { quote: event.text }
      quote ||= again.quote
      wrote = again.wrote ?? wrote
      carried = again.material ?? null
      // His files go with his words; a thread reference stays a token in the text, never a file.
      files = (event.attachments ?? []).filter((a) => a.kind !== 'thread')
    } else if (event?.type === 'assistant-text' && !event.delta) {
      quote ||= event.text
      wrote = 'thread'
    } else throw new Error(`row ${from.seq} of "${source.title}" is not a message`)
  }
  if (!quote.trim()) throw new Error('there is no message to send')
  const mayRead = from.seq !== undefined && filesRide(deps, target, source)
  return {
    quote,
    from: { title: source.title, wrote, ...(mayRead ? { ref: { threadId: source.id, seq: from.seq! } } : {}) },
    // The files ride where the receiver may read their thread (the fence's rule; the picker says when they stay).
    ...(mayRead && files.length ? { files } : {}),
    // Where a Work thread's words first came from stays, whatever thread they passed through since.
    material: carried ?? (sessionScopeOf(source) === 'work' ? materialOrigin(registry, source) : null)
  }
}

/** Whether the files of a row of `source` ride to `target`: only where the receiver may read that thread. The send
 *  (sourceOf) and the picker's preview (forwardFilesLeft) ask this one rule. */
const filesRide = (deps: ForwardDeps, target: SessionMeta, source: SessionMeta): boolean => withinFence(scopeFactsOf(deps.registry), target, source, 'read')

/**
 * session.forwardFiles: the names of a row's files that would stay behind if it went to `sessionId` now, by the
 * send's own rule, so the picker names exactly the files that do not go.
 */
export function forwardFilesLeft(deps: ForwardDeps, args: { sessionId: string; from: { sessionId: string; seq: number } }, by: UserTextBy): ForwardFilesLeft {
  if (!writtenByOwner(by)) throw new Error(FORWARD_NOT_OWNER)
  const target = deps.registry.get(args.sessionId)
  const source = deps.registry.get(args.from.sessionId)
  if (!target || !source) throw new Error(`unknown session: ${!target ? args.sessionId : args.from.sessionId}`)
  const event = deps.registry.eventAt(source.id, args.from.seq)?.event
  const files = event?.type === 'user-text' ? (event.attachments ?? []).filter((a) => a.kind !== 'thread') : []
  return { left: files.length && !filesRide(deps, target, source) ? files.map((a) => a.name) : [] }
}

/** The text the receiver reads for a forward; apart from the send so a test reads it. */
export function forwardText(deps: ForwardDeps, target: SessionMeta, args: ForwardArgs): string {
  return forwardOf(deps, target, args).text
}

/** A forward's text and the files that ride with it. */
function forwardOf(deps: ForwardDeps, target: SessionMeta, args: ForwardArgs): { text: string; files?: Attachment[] } {
  const { quote, from, material, files } = sourceOf(deps, target, args.from)
  return { text: composeForward({ words: args.words, quote, from, report: args.report, material }), ...(files ? { files } : {}) }
}

/**
 * `deliverAsPerson` for a message that is on the thread's record or not sent at all (his notes on the looks, which
 * the answer stamps as sent): the queue is no record of his notes, so nothing is left in it. A paused thread
 * takes none; a steer the host could only queue (a compaction ahead of it, a Stop awaiting its receipt) is taken
 * back out. Null says nothing was sent and nothing waits.
 */
export async function deliverOnRecord(
  registry: Pick<SessionRegistry, 'queueAdd' | 'queueSteer' | 'queueList' | 'queueRemove' | 'send'>,
  target: Pick<SessionMeta, 'id' | 'status'>,
  text: string,
  by: UserTextBy
): Promise<'sent' | 'steered' | null> {
  if (target.status === 'paused') return null
  if (target.status !== 'running' && target.status !== 'starting' && target.status !== 'waiting') {
    // Stopped while it booted: the row is written, and nothing was sent.
    return (await registry.send(target.id, text, { by })) === 'failed' ? null : 'sent'
  }
  // What he had queued himself stays his, the same words included.
  const before = new Set(registry.queueList(target.id).map((m) => m.id))
  const added = registry.queueAdd(target.id, text, { steer: true, by, passing: true })
  // Its own outcome first: a send that went nowhere (stopped while its harness booted) or an item no longer here is no send.
  const outcome = added.kind === 'queued' ? await registry.queueSteer(target.id, added.item.id) : 'sent'
  if (outcome === 'failed' || outcome === null) return null
  // This send's own item, still queued with no row of its own (`stored` marks one whose row is written and only its
  // delivery waits): under the id it was queued with, or the one a failed steer put it back under.
  const waiting = registry.queueList(target.id).filter((m) => !before.has(m.id) && !m.stored && m.text === text)
  for (const m of waiting) registry.queueRemove(target.id, m.id)
  return waiting.length ? null : 'steered'
}

export async function forwardMessage(deps: ForwardDeps, args: ForwardArgs, by: UserTextBy): Promise<ForwardResult> {
  if (!writtenByOwner(by)) throw new Error(FORWARD_NOT_OWNER)
  const { registry } = deps
  const target = registry.get(args.sessionId)
  if (!target) throw new Error(`unknown session: ${args.sessionId}`)
  // A send would bring an archived thread back; he restores it himself.
  if (target.archived) throw new Error(`"${target.title}" is archived`)
  const { text, files } = forwardOf(deps, target, args)
  return { kind: await deliverAsPerson(registry, target, text, by, { forward: true, ...(files ? { attachments: files } : {}) }) }
}

/** Why a copy of Also send to did not go: the thread he picked as a master was archived or unpinned since. */
export const NO_LONGER_A_MASTER = 'no longer a master'

/**
 * Also send to (session.alsoSend): his message, copied to a master he picked, as that master's composer would send
 * it. The host takes it only while the thread is still a master and not archived, judged here as the copy goes: one
 * he archived on another device a moment before stays archived (a send would bring it back), whatever the sending
 * window last heard. The answer says where it went.
 */
export async function deliverToMaster(registry: SessionRegistry, sessionId: string, text: string, by: UserTextBy): Promise<ForwardResult> {
  if (!writtenByOwner(by)) throw new Error('forbidden: only the owner sends a copy to his masters')
  const target = registry.get(sessionId)
  if (!target) throw new Error(`unknown session: ${sessionId}`)
  if (!target.isMaster || target.parentId || target.archived) throw new Error(NO_LONGER_A_MASTER)
  return { kind: await deliverAsPerson(registry, target, text, by) }
}

export { deliverAsPerson }
