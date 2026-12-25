import { dirname, isAbsolute } from 'node:path'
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

/** The statuses a turn runs through. A queued one has not begun: what he changes meanwhile is his. */
export const IN_TURN_STATUSES = ['starting', 'running', 'waiting'] as const
const IN_TURN: ReadonlySet<string> = new Set(IN_TURN_STATUSES)
/** How long a send's look stands for the turn it opens: a harness that boots slower is looked at again. */
const ARMED_MS = 60_000
const NOTHING: CheckpointStatus = { files: [] }
const merged = (all: readonly CheckpointStatus[]): CheckpointStatus => {
  const left = all.reduce((sum, s) => sum + (s.left ?? 0), 0)
  // Several repos undone at once: the folder their copies stand in.
  const kept = all.flatMap((s) => s.kept ?? [])
  return { files: all.flatMap((s) => s.files), ...(left ? { left } : {}), ...(kept.length ? { kept: kept.length === 1 ? kept[0] : dirname(kept[0]!) } : {}) }
}

export class RepoCheckpoints {
  constructor(
    private readonly turns: Pick<CheckpointTurns, 'ensure' | 'woke' | 'claim' | 'look' | 'liveEdit' | 'observe' | 'status' | 'undo' | 'keep'>,
    private readonly store: Pick<CheckpointStore, 'discard'>,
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

  /** Threads in a turn now, by the statuses written alone: a send or a Resume that never opens its turn leaves none. */
  private readonly live = new Set<string>()
  /** When a send took its look with its turn still to open: that turn takes no second one. */
  private readonly armed = new Map<string, number>()

  /**
   * No live watcher reads an opened repo, so what a shell or Codex writes there is seen only when it is looked at. Two
   * looks tell his changes from theirs: as a turn begins with nobody at work in the repo, what is dirty there is his;
   * as any turn that reaches it ends, what is dirty and not his is the thread's. Nothing is taken for his between.
   */
  private begin(sessionId: string, status: string): Promise<unknown> {
    if (!this.live.has(sessionId)) {
      // `starting` is written before anything reaches the harness, so a look there takes nothing of the turn's.
      if (status === 'starting' || Date.now() - (this.armed.get(sessionId) ?? 0) > ARMED_MS) this.lookAbove(sessionId)
      // No message began it: the CLI woke the thread.
      if (status !== 'starting' && !this.armed.has(sessionId)) this.turns.woke(sessionId)
      this.armed.delete(sessionId)
      this.live.add(sessionId)
    }
    return this.looked(sessionId)
  }

  /** A send: into a live turn it looks at nothing; else it looks now, before a turn that may never open. */
  private arm(sessionId: string): Promise<unknown> {
    if (!this.live.has(sessionId)) {
      this.lookAbove(sessionId)
      this.armed.set(sessionId, Date.now())
    }
    return this.looked(sessionId)
  }

  private over(sessionId: string): boolean {
    this.armed.delete(sessionId)
    return this.live.delete(sessionId)
  }

  private lookAbove(sessionId: string): void {
    for (const id of this.above(sessionId)) if (!this.atWork(id)) for (const r of this.kept(id)) this.look(r)
  }

  /** Whoever begins, and a send whose turn its status already began, waits for the look before the first write. */
  private looked(sessionId: string): Promise<unknown> {
    return Promise.all(this.reached(sessionId).map((r) => this.looks.get(r.id)))
  }

  /** The baselines on their way, by checkpoint. */
  private readonly looks = new Map<string, Promise<void>>()
  private look(r: Kept): Promise<void> {
    const look = this.turns.ensure(r.id, r.cwd).finally(() => {
      if (this.looks.get(r.id) === look) this.looks.delete(r.id)
    })
    this.looks.set(r.id, look)
    return look
  }

  /** A status the registry wrote past its event listeners (his Pause, a Stop of a paused turn: sessions.ts `appendStatus`). */
  async edge(sessionId: string, status: string): Promise<void> {
    if (IN_TURN.has(status)) return void (await this.begin(sessionId, status))
    if (this.over(sessionId)) await Promise.all(this.reached(sessionId).map((r) => this.turns.claim(r.id)))
  }

  /** Whether the thread or a helper below it is in a turn. */
  private atWork(sessionId: string): boolean {
    for (const id of this.live) if (this.above(id).includes(sessionId)) return true
    return false
  }

  /** The host starts, its rows still as the last one left them: what stands in the repos of a turn it cut is that
   *  turn's, before anything else is read there. Every other thread was at rest, a master that watches its batch too. */
  async cut(sessions: readonly Pick<SessionMeta, 'id' | 'status'>[]): Promise<void> {
    const ids = new Set(sessions.filter((s) => IN_TURN.has(s.status)).flatMap((s) => this.reached(s.id)).map((r) => r.id))
    await Promise.all([...ids].map((id) => this.turns.claim(id)))
  }

  async ensure(sessionId: string, cwd: string): Promise<void> {
    await Promise.all([this.turns.ensure(sessionId, cwd), this.arm(sessionId)])
  }

  /** A checkout opened mid-turn: nothing in it is the thread's yet. */
  opened(sessionId: string, linkId: string, cwd: string): Promise<void> {
    return this.look({ id: repoId(sessionId, linkId), cwd })
  }

  /** Before a write tool runs, for the thread's own folder and each repo its writes may land in. */
  async beforeWrite(sessionId: string, path: string): Promise<void> {
    await Promise.all([sessionId, ...this.reached(sessionId).map((r) => r.id)].map((id) => this.turns.look(id, path)))
  }

  liveEdit(push: Pick<LiveEditPush, 'cwd' | 'sessionIds' | 'edit'>): Promise<void> {
    return this.turns.liveEdit(push)
  }

  /** A turn's edges, and the paths its write tools name: those are the thread's at once, even over a file he had changed. */
  async observe(row: EventRow): Promise<void> {
    const { event, sessionId } = row
    if (event.type === 'status' && IN_TURN.has(event.status)) return void (await this.begin(sessionId, event.status))
    const over = event.type === 'turn-complete' || event.type === 'status'
    const repos = over || event.type === 'tool-call' ? this.reached(sessionId) : []
    // Marked and queued in this one step: the next turn's first look stands behind this turn's last.
    const ended = over && this.over(sessionId)
    await Promise.all([
      this.turns.observe(row),
      ...repos.flatMap((r) => [this.turns.observe({ ...row, sessionId: r.id }), ...(ended ? [this.turns.claim(r.id)] : [])])
    ])
  }

  /** The thread is swept into the archive: its checkpoint goes, and each repo's. */
  async discard(sessionId: string): Promise<void> {
    this.over(sessionId)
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
      // Undo all and Keep all drop the checkpoints: with a helper still at work, what it writes from here counts anew.
      if (repos && this.atWork(sessionId)) await Promise.all(this.kept(sessionId).map((r) => this.turns.ensure(r.id, r.cwd)))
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
