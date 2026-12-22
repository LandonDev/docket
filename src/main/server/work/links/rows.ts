import type { TaskBinding } from './task'
import type { DatabaseSync } from 'node:sqlite'
import type { WorkspaceLink } from '@shared/contract-work-links'

/**
 * The read of the link rows, apart from their writers (store.ts), so the host's static graph holds only this
 * (work/scope.ts reads it; scripts/mainEntryGraph.test.ts). It runs nothing at import and its read never throws.
 */

export const LINKS_TABLE = 'work_links_rows'

type Row = {
  id: string
  work_host: string
  work_workspace_id: string
  work_name: string
  work_sector: string | null
  sector_owner?: string | null
  code_host: string
  code_workspace_id: string
  code_link_id: string | null
  code_name: string
  made_at: number
}

const fromRow = (r: Row): WorkspaceLink => ({
  id: r.id,
  workHost: r.work_host,
  workWorkspaceId: r.work_workspace_id,
  workName: r.work_name,
  workSector: r.work_sector,
  ...(r.sector_owner ? { sectorOwner: r.sector_owner } : {}),
  codeHost: r.code_host,
  codeWorkspaceId: r.code_workspace_id,
  codeLinkId: r.code_link_id,
  codeName: r.code_name,
  madeAt: r.made_at
})

/** Every row this host holds, its own and its copies. Empty while the table is not made. */
export function allLinks(db: DatabaseSync): WorkspaceLink[] {
  try {
    // Preserve the old rows for inspection. They grant no access after a fold.
    const filter = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_folded_jobs'").get()
      ? 'WHERE NOT EXISTS (SELECT 1 FROM work_folded_jobs WHERE workspace=work_workspace_id AND computer=work_host)' : ''
    const rows = db.prepare(`SELECT * FROM ${LINKS_TABLE} ${filter} ORDER BY made_at, id`).all() as Row[]
    // A repo linked before it had a copy on another computer gets its link id later (projectLinks.ts): the row says the
    // one it has now, so that copy is the linked repo too. A workspace id is this host's own, so no copied row matches.
    const late = rows.some((r) => !r.code_link_id) && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspaces'").get()
      ? db.prepare('SELECT link_id FROM workspaces WHERE id = ?') : null
    return rows.map((r) => fromRow(r.code_link_id || !late ? r : { ...r, code_link_id: (late.get(r.code_workspace_id) as { link_id: string | null } | undefined)?.link_id ?? null }))
  } catch {
    return []
  }
}

/** The Work mount binds these reads to the job's database. The host can check a report or a pending
 *  start synchronously without loading the Work mount at boot. */
export const taskAccess = new WeakMap<object, {
  stillLinked(entry: TaskBinding): boolean
  confirm(entry: TaskBinding): Promise<boolean>
  refused(entry: TaskBinding, reason: string): void
  local(id: string): TaskBinding | undefined
  firstReport(id: string, seq?: number): boolean
}>()

// Only the calling thread's scope sees these rows. They never enter the
// link store, LifeOS key calculation, sync, notifications or a peer pull.
export const jobLinkReaders = new WeakMap<DatabaseSync, () => WorkspaceLink[]>()
export function scopeLinks(db: DatabaseSync): WorkspaceLink[] {
  const rows = jobLinkReaders.get(db)?.()
  return rows?.length ? [...allLinks(db), ...rows] : allLinks(db)
}
