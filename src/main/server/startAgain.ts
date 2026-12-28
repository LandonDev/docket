import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import type { ProviderId, Reasoning } from '@shared/catalog'
import { dirname, join } from 'node:path'
import { nanoid } from 'nanoid'
import type { WipGot, WipPutParams, WipReplaced } from '@shared/contract-wip'
import { START_AGAIN, encodeAgentId } from '@shared/contract-crosshost'
import { RESTART_ELSEWHERE_TOOL_NAME } from '@shared/gate'
import type { SessionMeta, AgentEvent } from '@shared/events'
import { fencedSession, protectedBatchThread } from '@shared/work/ids'
import type { HostsAnswer } from '@shared/hostFacts'
import { START_AGAIN_AFTER_MS, mayStartAgain, offlineFor, startAgainAt } from '@shared/startAgain'
import type { RemoteChildRecord, StartOnHostArgs } from './crossHostAgents'
import { snapshot, wipGit, WIP_REF_PREFIX, type WipGit, type WipMirror } from './remote/wipRefs'

/**
 * Start again on another computer (plan two's lane N8; docs/agents/master-threads.md "Start again on another
 * computer", docs/box.md "Work in progress on the box"). A batch thread whose computer has been offline ten minutes
 * can be started again elsewhere from the work the box keeps for it (`refs/docket/wip/<thread>`, N7), with its notes,
 * its brief and what it said. Three hosts take part:
 *
 * - the master's host (`StartAgain`): checks the thread may go, claims its work on the box (`wip.put {ask:
 *   'replace'}`, the point of no return), starts the new thread here or on the computer placement picks, and takes
 *   the old one out of the batch;
 * - the new thread's host (`startFromWip`): takes the work from the box (`get`), makes a worktree on the thread's
 *   branch at the commit under the snapshot with the uncommitted changes laid on it, and seeds the notes;
 * - the old thread's host, back on its link (`retire`): hears from the box it was replaced (`state` at link-up, or
 *   the answer to its next put), stops the thread, and saves what it had not sent as a patch beside its notes.
 *
 * Never both to the end: the box's claim is the one word. A thread the box says was replaced sends nothing more, and
 * its host stops it whenever it hears; the minutes between its last settle and its computer dropping are lost.
 */

/** The old host's mark on a thread it retired (the box's answer, kept): it sends no more work and lands nothing. */
export const RETIRED_PREFIX = 'startAgain.retired.'
/** The brief a batch's far start was sent with, kept on the master's host for its start again (`<env>:<id>`). */
export const BRIEF_PREFIX = 'startAgain.brief.'
/** The most of a brief kept. */
export const BRIEF_MAX = 100_000
/** The status lines a start again carries, newest last. */
export const SAID_MAX = 12

export interface WipSource {
  request: (params: WipPutParams) => Promise<unknown>
}

// ── the new thread's host ───────────────────────────────────────────────

const text = async (git: WipGit, cwd: string, args: string[]): Promise<string> => (await git(cwd, args)).toString('utf8').trim()
const ok = async (git: WipGit, cwd: string, args: string[]): Promise<boolean> =>
  git(cwd, args).then(
    () => true,
    () => false
  )

/** The commits a repository holds that the box may hold too: HEAD and the newest branch tips, local and remote. */
async function haveOf(git: WipGit, repo: string): Promise<string[]> {
  const out = await text(git, repo, ['for-each-ref', '--sort=-committerdate', '--count=39', '--format=%(objectname)', 'refs/heads', 'refs/remotes']).catch(() => '')
  const head = await text(git, repo, ['rev-parse', '--verify', '-q', 'HEAD']).catch(() => '')
  return [...new Set([head, ...out.split('\n')].filter((s) => /^[0-9a-f]{40}$/.test(s)))].slice(0, 40)
}

/** The thread's work into `repo` from the box, over the link: a pack of what it lacks, kept under a ref of its own. */
export async function takeWip(box: WipSource, from: string, project: string, thread: string, repo: string, git: WipGit = wipGit): Promise<WipGot> {
  const have = await haveOf(git, repo)
  const getId = nanoid(12)
  const first = (await box.request({ ask: 'get', from, project, thread, have, getId, part: 0 })) as WipGot
  const parts = [Buffer.from(first.data, 'base64')]
  for (let part = 1; part < first.parts; part++) parts.push(Buffer.from(((await box.request({ ask: 'get', from, project, thread, have, getId, part })) as WipGot).data, 'base64'))
  if (first.parts > 0) await git(repo, ['index-pack', '--stdin', '--fix-thin'], { input: Buffer.concat(parts), timeoutMs: 300_000 })
  if (!(await ok(git, repo, ['cat-file', '-e', `${first.commit}^{commit}`]))) throw new Error('the work the box sent does not reach its commit')
  await git(repo, ['update-ref', `${WIP_REF_PREFIX}${thread}`, first.commit])
  return { ...first, data: '' }
}

/** The same on the box itself, from its own mirror. */
export async function takeWipHere(mirror: WipMirror, project: string, thread: string, repo: string, git: WipGit = wipGit): Promise<WipGot> {
  const dir = await mirror.mirrorOf(project)
  if (!dir) throw new Error(`the box has no checkout of project ${project}`)
  const ref = `${WIP_REF_PREFIX}${thread}`
  await git(repo, ['fetch', '--no-tags', '-q', dir, `+${ref}:${ref}`], { timeoutMs: 300_000 })
  const commit = await text(git, repo, ['rev-parse', '--verify', `${ref}^{commit}`])
  const side = await mirror.sideOf(project, thread)
  return { commit, head: side?.head ?? commit, branch: side?.branch ?? null, notes: side?.notes ?? null, parts: 0, part: 0, data: '' }
}

/** A name free in `repo` for the branch, and a folder free under its worktrees. */
async function freeBranch(git: WipGit, repo: string, wanted: string): Promise<{ branch: string; dir: string }> {
  for (let n = 1; n < 100; n++) {
    const branch = n === 1 ? wanted : `${wanted}-again${n > 2 ? `-${n - 1}` : ''}`
    const dir = join(repo, '.claude', 'worktrees', branch.replace(/[^A-Za-z0-9._-]/g, '-'))
    if (!existsSync(dir) && !(await ok(git, repo, ['show-ref', '--verify', '-q', `refs/heads/${branch}`]))) return { branch, dir }
  }
  throw new Error(`no free branch name for ${wanted}`)
}

/**
 * A worktree of `repo` on the thread's branch (a free name: `-again` when this repository has one by that name) at
 * the commit under the snapshot, its uncommitted changes laid on it as they were: uncommitted again. The cwd.
 */
export async function checkoutWip(repo: string, got: Pick<WipGot, 'commit' | 'head' | 'branch'>, thread: string, git: WipGit = wipGit): Promise<{ cwd: string; branch: string }> {
  const { branch, dir } = await freeBranch(git, repo, got.branch ?? `start-again-${thread}`)
  mkdirSync(dirname(dir), { recursive: true })
  await git(repo, ['worktree', 'add', '-q', '-b', branch, dir, got.head])
  if (got.commit !== got.head) {
    const diff = await git(repo, ['diff', '--binary', '--no-color', '--no-ext-diff', got.head, got.commit])
    if (diff.length) await git(dir, ['apply', '--whitespace=nowarn'], { input: diff })
  }
  return { cwd: dir, branch }
}

export interface StartFromWipDeps {
  environmentId: string
  /** The box over the link; null on the box itself, or while it is out of reach. */
  box: () => WipSource | null
  /** The box's own mirror, on the box. */
  mirror: WipMirror | null
  git?: WipGit
}

/** The new thread's host: its checkout of the project made into the thread's worktree. The cwd and the notes. */
export async function startFromWip(deps: StartFromWipDeps, wip: { project: string; thread: string }, repo: string): Promise<{ cwd: string; branch: string; notes: string | null }> {
  const git = deps.git ?? wipGit
  let got: WipGot
  if (deps.mirror) got = await takeWipHere(deps.mirror, wip.project, wip.thread, repo, git)
  else {
    const box = deps.box()
    if (!box) throw new Error('the box is out of reach, and it keeps the work')
    got = await takeWip(box, deps.environmentId, wip.project, wip.thread, repo, git)
  }
  const { cwd, branch } = await checkoutWip(repo, got, wip.thread, git)
  return { cwd, branch, notes: got.notes }
}

// ── the old thread's host, back ─────────────────────────────────────────

export interface RetireDeps {
  get: (id: string) => SessionMeta | null | undefined
  /** The folder the thread works in, as the copy the box keeps reads it (wipRefs.ts `folderOf`); absent: its cwd. */
  folderOf?: (meta: SessionMeta) => Promise<{ folder: string; left: string[] }>
  /** Stops the thread's turn, if one runs (sessions.ts `interrupt`). */
  stop: (id: string) => Promise<void>
  append: (id: string, event: AgentEvent) => void
  /** The thread's notes file (threadNotes.ts `pathOf`): the patch goes beside it. */
  notesPath: (id: string) => string | null
  /** Where a patch goes when the thread keeps no notes folder. */
  fallbackDir: string
  /** The commit this host last sent the box for the thread (wipRefs.ts `lastSent`): the replacement started from it. */
  lastSent: (id: string) => { commit: string } | null
  getSetting: (key: string) => string | null
  setSetting: (key: string, value: string | null) => void
  hostName?: (envId: string) => string | null
  git?: WipGit
  log?: (line: string) => void
}

/** Whether this host retired the thread as replaced. */
export const isRetired = (getSetting: (key: string) => string | null, id: string): boolean => !!getSetting(`${RETIRED_PREFIX}${id}`)

/**
 * The box says the thread was started again elsewhere while this computer was away: the mark first (nothing of it is
 * sent or landed again), then its turn stopped, then what it had not sent saved as a patch beside its notes, and one
 * line on the thread. Once per thread. The patch path, or null when there was nothing unsent.
 */
export async function retire(deps: RetireDeps, id: string, replaced: WipReplaced): Promise<string | null> {
  if (isRetired(deps.getSetting, id)) return null
  deps.setSetting(`${RETIRED_PREFIX}${id}`, JSON.stringify(replaced))
  const meta = deps.get(id)
  if (!meta) return null
  const git = deps.git ?? wipGit
  await deps.stop(id).catch((err: Error) => deps.log?.(`${id}: not stopped (${err.message})`))
  let patch: string | null = null
  let left: string[] = []
  try {
    const work = (await deps.folderOf?.(meta)) ?? { folder: meta.cwd, left: [] }
    const cwd = work.folder
    left = work.left
    const snap = existsSync(cwd) ? await snapshot(cwd, git) : null
    if (snap) {
      const sent = deps.lastSent(id)?.commit
      const base = sent && (await ok(git, cwd, ['cat-file', '-e', `${sent}^{commit}`])) ? sent : snap.head
      const diff = await git(cwd, ['diff', '--binary', '--no-color', '--no-ext-diff', base, snap.commit])
      if (diff.length) {
        const notes = deps.notesPath(id)
        const dir = notes ? dirname(notes) : join(deps.fallbackDir, id)
        mkdirSync(dir, { recursive: true })
        patch = join(dir, 'start-again.patch')
        writeFileSync(patch, diff)
      }
    }
  } catch (err) {
    deps.log?.(`${id}: the unsent work was not saved (${(err as Error).message})`)
  }
  const where = deps.hostName?.(replaced.by.host) ?? replaced.by.host
  const kept = `${patch ? ` What it had not sent to the box is saved at ${patch}.` : left.length ? '' : ' It had sent the box everything.'}${left.length ? ` Its work in ${left.join(', ')} is here alone.` : ''}`
  deps.append(id, { type: 'notice', kind: 'batch', message: `Started again on ${where} as ${replaced.by.thread} while this computer was offline, so this thread stops here and leaves its batch.${kept}` })
  deps.log?.(`${id}: replaced by ${replaced.by.thread} on ${replaced.by.host}; stopped${patch ? `, patch at ${patch}` : ''}`)
  return patch
}

// ── the master's host ───────────────────────────────────────────────────

/** The new thread's first message: who it takes over, where its work came from, what the old one said, its brief. */
export function startAgainBrief(o: {
  title: string
  oldId: string
  oldHost: string
  offline: string
  said: readonly { text: string }[]
  brief: string | null
}): string {
  const lines = [
    `You take over "${o.title}" (${o.oldId}), a thread of this batch that ran on ${o.oldHost}, which has been offline ${o.offline}.`,
    'You start in a worktree of its branch as it stood at its last settle, its uncommitted changes uncommitted here too, and its notes are yours. Work done after that settle is lost: check what is there before you go on, and finish the task.'
  ]
  if (o.said.length) lines.push('', 'What it said, oldest first:', ...o.said.map((s) => `- ${s.text}`))
  lines.push('', o.brief ? `Its brief:\n\n${o.brief}` : 'Its brief was not kept: read its notes and branch, and ask your master what is left if they do not say.')
  return lines.join('\n')
}

/** A start on this host from the work: the engine's own, as app_start_thread would make it in the batch. */
export interface HereStart {
  args: StartOnHostArgs
  wip: { project: string; thread: string }
  childId: string
}

export interface StartAgainDeps {
  environmentId: string
  /** The box, over the link or in this process. */
  box: () => WipSource | null
  /** Every computer with its presence (`hosts.facts`): how long a thread's computer has been offline. */
  hosts: () => HostsAnswer | null
  crossHost: {
    batchChildren(masterId: string): RemoteChildRecord[]
    place(sessionId: string, environmentId?: string | null, needs?: readonly string[]): { host: string; why: string | null; here?: true }
    startThread(caller: SessionMeta, environmentId: string, args: StartOnHostArgs & { childId?: string }): Promise<{ threadId: string; host: string; pending?: string; starting?: string }>
    /** The old thread leaves the batch here, owing its host nothing; `again` goes on with its work (crossHostAgents.ts `forgetReplaced`). */
    forgetReplaced(masterId: string, encodedId: string, again: string): void
    offers(host: string, what: string): boolean
    hostName?(id: string): string | null
  }
  /** The key the box knows the master's project by (its link id; on the box its id), or null. */
  projectKeyOf: (master: SessionMeta) => string | null
  /** The master's project checkout here: the path a far start names, which that host maps onto its own copy. */
  projectCwdOf: (master: SessionMeta) => string
  getSetting: (key: string) => string | null
  /** What the thread said (its status lines and decisions), newest first. */
  said: (masterId: string, encodedId: string, limit: number) => { text: string }[]
  /** The batch counts the thread landed, or holds its landing: there is nothing to start again. */
  settled: (masterId: string, encodedId: string) => boolean
  /** A start on this host from the work. */
  startHere: (master: SessionMeta, start: HereStart) => Promise<{ threadId: string }>
  /** One line to the master: what the batch rule did. */
  tell?: (master: SessionMeta, text: string) => void
  /** His playbook's lowest effort on a start (SessionRegistry.floorHeld): the effort it runs at, and the words when raised. */
  floorHeld?: (provider: ProviderId, model: string, asked: Reasoning) => { reasoning: Reasoning; note: string | null }
  now?: () => number
  log?: (line: string) => void
}

/** The engine on the master's host: the press, the tool and the batch rule all start a thread again through it. */
export class StartAgain {
  private readonly busy = new Set<string>()
  /** When the batch rule last tried each thread: a start that failed is tried again once its minutes have passed again, not every minute. */
  private readonly tried = new Map<string, number>()

  constructor(private readonly deps: StartAgainDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private nameOf(host: string): string {
    return this.deps.hosts()?.hosts.find((h) => h.environmentId === host)?.name || (this.deps.crossHost.hostName?.(host) ?? host)
  }

  private linkOf(host: string): { link: 'up' | 'down'; since: number } | null {
    const row = this.deps.hosts()?.hosts.find((h) => h.environmentId === host)
    return row ? { link: row.link, since: row.since } : null
  }

  /** Why the member may not be started again now, in words, or null. */
  refusal(master: SessionMeta, rec: RemoteChildRecord | undefined, afterMs = START_AGAIN_AFTER_MS): string | null {
    if (!rec) return 'not a thread of your batch on another computer'
    const id = encodeAgentId(rec.environmentId, rec.sessionId)
    if (rec.work) return 'this thread keeps no work on the box'
    // A restart makes a fresh, ordinary code thread. A saved batch can predate the adoption and snapshot checks.
    if (rec.linkCode || rec.fenced || rec.projectPress || fencedSession(master) || protectedBatchThread(master))
      return 'a thread a job started, or whose sends wait for his press, cannot start again from the batch copy'
    if (rec.fenced !== false || rec.projectPress !== false)
      return `Docket on ${this.nameOf(rec.environmentId)} has not confirmed that this thread can restart without protection`
    if (rec.status === 'done' || this.deps.settled(master.id, id)) return 'it already landed or holds its landing'
    if (rec.pending || rec.placing) return 'its start is still out: its computer has not taken it yet'
    const link = this.linkOf(rec.environmentId)
    if (!link || link.link === 'up') return `${this.nameOf(rec.environmentId)} is online`
    if (!mayStartAgain(link, this.now(), afterMs)) {
      const at = startAgainAt(link, afterMs)!
      return `${this.nameOf(rec.environmentId)} has been offline ${offlineFor(this.now() - link.since)}; it may be started again in ${offlineFor(at - this.now())}`
    }
    return null
  }

  /**
   * Start `threadId` (`<host>:<id>`) again on `to` (a host id, or `any`). The answer in words, for the tool and the
   * rule; never throws.
   */
  async restart(master: SessionMeta, threadId: string, to = 'any', afterMs = START_AGAIN_AFTER_MS): Promise<string> {
    if (this.busy.has(threadId)) return `refused: ${threadId} is being started again already`
    this.busy.add(threadId)
    try {
      return await this.restartNow(master, threadId, to, afterMs)
    } catch (err) {
      return `refused: ${(err instanceof Error ? err.message : String(err)).replace(/^refused: /, '')}`
    } finally {
      this.busy.delete(threadId)
    }
  }

  private async restartNow(master: SessionMeta, threadId: string, to: string, afterMs: number): Promise<string> {
    const rec = this.deps.crossHost.batchChildren(master.id).find((r) => encodeAgentId(r.environmentId, r.sessionId) === threadId)
    const why = this.refusal(master, rec, afterMs)
    if (why || !rec) return `refused: ${threadId}: ${why}. Nothing was started.`
    const project = this.deps.projectKeyOf(master)
    if (!project) return 'refused: your project is not linked across computers, so the box keeps no work of its threads. Nothing was started.'
    const box = this.deps.box()
    if (!box) return 'refused: the box is out of reach, and it keeps the work. Nothing was started.'
    let placed: { host: string; why: string | null; here?: true }
    try {
      placed = this.deps.crossHost.place(master.id, to.trim() || 'any', [])
    } catch (err) {
      return `refused: ${err instanceof Error ? err.message : String(err)}. Nothing was started.`
    }
    const host = placed.here ? this.deps.environmentId : placed.host
    if (host === rec.environmentId) return `refused: ${this.nameOf(host)} is the computer that dropped; name another. Nothing was started.`
    if (!placed.here && !this.deps.crossHost.offers(host, START_AGAIN)) return `refused: ${this.nameOf(host)} runs an older Docket, which cannot start a thread from the box's copy; name another. Nothing was started.`
    // Its computer came back while this was decided: it goes on there.
    if (this.refusal(master, rec, afterMs)) return `refused: ${threadId}: ${this.refusal(master, rec, afterMs)}. Nothing was started.`
    const childId = nanoid(12)
    // The point of no return: the box takes the claim, and from now the old thread stops wherever it is heard.
    await box.request({ ask: 'replace', from: this.deps.environmentId, project, thread: rec.sessionId, by: { host, thread: childId } })
    const link = this.linkOf(rec.environmentId)
    const said = this.deps.said(master.id, threadId, SAID_MAX).reverse()
    const firstMessage = startAgainBrief({
      title: rec.title,
      oldId: threadId,
      oldHost: this.nameOf(rec.environmentId),
      offline: offlineFor(link ? this.now() - link.since : afterMs),
      said,
      brief: this.deps.getSetting(`${BRIEF_PREFIX}${threadId}`)
    })
    // The effort it ran at, held to his lowest effort: raised here, and again on receipt by the computer that runs it.
    const floor = rec.model && rec.reasoning ? this.deps.floorHeld?.(rec.provider as ProviderId, rec.model, rec.reasoning as Reasoning) : undefined
    const reasoning = floor?.reasoning ?? rec.reasoning
    const args = {
      threadType: (rec.threadType ?? 'implementation') as StartOnHostArgs['threadType'],
      provider: rec.provider as StartOnHostArgs['provider'],
      ...(rec.model ? { model: rec.model } : {}),
      ...(reasoning ? { reasoning: reasoning as StartOnHostArgs['reasoning'] } : {}),
      title: rec.title,
      firstMessage: floor?.note ? `${firstMessage}\n\nYour effort was ${floor.note}.` : firstMessage,
      cwd: this.deps.projectCwdOf(master),
      projectId: master.projectId ?? null
    }
    const wip = { project, thread: rec.sessionId }
    let started: string
    try {
      started = placed.here
        ? (await this.deps.startHere(master, { args, wip, childId })).threadId
        : (await this.deps.crossHost.startThread(master, host, { ...args, childId, wip })).threadId
    } catch (err) {
      const words = err instanceof Error ? err.message : String(err)
      this.deps.log?.(`${threadId}: claimed for ${childId} on ${host}, and the start failed (${words})`)
      return `refused: the start on ${this.nameOf(host)} failed (${words.slice(0, 300)}). The box already counts ${threadId} replaced, so it stops when its computer is back: call ${RESTART_ELSEWHERE_TOOL_NAME} again naming another computer.`
    }
    this.deps.crossHost.forgetReplaced(master.id, threadId, started)
    this.deps.log?.(`${threadId} started again as ${started} on ${host}`)
    return `Started "${rec.title}" again on ${this.nameOf(host)} as ${started}${placed.why ? ` (${placed.why})` : ''}${floor?.note ? `, its ${floor.note}` : ''}, from the box's copy of its work. ${threadId} left your batch; when ${this.nameOf(rec.environmentId)} is back it stops, and what it had not sent is saved there as a patch.`
  }

  /** The batch rule, each minute: every far thread of a master whose rule is on, offline past its minutes, started again where placement picks. */
  async tick(master: SessionMeta, minutes: number): Promise<void> {
    const afterMs = minutes * 60_000
    for (const rec of this.deps.crossHost.batchChildren(master.id)) {
      if (this.refusal(master, rec, afterMs)) continue
      const id = encodeAgentId(rec.environmentId, rec.sessionId)
      if (this.now() - (this.tried.get(id) ?? -Infinity) < afterMs) continue
      this.tried.set(id, this.now())
      const answer = await this.restart(master, id, 'any', afterMs)
      this.deps.tell?.(master, `Your batch rule started "${rec.title}" again, its computer offline ${minutes} min or more: ${answer}`)
    }
  }
}

let current: StartAgain | null = null
export function setStartAgain(s: StartAgain | null): void {
  current = s
}
export function startAgainNow(): StartAgain | null {
  return current
}
