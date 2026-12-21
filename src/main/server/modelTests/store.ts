import type { DatabaseSync } from 'node:sqlite'
import type { AttemptResult, AttemptState, Judgment, Seat, TestAttempt, TestRun, TestTask } from '@shared/modelTests'

/**
 * Model tests' tables in the app database (docs/agents/model-tests.md). The
 * host that keeps them is the settings home (the box); a window elsewhere asks
 * it over the link. Each row's body is JSON beside the columns a read sorts or
 * filters by. `trial_sessions` is the trial mark on disk (fence.ts), loaded
 * before the registry reads a row.
 */
/** A task as it was saved; one from before "Fence attempts" reads not fenced, to every reader. */
function taskOf(json: string): TestTask {
  const task = JSON.parse(json) as TestTask
  return { ...task, fenced: task.fenced === true }
}

export class TestStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS test_tasks (id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS test_runs (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS test_attempts (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, ord INTEGER NOT NULL, state TEXT NOT NULL, session_id TEXT, json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS test_attempts_run ON test_attempts(run_id, ord);
      CREATE TABLE IF NOT EXISTS trial_sessions (session_id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS test_judgments (run_id TEXT NOT NULL, task_id TEXT NOT NULL, rev INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (run_id, task_id, rev));
    `)
    // Whether the mark's attempt is fenced (fence.ts `isFenced`): a mark from before the column is fenced.
    const columns = db.prepare('PRAGMA table_info(trial_sessions)').all() as { name: string }[]
    if (!columns.some((c) => c.name === 'fenced')) db.exec('ALTER TABLE trial_sessions ADD COLUMN fenced INTEGER NOT NULL DEFAULT 1')
  }

  // ── tasks ──
  tasks(): TestTask[] {
    return (this.db.prepare('SELECT json FROM test_tasks ORDER BY updated_at DESC').all() as { json: string }[]).map((r) => taskOf(r.json))
  }
  task(id: string): TestTask | null {
    const row = this.db.prepare('SELECT json FROM test_tasks WHERE id = ?').get(id) as { json: string } | undefined
    return row ? taskOf(row.json) : null
  }
  putTask(task: TestTask): void {
    this.db.prepare('INSERT OR REPLACE INTO test_tasks (id, updated_at, json) VALUES (?, ?, ?)').run(task.id, task.updatedAt, JSON.stringify(task))
  }
  removeTask(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM test_tasks WHERE id = ?').run(id).changes) > 0
  }

  // ── runs ──
  runs(): TestRun[] {
    return (this.db.prepare('SELECT json FROM test_runs ORDER BY created_at DESC').all() as { json: string }[]).map((r) => JSON.parse(r.json) as TestRun)
  }
  run(id: string): TestRun | null {
    const row = this.db.prepare('SELECT json FROM test_runs WHERE id = ?').get(id) as { json: string } | undefined
    return row ? (JSON.parse(row.json) as TestRun) : null
  }
  putRun(run: TestRun): void {
    this.db.prepare('INSERT OR REPLACE INTO test_runs (id, created_at, json) VALUES (?, ?, ?)').run(run.id, run.createdAt, JSON.stringify(run))
  }
  removeRun(id: string): void {
    this.db.prepare('DELETE FROM test_judgments WHERE run_id = ?').run(id)
    this.db.prepare('DELETE FROM test_attempts WHERE run_id = ?').run(id)
    this.db.prepare('DELETE FROM test_runs WHERE id = ?').run(id)
  }

  // ── attempts ──
  attempts(runId: string): TestAttempt[] {
    return (this.db.prepare('SELECT json FROM test_attempts WHERE run_id = ? ORDER BY ord').all(runId) as { json: string }[]).map((r) => JSON.parse(r.json) as TestAttempt)
  }
  /** Every attempt in one of these states, of any run: what the runner takes up again at boot. */
  attemptsIn(states: readonly AttemptState[]): TestAttempt[] {
    const marks = states.map(() => '?').join(',')
    return (this.db.prepare(`SELECT json FROM test_attempts WHERE state IN (${marks}) ORDER BY run_id, ord`).all(...states) as { json: string }[]).map((r) => JSON.parse(r.json) as TestAttempt)
  }
  /** Attempts another computer may still hold, of any run and any state (`TestAttempt.farOwes`). */
  attemptsOwing(): TestAttempt[] {
    return (this.db.prepare(`SELECT json FROM test_attempts WHERE json LIKE '%"farOwes":true%'`).all() as { json: string }[]).map((r) => JSON.parse(r.json) as TestAttempt).filter((a) => a.farOwes === true)
  }
  attempt(id: string): TestAttempt | null {
    const row = this.db.prepare('SELECT json FROM test_attempts WHERE id = ?').get(id) as { json: string } | undefined
    return row ? (JSON.parse(row.json) as TestAttempt) : null
  }
  attemptOfSession(sessionId: string): TestAttempt | null {
    const row = this.db.prepare('SELECT json FROM test_attempts WHERE session_id = ?').get(sessionId) as { json: string } | undefined
    return row ? (JSON.parse(row.json) as TestAttempt) : null
  }
  addAttempts(runId: string, rows: { id: string; taskId: string; seat: Seat; fenced: boolean }[]): void {
    const insert = this.db.prepare('INSERT INTO test_attempts (id, run_id, ord, state, session_id, json) VALUES (?, ?, ?, ?, NULL, ?)')
    this.db.exec('BEGIN')
    try {
      rows.forEach((r, ord) => {
        const attempt: TestAttempt = { id: r.id, runId, taskId: r.taskId, seat: r.seat, state: 'waiting', sessionId: null, scratch: null, startedAt: null, endedAt: null, error: null, result: null, fenced: r.fenced, computer: null }
        insert.run(r.id, runId, ord, 'waiting', JSON.stringify(attempt))
      })
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
  /** One attempt's fields changed; the row is rewritten whole. */
  patchAttempt(id: string, patch: Partial<Omit<TestAttempt, 'id' | 'runId' | 'taskId' | 'seat' | 'fenced'>> & { result?: AttemptResult | null }): TestAttempt | null {
    const was = this.attempt(id)
    if (!was) return null
    const next: TestAttempt = { ...was, ...patch }
    this.db.prepare('UPDATE test_attempts SET state = ?, session_id = ?, json = ? WHERE id = ?').run(next.state, next.sessionId, JSON.stringify(next), id)
    return next
  }

  // ── judgements: every save a revision ──
  judgments(runId: string, taskId: string): Judgment[] {
    return (this.db.prepare('SELECT json FROM test_judgments WHERE run_id = ? AND task_id = ? ORDER BY rev').all(runId, taskId) as { json: string }[]).map((r) => JSON.parse(r.json) as Judgment)
  }
  latestJudgment(runId: string, taskId: string): Judgment | null {
    const row = this.db.prepare('SELECT json FROM test_judgments WHERE run_id = ? AND task_id = ? ORDER BY rev DESC LIMIT 1').get(runId, taskId) as { json: string } | undefined
    return row ? (JSON.parse(row.json) as Judgment) : null
  }
  addJudgment(j: Omit<Judgment, 'rev'>): Judgment {
    const top = this.db.prepare('SELECT MAX(rev) AS rev FROM test_judgments WHERE run_id = ? AND task_id = ?').get(j.runId, j.taskId) as { rev: number | null }
    const saved: Judgment = { ...j, rev: (top.rev ?? 0) + 1 }
    this.db.prepare('INSERT INTO test_judgments (run_id, task_id, rev, json) VALUES (?, ?, ?, ?)').run(saved.runId, saved.taskId, saved.rev, JSON.stringify(saved))
    return saved
  }

  // ── the trial mark on disk ──
  trialMarks(): { sessionId: string; attemptId: string; fenced: boolean }[] {
    return (this.db.prepare('SELECT session_id AS sessionId, attempt_id AS attemptId, fenced FROM trial_sessions').all() as { sessionId: string; attemptId: string; fenced: number }[]).map((r) => ({ ...r, fenced: r.fenced !== 0 }))
  }
  setTrialMark(sessionId: string, mark: { attemptId: string; fenced: boolean } | null): void {
    if (mark === null) this.db.prepare('DELETE FROM trial_sessions WHERE session_id = ?').run(sessionId)
    else this.db.prepare('INSERT OR REPLACE INTO trial_sessions (session_id, attempt_id, fenced) VALUES (?, ?, ?)').run(sessionId, mark.attemptId, mark.fenced ? 1 : 0)
  }
}
