import type { Server } from '@shared/contract-servers'
import type { ServiceCtx } from '../parts'

/**
 * What the service keeps of a copy beyond its row, in `transfer_files` (docs/agents/servers.md "The tables"): the name
 * each thing gets, how far its part is, and which machines the copy was for.
 */
export interface PlanRow {
  /** empty until it is chosen */
  name: string
  /** something stood there, and is replaced */
  over: boolean
  done: boolean
  /** bytes and files in place, once done */
  size: number
  files: number
  /** of a file: how much of the part is there from its start without a gap, and the file it was begun with */
  at: number
  fromSize: number
  fromTime: number
  /** its part was being put in place: when that is gone, it was, though nobody heard */
  placing?: boolean
}
/** Where a server points. */
const machineOf = (s: Server): string => JSON.stringify([s.host, s.port, s.user, s.reachFrom, s.via])
const MACHINES = -1

export class Plans {
  constructor(private readonly svc: Pick<ServiceCtx, 'db' | 'state'>) {
    svc.db.exec('CREATE TABLE IF NOT EXISTS transfer_files (transfer_id TEXT NOT NULL, ix INTEGER NOT NULL, plan TEXT NOT NULL, PRIMARY KEY (transfer_id, ix)) WITHOUT ROWID')
  }

  begin(id: string, servers: readonly Server[]): void {
    this.set(id, MACHINES, Object.fromEntries(servers.map((s) => [s.id, machineOf(s)])))
  }
  sameMachine(id: string, s: Server): boolean {
    const row = this.svc.db.prepare('SELECT plan FROM transfer_files WHERE transfer_id = ? AND ix = ?').get(id, MACHINES) as { plan: string } | undefined
    return !!row && (JSON.parse(row.plan) as Record<string, string>)[s.id] === machineOf(s)
  }
  /** by the place in `from`; undefined for one not planned yet */
  rows(id: string): (PlanRow | undefined)[] {
    const out: (PlanRow | undefined)[] = []
    for (const r of this.svc.db.prepare('SELECT ix, plan FROM transfer_files WHERE transfer_id = ? AND ix >= 0').all(id) as { ix: number; plan: string }[]) out[r.ix] = JSON.parse(r.plan)
    return out
  }
  put(id: string, ix: number, row: PlanRow): void {
    this.set(id, ix, row)
  }
  /** Names not settled yet are chosen again; how far each part is stays. */
  unname(id: string): void {
    for (const [ix, row] of this.rows(id).entries()) if (row && !row.done) this.put(id, ix, { ...row, name: '', over: false, placing: false })
  }
  drop(id: string): void {
    this.svc.db.prepare('DELETE FROM transfer_files WHERE transfer_id = ?').run(id)
  }
  /** Rows of copies that are no more. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const { id } of this.svc.db.prepare('SELECT DISTINCT transfer_id AS id FROM transfer_files').all() as { id: string }[]) if (!ids.has(id)) this.drop(id)
  }
  private set(id: string, ix: number, plan: unknown): void {
    this.svc.db.prepare('INSERT INTO transfer_files (transfer_id, ix, plan) VALUES (?, ?, ?) ON CONFLICT (transfer_id, ix) DO UPDATE SET plan = excluded.plan').run(id, ix, JSON.stringify(plan))
  }
}
