import { DatabaseSync } from 'node:sqlite'

/**
 * A deployed form's row copied into a proof rig's own database (scripts/proof-msforms.ts `/copyRow`), matched by its
 * WHOLE id and nothing else. Form ids of one tenant and group share a long prefix (Purdue's all start `Ob0wQVN8…`),
 * so a prefix match once copied the owner's real form's row into a rig (the move trial, 2026-12-02). Here a lookup
 * is an equality on the full id, it must find exactly one row whose id is the one asked, and that row must be a
 * dummy ("TempCode proof …"): a real form's row is never copied, whatever was asked.
 */

/** A Microsoft form's id as the wire takes it (contract-work-msforms.ts): the whole id, never a part of one. */
const FORM_ID = /^[A-Za-z0-9_.-]{20,200}$/
const DUMMY = /^TempCode proof\b/

export type RawRow = Record<string, unknown>

/** The one row of `formId` in `workspaceId`, a dummy's; throws on a part of an id, no row, two rows, or a real form. */
export function dummyRowByWholeId(db: DatabaseSync, workspaceId: string, formId: string): RawRow {
  if (!FORM_ID.test(formId)) throw new Error('not a whole form id')
  const rows = db.prepare('SELECT * FROM work_msforms WHERE workspace_id = ? AND form_id = ?').all(workspaceId, formId) as RawRow[]
  if (rows.length !== 1) throw new Error(rows.length ? 'more than one row for that id' : 'no row has exactly that id')
  const row = rows[0]!
  if (row.form_id !== formId) throw new Error('the row found is not exactly that id')
  if (!DUMMY.test(String(row.title ?? ''))) throw new Error('that row is not a dummy: a real form is never copied')
  return row
}

/** Copies a deployed dummy's row (read only from `liveDb`) into `rigDb` under the rig's workspace, with `patch` on top. */
export function copyDummyRow(liveDb: string, rigDb: DatabaseSync, o: { workspaceId: string; formId: string; rigWorkspace: string; patch?: RawRow }): RawRow {
  const live = new DatabaseSync(liveDb, { readOnly: true })
  let row: RawRow
  try {
    row = { ...dummyRowByWholeId(live, o.workspaceId, o.formId), workspace_id: o.rigWorkspace, stopped: null, ...(o.patch ?? {}) }
  } finally {
    live.close()
  }
  const have = new Set((rigDb.prepare("SELECT name FROM pragma_table_info('work_msforms')").all() as { name: string }[]).map((c) => c.name))
  const cols = Object.keys(row).filter((c) => have.has(c))
  rigDb.prepare(`INSERT OR REPLACE INTO work_msforms (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...(cols.map((c) => row[c]) as (string | number | null)[]))
  return row
}
