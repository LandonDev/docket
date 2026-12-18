import type { DatabaseSync } from 'node:sqlite'

const minute = 60_000
export type BranchState = 'landed' | 'missing' | 'pending' | 'ahead' | 'unknown'

export function reviewWindow(gaps: number[]): number {
  const p90 = gaps.sort((a, b) => a - b)[Math.ceil(gaps.length * 0.9) - 1]
  return Math.min(15 * minute, Math.max(2 * minute, p90 ?? 0))
}

/** Master rounds start at the child's rest. Their end is the return, even
 * for a plain order. A master can open another batch under the same id. */
export function reviewHistory(db: DatabaseSync, master: string, child: string, start: number, now: number) {
  const rows = db.prepare(`SELECT ended_at - began_at AS gap FROM eta_rounds
    WHERE "by"='master' AND ended_at BETWEEN began_at AND ? AND
      ((master_id=? AND began_at > coalesce((SELECT max(ended_at) FROM eta_jobs
        WHERE session_id=? AND end='batch' AND ended_at<=?), -1))
       OR (session_id=? AND began_at>=?))
    ORDER BY ended_at DESC LIMIT 100`).all(now, master, master, now, child, start)
  return { prior: rows.length > 0, window: reviewWindow(rows.map(r => Number(r.gap))) }
}

interface Evidence {
  branch: BranchState
  master: boolean
  active: boolean
  reviewing: boolean
  prior: boolean
  window: number
  elapsed: number
}

/** Only called for an open landing job at rest, with no agents of its own
 * still working. A first review can start while a row already looks done. */
export function betweenTurns(e: Evidence): 'between' | 'done' | 'landed' | 'given-up' {
  if (e.branch === 'landed') return 'landed'
  if (e.branch === 'missing') return 'given-up'
  if (e.branch === 'pending') return 'done'
  if (e.master && e.active && e.reviewing) return 'between'
  if (!e.master || e.elapsed >= e.window) return 'given-up'
  return e.active && e.prior ? 'between' : 'done'
}
