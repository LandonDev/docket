import { execFileSync } from 'node:child_process'
import type { DatabaseSync } from 'node:sqlite'
import type { EstimateFacts, Seat, SeatRoom, TestTask, TestThreadType } from '@shared/modelTests'
import { seatKey } from '@shared/modelTests'
import { familyOf, tierOf } from '../eta/kinds'
import type { TestStore } from './store'
import { cleanCommand } from '../childPriority'

const median = (values: number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * What an estimate reads (shared/modelTests.ts `estimateRun`): worked time of
 * real work from the ETA host's runs over the last 30 days (the model's tier,
 * else its family, for that thread type), tokens from earlier attempts of the
 * kind on the seat, room now, and the repo's size at the commit. Attempts
 * never feed `eta_runs` (the ETA host hears no attempt), so real work's
 * figures stay real work's.
 */
export function testEstimateFacts(db: DatabaseSync, store: TestStore, room: (seat: Seat) => SeatRoom, now = Date.now()): EstimateFacts {
  const since = now - 30 * 86_400_000
  const worked = (where: string, ...args: (string | number)[]): number[] => {
    try {
      return (db.prepare(`SELECT worked FROM eta_runs WHERE ended_at > ? AND type = ? AND ${where}`).all(since, ...args) as { worked: number }[]).map((r) => r.worked)
    } catch {
      // No ETA table on this host yet.
      return []
    }
  }
  const typeOf = (t: TestThreadType): string => (t === 'implementation' ? 'implementation' : t)
  const sizes = new Map<string, number | null>()
  return {
    workedMs: (seat, threadType) => {
      const byTier = worked('tier = ?', typeOf(threadType), tierOf(seat.model, seat.reasoning))
      return median(byTier.length >= 3 ? byTier : worked('family = ?', typeOf(threadType), familyOf(seat.model)))
    },
    tokens: (seat, kind) => {
      const key = seatKey(seat)
      const spent: number[] = []
      for (const run of store.runs()) {
        for (const a of store.attempts(run.id)) {
          if (seatKey(a.seat) !== key || a.state !== 'done' || !a.result?.tokens) continue
          if (store.task(a.taskId)?.kind.toLowerCase() !== kind.toLowerCase()) continue
          spent.push(a.result.tokens.input + a.result.tokens.output)
        }
      }
      return median(spent)
    },
    room,
    repoBytes: (task: TestTask) => {
      if (task.start.kind !== 'repo') return null
      const key = `${task.start.repo}@${task.start.commit}`
      if (!sizes.has(key)) {
        try {
          const c = cleanCommand('git', ['-C', task.start.repo, 'ls-tree', '-r', '-l', task.start.commit])
          const out = execFileSync(c.file, c.args, { encoding: 'utf8', timeout: 10_000, maxBuffer: 256 * 1024 * 1024 })
          sizes.set(key, out.split('\n').reduce((n, line) => n + (Number(line.split(/\s+/)[3]) || 0), 0))
        } catch {
          sizes.set(key, null)
        }
      }
      return sizes.get(key) ?? null
    }
  }
}
