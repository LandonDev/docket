import { needEnds } from './needEnds'
import type { MasterBrief, NeedsYou } from './contract-batch'
import type { SessionMeta } from './events'
import type { Eta } from './contract-eta'
import { LIVE_STATUSES } from './session-lifecycle'
import { stepWord } from './stepWord'

/**
 * The rules every reader of a master's brief shares (the Mac's menu bar
 * item, src/shared/mastersMenu.ts; the Masters page, src/shared/mastersPage.ts):
 * the brief as a client holds it, whether a master is at work, what only he
 * can do for it, and the word for its state. Kept apart from the menu's own
 * rules so a window's first paint, which draws the rail's Masters mark,
 * loads these and nothing else.
 */

/** A thread still out of its batch: a turn on, queued for one, or paused (sessions.ts `backgroundOf`'s rule). */
export const threadOut = (status: string): boolean => LIVE_STATUSES.has(status as SessionMeta['status']) || status === 'queued' || status === 'paused'

/** A batch thread as this side holds it. `direct`: its own host said so, on a host that is not its master's. The
 *  master's host keeps only a record of such a thread, so the thread's own word stands over that record, and is
 *  kept when the thread is no longer out (status `done`) for as long as the record still says it is. */
export type HeldThread = MasterBrief['threads'][number] & { direct?: boolean }
export type HeldMaster = Omit<MasterBrief, 'threads'> & {
  threads: HeldThread[]
  /** the failed step and the failed turn he has seen (`stepToken`, `turnToken`): one he has seen does not call him
   *  again when other news makes the master unread */
  seen?: { step?: string; turn?: string }
}

/** Is the master at work: its own turn is on or paused, a thread of its batch is still out, or a step of its batch's
 *  end runs (its harness may be gone while the tests run on: R1-S8). */
export function masterLive(brief: Pick<HeldMaster, 'status' | 'threads' | 'runningStep'>): boolean {
  return LIVE_STATUSES.has(brief.status as SessionMeta['status']) || brief.status === 'paused' || brief.threads.some((t) => threadOut(t.status)) || !!brief.runningStep
}

/** A batch thread at work: a turn on, watching, or queued for a turn. Not done by the batch's own test, and asking
 *  nobody: a waiting one is Needs you, a paused one is his pause, a failed or stopped one is what the board says. */
export const threadAtWork = (status: string): boolean =>
  status === 'starting' || status === 'running' || status === 'watching' || status === 'queued'

/** A thread working now: a turn starting or on, or watching. Narrower than `threadAtWork`: a queued thread is not
 *  done, so its master still reads Running, but it is not working, and the count of working threads leaves it out. */
export const threadWorking = (status: string): boolean =>
  status === 'starting' || status === 'running' || status === 'watching'

/** A batch thread's status in its master's brief: its own, or `watching` while its turn is over and `busy`, a landing
 *  of it or a subagent under it still at work. The batch does not count such a thread done, and a reader that knows
 *  only the older words lists it as at work. */
export const batchThreadStatus = (status: string, busy: boolean | undefined): string =>
  busy && (status === 'idle' || status === 'done') ? 'watching' : status

/** Does this thread count as one working (`threadWorking`, so never a queued one): its own turn, never a
 *  subagent's (its parent stands for it). A thread at rest over its own landing or live subagents is watching, as
 *  in its master's brief (`batchThreadStatus`). A master resting over its batch adds nothing: its threads are the
 *  count. Its own running turn adds one. */
export function ownWork(
  m: { status: string; isMaster?: boolean; parentId?: string | null; landing?: unknown; treeHasLiveWork?: boolean }
): number {
  if (m.parentId) return 0
  if (m.isMaster) return m.status === 'starting' || m.status === 'running' ? 1 : 0
  return threadWorking(batchThreadStatus(m.status, !!m.landing || m.treeHasLiveWork)) ? 1 : 0
}

type BatchBrief = Pick<HeldMaster, 'id' | 'threads' | 'runningStep'>

/** Is anything of this batch at work, at any depth: a thread of it (`threadAtWork`), a step of its end, or the batch
 *  of a sub-master in it (`subs`: the briefs whose `parent` is a master's id). */
export function batchAtWork(brief: BatchBrief, subs?: (masterId: string) => Iterable<BatchBrief>, depth = 0): boolean {
  if (brief.runningStep || brief.threads.some((t) => threadAtWork(t.status))) return true
  if (!subs || depth > 8) return false
  for (const sub of subs(brief.id)) if (batchAtWork(sub, subs, depth + 1)) return true
  return false
}

/** `batchAtWork`'s `subs` over every brief held, on any host. */
export function subsOf(briefs: Iterable<BatchBrief & Pick<HeldMaster, 'parent'>>): (masterId: string) => BatchBrief[] {
  const by = new Map<string, BatchBrief[]>()
  for (const b of briefs) if (b.parent) (by.get(b.parent) ?? by.set(b.parent, []).get(b.parent)!).push(b)
  return (id) => by.get(id) ?? []
}

/**
 * The one rule for a master's shown state: one whose own turn is over (watching, or idle) counts as running while
 * its batch is at work (`batchAtWork`), and falls back the moment the last thread of it is done. Needs you is the
 * reader's to put first.
 */
export function masterRunning(status: string, brief: BatchBrief | undefined, subs?: (masterId: string) => Iterable<BatchBrief>): boolean {
  return (status === 'watching' || status === 'idle') && !!brief && batchAtWork(brief, subs)
}

/**
 * When a master's batch is expected done, for a row that follows it with no board open (the menu bar, the Masters
 * page): the host's finish while the master is at work and its own turn has not failed. None otherwise: a batch at
 * rest has no finish, and a failed master's would promise what it is not working toward.
 */
export function finishOf(brief: Pick<HeldMaster, 'status' | 'threads' | 'failure' | 'eta'>): Eta | null {
  return brief.eta && !brief.failure && masterLive(brief) ? brief.eta : null
}

/** Has the master news he has not seen: the host's read mark, as the rail's dot reads it. A host with no mark never says he saw it. */
export const unread = (brief: Pick<MasterBrief, 'updatedAt' | 'readAt'>): boolean => brief.readAt === undefined || brief.updatedAt > brief.readAt

/** A failure's name for "he has seen this one": the step and when it failed; the failed turn's summary. */
export const stepToken = (brief: Pick<MasterBrief, 'failedStep'>): string | undefined => (brief.failedStep ? `${brief.failedStep.name} ${brief.failedStep.at}` : undefined)
export const turnToken = (brief: Pick<MasterBrief, 'failure'>): string | undefined => (brief.failure && !brief.failure.cap ? [brief.failure.summary, brief.failure.at].filter(v => v !== undefined).join(' ') : undefined)

export const openNeeds = (needs: readonly NeedsYou[], now: number): NeedsYou[] => needs.filter((n) => !needEnds.item(n, now))

/** Every host's masters as this Mac holds them: host → master id → brief. */
export type MastersByHost = Map<string, Map<string, HeldMaster>>

/**
 * Every linked host's masters as the main process holds them (MastersWatch `state`), sent whole to a window.
 * `ready` is false until every host in reach has answered its first ask: the Masters page shows bones until then.
 */
export interface MastersState {
  hosts: { id: string; name: string; up: boolean }[]
  masters: { hostId: string; brief: HeldMaster }[]
  ready: boolean
}

export const EMPTY_MASTERS: MastersState = { hosts: [], masters: [], ready: false }

/** The state's briefs by host, as the rules read them. */
export function heldOf(state: MastersState): MastersByHost {
  const hosts: MastersByHost = new Map()
  for (const { hostId, brief } of state.masters) (hosts.get(hostId) ?? hosts.set(hostId, new Map()).get(hostId)!).set(brief.id, brief)
  return hosts
}

/** One thing only he can do for a master. */
export type MasterNeed =
  /** what the master raised with `needs_you` */
  | { kind: 'item'; id: string; title: string; detail?: string; at: number }
  /** the master's own question or approval */
  | { kind: 'ask' }
  /** a thread of its batch that waits on his answer, on `host` */
  | { kind: 'thread'; id: string; host: string; title: string }
  /** its newest failed step, not yet seen */
  | { kind: 'step'; name: string; at: number }
  /** its own failed turn, not yet seen */
  | { kind: 'failure'; summary: string; at?: number }

/**
 * What he cleared by hand of a master's needs (`needCleared`, src/shared/needEnds.ts), as a reader that
 * holds the threads' records says it: `ask` when the master's own question and its agents' are all
 * cleared, `thread` for a batch thread whose question is, `failure` when the master's own failed turn
 * is: that turn is the thread's own need, so the thread's record covers it until its status moves.
 * `item` is a raised item he has just put away in this window, whose host has not said so yet: the record is the
 * host's own (`batch.clearNeed` drops the item). A failed step is never cleared this way: it keeps its seen mark.
 */
export type ClearedOfMaster = {
  ask?: boolean
  thread?: (thread: HeldMaster['threads'][number]) => boolean
  failure?: boolean
  item?: (item: NeedsYou) => boolean
}

/**
 * Every thing only he can do for a master, in the order `needsHim` says them: the menu says the first, the Masters page lists them all.
 * `cleared` leaves out the questions and the failed turn he cleared by hand; a reader that gives none lists them all.
 */
export function needsOf(brief: HeldMaster, now: number, cleared?: ClearedOfMaster): MasterNeed[] {
  const needs: MasterNeed[] = openNeeds(brief.needs, now).filter((n) => !cleared?.item?.(n)).map((n) => ({ kind: 'item', id: n.id, title: n.title, ...(n.detail ? { detail: n.detail } : {}), at: n.at }))
  if (!needEnds.question(brief.status, brief.asks) && !cleared?.ask) needs.push({ kind: 'ask' })
  for (const t of brief.threads) if (!needEnds.question(t.status, t.asks) && !cleared?.thread?.(t)) needs.push({ kind: 'thread', id: t.id, host: t.host, title: t.title })
  if (brief.failedStep && brief.seen?.step !== stepToken(brief)) needs.push({ kind: 'step', name: brief.failedStep.name, at: brief.failedStep.at })
  if (brief.failure && !brief.failure.cap && brief.seen?.turn !== turnToken(brief) && !cleared?.failure) needs.push({ kind: 'failure', summary: brief.failure.summary, ...(brief.failure.at !== undefined ? { at: brief.failure.at } : {}) })
  return needs
}

/** Does any master need him: the rail's Masters mark, which carries no count. A sub-master's need is its master's row's too, so any is enough. */
export function anyNeeds(hosts: MastersByHost, now: number): boolean {
  for (const masters of hosts.values()) for (const brief of masters.values()) if (needsOf(brief, now).length > 0) return true
  return false
}

/** A need in the menu's words, where it stands alone under a master's title. */
export function needWords(need: MasterNeed): string {
  switch (need.kind) {
    case 'item':
      return need.title
    case 'ask':
      return 'Needs you'
    case 'thread':
      return `${need.title} needs you`
    case 'step':
      return `${stepWord(need.name)} failed`
    case 'failure':
      return need.summary
  }
}

/** A master's state in the status vocabulary's word (docs/DESIGN.md), for a row whose master wrote no status line.
 *  Stopped and Queued are said only of a master listed for its batch's threads still out; a failed one says its failure. */
const STATUS_WORDS: Record<string, string> = {
  starting: 'Working',
  running: 'Working',
  watching: 'Watching',
  paused: 'Paused',
  queued: 'Queued',
  stopped: 'Stopped'
}

/** What a master with no status line of its own says: its state's word, else that it waits on its batch. */
export const stateWords = (status: string): string => STATUS_WORDS[status] ?? 'Waiting on its batch'

/** What a master with no status line says, a step of its batch's end running while its own turn is off: that step
 *  ("Tests running"), not "Stopped" over a batch at work; at rest over a batch at work, Working (`masterRunning`). */
export const restWords = (brief: Pick<HeldMaster, 'id' | 'status' | 'threads' | 'runningStep'>, subs?: (masterId: string) => Iterable<BatchBrief>): string =>
  brief.runningStep && !LIVE_STATUSES.has(brief.status as SessionMeta['status'])
    ? `${stepWord(brief.runningStep.name)} running`
    : stateWords(masterRunning(brief.status, brief, subs) ? 'running' : brief.status)

/** The next moment a row changes with no push: a needs-you item's expiry. Null with none. */
export function nextExpiry(hosts: MastersByHost, now: number): number | null {
  let next: number | null = null
  for (const masters of hosts.values())
    for (const brief of masters.values())
      for (const need of brief.needs) if (need.expiresAt !== undefined && need.expiresAt > now && (next === null || need.expiresAt < next)) next = need.expiresAt
  return next
}
