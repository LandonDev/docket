import type { DatabaseSync } from 'node:sqlite'
import type { WorkspaceMeta } from '@shared/domain'
import type { Claim, Home } from '@shared/contract-work-home'
import { ownerTag } from '../lifeos/bindings'
import { claim, claimPass, jobsOn } from './rule'

/** A stored binding survives a restart before LifeOS has signed in again. It grants no access. */
export function localJobs(db: DatabaseSync, computer: string, rows: readonly WorkspaceMeta[]) {
  return jobsOn(computer, rows, (id, sector) => {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_sector_bindings'").get()) return
    const binding = db.prepare('SELECT issuer, owner AS ownerId FROM work_sector_bindings WHERE workspace=? AND sector=?')
      .get(id, sector) as { issuer: string; ownerId: string } | undefined
    return binding && ownerTag(binding)
  })
}

/** Box only. The primary key decides simultaneous claims. No replace, delete or transfer here. */
export class HomeStore {
  constructor(
    private readonly db: DatabaseSync, box: string, name: string, rows: readonly WorkspaceMeta[],
    private readonly nameOf?: (id: string) => string | null
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS work_job_homes (
      sector TEXT PRIMARY KEY, sector_owner TEXT, home TEXT NOT NULL, name TEXT NOT NULL
    )`)
    const { seeds } = claimPass(box, name, this.list(), localJobs(db, box, rows))
    for (const row of seeds) this.insert(row)
  }

  list(): Home[] {
    const rows = this.db.prepare('SELECT sector, sector_owner, home, name FROM work_job_homes ORDER BY sector').all()
    return rows.map(({ sector, sector_owner, home, name }) => ({
      sector: String(sector), home: String(home), name: this.nameOf?.(String(home)) ?? String(name), ...(sector_owner ? { sectorOwner: String(sector_owner) } : {})
    }))
  }

  private insert(row: Home): void {
    this.db.prepare('INSERT INTO work_job_homes (sector, sector_owner, home, name) VALUES (?, ?, ?, ?) ON CONFLICT(sector) DO NOTHING')
      .run(row.sector, row.sectorOwner ?? null, row.home, row.name)
  }

  claim(row: Home): Claim {
    const checked = claim(undefined, row)
    if (!checked.ok) return checked
    this.insert(row)
    return claim(this.list().find(h => h.sector === row.sector), row)
  }
}
