import type { DatabaseSync, StatementSync } from 'node:sqlite'

/** The most statements kept for one database. The texts are fixed, so more than this means one is built from values: it runs, and is not kept. */
export const COMPILED_MAX = 64

interface Kept {
  version: StatementSync
  at: unknown
  statements: Map<string, StatementSync>
}
const byDb = new WeakMap<DatabaseSync, Kept>()

/**
 * `db.prepare(sql)` for a read asked many times a second: compiled once for its database, by its text. For fixed texts
 * with small values bound, read with `get` or `all` (never `iterate`: every caller holds the same statement). A Store
 * keeps its own (db.ts `stmt`). For tables of the main file alone, never the attached cold one: the version read is the
 * main file's.
 *
 * All are dropped when the schema moved, whoever moved it. SQLite compiles a kept statement again by itself, but
 * node:sqlite's `all` counts the columns before that: the first `SELECT *` after a column came misses it, and after one
 * went throws. They are dropped too when the database was closed, where the version's own read fails.
 * Inside a transaction nothing is kept or used: a schema change undone gives its version back, and the next one takes it.
 */
export function compiled(db: DatabaseSync, sql: string): StatementSync {
  if (db.isTransaction) return db.prepare(sql)
  let kept = byDb.get(db)
  if (!kept || versionOf(kept.version) !== kept.at) {
    byDb.delete(db)
    const version = db.prepare('PRAGMA schema_version')
    kept = { version, at: versionOf(version), statements: new Map() }
    byDb.set(db, kept)
  }
  let statement = kept.statements.get(sql)
  if (!statement) {
    statement = db.prepare(sql)
    if (kept.statements.size < COMPILED_MAX) kept.statements.set(sql, statement)
  }
  return statement
}

/** The schema's version, null when the statement went with its closed database. */
function versionOf(version: StatementSync): unknown {
  try {
    return version.get()?.schema_version
  } catch {
    return null
  }
}
