import type { ExcelContext, SheetPart } from './types'
import { rangeRef } from './xml'

// Bound text before processing. XML can contain isolated surrogates via Excel escapes.
export function plain(value: unknown, max = 80): string {
  const raw = String(value ?? '')
  const text = raw
    .slice(0, max)
    .replace(/[\u0000-\u001f\ud800-\udfff\ufffe\uffff]/gu, ' ')
    .trim()
  return raw.length > max ? text + '…' : text
}

export function localRange(ref = '') {
  if (
    ref.length > 32 ||
    !/^\$?[a-z]{1,3}\$?[1-9]\d{0,6}(?::\$?[a-z]{1,3}\$?[1-9]\d{0,6})?$/i.test(ref)
  )
    return
  const r = rangeRef(ref)
  return r && r.endRow < 1048576 && r.endColumn < 16384 ? r : undefined
}

export function savedCell(ctx: ExcelContext, tab: SheetPart, row: number, column: number) {
  const data = tab.id ? ctx.source.workbook.sheets[tab.id] : undefined
  if (data?.rowData?.[row]?.hd || data?.columnData?.[column]?.hd) return undefined
  return data?.cellData?.[row]?.[column]?.v ?? null
}

// Only a literal A1 range on this workbook. Never evaluate even a local formula.
export function savedVector(
  ctx: ExcelContext,
  sheet: string,
  ref: string | undefined,
  limit: number
) {
  if (!ref || ref.length > 256 || /[\[\]]/.test(ref)) return []
  const bang = ref.lastIndexOf('!')
  const name =
    bang < 0
      ? sheet
      : ref
          .slice(0, bang)
          .replace(/^'(.*)'$/, '$1')
          .replace(/''/g, "'")
  const range = localRange(ref.slice(bang + 1))
  const tab = ctx.sheets.find(
    (t) => t.name.length <= 256 && t.name.toLowerCase() === name.toLowerCase()
  )
  if (!range || !tab?.id) return []
  const { startRow, startColumn, endRow, endColumn } = range
  if (endRow !== startRow && endColumn !== startColumn) return []
  const rows = endRow - startRow
  return Array.from({ length: Math.min(limit, rows + endColumn - startColumn + 1) }, (_, i) =>
    savedCell(ctx, tab, startRow + (rows ? i : 0), startColumn + (rows ? 0 : i))
  )
}
