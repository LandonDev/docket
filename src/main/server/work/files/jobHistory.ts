import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { workText } from '@shared/work'
import type { ToolCtx, WorkCtx } from '../modules'
import type { JobReply } from './jobFolder'

type Stored = { kind: string; spec: string }
const expired = 'This change is no longer available. Check the file on its home.'
export const JOB_HISTORY_BYTES = 512 * 1024 * 1024
type Disk = Pick<WorkCtx, 'dataDir' | 'db'>
const rootOf = (ctx: Disk) => join(ctx.dataDir, 'work-job-history')
const historyId = /^[0-9a-f-]{36}$/
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function diskOf(ctx: Disk, id: string): string {
  const dir = rootOf(ctx)
  if (!historyId.test(id) || !lstatSync(dir).isDirectory() ||
      realpathSync(dir) !== join(realpathSync(ctx.dataDir), 'work-job-history')) throw new Error(expired)
  return join(dir, id)
}

function ensure(ctx: Disk) {
  ctx.db.exec(`CREATE TABLE IF NOT EXISTS work_job_file_changes (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    thread TEXT NOT NULL, kind TEXT NOT NULL, spec TEXT NOT NULL, created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS work_job_history ON work_job_file_changes(workspace, created)`)
  const old = ctx.db.prepare('DELETE FROM work_job_file_changes WHERE created < ? RETURNING id,kind').all(Date.now() - 30 * 86400_000)
  for (const row of old) if (row.kind !== 'change' && existsSync(rootOf(ctx)))
    rmSync(diskOf(ctx, String(row.id)), { force: true })
}

// Work restarts after a crash or a workspace deletion can leave a file with no index row.
export function sweepHistory(ctx: WorkCtx) {
  const root = rootOf(ctx)
  if (!existsSync(root) || !lstatSync(root).isDirectory()) return
  ensure(ctx)
  const find = ctx.db.prepare('SELECT 1 FROM work_job_file_changes WHERE id=?')
  for (const name of readdirSync(root)) {
    if (historyId.test(name) && !find.get(name)) rmSync(diskOf(ctx, name), { force: true })
  }
}

export async function historyBytes(ctx: WorkCtx, id: string, row: Stored): Promise<Buffer> {
  const path = diskOf(ctx, id)
  const { size, sha256 } = JSON.parse(row.spec)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size !== size) throw new Error(expired)
  const data = await readFile(path)
  if (digest(data) !== sha256) throw new Error(expired)
  return data
}

// Two saves on the same host can overlap while the first writes to disk.
// Reserve space before the first await, including before a private file changes.
const reservations = new WeakMap<ToolCtx['db'], Map<string, number>>()

export function journal(ctx: Disk & { sessionId: string; scope: { workspaceId: string | null } }, cap = JOB_HISTORY_BYTES) {
  const { db, sessionId } = ctx
  const workspace = ctx.scope.workspaceId!
  ensure(ctx)
  const pending = () => Number(db.prepare(`SELECT coalesce(sum(json_extract(spec,'$.size')),0) AS bytes
    FROM work_job_file_changes WHERE workspace=? AND kind='edit'`).get(workspace)!.bytes)
  const insert = (id: string, kind: string, spec: unknown) =>
    db.prepare('INSERT INTO work_job_file_changes(id,workspace,thread,kind,spec,created) VALUES (?,?,?,?,?,?)')
      .run(id, workspace, sessionId, kind, JSON.stringify(spec), Date.now())
  const remove = (id: string) => {
    rmSync(diskOf(ctx, id), { force: true })
    db.prepare('DELETE FROM work_job_file_changes WHERE id=? AND workspace=?').run(id, workspace)
  }
  return {
    propose(spec: unknown) {
      const id = randomUUID()
      insert(id, 'change', spec)
      return id
    },
    // Reserve the bytes before replacing a private file. A failed write or
    // conflict leaves the previous Undo intact. Publish only a confirmed version.
    async stage(bytes: Buffer) {
      if (bytes.length > cap) throw new Error('This edit exceeds the job’s file history limit.')
      const id = randomUUID()
      mkdirSync(rootOf(ctx), { recursive: true, mode: 0o700 })
      const disk = diskOf(ctx, id)
      const reserved = reservations.get(db) ?? new Map<string, number>()
      reservations.set(db, reserved)
      const held = reserved.get(workspace) ?? 0
      if (pending() + held + bytes.length > cap)
        throw new Error('File changes waiting for approval or still saving need this space. Finish them before saving again.')
      reserved.set(workspace, held + bytes.length)
      const release = () => {
        const remaining = reserved.get(workspace)! - bytes.length
        if (remaining) reserved.set(workspace, remaining)
        else reserved.delete(workspace)
      }
      const cancel = () => {
        release()
        rmSync(diskOf(ctx, id), { force: true })
      }
      try {
        await writeFile(disk, bytes, { flag: 'wx', mode: 0o600 })
      } catch (error) {
        cancel()
        throw error
      }
      const sha256 = digest(bytes)
      return {
        cancel,
        publish(kind: 'undo' | 'edit', path: string, version: string, shared = true) {
          // Use insertion order to break ties between saves in the same millisecond.
          const rows = db.prepare(`SELECT id,thread,json_extract(spec,'$.path') AS path,json_extract(spec,'$.size') AS size
            FROM work_job_file_changes WHERE workspace=? AND kind='undo' ORDER BY created DESC,rowid DESC`).all(workspace)
          let total = pending() + bytes.length
          for (const row of rows) {
            if (row.thread === sessionId && row.path === path) remove(String(row.id))
            else if ((total += Number(row.size)) > cap) remove(String(row.id))
          }
          insert(id, kind, { path, version, sha256, size: bytes.length, ...(shared ? {} : { shared }) })
          release()
          return id
        }
      }
    },
    get(id: string) {
      const row = db.prepare('SELECT kind,spec FROM work_job_file_changes WHERE id=? AND workspace=? AND thread=?')
        .get(id, workspace, sessionId) as Stored | undefined
      if (!row) throw new Error(expired)
      return row
    },
    drop(id: string) {
      if (db.prepare('SELECT 1 FROM work_job_file_changes WHERE id=? AND workspace=? AND thread=?').get(id, workspace, sessionId))
        remove(id)
    }
  }
}

const running = new WeakMap<ToolCtx['db'], Map<string, Promise<JobReply>>>()

/** Consume a proposal before the first await. A matching duplicate joins the
 * same press or reads its receipt. A crash before the receipt cannot replay
 * the operation. The owner must check the file in that case. */
export function consume(ctx: ToolCtx, op: string, execute: (saved: Stored) => Promise<JobReply>): Promise<JobReply> {
  const { db, sessionId } = ctx
  const ids = [op, ctx.scope.workspaceId!, sessionId] as const
  const key = JSON.stringify(ids)
  const active = running.get(db) ?? new Map<string, Promise<JobReply>>()
  running.set(db, active)
  const wait = active.get(key)
  if (wait) return wait
  journal(ctx)
  db.exec(`CREATE TABLE IF NOT EXISTS work_job_file_receipts (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    thread TEXT NOT NULL, reply TEXT NOT NULL, created INTEGER NOT NULL
  )`)
  db.prepare('DELETE FROM work_job_file_receipts WHERE created < ?').run(Date.now() - 86400_000)
  const receipt = db.prepare('SELECT reply FROM work_job_file_receipts WHERE id=? AND workspace=? AND thread=?').get(...ids)
  if (receipt) return Promise.resolve(JSON.parse(String(receipt.reply)))
  const saved = db.prepare(`DELETE FROM work_job_file_changes WHERE id=? AND workspace=? AND thread=?
    AND kind IN ('change','edit') RETURNING kind,spec`).get(...ids) as Stored | undefined
  if (!saved) throw new Error('This approval is no longer available. Check the file on its home.')
  const pressed = Promise.resolve().then(() => execute(saved)).catch(err => ({
    result: { ...workText(err instanceof Error ? err.message : 'The change failed.'), isError: true }
  })).then(answer => {
    db.prepare('INSERT INTO work_job_file_receipts VALUES (?,?,?,?,?)').run(...ids, JSON.stringify(answer), Date.now())
    return answer
  }).finally(() => {
    active.delete(key)
    if (saved.kind === 'edit') rmSync(diskOf(ctx, op), { force: true })
  })
  active.set(key, pressed)
  return pressed
}
