import { foldedHere } from '../../jobAuthority'
import { lstatSync, mkdirSync, renameSync, rmdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { WorkspaceMeta } from '@shared/domain'
import type { Home, Job } from '@shared/contract-work-home'
import { builtInSector } from '@shared/work/ids'
import type { WorkDeps } from '../ctx'
import { workFoldersRoot } from '../scope'
import { ownerTag } from '../lifeos/bindings'
import { sameJob } from './rule'

export const UNUSED_MS = 30 * 86_400_000

/** Do not follow a changed root or a replacement directory. Only an empty
 * scratch folder is erased. Files left here can be recovered by the owner. */
function clearScratch(deps: WorkDeps, row: WorkspaceMeta): void {
  const root = resolve(workFoldersRoot(deps.store))
  if (!row.sector || dirname(resolve(row.path)) !== root || !basename(row.path).startsWith(row.sector + '-') ||
      !/^[A-Za-z0-9]{6}$/.test(basename(row.path).slice(row.sector.length + 1))) return
  const stat = lstatSync(row.path, { throwIfNoEntry: false })
  if (!stat?.isDirectory() || lstatSync(root).isSymbolicLink()) return
  const saved = deps.db.prepare('SELECT device, inode FROM work_stand_in_use WHERE workspace=?').get(row.id)
  if (!saved || stat.dev !== saved.device || stat.ino !== saved.inode) return
  try { rmdirSync(row.path) }
  catch (err) {
    if (!['ENOTEMPTY', 'EEXIST'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
    const recover = join(root, 'Recovered')
    mkdirSync(recover, { recursive: true, mode: 0o700 })
    if (!lstatSync(recover).isDirectory()) throw new Error('Check the Recovered folder before removing this job.')
    renameSync(row.path, join(recover, basename(row.path) + '-' + row.id))
  }
}

// A copy may still be saving, or the editor may have replaced its bytes
// before the dirty flag reached SQLite. Wait for Files to release it.
export function hasJobFiles(db: WorkDeps['db'], id: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_job_open'").get() &&
    !!db.prepare('SELECT 1 FROM work_job_open WHERE workspace=? LIMIT 1').get(id)
}

export class StandInCleanup {
  private closed = false
  private readonly timer: ReturnType<typeof setInterval>
  private readonly boot: ReturnType<typeof setTimeout>

  constructor(private deps: WorkDeps, private locate: (job: Job) => Promise<Home | null>, private reconcile: () => Promise<void>, private hasOpenActs: (id: string) => boolean) {
    deps.db.exec(`CREATE TABLE IF NOT EXISTS work_folded_jobs (
      workspace TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      computer TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS work_stand_in_use (
      workspace TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      last_used INTEGER NOT NULL, device INTEGER, inode INTEGER
    );
    CREATE TABLE IF NOT EXISTS work_stand_in_changed (
      workspace TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS work_stand_in_departure AFTER DELETE ON sessions
    WHEN OLD.workspace_id IS NOT NULL OR OLD.project_id IS NOT NULL BEGIN
      UPDATE work_stand_in_use SET last_used = unixepoch() * 1000
      WHERE workspace = OLD.workspace_id OR workspace = (SELECT workspace_id FROM projects WHERE id=OLD.project_id);
    END`)
    const sweep = () => void this.sweep().catch(() => deps.log?.('Could not check the job homes. Will retry.'))
    this.boot = setTimeout(sweep, 15_000)
    this.timer = setInterval(sweep, 3600_000)
    this.boot.unref()
    this.timer.unref()
  }

  close(): void {
    this.closed = true
    clearInterval(this.timer)
    clearTimeout(this.boot)
  }

  touch(row: WorkspaceMeta): void {
    const stat = lstatSync(row.path, { throwIfNoEntry: false })
    this.deps.db.prepare(`INSERT INTO work_stand_in_use VALUES (?, ?, ?, ?)
      ON CONFLICT(workspace) DO UPDATE SET last_used=excluded.last_used`).run(row.id, Date.now(), stat?.dev ?? null, stat?.ino ?? null)
  }

  markChanged(row: WorkspaceMeta, changed: boolean): void {
    if (!this.current(row)) return
    this.deps.db.prepare(changed ? 'INSERT OR IGNORE INTO work_stand_in_changed VALUES (?)'
      : 'DELETE FROM work_stand_in_changed WHERE workspace=?').run(row.id)
  }

  changed(row: WorkspaceMeta): boolean {
    return !!this.deps.db.prepare('SELECT 1 FROM work_stand_in_changed WHERE workspace=?').get(row.id)
  }

  private current(row: WorkspaceMeta): boolean {
    return !this.closed && !!row.home && this.deps.registry.listWorkspaces().some(w =>
      w.id === row.id && w.kind === 'work' && w.home === row.home && w.sector === row.sector && w.path === row.path)
  }

  async retire(row: WorkspaceMeta): Promise<boolean> {
    if (!this.current(row) || foldedHere(this.deps.db, row.id) || hasJobFiles(this.deps.db, row.id)) return false
    // Check synchronously after any network wait. Workspace deletion also
    // closes pending acts and cancels scheduled sends.
    if (this.deps.db.prepare(
      `SELECT 1 FROM sessions WHERE workspace_id=? OR project_id IN (SELECT id FROM projects WHERE workspace_id=?)
       OR (moved_to IS NULL AND json_valid(link_from) AND json_extract(link_from,'$.workspaceId')=?
           AND json_extract(link_from,'$.projectSector')=?) LIMIT 1`
    ).get(row.id, row.id, row.id, row.sector ?? null) || this.hasOpenActs(row.id)) return false
    clearScratch(this.deps, row)
    const key = this.deps.addons?.byName(row.id, 'lifeos')
    this.deps.registry.retireStandIn(row.id)
    if (key) this.deps.addonGrants?.onAddonRemoved(key.id)
    await this.reconcile()
    return true
  }

  async sweep(now = Date.now()): Promise<void> {
    const { db, registry } = this.deps
    for (const row of registry.listWorkspaces()) {
      const sector = row.sector
      if (!row.home || !sector || row.kind !== 'work' || this.closed) continue
      const use = db.prepare('SELECT last_used FROM work_stand_in_use WHERE workspace=?').get(row.id)
      const idle = now - Number(use?.last_used ?? row.createdAt) >= UNUSED_MS
      if (idle && await this.retire(row)) continue
      const account = !builtInSector(sector) && db.prepare('SELECT issuer,owner AS ownerId FROM work_sector_bindings WHERE workspace=? AND sector=?')
        .get(row.id, sector) as { issuer: string; ownerId: string } | undefined
      if (!builtInSector(sector) && !account) continue
      const job = { sector, ...(account ? { sectorOwner: ownerTag(account) } : {}) }
      // A timeout, a denied request or an old box never proves a job went away.
      const home = await this.locate(job).catch(() => undefined)
      if (home === undefined || !this.current(row)) continue
      if (!home || !sameJob(job, home) || home.home !== row.home) await this.retire(row)
    }
  }
}
