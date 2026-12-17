import { lstatSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { z } from 'zod'
import { FileActSchema, type FileAct } from '@shared/contract-work-files'
import { workText } from '@shared/work'
import type { ToolCtx } from '../modules'
import { BYTES_MAX } from '../office/files/library'
import { admitChange } from './handle'
import { jobPath, type JobReply } from './jobFolder'
import { saveFile, versionWord } from './save'

const old = 'This file changed on its home. Open it again before saving.'
const payload = z.discriminatedUnion('tool', [
  z.object({ tool: z.enum(['open', 'version']), path: z.string().min(1).max(4096) }).strict(),
  z.object({ tool: z.literal('save'), path: z.string().min(1).max(4096), version: z.string().max(200),
    data: z.string().max(Math.ceil(BYTES_MAX / 3) * 4) }).strict(),
  z.object({ tool: z.literal('undoEdit'), op: z.string().uuid() }).strict()
])

// Bind the read to the file that passed jobPath, even if a parent is
// replaced while the disk is opening. Never read through a second pathname.
async function readJobFile(path: string) {
  const before = lstatSync(path)
  if (!before.isFile() || before.nlink !== 1) throw new Error(old)
  if (before.size > BYTES_MAX) throw new Error('This file is too large to open across computers.')
  const file = await open(path, 'r')
  try {
    const check = async () => {
      const stat = await file.stat()
      if (stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size ||
          stat.ctimeMs !== before.ctimeMs || stat.nlink !== 1) throw new Error(old)
    }
    await check()
    const data = Buffer.alloc(before.size)
    let got = 0
    while (got < data.length) {
      const { bytesRead } = await file.read(data, got, data.length - got, got)
      if (!bytesRead) throw new Error(old)
      got += bytesRead
    }
    await check()
    const sha256 = createHash('sha256').update(data).digest('hex')
    return { data, sha256, version: versionWord({ size: data.length, mtimeMs: before.mtimeMs, sha256 }) }
  } finally { await file.close() }
}

// Only the home holds the previous bytes for Undo or the proposed bytes
// awaiting a press. Never send either in the outbox or a folder listing.
function journal(ctx: ToolCtx) {
  const db = ctx.db
  db.exec(`CREATE TABLE IF NOT EXISTS work_job_file_changes (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    thread TEXT NOT NULL, kind TEXT NOT NULL, spec TEXT NOT NULL, bytes BLOB, created INTEGER NOT NULL
  )`)
  db.prepare('DELETE FROM work_job_file_changes WHERE created < ?').run(Date.now() - 30 * 86400_000)
  return {
    put(kind: string, spec: unknown, bytes?: Buffer) {
      const op = randomUUID()
      db.prepare('INSERT INTO work_job_file_changes VALUES (?,?,?,?,?,?,?)')
        .run(op, ctx.scope.workspaceId!, ctx.sessionId, kind, JSON.stringify(spec), bytes ?? null, Date.now())
      return op
    },
    get(id: string) {
      const row = db.prepare('SELECT kind,spec,bytes FROM work_job_file_changes WHERE id=? AND workspace=? AND thread=?')
        .get(id, ctx.scope.workspaceId!, ctx.sessionId) as { kind: string; spec: string; bytes?: Uint8Array } | undefined
      if (!row) throw new Error('This change is no longer available to this thread.')
      return row
    },
    drop(id: string) { db.prepare('DELETE FROM work_job_file_changes WHERE id=? AND thread=?').run(id, ctx.sessionId) }
  }
}

export function keepChange(ctx: ToolCtx, act: FileAct): JobReply {
  const op = journal(ctx).put('change', act)
  return { result: workText(''), held: { ...act, op, jobFolder: 'change' } }
}

export async function takeChange(ctx: ToolCtx, root: string, op: string, check: () => void): Promise<JobReply | { payload: FileAct }> {
  const changes = journal(ctx)
  const saved = changes.get(op)
  if (saved.kind === 'change') return { payload: FileActSchema.parse(JSON.parse(saved.spec)) }
  if (saved.kind !== 'edit' || !saved.bytes) throw new Error(old)
  const { path, version } = JSON.parse(saved.spec)
  const done = await replace(ctx, root, path, version, Buffer.from(saved.bytes), check, 'press')
  changes.drop(op)
  return done
}

export async function jobBytes(ctx: ToolCtx, root: string, request: unknown, check: () => void): Promise<JobReply> {
  const p = payload.parse(request)
  if (p.tool === 'open' || p.tool === 'version') {
    const path = jobPath(root, p.path)
    const { data, version } = await readJobFile(path)
    check()
    if (jobPath(root, p.path) !== path) throw new Error(old)
    if (p.tool === 'version') return { result: { ...workText(''), structuredContent: { version } } }
    return { result: { ...workText(''), structuredContent: { data: data.toString('base64'), version } } }
  }
  if (p.tool === 'undoEdit') {
    const changes = journal(ctx)
    const saved = changes.get(p.op)
    if (saved.kind !== 'undo' || !saved.bytes) throw new Error(old)
    const { path, version } = JSON.parse(saved.spec)
    const done = await replace(ctx, root, path, version, Buffer.from(saved.bytes), check, 'undo')
    changes.drop(p.op)
    return done
  }
  if (p.tool !== 'save') throw new Error(old)
  return replace(ctx, root, p.path, p.version, Buffer.from(p.data, 'base64'), check, 'save')
}

async function replace(ctx: ToolCtx, root: string, path: string, version: string, data: Buffer, check: () => void,
  how: 'save' | 'press' | 'undo'): Promise<JobReply> {
  if (data.length > BYTES_MAX) throw new Error('This file is too large to save across computers.')
  const workspaceId = ctx.scope.workspaceId!
  const disk = jobPath(root, path)
  const before = await readJobFile(disk)
  check()
  if (jobPath(root, path) !== disk || before.version !== version) throw new Error(old)
  const ref = { at: 'file' as const, host: ctx.host, path: disk }
  const verdict = admitChange(ctx, { kind: 'model', sessionId: ctx.sessionId, caps: [] }, 'edit', { workspaceId, refs: [ref] }, 'work.files.writeBack')
  const name = basename(disk)
  if (verdict === 'hold') {
    if (how === 'undo') throw new Error('Others can open this file. Ask the owner to undo the change.')
    if (how === 'save') {
      const op = journal(ctx).put('edit', { path, version }, data)
      return { result: workText(''), held: {
        jobFolder: 'edit', verb: 'copy', host: ctx.host, workspaceId, op, digest: before.sha256,
        request: { refs: [ref] }, things: [{ key: path, version, name, shared: true }],
        from: { name: 'Job folder', place: 'job', trail: path.split('/').slice(0, -1) },
        audience: 'Others can open this file.'
      } }
    }
  } else if (how === 'press') throw new Error('Who can open this file changed. Open it again.')
  const wrote = await saveFile({ roots: [root] }, disk, disk, data, version)
  if ('conflict' in wrote) throw new Error(old)
  const verb = how === 'undo' ? 'Restored' : 'Saved'
  const op = how === 'save' ? journal(ctx).put('undo', { path, version: wrote.version }, before.data) : null
  return { result: { ...workText(`${verb} ${path}.`), structuredContent: { version: wrote.version, ...(op ? { undo: { op: 'edit:' + op } } : {}) } } }
}
