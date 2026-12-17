import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { workText, type WorkToolResult } from '@shared/work'
import { COPY_ACROSS_MAX, seatOf } from '@shared/work/files'
import { copiesRoot, draftById, hash, markDirty, releaseCopy, saving, sendDraft, trackCopy, tracked, type Draft } from './jobDrafts'
import type { JobReply } from './jobFolder'
import { JOB_FILES } from './jobLink'
import type { FileDone, FileRef } from '@shared/contract-work-files'
import type { FolderRef } from '@shared/work/files'
import type { Caller, ToolCtx, WorkCtx } from '../modules'
import { bytesSink, farBytes, type FarPiece } from '../office/files/handle'
import { entryOf, freeIn, said, where } from './verbs'
import { makeFile, runOp } from './write'

/**
 * A thread's copy out of a place on another computer of his into a folder of this host only he holds (the workspace's
 * folder), once the grammar allowed it by his switch on that place (`copiesOut`, `FilePlace.copyOut`). Each file's
 * bytes come over the host link a piece at a time through that computer's own read (`work.office.filesRead`, which a
 * host lets another of his ask at Read), never landing anywhere there; here each is made under a free name in the
 * folder, never over anything. One operation, as any change here, so its Result's Undo puts the copies in Trash.
 */
export async function copyFromFar(ctx: ToolCtx, by: Caller, p: { workspaceId: string; op: string; host: string; refs: FileRef[]; to: FolderRef }, method: string): Promise<FileDone> {
  const to = where(ctx, by, p.workspaceId, p.to, method)
  if (to.vm || to.library) throw new Error('A copy from another computer goes into the workspace’s own folder.')
  const far = ctx.peer(p.host)
  return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'copy', refs: { refs: p.refs, to: p.to } }, async () => {
    const made: string[] = []
    const refused: FileDone['refused'] = []
    for (const ref of p.refs) {
      const path = ref.at === 'file' ? ref.path : ''
      const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
      try {
        if (ref.at !== 'file' || ref.host !== p.host) throw new Error('That is no file of that computer.')
        const sink = bytesSink()
        let named = name
        await farBytes(async (piece) => {
          const got = (await far.call('office', 'filesRead', { source: { at: 'file', host: p.host, path }, as: 'bytes', ...piece })) as FarPiece
          named = got.name || named
          return got
        }, sink)
        ctx.signal.throwIfAborted()
        made.push(await makeFile({ roots: [to.root] }, to.path, freeIn(to.path, named), sink.bytes()))
      } catch (err) {
        refused.push({ name, text: err instanceof Error ? err.message : String(err) })
      }
    }
    if (made.length) said(ctx, by, p.workspaceId, [to.path], method)
    const entries = (await Promise.all(made.map((path) => entryOf(ctx, by, p.workspaceId, path, method)))).filter((e) => e !== null)
    return { entries, refused, op: p.op } satisfies FileDone
  })
}

type OpenCopy = {
  row: Draft
  check: () => Promise<void>
  pin: () => () => void
  saved: () => Promise<void>
  save: () => Promise<void>
  close: (discard?: boolean) => void
}
const copies = new WeakMap<WorkCtx['db'], Map<string, OpenCopy>>()

export function clearAbandonedJobCopies(ctx: WorkCtx) {
  const parent = copiesRoot(ctx)
  if (!existsSync(parent) || !lstatSync(parent).isDirectory()) return
  for (const entry of readdirSync(parent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^job-[a-zA-Z0-9]{6}$/.test(entry.name)) continue
    const dir = join(parent, entry.name)
    try {
      for (const file of readdirSync(dir, { withFileTypes: true })) {
        if (!file.isFile()) continue
        const path = join(dir, file.name)
        const disk = realpathSync(path)
        if (copies.get(ctx.db)?.has(disk)) continue
        const row = tracked(ctx, disk)
        if (row) releaseCopy(ctx, row)
        else unlinkSync(path)
      }
      rmdirSync(dir)
    } catch { /* Still open or already removed. */ }
  }
}

/** No lookup by remote name, no offline open and no retry queue. A new
 * open always reads the home. The thread owns only its current canvas item. */
export function openJobCopy(ctx: ToolCtx, home: string, path: string, name: string,
  value?: Record<string, unknown>): WorkToolResult {
  if (typeof value?.data !== 'string' || typeof value.version !== 'string' || !name || /[\\/:\0]/.test(name) ||
      name === '.' || name === '..') throw new Error('The home did not return a file.')
  const bytes = Buffer.from(value.data, 'base64')
  if (bytes.length > COPY_ACROSS_MAX) throw new Error('The file is too large to open here.')
  const pane = ctx.canvas.paneOf(ctx.sessionId)
  const parent = copiesRoot(ctx)
  mkdirSync(parent, { mode: 0o700, recursive: true })
  if (!lstatSync(parent).isDirectory() || relative(realpathSync(ctx.dataDir), realpathSync(parent)) !== relative(ctx.dataDir, parent))
    throw new Error('Check the working copy folder.')
  const dir = mkdtempSync(join(parent, 'job-'))
  const file = join(dir, name)
  const disk = join(realpathSync(dir), name)
  const active = copies.get(ctx.db) ?? new Map<string, OpenCopy>()
  copies.set(ctx.db, active)
  let record: Draft | undefined
  let off: (() => void) | undefined
  let editing = 0
  let closing = false
  function close(discard = false) {
    if (editing) {
      if (discard) throw new Error('Wait for the save to finish.')
      closing = true
      return
    }
    if (record) releaseCopy(ctx, record, discard)
    off?.()
    active.delete(disk)
  }
  writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' })
  try {
    const source = { at: 'file' as const, host: ctx.host, path: disk }
    const item = ctx.canvas.open(pane, seatOf(name), source, name)
    const row: Draft = { id: item.id, workspace: ctx.scope.workspaceId!, thread: ctx.sessionId, home, path, disk,
      confirmed: hash(bytes), version: value.version, dirty: 0 }
    trackCopy(ctx, row)
    record = row
    const present = () => ctx.canvas.forSession(pane).some(i => i.id === item.id)
    let sending = Promise.resolve()
    const save = () => {
      markDirty(ctx, row)
      sending = sendDraft(ctx, row, () => active.has(disk))
      return sending
    }
    const check = async () => {
      if (!present() || !active.has(disk) || realpathSync(file) !== disk) throw new Error('Open the file again.')
      if (row.dirty) throw new Error('This working copy has unsaved changes. Use Save again.')
      const live = { ...ctx, signal: AbortSignal.timeout(30_000) }
      const { result } = await live.peer(home).call('files', JOB_FILES, { tool: 'version', path }) as JobReply
      if (result.structuredContent?.version !== row.version || !active.has(disk)) throw new Error('The file changed. Open it again.')
    }
    const pin = () => {
      if (!present() || !active.has(disk) || realpathSync(file) !== disk) throw new Error('Open the file again.')
      editing++
      return () => { if (--editing === 0 && closing) close() }
    }
    active.set(disk, { row, close, check, pin, saved: () => sending, save })
    off = ctx.canvas.onListChanged?.(owner => { if (owner === pane && !present()) close() })
    const text = bytes.length <= 64 * 1024 && /\.(txt|md|csv|json|log)$/i.test(name) ? bytes.toString('utf8') : undefined
    return { ...workText(`Opened ${name} (${item.id}). Changes save back to the job’s home. Shared changes need the owner’s press.` +
        (text === undefined ? '' : '\n' + text)),
      structuredContent: { item: { id: item.id, kind: item.kind, title: name }, copyOf: { host: home, place: 'job' }, ...(text === undefined ? {} : { text }) } }
  } catch (err) {
    if (record) close()
    else { unlinkSync(disk); rmdirSync(dir) }
    throw err
  }
}

export function jobCopySaved(ctx: WorkCtx, path: string): boolean {
  const active = copies.get(ctx.db)
  if (!active?.size) return false
  const copy = active.get(path)
  if (!copy) return false
  void copy.save().catch(err => ctx.log(`Job file was not saved. ${err instanceof Error ? err.message : err}`))
  return true
}

/** A window can edit an open item locally. This never grants a peer or a
 * remote key the right to borrow the thread's authority. */
export async function jobEditor(ctx: WorkCtx, by: Caller, p: {
  workspaceId: string; ref: { at: string; host?: string; path?: string }; itemId?: string
}, writing = false) {
  if (p.ref.at !== 'file' || p.ref.host !== ctx.host || !p.ref.path) return null
  const copy = copies.get(ctx.db)?.get(p.ref.path)
  if (!copy) return null
  if (!owner(by) || p.workspaceId !== copy.row.workspace ||
      (p.itemId && p.itemId !== copy.row.id)) throw new Error('Open the job on its home to use this file.')
  if (!writing) await copy.check()
  return { path: p.ref.path, saved: copy.saved, finish: writing ? copy.pin() : () => {} }
}

export function dropJobCopies(ctx: Pick<WorkCtx, 'db'>, home?: string, thread?: string) {
  for (const copy of copies.get(ctx.db)?.values() ?? []) {
    if ((!home || copy.row.home === home) && (!thread || copy.row.thread === thread)) copy.close()
  }
}

const owner = (by: Caller) => by.kind === 'local' && !by.peer && !by.sessionId && !by.fromThread

/** Retries belong to the original session. A window may also ask that
 * session for a retry, but cannot change its destination or submit bytes. */
export async function retryJobCopy(ctx: WorkCtx, workspace: string, id: string, by: Caller) {
  const row = draftById(ctx, workspace, id)
  if (!(owner(by) || (by.kind === 'model' && by.sessionId === row.thread)) || !row.dirty)
    throw new Error('Only the original thread can retry this save.')
  const active = copies.get(ctx.db)
  const copy = active?.get(row.disk)
  await (saving(ctx, id) ?? copy?.save() ?? sendDraft(ctx, row, () => false))
}

export function discardJobCopy(ctx: WorkCtx, workspace: string, id: string, by: Caller) {
  if (!owner(by)) throw new Error('Discard this edit in your own window.')
  const row = draftById(ctx, workspace, id)
  const copy = copies.get(ctx.db)?.get(row.disk)
  if (copy) copy.close(true)
  else releaseCopy(ctx, row, true)
  if (ctx.canvas.get(id)) ctx.canvas.close(id)
}
