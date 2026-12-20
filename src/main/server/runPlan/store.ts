import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { emptyPlan, PLAN_BRIEF_MAX, type RunPlan, type Who } from '@shared/runPlan'
import type { PlanChange, RunPlanBrief } from '@shared/contract-runplan'

/**
 * The run plans this host keeps (docs/agents/run-plan.md): one document per master in `run_plans`, each thread's
 * brief apart in `run_plan_briefs` (the host's copy: a start sends this text, never a file read again later), and
 * every change in `run_plan_changes`, kept for good.
 *
 * Every change goes through `write`, in one transaction: the document, its rev, the briefs it names and the log row
 * stand or fall together. A write that names the rev it read (`rev`) is refused when the plan moved since, so no
 * side writes over a change it has not seen. The rev counts changes to what the plan says and what he approved; the
 * host's bookkeeping is `quiet` and moves only `seq`, so his press is not refused because a thread started meanwhile.
 */

export const briefSha = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The first words of the error a write hears when the plan moved after the rev it read. */
export const STALE_REV = 'moved:'

/** The log's words when the rules moved under a plan (`sync`). */
export const RULES_MOVED = 'The model recipe or the review bar changed under the plan: its threads read differently now'

export class StaleRev extends Error {
  constructor(readonly now: number) {
    super(`${STALE_REV} the plan is at rev ${now}`)
  }
}

export interface PlanWrite {
  by: Who
  /** through what: `window`, a paired key's id, `tool`, `go`, `runner`, `boot` */
  via: string | null
  /** the change in one line of words, for the log */
  op: string
  /** the rev the writer read; refused when the plan is past it */
  rev?: number
  /**
   * The host's own bookkeeping (a start, a held start, a round let go by its rule, a go kept or taken back): it is
   * logged and pushed, and does not move the rev he presses against.
   */
  quiet?: true
  /**
   * His edit of what the plan says (`runPlan.edit`, slice P4): the master must read it before it writes again
   * (`hisRev`). A press (Start, a release, a go) is no edit: it changes what he approved, not what the master wrote.
   */
  edit?: true
  /** brief texts to keep with this change, by thread id: written in the same transaction */
  briefs?: { itemId: string; text: string }[]
}

export type PlanListener = (plan: RunPlan) => void

export class RunPlanStore {
  private listeners = new Set<PlanListener>()
  private cache = new Map<string, RunPlan>()

  /** The digest of what a plan would start as things stand (runner.ts `digest`), kept on the plan at every write. */
  digest: ((plan: RunPlan) => string) | null = null

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now
  ) {}

  /** Hear every write, after it is on disk. */
  onChange(listener: PlanListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  get(masterId: string): RunPlan | null {
    if (this.cache.has(masterId)) return this.cache.get(masterId)!
    if (this.known && !this.known.has(masterId)) return null
    const row = this.db.prepare(`SELECT json FROM run_plans WHERE master_id = ?`).get(masterId) as { json: string } | undefined
    const plan = row ? (JSON.parse(row.json) as RunPlan) : null
    // Only a plan is kept: a read of a thread that has none (any thread he writes to) leaves nothing behind.
    if (plan) this.cache.set(masterId, plan)
    return plan
  }

  private known: Set<string> | null = null

  /** The masters that have a plan: read once, then kept in step by every write (the runner asks on each thread's move). */
  masters(): string[] {
    this.known ??= new Set((this.db.prepare(`SELECT master_id FROM run_plans`).all() as { master_id: string }[]).map((r) => r.master_id))
    return [...this.known]
  }

  has(masterId: string): boolean {
    this.masters()
    return this.known!.has(masterId)
  }

  brief(masterId: string, itemId: string): RunPlanBrief {
    const row = this.db.prepare(`SELECT text, sha, by, at FROM run_plan_briefs WHERE master_id = ? AND item_id = ?`).get(masterId, itemId) as
      | { text: string; sha: string; by: Who; at: number }
      | undefined
    return row ? { text: row.text, sha: row.sha, by: row.by, at: row.at } : null
  }

  /** The log after `since` (a change's `seq`), newest last, at most `most`. */
  changes(masterId: string, since = 0, most = 200): PlanChange[] {
    const rows = this.db
      .prepare(`SELECT seq, rev, at, by, via, op FROM run_plan_changes WHERE master_id = ? AND seq > ? ORDER BY seq DESC LIMIT ?`)
      .all(masterId, since, most) as unknown as PlanChange[]
    return rows.reverse().map((r) => ({ seq: r.seq, rev: r.rev, at: r.at, by: r.by, via: r.via ?? null, op: r.op }))
  }

  /**
   * One change: `mutate` takes the plan as it stands (an empty one for a master with none) and returns the next.
   * The store gives it the next rev (the same rev for a `quiet` write) and seq, keeps the briefs named, notes who read what (`hisRev` on his change, `masterSaw`
   * on the master's), drops briefs of threads no longer in the plan, and logs the change. Throws what `mutate`
   * throws, or `StaleRev`, and then nothing is written. A mutation that returns the same object writes nothing.
   */
  write(masterId: string, w: PlanWrite, mutate: (plan: RunPlan) => RunPlan): RunPlan {
    // First, always: a recipe or a review bar that moved under the plan is a change of what he would approve. It
    // moves the rev and is logged before this write, whoever makes it. So a quiet write can never take the new
    // digest for its own and leave the rev where he read it; and a press that named that rev is refused below.
    this.sync(masterId)
    return this.put(masterId, w, mutate)
  }

  /**
   * The plan's digest no longer matches what it would start as things stand: the rules moved under it with no
   * write (the master's `batch_rules`, his rules dialog). The rev moves and the log says so. Answers whether it moved.
   */
  sync(masterId: string): boolean {
    if (!this.digest) return false
    const plan = this.get(masterId)
    if (!plan || plan.digest === undefined || plan.digest === this.digest(plan)) return false
    this.put(masterId, { by: 'host', via: 'rules', op: RULES_MOVED }, (p) => ({ ...p }))
    return true
  }

  private put(masterId: string, w: PlanWrite, mutate: (plan: RunPlan) => RunPlan): RunPlan {
    const at = this.now()
    for (const b of w.briefs ?? []) if (b.text.length > PLAN_BRIEF_MAX) throw new Error(`a brief is at most ${PLAN_BRIEF_MAX} characters.`)
    this.db.exec('BEGIN IMMEDIATE')
    let next: RunPlan
    try {
      // Read inside the transaction: the cache could only be behind another writer of this same database.
      this.cache.delete(masterId)
      const before = this.get(masterId) ?? emptyPlan(masterId)
      if (w.rev !== undefined && w.rev !== before.rev) throw new StaleRev(before.rev)
      const made = mutate(before)
      if (made === before) {
        this.db.exec('COMMIT')
        return before
      }
      const rev = w.quiet ? before.rev : before.rev + 1
      const seq = (before.seq ?? 0) + 1
      next = { ...made, masterId, rev, seq, ...(w.by === 'him' && w.edit ? { hisRev: rev } : {}), ...(w.by === 'master' ? { masterSaw: rev } : {}) }
      // What it would start as things stand now, so a recipe that moves later with no write is seen (`sync`).
      if (this.digest) next.digest = this.digest(next)
      this.db.prepare(`INSERT OR REPLACE INTO run_plans (master_id, rev, json, updated_at) VALUES (?, ?, ?, ?)`).run(masterId, rev, JSON.stringify(next), at)
      const put = this.db.prepare(`INSERT OR REPLACE INTO run_plan_briefs (master_id, item_id, text, sha, by, at) VALUES (?, ?, ?, ?, ?, ?)`)
      for (const b of w.briefs ?? []) put.run(masterId, b.itemId, b.text, briefSha(b.text), w.by, at)
      const keep = new Set(next.threads.map((t) => t.id))
      const held = this.db.prepare(`SELECT item_id FROM run_plan_briefs WHERE master_id = ?`).all(masterId) as { item_id: string }[]
      const drop = this.db.prepare(`DELETE FROM run_plan_briefs WHERE master_id = ? AND item_id = ?`)
      for (const r of held) if (!keep.has(r.item_id)) drop.run(masterId, r.item_id)
      // Every thread's brief must be on disk under the sha the document names: a write that names a brief it did not keep is refused.
      for (const t of next.threads) {
        if (t.dropped) continue
        const kept = this.db.prepare(`SELECT sha FROM run_plan_briefs WHERE master_id = ? AND item_id = ?`).get(masterId, t.id) as { sha: string } | undefined
        if (kept?.sha !== t.brief.sha) throw new Error(`"${t.title}" names a brief the host does not keep.`)
      }
      this.db.prepare(`INSERT INTO run_plan_changes (master_id, seq, rev, at, by, via, op) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(masterId, seq, rev, at, w.by, w.via, w.op.slice(0, 2_000))
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      this.cache.delete(masterId)
      throw err
    }
    this.cache.set(masterId, next)
    this.known?.add(masterId)
    for (const l of this.listeners) l(next)
    return next
  }

  /** A master's plan goes with its master (a thread deleted for good). The log goes too. */
  forget(masterId: string): void {
    this.db.prepare(`DELETE FROM run_plans WHERE master_id = ?`).run(masterId)
    this.db.prepare(`DELETE FROM run_plan_briefs WHERE master_id = ?`).run(masterId)
    this.db.prepare(`DELETE FROM run_plan_changes WHERE master_id = ?`).run(masterId)
    this.cache.delete(masterId)
    this.known?.delete(masterId)
  }
}
