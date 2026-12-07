import type { DatabaseSync } from 'node:sqlite'
import type { Principal } from '@shared/capabilities'
import type { ScreenDevice, ScreenKind, ScreenUseCounts } from '@shared/contract-work'

/**
 * Which Work screens he opens (docs/agents/work.md "Screen use"): one row a view, place or Digest sheet opened,
 * on the host that keeps it. Only which screen, when and on what kind of device; never what it showed. Read by
 * `work.use.counts` and `bun scripts/work-screen-use.ts`; no screen shows the counts.
 */
export const SCREEN_USE_TABLE = 'work_screen_use'

export function ensureScreenUse(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${SCREEN_USE_TABLE} (id INTEGER PRIMARY KEY, workspace_id TEXT, kind TEXT NOT NULL, what TEXT NOT NULL, device TEXT NOT NULL, at INTEGER NOT NULL)`)
  db.exec(`CREATE INDEX IF NOT EXISTS ${SCREEN_USE_TABLE}_at ON ${SCREEN_USE_TABLE} (at)`)
}

/** The kind of device that asked, from its key, never from the asker's word: a window on this host or a paired desktop, his phone, a browser session. */
export function deviceOf(principal: Principal): ScreenDevice {
  if (principal.kind === 'local') return 'desktop'
  if (principal.sessionId) return 'web'
  return principal.client ?? 'other'
}

export function recordScreenUse(db: DatabaseSync, row: { workspaceId: string | null; kind: ScreenKind; what: string; device: ScreenDevice; at: number }): void {
  db.prepare(`INSERT INTO ${SCREEN_USE_TABLE} (workspace_id, kind, what, device, at) VALUES (?, ?, ?, ?, ?)`).run(row.workspaceId, row.kind, row.what, row.device, row.at)
}

/** What node:sqlite and bun:sqlite both answer, so the script reads a copy of a host's database with the same queries. */
interface Reads {
  prepare(sql: string): { all(...params: (number | string)[]): unknown[] }
}

/**
 * The counts. A week is the Monday it starts on, UTC. The documented query (docs/agents/work.md "Screen use") is
 * `BY_SCREEN` and `BY_WEEK` below.
 */
export const BY_SCREEN = `SELECT kind, what, device, COUNT(*) AS count, MAX(at) AS last FROM ${SCREEN_USE_TABLE} WHERE at >= ? GROUP BY kind, what, device ORDER BY count DESC, kind, what`
export const BY_WEEK = `SELECT date(at / 1000, 'unixepoch', 'weekday 0', '-6 days') AS week, kind, what, COUNT(*) AS count FROM ${SCREEN_USE_TABLE} WHERE at >= ? GROUP BY week, kind, what ORDER BY week DESC, count DESC, kind, what`

export function screenUseCounts(db: Reads, since = 0): ScreenUseCounts {
  return {
    since,
    byScreen: db.prepare(BY_SCREEN).all(since) as ScreenUseCounts['byScreen'],
    byWeek: db.prepare(BY_WEEK).all(since) as ScreenUseCounts['byWeek']
  }
}
