import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { workText, type WorkToolResult } from '@shared/work'
import { COPY_ACROSS_MAX, seatOf } from '@shared/work/files'
import { jobResult } from './jobTools'
import type { JobReply } from './jobFolder'
import { JOB_FILES } from './jobLink'
import { readWhole } from './save'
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
  home: string
  workspaceId: string
  itemId: string
  check: () => Promise<void>
  saved: () => Promise<void>
  save: () => Promise<void>
  close: () => void
}
const copies = new WeakMap<WorkCtx['db'], Map<string, OpenCopy>>()

// Library copies live in a bridge attachment root. Job files must never be
// readable there by a remote key. No path survives as an offline source.
const copiesRoot = (ctx: WorkCtx) => join(ctx.dataDir, 'work-job-open')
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
        if (!copies.get(ctx.db)?.has(realpathSync(path))) unlinkSync(path)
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
  let version = value.version
  let last = Promise.resolve()
  let sending = last
  let off: (() => void) | undefined
  function close() {
    off?.()
    active.delete(disk)
    try {
      if (realpathSync(dir) !== dirname(disk)) return
      unlinkSync(file)
      rmdirSync(dir)
    } catch { /* Canvas cleanup may already have removed it. */ }
  }
  try {
    writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' })
    const source = { at: 'file' as const, host: ctx.host, path: disk }
    const item = ctx.canvas.open(pane, seatOf(name), source, name)
    const present = () => ctx.canvas.forSession(pane).some(i => i.id === item.id)
    const save = async () => {
      if (!present() || !active.has(disk)) return
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.nlink !== 1 || realpathSync(file) !== disk) throw new Error('The working copy moved.')
      const { data } = await readWhole(file, COPY_ACROSS_MAX)
      const current = ctx.scopeOf(ctx.sessionId)
      if (!current || current.workspaceId !== ctx.scope.workspaceId || !active.has(disk)) return
      const live: ToolCtx = { ...ctx, scope: current, signal: AbortSignal.timeout(30_000) }
      const reply = await live.peer(home).call('files', JOB_FILES, { tool: 'save', path, version, data: data.toString('base64') }) as JobReply
      const result = jobResult(live, home, reply)
      if (result.isError) throw new Error('The home refused the change.')
      const next = result.structuredContent?.version
      if (typeof next === 'string') version = next
    }
    const check = async () => {
      if (!present() || !active.has(disk) || realpathSync(file) !== disk) throw new Error('Open the file again.')
      const live = { ...ctx, signal: AbortSignal.timeout(30_000) }
      const { result } = await live.peer(home).call('files', JOB_FILES, { tool: 'version', path }) as JobReply
      if (result.structuredContent?.version !== version || !active.has(disk)) throw new Error('The file changed. Open it again.')
    }
    active.set(disk, { home, close, workspaceId: ctx.scope.workspaceId!, itemId: item.id, check, saved: () => sending, save: () => {
      const sent = last.then(save)
      sending = sent
      last = sent.catch(() => {})
      return sent
    } })
    off = ctx.canvas.onListChanged?.(owner => { if (owner === pane && !present()) void last.finally(close) })
    const text = bytes.length <= 64 * 1024 && /\.(txt|md|csv|json|log)$/i.test(name) ? bytes.toString('utf8') : undefined
    return { ...workText(`Opened ${name} (${item.id}). Changes save back to the job’s home. Shared changes need the owner’s press.` +
        (text === undefined ? '' : '\n' + text)),
      structuredContent: { item: { id: item.id, kind: item.kind, title: name }, copyOf: { host: home, place: 'job' }, ...(text === undefined ? {} : { text }) } }
  } catch (err) { close(); throw err }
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
}) {
  if (p.ref.at !== 'file' || p.ref.host !== ctx.host || !p.ref.path) return null
  const copy = copies.get(ctx.db)?.get(p.ref.path)
  if (!copy) return null
  if (by.kind !== 'local' || by.peer || by.sessionId || p.workspaceId !== copy.workspaceId ||
      (p.itemId && p.itemId !== copy.itemId)) throw new Error('Open the job on its home to use this file.')
  await copy.check()
  return { path: p.ref.path, saved: copy.saved }
}

export function dropJobCopies(ctx: Pick<WorkCtx, 'db'>, home?: string) {
  for (const copy of copies.get(ctx.db)?.values() ?? []) if (!home || copy.home === home) copy.close()
}
