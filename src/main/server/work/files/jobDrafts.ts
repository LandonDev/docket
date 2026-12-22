import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { COPY_ACROSS_MAX } from '@shared/work/files'
import { jobName } from '../../jobAuthority'
import type { ToolCtx, WorkCtx } from '../modules'
import { JOB_FILES } from './jobLink'
import { jobResult } from './jobTools'
import type { JobReply } from './jobFolder'
import { readWhole } from './save'
import { outboxHostOf } from '../outbox/ctx'
import { readEntry, readZip } from '../sheets/patch/zip'

// Track each open version before handing it to the canvas. A crash between
// the editor's rename and fileWritten must not turn a draft into a clean copy.
export interface Draft {
  id: string
  workspace: string
  thread: string
  home: string
  path: string
  disk: string
  version: string
  confirmed: string
  dirty: number
  /** The held item a proposal of this copy waits as, while this host runs. */
  held?: string
}

/** What a send came to: the job's own file holds the copy, or a shared file's change waits for his press. */
export type Sent = 'home' | 'held'

/** A send that did not land. `away`: the home did not answer, so it is sent again once it does; else the home said no. */
export class NotSent extends Error {
  constructor(words: string, readonly why: string, readonly away: boolean) {
    super(words)
  }
}

export const copiesRoot = (ctx: WorkCtx) => join(ctx.dataDir, 'work-job-open')
export const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
/**
 * What a copy holds, as one word. A `.tcdoc` is judged by its entries and not by its bytes: the service writes the zip
 * again, with new times, for the same text, and cuts a version into it before an edit or for a suggestion alone.
 * Neither is a change to send; the versions go along with the next edit that is.
 */
export function digestOf(path: string, bytes: Buffer): string {
  if (!/\.tcdoc$/i.test(path)) return hash(bytes)
  try {
    const zip = readZip(new Uint8Array(bytes))
    const all = createHash('sha256')
    for (const entry of zip.entries.filter(e => !e.name.startsWith('versions/')).sort((a, b) => (a.name < b.name ? -1 : 1)))
      all.update(entry.name).update('\0').update(hash(Buffer.from(readEntry(zip, entry.name))))
    return all.digest('hex')
  } catch {
    return hash(bytes)
  }
}
const flights = new WeakMap<WorkCtx['db'], Map<string, Promise<Sent>>>()
const missing = 'This working copy is no longer available.'

function drafts(ctx: WorkCtx) {
  const db = ctx.db
  db.exec(`CREATE TABLE IF NOT EXISTS work_job_open (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, thread TEXT NOT NULL, home TEXT NOT NULL,
    path TEXT NOT NULL, disk TEXT UNIQUE NOT NULL, version TEXT NOT NULL, confirmed TEXT NOT NULL, dirty INTEGER NOT NULL
  )`)
  return db
}
export function trackCopy(ctx: WorkCtx, row: Draft) {
  drafts(ctx).prepare('INSERT INTO work_job_open VALUES (?,?,?,?,?,?,?,?,?)')
    .run(row.id, row.workspace, row.thread, row.home, row.path, row.disk, row.version, row.confirmed, row.dirty)
}
export function tracked(ctx: WorkCtx, disk: string) {
  return drafts(ctx).prepare('SELECT * FROM work_job_open WHERE disk=?').get(disk) as Draft | undefined
}
export function draftById(ctx: WorkCtx, workspace: string, id: string) {
  const row = drafts(ctx).prepare('SELECT * FROM work_job_open WHERE id=? AND workspace=?').get(id, workspace) as Draft | undefined
  if (!row) throw new Error(missing)
  return row
}

function verify(ctx: WorkCtx, disk: string) {
  const parent = dirname(disk)
  if (dirname(parent) !== join(realpathSync(ctx.dataDir), 'work-job-open') ||
      !/^job-[a-zA-Z0-9]{6}$/.test(basename(parent)) || realpathSync(disk) !== disk) throw new Error(missing)
  const stat = lstatSync(disk)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > COPY_ACROSS_MAX) throw new Error(missing)
  return stat
}

export function markDirty(ctx: WorkCtx, row: Draft) {
  ctx.db.prepare('UPDATE work_job_open SET dirty=1 WHERE id=?').run(row.id)
  row.dirty = 1
}

// A network failure, close, archive or restart may remove a confirmed copy
// only. If we cannot verify the bytes, leave them alone.
export function releaseCopy(ctx: WorkCtx, row: Draft, discard = false) {
  if (flights.get(ctx.db)?.has(row.id)) {
    if (discard) throw new Error('Wait for this save to finish before discarding it.')
    return
  }
  if (existsSync(row.disk)) {
    try {
      verify(ctx, row.disk)
      if (!discard && digestOf(row.disk, readFileSync(row.disk)) !== row.confirmed) return markDirty(ctx, row)
      unlinkSync(row.disk)
      try { rmdirSync(dirname(row.disk)) } catch { /* The editor left a side file. */ }
    } catch (err) {
      if (discard) throw err
      return markDirty(ctx, row)
    }
  }
  ctx.db.prepare('DELETE FROM work_job_open WHERE id=?').run(row.id)
}

export function unsent(ctx: ToolCtx, home: string) {
  const rows = drafts(ctx).prepare('SELECT id,path FROM work_job_open WHERE workspace=? AND thread=? AND home=? AND dirty=1')
    .all(ctx.scope.workspaceId!, ctx.sessionId, home)
  return rows.map(row => ({
    file: row.path, status: `Not saved to ${jobName(ctx.db, home)}`,
    action: 'Save again', tool: 'files_open', args: { place: 'job', saveAgain: row.id }
  }))
}

/** Every copy that holds an edit its home does not, whichever thread's that still runs: no other may send it. */
export const waitingDrafts = (ctx: WorkCtx) =>
  drafts(ctx).prepare('SELECT d.* FROM work_job_open d JOIN sessions s ON s.id=d.thread WHERE d.dirty=1 AND s.archived=0').all() as unknown as Draft[]

/** A newer proposal holds all an older one of the same copy did, so the older card goes: two would be one change asked twice. */
async function supersede(ctx: WorkCtx, id: string) {
  const outbox = outboxHostOf(ctx)?.outbox
  if (outbox?.itemNow({ at: 'host', id })?.state !== 'held') return
  await outbox.discard({ at: 'host', id }, 'host', { reason: 'A newer save of this file takes its place.', quiet: () => true })
    .catch(err => ctx.log(`Job file: an older proposal stayed. ${err instanceof Error ? err.message : err}`))
}

export function sendDraft(ctx: WorkCtx, row: Draft, isOpen: () => boolean): Promise<Sent> {
  const active = flights.get(ctx.db) ?? new Map<string, Promise<Sent>>()
  flights.set(ctx.db, active)
  const run = async (): Promise<Sent> => {
    const scope = ctx.scopeOf(row.thread)
    if (!scope || scope.workspaceId !== row.workspace) throw new Error(missing)
    verify(ctx, row.disk)
    const { data } = await readWhole(row.disk, COPY_ACROSS_MAX)
    verify(ctx, row.disk)
    const holds = digestOf(row.disk, data)
    // The home has (or holds for his press) what this copy says: nothing to send twice.
    if (holds === row.confirmed) {
      settle()
      return row.held ? 'held' : 'home'
    }
    const live: ToolCtx = { ...ctx, scope, sessionId: row.thread, signal: AbortSignal.timeout(30_000) }
    const reply = await live.peer(row.home).call('files', JOB_FILES, {
      tool: 'save', path: row.path, version: row.version, data: data.toString('base64')
    }).catch(err => { throw Object.assign(err instanceof Error ? err : new Error(String(err)), { away: true }) }) as JobReply
    const result = jobResult(live, row.home, reply)
    const next = result.structuredContent?.version
    // A shared proposal counts as delivered once the home holds its bytes
    // and the stand-in recorded its press-only item.
    if (result.isError || (!reply.held && typeof next !== 'string'))
      throw new Error(result.content.find(c => c.type === 'text')?.text ?? missing)
    if (typeof next === 'string') row.version = next
    row.confirmed = holds
    settle()
    const older = row.held
    row.held = reply.held ? String(result.structuredContent?.held) : undefined
    if (older) await supersede(ctx, older)
    return row.held ? 'held' : 'home'
  }
  const settle = () => {
    row.dirty = active.get(row.id) === sent ? 0 : 1
    ctx.db.prepare('UPDATE work_job_open SET version=?,confirmed=?,dirty=? WHERE id=?')
      .run(row.version, row.confirmed, row.dirty, row.id)
  }
  const previous = active.get(row.id)
  const sent: Promise<Sent> = Promise.resolve(previous).catch(() => {}).then(run).catch(err => {
    const why = err instanceof Error ? err.message : ''
    throw new NotSent(`Not saved to ${jobName(ctx.db, row.home)}. Save again. ${why}`, why, !!(err as { away?: boolean })?.away)
  }).finally(() => {
    if (active.get(row.id) !== sent) return
    active.delete(row.id)
    if (!isOpen()) releaseCopy(ctx, row)
  })
  active.set(row.id, sent)
  return sent
}

export function saving(ctx: WorkCtx, id: string) {
  return flights.get(ctx.db)?.get(id)
}
