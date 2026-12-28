import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { antigravityOfferedHere } from '@shared/antigravity'
import { CATALOG, type ProviderId } from '@shared/catalog'
import type { ProjectMeta, ThreadType, WorkspaceMeta } from '@shared/domain'
import type { WorkspaceLink } from '@shared/contract-work-links'
import type { LinkFrom, SessionMeta } from '@shared/events'
import { builtInSector, CROSS_JOB_CHATS, FAR_JOB, farJobId, fencedSession, NotBuilt, ONE_KIND_WITHHELD, SectorKeySchema, parseWorkSettings, projectPressRequired, projectThread, protectedBatchThread, sessionScopeOf, workAdmissionFor, workspaceKindOf, WORK_HOME, WORK_SETTING_KEY, type CanvasSource, type MentionReach, type WorkDesktop, type WorkScope } from '@shared/work'
import { WORK_PROVIDERS } from '@shared/work/providers'
import { configureAddonScope } from '../addons/scope'
import { configureOpenServers } from '../openServers'
import { workRoot } from '../workRoot'
import { isWorker } from '../../worker'
import type { SectorAuthorization } from './modules'
import type { ScopePart, WorkDeps } from './ctx'
import { rowOf } from './sessionRow'
import { codeSideIs, keySectorsOf, linked, linksOfCode, LOST_JOB, notLinkedWords, otherJobWords, WORK_OFF, type LinkSide } from './links/rule'
import { scopeLinks } from './links/rows'
import { MSFORM_UNATTENDED_WITHHELD } from '@shared/work/msforms'
import { readGate, type KeptJob } from '../fleet/keptJobs'

export { ONE_KIND_WITHHELD } from '@shared/work'
export { codeSideIs, LOST_JOB, notItsProjectWords, notLinkedWords, otherJobWords } from './links/rule'

/**
 * What a Work thread is (docs/agents/work.md "Scope"). Three things decide
 * it, once, when the row is made (`stampScope`, called by
 * SessionRegistry.create): the workspace is a Work workspace; the create
 * asked for a Work Chat; or **the thread's parent or starter is a Work
 * thread**. The last one is the rule that scope follows the parent: a
 * thread a Work thread spawns or starts is a Work thread of the same
 * workspace, or it is refused. It is never a code thread, which would load
 * the person's own MCP servers and sending keys.
 *
 * Code branches on the row (`session.scope === 'work'`), never on the
 * switch; the switch only decides whether a Work thing can be made.
 */

/** What the rule reads: rows, never a live handle. */
export interface ScopeFacts {
  workspaces(): WorkspaceMeta[]
  project(id: string): ProjectMeta | null
  session(id: string): SessionMeta | null
  /** the workspace links this host holds, its own and its copies (links/store.ts); absent: none */
  links?(): readonly WorkspaceLink[]
  /** this host's environment id, for the links; absent: the one `setLinkSource` gave */
  host?: string
  /** whether a thread is the one kind now: its job's stamp (db.ts `session_one_kind`) and his switch not off (sessions.ts `kindLive`); absent: none is */
  oneKind?(sessionId: string): boolean
  /** what is recorded for a plain repo thread (db.ts `session_job`): a job by its id here, or `EVERY_JOB`; absent or null: it carries none */
  carried?(sessionId: string): string | null
  /** whether a job gives its things to the plain threads of its repos (his "Keep work and code apart" is off); absent: it does */
  given?(jobId: string): boolean
}

/** The record of a plain thread born in a repo with two jobs or more: the jobs his rows link the repo to, whichever they are now. */
export const EVERY_JOB = '*'

/** Which job a caller means, where a row it holds says so: a job's id here, or its LifeOS sector. Read only for a plain thread, and strictly: a job it does not have is none. */
export interface JobHint { workspaceId?: string | null; sector?: string | null }

/**
 * The job one act is for, where a plain thread's repo has several (docs/agents/workspace-links.md "A repo with two
 * jobs"): set round one tool call (ctx.ts `inJob`), one held act as it is carried out, one row a pillar files for a
 * thread. While it runs, `ids` (the thread and the root whose pane it shares) carry that one job and no other.
 */
const acting = new AsyncLocalStorage<{ ids: readonly string[]; job: string }>()
export const asJob = <T>(ids: readonly string[], job: string | null | undefined, run: () => T): T => (job ? acting.run({ ids, job }, run) : run())
/** The job a thread's act under way is for; null outside one. */
export const actingJob = (sessionId: string): string | null => {
  const act = acting.getStore()
  return act?.ids.includes(sessionId) ? act.job : null
}

/** Where `scopeFactsOf` reads the links: set once at boot by `scopePart`; a test sets its own. */
let linkSource: {
  grant?(id: string, key: string): string | undefined
  confirm?(row: WorkspaceMeta, run: () => Reach): Promise<Reach>
  host: string
  rows(): readonly WorkspaceLink[]
} = { host: '', rows: () => [] }
export const setLinkSource = (source: typeof linkSource): void => void (linkSource = source)
/** The link rows the rule reads: the facts' own, else the ones `setLinkSource` gave. */
export const linksOf = (facts: ScopeFacts): readonly WorkspaceLink[] => facts.links?.() ?? linkSource.rows()
export const hostOf = (facts: ScopeFacts): string => facts.host ?? linkSource.host

/**
 * A thread is fenced as a Work thread is (docs/agents/workspace-links.md "The risk"): a Work thread, and a code
 * thread a thread of a job started across a link (marked: `linkFrom.by === 'thread'`). Every check that keeps a
 * thread inside the fence asks this, never the scope alone.
 */
export const fenced = (session: Pick<SessionMeta, 'scope' | 'linkFrom'> | null | undefined): boolean => !!session && fencedSession(session)

/** A code thread a job's thread started across a link: fenced, with its harness held to Work's. */
export const marked = (session: Pick<SessionMeta, 'scope' | 'linkFrom'> | null | undefined): boolean =>
  !!session && sessionScopeOf(session as SessionMeta) !== 'work' && session.linkFrom?.by === 'thread'

/** Whether a reader shares its fence with `other` as far as jobs go: a marked thread reaches only its own job's marked
 *  threads (the same link host and job workspace), never another job's linked to the same code (R1-O4). */
export const oneJob = (reader: Pick<SessionMeta, 'scope' | 'linkFrom'>, other: Pick<SessionMeta, 'scope' | 'linkFrom'>): boolean =>
  !marked(reader) || !marked(other) || (reader.linkFrom!.host === other.linkFrom!.host && reader.linkFrom!.workspaceId === other.linkFrom!.workspaceId)

/** A workspace as a link names it, on this host. */
export const sideOf = (facts: ScopeFacts, workspace: WorkspaceMeta): LinkSide => ({ host: hostOf(facts), workspaceId: workspace.id, linkId: workspace.linkId ?? null })

/** How long one pull of the job host's rows may take before the check goes on without it. */
export const LINK_PULL_WAIT_MS = 2_000
/**
 * A link that has not arrived is waited for (docs/agents/workspace-links.md "Starts across the link"): the job host
 * is asked up to `tries` times, `pauseMs` apart, while it cannot be asked. Nine seconds at most with these, inside
 * the start's own call; his 12 refusals over 13 minutes on 2026-11-29 were each a start that answered at once.
 */
export const LINK_WAIT: { pullMs: number; tries: number; pauseMs: number } = { pullMs: LINK_PULL_WAIT_MS, tries: 3, pauseMs: 1_500 }

/** A link as a check finds it: joined, not joined by the job host's own word, or the job host could not be asked. */
export type LinkCheck = 'linked' | 'not-linked' | 'unasked'

/**
 * Whether two workspaces are linked, the one check before any "not linked" refusal (docs/agents/workspace-links.md):
 * this host's rows first; then, when they are a copy (`owner`, the job's host, is another), a pull from that host,
 * bounded to `pullMs`, and the rows again. A copy can lag his press (a lost tell, a host that just came back), so a
 * host that could not be asked is asked again after a pause, `tries` times in all; the job host's own "not linked"
 * is final at once. The refusal is the job host's word, or says it could not be asked. `confirm` (a marked thread's
 * start): a copy's "linked" counts only once the job's host has answered, so his unlink the copy missed stops it.
 */
export async function checkLinked(
  facts: ScopeFacts,
  a: LinkSide,
  b: LinkSide,
  owner: string,
  pull: ((host: string) => Promise<readonly { host: string }[] | null>) | null,
  wait: Partial<typeof LINK_WAIT> = {},
  o: { confirm?: boolean } = {}
): Promise<LinkCheck> {
  const own = owner === hostOf(facts)
  if ((!o.confirm || own) && workspacesLinked(facts, a, b)) return 'linked'
  if (!pull || own) return own || !o.confirm ? 'not-linked' : 'unasked'
  const { pullMs, tries, pauseMs } = { ...LINK_WAIT, ...wait }
  for (let n = 0; n < tries; n++) {
    if (n) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs))
      if (!o.confirm && workspacesLinked(facts, a, b)) return 'linked'
    }
    let asked = false
    let timer: NodeJS.Timeout | undefined
    try {
      const waited = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), pullMs)
      })
      const answer = await Promise.race([pull(owner), waited])
      asked = answer !== 'late' && !(answer ?? []).some((u) => u.host === owner)
    } catch {
      asked = false
    } finally {
      clearTimeout(timer)
    }
    // The tell may have landed while this waited: the rows are read again after every try.
    if ((asked || !o.confirm) && workspacesLinked(facts, a, b)) return 'linked'
    if (asked) return 'not-linked'
  }
  return 'unasked'
}

/** The name of a link's other side, from this host's workspaces or its link rows; a plain word when neither knows it. */
export function linkedWorkspaceName(facts: ScopeFacts, from: { host: string; workspaceId: string }, side: 'work' | 'code'): string {
  if (from.host === hostOf(facts)) {
    const here = facts.workspaces().find((w) => w.id === from.workspaceId)
    if (here) return here.name
  }
  const row = linksOf(facts).find((l) => (side === 'work' ? l.workHost === from.host && l.workWorkspaceId === from.workspaceId : l.codeHost === from.host && l.codeWorkspaceId === from.workspaceId))
  return (side === 'work' ? row?.workName : row?.codeName) ?? (side === 'work' ? 'a job' : 'a repo')
}

/** Whether two workspaces of this host's rows are joined by a link (links/rule.ts `linked`). */
export const workspacesLinked = (facts: ScopeFacts, a: LinkSide, b: LinkSide): boolean => linked(linksOf(facts), a, b)

/** A refusal the rule words for the caller (a model reads it as its tool's answer). */
export class WorkRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkRefused'
  }
}

export { WORK_OFF }
/**
 * The types a Work thread may take, root or started: every type a new thread may take. A chat (a master is one with
 * the pin), a research thread, a plan and its build, a project plan of the whole job, and a prototype whose looks are
 * pages and pictures in the job's folder. The type picks the thread's instructions and its own app tools
 * (plan_complete, pin_look); it never picks the scope, the fence, the Work tools or a grant: `scopeAtBirth` settles
 * those from the workspace, the parent and the starter before it reads the type (docs/agents/work-scope.md "Types").
 * Orchestration is retired for every thread, so no Work thread is one.
 */
export const WORK_THREAD_TYPES: readonly ThreadType[] = ['chat', 'research', 'planning', 'project-plan', 'implementation', 'prototype']
/** The refusal for any other type, in the words a model reads. */
export const notWorkTypeWords = (type: string): string =>
  `refused: a thread of a job is a chat, a research, a planning, a project-plan, an implementation or a prototype thread, not ${type}.`

/**
 * The harnesses a Work thread may run on. One is offered only when every
 * path out of the fence is shut for it:
 *
 *  - **Claude Code**: its tools are the app's own, in process, bound to the
 *    thread; every source of MCP servers is cut and shown cut with a planted
 *    server in each (work/fence.proof.test.ts).
 *  - **Codex**: every source is cut and shown cut the same way, and the
 *    driver is fenced (drivers/codex.ts). Its app tools go through the stdio
 *    bridge, which since F1 answers only as its own thread: every app.* call
 *    carries the thread's own token and the app checks it
 *    (apptools.ts bridgeCallRefusal), the code tools are not listed or
 *    answered (workBridgeRefusal), and skills, add-ons and the Mac are held
 *    to the workspace on the app's side, whichever harness asks.
 *  - **Muse Code**: every source cut and shown cut the same way
 *    (work/fence-muse.proof.test.ts), a real turn's subagent shown not to
 *    read a `.mcp.json` the agent wrote (F1), and it shares the bridge.
 *  - **Antigravity**: its own config dir and an empty root put back before
 *    every start, every built-in plugin off by name, checked when the session
 *    opens and watched while it runs (antigravityWork.ts); every source shown
 *    cut on the real agy, offline (work/fence-antigravity.proof.test.ts); the
 *    bridge in its HTTP mode. Only where agy is installed and signed in.
 *  - No other harness has a fence at all.
 *
 * The list itself is src/shared/work/providers.ts, so the window's model picker offers the same four.
 */
export { WORK_PROVIDERS }
/** The Work harnesses this host can run now: Antigravity only where agy is installed and signed in. */
const workProvidersHere = (): ProviderId[] => WORK_PROVIDERS.filter((p) => p !== 'antigravity' || antigravityOfferedHere())
export const workProviderRefusal = (provider: ProviderId): string | null => {
  const here = workProvidersHere()
  if (here.includes(provider)) return null
  const why = WORK_PROVIDERS.includes(provider) ? 'agy is not installed and signed in on this computer.' : "it cannot yet be kept inside the fence of a job's thread."
  return `refused: a job's threads run on ${orList(here.map((p) => CATALOG[p]?.label ?? p))}. ${CATALOG[provider]?.label ?? provider} is not offered in a job: ${why}`
}
/** "a", "a or b", "a, b or c". */
const orList = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`)

/** The Work switch as the store holds it. A worker has no Work: other people may hold root there, and what a job's
 *  tools read would stay on its disk (docs/agents/workspace-links.md "On a worker"). */
export const workEnabled = (store: { getSetting(key: string): string | null }): boolean => !isWorker() && parseWorkSettings(store.getSetting(WORK_SETTING_KEY)).enabled

/** The workspace a thread belongs to: its project's, else its own; null outside every workspace. */
export function workspaceOfSession(facts: ScopeFacts, session: Pick<SessionMeta, 'projectId' | 'workspaceId'>): WorkspaceMeta | null {
  const id = (session.projectId ? facts.project(session.projectId)?.workspaceId : null) ?? session.workspaceId ?? null
  return id ? (facts.workspaces().find((w) => w.id === id) ?? null) : null
}

/**
 * Work scope from a Work row or a project thread's current link. The row
 * was stamped at create, so nothing here walks to a parent: a child carries
 * its parent's workspace itself.
 */
export function workScopeOf(facts: ScopeFacts, session: SessionMeta | null | undefined, here: { host: string; away(session: SessionMeta): boolean }, of?: JobHint): WorkScope | null {
  if (!session || session.agentType === 'reviewer') return null
  const home = jobOf(facts, session, of)
  if (!home) return null
  const workspace = typeof home === 'string' ? null : home
  return {
    sessionId: session.id,
    workspaceId: workspace?.id ?? null,
    sector: workspace?.sector ?? null,
    host: here.host,
    away: here.away(session),
    routineRunId: session.routineRunId ?? null,
    shared: sharedBySource
  }
}

/**
 * Whether other people can see an item, as far as its source alone says: a
 * file that lives in Microsoft or Google is shared. A LifeOS document or
 * sheet is shared while its LifeOS row says so (a guest link sets it,
 * guests/links.ts `setShared`), which the docs and sheets pillars read from
 * the row beside this answer; a guest link is made only to those.
 */
export function sharedBySource(source: CanvasSource): boolean {
  return source.at === 'microsoft' || source.at === 'google'
}

/** Whether two threads share a scope: both code threads, or Work threads of one workspace (two Work Chats count as one). */
export function sameScope(facts: ScopeFacts, a: SessionMeta, b: SessionMeta): boolean {
  const work = sessionScopeOf(a) === 'work'
  if (work !== (sessionScopeOf(b) === 'work')) return false
  if (!work) return true
  const [x, y] = [workHomeOfSession(facts, a), workHomeOfSession(facts, b)]
  // A thread with no Work home shares a scope with nothing, itself included.
  if (x === 'orphan' || y === 'orphan') return false
  return x === 'chat' || y === 'chat' ? x === y : x.id === y.id
}

/**
 * What a reach is for (docs/agents/workspace-links.md "Supervision"): `read` lists, reads, checks and waits on a
 * thread; `write` sends to it or interrupts it.
 */
export type ReachVerb = 'read' | 'write'

/**
 * Whether `caller` reaches `other` across a workspace link: a Work thread and a code thread whose workspaces a
 * link joins. Both sides read every thread of the other. A code thread writes into every Work thread of a linked
 * job; a Work thread writes only into the marked code threads of its own link, never into one that loads his own
 * servers.
 */
export function acrossLink(facts: ScopeFacts, caller: SessionMeta, other: SessionMeta, verb: ReachVerb): boolean {
  const fromWork = sessionScopeOf(caller) === 'work'
  if (fromWork === (sessionScopeOf(other) === 'work')) return false
  const [workThread, codeThread] = fromWork ? [caller, other] : [other, caller]
  const home = workHomeOfSession(facts, workThread)
  const code = workspaceOfSession(facts, codeThread)
  if (typeof home === 'string' || !code || !workspacesLinked(facts, sideOf(facts, home), sideOf(facts, code))) return false
  if (projectThread(codeThread) && projectJob(facts, codeThread)?.id !== home.id) return false
  if (verb === 'read' || !fromWork) return true
  return marked(other) && other.linkFrom!.workspaceId === home.id && other.linkFrom!.host === hostOf(facts)
}

/**
 * Whether `other` is inside `caller`'s fence: a Work thread reaches the threads of its own scope and, across a
 * link, a linked code workspace's (`acrossLink`); a marked code thread reaches the other marked threads of its job and the
 * Work threads of its linked jobs, and writes into no unmarked thread; any other code thread reaches every code
 * thread and, of Work, only a linked job's threads.
 */
export function withinFence(facts: ScopeFacts, caller: SessionMeta, other: SessionMeta, verb: ReachVerb = 'read'): boolean {
  if (sessionScopeOf(caller) === 'work') return sameScope(facts, caller, other) || acrossLink(facts, caller, other, verb)
  if (sessionScopeOf(other) === 'work') return acrossLink(facts, caller, other, verb)
  return marked(caller) ? marked(other) && oneJob(caller, other) : true
}

/** What a reader's model may have of a thread (`reach`): its words, its words under the line naming its job
 *  (`materialLineOf(job)`, shared/forward.ts), or its state alone. */
export type Reach = 'words' | { job: string } | 'state'
/** Who reads: a thread of this host, or one of another host, described by its host (the peer the call came from), its
 *  fence and its workspace there (`CrossHostCaller`: `fenced` and `workspace` as its host stamped the caller; absent
 *  from an older host: not fenced, and no workspace, so no grant). */
export type Reader = { session: SessionMeta } | { host: string; fenced?: boolean; workspace?: { id: string; linkId?: string | null }; routine?: boolean; job?: KeptJob | null }

/** The job a thread inside the Work fence belongs to, as a link names it: a Work thread's own workspace here; a marked
 *  code thread's, the job its mark names (`linkFrom`, on the host the mark names). Null for a source outside the fence,
 *  or a Work thread with no job. */
function sourceJob(facts: ScopeFacts, thread: SessionMeta): { side: LinkSide; name: string } | null {
  if (sessionScopeOf(thread) === 'work') {
    const h = workHomeOfSession(facts, thread)
    return typeof h === 'string' ? null : { side: sideOf(facts, h), name: h.name }
  }
  const mark = thread.linkFrom
  if (!marked(thread) || !mark) return null
  // Named from this host's row, or from its copy of the link row when the job is on another host (A R8-O3).
  return { side: { host: mark.host, workspaceId: mark.workspaceId }, name: linkedWorkspaceName(facts, mark, 'work') }
}

/**
 * ONE REACH RULE, ON THE THREAD'S OWN HOST (docs/agents/workspace-links.md "Reach between threads"): every model read
 * of another thread asks it, here and over the link (app_read_thread, check_agent, wait_for_agent; thread.events,
 * thread.check, thread.wait; a model-picked seed). Automatic input (settles, news) asks `wordsReach`.
 * - The source's fence is its scope or its mark: a Work thread, or a code thread a job's thread started (marked), is
 *   inside it; a plain code thread gives its words to any reader that may address it.
 * - A reader inside the fence: here, what `withinFence` lets it reach; from another host, the words.
 * - A reader outside it gets a fenced source's words only under the line naming the source's job, and only while that
 *   job's link grants the reader's OWN workspace (here: the reader's workspace; from another host: the workspace its
 *   host names on the call, with the peer the call came from), by this host's link rows. No workspace named (an older
 *   host), no job, or no link now: its state alone.
 */
export function reach(facts: ScopeFacts, reader: Reader, thread: SessionMeta): Reach {
  if ('session' in reader && fencedSession(reader.session)) return withinFence(facts, reader.session, thread, 'read') ? 'words' : 'state'
  if (!('session' in reader) && reader.fenced === true) return 'words'
  if (!fencedSession(thread)) return 'words'
  const job = sourceJob(facts, thread)
  const own = readerSide(facts, reader)
  if (!job || !own || !workspacesLinked(facts, own, job.side)) return 'state'
  return { job: job.name }
}

/** The reader's own workspace as a link names it: here its workspace, from another host the one its host named. */
function readerSide(facts: ScopeFacts, reader: Reader): LinkSide | null {
  if ('session' in reader) {
    const w = workspaceOfSession(facts, reader.session)
    return w ? sideOf(facts, w) : null
  }
  return reader.workspace ? { host: reader.host, workspaceId: reader.workspace.id, linkId: reader.workspace.linkId ?? null } : null
}

/**
 * `reach`, with a grant this host reads from a copy confirmed by the job's own host (A R9-S2): a marked thread's job
 * on another host may have been unlinked there while this host was out of reach, so its words go to a reader outside
 * the fence only once that host says the link stands (`checkLinked` with `confirm`, one bounded pull). Not asked, or
 * not linked: its state. Every other answer is `reach`'s own. The links alone: what a read gives beyond them is `readAnswer`'s.
 */
export async function reachConfirmed(
  facts: ScopeFacts,
  reader: Reader,
  thread: SessionMeta,
  pull: ((host: string) => Promise<readonly { host: string }[] | null>) | null
): Promise<Reach> {
  // A stand-in has no grant to consult on disk. Ask its home for this
  // read alone. If it cannot answer, no words cross the link.
  const readingWork = 'session' in reader && sessionScopeOf(reader.session) === 'work'
  const sourceWork = sessionScopeOf(thread) === 'work'
  if (sourceWork !== readingWork && linkSource.confirm && hostOf(facts) === linkSource.host) {
    const work = sourceWork ? thread : 'session' in reader ? reader.session : null
    const row = work && workHomeOfSession(facts, work)
    if (row && typeof row !== 'string' && row.home && ('session' in reader || !reader.fenced)) {
      return linkSource.confirm(row, () => reach(facts, reader, thread)).catch(() => 'state' as const)
    }
  }
  const reached = reach(facts, reader, thread)
  const mark = thread.linkFrom
  if (typeof reached !== 'object' || !marked(thread) || !mark || mark.host === hostOf(facts)) return reached
  const own = readerSide(facts, reader)
  if (!own) return 'state'
  const found = await checkLinked(facts, own, { host: mark.host, workspaceId: mark.workspaceId }, mark.host, pull, { tries: 1 }, { confirm: true })
  return found === 'linked' ? reached : 'state'
}

/** The facts for one list or search: the workspaces read once, however many threads are judged. The links stay live,
 *  since a pull may bring new ones while it waits. */
export function oncePass(facts: ScopeFacts): ScopeFacts {
  let rows: WorkspaceMeta[] | undefined
  return { ...facts, workspaces: () => (rows ??= facts.workspaces()) }
}

/** One pull of a job's host, shared by every thread one list or search judges. */
export function pullOnce(ask: ((host: string) => Promise<readonly { host: string }[] | null>) | null): typeof ask {
  if (!ask) return null
  const asked = new Map<string, ReturnType<typeof ask>>()
  return (host) => asked.get(host) ?? asked.set(host, ask(host)).get(host)!
}

/** Why a read is refused, for the words a model hears (`readRefusal`). */
export type ReadWhy = { why: 'mail-chat-reader' | 'routine' | 'mail-chat' | 'own-rules'; job?: string } | { why: 'kept' | 'unasked'; job: string }
/** What a read gives, and why it gives nothing. */
export type ReadAnswer = { reach: Exclude<Reach, 'state'> } | ({ reach: 'state' } & ReadWhy)

/**
 * WHO READS WHAT (docs/agents/workspace-links.md "Who reads what"): every thread he started, and the threads and
 * helpers under it, reads every thread of his. A plain code thread gives its words; one that carries a job gives them
 * under the line naming the job, and to its own job's threads as they are. What still holds:
 * - a job he keeps to itself (fleet/keptJobs.ts; Purdue from the start) is read by its own threads and, under the line,
 *   by those of the repos he linked to it; one whose home cannot say is read the same way;
 * - a thread of a job with its own rules (`ONE_KIND_WITHHELD`, Purdue) reads its own job's threads and, from the job's
 *   folder, the plain ones of the repos he linked to it here, until he turns that job's "Keep threads to this job" off: the wall stands both ways there;
 * - a mail chat reads nothing, and is read as a kept job's thread is;
 * - a thread a routine may sit above keeps the older reach (its own job, the links), and has no words of a job in
 *   `UNATTENDED_WITHHELD` that is not its own.
 * Only the read sites ask it (app_read_thread, app_list_threads and its search here, thread.fleet's and thread.events'
 * for another computer, a master's sister): a write, start, seed, hold, or a parent's wait on its own child asks
 * `reachConfirmed`, and readTable.test.ts pins the callers. The computer that holds the thread asks it, never the reader's.
 */
export async function readAnswer(
  facts: ScopeFacts,
  reader: Reader,
  thread: SessionMeta,
  pull: ((host: string) => Promise<readonly { host: string }[] | null>) | null
): Promise<ReadAnswer> {
  const { at, job, fence } = readerOf(facts, reader)
  const gate = readGate()
  if (at && gate?.mailChat(at.id)) return { reach: 'state', why: 'mail-chat-reader' }
  const routine = 'session' in reader ? routineMayRun(facts, reader.session.id) : reader.routine !== false
  // Its home is asked, as for a read of its threads; one that cannot say leaves the wall up.
  const ownRules = keepsOwnRules(facts, job) && (await gate?.keeps(job)) !== false
  if (!fencedSession(thread)) {
    // Such a thread, and a routine's inside the fence, reads the plain threads its links let it, on this computer alone.
    if (!fence || !(routine || ownRules) || (at && withinFence(facts, at, thread, 'read'))) return { reach: 'words' }
    return { reach: 'state', why: ownRules ? 'own-rules' : 'routine' }
  }
  const its = jobOfThread(facts, thread)
  // Its own job's threads, on any computer; two Work Chats of this one count as one.
  if (job ? its.job && sameKeptJob(job, its.job) : at && sessionScopeOf(at) === 'work' && sameScope(facts, at, thread)) return { reach: 'words' }
  if (ownRules) return { reach: 'state', why: 'own-rules', job: its.name }
  const mail = !gate || gate.mailChat(thread.id)
  const kept = routine || mail ? null : its.job ? await gate.keeps(its.job) : false
  if (kept === false) return { reach: { job: its.name } }
  // The older reach is left: across a link he made. A thread that carries another job never has it, a routine's apart.
  const linked = fence && !(routine && at) ? 'state' : await reachConfirmed(facts, reader, thread, pull)
  if (linked !== 'state' && !(routine && UNATTENDED_WITHHELD.includes(its.job?.sector ?? ''))) return { reach: { job: its.name } }
  if (routine) return { reach: 'state', why: 'routine', job: its.name }
  if (mail) return { reach: 'state', why: 'mail-chat', job: its.name }
  return { reach: 'state', why: kept === null ? 'unasked' : 'kept', job: its.name }
}

/**
 * Whether `reader` may read `thread` as far as this computer knows without asking another: for the name a line the
 * host writes by itself gives it (a settle, news, an expected time, a run record). Its words stay out of those by
 * `wordsReach`; the title of a thread the reader may open is said.
 */
export function readsNow(facts: ScopeFacts, reader: SessionMeta, thread: SessionMeta): boolean {
  if (readGate()?.mailChat(reader.id)) return false
  const fence = fencedSession(reader)
  const routine = routineMayRun(facts, reader.id)
  const own = readerJob(facts, reader)
  const ownRules = keepsOwnRules(facts, own) && readGate()?.keptNow(own) !== false
  if (!fencedSession(thread)) return !fence || !(routine || ownRules) || withinFence(facts, reader, thread, 'read')
  const its = jobOfThread(facts, thread)
  if (own ? its.job && sameKeptJob(own, its.job) : fence && sessionScopeOf(reader) === 'work' && sameScope(facts, reader, thread)) return true
  if (ownRules) return false
  if (!routine && opensNow(facts, thread)) return true
  // The older reach. A link of a job on another computer is this one's copy, which a line cannot wait to confirm.
  if ((fence && !routine) || (routine && UNATTENDED_WITHHELD.includes(its.job?.sector ?? ''))) return false
  return its.job?.host === hostOf(facts) && reach(facts, { session: reader }, thread) !== 'state'
}

/** Whether his threads read `thread` with no link, as last heard (`readsNow`): what its host tells the one that started it (`CrossHostThreadState.open`). */
export function opensNow(facts: ScopeFacts, thread: SessionMeta): boolean {
  if (!fencedSession(thread)) return true
  const gate = readGate()
  if (!gate || gate.mailChat(thread.id)) return false
  const { job } = jobOfThread(facts, thread)
  return !job || gate.keptNow(job) === false
}

/** The jobs whose threads' words a routine's thread of another job never reads: Purdue's, by the rule that keeps its
 *  form and poll answers from routine threads (msforms.ts; meet/withhold.ts holds the same list, readTable.test.ts). */
export const UNATTENDED_WITHHELD: readonly string[] = MSFORM_UNATTENDED_WITHHELD

/** A reader as the rule reads it: its row when it is here, the job it carries, and whether it carries the fence. */
function readerOf(facts: ScopeFacts, reader: Reader): { at: SessionMeta | null; job: KeptJob | null; fence: boolean } {
  if ('session' in reader) return { at: reader.session, job: readerJob(facts, reader.session), fence: fencedSession(reader.session) }
  return { at: null, job: reader.fenced ? (reader.job ?? null) : null, fence: reader.fenced === true }
}

/**
 * Whether a job has rules of its own (Purdue: `ONE_KIND_WITHHELD`): what every other job's threads have with no press, its
 * threads have by his setting on it. A mark names its job by an id; a computer that lost its copy of the link (he
 * unlinked the repo) no longer knows the sector, and the job then counts as one with its own rules until its home says.
 */
const keepsOwnRules = (facts: ScopeFacts, job: KeptJob | null): job is KeptJob => {
  if (!job) return false
  if (job.sector) return ONE_KIND_WITHHELD.includes(job.sector)
  if (!job.workspaceId) return false
  const row = job.host === hostOf(facts) ? facts.workspaces().find((w) => w.id === job.workspaceId) : undefined
  return !row || ONE_KIND_WITHHELD.includes(row.sector ?? '')
}
/** The same for the job a thread carries, by what this computer knows of it. */
export const underOwnRules = (facts: ScopeFacts, session: SessionMeta): boolean => keepsOwnRules(facts, readerJob(facts, session))
/**
 * The job a reader inside the fence says it carries, here and to another computer; null for one outside it and a Work
 * Chat. A Work thread whose workspace is gone here (a retired stand-in's, a deleted job's) still says the id it had: a
 * job nobody can name, which counts as one with its own rules.
 */
export function readerJob(facts: ScopeFacts, session: SessionMeta): KeptJob | null {
  if (!fencedSession(session)) return null
  const { job } = jobOfThread(facts, session)
  const lost = !job && sessionScopeOf(session) === 'work' && workHomeOfSession(facts, session) === 'orphan' ? (session.workspaceId ?? session.projectId) : null
  return lost ? { host: hostOf(facts), workspaceId: lost, sector: null } : job
}

/** One job, however each side names it: by its sector (one home a sector), else by its home and its id there. */
const sameKeptJob = (a: KeptJob, b: KeptJob): boolean =>
  (!!a.sector && a.sector === b.sector) || (!!a.workspaceId && a.host === b.host && a.workspaceId === b.workspaceId)

/** Whether two threads of a job work for the same one, however each side names it (a mark by the job's home, a row by its stand-in here). */
export function sameJobThreads(facts: ScopeFacts, a: SessionMeta, b: SessionMeta): boolean {
  const [x, y] = [a, b].map((t) => (fencedSession(t) ? jobOfThread(facts, t).job : null))
  return !!x && !!y && sameKeptJob(x, y)
}

/** The job a thread inside the fence carries, by its home, and its name; null for a Work Chat or a Work thread whose workspace is gone. */
export function jobOfThread(facts: ScopeFacts, thread: SessionMeta): { job: KeptJob | null; name: string } {
  if (sessionScopeOf(thread) === 'work') {
    const home = workHomeOfSession(facts, thread)
    if (home === 'chat') return { job: null, name: CROSS_JOB_CHATS }
    if (home === 'orphan') return { job: null, name: 'a job that is no longer here' }
    const sector = home.sector ?? null
    return { job: home.home ? { host: home.home, workspaceId: null, sector } : { host: hostOf(facts), workspaceId: home.id, sector }, name: home.name }
  }
  const mark = thread.linkFrom
  if (!mark) return { job: null, name: 'a job' }
  const here = mark.host === hostOf(facts) ? facts.workspaces().find((w) => w.id === mark.workspaceId) : undefined
  const row = linksOf(facts).find((l) => l.workHost === mark.host && l.workWorkspaceId === mark.workspaceId)
  return { job: { host: mark.host, workspaceId: mark.workspaceId, sector: here?.sector ?? mark.projectSector ?? row?.workSector ?? null }, name: linkedWorkspaceName(facts, mark, 'work') }
}

/**
 * Whether a routine may run above a thread: its own run, one above it by parent or starter, or a line that cannot be
 * followed to its end. Where the starter is on another computer, or was deleted here, what was kept of its line answers
 * (`ReadGate.lineKept`). With nothing kept, only a thread inside the fence may have one above it: a routine starts Work
 * threads, and what a fenced thread starts is fenced (`scopeAtBirth`).
 */
export function routineMayRun(facts: Pick<ScopeFacts, 'session'>, sessionId: string): boolean {
  let at = facts.session(sessionId)
  if (!at) return true
  for (let hops = 0; hops <= 32; hops++) {
    if (at.routineRunId) return true
    const kept = readGate()?.lineKept(at.id)
    if (kept) return kept === 'routine'
    if (!at.parentId && at.farStarter) return at.farStarter !== 'clean'
    const up = at.parentId ?? at.startedBy
    if (!up) return false
    const above = facts.session(up)
    if (!above) return fencedSession(at)
    at = above
  }
  return true
}

/** His switch on a job, as the settings name it (`job.keepThreads`, lib/settings/map.ts). */
export const KEEP_THREADS_TITLE = 'Keep threads to this job'

/** Why a read of a thread is refused, after "thread X", in the words a model hears: the job and the switch by name. */
export function readRefusal(a: ReadWhy): string {
  switch (a.why) {
    case 'kept':
      return `is in ${a.job}, and "${KEEP_THREADS_TITLE}" is on in its Project settings: only its own threads and those of the repos linked to it read it. He turns it off there`
    case 'unasked':
      return `is in ${a.job}, whose home computer did not say whether "${KEEP_THREADS_TITLE}" is on in its Project settings. Try again once that computer is back`
    case 'own-rules':
      return `is outside what this thread may read${a.job ? ` (it is in ${a.job})` : ''}: this thread's own job keeps its own rules (or this computer can no longer tell which job it is), so its threads read that job's threads (and, from the job's own folder, the plain ones of a repo linked to it here). He opens it with "${KEEP_THREADS_TITLE}" in the Project settings of this thread's job`
    case 'mail-chat':
      return `is a mail chat in ${a.job}; a mail chat is read only inside its job`
    case 'mail-chat-reader':
      return 'is not for a mail chat to read: it reads no other thread'
    case 'routine':
      return `is outside what a thread under a routine reads${a.job ? ` (it is in ${a.job})` : ''}: its own job, and what he linked to it`
  }
}

/**
 * Whether a master's batch may hold a thread (SessionRegistry.assertBatchScope): one scope, or across a link a Work
 * master's marked code threads of its own link and a code master's Work threads of a linked job. A marked master
 * holds only marked code of its job. A plain code master takes no protected thread. A Work master never holds a code
 * thread that is not marked from its own job, on this host: one of his own would lend it his servers.
 */
export function batchMayHold(facts: ScopeFacts, master: SessionMeta, thread: SessionMeta): boolean {
  // One kind (docs/agents/workspace-links.md): a master of the one kind holds every fenced thread of its own job,
  // whatever its kind: Work threads, project and marked threads in any repo on the job's shelf, sub-masters. Never a
  // thread that loads his servers, never another job's.
  if (facts.oneKind?.(master.id)) {
    const [a, b] = [fencedJobOf(facts, master), fencedJobOf(facts, thread)]
    if (!a || !b || a.host !== b.host || a.id !== b.id) return false
    // A project thread on either side holds only while its repo is still linked to the job (`projectJob`, as each of
    // its Work calls asks), and never in a withheld job (Purdue: ONE_KIND_WITHHELD).
    const live = (s: SessionMeta): boolean => !projectThread(s) || projectJob(facts, s)?.id === a.id
    const sector = facts.workspaces().find((w) => w.id === a.id)?.sector ?? ''
    return live(master) && live(thread) && !ONE_KIND_WITHHELD.includes(sector)
  }
  const workMaster = sessionScopeOf(master) === 'work'
  const workThread = sessionScopeOf(thread) === 'work'
  if (workMaster && workThread) return sameScope(facts, master, thread)
  if (workMaster) {
    const home = workHomeOfSession(facts, master)
    return typeof home !== 'string' && marked(thread) && thread.linkFrom!.workspaceId === home.id && thread.linkFrom!.host === hostOf(facts)
  }
  if (!marked(master) && protectedBatchThread(thread)) return false
  if (workThread) return acrossLink(facts, master, thread, 'write')
  // A marked master holds only its own job's marked threads (R2-S8).
  return !marked(master) || (marked(thread) && oneJob(master, thread))
}

/** The job a fenced thread is walled into, by host and id: a Work thread's home here, a marked thread's link. Null for a
 *  Work Chat, a Work thread with no Work home and every thread outside the fence. */
export function fencedJobOf(facts: ScopeFacts, session: SessionMeta): { host: string; id: string } | null {
  if (sessionScopeOf(session) === 'work') {
    const home = workHomeOfSession(facts, session)
    return typeof home === 'string' ? null : { host: hostOf(facts), id: home.id }
  }
  return marked(session) ? { host: session.linkFrom!.host, id: session.linkFrom!.workspaceId } : null
}

/**
 * The threads a new Work master takes into its batch at its pin (SessionRegistry.bringIn): the root threads it
 * started itself that are Work's, of its own job, unarchived, with no master and no pin of their own. Only its own
 * starts, so no thread gets a thread above it that it did not have. A code master takes none: its end lands and
 * gates branches, and old ones would land by themselves. Nor a marked code thread: that joins by its start alone.
 * A master inside another's batch takes none either.
 */
export function earlierStarts(facts: ScopeFacts, master: SessionMeta, sessions: readonly SessionMeta[]): SessionMeta[] {
  if (!master.isMaster || master.parentId || master.masterId || master.archived || sessionScopeOf(master) !== 'work') return []
  return sessions.filter(
    (t) => t.startedBy === master.id && t.id !== master.id && !t.parentId && !t.masterId && !t.isMaster && !t.archived && sessionScopeOf(t) === 'work' && batchMayHold(facts, master, t)
  )
}

/** The job a thread carries, as another host matches it: its sector, and whose for one he made. Null with no job, or a
 *  mark that names none (a thread from before the job came with it). */
export function wireJobOf(facts: ScopeFacts, session: SessionMeta): { sector: string; sectorOwner?: string } | null {
  const home = jobOf(facts, session)
  const { sector, sectorOwner } = home && typeof home !== 'string' ? workHomeOf(home) : { sector: null, sectorOwner: undefined }
  if (!sector || (!builtInSector(sector) && !sectorOwner)) return null
  return { sector, ...(sectorOwner ? { sectorOwner } : {}) }
}

/** The same for a job's code thread this computer runs without its job (Work is off here): what its mark names, by this
 *  computer's copy of the link. */
export function markedWireJob(facts: ScopeFacts, session: SessionMeta): { sector: string; sectorOwner?: string } | null {
  const mark = marked(session) && !projectThread(session) ? session.linkFrom! : null
  const row = mark && linksOf(facts).find((l) => l.workHost === mark.host && l.workWorkspaceId === mark.workspaceId)
  if (!row?.workSector || (!builtInSector(row.workSector) && !row.sectorOwner)) return null
  return { sector: row.workSector, ...(row.sectorOwner ? { sectorOwner: row.sectorOwner } : {}) }
}

/** Whether two threads inside the fence carry the very same job, or are both Work Chats, in none (`oneJob` tells two
 *  marked threads apart, and no more: the rest of its line is the fence's). */
export function sameJob(facts: ScopeFacts, a: SessionMeta, b: SessionMeta): boolean {
  const chat = (s: SessionMeta): boolean => sessionScopeOf(s) === 'work' && workHomeOfSession(facts, s) === 'chat'
  return sameJobThreads(facts, a, b) || (chat(a) && chat(b))
}

/** Why a Work thread may not reach `other`, in the words a model reads. */
export const OUTSIDE_FENCE = "is outside this thread's workspace; a job's thread reaches only the threads of its own job and of the repos linked to it"
/** Why a code thread may not reach a Work thread: no link joins their workspaces. */
export const OUTSIDE_LINKS = "is in a job this thread's workspace is not linked to; he links them in the job's settings"

/** The rows the rule reads, from a registry. */
export const scopeFactsOf = (registry: { listWorkspaces(): WorkspaceMeta[]; getProject(id: string): ProjectMeta | null; get(id: string): SessionMeta | null | undefined; carriedJobId?(id: string): string | null; oneKindNow?(jobId: string): boolean }): ScopeFacts => ({
  workspaces: () => registry.listWorkspaces(),
  project: (id) => registry.getProject(id),
  session: (id) => registry.get(id) ?? null,
  carried: (id) => registry.carriedJobId?.(id) ?? null,
  given: (id) => registry.oneKindNow?.(id) ?? true,
  links: () => linkSource.rows(),
  host: linkSource.host
})

/** `oncePass` with the links and each project read once too, at the first ask: for a pass that pulls nothing while it runs. */
export function factsOnce(facts: ScopeFacts): ScopeFacts {
  let links: ReturnType<typeof linksOf> | undefined
  const projects = new Map<string, ReturnType<ScopeFacts['project']>>()
  return {
    ...oncePass(facts),
    links: () => (links ??= linksOf(facts)),
    project: (id) => {
      if (!projects.has(id)) projects.set(id, facts.project(id))
      return projects.get(id)!
    }
  }
}

/**
 * A Work thread whose row names a workspace that is not a Work workspace: a
 * move landed it there, or the workspace was remade. It keeps its fence and
 * loses its job: no workspace's add-ons, no sector, only the global add-ons
 * marked for Work.
 */
export const WORK_ORPHAN = '~work-orphan'

/** The Work workspace a Work thread belongs to: `chat` for a Work Chat, `orphan` when its row names a workspace that is not Work's. */
export function workHomeOfSession(facts: ScopeFacts, session: Pick<SessionMeta, 'projectId' | 'workspaceId'>): WorkspaceMeta | 'chat' | 'orphan' {
  const workspace = workspaceOfSession(facts, session)
  if (!workspace) return session.projectId || session.workspaceId ? 'orphan' : 'chat'
  return workspaceKindOf(workspace) === 'work' ? workspace : 'orphan'
}

/**
 * Which job a thread carries, read now: a Work thread's home (`chat` for a Work Chat, `orphan` for one whose
 * workspace is no job), the job of a project thread while his link to its repo stands, or the job of his own plain
 * thread in a repo he linked to it (`plainJobNow`; of several, the one its act is for or `of` names, else null).
 * Null for a thread that carries none and for a reviewer, so a removed link cuts the job at the next ask. A job's tools, files, wakes, rules,
 * search and Results ask this, never the scope alone. A stand-in of another computer's job keeps no links: what hands
 * the job to a thread there asks its home as well (`confirmJob`). Who reads a thread's words is another question, with
 * or without a link: `jobOfThread`.
 */
export function jobOf(facts: ScopeFacts, session: SessionMeta, of?: JobHint): WorkspaceMeta | 'chat' | 'orphan' | null {
  if (session.agentType === 'reviewer') return null
  return sessionScopeOf(session) === 'work' ? workHomeOfSession(facts, session) : (projectJob(facts, session) ?? plainJobNow(facts, session, of))
}

/** Whether a thread carries a job at all: `jobOf`, or a plain thread of a repo with several, whichever its act is for. */
export const carriesAnyJob = (facts: ScopeFacts, session: SessionMeta): boolean => !!jobOf(facts, session) || plainJobsOf(facts, session).length > 0

/**
 * The jobs whose things a plain repo thread has now (docs/agents/workspace-links.md "A plain thread has its job's
 * things"), by name: every job his rows link its repo to that this computer has, itself or by a stand-in, whose link is
 * live (`linkedJob`: for a sector he made, its LifeOS owner asked now), whose work and code he does not keep apart, and
 * that is not withheld (Purdue). None for a thread with no record that stands (`recordStands`).
 */
export function plainJobsOf(facts: ScopeFacts, session: SessionMeta): WorkspaceMeta[] {
  const recorded = facts.carried?.(session.id)
  const code = recorded ? plainRepoOf(facts, session) : null
  if (!recorded || !code || !recordStands(facts, session, recorded)) return []
  return [...standingJobsOf(facts, code).values()]
    .filter((job) => facts.given?.(job.id) !== false && linkLive(facts, job, code))
    .sort((a, b) => (a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1))
}

/** Every job whose things a thread has now, and the workspace its project is in, by id: what a server kept to some jobs is judged by (servers/). */
export function workspaceIdsOf(facts: ScopeFacts, session: SessionMeta, projectWorkspace: string | null): string[] {
  const own = jobOf(facts, session)
  const marked = sessionScopeOf(session) === 'work' ? null : markedJob(facts, session)
  return [...new Set([own, marked, ...plainJobsOf(facts, session)].flatMap((job) => (job && typeof job === 'object' ? [job.id] : [])).concat(projectWorkspace ?? []))]
}

/**
 * The one job a plain repo thread has now: the one `of` names, else the one its act is for (`asJob`), else its repo's
 * one job. Null where the job named is none of its jobs (he unlinked it, or set it apart, since), however many are
 * left, and for a thread of several where neither says: no caller guesses, and no act passes to another job.
 */
export function plainJobNow(facts: ScopeFacts, session: SessionMeta, of?: JobHint): WorkspaceMeta | null {
  const jobs = plainJobsOf(facts, session)
  if (of?.workspaceId || of?.sector) return jobs.find((job) => (of.workspaceId ? job.id === of.workspaceId : job.sector === of.sector)) ?? null
  const act = actingJob(session.id)
  if (act) return jobs.find((job) => job.id === act) ?? null
  return jobs.length === 1 ? jobs[0]! : null
}

/**
 * Throws unless the thread carries a job now, asking the job's home where this computer holds a stand-in of it: a
 * link he removed there, or a home that does not answer, is a no.
 */
export async function confirmJob(registry: Parameters<typeof scopeFactsOf>[0] & { projectSites?: { confirm(session: SessionMeta): Promise<unknown> } }, session: SessionMeta): Promise<void> {
  const job = jobOf(scopeFactsOf(registry), session)
  if (!job) throw new Error(`thread ${session.id} carries no job`)
  if (typeof job === 'string' || !job.home || sessionScopeOf(session) === 'work') return
  if (!registry.projectSites) throw new Error(`thread ${session.id}: its job's home could not be asked`)
  await registry.projectSites.confirm(session)
}

/** The add-on scope key of a thread: its Work workspace, `WORK_HOME` for a Work Chat, `WORK_ORPHAN` for one with no Work home; null for a code thread (addons/scope.ts). */
export function workAddonScope(facts: ScopeFacts, session: SessionMeta, of?: JobHint): string | null {
  if (session.agentType === 'reviewer') return null
  const home = jobOf(facts, session, of)
  if (!home) return null
  return home === 'chat' ? WORK_HOME : home === 'orphan' ? WORK_ORPHAN : home.id
}

/**
 * What the composer's `@` may offer a thread (work-canvas.md "Mentions"),
 * from its row, or for a draft from where it will be made (its project or
 * workspace, `work` for a Work Chat), by the rule `stampScope` will stamp:
 * a Work workspace's thread reads its sector and its workspace's things; a
 * Work Chat every sector and nothing of a workspace; a code thread only its
 * linked workspace's sector, and only LifeOS's things. An unlinked code
 * thread, and a Work thread with no Work home, are offered nothing.
 */
export function mentionReachOf(facts: ScopeFacts, session: SessionMeta | null, draft?: { projectId?: string | null; workspaceId?: string | null; work?: boolean }): MentionReach | null {
  const where = session ?? { projectId: draft?.projectId ?? null, workspaceId: draft?.workspaceId ?? null }
  const workspace = workspaceOfSession(facts, where)
  const work = session ? sessionScopeOf(session) === 'work' : workspace ? workspaceKindOf(workspace) === 'work' : !!draft?.work
  const sessionId = session?.id ?? null
  if (session && projectThread(session)) {
    const job = projectJob(facts, session)
    return job?.sector ? { work: true, workspaceId: job.id, sectors: [job.sector], sessionId } : null
  }
  // His own plain thread in a repo that has its job's things reaches what a thread of that job does (`plainJobNow`).
  const plain = session && !work ? plainJobNow(facts, session) : null
  if (plain?.sector) return { work: true, workspaceId: plain.id, sectors: [plain.sector], sessionId }
  if (!work) {
    // A linked code workspace's sectors are its jobs' (links/rule.ts keySectorsOf), as its LifeOS key's are.
    const sectors = workspace ? keySectorsOf({ ...workspace, work: false }, linksOf(facts), hostOf(facts)) : []
    return workspace && sectors.length ? { work: false, workspaceId: workspace.id, sectors, sessionId } : null
  }
  const home = workHomeOfSession(facts, where)
  if (home === 'orphan') return null
  if (home === 'chat') return { work: true, workspaceId: null, sectors: 'all', sessionId }
  return { work: true, workspaceId: home.id, sectors: home.sector ? [home.sector] : [], sessionId }
}

/** A thread's Work workspace as another host can match it (contract-crosshost.ts `WorkHome`); all null for a Work Chat. */
export const workHomeOf = (workspace: WorkspaceMeta | null): { sector: string | null; workspaceLinkId: string | null; workspaceName: string | null; workspacePath: string | null; sectorOwner?: string } => ({
  ...(workspace?.sector && !builtInSector(workspace.sector) ? { sectorOwner: linkSource.grant?.(workspace.id, workspace.sector) } : {}),
  sector: workspace?.sector ?? null,
  workspaceLinkId: null,
  workspaceName: workspace?.name ?? null,
  workspacePath: workspace?.path ?? null
})

/** A Work thread's workspace as another host matches it: its own, all null for a Work Chat; 'orphan' when it has none here. */
export function farWorkHomeOf(facts: ScopeFacts, session: SessionMeta): ReturnType<typeof workHomeOf> | 'orphan' {
  const home = workHomeOfSession(facts, session)
  return home === 'orphan' ? 'orphan' : workHomeOf(home === 'chat' ? null : home)
}

export interface StampInput {
  /** The host can carry a planner's mark into its build, even without a starter. */
  inherited?: LinkFrom
  /** What the create asked for. */
  asked: {
    scope?: 'code' | 'work'
    parentId?: string | null
    startedBy?: string | null
    threadType?: ThreadType | null
    /** The create named this workspace itself (not one the registry found by the cwd). */
    workspaceId?: string | null
    /** His own create from a job into a linked code workspace (Open a code thread…): the job, on its host. */
    fromJob?: { host: string; workspaceId: string } | null
  }
  /** The project the create names, resolved. */
  project: ProjectMeta | null
  /** The workspace the create names or the registry found by its cwd, when it names no project. */
  workspace: WorkspaceMeta | null
  /** The Work switch. */
  enabled: boolean
  /** The starter's job as its own home just confirmed it, by this host's row id (sessions.ts create): a mark that names a job of another host has no row here to compare. */
  starterJob?: string | null
}

export interface Stamp {
  scope: 'work'
  /** The Work workspace the thread belongs to; null: a Work Chat. A thread with no project carries it as its own `workspaceId`. */
  workspace: WorkspaceMeta | null
  /** The Work thread this one comes from, when one made it. */
  from: SessionMeta | null
  /** A Work thread a code thread started across a link: that code workspace. */
  linkFrom?: LinkFrom
}

/** A job with no LifeOS sector, on the computer that keeps it. It has no LifeOS key, no claim on the box and no stand-in
 *  elsewhere: this computer's own row and links are the whole of it. */
export const sectorless = (w: WorkspaceMeta): boolean => workspaceKindOf(w) === 'work' && !w.sector && !w.home

/** Said wherever another computer asks for such a job. */
export const homeOnly = (job: string): string => `${job} has no LifeOS sector, so its threads start only on the computer that keeps it.`

/** The job a repo's thread carries when it has no sector, as its mark names it; null for every other thread. */
export function bareMark(facts: ScopeFacts, session: SessionMeta): LinkFrom | null {
  const from = session.linkFrom
  if (!from || !marked(session) || projectThread(session) || from.host !== hostOf(facts)) return null
  return facts.workspaces().some((w) => w.id === from.workspaceId && sectorless(w)) ? from : null
}

/** Only the job's own row can supply its tools. A code workspace's key may span several jobs.
 * Check the live link, sector and custom sector owner at birth and on every use. */
function linkedJob(facts: ScopeFacts, from: Pick<LinkFrom, 'host' | 'workspaceId'>, code: WorkspaceMeta): WorkspaceMeta | null {
  if (from.host !== hostOf(facts) || workspaceKindOf(code) !== 'code') return null
  const job = facts.workspaces().find(w => w.id === from.workspaceId)
  if (!job?.sector || workspaceKindOf(job) !== 'work') return null
  const side = sideOf(facts, code)
  const link = linksOf(facts).find(r => r.workHost === from.host && r.workWorkspaceId === job.id &&
    r.workSector === job.sector && codeSideIs(r, side))
  if (!link) return null
  return ownerHolds(link, job) ? job : null
}

/** Whether a link's sector is the account's that this computer is signed in to, for a sector he made; any built-in one is. */
const ownerHolds = (link: WorkspaceLink, job: WorkspaceMeta): boolean =>
  builtInSector(job.sector!) || (!!link.sectorOwner && link.sectorOwner === linkSource.grant?.(job.id, job.sector!))

/**
 * The jobs a repo's link rows name, each once: this computer's own rows and its copies of other computers' rows that
 * name the repo (links/store.ts `replaceCopies`). Counted from the rows alone, never through `linkedJob`: that also
 * asks the LifeOS grant of a sector he made, which is absent until LifeOS connects, and "cannot ask yet" must never
 * read as "he removed the link" or "the repo has one job".
 */
export function jobRowsOfRepo(facts: ScopeFacts, code: WorkspaceMeta): WorkspaceLink[] {
  const seen = new Set<string>()
  return linksOfCode(linksOf(facts), sideOf(facts, code)).filter((row) => {
    const key = `${row.workHost}\n${row.workWorkspaceId}`
    return !seen.has(key) && !!seen.add(key)
  })
}

/** The repo of a plain repo thread: none for a thread that is not plain (a reviewer, a Work thread, a thread a job's
 *  thread marked: its scope or its mark names its job already) or that is in no repo. */
export function plainRepoOf(facts: ScopeFacts, session: Pick<SessionMeta, 'scope' | 'linkFrom' | 'agentType' | 'projectId' | 'workspaceId'>): WorkspaceMeta | null {
  if (session.agentType === 'reviewer' || sessionScopeOf(session) === 'work' || fencedSession(session)) return null
  const code = workspaceOfSession(facts, session)
  return code && workspaceKindOf(code) === 'code' ? code : null
}

/** A link row's job as this computer holds it: its own row, or its stand-in of a job another computer keeps, with the
 *  sector the link was made for, and not withheld (Purdue). Null while this computer has neither (`farJobRowsOf`). */
function jobOfRow(facts: ScopeFacts, row: WorkspaceLink): WorkspaceMeta | null {
  const job = jobNamedBy(facts, row)
  return job && !ONE_KIND_WITHHELD.includes(job.sector!) ? job : null
}
/** The same, a withheld job too. */
function jobNamedBy(facts: ScopeFacts, row: WorkspaceLink): WorkspaceMeta | null {
  const job = row.workHost === hostOf(facts) ? facts.workspaces().find((w) => w.id === row.workWorkspaceId) : standInOf(facts, row)
  return job?.sector && workspaceKindOf(job) === 'work' && job.sector === row.workSector ? job : null
}

/** Every job of this computer, its own or a stand-in, that he linked a repo to, in the order he linked them: a withheld
 *  one too, whose own setting the caller asks (shelf.ts). A sector he made that LifeOS names another account's is left out. */
export function jobsLinkedTo(facts: ScopeFacts, code: WorkspaceMeta): WorkspaceMeta[] {
  return jobRowsOfRepo(facts, code).flatMap((row) => {
    const job = jobNamedBy(facts, row)
    if (!job) return []
    const grant = builtInSector(job.sector!) || !row.sectorOwner ? undefined : linkSource.grant?.(job.id, job.sector!)
    return grant && grant !== row.sectorOwner ? [] : [job]
  })
}

/** The rows of a repo's jobs that another computer keeps and that are not withheld: jobs a plain thread here has only
 *  once each one's home says so (home/plainHere.ts). */
export const farJobRowsOf = (facts: ScopeFacts, code: WorkspaceMeta): WorkspaceLink[] =>
  jobRowsOfRepo(facts, code).filter((row) => row.workHost !== hostOf(facts) && !!row.workSector && !ONE_KIND_WITHHELD.includes(row.workSector))

/** Whether a repo's thread sits beside a job's plain threads: his rows link its repo to a job this computer has, not
 *  withheld, whose work and code he does not keep apart. For a reviewer, which carries no job itself. */
export function besideJob(facts: ScopeFacts, session: SessionMeta): boolean {
  const code = workspaceOfSession(facts, session)
  return !!code && workspaceKindOf(code) === 'code' && [...standingJobsOf(facts, code).values()].some((job) => facts.given?.(job.id) !== false)
}

/** Whether a plain thread's repo is linked to a job another computer keeps, of which this one has no stand-in yet: its
 *  home has not answered here, so the thread carries no job and nothing here can hold an act for him under it. */
export function jobUnasked(facts: ScopeFacts, session: SessionMeta): boolean {
  const code = plainRepoOf(facts, session)
  return !!code && farJobRowsOf(facts, code).some((row) => !standInOf(facts, row))
}

/** A repo's job for a thread with no mark of its own: its one job where this computer has it, itself or by a stand-in,
 *  `'every'` where its rows name two or more, null where it has none or its one job is not here to record (Purdue, a job
 *  whose home has not been asked yet). */
export function repoJobOf(facts: ScopeFacts, code: WorkspaceMeta): WorkspaceMeta | 'every' | null {
  const rows = jobRowsOfRepo(facts, code)
  return !rows.length ? null : rows.length === 1 ? jobOfRow(facts, rows[0]!) : 'every'
}

/** The jobs of a repo this computer has, whose own LifeOS keys serve the repo's plain threads where the repo's key has
 *  no value here (addons/scope.ts `withJobKeys`); none for any other workspace. */
export function repoLifeosOf(facts: ScopeFacts, workspaceId: string): string[] {
  const code = facts.workspaces().find((w) => w.id === workspaceId)
  return code && workspaceKindOf(code) !== 'work' ? [...standingJobsOf(facts, code).keys()] : []
}

/**
 * The job a plain repo thread is recorded with (docs/agents/workspace-links.md "A plain thread carries its job"): his
 * own unfenced thread in a repo he linked to a job. The repo's one job, where this computer has it (`jobOfRow`). Where
 * its rows name two jobs or more, on this computer or another, `'every'`: each act of the thread then names its job. His
 * own thread from a job (`by: 'owner'`) is recorded with that job while its link stands, and with no other in its
 * place. Null for a thread that is not plain, a repo with no job, a job this computer has no row of, and a withheld job
 * (Purdue). Read from the link rows: what hands out the job's things asks the live link as well (`plainJobsOf`). A
 * helper, or a thread another thread started, takes the job of the thread that made it before this is asked
 * (sessions.ts `plainJobFor`).
 */
export function plainJobOf(facts: ScopeFacts, session: Pick<SessionMeta, 'scope' | 'linkFrom' | 'agentType' | 'projectId' | 'workspaceId'>): WorkspaceMeta | 'every' | null {
  const code = plainRepoOf(facts, session)
  if (!code) return null
  // His own thread from a job names its job: that one while its link stands, and no other job in its place.
  const from = session.linkFrom?.by === 'owner' ? session.linkFrom : null
  if (!from) return repoJobOf(facts, code)
  const own = jobRowsOfRepo(facts, code).find((r) => r.workHost === from.host && r.workWorkspaceId === from.workspaceId)
  return own ? jobOfRow(facts, own) : null
}

/** The jobs a record in this repo may name and stand: each job this computer has that one of the repo's rows names
 *  (`jobOfRow`), by its id. The one test of "a record stands", for a birth, an arrival and the backfill alike. */
export function standingJobsOf(facts: ScopeFacts, code: WorkspaceMeta): Map<string, WorkspaceMeta> {
  const jobs = new Map<string, WorkspaceMeta>()
  for (const row of jobRowsOfRepo(facts, code)) {
    const job = jobOfRow(facts, row)
    if (job) jobs.set(job.id, job)
  }
  return jobs
}

/** A record stands while a row of his still links the thread's repo to that job, this computer has the job and it is not
 *  withheld, and the thread is plain; `EVERY_JOB` while the repo has any job. Asked of the rows alone, as `plainJobOf` is. */
export function recordStands(facts: ScopeFacts, session: SessionMeta, recorded: string): boolean {
  const code = plainRepoOf(facts, session)
  return !!code && (recorded === EVERY_JOB ? jobRowsOfRepo(facts, code).length > 0 : standingJobsOf(facts, code).has(recorded))
}

/** Whether the link of a repo to a job this computer has is live now. A stand-in's is read from this computer's copy of
 *  it, which can lag his unlink: each call asks the home as well (home/calls.ts `tools.call`). */
function linkLive(facts: ScopeFacts, job: WorkspaceMeta, code: WorkspaceMeta): boolean {
  if (!job.home) return !!linkedJob(facts, { host: hostOf(facts), workspaceId: job.id }, code)
  const link = linksOf(facts).find((r) => r.workHost === job.home && r.workSector === job.sector && codeSideIs(r, sideOf(facts, code)))
  return !!link && ownerHolds(link, job)
}

/**
 * A job that lives on another computer and has no row on this one, as this computer's copy of its link names it. It is
 * no workspace of this computer: its id is `FAR_JOB`'s, its `home` the computer the link names, and everything read of
 * it is that home's answer (home/standIn.ts `linkRead`).
 */
export type FarJob = WorkspaceMeta & { far: WorkspaceLink }
export const isFarJob = (job: WorkspaceMeta): job is FarJob => 'far' in job
const farJob = (link: WorkspaceLink): FarJob =>
  ({ id: farJobId(link.workHost, link.workWorkspaceId), name: link.workName, path: '', git: false, kind: 'work', sector: link.workSector, home: link.workHost, createdAt: 0, far: link }) as FarJob

/** This computer's stand-in of the job a link copy names: the Work row of that sector whose home is the link's computer. */
const standInOf = (facts: ScopeFacts, link: WorkspaceLink): WorkspaceMeta | null =>
  facts.workspaces().find((w) => workspaceKindOf(w) === 'work' && !!w.home && w.home === link.workHost && !!link.workSector && w.sector === link.workSector) ?? null

/**
 * A job by the id a started thread's add-on scope carries (addons/scope.ts `LINKED_JOB`): a Work row of this computer,
 * its own or a stand-in, or a job it has no row of, found again by its copy of the link.
 */
export function jobById(facts: ScopeFacts, id: string): WorkspaceMeta | null {
  if (!id.startsWith(FAR_JOB)) return facts.workspaces().find((w) => w.id === id && workspaceKindOf(w) === 'work') ?? null
  const here = hostOf(facts)
  const link = linksOf(facts).find((l) => !!l.workSector && l.workHost !== here && farJobId(l.workHost, l.workWorkspaceId) === id)
  return link ? farJob(link) : null
}

/** The repos on this computer linked to a job, by the rows and copies it holds: of its own job, its stand-in's home, or a far job's link. */
export function reposOfJob(facts: ScopeFacts, job: WorkspaceMeta): string[] {
  const here = hostOf(facts)
  const of = (l: WorkspaceLink): boolean =>
    isFarJob(job) ? l.workHost === job.far.workHost && l.workWorkspaceId === job.far.workWorkspaceId
      : job.home ? l.workHost === job.home && !!job.sector && l.workSector === job.sector
        : l.workHost === here && l.workWorkspaceId === job.id
  const links = linksOf(facts).filter(of)
  return facts.workspaces().filter((w) => workspaceKindOf(w) !== 'work' && links.some((l) => codeSideIs(l, sideOf(facts, w)))).map((w) => w.id)
}

/**
 * The job of a code thread a job's thread started (a mark with no sector), where this computer can name it:
 *
 *  - a mark of this computer: its own job while the link to the thread's repo stands, or its stand-in of the job
 *    (a stand-in keeps no copy of the link, so the mark names it for discovery, as a project thread's does);
 *  - a mark of another computer (remote/crossHostThreads.ts `startLinkedCode`): the job this computer's copy of the
 *    link names, as its stand-in here when there is one, else as a `FarJob`.
 *
 * For every job that lives elsewhere the thread's start asks the home whether the link still stands and for its
 * settings (home/calls.ts `withMarkedJob`); no answer reads as fenced.
 */
export function markedJob(facts: ScopeFacts, session: SessionMeta): WorkspaceMeta | null {
  const from = session.linkFrom
  if (!from || from.by !== 'thread' || projectThread(session) || session.agentType === 'reviewer' || sessionScopeOf(session) === 'work') return null
  const code = workspaceOfSession(facts, session)
  if (!code || workspaceKindOf(code) === 'work') return null
  if (from.host === hostOf(facts)) {
    const local = facts.workspaces().find((w) => w.id === from.workspaceId && workspaceKindOf(w) === 'work')
    return local?.home ? local : linkedJob(facts, from, code)
  }
  const side = sideOf(facts, code)
  const link = linksOf(facts).find((l) => l.workHost === from.host && l.workWorkspaceId === from.workspaceId && !!l.workSector && codeSideIs(l, side))
  return link ? (standInOf(facts, link) ?? farJob(link)) : null
}

export function projectJob(facts: ScopeFacts, session: SessionMeta): WorkspaceMeta | null {
  const from = session.linkFrom
  if (!from || !projectThread(session) || session.agentType === 'reviewer') return null
  const code = workspaceOfSession(facts, session)
  // A stand-in never stores a copy of the grant. The stamp identifies the
  // scope for discovery. Calls and landings recheck the live home separately.
  const local = facts.workspaces().find(w => w.id === from.workspaceId && w.kind === 'work')
  if (local?.home && from.host === hostOf(facts) && code?.kind !== 'work' && code && local.sector === from.projectSector) return local
  const job = code && linkedJob(facts, from, code)
  return job && job.sector === from.projectSector ? job : null
}

/**
 * The row on this host of the job a fenced thread works for: its own workspace, or the one its mark names while the
 * thread's repo is still linked to it. Null for a thread with no job, a mark of another host's job, and a lost link.
 */
export function jobHereOf(facts: ScopeFacts, session: SessionMeta): WorkspaceMeta | null {
  if (projectThread(session)) return projectJob(facts, session)
  const job = fencedJobOf(facts, session)
  const row = job?.host === hostOf(facts) ? facts.workspaces().find((w) => w.id === job.id && workspaceKindOf(w) === 'work') : undefined
  if (!row || sessionScopeOf(session) === 'work') return row ?? null
  const code = workspaceOfSession(facts, session)
  // A stand-in keeps no links: its home answers at each start and call.
  return code && (row.home || workspacesLinked(facts, sideOf(facts, row), sideOf(facts, code))) ? row : null
}

/** Whether two code workspaces are linked to one job: a thread outside the fence starts from one into the other. */
export function shareJob(facts: ScopeFacts, a: WorkspaceMeta, b: WorkspaceMeta): boolean {
  const theirs = linksOfCode(linksOf(facts), sideOf(facts, b))
  return linksOfCode(linksOf(facts), sideOf(facts, a)).some((x) => theirs.some((y) => x.workHost === y.workHost && x.workWorkspaceId === y.workWorkspaceId))
}

/** A code thread that came across a link: marked (`by: 'thread'`) or his own from the job (`by: 'owner'`). */
export interface CodeStamp {
  scope: 'code'
  linkFrom: LinkFrom
}

/**
 * The scope a new thread is stamped with: a `Stamp` for a Work thread, null
 * for a code thread, or a `WorkRefused` when the create would take a Work
 * thread's child out of its workspace, would make a Work thing while the
 * switch is off, or asks for a kind of thread Work has none of.
 */
export function stampScope(facts: ScopeFacts, input: StampInput): Stamp | CodeStamp | null {
  const stamp = scopeAtBirth(facts, input)
  const link = stamp?.linkFrom
  if (!stamp || link?.by !== 'thread' || projectPressRequired(stamp)) return stamp
  // Across a link the new row names the other workspace. Preserve the press rule separately
  // so a Work child never takes a repo thread's scope or relies on the starter staying here.
  const delegated = input.inherited?.projectPress || [input.asked.parentId, input.asked.startedBy].some(
    id => id && projectPressUp(key => facts.session(key), id) === true
  )
  return delegated ? { ...stamp, linkFrom: { ...link, projectPress: true } } : stamp
}

function scopeAtBirth(facts: ScopeFacts, input: StampInput): Stamp | CodeStamp | null {
  const { asked, project } = input
  const row = (id: string | null | undefined): SessionMeta | null => (id ? facts.session(id) : null)
  const work = (id: string | null | undefined): SessionMeta | null => {
    const s = row(id)
    return s && sessionScopeOf(s) === 'work' ? s : null
  }
  const named = project ? (facts.workspaces().find((w) => w.id === project.workspaceId) ?? null) : input.workspace
  const namedIsCode = !!named && workspaceKindOf(named) !== 'work'
  // A marked code thread's mark follows its parent and its starter, as scope does; once marked, always marked.
  const markedUp = [row(asked.parentId), row(asked.startedBy)].find((s) => marked(s)) ?? null
  // A plan can outlive its link. Check the destination and pinned sector before making a build.
  const inherited = input.inherited
  if (inherited && projectThread({ linkFrom: inherited })) {
    const job = named && linkedJob(facts, inherited, named)
    if (!input.enabled || !job || job.sector !== inherited.projectSector || asked.scope === 'work' ||
        (markedUp && projectJob(facts, markedUp)?.id !== job.id))
      throw new WorkRefused('This plan no longer has access to its job and repo.')
    return { scope: 'code', linkFrom: inherited }
  }
  // Older hosts refuse Work scope in a repo, so a project create cannot silently become an owner thread.
  if (asked.scope === 'work' && asked.fromJob) {
    if (!input.enabled) throw new WorkRefused(WORK_OFF)
    const from = asked.fromJob
    if (!namedIsCode || asked.startedBy != null || asked.parentId != null)
      throw new WorkRefused("A job's thread in a repo needs the job and its linked repo.")
    const job = linkedJob(facts, from, named)
    if (job?.sector) return { scope: 'code', linkFrom: { host: from.host, workspaceId: job.id, by: 'thread', projectSector: job.sector } }
    // A job with no LifeOS sector has nothing for a project thread to carry: its repo's thread is the older marked one,
    // inside the same fence with the code tools alone, on the job's own computer and its live link.
    const bare = from.host === hostOf(facts) ? facts.workspaces().find((w) => w.id === from.workspaceId && sectorless(w)) : undefined
    if (!bare || !workspacesLinked(facts, sideOf(facts, bare), sideOf(facts, named))) throw new WorkRefused('This computer cannot confirm the job and its link to this repo.')
    return { scope: 'code', linkFrom: { host: from.host, workspaceId: bare.id, by: 'thread' } }
  }
  if (markedUp && projectThread(markedUp)) {
    const job = projectJob(facts, markedUp)
    if (!input.enabled) throw new WorkRefused(WORK_OFF)
    if (!job) throw new WorkRefused(LOST_JOB)
    if (asked.scope === 'work' || (named && !namedIsCode)) {
      if (asked.parentId) throw new WorkRefused(`refused: a subagent works in its parent's repo. Start a thread in ${job.name} instead.`)
      if (named?.id !== job.id) throw new WorkRefused(named && !namedIsCode ? otherJobWords(named.name, job.name) : `refused: name ${job.name} (workspaceId "${job.id}") to start a thread in it.`)
    } else {
      if (named && linkedJob(facts, markedUp.linkFrom!, named)?.id !== job.id) throw new WorkRefused(notLinkedWords(named.name, job.name))
      return { scope: 'code', linkFrom: markedUp.linkFrom! }
    }
  }
  // Work → code, across a link: only a start (a Work thread's subagent is a Work thread), into a code workspace its job is linked to.
  const starter = work(asked.startedBy)
  if (starter && !asked.parentId && namedIsCode && asked.scope !== 'work') {
    const home = workHomeOfSession(facts, starter)
    if (typeof home === 'string') throw new WorkRefused(`refused: ${home === 'chat' ? 'this chat' : 'this thread'} has no job to link from, so it starts no threads in a repo.`)
    if (!workspacesLinked(facts, sideOf(facts, home), sideOf(facts, named!))) throw new WorkRefused(notLinkedWords(named!.name, home.name))
    // One kind (docs/agents/workspace-links.md): a thread of the one kind starts a project thread of its own job,
    // with the job's Work tools and the code tools, behind the same fence, its sends held for his press. Only on the
    // job's live link with its sector (`linkedJob`); else the older marked thread, which has code tools alone.
    if (facts.oneKind?.(starter.id)) {
      const job = linkedJob(facts, { host: hostOf(facts), workspaceId: home.id }, named!)
      if (job?.sector && !ONE_KIND_WITHHELD.includes(job.sector)) return { scope: 'code', linkFrom: { host: hostOf(facts), workspaceId: job.id, by: 'thread', projectSector: job.sector } }
    }
    return { scope: 'code', linkFrom: { host: hostOf(facts), workspaceId: home.id, by: 'thread' } }
  }
  const from = work(asked.parentId) ?? starter
  let workspace: WorkspaceMeta | null
  let linkFrom: LinkFrom | undefined
  if (from) {
    const home = workHomeOfSession(facts, from)
    if (home === 'orphan') throw new WorkRefused('refused: this thread has no workspace for its job on this host, so it starts no threads.')
    const own = home === 'chat' ? null : home
    const where = own ? `its own workspace (${own.name})` : 'chats across jobs, outside every workspace'
    if (project && project.workspaceId !== own?.id) throw new WorkRefused(`refused: a job's thread starts threads only in ${where}; ${named?.name ?? project.name} is outside it.`)
    if (!project && asked.workspaceId && asked.workspaceId !== own?.id) throw new WorkRefused(`refused: a job's thread starts threads only in ${where}.`)
    if (asked.scope === 'code') throw new WorkRefused("refused: a thread a job's thread starts is a thread of that job; leave scope out.")
    workspace = own
    // A Work thread's child keeps where its parent came from.
    linkFrom = from.linkFrom
  } else if (named && workspaceKindOf(named) === 'work') {
    if (asked.scope === 'code') throw new WorkRefused(`refused: ${named.name} is a job, so a thread started in it is the job's own; leave scope out.`)
    // Code → Work: a code thread starts a Work thread only in a job its own workspace is linked to.
    const codeStarter = row(asked.startedBy)
    if (codeStarter && !asked.parentId) {
      const its = workspaceOfSession(facts, codeStarter)
      if (!its || !workspacesLinked(facts, sideOf(facts, its), sideOf(facts, named))) throw new WorkRefused(notLinkedWords(its?.name ?? 'a thread outside every workspace', named.name))
      // A thread of one job starts nothing in another job linked to the same repo.
      const mark = marked(codeStarter) ? codeStarter.linkFrom! : null
      const own = mark && (input.starterJob ?? (mark.host === hostOf(facts) ? mark.workspaceId : null))
      if (mark && own !== named.id) throw new WorkRefused(otherJobWords(named.name, linkedWorkspaceName(facts, mark, 'work')))
      linkFrom = { host: hostOf(facts), workspaceId: its.id, by: 'thread' }
    }
    workspace = named
  } else if (asked.scope === 'work') {
    if (project || asked.workspaceId) throw new WorkRefused(`refused: ${named?.name ?? 'that workspace'} is not a job. A thread with scope "work" lives in a job or outside every workspace.`)
    workspace = null
  } else {
    if (markedUp?.linkFrom) {
      // A marked thread starts only in a code workspace its own job is linked to: the mark is the link's grant, never a pass to his other repos.
      if (named) refuseUnlinked(facts, markedUp.linkFrom, named)
      return { scope: 'code', linkFrom: markedUp.linkFrom }
    }
    // His own create from a job into a code workspace it is linked to: listed with the job, not marked.
    if (asked.fromJob && named && !asked.startedBy && !asked.parentId) {
      const job = asked.fromJob
      refuseUnlinked(facts, job, named)
      return { scope: 'code', linkFrom: { host: job.host, workspaceId: job.workspaceId, by: 'owner' } }
    }
    return null
  }
  if (!input.enabled) throw new WorkRefused(WORK_OFF)
  // A subagent has no type of its own; a root is one of WORK_THREAD_TYPES. Read last: the scope above never turned on it.
  if (!asked.parentId && !(asked.threadType && WORK_THREAD_TYPES.includes(asked.threadType)))
    throw new WorkRefused(notWorkTypeWords(asked.threadType ? `"${asked.threadType}"` : 'an untyped one'))
  return { scope: 'work', workspace, from, ...(linkFrom ? { linkFrom } : {}) }
}

/**
 * A Work build's plan (docs/agents/work-scope.md "Types"): the file a planning Work thread of its own home wrote,
 * read before the plan is stored or seeded. Null when it is; else the refusal. A plan of code, of another job or of
 * Work Chats for a job's build (and the other way) never enters the build: its first message would tell it to
 * work from another scope's words.
 */
export function workPlanRefusal(facts: ScopeFacts, sessions: readonly SessionMeta[], home: WorkspaceMeta | null, planPath: string): string | null {
  const ours = (s: SessionMeta): boolean => {
    const its = workHomeOfSession(facts, s)
    return its === 'chat' ? !home : typeof its !== 'string' && its.id === home?.id
  }
  if (sessions.some((s) => s.threadType === 'planning' && s.planPath === planPath && sessionScopeOf(s) === 'work' && ours(s))) return null
  const where = home ? `its own workspace (${home.name})` : 'chats outside every job'
  return `refused: a build in a job works only from a plan of ${where}; ${planPath} is not one. Leave planPath out, or name the plan one of its planning threads wrote.`
}

/** Refuses, in the named sentence, a code workspace the job (here or on its own host) is not linked to. */
function refuseUnlinked(facts: ScopeFacts, job: Pick<LinkFrom, 'host' | 'workspaceId'>, code: WorkspaceMeta): void {
  const jobRow = job.host === hostOf(facts) ? facts.workspaces().find((w) => w.id === job.workspaceId) : null
  const side: LinkSide = jobRow ? sideOf(facts, jobRow) : { host: job.host, workspaceId: job.workspaceId }
  if (workspacesLinked(facts, side, sideOf(facts, code))) return
  const name = jobRow?.name ?? linksOf(facts).find((r) => r.workHost === job.host && r.workWorkspaceId === job.workspaceId)?.workName ?? 'that job'
  throw new WorkRefused(notLinkedWords(code.name, name))
}

/** A folder name from a workspace's name: no separators, no dots at the ends, never empty. */
export function workFolderName(name: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    .trim()
  return clean || 'Work'
}

/** Where the app keeps Work folders on this host: `<work root>/Work`. A workspace is a folder under it, and Work Chats run in `Chats`. */
export const workFoldersRoot = (store: { getSetting(key: string): string | null }): string => join(workRoot(store).root, 'Work')
export const WORK_CHATS_FOLDER = 'Chats'

let checkDesktop: ((session: SessionMeta, host: string) => Promise<boolean>) | undefined
/** `mayUseFarDesktop` as a call asks it: the job's home answers for a job of another host, and one that cannot is no yes. */
export async function confirmFarDesktop(session: SessionMeta, host: string): Promise<boolean> {
  return checkDesktop && fencedSession(session) ? checkDesktop(session, host) : mayUseFarDesktop(session, host)
}

let desktops: ((session: SessionMeta) => readonly string[] | 'elsewhere') | null = null
/**
 * Whether a thread may use another host's desktop: the Mac bridge's tools,
 * and computer use carried to a Mac. A thread outside the fence always may (its
 * bridge setting decides). A thread of a job may unless he turned that computer
 * off in the job's settings ("Computer use on <host>"), whichever of the job's
 * workspaces it runs in. With no host named: whether its tools are offered at
 * all; the computer a call names is judged at the call. A Work
 * Chat, which has no job to be given one, never.
 */
export function mayUseFarDesktop(session: SessionMeta, host: string | null): boolean {
  if (!fencedSession(session)) return true
  const may = desktops?.(session) ?? []
  // The switches of a job another computer keeps are read there at each call (`confirmFarDesktop`), never known here.
  return host ? may !== 'elsewhere' && may.includes(host) : may === 'elsewhere' || may.length > 0
}

const isDesktop = (platform: string | null | undefined): boolean => platform === 'darwin' || platform === 'win32'
/** `MAC_BRIDGE_OFFER` (@shared/contract-macbridge), spelt here: scope.ts loads no contract (scope.test.ts), and newWorkspace.test.ts holds the two equal. */
export const LENDING_OFFER = 'mac-bridge'

type HostFacts = { id: string; name?: string | null; platform?: string | null }

/**
 * The desktops this host knows (`work.desktops`, `WorkDesktop`), once each: this host when it is a Mac or a PC,
 * each saved host whose last hello named one, and each host registered here to lend its desktop (the Mac bridge's
 * `peer.register`: a PC paired to the box by an ordinary link is one). A lender says its platform in
 * `build.platform`; one that says none is an older Mac, and one that says another (a Linux host) lends no desktop.
 */
export function desktopsOf(here: HostFacts & { platform: string }, saved: readonly HostFacts[], lending: readonly HostFacts[]): WorkDesktop[] {
  const out = new Map<string, WorkDesktop>()
  const add = (host: HostFacts, platform: WorkDesktop['platform']): void => {
    if (!out.has(host.id)) out.set(host.id, { id: host.id, name: host.name?.trim() || host.id, platform })
  }
  if (isDesktop(here.platform)) add(here, here.platform as WorkDesktop['platform'])
  for (const host of saved) if (isDesktop(host.platform)) add(host, host.platform as WorkDesktop['platform'])
  for (const host of lending) if (host.platform == null || isDesktop(host.platform)) add(host, (host.platform ?? null) as WorkDesktop['platform'])
  return [...out.values()]
}

/** What `desktopsOf` reads on this host: its own platform, the saved links' hellos and the registered lenders' own words, each name as said (`work.desktops` shortens them). */
export function knownDesktops(deps: Pick<WorkDeps, 'environmentId' | 'peers' | 'peerCalls'> & Partial<Pick<WorkDeps, 'hostLive'>>): WorkDesktop[] {
  const saved = deps.peers?.all().map((link) => ({ id: link.id, name: link.env.name, platform: link.build?.platform ?? link.env.platform })) ?? []
  const lending = (deps.peerCalls?.registeredIds(LENDING_OFFER) ?? []).map((id) => {
    const info = deps.peerCalls?.info(id)
    return { id, name: info?.name ?? deps.peerCalls?.nameOf(id) ?? id, platform: info?.build?.platform ?? null }
  })
  // A given computer is a desktop only while its binding is live (devices/binding.ts `mayRoute`).
  return desktopsOf({ id: deps.environmentId, platform: process.platform }, saved, lending).filter((d) => deps.hostLive?.(d.id) ?? true)
}

/**
 * The owner's desktops a new Work workspace may use from the start (the owner's ruling, 2026-11-22: things
 * work by default and he turns them off): every desktop `knownDesktops` lists when it is made. A desktop that
 * pairs later joins it then (`joinNewDesktops`); `work.desktops` lists it, and Settings → Work switches it as "Computer use on <host>".
 */
export function ownerDesktops(
  here: HostFacts & { platform: string },
  saved: readonly HostFacts[],
  lending: readonly HostFacts[],
  /** A given computer is one only while its binding is live (devices/binding.ts `mayRoute`). */
  live: (envId: string) => boolean = () => true
): string[] {
  return desktopsOf(here, saved, lending)
    .map((desktop) => desktop.id)
    .filter((id) => live(id))
}

/** The desktops this host has offered to its Work workspaces: a setting, so a desktop is joined to them once. */
export const DESKTOPS_SEEN_KEY = 'work.desktops.seen'

/** Computers a job with no limit was given by name before this host knew them (settings.ts `named`). */
export const DESKTOPS_NAMED_KEY = 'work.desktops.named'

function desktopsSeen(store: Pick<WorkDeps['store'], 'getSetting'>, key = DESKTOPS_SEEN_KEY): string[] | null {
  try {
    const parsed = JSON.parse(String(store.getSetting(key))) as unknown
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : null
  } catch {
    return null
  }
}

/** What a job with no list of its own may use: every desktop known now, one seen before that sleeps, and
 *  each of his computers reached through the box (a job kept on a Mac links to the box alone). */
export const unlimitedDesktops = (deps: Parameters<typeof knownDesktops>[0] & Pick<WorkDeps, 'store'> & Partial<Pick<WorkDeps, 'carriedHosts'>>): string[] => [
  ...new Set([...knownDesktops(deps).map((d) => d.id), ...(desktopsSeen(deps.store) ?? []), ...(desktopsSeen(deps.store, DESKTOPS_NAMED_KEY) ?? []), ...(deps.carriedHosts?.() ?? []).map((h) => h.id)])
]

/** Keeps the computers named for a job with no limit that `unlimitedDesktops` does not hold yet. */
export function nameDesktops(deps: Parameters<typeof unlimitedDesktops>[0], ids: readonly string[]): void {
  const have = unlimitedDesktops(deps)
  const fresh = ids.filter((id) => !have.includes(id))
  if (fresh.length) deps.store.setSetting(DESKTOPS_NAMED_KEY, JSON.stringify([...(desktopsSeen(deps.store, DESKTOPS_NAMED_KEY) ?? []), ...fresh]))
}

/**
 * A desktop that pairs after a Work workspace was made joins that workspace's "Computer use on <computer>", in every
 * Work workspace here, once (F-default-allow.md row 3). The first run only notes the desktops known then, so a
 * desktop he turned off somewhere stays off; one this host has seen before, removed and back (F10), joins nothing.
 */
export function joinNewDesktops(
  deps: Pick<WorkDeps, 'environmentId' | 'peers' | 'peerCalls' | 'store' | 'registry'> & Partial<Pick<WorkDeps, 'hostLive'>>,
  settings: { workspace(id: string): { mayUseDesktop: string[] }; set(id: string, patch: { mayUseDesktop: string[] }): void }
): string[] {
  const known = knownDesktops(deps).map((desktop) => desktop.id)
  const seen = desktopsSeen(deps.store)
  if (seen === null) {
    deps.store.setSetting(DESKTOPS_SEEN_KEY, JSON.stringify(known))
    return []
  }
  const fresh = known.filter((id) => !seen.includes(id))
  if (!fresh.length) return []
  for (const w of deps.registry.listWorkspaces()) {
    if (workspaceKindOf(w) !== 'work' || w.home) continue
    const now = settings.workspace(w.id).mayUseDesktop
    const add = fresh.filter((id) => !now.includes(id))
    if (add.length) settings.set(w.id, { mayUseDesktop: [...now, ...add] })
  }
  deps.store.setSetting(DESKTOPS_SEEN_KEY, JSON.stringify([...seen, ...fresh]))
  return fresh
}

export const scopePart: ScopePart = (ctx, deps, homes, servers) => {
  homes.mountStandIns(ctx, deps)
  // The links every scope check across a link reads: this host's own rows and its copies (links/store.ts).
  setLinkSource({
    grant: (id, key) => ctx.lifeos.sectorGrant?.(id, key),
    confirm: (row, run) => deps.registry.withJobLinks?.(row, run) ?? Promise.resolve('state'),
    host: deps.environmentId,
    rows: () => scopeLinks(deps.db)
  })
  const facts = scopeFactsOf(deps.registry)
  // A Work scope's `away` is the thread's own workspace's switch (sessions.ts awayFor): no other workspace speaks for it.
  const here = { host: deps.environmentId, away: (session: SessionMeta) => deps.registry.awayFor?.(session.id) ?? false }
  // The add-on registry reads a thread's scope from here: a Work thread sees its workspace's rows and the global ones marked for Work.
  configureAddonScope({
    scopeOf: (session) => projectThread(session) && !ctx.enabled() ? null : workAddonScope(facts, session),
    isWork: (workspaceId) => workspaceId === WORK_HOME || workspaceId === WORK_ORPHAN || facts.workspaces().some((w) => w.id === workspaceId && workspaceKindOf(w) === 'work'),
    // The id is a job's: a Work row here, or the job a started thread's scope names (`jobById`). Never a repo's.
    granted: (id, row) => {
      const job = jobById(facts, id)
      return !!job && ctx.enabled() && !!servers()?.visible(job, row)
    },
    // His switch for one workspace wins over the mark for every job, whether that workspace is fenced or not.
    off: (id, row) => {
      const job = jobById(facts, id)
      return !!job && !!servers()?.off(job, row)
    },
    markedJob: (session) => (ctx.enabled() ? (markedJob(facts, session)?.id ?? null) : null),
    nameOf: (id) => facts.workspaces().find((w) => w.id === id)?.name,
    lifeosOf: (id) => (ctx.enabled() ? repoLifeosOf(facts, id) : []),
    jobsOf: (session) => (ctx.enabled() ? plainJobsOf(facts, session).map((job) => ({ id: job.id, name: job.name })) : []),
    safe: row => servers()?.safe(row) ?? false,
    forWork: (addonId) => deps.addons?.workMarks(addonId)?.forWork ?? false,
    lifeosRow: (addonId) => deps.addons?.workMarks(addonId)?.role === 'lifeos'
  })
  // His own servers in a job's threads (openServers.ts): which job a thread inside the fence belongs to, and that job's switches.
  configureOpenServers({
    jobOf: (session) => {
      if (!ctx.enabled() || session.agentType === 'reviewer') return null
      if (sessionScopeOf(session) === 'work') {
        const home = workHomeOfSession(facts, session)
        return typeof home === 'string' ? null : home
      }
      if (projectThread(session)) return projectJob(facts, session)
      return markedJob(facts, session)
    },
    settings: (jobId) => ctx.settings.workspace(jobId),
    ownRules: (session) => underOwnRules(facts, session),
    // At a call: a stand-in asks the job's home again (home/calls.ts `withJobSettings`; no answer reads fenced and held).
    settingsNow: async (job) => (job.home && deps.registry.withJobSettings ? deps.registry.withJobSettings(job, () => ctx.settings.workspace(job.id)) : ctx.settings.workspace(job.id)),
    // A started thread's mark outlives an unlink at a home elsewhere: that home is asked (home/calls.ts `confirmMarked`).
    linkStands: async (session, job) => {
      if (!job.home) return true
      if (markedJob(facts, session)) return (await deps.registry.confirmMarked?.(session, job)) ?? false
      // A project thread on a stand-in is named by its stamp alone (`projectJob`): its home says whether the link stands (repoOpen.ts `confirm`).
      if (projectThread(session)) return deps.registry.projectSites ? deps.registry.projectSites.confirm(session).then((live) => !!live, () => false) : false
      return true
    },
    workspacesOf: (job, session) => {
      const own = session ? workspaceOfSession(facts, session)?.id : null
      return [...new Set([job.id, ...(own ? [own] : []), ...reposOfJob(facts, job)])]
    },
    lifeosAddress: () => servers()?.lifeos().address ?? '',
    lifeosKeys: () => servers()?.lifeos().keys ?? []
  })
  // A code thread a job's thread started, whose job this computer holds a stand-in of: its start reads the home's settings too (sessions.ts `handleFor`).
  deps.registry.markedJob = (session) => (ctx.enabled() ? markedJob(facts, session) : null)
  checkDesktop = async (session, host) => {
    let row = jobHereOf(facts, session)
    // A thread whose job lives on another host: that home confirms the link, and its settings answer.
    if (!row && marked(session) && session.linkFrom!.host !== deps.environmentId) {
      const code = workspaceOfSession(facts, session)
      const site = code && (await deps.registry.projectSites?.birth(session.linkFrom!, code.id))
      row = (site && facts.workspaces().find((w) => w.id === site.from.workspaceId)) || null
    }
    if (!row) return false
    if (row.home) {
      const [job, code] = [row, marked(session) ? workspaceOfSession(facts, session) : null]
      const live = !code || (await deps.registry.withJobLinks?.(job, () => workspacesLinked(facts, sideOf(facts, job), sideOf(facts, code)))) === true
      return live && homes.mayUseDesktop(ctx, job, host)
    }
    return ctx.settings.workspace(row.id).mayUseDesktop.includes(host)
  }
  // A thread of a job on this computer's own screen, in its folder or a repo, whoever started it. A thread with no job
  // has no switch, and a box thread's call is judged by its own box.
  deps.registry.mayUseScreen = async (id) => {
    const session = rowOf(deps.registry, id)
    if (!session || !isDesktop(process.platform) || !(marked(session) || (sessionScopeOf(session) === 'work' && typeof workHomeOfSession(facts, session) !== 'string'))) return null
    try {
      if (await confirmFarDesktop(session, deps.environmentId)) return null
      return 'This job’s settings do not allow this computer’s screen. He can turn it on there: Computer use on, in Project settings.'
    } catch (err) {
      return `This job’s settings could not be asked, so its threads cannot use this computer’s screen now: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  desktops = (session) => {
    const job = jobHereOf(facts, session)
    if (!job) return marked(session) && session.linkFrom!.host !== deps.environmentId ? 'elsewhere' : []
    // Inside an answer of the job's home (home/calls.ts `withJobSettings`) its list is known; else it is asked at the call.
    if (job.home && !ctx.settings.answered?.(job.id)) return 'elsewhere'
    return ctx.settings.workspace(job.id).mayUseDesktop
  }
  // A desktop he pairs later joins every Work workspace here (F-default-allow.md row 3), each a stored choice he can turn off.
  const joinDesktops = (): void => void joinNewDesktops(deps, ctx.settings)
  joinDesktops()
  deps.peerCalls?.onRegister?.(() => joinDesktops())
  deps.peers?.onLinkUp?.(() => joinDesktops())
  // What a new thread is about is linked in LifeOS once its row exists (ctx.links, milestone 7).
  deps.registry.onAbout?.((session, about) => {
    void Promise.resolve()
      .then(() => ctx.links.link(about, session.id, session.title))
      .catch((err) => ctx.log(`thread ${session.id}: its ${about.kind} was not linked: ${err instanceof Error ? err.message : String(err)}`))
  })
  return {
    scopeOf: (sessionId, of) => {
      // Rows read undecorated: a Work root's decoration reads the Outbox, which asks this (`rowOf`).
      const scope = workScopeOf(facts, rowOf(deps.registry, sessionId), here, of)
      if (scope?.sector && !builtInSector(scope.sector) &&
        (!scope.workspaceId || !ctx.lifeos.sectorGrant?.(scope.workspaceId, scope.sector))) {
        return { ...scope, sector: null, routineRun: routineRunUp((id) => rowOf(deps.registry, id), sessionId) }
      }
      // the run a delegated child acts for, up its line (provenance.ts): the Forms withhold holds for it too
      return scope ? { ...scope, routineRun: routineRunUp((id) => rowOf(deps.registry, id), sessionId) } : null
    },
    mentionReach(sessionId, draft) {
      const reach = mentionReachOf(facts, deps.registry.get(sessionId) ?? null, draft)
      const id = reach?.workspaceId
      if (!id || !reach || reach.sectors === 'all') return reach
      return { ...reach, sectors: reach.sectors.filter(key => builtInSector(key) || ctx.lifeos.sectorGrant?.(id, key)) }
    },
    async createWorkspace(params, by) {
      if (!ctx.enabled()) throw new WorkRefused(WORK_OFF)
      const sector = params.sector ? SectorKeySchema.parse(params.sector) : null
      const { sectorAccount: account, sectorOperation: operation } = params
      let authorization: SectorAuthorization | undefined
      if (sector && (account || !builtInSector(sector))) {
        if (!account || !operation || !ctx.lifeos.authorizeSector) throw new WorkRefused('Review the LifeOS sector on its host first.')
        authorization = await ctx.lifeos.authorizeSector(by, sector, account)
        authorization.check()
        if (!ctx.enabled()) throw new WorkRefused(WORK_OFF)
      }
      const name = (params.name ?? '').trim() || sector || 'Work'
      const existing = (rows: WorkspaceMeta[]): WorkspaceMeta | undefined => {
        const taken = sector && rows.find(w => workspaceKindOf(w) === 'work' && w.sector === sector)
        if (!taken) return
        if (account && operation && taken.name === name && authorization?.matches(taken.id, operation)) return taken
        throw new WorkRefused(`refused: ${taken.name} already lives on ${homes.name(taken.home ?? deps.environmentId)}.`)
      }
      const make = async () => {
        // The switch, account and local rows may all have changed while the box answered.
        if (!ctx.enabled()) throw new WorkRefused(WORK_OFF)
        authorization?.check()
        const all = deps.registry.listWorkspaces()
        const concurrent = existing(all)
        if (concurrent) return concurrent
        const root = workFoldersRoot(deps.store)
        // The app makes the folder; a name already used here (a workspace's, or Work Chats') gets a number.
        const used = new Set(all.map((w) => w.path))
        const base = workFolderName(name) === WORK_CHATS_FOLDER ? `${WORK_CHATS_FOLDER} workspace` : workFolderName(name)
        let path = join(root, base)
        for (let n = 2; used.has(path) || existsSync(path); n++) path = join(root, `${base} ${n}`)
        mkdirSync(path, { recursive: true })
        const made = await deps.registry.createWorkspace(path, name, { kind: 'work', sector })
        if (authorization && operation) authorization.save(made.id, operation)
        // No list of computers: a limit is his to set, and one asleep now is not turned off. The Windows VM is a stored choice.
        ctx.settings.set(made.id, { windowsVm: true })
        return made
      }
      if (!sector) return make()
      const retry = existing(deps.registry.listWorkspaces())
      return retry ?? homes.withClaim(sector, account, by, make)
    },
    admitSession(params, by) {
      const admission = workAdmissionFor(params, id => rowOf(deps.registry, id))
      if (!admission) return
      if (admission === 'project') {
        if (by.fromThread || by.bare || by.kind === 'model' || (by.kind === 'remote' && !by.caps.includes('approve')))
          throw new WorkRefused('Starting a thread of a job in its repo requires approval access.')
      }
      if (!ctx.enabled()) throw new WorkRefused(WORK_OFF)
      // The scope is stamped, and a create Work cannot honour refused, where the row is made (stampScope).
      // What a thread is about is linked in LifeOS: until that is built, a create with a chip says so.
      if (params.about) {
        try {
          ctx.lifeos.connected()
        } catch (err) {
          if (err instanceof NotBuilt) throw new NotBuilt('session.create {about}', 7)
        }
      }
    }
  }
}

// ── provenance: the routine run a thread acts for (work/provenance.ts re-exports it) ──
// It lives here, where the scope is made, since this file loads nothing a pillar could fail (scope.test.ts).

/** The run a thread acts for when this host cannot follow its line to the end (a parent on another host, or past 32 links). */
export const ROUTINE_UNKNOWN = 'unknown-run'

type ProvenanceRow = Partial<Pick<SessionMeta, 'routineRunId' | 'parentId' | 'startedBy' | 'farStarter'>>

/**
 * Whether a thread, or any thread up its line on this computer (the one that made it, the one that started it), is
 * no Work thread: a thread in a repo, which reads the repo's text. A starter on another computer is not looked up
 * here: its id belongs to its host, and that host's own answer came with the start (`farStarter`, read by
 * `projectPressUp`). A row this computer does not hold is `projectPressUp`'s to judge too (an unproven line).
 */
export function repoTextUp(get: (id: string) => (ProvenanceRow & Pick<SessionMeta, 'scope'>) | null | undefined, sessionId: string): boolean {
  const pending = [sessionId]
  const seen = new Set<string>()
  for (let hops = 0; pending.length && hops <= 64; hops++) {
    const id = pending.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    const row = get(id)
    if (!row) continue
    if (row.scope !== 'work') return true
    if (row.parentId) pending.push(row.parentId)
    if (!row.farStarter && row.startedBy) pending.push(row.startedBy)
  }
  return false
}

/**
 * Whether what a thread holds goes by his own press on the item alone: no standing grant, no "Approve everything
 * automatically", no earned run. The one rule the Outbox and the LifeOS-held items ask (work/outbox/ctx.ts,
 * lifeosHeld.ts): a project line or an unproven one (`projectPressUp`), or a line with a thread in a repo
 * (`repoTextUp`), which covers his own plain thread that has its job's things and a Work thread it starts.
 */
export function pressOnlyLine(get: (id: string) => (ProvenanceRow & Pick<SessionMeta, 'scope' | 'linkFrom' | 'projectPress' | 'openedRepo'>) | null | undefined, sessionId: string): boolean {
  return projectPressUp(get, sessionId) !== false || repoTextUp(get, sessionId)
}

/** Follow both parent and starter for older rows that predate the birth stamp.
 * Null means the host cannot prove a complete line. A missing row or a cycle cannot earn automatic release. */
export function projectPressUp(get: (id: string) => (ProvenanceRow & Pick<SessionMeta, 'linkFrom' | 'projectPress' | 'openedRepo'>) | null | undefined, sessionId: string): boolean | null {
  const pending = [sessionId]
  let complete = true
  for (let hops = 0; pending.length; hops++) {
    if (hops > 32) return null
    const row = get(pending.pop()!)
    if (!row) {
      complete = false
      continue
    }
    if (projectPressRequired(row) || row.farStarter === 'project') return true
    if (row.parentId) pending.push(row.parentId)
    // A far starter's id belongs to its host. Never substitute a local row of the same name.
    if (row.farStarter) {
      if (row.farStarter !== 'clean' && row.farStarter !== 'no-project') complete = false
    } else if (row.startedBy && row.startedBy !== row.parentId) pending.push(row.startedBy)
  }
  return complete ? false : null
}

/** A protected writer passes the rule on every app write. An unverified
 * Work line already needs a press. Ordinary code on another computer may
 * also have a missing local starter. A plain repo thread is no protected writer: a Work thread it writes to keeps its
 * own rule, as before it had a job's tools; what it holds itself, and what a Work thread it starts holds, go by his
 * press alone (`repoTextUp`). */
export function writerNeedsPress(get: (id: string) => SessionMeta | null | undefined, id: string): boolean {
  const answer = projectPressUp(get, id)
  if (answer !== null) return answer
  const writer = get(id)
  return !writer || fencedSession(writer)
}

/** `get` reads a thread's row on this host. Null: no routine above it. `ROUTINE_UNKNOWN`: its line could not be followed. */
export function routineRunUp(get: (sessionId: string) => ProvenanceRow | null | undefined, sessionId: string): string | null {
  let at = get(sessionId)
  if (!at) return ROUTINE_UNKNOWN
  for (let hops = 0; at; hops++) {
    if (at.routineRunId) return at.routineRunId
    if (!at.parentId && at.farStarter) return at.farStarter === 'clean' ? null : ROUTINE_UNKNOWN
    const up = at.parentId ?? at.startedBy
    if (!up) return null
    if (hops >= 32) return ROUTINE_UNKNOWN
    at = get(up)
    if (!at) return ROUTINE_UNKNOWN
  }
  return null
}

/**
 * Whether he started this thread himself, or a master he started did (docs/agents/master-threads.md "A master that
 * carries a job"): a root thread with no starter, no routine's run and no other computer's start behind it, or one
 * whose starter is a master of that kind. Any other thread was started on a thread's word. A line this host cannot
 * follow to its end is not his.
 */
export function startedByHim(get: (id: string) => (ProvenanceRow & Pick<SessionMeta, 'isMaster'>) | null | undefined, id: string): boolean {
  let at = get(id)
  for (let hops = 0; at && hops <= 32; hops++) {
    if (at.parentId || at.routineRunId || at.farStarter) return false
    if (!at.startedBy) return true
    at = get(at.startedBy)
    if (!at?.isMaster) return false
  }
  return false
}

/**
 * How a master's run plan begins where he has not asked to press Start himself (docs/agents/run-plan.md "Beginning"):
 * `now` for a master he started, and for one a master of his started once every batch above it has begun; `starter` until
 * then; `ask` for any other, whose line does not go back to his press: it waits for his word, unless he set this very
 * master to start by itself (`askPlan: false` on its own row, which only his press writes). `ask` too where the master's
 * job has its own rules (`ownRules`, `underOwnRules`: Purdue), whoever started it. `begun` says whether a
 * master's own plan has begun, or that it keeps none.
 */
export function planBegins(get: (id: string) => (ProvenanceRow & Pick<SessionMeta, 'isMaster'> & Partial<Pick<SessionMeta, 'threadRules'>>) | null | undefined, begun: (masterId: string) => boolean, id: string, ownRules = false): 'now' | 'starter' | 'ask' {
  if (ownRules || !startedByHim(get, id)) return get(id)?.threadRules?.standing?.askPlan === false ? 'now' : 'ask'
  for (let up = get(id)?.startedBy; up; up = get(up)?.startedBy) if (!begun(up)) return 'starter'
  return 'now'
}

/**
 * His limit on a master's run plan as its line has it (`StandingRules.askPlan`): the nearest word he set on the master
 * or on one above it by starter, so a master started outside its starter's batch is not past the limit he set there.
 */
export function asksForPlan(get: (id: string) => Pick<SessionMeta, 'startedBy' | 'threadRules'> | null | undefined, id: string): boolean {
  let at = get(id)
  for (let hops = 0; at && hops <= 32; hops++) {
    const said = at.threadRules?.standing?.askPlan
    if (said !== undefined) return said
    at = at.startedBy ? get(at.startedBy) : null
  }
  return false
}

/**
 * Whether a master runs its batch as any master does: every master outside the fence, and a job's master he started
 * (`startedByHim`). A job's master that a thread started has no early gate, no deploy watch and no move: those would
 * run at a thread's word. Its steps are his alone either way (contract-batch.ts `jobBatchProblem`).
 */
export const wholeMaster = (get: Parameters<typeof startedByHim>[0], master: Pick<SessionMeta, 'id' | 'scope' | 'linkFrom'>): boolean =>
  !fencedSession(master) || startedByHim(get, master.id)

/**
 * Whether the owner asked this thread for its job (docs/agents/work-outbox.md "Only what leaves him"): he wrote in
 * it himself, or in a thread above it by parent or starter. A routine's run and everything below it (its acts keep
 * the rule its grants are bound to, whoever writes in it later), a thread a pillar started and a line this host
 * cannot follow to its end (a parent on another host, more than 32 links) were not asked: what they do waits as it
 * always did. `wrote` says whether he typed in one thread.
 */
export function askedUp(get: (sessionId: string) => ProvenanceRow | null | undefined, wrote: (sessionId: string) => boolean, sessionId: string): boolean {
  let id: string | null | undefined = sessionId
  for (let hops = 0; id && hops <= 32; hops++) {
    const at = get(id)
    if (!at || at.routineRunId) return false
    if (wrote(id)) {
      // He wrote here: asked, unless a routine's run stands above it.
      return routineRunUp(get, id) === null
    }
    id = at.parentId ?? at.startedBy
  }
  return false
}

