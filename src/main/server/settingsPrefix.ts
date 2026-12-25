import type { StatementSync } from 'node:sqlite'

/**
 * Every setting whose key starts with `prefix`, keyed in full, in the order the keys were first added. A key range, so
 * the primary key's index finds the rows; LIKE read the whole table. The order is asked for because the index answers
 * by key, and callers rely on it (batch.ts `openMasters`, mergeReview.ts's landings after a restart).
 */
export function readSettingsWithPrefix(prepare: (sql: string) => StatementSync, prefix: string): Map<string, string> {
  const rows = (
    prefix === ''
      ? prepare(`SELECT key, value FROM settings ORDER BY rowid`).all()
      : prepare(`SELECT key, value FROM settings WHERE key >= ? AND key < ? ORDER BY rowid`).all(prefix, pastPrefix(prefix))
  ) as unknown as { key: string; value: string }[]
  return new Map(rows.map((r) => [r.key, r.value]))
}

/** The first text after every key that starts with `prefix`: its last character raised by one. */
const pastPrefix = (prefix: string): string =>
  prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)
