/**
 * The formats a document, a sheet and a deck go out as (docs/agents/work-editors.md "Preview: the contract"; docs/agents/work-files.md
 * "Export as"): one table, read by each kind's Preview for its names and by Files' Export as for the formats the
 * host makes of a file with no tab open (`work.files.export`). Print is Preview's own and is no file.
 */

export type ExportKind = 'document' | 'sheet' | 'slides'

export interface ExportFormat {
  id: string
  /** the format's name, as Preview's bar and Files' Export as say it */
  label: string
  ext: string
}

/** In each kind's order in Preview's bar. */
export const EXPORT_FORMATS = {
  document: [
    { id: 'docx', label: 'Word', ext: 'docx' },
    { id: 'pdf', label: 'PDF', ext: 'pdf' },
    { id: 'md', label: 'Markdown', ext: 'md' },
    { id: 'html', label: 'Web page', ext: 'html' },
    { id: 'odt', label: 'OpenDocument', ext: 'odt' },
    { id: 'rtf', label: 'Rich Text', ext: 'rtf' }
  ],
  sheet: [
    { id: 'xlsx', label: 'Excel', ext: 'xlsx' },
    { id: 'pdf', label: 'PDF', ext: 'pdf' },
    { id: 'ods', label: 'OpenDocument', ext: 'ods' },
    { id: 'xls', label: 'Excel 97-2003', ext: 'xls' },
    { id: 'csv', label: 'CSV', ext: 'csv' },
    { id: 'tsv', label: 'TSV', ext: 'tsv' },
    { id: 'html', label: 'Web page', ext: 'html' }
  ],
  slides: [
    { id: 'pptx', label: 'PowerPoint', ext: 'pptx' },
    { id: 'pdf', label: 'PDF', ext: 'pdf' },
    { id: 'pics', label: 'Pictures', ext: 'zip' },
    { id: 'video', label: 'Video', ext: 'mp4' },
    { id: 'odp', label: 'OpenDocument', ext: 'odp' }
  ]
} as const satisfies Record<ExportKind, readonly ExportFormat[]>

/** One kind's format by its id; a name the table does not hold is a mistake in the caller. */
export function exportFormat(kind: ExportKind, id: string): ExportFormat {
  const found = (EXPORT_FORMATS[kind] as readonly ExportFormat[]).find((f) => f.id === id)
  if (!found) throw new Error(`No ${kind} format ${id}`)
  return found
}

/**
 * What a file is to the host that makes it with no tab open: `doc` a document the Work service keeps (a `.tcdoc`, a
 * LifeOS document), `word` a Word file, `sheet` a workbook (a `.tcsheet`, a LifeOS sheet, Excel, a .csv), `deck` a
 * deck file. Null where no format is made without the tab.
 */
export type ExportFrom = 'doc' | 'word' | 'sheet' | 'deck'

/**
 * The formats each is made in with no tab (formats/exporter.ts, formats/itemFile.ts, sheets/preview.ts, slides/out.ts).
 * A document's Web page is drawn by the open editor and a Word file's Markdown needs its import: those stay in Preview.
 */
const MADE: Record<ExportFrom, { kind: ExportKind; ids: readonly string[] }> = {
  doc: { kind: 'document', ids: ['docx', 'pdf', 'md', 'odt', 'rtf'] },
  word: { kind: 'document', ids: ['pdf', 'odt', 'rtf'] },
  sheet: { kind: 'sheet', ids: ['xlsx', 'pdf', 'ods', 'xls', 'csv', 'tsv', 'html'] },
  deck: { kind: 'slides', ids: ['pptx', 'pdf', 'pics', 'video', 'odp'] }
}

const extOf = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** What a file is to the exporter, by its source and name. */
export function exportFromOf(ref: { at: string; table?: string } | null, name: string): ExportFrom | null {
  if (!ref) return null
  if (ref.at === 'lifeos') return ref.table === 'docs' ? 'doc' : ref.table === 'sheets' ? 'sheet' : null
  if (ref.at !== 'file') return null
  const ext = extOf(name)
  if (ext === 'tcdoc') return 'doc'
  if (ext === 'docx') return 'word'
  if (['tcsheet', 'xlsx', 'xlsm', 'csv'].includes(ext)) return 'sheet'
  if (['pptx', 'ppt', 'pps', 'ppsx', 'odp', 'key'].includes(ext)) return 'deck'
  return null
}

/**
 * The formats Files offers for a file under Export as, in Preview's order: the ones made with no tab, less the file's
 * own format, which is Download (an .xlsm's own is Excel).
 */
export function rowExports(ref: { at: string; table?: string } | null, name: string): { kind: ExportKind; formats: ExportFormat[] } | null {
  const from = exportFromOf(ref, name)
  if (!from) return null
  const { kind, ids } = MADE[from]
  const own = ref?.at === 'file' ? (extOf(name) === 'xlsm' ? 'xlsx' : extOf(name)) : ''
  return { kind, formats: (EXPORT_FORMATS[kind] as readonly ExportFormat[]).filter((f) => ids.includes(f.id) && f.ext !== own) }
}
