import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { WorkspaceLink } from '@shared/contract-work-links'
import { samePair } from './rule'
import { allLinks, LINKS_TABLE } from './rows'

export { allLinks, LINKS_TABLE }

/**
 * The link rows (docs/agents/workspace-links.md "The row"). One table holds
 * both kinds: a row whose `work_host` is this host is its own, made by his
 * press here; any other is a copy pulled from that Work host, replaced
 * whole at each pull. The frame reads it through `allLinks` (scope, the app
 * tools, the key pass), so a read never throws: a host whose table was not
 * made yet has no links. The read itself is rows.ts.
 */

export function ensureLinksRows(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${LINKS_TABLE} (
    id TEXT PRIMARY KEY,
    work_host TEXT NOT NULL,
    work_workspace_id TEXT NOT NULL,
    work_name TEXT NOT NULL,
    work_sector TEXT,
    code_host TEXT NOT NULL,
    code_workspace_id TEXT NOT NULL,
    code_link_id TEXT,
    code_name TEXT NOT NULL,
    made_at INTEGER NOT NULL
  )`)
  if (!db.prepare(`PRAGMA table_info(${LINKS_TABLE})`).all().some(c => c.name === 'sector_owner'))
    db.exec(`ALTER TABLE ${LINKS_TABLE} ADD COLUMN sector_owner TEXT`)
}

const listeners = new Set<() => void>()
/** Hears every change to the rows on this host: the key pass and the pushes follow it. */
export const onLinksChange = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
const changed = (): void => {
  for (const fn of [...listeners]) fn()
}

export { changed as linksChanged }

const insert = (db: DatabaseSync, l: WorkspaceLink): void =>
  void db
    .prepare(
      `INSERT OR REPLACE INTO ${LINKS_TABLE} (id, work_host, work_workspace_id, work_name, work_sector, code_host, code_workspace_id, code_link_id, code_name, made_at, sector_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(l.id, l.workHost, l.workWorkspaceId, l.workName, l.workSector, l.codeHost, l.codeWorkspaceId, l.codeLinkId, l.codeName, l.madeAt, l.sectorOwner ?? null)

/** Links a pair, once: a second press on a pair already joined (by id or across hosts) changes nothing. */
export function addLink(db: DatabaseSync, link: Omit<WorkspaceLink, 'id' | 'madeAt'>, now = Date.now()): WorkspaceLink {
  const row: WorkspaceLink = { ...link, id: randomUUID(), madeAt: now }
  const had = allLinks(db).find((l) => samePair(l, row))
  if (had) return had
  insert(db, row)
  changed()
  return row
}

/** Unlinks a pair, whichever host's id names its code side. */
export function dropLink(db: DatabaseSync, pair: Omit<WorkspaceLink, 'id' | 'madeAt' | 'workName' | 'workSector' | 'codeName'>): boolean {
  const probe = { ...pair, id: '', madeAt: 0, workName: '', workSector: null, codeName: '' }
  const gone = allLinks(db).filter((l) => samePair(l, probe))
  for (const l of gone) db.prepare(`DELETE FROM ${LINKS_TABLE} WHERE id = ?`).run(l.id)
  if (gone.length) changed()
  return gone.length > 0
}

/** A Work host's rows as this host keeps them: every copy from that host replaced by what it answered. */
export function replaceCopies(db: DatabaseSync, here: string, from: string, rows: readonly WorkspaceLink[]): boolean {
  if (from === here) return false
  const before = JSON.stringify(allLinks(db).filter((l) => l.workHost === from))
  const kept = rows.filter((l) => l.workHost === from)
  db.exec('BEGIN')
  try {
    db.prepare(`DELETE FROM ${LINKS_TABLE} WHERE work_host = ?`).run(from)
    for (const l of kept) insert(db, l)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  const after = JSON.stringify(allLinks(db).filter((l) => l.workHost === from))
  if (before !== after) changed()
  return before !== after
}

/** A workspace removed here: its own links go; a copy names a workspace of its Work host, which answers for it. */
export function dropWorkspace(db: DatabaseSync, here: string, workspaceId: string): void {
  const gone = allLinks(db).filter((l) => (l.workHost === here && l.workWorkspaceId === workspaceId) || (l.codeHost === here && l.codeWorkspaceId === workspaceId && l.workHost === here))
  for (const l of gone) db.prepare(`DELETE FROM ${LINKS_TABLE} WHERE id = ?`).run(l.id)
  if (gone.length) changed()
}
