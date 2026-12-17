import type { SessionMeta } from '@shared/events'
import { forecastJob, learnJob, learnRound, learnSeries, type JobInput, type JobWork } from './job'
import { jobsFor, type JobRow } from './jobs'
import type { EtasDeps } from './host'
import { roundsFor, type RoundRow } from './rounds'
import { calibrate, type WorkFacts } from './work'
import type { Track } from './track'
import type { Model } from './model'

interface Reading {
  at: number
  raw: number
  left: number
  worked: number
  key: string
  phase: string
}

const project = (m?: SessionMeta | null) => m?.projectId ?? m?.workspaceId ?? 'unknown'

/** Own the live listeners and the few calibration readings a job needs.
 * Round numbers are always derived, including after restart. */
export class JobHost {
  private readonly shots = new Map<string, Reading[]>()
  private readonly learned = new Set<number>()
  private readonly off: (() => void)[]
  private readonly shares = new Map<string, { at: number; batch: JobInput['batch'] }>()
  constructor(
    private deps: EtasDeps,
    private model: Model,
    private sample: (key: string, value: number) => void,
    finished: (j: JobRow) => void,
    changed: (id: string) => void
  ) {
    const db = deps.db
    this.off = [
      roundsFor(db).onRound((r) => {
        if (r.how === 'order' || r.backfilled) return
        this.round(r)
        changed(r.session_id)
      }),
      jobsFor(db).onEnd((j) => {
        if (j.master_id) this.shares.delete(j.master_id)
        finished(j)
        if (j.scope !== 'lands' && j.scope !== 'batch') return
        const rows = this.rows(j.session_id, j.started_at, j.ended_at!)
        const w = { ...j, project: project(deps.meta(j.session_id)) }
        learnJob(this.sample, w, j.worked, rows, j.scope === 'lands')
        if (j.scope === 'lands') learnSeries(this.sample, w, rows, 'all', false)
        const seen = new Set<string>()
        for (const s of this.shots.get(j.session_id) ?? []) {
          if (s.at < j.started_at || s.at >= j.ended_at!) continue
          const mark = Math.floor((4 * (s.at - j.started_at)) / (j.ended_at! - j.started_at))
          const group = s.key.split('/')[2] + '/' + mark
          if (seen.has(group)) continue
          seen.add(group)
          const truth = j.ended_at! - s.at
          this.sample(s.phase, truth)
          calibrate(this.sample, s.key, s, truth)
        }
        this.forget(j.session_id)
      })
    ]
  }

  private rows(id: string, from: number, to: number) {
    return roundsFor(this.deps.db)
      .of(id, from, to)
      .filter((r) => r.how !== 'order')
  }

  private round(r: RoundRow) {
    if (r.ended_at === null) return
    const j = jobsFor(this.deps.db).jobAt(r.session_id, r.began_at)
    const n = this.rows(r.session_id, j?.started_at ?? r.run_started, r.began_at).length
    const w = { ...r, project: project(this.deps.meta(r.session_id)) }
    // A result may be sent again with more scores or when its fixes end.
    for (const part of ['review', 'fix'] as const) {
      if (part === 'fix' && r.fixed_at === null) continue
      const id = part === 'review' ? r.id : -r.id
      if (this.learned.has(id)) continue
      this.learned.add(id)
      if (this.learned.size > 4096) this.learned.delete(this.learned.values().next().value!)
      learnRound(this.sample, w, r, Math.max(n, 1), part)
    }
  }

  private batch(master: string, now: number) {
    const hit = this.shares.get(master)
    if (hit && now - hit.at < 30000) return hit.batch
    const row = this.deps.db
      .prepare(
        `SELECT count(*) AS closed, count(first) AS reviewed, coalesce(sum(first='master'),0) AS master FROM (
      SELECT (SELECT r."by" FROM eta_rounds r WHERE r.session_id=j.session_id AND r.how!='order'
        AND r.began_at BETWEEN j.started_at AND j.ended_at ORDER BY r.began_at LIMIT 1) AS first
      FROM eta_jobs j WHERE master_id=? AND closed=1 AND scope='lands' AND end!='given-up')`
      )
      .get(master) as JobInput['batch']
    this.shares.set(master, { batch: row, at: now })
    if (this.shares.size > 256) this.shares.delete(this.shares.keys().next().value!)
    return row
  }

  forecast(
    meta: SessionMeta,
    t: Track,
    f: WorkFacts,
    now: number,
    open: JobRow | null,
    between: boolean,
    turnLeft?: number
  ) {
    if (!f.lands || !meta.masterId || meta.parentId || meta.isMaster) return null
    const start = open?.started_at ?? t.run?.startedAt
    if (start === undefined) return null
    const prior =
      (open?.worked ?? 0) -
      (open?.recent === t.run?.startedAt && t.run ? (open?.contribution ?? 0) : 0)
    const worked = between ? open!.worked : prior + f.worked
    const rounds = this.rows(meta.id, start, now)
    const last = rounds.at(-1)
    const cap = t.run?.noLimit
      ? undefined
      : (t.run?.jobCap ?? last?.cap ?? this.deps.reviewRule?.(meta)?.rounds)
    const elapsed =
      last && last.by === 'own' && !last.ended_at && f.phase?.review !== undefined
        ? Math.min(f.phase.review, now - last.began_at)
        : undefined
    const work = forecastJob(f, this.model, {
      now,
      project: project(meta),
      cap,
      rounds,
      worked,
      elapsed,
      turnLeft,
      batch: this.batch(meta.masterId, now),
      asks: t.run?.directReview,
      betweenSince: between ? t.rest!.at : undefined
    })
    return work ? { work, start, worked } : null
  }

  shoot(id: string, at: number, worked: number, work: JobWork) {
    const shots = this.shots.get(id) ?? []
    const last = shots.at(-1)
    if (last && last.key === work.key && at - last.at < 30000) return
    const { raw, left, key, phase } = work
    shots.push({ raw, left, key, phase, at, worked })
    if (shots.length > 512) shots.splice(0, shots.length, ...shots.filter((_, i) => i % 2 === 0))
    this.shots.set(id, shots)
  }

  forget(id: string) {
    this.shots.delete(id)
  }
  dispose() {
    for (const off of this.off) off()
  }
}
