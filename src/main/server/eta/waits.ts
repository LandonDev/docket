import type { DatabaseSync } from 'node:sqlite'
import type { SessionMeta } from '@shared/events'
import { roundsFor } from './rounds'
import { owed } from './observations'
import { isWorking } from './track'

type Kind = 'limit' | 'resume' | 'restart' | 'review'
type Learn = (key: string, ms: number) => void
type Active = {
  session_id: string
  run_started: number
  kind: Kind
  began_at: number
  until: number | null
}
const stores = new WeakMap<DatabaseSync, Waits>()

export function waitsFor(db: DatabaseSync) {
  let store = stores.get(db)
  if (!store) {
    store = new Waits(db)
    stores.set(db, store)
  }
  return store
}

export interface Slot {
  until: number
  ahead: number
}

/** Fill slots in scheduler order. A holder with no finish promises no slot. */
export function slotFor(
  id: string,
  ready: number,
  now: number,
  slots: { cap: number; running: number; live?: ReadonlySet<string> },
  line: { queued: SessionMeta[]; closed: boolean },
  finish: (id: string) => number | undefined,
  length: (meta: SessionMeta) => number | undefined,
  met: (meta: SessionMeta) => boolean
): Slot | null {
  if (slots.live?.has(id)) return { until: ready, ahead: 0 }
  if (line.closed) return null
  const ends: number[] = []
  for (const key of slots.live ?? []) {
    const at = finish(key)
    if (at && at > now) ends.push(at)
  }
  ends.sort((a, b) => a - b)
  ends.splice(0, Math.max(0, slots.running - slots.cap))
  let free = slots.cap - slots.running
  let ahead = 0
  for (const q of line.queued) {
    if (q.id === id) break
    if (slots.live?.has(q.id) || !met(q)) continue
    ahead++
    const start = free > 0 ? now : ends.shift()
    free--
    if (start === undefined) return null
    const ms = length(q)
    if (ms) ends.push(start + ms)
    ends.sort((a, b) => a - b)
  }
  const at = free > 0 ? now : ends[0]
  return at === undefined ? null : { until: Math.max(ready, Math.round(at)), ahead }
}

export function resetOf(
  f: NonNullable<SessionMeta['failure']>,
  now: number,
  opens: () => number | null
) {
  if (f.resume && f.resume.state !== 'owed') return null
  if (f.limit?.room) return now
  return opens() ?? f.limit?.resetsAt ?? null
}

export class Waits {
  private active = new Map<string, Active>()
  private writes = 0
  private bootMs?: number
  private boot: number
  private resumed = new Set<string>()
  private learn?: Learn
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS eta_waits(
 session_id TEXT NOT NULL,run_started INTEGER NOT NULL,kind TEXT NOT NULL,
 began_at INTEGER NOT NULL,ended_at INTEGER,until INTEGER,
 PRIMARY KEY(session_id,run_started,kind,began_at));
 CREATE INDEX IF NOT EXISTS eta_waits_end ON eta_waits(ended_at)`)
    this.boot = Number(db.prepare('SELECT max(at) AS at FROM eta_boots').get()?.at ?? 0)
    for (const row of db
      .prepare('SELECT * FROM eta_waits WHERE ended_at IS NULL')
      .all() as unknown as Active[])
      this.active.set(row.session_id, row)
  }
  connect(learn: Learn) {
    if (this.learn) return
    this.learn = learn
    roundsFor(this.db).onRound((r) => {
      if (r.by !== 'master' || r.how === 'order' || !r.ended_at) return
      try {
        this.record(r.session_id, r.run_started, 'review', r.began_at, r.ended_at)
      } catch (error) {
        console.warn('[eta] review wait', error)
      }
    })
  }
  private prune(now: number) {
    if (++this.writes % 256) return
    this.db.prepare('DELETE FROM eta_waits WHERE began_at<?').run(now - 90 * 86400000)
    if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'").get())
      this.db.exec(
        'DELETE FROM eta_waits WHERE NOT EXISTS(SELECT 1 FROM sessions WHERE id=session_id)'
      )
  }
  record(id: string, run: number, kind: Kind, begin: number, end: number) {
    if (end <= begin) return
    const result = this.db
      .prepare(
        'INSERT OR IGNORE INTO eta_waits(session_id,run_started,kind,began_at,ended_at) VALUES(?,?,?,?,?)'
      )
      .run(id, run, kind, begin, end)
    if (result.changes) {
      this.prune(end)
      this.learn?.('wait/' + kind, end - begin)
    }
  }
  /** Repeated board reads preserve the first prediction, including an unknown end. */
  see(
    id: string,
    run: number,
    now: number,
    kind: 'limit' | 'resume' | null,
    until: number | null = null
  ) {
    const old = this.active.get(id)
    if (old && old.run_started === run && old.kind === kind) return
    if (old) {
      const end = Math.max(now, old.began_at)
      this.db
        .prepare('UPDATE eta_waits SET ended_at=? WHERE session_id=? AND ended_at IS NULL')
        .run(end, id)
      this.active.delete(id)
      if (old.run_started === run && end > old.began_at)
        this.learn?.('wait/' + old.kind, end - old.began_at)
    }
    if (!kind) return
    this.db
      .prepare(
        'INSERT OR IGNORE INTO eta_waits(session_id,run_started,kind,began_at,until) VALUES(?,?,?,?,?)'
      )
      .run(id, run, kind, now, until)
    this.active.set(id, { session_id: id, run_started: run, kind, began_at: now, until })
    this.prune(now)
  }
  /** Batch rows go straight to outlook without a thread forecast. */
  batch(meta: SessionMeta, now: number) {
    if (!meta.masterId || meta.parentId) return
    const old = this.active.get(meta.id)
    if (meta.status !== 'queued') {
      if (old && isWorking(meta.status)) this.see(meta.id, old.run_started, now, null)
      return
    }
    if (old?.kind === 'resume' || meta.after) return
    const row = this.db
      .prepare(
        'SELECT started_at,worked FROM eta_observations WHERE session_id=? AND batch=0 AND ended_at IS NULL AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY started_at DESC,id DESC LIMIT 1'
      )
      .get(meta.id, JSON.stringify(owed(this.db, meta.id).map((r) => r.id)))
    if (row && Number(row.worked) > 0) this.see(meta.id, Number(row.started_at), now, 'resume')
  }
  /** A resumed run straddling this boot is evidence only if it was still
   * working before the stop. Exclude queued and long absent runs. */
  resumedAt(id: string, run: number, now: number) {
    if (run >= this.boot || now - this.boot > 30 * 60000 || this.resumed.has(id)) return
    this.resumed.add(id)
    const last = this.db
      .prepare(
        `SELECT at,json_extract(context,'$.status') status FROM eta_observations
 WHERE session_id=? AND batch=0 AND started_at=? AND at<? ORDER BY id DESC LIMIT 1`
      )
      .get(id, run, this.boot)
    if (last && isWorking(String(last.status)) && now - Number(last.at) <= 30 * 60000)
      this.record(id, run, 'restart', Number(last.at), now)
  }
  /** One pass per process, only when a local deployment is in sight.
   * Use the last live sample before boot and first resumed work after it. */
  restart() {
    if (this.bootMs !== undefined) return this.bootMs
    const rows = this.db
      .prepare(
        `SELECT boot,min(at) first,max(at) last FROM eta_observations
 WHERE batch=0 AND worked>0 AND json_extract(context,'$.status') IN ('starting','running','watching')
 GROUP BY boot ORDER BY boot`
      )
      .all()
    const boots = this.db
      .prepare('SELECT at FROM eta_boots ORDER BY at')
      .all()
      .map((r) => Number(r.at))
    const lengths: number[] = []
    for (let i = 1; i < rows.length; i++) {
      const last = Number(rows[i - 1].last),
        first = Number(rows[i].first)
      const between = boots.filter((b) => last < b && b <= first)
      if (between.length === 1 && first - last <= 30 * 60000) lengths.push(first - last)
    }
    lengths.sort((a, b) => a - b)
    this.bootMs = lengths[Math.floor(lengths.length / 2)] ?? 0
    return this.bootMs
  }
}
