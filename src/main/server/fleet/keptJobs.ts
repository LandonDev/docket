import type { HostKind } from '@shared/computerKind'
import { keepsThreads, parseWorkspaceWorkSettings } from '@shared/work/scope'
import type { WorkspaceMeta } from '@shared/domain'

/**
 * Keep threads to this job (docs/agents/workspace-links.md "Who reads what"): his limit on one job, off until he turns
 * it on (Purdue starts with it on). It lives in the job's own settings on the job's home (`work_settings.keepThreads`).
 * The computer that holds a thread judges the read of it: for a job whose home is here it reads the setting; for any
 * other it asks that home through the box at each read (`thread.fleet` op `keptJob`), one answer shared for
 * `KEPT_ASK_MS`. While a home cannot be asked its last answer stands for `KEPT_HEARD_MS`; with none, nobody knows
 * (null), and the read is refused in words that say so.
 */

export const KEPT_ASK_MS = 4_000
/** How long one answer serves the reads of one list or search. */
export const KEPT_SHARE_MS = 2_000
/** How long a home's last word stands while it cannot be asked. */
export const KEPT_HEARD_MS = 10 * 60_000

/** A job as another computer names it: its home, its workspace there (null from a stand-in, which knows only the sector), its sector. */
export interface KeptJob {
  host: string
  workspaceId: string | null
  sector: string | null
}

/** What the read rule (work/scope.ts `readAnswer`) asks of this computer beyond the rows. */
export interface ReadGate {
  /** Whether the job keeps its threads to itself; null: its home did not say. */
  keeps(job: KeptJob): Promise<boolean | null>
  /** The same as last heard, however long ago, without waiting (for a name in a line, never for words); null: not heard. */
  keptNow(job: KeptJob): boolean | null
  /** Whether a thread is a mail chat, or works under one. */
  mailChat(sessionId: string): boolean
  /** What is kept of the line above a thread whose starter is not on this computer (`LINE_PREFIX`); null: nothing. */
  lineKept(sessionId: string): KeptLine | null
}

/** Whether a routine stands above a thread's starter, as the starter's computer said it at the start or a later call
 *  (remote/crossHostThreads.ts), or as it stood when the starter was deleted here (sessions.ts `delete`). */
export type KeptLine = 'clean' | 'routine'
/** `<prefix><thread id>`: a thread's `KeptLine`. */
export const LINE_PREFIX = 'reach.line.'
export const keptLineOf = (raw: string | null): KeptLine | null => (raw === 'clean' || raw === 'routine' ? raw : null)

export interface KeptJobsDeps {
  environmentId: string
  isBox(): boolean
  workspaces(): WorkspaceMeta[]
  /** A job's own settings as stored here, raw. */
  settings(workspaceId: string): string | null
  /** The box: a computer's kind by its bindings; null for one it does not know. */
  kindOf(host: string): HostKind | null
  /** A computer: its link to the box, when it has one. */
  box(): string | null
  /** The answer of `host` (thread.fleet `keptJob`); one that is no answer throws. */
  ask(host: string, job: KeptJob, ms: number): Promise<boolean>
  mailChat(sessionId: string): boolean
  lineKept(sessionId: string): KeptLine | null
  now?(): number
}

export class KeptJobs implements ReadGate {
  private readonly asked = new Map<string, { at: number; answer: Promise<boolean | null> }>()
  private readonly heard = new Map<string, { at: number; kept: boolean }>()

  constructor(private readonly deps: KeptJobsDeps) {}

  mailChat(sessionId: string): boolean {
    return this.deps.mailChat(sessionId)
  }
  lineKept(sessionId: string): KeptLine | null {
    return this.deps.lineKept(sessionId)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** The job by its home: one of this computer's rows that says its home is elsewhere names that home. */
  private at(job: KeptJob): { job: KeptJob; row: WorkspaceMeta | undefined } {
    if (job.host !== this.deps.environmentId) return { job, row: undefined }
    const work = this.deps.workspaces().filter((w) => w.kind === 'work')
    const same = work.filter((w) => !!job.sector && w.sector === job.sector)
    const row = work.find((w) => w.id === job.workspaceId) ?? same.find((w) => !w.home) ?? same[0]
    return row?.home ? { job: { host: row.home, workspaceId: null, sector: row.sector ?? null }, row: undefined } : { job, row }
  }

  /** The setting of a job whose home is here; null for another's, and for one a stand-in names here that is not. A job
   *  that was here and is deleted keeps its sector's default; with no sector either, nobody can say. */
  private here(job: KeptJob, row: WorkspaceMeta | undefined): boolean | null {
    if (job.host !== this.deps.environmentId || (!row && (job.workspaceId === null || !job.sector))) return null
    return keepsThreads(row ? parseWorkspaceWorkSettings(this.deps.settings(row.id)) : {}, row ? row.sector : job.sector)
  }

  private last(key: string): boolean | null {
    const h = this.heard.get(key)
    return h && this.now() - h.at <= KEPT_HEARD_MS ? h.kept : null
  }

  keptNow(asked: KeptJob): boolean | null {
    const { job, row } = this.at(asked)
    const here = this.here(job, row)
    if (here !== null) return here
    const last = this.heard.get(keyOf(job))
    // A name waits for nobody: its last word, however old, and it is asked again for the next line.
    if (!last || this.now() - last.at > KEPT_SHARE_MS) void this.keeps(job)
    return last?.kept ?? null
  }

  /** Asks each job's home once, for the names to come. */
  warm(jobs: readonly KeptJob[]): void {
    for (const job of new Map(jobs.map((j) => [keyOf(j), j])).values()) void this.keeps(job)
  }

  keeps(asked: KeptJob): Promise<boolean | null> {
    const { job, row } = this.at(asked)
    const here = this.here(job, row)
    if (here !== null) return Promise.resolve(here)
    const key = keyOf(job)
    const now = this.now()
    const kept = this.asked.get(key)
    if (kept && now - kept.at <= KEPT_SHARE_MS) return kept.answer
    for (const [k, v] of this.asked) if (now - v.at > KEPT_SHARE_MS) this.asked.delete(k)
    // Shared while it waits, and for the window once it is in: a slow home holds a whole list once, not once a thread.
    const entry = { at: Infinity, answer: this.home(job, key).finally(() => (entry.at = this.now())) }
    this.asked.set(key, entry)
    return entry.answer
  }

  private async home(job: KeptJob, key: string): Promise<boolean | null> {
    // The box asks the home; every other computer asks the box, which knows whose computers are his.
    const via = this.deps.isBox() ? (his(this.deps.kindOf(job.host)) ? job.host : null) : this.deps.box()
    if (!via) return this.last(key)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('late')), KEPT_ASK_MS)))
    try {
      const said = await Promise.race([this.deps.ask(via, job, KEPT_ASK_MS), late])
      this.heard.set(key, { at: this.now(), kept: said })
      return said
    } catch {
      return this.last(key)
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Another computer's ask (thread.fleet `keptJob`). The box answers his own computers alone, for any job: from its
   * own rows, or by asking the job's home. A computer answers its own box alone, for the jobs that live on it.
   */
  async answer(from: string, job: KeptJob): Promise<boolean> {
    if (this.deps.isBox()) {
      if (!his(this.deps.kindOf(from))) throw new Error('refused: only his own computers ask what a job keeps')
      const kept = await this.keeps(job)
      if (kept === null) throw new Error("failed: the job's home did not answer")
      return kept
    }
    if (from !== this.deps.box()) throw new Error('refused: this computer answers only its own box')
    const at = this.at(job)
    const kept = this.here(at.job, at.row)
    if (kept === null) throw new Error('refused: that job lives on another computer')
    return kept
  }
}

const his = (kind: HostKind | null): boolean => kind === 'giver' || kind === 'own'
const keyOf = (job: KeptJob): string => JSON.stringify([job.host, job.sector ?? job.workspaceId])

let current: ReadGate | null = null
/** The server's one instance (index.ts), for the read rule (work/scope.ts). None: no thread of a job is opened by it. */
export function setReadGate(gate: ReadGate | null): void {
  current = gate
}
export const readGate = (): ReadGate | null => current
