import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DOWNLOAD_REFUSALS } from '@shared/work/guestDownloads'
import { serviceTarget, type DocTarget } from '../docs/target'
import type { WorkCtx } from '../modules'
import { ServedElsewhere } from '../service/ctx'
import type { SheetRef } from '../sheets/host/wire'
import { scratchDir } from './importer'

/**
 * An item as a file, made on this host from the item as it stands (docs/agents/work-formats.md "An item as a file"):
 * what a guest downloads (guests/downloads.ts) and what a thread attaches to a mail (mail/attach.ts), one maker for
 * both. A document is Word or Markdown by the Work service's own writer with no suggestion in it, an agent's or anyone's
 * (`suggestions: false`), and PDF is that Word file through LibreOffice; a sheet is Excel by the model writer, CSV of
 * one of its sheets, and PDF that Excel file through LibreOffice (a sheet's suggestions wait in the service beside its
 * cells, never in its snapshot). The job is never carried to another host (`shared`).
 */

/** A document as the service writes it: Word or Markdown, with no suggestion, and the comments given (none unless asked). */
export async function documentFile(ctx: WorkCtx, t: DocTarget, format: 'docx' | 'pdf' | 'md', title: string, comments: { threads: unknown[]; names: Record<string, string> } = { threads: [], names: {} }): Promise<Uint8Array> {
  if (format === 'pdf') return toPdf(ctx, 'docx', await serviceWrite(ctx, t, 'docx', title, [], {}))
  return serviceWrite(ctx, t, format, title, comments.threads, comments.names)
}

async function serviceWrite(ctx: WorkCtx, t: DocTarget, format: 'docx' | 'md', title: string, threads: unknown[], names: Record<string, string>): Promise<Uint8Array> {
  try {
    const got = (await ctx.service.internal('/internal/formats/export', { ...serviceTarget(t, false, 'all'), format, threads, names, title, suggestions: false })) as { data?: string; text?: string }
    return format === 'md' ? new TextEncoder().encode(got.text ?? '') : new Uint8Array(Buffer.from(got.data ?? '', 'base64'))
  } catch (err) {
    if (err instanceof ServedElsewhere) throw new Error(DOWNLOAD_REFUSALS.failed)
    throw err
  }
}

/** A sheet the Work service holds (a LifeOS sheet, a `.tcsheet`) as Excel, CSV of one sheet (the first unless named), or PDF. */
export async function sheetFile(ctx: WorkCtx, ref: SheetRef, format: 'xlsx' | 'csv' | 'pdf', sheet?: { id?: string; name?: string }): Promise<{ bytes: Uint8Array; sheetName?: string }> {
  const { workbookOf } = await import('../sheets/index')
  return workbookFile(ctx, await workbookOf(ctx, ref), format, sheet)
}

/** An Excel file (a workbook in a Files tab) as CSV of one sheet or PDF; as Excel it is its own bytes. */
export async function excelFile(ctx: WorkCtx, bytes: Uint8Array, format: 'xlsx' | 'csv' | 'pdf', sheet?: { name?: string }): Promise<{ bytes: Uint8Array; sheetName?: string }> {
  if (format === 'xlsx') return { bytes }
  if (format === 'pdf') return { bytes: await toPdf(ctx, 'xlsx', bytes) }
  const { importXlsx } = await import('work-kit/sheet/xlsx')
  return workbookFile(ctx, importXlsx(bytes).workbook as never, 'csv', sheet)
}

type Workbook = Awaited<ReturnType<typeof import('../sheets/index').workbookOf>>

async function workbookFile(ctx: WorkCtx, wb: Workbook, format: 'xlsx' | 'csv' | 'pdf', sheet?: { id?: string; name?: string }): Promise<{ bytes: Uint8Array; sheetName?: string }> {
  const { writeCsv, writeXlsxWhole } = await import('../sheets/writer')
  if (format === 'csv') {
    const byName = sheet?.name ? wb.sheetOrder.find((id) => wb.sheets[id]?.name === sheet.name) : undefined
    const id = byName ?? sheet?.id ?? wb.sheetOrder[0]
    const name = id ? wb.sheets[id]?.name : undefined
    if (!name || (sheet?.name && !byName)) throw new Error(DOWNLOAD_REFUSALS.sheetGone)
    return { bytes: new TextEncoder().encode(writeCsv(wb, name)), ...(wb.sheetOrder.length > 1 ? { sheetName: name } : {}) }
  }
  const { bytes } = writeXlsxWhole(wb)
  return { bytes: format === 'xlsx' ? bytes : await toPdf(ctx, 'xlsx', bytes) }
}

/** Why a PDF could not be made here, in one plain line: the format, the reason, and what to attach instead. */
export const NO_PDF = (what: 'document' | 'sheet' | 'deck', why: string, instead: string): string =>
  `This computer could not make a PDF of the ${what}: ${firstLine(why)}. Attach it as ${instead} instead.`
const firstLine = (why: string): string => why.split('\n')[0]!.replace(/[.\s]+$/, '').slice(0, 200) || 'its converter failed'

/** Bytes through LibreOffice on this host alone, to PDF; a converter missing or failing is said in one plain line (`NO_PDF`). */
export async function toPdf(ctx: WorkCtx, from: 'docx' | 'xlsx', bytes: Uint8Array): Promise<Uint8Array> {
  const input = join(scratchDir(ctx), `${randomUUID()}.${from}`)
  writeFileSync(input, bytes)
  try {
    let done: { output: string }
    try {
      done = await ctx.convert({ from, to: 'pdf', input, shared: true })
    } catch (err) {
      throw new Error(NO_PDF(from === 'docx' ? 'document' : 'sheet', err instanceof Error ? err.message : String(err), from))
    }
    try {
      return new Uint8Array(readFileSync(done.output))
    } finally {
      rmSync(done.output, { force: true })
    }
  } finally {
    rmSync(input, { force: true })
  }
}
