/**
 * "New master from this…" (docs/agents/master-threads.md "A master's
 * successor"). He never reuses a master across releases: each Update N
 * master opened with "read the previous master" and the last one's rules
 * pasted again. A successor is a new master in the same workspace and host
 * that starts with the old one's standing rules (masterRules.ts), its batch
 * steps, its notes as the seed (a `thread:` attachment, whose digest carries
 * `## Notes`), and its folder: a worktree project named for the release gets
 * the next name. Its first message says where the old one's transcript is
 * and whether it still runs; the old one is archived as the new one starts
 * when its batch has closed.
 *
 * One rule for both ways in: a window's draft (`session.create { successor }`,
 * after `session.successorPlan` filled the sheet) and a thread's
 * `app_start_thread { master: true, from }`.
 */
import { join } from 'node:path'
import type { Attachment, SessionMeta } from '@shared/events'
import type { ProjectMeta } from '@shared/domain'
import { DEFAULT_BATCH_RULES, type BatchRules } from '@shared/contract-batch'
import { SUCCESSOR_FOLDER_MAX, type CreateSessionInput, type SuccessorPick, type SuccessorPlan } from '@shared/contract'
import { SUCCESSOR_HEADING } from '@shared/preamble'
import { journalFollows, mirrorRelPath } from './mirror'
import { fencedSession, projectThread } from '@shared/work/ids'
import { effectiveStanding, standingLine, type EffectiveRules, type StandingRules } from '@shared/standingRules'

/** Where a successor's block waits for its first message (sessions.ts firstStamp). */
export const SUCCESSOR_PREFIX = 'successor:'
/** A master that started its own successor: archived when the turn that asked ends (sessions.ts). */
export const HANDOVER_PREFIX = 'successor-handover:'
/** An old master to archive now that its successor's first message is on record (value: the successor's id); boot
 *  finishes one a restart cut (`successorArchiveDue`). */
export const ARCHIVE_PREFIX = 'successor-archive:'

export interface SuccessorDeps {
  getSession(id: string): SessionMeta | null
  getProject(id: string): ProjectMeta | null
  /** whether two threads carry the very same job (work/scope.ts `sameJob`) */
  sameJob(a: SessionMeta, b: SessionMeta): boolean
  listProjects(): ProjectMeta[]
  createProject(workspaceId: string, name: string, mode: 'worktree'): Promise<ProjectMeta>
  /** The batch's rules, and whether the master or he wrote them (StoredBatch.stated): defaults nobody wrote carry nothing. */
  batchRules(masterId: string): { rules: BatchRules; stated: boolean } | null
  setBatchRules(masterId: string, rules: Partial<BatchRules>): void
  /** the master's batch still needs it: open, or stopped on a red end step (Batches.unfinished) */
  batchOpen(masterId: string): boolean
  hasNotes(sessionId: string): boolean
  setArchived(sessionId: string, archived: boolean): Promise<void>
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
}

/** The name after this one: its last number plus one ("Update 39 Master" → "Update 40 Master"); null when it has none. */
export function nextName(name: string): string | null {
  const m = /^(.*?)(\d+)(\D*)$/.exec(name)
  if (!m) return null
  const n = String(Number(m[2]) + 1).padStart(m[2].length, '0')
  return `${m[1]}${n}${m[3]}`
}

/** A successor's title when none is given: the next name, else the old title with a 2, so the two never share one. */
export const nextTitle = (title: string): string => nextName(title) ?? `${title} 2`

/** A master the person or a thread may start from: a root master on this host. */
export function successorRefusal(from: SessionMeta | null): string | null {
  if (!from) return 'refused: unknown master; app_list_threads shows the ids.'
  if (!from.isMaster || from.parentId) return `refused: "${from.title}" is not a master thread; only a master has a successor.`
  // A master that carries its job in a repo has a successor of the same kind. One whose mark names no job (from before
  // the job came with it) is followed from that job.
  if (from.linkFrom?.by === 'thread' && !projectThread(from)) return `refused: "${from.title}" was started by a job's thread; start its successor from that job.`
  return null
}

/** Why a thread may not start the successor of a job's master: only a thread of the same job does, so the notes it
 *  carries stay in the job. His own press has no starter. */
export function successorStarterRefusal(from: SessionMeta, starter: SessionMeta | null, sameJob: SuccessorDeps['sameJob']): string | null {
  if (!fencedSession(from) || (starter && sameJob(starter, from))) return null
  return `refused: "${from.title}" carries a job; a thread of that job starts its successor, or he does.`
}

/** What the sheet opens on: the next title, the next folder when the old one lives in a worktree project, what there is to carry. */
export function successorPlan(deps: SuccessorDeps, fromId: string): SuccessorPlan | string {
  const from = deps.getSession(fromId)
  const refused = successorRefusal(from)
  if (refused) return refused
  const project = from!.projectId ? deps.getProject(from!.projectId) : null
  const batch = deps.batchRules(from!.id)
  return {
    title: nextTitle(from!.title),
    // Only a worktree project has a folder of its own to follow: a checkout project's next master runs where it did.
    folder: project?.mode === 'worktree' ? (nextName(project.name) ?? `${project.name} 2`).slice(0, SUCCESSOR_FOLDER_MAX).trim() : null,
    carry: {
      rules: !!from!.threadRules?.standing,
      steps: !!batch && (batch.stated || batch.rules.land !== DEFAULT_BATCH_RULES.land || batch.rules.then !== DEFAULT_BATCH_RULES.then),
      notes: deps.hasNotes(from!.id)
    },
    open: stillRuns(deps, from!)
  }
}

/** The old master keeps going while its batch is open or it has work (a turn, a paused one, or background work it watches): then it stays and the new one is told. */
function stillRuns(deps: Pick<SuccessorDeps, 'batchOpen'>, from: SessionMeta): boolean {
  return deps.batchOpen(from.id) || ['running', 'starting', 'waiting', 'queued', 'paused', 'watching'].includes(from.status)
}

/** The seed a successor's first message carries: the old master's digest, notes and all. */
export function seedOf(from: Pick<SessionMeta, 'id' | 'title'>): Attachment {
  return { path: `thread:${from.id}`, name: from.title, kind: 'thread', sessionId: from.id }
}

/** The create a pick makes: pinned, in the old project or a new worktree project beside it, titled, with the old rules. */
export async function successorCreate(
  deps: SuccessorDeps,
  pick: SuccessorPick,
  raw: CreateSessionInput
): Promise<{ raw: CreateSessionInput; from: SessionMeta; started(created: SessionMeta): void }> {
  const from = deps.getSession(pick.fromId)
  const refused = successorRefusal(from)
  if (refused) throw new Error(refused)
  const outside = raw.startedBy ? successorStarterRefusal(from!, deps.getSession(raw.startedBy), deps.sameJob) : null
  if (outside) throw new Error(outside)
  const old = from!.projectId ? deps.getProject(from!.projectId) : null
  const folder = pick.folder?.trim()
  if (folder && old?.mode !== 'worktree') throw new Error(`refused: "${from!.title}" runs in a checkout, not a worktree project; leave folder out and it runs there.`)
  const project = folder ? await folderProject(deps, old!, folder) : old
  const had = from!.threadRules?.standing
  // His limit on the run plan goes with it whatever he carries: a master that follows another is not past it.
  const standing: StandingRules | undefined = pick.rules !== false ? (had && { ...had }) : had?.askPlan !== undefined ? { askPlan: had.askPlan } : undefined
  // That he let this one start by itself is his word for this one: a follower a thread starts does not take it.
  if (raw.startedBy && standing?.askPlan === false) delete standing.askPlan
  // It takes the old one's place: in the batch above when that one was a sub-master, else in none, whoever starts it.
  const { successor: _pick, masterId: _master, after: _after, ...rest } = raw
  const made: CreateSessionInput = {
    ...rest,
    master: true,
    parentId: null,
    // Born as its predecessor was: a thread of the job in that repo. A thread's own start carries the mark by itself.
    ...(projectThread(from!) && !raw.startedBy ? { scope: 'work' as const, fromJob: { host: from!.linkFrom!.host, workspaceId: from!.linkFrom!.workspaceId } } : {}),
    ...(from!.masterId ? { masterId: from!.masterId } : {}),
    projectId: project?.id ?? null,
    ...(project ? {} : { cwd: from!.cwd, workspaceId: from!.workspaceId ?? null }),
    title: raw.title?.trim() || nextTitle(from!.title),
    ...(standing ? { threadRules: { ...(raw.threadRules ?? {}), standing } } : {})
  }
  return {
    raw: made,
    from: from!,
    started(created) {
      const batch = pick.steps !== false ? deps.batchRules(from!.id) : null
      // Steps carry only when someone wrote them; a land or then he chose carries on its own.
      const chosen = batch && (batch.rules.land !== DEFAULT_BATCH_RULES.land || batch.rules.then !== DEFAULT_BATCH_RULES.then)
      if (batch && (batch.stated || chosen)) deps.setBatchRules(created.id, { land: batch.rules.land, then: batch.rules.then, ...(batch.stated ? { steps: batch.rules.steps } : {}) })
      // The rest waits for the first message, so a create that never sends archives nothing (successorAtFirst).
      deps.setSetting(SUCCESSOR_PREFIX + created.id, JSON.stringify({ fromId: from!.id, notes: pick.notes !== false, rules: !!standing } satisfies Pending))
    }
  }
}

/** The creates of a successor's folder in flight, by workspace and name. */
const making = new Map<string, Promise<ProjectMeta>>()

/**
 * A worktree project of that name already in the workspace (made by hand, or by an earlier successor) is the folder,
 * else it is made, and its journal names the old folder's. Find and create run one at a time per workspace and name:
 * two starts at once make one folder, never a second with a suffixed branch under the same name.
 */
async function folderProject(deps: Pick<SuccessorDeps, 'listProjects' | 'createProject'>, old: ProjectMeta, folder: string): Promise<ProjectMeta> {
  const { workspaceId } = old
  const key = `${workspaceId}\0${folder}`
  for (let prior = making.get(key); prior; prior = making.get(key)) await prior.catch(() => undefined)
  const same = deps.listProjects().find((p) => p.workspaceId === workspaceId && p.mode === 'worktree' && !p.archived && p.name === folder)
  if (same) return same
  // A folder made now starts a journal of its own: its first line after the seed names the old folder's.
  const made = deps.createProject(workspaceId, folder, 'worktree').then(async (p) => (await journalFollows(p, old), p))
  making.set(key, made)
  try {
    return await made
  } finally {
    if (making.get(key) === made) making.delete(key)
  }
}

type Pending = { fromId: string; notes: boolean; rules?: boolean }

/**
 * At a successor's first message (sessions.ts send): the block its stamp ends with, the old master's digest as a seed
 * when its notes were ticked, and the old master to archive once the message is stored, when it no longer runs. Read
 * once: the pending row is cleared. Null for any other thread.
 */
export function successorAtFirst(deps: SuccessorDeps, sessionId: string): { block: string; seed: Attachment | null; archive: string | null; handover: string | null } | null {
  const raw = deps.getSetting(SUCCESSOR_PREFIX + sessionId)
  if (!raw) return null
  // The pending row stays until the first message is on record (`successorStored`): a restart before it keeps the seed.
  let pending: Pending
  try {
    pending = JSON.parse(raw) as Pending
  } catch {
    return null
  }
  const from = deps.getSession(pending.fromId)
  if (!from) return null
  // A master that started its own successor is in the turn that asked: that turn is not work it keeps. It hands over,
  // and is archived when the turn ends (sessions.ts), unless its batch is open or it has other work.
  const self = deps.getSession(sessionId)?.startedBy === from.id
  const runs = self ? deps.batchOpen(from.id) || ['paused', 'watching'].includes(from.status) : stillRuns(deps, from)
  const fate: Fate = runs ? 'runs' : self ? 'handover' : 'archived'
  const project = from.projectId ? deps.getProject(from.projectId) : null
  // The rules as the new master holds them now (an edit since the create included), not as the old one does.
  const own = deps.getSession(sessionId)?.threadRules?.standing
  const rules = pending.rules && own ? effectiveStanding([own]) : null
  return {
    block: successorBlock(from, project, { fate, seeded: pending.notes, rules }),
    seed: pending.notes ? seedOf(from) : null,
    archive: fate === 'archived' && !from.archived ? from.id : null,
    handover: fate === 'handover' ? from.id : null
  }
}

/** The successor's first message is on record: the pick is spent, and the archive it owes is kept until it ran. */
export function successorStored(deps: Pick<SuccessorDeps, 'setSetting'>, sessionId: string, taken: { archive: string | null; handover?: string | null }): void {
  if (taken.archive) deps.setSetting(ARCHIVE_PREFIX + taken.archive, sessionId)
  // A master that started its own successor: archived when the turn that asked ends (sessions.ts), kept through a restart.
  if (taken.handover) deps.setSetting(HANDOVER_PREFIX + taken.handover, sessionId)
  deps.setSetting(SUCCESSOR_PREFIX + sessionId, null)
}

/** At boot, an archive a restart cut: the old master is archived only if its batch may still close and it has no work. */
export function successorArchiveDue(deps: SuccessorDeps, oldId: string): boolean {
  const from = deps.getSession(oldId)
  return !!from && !from.archived && !stillRuns(deps, from)
}

type Fate = 'runs' | 'handover' | 'archived'

/** Before the durable marker, only the successor's first stamp recorded
 * a handover. A predecessor left running kept its batch. */
export function archivedPredecessor(preamble: string): string | undefined {
  const block = preamble.split(SUCCESSOR_HEADING + '\n\nYou follow "').at(-1)
  if (!block || block === preamble || !/(?:handed this work to you; it is archived when its turn ends|was archived as you started; its batch had closed)\.$/m.test(block)) return
  return /" \(([^()\n]+)\), the person's previous master for this work\./.exec(block)?.[1]
}

export const HANDED_OVER = 'archive:handover:'

/** What the new master reads first: who it follows, where that one's transcript and last report are, the rules it carried, and what became of it. */
export function successorBlock(
  from: SessionMeta,
  project: Pick<ProjectMeta, 'cwd'> | null,
  facts: { fate: Fate; seeded: boolean; rules?: EffectiveRules | null }
): string {
  // The file is named for the title when the mirror last ran; app_read_thread reads it by id, whatever it is called.
  // A master inside the Work fence has no mirror file to name (mirror.ts mirroredHere): its successor reads it by id.
  const where = project && !fencedSession(from)
    ? `Its transcript is ${join(project.cwd, mirrorRelPath(from))}, its last report the ## Outcome at the top; app_read_thread ${from.id} reads it too.`
    : `app_read_thread ${from.id} reads its transcript and last report.`
  const notes = facts.seeded ? ' Its notes are attached.' : ''
  const rules = facts.rules
    ? `\nIts standing rules came with you, and every thread you start reads them: ${standingLine(facts.rules)}.${facts.rules.lines.length ? ` The lines: ${facts.rules.lines.map((l) => `"${l}"`).join('; ')}.` : ''}`
    : ''
  const state =
    facts.fate === 'runs'
      ? `"${from.title}" is still running: leave its threads to it.`
      : facts.fate === 'handover'
        ? `"${from.title}" handed this work to you; it is archived when its turn ends.`
        : `"${from.title}" was archived as you started; its batch had closed.`
  return `${SUCCESSOR_HEADING}\n\nYou follow "${from.title}" (${from.id}), the person's previous master for this work. ${where}${notes}${rules}\n${state}`
}
