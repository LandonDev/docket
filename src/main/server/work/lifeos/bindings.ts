import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { SectorAccount } from '@shared/work/sectors'

export function ensureBindings(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS work_sector_bindings (
    workspace TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    sector TEXT NOT NULL, issuer TEXT NOT NULL, owner TEXT NOT NULL, operation TEXT
  )`)
}

export const ownerTag = ({ issuer, ownerId }: Pick<SectorAccount, 'issuer' | 'ownerId'>): string =>
  createHash('sha256')
    .update(JSON.stringify([issuer, ownerId]))
    .digest('hex')

export function saveBinding(db: DatabaseSync, workspace: string, sector: string | null, account?: SectorAccount, operation?: string): void {
  if (!sector || !account) db.prepare('DELETE FROM work_sector_bindings WHERE workspace=?').run(workspace)
  else
    db.prepare('INSERT OR REPLACE INTO work_sector_bindings VALUES (?,?,?,?,?)').run(
      workspace,
      sector,
      account.issuer,
      account.ownerId,
      operation ?? null
    )
}

export function bindingMatches(
  db: DatabaseSync,
  workspace: string,
  sector: string,
  account: SectorAccount | null,
  operation?: string
): boolean {
  if (!account) return false
  const row = db
    .prepare('SELECT operation FROM work_sector_bindings WHERE workspace=? AND sector=? AND issuer=? AND owner=?')
    .get(workspace, sector, account.issuer, account.ownerId)
  return !!row && (operation === undefined || operation === row.operation)
}
