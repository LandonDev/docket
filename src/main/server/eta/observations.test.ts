import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { Etas } from './host'
import { jobTraces } from './jobReplay'
import { jobsFor, pastJobs, type JobRow } from './jobs'
import { Observations } from './observations'
import { etaReport } from './report'
import { Waits } from './waits'

/**
 * A long run's end is kept in `eta_ends` and goes down its samples a step at a time (observations.ts). Held here: no
 * write takes more than a step, whoever reads between two steps finds the run ended, and a start after a crash in the
 * middle finishes it.
 */

type Row = { id: number; session_id: string; batch: number; started_at: number; at: number; ended_at: number | null; total: number | null }

/** A store whose steps run only when told to, and the rows each write stamped. */
function store(db = new DatabaseSync(':memory:')) {
  const failed: unknown[] = []
  const waiting: (() => void)[] = []
  const obs = new Observations(db, 1, (err) => failed.push(err), () => new Promise((go) => waiting.push(go)))
  db.exec(`CREATE TABLE IF NOT EXISTS eta_boots (at INTEGER);
    CREATE TEMP TABLE IF NOT EXISTS stamps (id INTEGER);
    CREATE TEMP TRIGGER IF NOT EXISTS stamped AFTER UPDATE ON eta_observations BEGIN INSERT INTO stamps VALUES (new.id); END`)
  const add = db.prepare(`INSERT INTO eta_observations (session_id, started_at, batch, at, boot, worked, eta, context) VALUES (?, ?, ?, ?, 1, ?, ?, '{"status":"running"}')`)
  return {
    db, obs, failed,
    kept: () => Number(db.prepare('SELECT count(*) AS n FROM eta_ends').get()!.n),
    /** `n` samples of one run, a second apart, the first at `from` */
    run: (id: string, start: number | null, n: number, from = (start ?? 0) + 1) => {
      for (let i = 0; i < n; i++) add.run(id, start ?? 0, Number(start === null), from + i, i + 1, from + 10_000 + i)
    },
    /** one step more; false when none is owed */
    step: async (): Promise<boolean> => {
      const go = waiting.shift()
      go?.()
      for (let i = 0; i < 5; i++) await Promise.resolve()
      return !!go
    },
    stamped: (): number[] => {
      const ids = db.prepare('SELECT id FROM stamps').all().map((r) => Number(r.id))
      db.exec('DELETE FROM stamps')
      return ids
    },
    rows: () => db.prepare('SELECT id, session_id, batch, started_at, at, ended_at, total FROM eta_observations ORDER BY id').all() as unknown as Row[]
  }
}
type Store = ReturnType<typeof store>
const all = async (s: Store): Promise<void> => {
  while (await s.step());
}
const ends = (s: Store): (number | null)[] => [...new Set(s.rows().map((r) => r.ended_at))]

/** What one write over every row did before. */
const whole = (db: DatabaseSync, id: string, batch: number, start: number, at: number, total: number | null, later = false): void =>
  void db.prepare(`UPDATE eta_observations SET ended_at=?, total=? WHERE session_id=? AND batch=? AND started_at${later ? '>=' : '='}? AND ended_at IS NULL AND at<=?`).run(at, total, id, batch, start, at)

it('keeps a long run\'s end in one write, then stamps a hundred rows a write, and leaves what came after the end', async () => {
  const s = store()
  s.run('a', 1000, 350)
  s.run('b', 1000, 5)
  s.run('a', 1000, 3, 5000)
  s.obs.finish('a', 1000, 2000, 900)
  expect([s.stamped(), s.kept()]).toEqual([[], 1])
  const writes: number[] = []
  while (await s.step()) writes.push(s.stamped().length)
  expect(writes).toEqual([100, 100, 100, 50])
  expect(s.rows().map((r) => [r.ended_at, r.total])).toEqual(s.rows().map((r) => (r.session_id === 'a' && r.at <= 2000 ? [2000, 900] : [null, null])))
  expect([s.kept(), s.failed]).toEqual([0, []])
})

it('stamps a run of a hundred rows at once, unless an earlier end of it is still kept', async () => {
  const s = store()
  s.run('a', 1000, 100)
  s.obs.finish('a', 1000, 2000, 900)
  expect([ends(s), s.kept(), await s.step()]).toEqual([[2000], 0, false])
  s.run('a', 1000, 101, 2100)
  s.obs.finish('a', 1000, 3000, 1000)
  s.run('a', 1000, 2, 3100)
  s.obs.finish('a', 1000, 4000, 1100)
  expect([ends(s), s.kept()]).toEqual([[2000, null], 2])
  await all(s)
  expect(s.rows().map((r) => r.ended_at)).toEqual(s.rows().map((r) => (r.at <= 2000 ? 2000 : r.at <= 3000 ? 3000 : 4000)))
})

/** Everyone who reads the samples for a run's end or for one still open: what each says of the rows below. */
const queued = { id: 't', masterId: 'm', status: 'queued', threadType: 'implementation', provider: 'claude', model: 'claude-opus-5-5' } as unknown as SessionMeta
const readers: Record<string, { read(db: DatabaseSync): unknown; says: unknown }> = {
  // The one run of the thread still open is the older one, which its job does not cover.
  'the waits': {
    read: (db) => {
      new Waits(db).batch(queued, 9500)
      const run = db.prepare('SELECT run_started FROM eta_waits').get()?.run_started
      db.exec('DELETE FROM eta_waits')
      return run
    },
    says: 100
  },
  'the jobs': {
    read: (db) => {
      jobsFor(db).landed('t', 9500, queued)
      const run = db.prepare('SELECT started_at FROM eta_jobs').get()?.started_at
      db.exec('DELETE FROM eta_jobs')
      return run
    },
    says: 100
  },
  'the job replay': {
    read: (db) => [[500, 0], [2000, 900]].map(([ended_at, started_at]) => jobTraces(db, [{ session_id: 'm', scope: 'master', started_at, ended_at } as JobRow])[0].rows.map((r) => r.at)),
    says: [Array.from({ length: 150 }, (_, i) => 1 + i), Array.from({ length: 350 }, (_, i) => 1001 + i)]
  },
  'the report': {
    read: (db) => etaReport(db, 10_000).accuracy,
    says: [expect.objectContaining({ scope: 'batches', finishes: 2, last: { miss: 9500 / 60_000, withinTen: 1, onTime: 1 } })]
  },
  'the jobs of before there were records': {
    read: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS eta_runs (session_id, started_at, ended_at, worked, family, tier, type, harness, clean);
        CREATE TABLE IF NOT EXISTS eta_landed (session_id, turn);
        CREATE TEMP TABLE IF NOT EXISTS sessions (id, master_id, parent_id, is_master, scope, archived, updated_at, implementation_id, created_at);
        DELETE FROM eta_runs; DELETE FROM sessions;
        INSERT INTO eta_runs VALUES ('m', 1, 400, 9, 'f', 't', 'chat', 'h', 1), ('m', 1001, 1900, 9, 'f', 't', 'chat', 'h', 1);
        INSERT INTO sessions VALUES ('m', NULL, NULL, 1, NULL, 0, 1, NULL, 1)`)
      return pastJobs(db, 0, 10_000).jobs.map((j) => [j.end, j.ended_at])
    },
    says: [['batch', 500], ['batch', 2000]]
  }
}
it.each(Object.entries(readers))('%s: the same between two steps as after the last', async (_, { read, says }) => {
  const s = store()
  s.run('m', null, 150, 1)
  s.obs.finish('m', null, 500, null)
  s.run('m', null, 350, 1001)
  s.obs.finish('m', null, 2000, null)
  s.run('m', null, 2, 2100)
  s.run('t', 100, 4)
  for (const start of [1000, 3000]) s.run('t', start, 200)
  s.obs.finishJob('t', 1000, 9000, 200)
  let steps = 0
  do expect(read(s.db)).toEqual(says)
  while ((await s.step()) && ++steps)
  expect(steps).toBeGreaterThan(9)
})

it('no other file knows of the ends still kept, and whoever looks for open samples asks `owed`', () => {
  const root = join(import.meta.dirname, '..')
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => ({ f, text: readFileSync(join(root, f), 'utf8') }))
  expect(files.filter(({ text }) => text.includes('eta_ends')).map(({ f }) => f)).toEqual([join('eta', 'observations.ts')])
  expect(files.filter(({ text }) => text.includes('eta_observations') && text.includes('ended_at IS NULL') && !text.includes('owed(')).map(({ f }) => f)).toEqual([])
})

it('goes on after a start with the ends a crash left, a deleted thread\'s among them', async () => {
  const s = store()
  s.run('a', 1000, 250)
  s.obs.finish('a', 1000, 2000, 900)
  s.run('gone', 1000, 150)
  s.obs.finish('gone', 1000, 2000, 7)
  await s.step()
  s.run('a', 1000, 3, 2100)
  // Killed here: nothing but the file is left.
  expect([s.stamped().length, s.kept()]).toEqual([100, 2])
  s.db.exec("DELETE FROM eta_observations WHERE session_id='gone'")
  const next = store(s.db)
  await all(next)
  expect([next.stamped().length, next.kept(), next.failed]).toEqual([150, 0, []])
  expect(next.rows().map((r) => r.ended_at)).toEqual(next.rows().map((r) => (r.at <= 2000 ? 2000 : null)))
})

it('keeps the end when a write fails, and goes on with the next one', async () => {
  const s = store()
  s.run('a', 1000, 250)
  s.obs.finish('a', 1000, 2000, 900)
  s.db.exec("CREATE TEMP TRIGGER full BEFORE UPDATE ON eta_observations BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  expect([await s.step(), await s.step(), s.failed.length, s.kept()]).toEqual([true, false, 1, 1])
  s.db.exec('DROP TRIGGER full')
  s.run('b', 1000, 101)
  s.obs.finish('b', 1000, 2000, 900)
  await all(s)
  expect([ends(s), s.kept()]).toEqual([[2000], 0])
})

it('a host started on such a file finishes it, and one that closed first does nothing', async () => {
  const s = store()
  s.run('a', 1000, 250)
  s.obs.finish('a', 1000, 2000, 900)
  const etas = new Etas({ db: s.db, meta: () => null, children: () => [], readRows: async () => [], now: () => 5000 })
  await expect.poll(() => ends(s)).toEqual([2000])
  etas.dispose()
  s.db.close()
  await s.step()
  expect(s.failed).toEqual([])
})

it('ends as one write over every row would, on random runs, ends, restarts and orders', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    let a = seed * 48_271
    const int = (n: number): number => (a = (a * 48_271) % 2_147_483_647) % n
    const [plain, half] = [store(), store()]
    let live = half
    let now = 1000
    const starts: Record<string, number> = { a: 1000, b: 1000 }
    for (let i = 0; i < 40; i++) {
      const id = 'ab'[int(2)]
      const batch = int(4) === 0
      const what = int(10)
      if (what < 5) {
        const n = 1 + int(160)
        for (const s of [plain, live]) s.run(id, batch ? null : starts[id], n, now + 1)
        now += n + 1
      } else if (what < 7) {
        const at = now - int(3)
        whole(plain.db, id, Number(batch), batch ? 0 : starts[id], at, i)
        live.obs.finish(id, batch ? null : starts[id], at, i)
        if (int(2)) starts[id] = now
      } else if (what < 8) {
        const from = starts[id] - int(200)
        whole(plain.db, id, 0, from, now, i, true)
        live.obs.finishJob(id, from, now, i)
        starts[id] = ++now
      } else if (what < 9) for (let n = int(4); n; n--) await live.step()
      else {
        // The process dies between two steps, and the next one is told of new ends before it is through with the old.
        live = store(half.db)
      }
    }
    const last = store(half.db)
    await all(last)
    expect(half.rows(), `seed ${seed}`).toEqual(plain.rows())
    expect([...half.failed, ...live.failed, ...last.failed, ...half.db.prepare('SELECT * FROM eta_ends').all()]).toEqual([])
  }
})
