import { lstatSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { z } from 'zod'
import { FileActSchema, type FileAct } from '@shared/contract-work-files'
import { workText } from '@shared/work'
import type { ToolCtx } from '../modules'
import { BYTES_MAX } from '../office/files/library'
import { admitChange } from './handle'
import { consume, historyBytes, journal } from './jobHistory'
import { digestOf } from './jobDrafts'
import { jobPath, type JobReply } from './jobFolder'
import { saveFile, versionWord } from './save'
import { fileDocName } from 'work-kit/collab-server'
import { modeOf } from '../docs/state'
import { othersOpen } from '../docs/target'

const old = 'This file changed on its home. Open it again before saving.'
const payload = z.discriminatedUnion('tool', [
  z.object({ tool: z.enum(['open', 'version']), path: z.string().min(1).max(4096) }).strict(),
  z.object({ tool: z.literal('save'), path: z.string().min(1).max(4096), version: z.string().max(200),
    data: z.string().max(Math.ceil(BYTES_MAX / 3) * 4),
    /** What the copy held at sends whose answer was lost (`digestOf`). */
    tried: z.array(z.string().max(64)).max(200).optional(),
    /** The proposal this save replaces: its bytes are kept no longer. */
    replaces: z.string().uuid().optional() }).strict(),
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

export function keepChange(ctx: ToolCtx, act: FileAct): JobReply {
  const op = journal(ctx).propose(act)
  return { result: workText(''), held: { ...act, op, jobFolder: 'change' } }
}

export function takeChange(ctx: ToolCtx, root: string, op: string, check: () => void,
  execute: (payload: FileAct) => Promise<JobReply>): Promise<JobReply> {
  return consume(ctx, op, async saved => {
    check()
    if (saved.kind === 'change') return execute(FileActSchema.parse(JSON.parse(saved.spec)))
    if (saved.kind !== 'edit') throw new Error(old)
    const { path, version, shared = true } = JSON.parse(saved.spec)
    const bytes = await historyBytes(ctx, op, saved)
    check()
    return replace(ctx, root, path, version, bytes, check, shared ? 'press' : 'pressPrivate')
  })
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
    if (saved.kind !== 'undo') throw new Error(old)
    const { path, version } = JSON.parse(saved.spec)
    const bytes = await historyBytes(ctx, p.op, saved)
    check()
    changes.get(p.op)
    const done = await replace(ctx, root, path, version, bytes, check, 'undo')
    changes.drop(p.op)
    return done
  }
  if (p.tool !== 'save') throw new Error(old)
  const reply = await replace(ctx, root, p.path, p.version, Buffer.from(p.data, 'base64'), check, 'save', p.tried)
  if (p.replaces) journal(ctx).drop(p.replaces)
  return reply
}

/**
 * Why a save from another computer waits for his press though the file lies where only he can open it: a guest link
 * shows it, Save As carries it to a file others open, or he set the document to take an agent's changes as suggestions.
 * The thread's own computer knows none of these, so its tool wrote straight into the copy.
 */
function asksFirst(ctx: ToolCtx, path: string): { why: string; others: boolean } | null {
  const doc = fileDocName(path)
  if (othersOpen(ctx, { at: 'file', doc, path, source: { at: 'file', host: ctx.host, path } }, null)) return { why: 'Others see what this file says.', others: true }
  return /\.tcdoc$/i.test(path) && modeOf(ctx, doc) === 'suggests' ? { why: 'This document takes an agent’s changes as suggestions.', others: false } : null
}

async function replace(ctx: ToolCtx, root: string, path: string, version: string, data: Buffer, check: () => void,
  how: 'save' | 'press' | 'pressPrivate' | 'undo', tried: readonly string[] = []): Promise<JobReply> {
  if (data.length > BYTES_MAX) throw new Error('This file is too large to save across computers.')
  const workspaceId = ctx.scope.workspaceId!
  const disk = jobPath(root, path)
  const before = await readJobFile(disk)
  check()
  if (jobPath(root, path) !== disk) throw new Error(old)
  // A save may have reached the home before its reply was lost.
  const there = digestOf(disk, before.data)
  if (how === 'save' && there === digestOf(disk, data))
    return { result: { ...workText('The home already has these bytes.'), structuredContent: { version: before.version } } }
  // One of those holds the thread's own earlier words, and nobody's since: the new ones go over it.
  if (how === 'save' && tried.includes(there)) version = before.version
  if (before.version !== version) throw new Error(old)
  const ref = { at: 'file' as const, host: ctx.host, path: disk }
  const asks = asksFirst(ctx, disk)
  const admitted = admitChange(ctx, { kind: 'model', sessionId: ctx.sessionId, caps: [] }, 'edit', { workspaceId, refs: [ref] }, 'work.files.writeBack')
  const verdict = asks ? 'hold' : admitted
  const others = admitted === 'hold' || !!asks?.others
  const name = basename(disk)
  // His card said whether others see the change: one made as his alone never reaches them.
  if (how === 'pressPrivate' && others) throw new Error('Who can open this file changed. Open it again.')
  if (verdict === 'hold') {
    if (how === 'undo') throw new Error(`${admitted === 'hold' ? 'Others can open this file.' : asks!.why} Ask the owner to undo the change.`)
    if (how === 'save') {
      const stored = await journal(ctx).stage(data)
      let op: string
      try {
        check()
        op = stored.publish('edit', path, version, others)
      } catch (err) { stored.cancel(); throw err }
      return { result: workText(''), held: {
        jobFolder: 'edit', verb: 'copy', host: ctx.host, workspaceId, op, digest: before.sha256,
        request: { refs: [ref] }, things: [{ key: path, version, name, shared: others }],
        from: { name: 'Job folder', place: 'job', trail: path.split('/').slice(0, -1) },
        audience: admitted === 'hold' ? 'Others can open this file.' : asks!.why
      } }
    }
    // (A document set since to take an agent's changes at once keeps a press made on a private card.)
  } else if (how === 'press') throw new Error('Who can open this file changed. Open it again.')
  const stored = how === 'save' ? await journal(ctx).stage(before.data) : null
  try {
    check()
    if (jobPath(root, path) !== disk) throw new Error(old)
    const wrote = await saveFile({ roots: [root] }, disk, disk, data, version)
    if ('conflict' in wrote) throw new Error(old)
    check()
    if (jobPath(root, path) !== disk) throw new Error(old)
    const verb = how === 'undo' ? 'Restored' : 'Saved'
    const op = stored?.publish('undo', path, wrote.version)
    return { result: { ...workText(`${verb} ${path}.`), structuredContent: { version: wrote.version, ...(op ? { undo: { op: 'edit:' + op } } : {}) } } }
  } catch (err) { stored?.cancel(); throw err }
}
