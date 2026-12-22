import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileDocName } from 'work-kit/collab-server'
import { workText, type WorkToolResult } from '@shared/work'
import { COPY_ACROSS_MAX, seatOf } from '@shared/work/files'
import { jobName } from '../../jobAuthority'
import { copiesRoot, digestOf, draftById, markDirty, NotSent, releaseCopy, saving, sendDraft, trackCopy, tracked, trackedDisks, waitingDrafts, type Draft, type Sent } from './jobDrafts'
import type { JobReply } from './jobFolder'
import { JOB_FILES } from './jobLink'
import type { FileDone, FileRef } from '@shared/contract-work-files'
import type { FolderRef } from '@shared/work/files'
import type { Caller, ToolCtx, WorkCtx } from '../modules'
import { bytesSink, farBytes, type FarPiece } from '../office/files/handle'
import { entryOf, freeIn, said, where } from './verbs'
import { makeFile, runOp } from './write'
import { canonicalPath } from '../service/ctx'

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
  saved: () => Promise<unknown>
  save: () => Promise<Sent>
  /** sends it once the service has been quiet a while: one send for the several writes an edit is */
  later: () => void
  close: (discard?: boolean) => void
}
const copies = new WeakMap<WorkCtx['db'], Map<string, OpenCopy>>()
const activeOf = (ctx: WorkCtx): Map<string, OpenCopy> => {
  let active = copies.get(ctx.db)
  if (!active) copies.set(ctx.db, (active = new Map()))
  return active
}
/** How long the service's writes of a document or sheet rest before its copy goes home by itself. */
export const jobCopyTiming = { quiet: 3_000 }
/** Copies whose home said no (it changed there, others' file): sent again by a new edit or by Save again, never by themselves. */
const refused = new WeakMap<WorkCtx['db'], Set<string>>()
const refusedOf = (ctx: WorkCtx): Set<string> => {
  let ids = refused.get(ctx.db)
  if (!ids) refused.set(ctx.db, (ids = new Set()))
  return ids
}

/** Sends the copy as it lies, and keeps whether the home said no. */
function send(ctx: WorkCtx, row: Draft, isOpen: () => boolean): Promise<Sent> {
  refusedOf(ctx).delete(row.id)
  const sending = sendDraft(ctx, row, isOpen)
  sending.catch(err => { if (!(err instanceof NotSent && err.away)) refusedOf(ctx).add(row.id) })
  return sending
}

/** Follows a tracked copy whose item is open: its sends, its editor and its end with the item. */
function follow(ctx: WorkCtx, row: Draft): OpenCopy {
  const active = activeOf(ctx)
  const { disk } = row
  const pane = ctx.canvas.get(row.id)!.sessionId
  const present = () => ctx.canvas.forSession(pane).some(i => i.id === row.id)
  let sending: Promise<unknown> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  let editing = 0
  let closing = false
  const close = (discard = false) => {
    if (editing) {
      if (discard) throw new Error('Wait for the save to finish.')
      closing = true
      return
    }
    clearTimeout(timer)
    releaseCopy(ctx, row, discard)
    off?.()
    active.delete(disk)
  }
  const save = () => {
    clearTimeout(timer)
    markDirty(ctx, row)
    const sent = send(ctx, row, () => active.has(disk))
    sending = sent
    return sent
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void save().catch(err => notSaved(ctx, err)), jobCopyTiming.quiet)
    timer.unref?.()
  }
  const check = async () => {
    if (!present() || !active.has(disk) || realpathSync(disk) !== disk) throw new Error('Open the file again.')
    if (row.dirty) throw new Error('This working copy has unsaved changes. Use Save again.')
    const scope = ctx.scopeOf(row.thread, { workspaceId: row.workspace })
    if (!scope) throw new Error('Open the file again.')
    const live: ToolCtx = { ...ctx, scope, sessionId: row.thread, signal: AbortSignal.timeout(30_000) }
    const { result } = await live.peer(row.home).call('files', JOB_FILES, { tool: 'version', path: row.path }) as JobReply
    if (result.structuredContent?.version !== row.version || !active.has(disk)) throw new Error('The file changed. Open it again.')
  }
  const pin = () => {
    if (!present() || !active.has(disk) || realpathSync(disk) !== disk) throw new Error('Open the file again.')
    editing++
    return () => { if (--editing === 0 && closing) close() }
  }
  const copy: OpenCopy = { row, close, check, pin, saved: () => sending, save, later }
  active.set(disk, copy)
  const off = ctx.canvas.onListChanged?.(owner => { if (owner === pane && !present()) close() })
  return copy
}

const notSaved = (ctx: WorkCtx, err: unknown) => ctx.log(`Job file was not saved. ${err instanceof Error ? err.message : err}`)

/** Whether a path lies where working copies of job files do. */
export function isJobCopy(ctx: WorkCtx, path: string): boolean {
  const dir = dirname(dirname(path))
  return basename(dir) === basename(copiesRoot(ctx)) && canonicalPath(dir) === canonicalPath(copiesRoot(ctx))
}
/** A copy's document as the service names it: by the disk's own spelling of its path. */
const docNameOf = (disk: string): string => fileDocName(canonicalPath(disk))

/**
 * The copy at a path, followed again when a lost home had ended that while its item stayed open with an edit in it:
 * the next write there, or the home's return, takes it up where it was.
 */
function copyAt(ctx: WorkCtx, path: string): OpenCopy | Draft | undefined {
  const active = copies.get(ctx.db)?.get(path)
  if (active) return active
  // The service names a file by the disk's own spelling, which on Windows and a Mac may not be the row's.
  const disk = isJobCopy(ctx, path) && (tracked(ctx, path) ? path : trackedDisks(ctx).find(d => canonicalPath(d) === path))
  if (!disk) return
  if (disk !== path) return copyAt(ctx, disk)
  const row = tracked(ctx, disk)!
  return ctx.canvas.get(row.id)?.state === 'open' ? follow(ctx, row) : row
}
const saveCopyNow = (ctx: WorkCtx, copy: OpenCopy | Draft): Promise<Sent> =>
  'save' in copy ? copy.save() : send(ctx, copy, () => false)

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

/** No lookup by remote name and no offline open. A new open always reads the
 * home. The thread owns only its current canvas item. */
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
  const disk = join(realpathSync(dir), name)
  let copy: OpenCopy | undefined
  writeFileSync(disk, bytes, { mode: 0o600, flag: 'wx' })
  try {
    const source = { at: 'file' as const, host: ctx.host, path: disk }
    const item = ctx.canvas.open(pane, seatOf(name), source, name)
    const row: Draft = { id: item.id, workspace: ctx.scope.workspaceId!, thread: ctx.sessionId, home, path, disk,
      confirmed: digestOf(disk, bytes), version: value.version, dirty: 0 }
    trackCopy(ctx, row)
    copy = follow(ctx, row)
    const text = bytes.length <= 64 * 1024 && /\.(txt|md|csv|json|log)$/i.test(name) ? bytes.toString('utf8') : undefined
    return { ...workText(`Opened ${name} (${item.id}). Changes save back to the job’s home. Shared changes need the owner’s press.` +
        (text === undefined ? '' : '\n' + text)),
      structuredContent: { item: { id: item.id, kind: item.kind, title: name }, copyOf: { host: home, place: 'job' }, ...(text === undefined ? {} : { text }) } }
  } catch (err) {
    if (copy) copy.close()
    else { unlinkSync(disk); rmdirSync(dir) }
    throw err
  }
}

/** An editor or the service wrote a file: a working copy's change goes to its home. */
export function jobCopySaved(ctx: WorkCtx, path: string): boolean {
  const copy = copyAt(ctx, path)
  if (!copy) return false
  // The service writes a document or sheet several times for one edit, and again while he types.
  if ('later' in copy && /\.(tcdoc|tcsheet)$/i.test(path)) copy.later()
  else void saveCopyNow(ctx, copy).catch(err => notSaved(ctx, err))
  return true
}

/** The copies whose home did not answer are sent once it does: asked now and then, and when a link comes up, which also asks once more for one the home refused (index.ts). */
export function sendWaitingCopies(ctx: WorkCtx, linkUp = false): void {
  for (const row of waitingDrafts(ctx)) {
    if ((!linkUp && refusedOf(ctx).has(row.id)) || saving(ctx, row.id)) continue
    const copy = copyAt(ctx, row.disk)
    // Its first failure was written down when it was made.
    if (copy) void saveCopyNow(ctx, copy).catch(() => {})
  }
}

/** The service's own store of a document, made now: its file then holds every edit sent before this. */
const storeDoc = (ctx: WorkCtx, path: string) =>
  ctx.service.internal('/internal/docs/stored', { name: docNameOf(path), fence: { sectors: 'all' } })

/**
 * What a thread is told of the job's own file once a tool wrote to a working copy of it (work/ctx.ts `tools.call`):
 * the copy is sent first, so "saved" is said only when the home holds it. Null for any other file.
 */
export async function jobCopyAnswer(ctx: WorkCtx, path: string): Promise<{ text: string; failed?: true } | null> {
  if (!isJobCopy(ctx, path)) return null
  const copy = copyAt(ctx, path)
  if (!copy) return { failed: true, text: 'The job does not have this change: this working copy has closed. Open the file again with files_open and make the change there.' }
  const on = jobName(ctx.db, ('row' in copy ? copy.row : copy).home)
  try {
    if (/\.tcdoc$/i.test(path)) await storeDoc(ctx, path)
    const sent = await saveCopyNow(ctx, copy)
    return { text: sent === 'home' ? `The job’s file on ${on} has it.`
      : sent === 'held' ? `The job’s file on ${on} does not have it yet: the change waits for the owner’s press.`
      : `The job’s file on ${on} does not have it: the owner turned this change down.` }
  } catch (err) {
    if (err instanceof NotSent && err.away) return { text: `The job’s file on ${on} does not have it yet: ${on} did not answer. The change is kept here and is sent when ${on} answers.` }
    const why = err instanceof NotSent ? err.why : err instanceof Error ? err.message : String(err)
    return { failed: true, text: `The job’s file on ${on} does not have it. ${why}` }
  }
}

/** A tool's answer with what the job's own files hold of what it wrote to their working copies. Claude reads the data of an answer that has any and not its words, so it is said in both. */
export async function homeToo(ctx: WorkCtx, result: WorkToolResult, wrote: ReadonlySet<string>): Promise<WorkToolResult> {
  for (const path of wrote) {
    const home = await jobCopyAnswer(ctx, path)
    if (!home) continue
    const data = result.structuredContent
    result = {
      ...result,
      content: [...result.content, { type: 'text', text: home.text }],
      ...(data ? { structuredContent: { ...data, job: [data.job, home.text].filter(Boolean).join(' ') } } : {}),
      ...(home.failed ? { isError: true } : {})
    }
  }
  return result
}

/** A window asked for its document to be stored (work.docs.send `stored`): stored means on the job's home too. */
export async function jobDocStored(ctx: WorkCtx, name: string): Promise<void> {
  const path = trackedDisks(ctx).find((disk) => /\.tcdoc$/i.test(disk) && docNameOf(disk) === name)
  const copy = path && copyAt(ctx, path)
  const sent = copy && (await saveCopyNow(ctx, copy))
  if (sent === 'held') throw new Error("It waits for your press in the Outbox before the job's file changes.")
  if (sent === 'declined') throw new Error('You turned this change down in the Outbox.')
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
  await (saving(ctx, id) ?? copy?.save() ?? send(ctx, row, () => false))
}

export function discardJobCopy(ctx: WorkCtx, workspace: string, id: string, by: Caller) {
  if (!owner(by)) throw new Error('Discard this edit in your own window.')
  const row = draftById(ctx, workspace, id)
  const copy = copies.get(ctx.db)?.get(row.disk)
  if (copy) copy.close(true)
  else releaseCopy(ctx, row, true)
  if (ctx.canvas.get(id)) ctx.canvas.close(id)
}
