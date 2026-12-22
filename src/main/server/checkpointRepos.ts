import type { CheckpointStatus } from '@shared/contract-checkpoint'
import type { EventRow, SessionMeta } from '@shared/events'
import { openedReposOf } from '@shared/openedRepos'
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

type Row = Pick<SessionMeta, 'id' | 'cwd' | 'scope' | 'openedRepo' | 'openedRepos'>

/** The row a checkpoint id stands for: the thread, or one repo it opened with that checkout as its cwd. */
export function checkpointRow(id: string, get: (sessionId: string) => Row | null | undefined): { cwd?: string } | null {
  const row = get(checkpointThread(id))
  if (!row || !id.includes(SEP)) return row ?? null
  return openedReposOf(row).find((repo) => repoId(row.id, repo.linkId) === id) ?? null
}

export class RepoCheckpoints {
  constructor(
    private readonly turns: Pick<CheckpointTurns, 'ensure' | 'liveEdit' | 'observe' | 'status' | 'undo' | 'keep'>,
    private readonly get: (sessionId: string) => Row | null | undefined
  ) {}

  private repos(sessionId: string): { id: string; cwd: string }[] {
    const row = this.get(sessionId)
    return row ? openedReposOf(row).filter((r) => r.mode === 'write').map((r) => ({ id: repoId(sessionId, r.linkId), cwd: r.cwd })) : []
  }

  async ensure(sessionId: string, cwd: string): Promise<void> {
    await Promise.all([this.turns.ensure(sessionId, cwd), ...this.repos(sessionId).map((r) => this.turns.ensure(r.id, r.cwd))])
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
    const repos = type === 'tool-call' || type === 'turn-complete' || type === 'status' ? this.repos(row.sessionId) : []
    await Promise.all([this.turns.observe(row), ...repos.map((r) => this.turns.observe({ ...row, sessionId: r.id }))])
  }

  private targets(sessionId: string): string[] {
    const repos = this.repos(sessionId).map((r) => r.id)
    return repos.length && this.get(sessionId)?.scope === 'work' ? repos : [sessionId, ...repos]
  }

  async status(sessionId: string): Promise<CheckpointStatus> {
    return merged(await Promise.all(this.targets(sessionId).map((id) => this.turns.status(id))))
  }

  undo(sessionId: string, relative?: string | null): Promise<CheckpointStatus> {
    return this.act(sessionId, relative, (id) => this.turns.undo(id, relative))
  }

  keep(sessionId: string, relative?: string | null): Promise<CheckpointStatus> {
    return this.act(sessionId, relative, (id) => this.turns.keep(id, relative))
  }

  /** One path is the first checkout's that lists it; none named is every checkout. */
  private async act(sessionId: string, relative: string | null | undefined, run: (id: string) => Promise<CheckpointStatus>): Promise<CheckpointStatus> {
    const ids = this.targets(sessionId)
    if (ids.length === 1) return run(ids[0]!)
    if (relative == null) {
      const done: CheckpointStatus[] = []
      for (const id of ids) done.push(await run(id))
      return merged(done)
    }
    const lists = await Promise.all(ids.map((id) => this.turns.status(id)))
    const at = Math.max(0, lists.findIndex((s) => s.files.some((f) => f.relative === relative)))
    lists[at] = await run(ids[at]!)
    return merged(lists)
  }
}

const merged = (all: readonly CheckpointStatus[]): CheckpointStatus => ({ files: all.flatMap((s) => s.files) })
