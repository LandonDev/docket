import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  CatalogOperationSchema,
  CatalogReplySchema,
  WorkspaceCatalogSchema,
  validGraph,
  type CatalogOperation,
  type CatalogReply,
  type WorkspaceCatalog
} from '@shared/contract-oneDocket'
import type { Principal } from '@shared/capabilities'
import { mustBePerson } from '../../ownerAccess'
import { edit, type Sources } from './change'

export function requireOwner(box: boolean, principal: Principal, peer: boolean): void {
  if (
    !box ||
    peer ||
    (principal.kind === 'local'
      ? principal.thread !== undefined
      : principal.via !== undefined ||
        principal.provedEnv !== undefined ||
        principal.caps.some((cap) => cap === 'device' || cap === 'own' || cap === 'pending'))
  )
    throw new Error('forbidden: the workspace catalog belongs to the box owner')
  mustBePerson(principal.kind === 'local' ? { kind: 'local', caps: ['admin'] } : principal, 'admin')
}

const unsupported = 'Unsupported workspace catalog'
const invalid = { ok: false, reason: 'invalid' } as const

/** The profile belongs to one Docket owner. Bind its records to this box's
 * identity too, so restoring a database on a different computer cannot adopt it. */
export class CatalogStore {
  private listeners = new Set<(revision: number) => void>()
  constructor(
    private db: DatabaseSync,
    private box: string,
    private sources: () => Sources
  ) {}
  subscribe(fn: (revision: number) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  get(): WorkspaceCatalog {
    const db = this.db
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_catalog'")
      .get()
    const row =
      exists && db.prepare('SELECT layout FROM workspace_catalog WHERE box=?').get(this.box)
    if (!row) return { version: 1, revision: 0, workspaces: [], projects: [], aliases: [] }
    try {
      const layout = WorkspaceCatalogSchema.parse(JSON.parse(String(row.layout)))
      if (validGraph(layout)) return layout
    } catch {
      /* Unknown records survive a downgrade. */
    }
    throw new Error(unsupported)
  }
  apply(input: CatalogOperation): CatalogReply {
    const parsed = CatalogOperationSchema.safeParse(input)
    if (!parsed.success) return invalid
    const op = parsed.data
    const db = this.db
    const digest = createHash('sha256').update(JSON.stringify(op)).digest('hex')
    db.exec('BEGIN IMMEDIATE')
    let result: CatalogReply
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS workspace_catalog (box TEXT PRIMARY KEY, layout TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS workspace_catalog_ops (
          box TEXT NOT NULL, id TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL,
          PRIMARY KEY (box, id))`)
      const prior = db
        .prepare('SELECT digest,result FROM workspace_catalog_ops WHERE box=? AND id=?')
        .get(this.box, op.operationId)
      if (prior) {
        const reply: CatalogReply =
          prior.digest === digest
            ? CatalogReplySchema.parse(JSON.parse(String(prior.result)))
            : { ok: false, reason: 'reused' }
        db.exec('ROLLBACK')
        return reply
      }
      const layout = this.get()
      if (layout.revision !== op.baseRevision) {
        db.exec('ROLLBACK')
        return { ok: false, reason: 'conflict' }
      }
      const changed = edit(layout, op.change, this.sources())
      layout.revision++
      if (!changed || !validGraph(layout) || !WorkspaceCatalogSchema.safeParse(layout).success) {
        db.exec('ROLLBACK')
        return invalid
      }
      result = {
        ok: true,
        revision: layout.revision,
        ...(changed === true ? {} : { key: changed })
      }
      db.prepare(
        'INSERT INTO workspace_catalog VALUES (?,?) ON CONFLICT(box) DO UPDATE SET layout=excluded.layout'
      ).run(this.box, JSON.stringify(layout))
      db.prepare('INSERT INTO workspace_catalog_ops VALUES (?,?,?,?)').run(
        this.box,
        op.operationId,
        digest,
        JSON.stringify(result)
      )
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    for (const notify of this.listeners) {
      try {
        notify(result.revision)
      } catch {
        /* A closed socket cannot undo a commit. */
      }
    }
    return result
  }
}
