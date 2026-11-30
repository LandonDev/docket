import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileDocName } from 'work-kit/collab-server'
import { DOWNLOAD_REFUSALS, DOWNLOAD_TYPES, downloadKindOf, downloadName, GUEST_DOWNLOAD_MAX_BYTES, type GuestDownload } from '@shared/work/guestDownloads'
import { readThreads } from '../docs/threads'
import { serviceTarget, type DocTarget } from '../docs/target'
import { scratchDir } from '../formats/importer'
import type { WorkCtx } from '../modules'
import { canonicalPath, ServedElsewhere } from '../service/ctx'
import type { GuestAsk, GuestDownloadFile } from '../service/wire'
import { guestRows } from './comments'
import { fileUid } from './fileIdent'
import { isLive, type GuestStore, type StoredLink } from './store'

/**
 * A guest's download of a link's item (docs/agents/work-guests.md "Downloads"). The Work service, which faces the
 * internet, holds no exporter: it asks main (`GuestAsk` `download`), and main makes the file here, on the host that
 * holds the item, from the item as it stands now:
 *
 *  - a document as Word or Markdown by the service's own writer (formats/serviceRoutes.ts) with no suggestion in it,
 *    an agent's or anyone's (`suggestions: false`); Word carries the comments only for a link that may read them
 *    (Comment or Edit), named as the page names them (`guestRows`); PDF is that Word file, without comments, through
 *    LibreOffice;
 *  - a sheet as Excel by the model writer, CSV of the sheet the page shows, and PDF that Excel file through
 *    LibreOffice. A sheet's suggestions wait in the service beside the cells, so none is in its snapshot.
 *
 * The job never leaves this host (`shared`). The link is read again here: live, not a project's, allowing the format,
 * and still the file it was made for. The answer is at most 25 MiB; each download is kept as the link's last.
 */

type Ask = Extract<GuestAsk, { what: 'download' }>

/** What a file is made from: one link's item. A test hands in its own. */
export type MakeFile = (ctx: WorkCtx, link: StoredLink, format: GuestDownload, o: { owner: string; sheet?: string }) => Promise<{ bytes: Uint8Array; sheetName?: string }>

/** Main's answer to the service's download ask; throws `gone` for a link that opens nothing, else a guest's words. */
export async function answerDownload(ctx: WorkCtx, store: GuestStore, owner: string, ask: Ask, make: MakeFile = makeFile, now = Date.now()): Promise<GuestDownloadFile> {
  const link = store.get(ask.linkId)
  if (!link || !isLive(link, now)) throw new Error('gone')
  const kind = downloadKindOf(link.source.table)
  if (!kind) throw new Error(DOWNLOAD_REFUSALS.project)
  // The file the link was made for, read again: another file at its path is none of the guest's.
  if (link.source.at === 'file' && link.fileUid && fileUid(canonicalPath(link.source.path)) !== link.fileUid) throw new Error('gone')
  if (!link.downloads.includes(ask.format)) throw new Error(DOWNLOAD_REFUSALS.off)
  const made = await make(ctx, link, ask.format, { owner, ...(ask.sheet ? { sheet: ask.sheet } : {}) })
  if (made.bytes.byteLength > GUEST_DOWNLOAD_MAX_BYTES) throw new Error(DOWNLOAD_REFUSALS.tooBig)
  // Asked again once the file is made: a link revoked or narrowed meanwhile hands nothing over.
  const still = store.get(link.id)
  if (!still || !isLive(still) || !still.downloads.includes(ask.format)) throw new Error('gone')
  store.noteDownload(link.id, ask.format)
  ctx.log(`guests: ${link.id} downloaded ${link.title} as ${ask.format}`)
  ctx.push({ push: 'work.guests' })
  return { name: downloadName(link.title, ask.format, made.sheetName), type: DOWNLOAD_TYPES[ask.format], data: Buffer.from(made.bytes).toString('base64') }
}

/** The link's document as the service and the docs pillar name it. */
function docTargetOf(ctx: WorkCtx, link: StoredLink): DocTarget {
  const s = link.source
  if (s.at === 'lifeos') return { at: 'lifeos', doc: s.id, docId: s.id, source: { at: 'lifeos', table: 'docs', id: s.id } }
  const path = canonicalPath(s.path)
  return { at: 'file', doc: fileDocName(path), path, source: { at: 'file', host: ctx.host, path } }
}

/** A document as the service writes it: Word (base64) or markdown, with no suggestion, and the threads given. */
async function serviceWrite(ctx: WorkCtx, t: DocTarget, format: 'docx' | 'md', title: string, threads: unknown[], names: Record<string, string>): Promise<Uint8Array> {
  try {
    const got = (await ctx.service.internal('/internal/formats/export', { ...serviceTarget(t, false, 'all'), format, threads, names, title, suggestions: false })) as { data?: string; text?: string }
    return format === 'md' ? new TextEncoder().encode(got.text ?? '') : new Uint8Array(Buffer.from(got.data ?? '', 'base64'))
  } catch (err) {
    if (err instanceof ServedElsewhere) throw new Error(DOWNLOAD_REFUSALS.failed)
    throw err
  }
}

/** Bytes through LibreOffice on this host alone, to PDF. */
async function toPdf(ctx: WorkCtx, from: 'docx' | 'xlsx', bytes: Uint8Array): Promise<Uint8Array> {
  const input = join(scratchDir(ctx), `${randomUUID()}.${from}`)
  writeFileSync(input, bytes)
  try {
    // A guest's file is made where the item lives: the job is never carried to another host.
    const done = await ctx.convert({ from, to: 'pdf', input, shared: true })
    try {
      return new Uint8Array(readFileSync(done.output))
    } finally {
      rmSync(done.output, { force: true })
    }
  } finally {
    rmSync(input, { force: true })
  }
}

/** The comments a link's guest may read, for a Word file: Comment and Edit links read them on the page, a View link none. */
async function guestThreadsOf(ctx: WorkCtx, t: DocTarget, link: StoredLink, owner: string): Promise<{ threads: unknown[]; names: Record<string, string> }> {
  if (link.role === 'view') return { threads: [], names: {} }
  const me = `guest:${link.id}`
  const { rows, names } = guestRows(await readThreads(ctx, t), me, owner)
  // In a file of their own the guest's comments carry their name, not "You".
  return { threads: rows, names: { ...names, [me]: link.name } }
}

export const makeFile: MakeFile = async (ctx, link, format, o) => {
  if (link.source.table === 'docs') {
    const t = docTargetOf(ctx, link)
    if (format === 'md') return { bytes: await serviceWrite(ctx, t, 'md', link.title, [], {}) }
    if (format === 'docx') {
      const { threads, names } = await guestThreadsOf(ctx, t, link, o.owner)
      return { bytes: await serviceWrite(ctx, t, 'docx', link.title, threads, names) }
    }
    return { bytes: await toPdf(ctx, 'docx', await serviceWrite(ctx, t, 'docx', link.title, [], {})) }
  }
  // A sheet: the workbook as the service holds it now (a `.tcsheet` by the spelling the link keeps, as its socket opens it).
  const { workbookOf } = await import('../sheets/index')
  const { writeCsv, writeXlsxWhole } = await import('../sheets/writer')
  const s = link.source
  const wb = await workbookOf(ctx, s.at === 'file' ? { tcsheet: s.path } : { lifeos: s.id })
  if (format === 'csv') {
    const id = o.sheet ?? wb.sheetOrder[0]
    const name = id ? wb.sheets[id]?.name : undefined
    if (!name) throw new Error(DOWNLOAD_REFUSALS.sheetGone)
    return { bytes: new TextEncoder().encode(writeCsv(wb, name)), ...(wb.sheetOrder.length > 1 ? { sheetName: name } : {}) }
  }
  const { bytes } = writeXlsxWhole(wb)
  return { bytes: format === 'xlsx' ? bytes : await toPdf(ctx, 'xlsx', bytes) }
}
