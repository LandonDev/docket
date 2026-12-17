import type { DatabaseSync } from 'node:sqlite'

// Settings, add-ons and the Work stores share the same local row. Resolve
// the display name at the press, so a rename needs no update to that row.
const names = new WeakMap<object, (id: string) => string>()
export function jobNames(store: object, name: (id: string) => string): void {
  names.set(store, name)
}
export function jobName(store: object, id: string): string {
  const name = names.get(store)?.(id)
  return name && !name.startsWith('env_') ? name : id.startsWith('env_') ? 'the job’s home computer' : id
}

export function standInHome(db: DatabaseSync, workspaceId?: string | null): string | null {
  if (!workspaceId || !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspaces'").get()) return null
  const home = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId)?.home
  return typeof home === 'string' && home ? jobName(db, home) : null
}

// A second copy keeps its original directory, even after a long absence.
export function foldedHere(db: DatabaseSync, workspaceId: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_folded_jobs'").get() &&
    !!db.prepare('SELECT 1 FROM work_folded_jobs WHERE workspace=?').get(workspaceId)
}

export function requireJobHome(db: DatabaseSync, workspaceId?: string | null): void {
  const home = standInHome(db, workspaceId)
  if (home) throw new Error(`Change this on ${home}.`)
}
