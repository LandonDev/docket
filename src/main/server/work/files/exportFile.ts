import { createHash, randomUUID } from 'node:crypto'
import { closeSync, copyFileSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { FileExported } from '@shared/contract-work-files'
import { filesPaneOf, type CanvasItem, type CanvasKind, type CanvasSource } from '@shared/work/canvas'
import { exportFormat, exportFromOf, rowExports } from '@shared/work/exportFormats'
import { refKey } from '@shared/work/files'
import type { Caller, WorkCtx } from '../modules'
import { openLifeos } from './places/lifeos'
import { locate, type Located } from './policy'

/**
 * Export as, from a Files row (docs/agents/work-files.md "Export as"): a document, a sheet or a deck made in another
 * format with no tab open, by the makers its Preview and a mail's attach use (formats/exporter.ts and itemFile.ts,
 * sheets/preview.ts `exportPreview`, slides/out.ts `deckOut`), then read in parts as Download reads a file. The file's
 * own bytes are fenced as a read of them is (`bytesFence`: never the VM's, nor a place others open to another
 * computer's window); a LifeOS row is held to the workspace's sector (`openLifeos`). What is made waits in this
 * host's data until its last part is read, ten minutes at most.
 */

const KEEP_MS = 10 * 60_000
export const EXPORT_GONE = 'That export is gone: export it again.'
const NOT_HERE = (format: string): string => `This file is not made as ${format} from Files: open it and use Export….`

interface Made {
  path: string
  name: string
  size: number
  /** the file and format it was made of: a later part names the same */
  key: string
  at: number
  /** made from a copy `open` would make: a later part is not fenced as a read of this disk */
  copied: boolean
}
const made = new Map<string, Made>()

const dirOf = (ctx: Pick<WorkCtx, 'dataDir'>): string => join(ctx.dataDir, 'files', 'exports')
const sweep = (now: number): void => {
  for (const [id, m] of made) {
    if (now - m.at < KEEP_MS) continue
    rmSync(m.path, { force: true })
    made.delete(id)
  }
}

/** A stand-in item for a maker that takes one: never stored, named the same for the same file so its kept renders are found again. */
function itemOf(workspaceId: string, kind: CanvasKind, source: CanvasSource, title: string): CanvasItem {
  const now = Date.now()
  const id = `export-${createHash('sha256').update(refKey(source)).digest('hex').slice(0, 24)}`
  return { id, sessionId: filesPaneOf(workspaceId), workspaceId, kind, title, source, state: 'open', position: 0, rev: 0, createdAt: now, updatedAt: now }
}

const stemOf = (name: string): string => basename(name, extname(name)) || name

export interface ExportAsk {
  workspaceId: string
  ref: CanvasSource
  format: string
  offset: number
  length: number
  made?: string
}

/** `work.files.export`: the first call makes the file and answers its first part; each later call reads on. */
export interface ExportDoors {
  /** whether this caller may have the bytes of a file of this host's disk (`bytesFence`) */
  fence(at: Located): { roots: string[]; path: string }
  /** a file `open` takes in as a copy (another computer's, the VM's), copied as open copies it; null for this disk's */
  copied(ref: CanvasSource): Promise<{ path: string; done(): void } | null>
}

/** Another computer's file, or one in the VM, as its name says: the last part of its path, either separator. */
const nameOf = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)

export async function exportFile(ctx: WorkCtx, by: Caller, p: ExportAsk, method: string, doors: ExportDoors, signal?: AbortSignal): Promise<FileExported> {
  if (by.kind === 'model' || by.peer) throw new Error('Export as is his own press, from his window.')
  const now = Date.now()
  sweep(now)
  const key = `${refKey(p.ref)}\n${p.format}`
  const name = p.ref.at === 'lifeos' ? '' : nameOf((p.ref as { path?: string }).path ?? '')
  const offer = rowExports(p.ref, name)
  if (!offer?.formats.some((f) => f.id === p.format)) throw new Error(NOT_HERE(p.format))
  let id = p.made
  if (id) {
    // A later part: the file and the caller are asked again, never copied again.
    const m = made.get(id)
    if (!m || m.key !== key) throw new Error(EXPORT_GONE)
    if (p.ref.at === 'lifeos') await openLifeos(ctx, by, p.workspaceId, p.ref)
    else if (!m.copied) doors.fence(locate(ctx, by, p.workspaceId, p.ref, method))
  } else {
    // Where the file is, and that this caller may have it: a LifeOS row of the sector, a file `open` would copy, or one
    // of this disk whose bytes come to this caller.
    const lifeos = p.ref.at === 'lifeos' ? await openLifeos(ctx, by, p.workspaceId, p.ref) : null
    const copy = lifeos ? null : await doors.copied(p.ref)
    try {
      const path = lifeos ? null : (copy?.path ?? doors.fence(locate(ctx, by, p.workspaceId, p.ref, method)).path)
      const source: CanvasSource = copy ? { at: 'file', host: ctx.host, path: copy.path } : p.ref
      // A Word file's tab keeps his edits in its document (`.tcdoc`): made from that, as the tab's Export… makes it.
      const as = copy ? nameOf(copy.path) : lifeos ? '' : name
      const out = await make(ctx, by, { ...p, ref: source, as, path, title: lifeos ? lifeos.name : stemOf(name) }, signal)
      id = randomUUID().replaceAll('-', '')
      made.set(id, { ...out, key, at: now, copied: !!copy })
    } finally {
      copy?.done()
    }
  }
  const m = made.get(id)!
  const part = readPart(m.path, p.offset, p.length)
  const end = p.offset + part.length >= m.size
  if (end) {
    rmSync(m.path, { force: true })
    made.delete(id)
  }
  return { data: part.toString('base64'), name: m.name, size: m.size, made: id, end }
}

function readPart(path: string, offset: number, length: number): Buffer {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    throw new Error(EXPORT_GONE)
  }
  try {
    const size = fstatSync(fd).size
    const buf = Buffer.alloc(Math.max(0, Math.min(length, size - offset)))
    if (buf.length) readSync(fd, buf, 0, buf.length, offset)
    return buf
  } finally {
    closeSync(fd)
  }
}

/** The file made, kept under a name of its own in this host's data, with the name it goes out under. */
async function make(ctx: WorkCtx, by: Caller, f: ExportAsk & { as: string; path: string | null; title: string }, signal?: AbortSignal): Promise<{ path: string; name: string; size: number }> {
  const dir = dirOf(ctx)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const to = join(dir, randomUUID())
  const keep = (bytes: Uint8Array, name: string): { path: string; name: string; size: number } => {
    writeFileSync(to, bytes, { mode: 0o600 })
    return { path: to, name, size: bytes.length }
  }
  const from = exportFromOf(f.ref, f.as)!
  const ext = exportFormat(from === 'doc' || from === 'word' ? 'document' : from === 'sheet' ? 'sheet' : 'slides', f.format).ext
  const named = `${f.title}.${ext}`
  if (from === 'doc') {
    const { safeName } = await import('../formats/importer')
    if (f.format === 'pdf') {
      const { targetOf } = await import('../docs/target')
      const { documentFile } = await import('../formats/itemFile')
      return keep(await documentFile(ctx, await targetOf(ctx, by, 'work.files.export', f.ref), 'pdf', f.title), `${safeName(f.title)}.pdf`)
    }
    const { exportDoc } = await import('../formats/exporter')
    const got = await exportDoc(ctx, by, { source: f.ref, format: f.format as 'docx' | 'odt' | 'rtf' | 'md' })
    return keep(Buffer.from(got.data, 'base64'), got.name)
  }
  if (from === 'word') {
    const bytes = new Uint8Array(readFileSync(f.path!))
    const { toPdf } = await import('../formats/itemFile')
    if (f.format === 'pdf') return keep(await toPdf(ctx, 'docx', bytes), named)
    const { scratchDir } = await import('../formats/importer')
    const input = join(scratchDir(ctx), `${randomUUID()}.docx`)
    writeFileSync(input, bytes)
    try {
      // The job stays on this host whatever the file is (`shared`): a file others can open never leaves it.
      const done = await ctx.convert({ from: 'docx', to: f.format as 'odt' | 'rtf', input, shared: true })
      try {
        return keep(new Uint8Array(readFileSync(done.output)), named)
      } finally {
        rmSync(done.output, { force: true })
      }
    } finally {
      rmSync(input, { force: true })
    }
  }
  if (from === 'sheet') {
    const item = itemOf(f.workspaceId, 'sheet', f.ref, f.ref.at === 'lifeos' ? f.title : f.as)
    const { ensureCsvSheet, heldOf, sheetsOf } = await import('../sheets/held')
    const { exportPreview, storeFor } = await import('../sheets/preview')
    // A .csv is read into its sheet as opening it does.
    ensureCsvSheet(heldOf(item, ctx.dataDir), ctx.dataDir)
    const got = await exportPreview(await sheetsOf(ctx), item, { format: f.format as never })
    const store = storeFor(ctx, item).store
    const meta = store.get(got.rev)
    if (!meta) throw new Error(EXPORT_GONE)
    copyFileSync(store.fileOf(meta), to)
    return { path: to, name: got.name, size: got.size }
  }
  const item = itemOf(f.workspaceId, 'slides', f.ref, f.as)
  const { deckOut, outPath } = await import('../slides/out')
  const out = await deckOut(ctx, item, by, { format: f.format as never }, signal)
  copyFileSync(await outPath(ctx, item, out.file.rev), to)
  return { path: to, name: out.file.name, size: out.file.size }
}
