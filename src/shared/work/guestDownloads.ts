/**
 * What a guest may download of a link's item (docs/agents/work-guests.md "Downloads"), with no zod: the Share sheet,
 * the guest's page, the Work service and the thread's tool all read it. A document's link offers Word, PDF and
 * Markdown; a sheet's Excel, CSV of the open sheet, and PDF; a project's link takes none.
 */

export const GUEST_DOWNLOADS = ['docx', 'pdf', 'md', 'xlsx', 'csv'] as const
export type GuestDownload = (typeof GUEST_DOWNLOADS)[number]
export type GuestItemKind = 'doc' | 'sheet'

/** The formats each kind offers, in the order the page and the sheet list them. */
export const DOWNLOADS_OF: Record<GuestItemKind, readonly GuestDownload[]> = { doc: ['docx', 'pdf', 'md'], sheet: ['xlsx', 'csv', 'pdf'] }

/** A format by the name a person knows it by. */
export const DOWNLOAD_NAMES: Record<GuestDownload, string> = { docx: 'Word', pdf: 'PDF', md: 'Markdown', xlsx: 'Excel', csv: 'CSV' }

export const DOWNLOAD_TYPES: Record<GuestDownload, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  md: 'text/markdown; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8'
}

/** A file past this is not handed to a guest. */
export const GUEST_DOWNLOAD_MAX_BYTES = 25 * 1024 * 1024
/** Downloads a link may take in a minute. */
export const GUEST_DOWNLOADS_PER_MINUTE = 10

/** What a link's item is, for its downloads: a document's or a sheet's; null for a project's, which takes none. */
export const downloadKindOf = (table: string): GuestItemKind | null => (table === 'docs' ? 'doc' : table === 'sheets' ? 'sheet' : null)

/**
 * The formats a new link allows unless he picks: every one its kind offers, except in the Purdue workspace, where a
 * link allows none until he turns them on for that link (Purdue's rules on its data).
 */
export function defaultDownloads(kind: GuestItemKind, sector: string | null | undefined): GuestDownload[] {
  return sector === 'purdue' ? [] : [...DOWNLOADS_OF[kind]]
}

/** Only the formats this kind offers, each once, in its order: anything else asked is dropped. */
export function downloadsFor(kind: GuestItemKind, asked: readonly string[] | null | undefined): GuestDownload[] {
  const want = new Set(asked ?? [])
  return DOWNLOADS_OF[kind].filter((f) => want.has(f))
}

/** Why a link's downloads cannot be as asked; null when they can. */
export function downloadsRefusal(table: string, asked: readonly string[] | null | undefined): string | null {
  if (!asked?.length) return null
  const kind = downloadKindOf(table)
  if (!kind) return DOWNLOAD_REFUSALS.project
  if (downloadsFor(kind, asked).length !== new Set(asked).size) return kind === 'doc' ? 'A document downloads as Word, PDF or Markdown.' : 'A sheet downloads as Excel, CSV or PDF.'
  return null
}

/** The words a guest's page and the Work service say, one place for each. */
export const DOWNLOAD_REFUSALS = {
  off: 'This link does not allow that download.',
  project: 'A project link takes no downloads.',
  tooBig: 'This file is over 25 MB, too large to download from here.',
  busy: 'Too many downloads at once. Try again in a minute.',
  sheetGone: 'That sheet is not in the workbook any more.',
  failed: 'The file could not be made right now. Try again in a minute.'
} as const

/** Whether words main answered are one of the refusals above, said to the guest as they are. */
export const isDownloadRefusal = (text: string): boolean => (Object.values(DOWNLOAD_REFUSALS) as string[]).includes(text)

/** A link's last download as his lists say it: "downloaded as PDF Dec 1". */
export const downloadedWords = (format: GuestDownload, day: string): string => `downloaded as ${DOWNLOAD_NAMES[format]} ${day}`

/** A file's name for the guest's disk: the title with nothing a disk refuses, and the format's extension. */
export function downloadName(title: string, format: GuestDownload, sheet?: string): string {
  const clean = (s: string): string => s.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  const stem = clean(title.replace(/\.(tcdoc|tcsheet)$/i, '')).slice(0, 120) || (format === 'xlsx' || format === 'csv' ? 'Sheet' : 'Document')
  const part = sheet ? clean(sheet).slice(0, 60) : ''
  return `${part ? `${stem} - ${part}` : stem}.${format}`
}
