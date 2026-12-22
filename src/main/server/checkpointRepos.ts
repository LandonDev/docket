import { isAbsolute } from 'node:path'
import type { CheckpointStatus } from '@shared/contract-checkpoint'
import type { EventRow, SessionMeta } from '@shared/events'
import { openedReposOf } from '@shared/openedRepos'
import type { CheckpointStore } from './checkpoint'
import type { CheckpointTurns } from './checkpointTurns'
import type { LiveEditPush } from './livediff'

/**
 * Undo for the repos a thread opened (docs/agents/workspace-links.md "An opened repo is the thread's checkout"). Each
 * checkout it may change keeps a checkpoint of its own beside the thread's, under an id made of both, so CheckpointTurns
 * and its store stay one checkout each. A job's thread offers those alone: its folder is the job's, whose files go back
 * through their History.
 */
const SEP = '@'
const repoId = (sessionId: string, linkId: string): string => `${sessionId}${SEP}${linkId}`
/** The thread a checkpoint's push is for. */
export const checkpointThread = (id: string): string => id.split(SEP, 1)[0]!

type Row = Pick<SessionMeta, 'id' | 'cwd' | 'scope' | 'openedRepo' | 'openedRepos'> & Partial<Pick<SessionMeta, 'parentId'>>
type Kept = { id: string; cwd: string }

const keptOf = (row: Row): Kept[] => openedReposOf(row).filter((r) => r.mode === 'write').map((r) => ({ id: repoId(row.id, r.linkId), cwd: r.cwd }))

/** The row a checkpoint id stands for: the thread, or one repo it opened with that checkout as its cwd. */
export function checkpointRow(id: string, get: (sessionId: string) => Row | null | undefined): { cwd?: string } | null {
  const row = get(checkpointThread(id))
  if (!row || !id.includes(SEP)) return row ?? null
  return keptOf(row).find((repo) => repo.id === id) ?? null
}

/** The statuses a turn runs through. */
const IN_TURN: ReadonlySet<string> = new Set(['starting', 'running', 'waiting', 'queued'])
const NOTHING: CheckpointStatus = { files: [] }
const merged = (all: readonly CheckpointStatus[]): CheckpointStatus => ({ files: all.flatMap((s) => s.files) })

export class RepoCheckpoints {
  constructor(
    private readonly turns: Pick<CheckpointTurns, 'ensure' | 'liveEdit' | 'observe' | 'status' | 'undo' | 'keep'>,
    private readonly store: Pick<CheckpointStore, 'discard' | 'record'>,
    private readonly get: (sessionId: string) => Row | null | undefined
  ) {}

  /** The checkpoints of the repos a thread opened itself. */
  private kept(sessionId: string): Kept[] {
    const row = this.get(sessionId)
    return row ? keptOf(row) : []
  }

  /** Those its writes may land in: a helper works in the checkouts of the threads above it, whose checkpoints hold them. */
  private reached(sessionId: string): Kept[] {
    return this.above(sessionId).flatMap((id) => this.kept(id))
  }

  /** The thread, then those above it. */
  private above(sessionId: string): string[] {
    const ids: string[] = []
    for (let row = this.get(sessionId); row && !ids.includes(row.id); row = row.parentId ? this.get(row.parentId) : null) ids.push(row.id)
    return ids
  }

  /** Threads whose turn this host saw begin and not end, and those it saw end with none begun since. */
  private readonly live = new Set<string>()
  private readonly rested = new Set<string>()

  /** Whether what is dirty in the thread's repos can only be his: nobody that writes there is in a turn. A thread this
   *  host has seen no turn of (a restart cut it) is not known to rest. */
  private atRest(sessionId: string): boolean {
    if (!this.rested.has(sessionId)) return false
    for (const id of this.live) if (this.above(id).includes(sessionId)) return false
    return true
  }

  /**
   * No live watcher runs in an opened repo, so a shell's or Codex's writes there are known only at a settle. A message
   * into a live turn would take them for his baseline: they are claimed first, and the baseline finds nothing new.
   */
  async ensure(sessionId: string, cwd: string): Promise<void> {
    const rest = this.atRest(sessionId)
    this.rested.delete(sessionId)
    this.live.add(sessionId)
    await Promise.all([
      this.turns.ensure(sessionId, cwd),
      ...this.kept(sessionId).map(async (r) => {
        if (!rest) await this.store.record(r.id, r.cwd, [], { sync: true }).catch(() => null)
        await this.turns.ensure(r.id, r.cwd)
      })
    ])
  }

  private ended(event: EventRow['event']): boolean {
    return event.type === 'turn-complete' || (event.type === 'status' && !IN_TURN.has(event.status))
  }

  /** A checkout opened mid-turn: nothing in it is the thread's yet. */
  opened(sessionId: string, linkId: string, cwd: string): Promise<void> {
    return this.turns.ensure(repoId(sessionId, linkId), cwd)
  }

  liveEdit(push: Pick<LiveEditPush, 'cwd' | 'sessionIds' | 'edit'>): Promise<void> {
    return this.turns.liveEdit(push)
  }

  /** Each checkout's own checkpoint takes the paths under it, and settles with the turn. */
  async observe(row: EventRow): Promise<void> {
    const { type } = row.event
    if (this.ended(row.event)) {
      this.live.delete(row.sessionId)
      this.rested.add(row.sessionId)
    }
    const repos = type === 'tool-call' || type === 'turn-complete' || type === 'status' ? this.reached(row.sessionId) : []
    await Promise.all([this.turns.observe(row), ...repos.map((r) => this.turns.observe({ ...row, sessionId: r.id }))])
  }

  /** The thread is swept into the archive: its checkpoint goes, and each repo's. */
  async discard(sessionId: string): Promise<void> {
    this.live.delete(sessionId)
    this.rested.delete(sessionId)
    await Promise.all([sessionId, ...this.kept(sessionId).map((r) => r.id)].map((id) => this.store.discard(id)))
  }

  /** `repos`: the caller draws the repos a thread opened (One Docket). Without it the thread's own checkout alone, as before. */
  private targets(sessionId: string, repos?: boolean): Kept[] {
    const row = this.get(sessionId)
    const own = { id: sessionId, cwd: row?.cwd ?? '' }
    if (!repos || !row) return [own]
    return row.scope === 'work' ? keptOf(row) : [own, ...keptOf(row)]
  }

  async status(sessionId: string, repos?: boolean): Promise<CheckpointStatus> {
    return merged(await Promise.all(this.targets(sessionId, repos).map((t) => this.turns.status(t.id))))
  }

  undo(sessionId: string, file?: string | null, repos?: boolean): Promise<CheckpointStatus> {
    return this.act('undo', sessionId, file, repos)
  }

  keep(sessionId: string, file?: string | null, repos?: boolean): Promise<CheckpointStatus> {
    return this.act('keep', sessionId, file, repos)
  }

  /** `file`: its whole path, which names its checkout, or a relative one where a single checkout can mean it. None: every checkout. */
  private async act(verb: 'undo' | 'keep', sessionId: string, file: string | null | undefined, repos?: boolean): Promise<CheckpointStatus> {
    const targets = this.targets(sessionId, repos)
    if (!targets.length) return NOTHING
    if (file == null) {
      const done: CheckpointStatus[] = []
      for (const t of targets) done.push(await this.turns[verb](t.id))
      return merged(done)
    }
    if (targets.length === 1 && !isAbsolute(file)) return this.turns[verb](targets[0]!.id, file)
    const lists = await Promise.all(targets.map((t) => this.turns.status(t.id)))
    const hits = lists.flatMap((list, at) => list.files.filter((f) => (isAbsolute(file) ? f.path : f.relative) === file).map((f) => ({ at, relative: f.relative })))
    if (hits.length > 1) throw new Error('More than one repo has a changed file of that name. Name its whole path.')
    const hit = hits[0]
    if (hit) lists[hit.at] = await this.turns[verb](targets[hit.at]!.id, hit.relative)
    return merged(lists)
  }
}
