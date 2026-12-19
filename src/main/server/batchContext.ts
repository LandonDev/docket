/**
 * What a thread of a master's batch opens knowing of its batch (docs/agents/master-threads.md "A batch's threads know
 * their batch"): the `<batch-context>` block of its first message, beside the project block. One pointer to the
 * master's notes, then the batch's other threads on this computer, newest first.
 *
 * It names a thread only where the reader's reach of it is full (`'words'`, SessionRegistry.reachOf): a thread the
 * reader may know the state of, or read only under a job's line, is counted, never named. It holds no path: every
 * pointer is `app_read_thread <id>`, which asks the reach rule again when the reader follows it.
 */
import type { SessionMeta } from '@shared/events'
import { PROMPT_BUDGET } from '@shared/promptBudget'
import { ago } from './threads'
import type { Reach } from './work/scope'

/** The rows the block names at most, as the project block's list does. */
export const BATCH_INDEX_MAX = 8
const TITLE_MAX = 60
/** How long a first message waits on the reach rule for its batch block; what has not answered by then is counted. */
export const BATCH_REACH_WAIT_MS = 3_000
const bytes = (s: string): number => Buffer.byteLength(s, 'utf8')

export interface BatchFacts {
  /** The thread whose first message this is. */
  reader: SessionMeta
  /** Its master's row, where this computer holds it. */
  master: SessionMeta | null
  /** The computer that holds a master this one does not, as `<host>:<id>` names it; null when nobody recorded it. */
  masterHost: string | null
  /** The threads this computer holds; the block keeps the roots of the reader's batch. */
  threads: readonly SessionMeta[]
  /** What the reader's model may have of a thread here. Asked of the master and the rows the block may name alone;
   *  an answer that fails, or comes after `waitMs`, counts as the state. */
  reach: (thread: SessionMeta) => Reach | Promise<Reach>
  waitMs?: number
}

/** A title on one line, inside the block and inside its quotes: no line break, no tag of its own, no double quote,
 *  a bounded length counted in code points, so a cut never leaves half of a pair. */
const titleOf = (s: SessionMeta): string => {
  const t = [...s.title.replace(/[<>]/g, '').replace(/"/g, "'").replace(/\s+/g, ' ').trim()]
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).join('')}…` : t.join('')
}

/** The other root threads of the reader's batch, newest first: never the reader, never a subagent. */
export function batchMates(reader: SessionMeta, threads: readonly SessionMeta[]): SessionMeta[] {
  if (reader.parentId || !reader.masterId) return []
  return threads.filter((s) => !s.parentId && s.masterId === reader.masterId && s.id !== reader.id).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The block, or null for a thread that is in no batch: one with no master, and every subagent. */
export async function batchContext(f: BatchFacts): Promise<string | null> {
  const { reader, master } = f
  if (reader.parentId || !reader.masterId) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'state'>((resolve) => (timer = setTimeout(() => resolve('state'), f.waitMs ?? BATCH_REACH_WAIT_MS)))
  const full = async (s: SessionMeta): Promise<boolean> =>
    (await Promise.race([Promise.resolve().then(() => f.reach(s)).catch(() => 'state' as const), late])) === 'words'
  const mates = batchMates(reader, f.threads)
  const newest = mates.slice(0, BATCH_INDEX_MAX)
  const [readsMaster, ...reads] = await Promise.all([master ? full(master) : false, ...newest.map(full)]).finally(() => clearTimeout(timer))
  const far = !master && f.masterHost ? `${f.masterHost}:${reader.masterId}` : null
  const head = master
    ? readsMaster
      ? [`You are one thread of the batch of master "${titleOf(master)}" (${master.id}).`, `Its notes hold its goal, decisions and pointers: app_read_thread ${master.id} shows them.`]
      : [`You are one thread of a master's batch.`]
    : far
      ? [`You are one thread of the batch of a master on another computer (${far}).`, `Its notes hold its goal, decisions and pointers: app_read_thread ${far} asks that computer for them.`]
      : [`You are one thread of the batch of a master on another computer.`]
  const rows = newest
    .filter((_, i) => reads[i])
    .map((s) => `    · ${s.isMaster ? 'master' : (s.threadType ?? 'thread')}: "${titleOf(s)}" (${s.status}, updated ${ago(s.updatedAt)}) — app_read_thread ${s.id}`)
  const block = (named: readonly string[]): string => {
    const rest = mates.length - named.length
    // A counted thread gets no pointer: no tool lists a batch, and a reader may not open every thread it counts.
    const list = !mates.length
      ? ['No other threads of this batch on this computer yet.']
      : named.length
        ? ['Other threads of this batch on this computer, newest first:', ...named, ...(rest ? [`    · …and ${rest} more`] : [])]
        : [`This batch has ${rest} other ${rest === 1 ? 'thread' : 'threads'} on this computer.`]
    return ['<batch-context>', ...head, ...list, '</batch-context>'].join('\n')
  }
  // The budget holds whatever the titles are made of: the oldest named rows give way and are counted.
  let named = rows
  while (named.length && bytes(block(named)) > PROMPT_BUDGET['firstMessage.batchContext']) named = named.slice(0, -1)
  return block(named)
}
