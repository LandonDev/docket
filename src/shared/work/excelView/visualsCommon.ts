import type { OfficeTheme } from 'work-kit/format/theme'
import type { ExcelContext, ExcelItem, SheetPart } from './types'
import { cellRef } from './xml'

export interface Visuals {
  ctx: ExcelContext
  theme: OfficeTheme
  remaining: number
  points: number
  media: number
  pixels: number
  drawingBytes: number
  emit(item: ExcelItem): void
}

export function address(s: string) {
  const p = cellRef(s)
  return p && p.row >= 0 && p.row < 1048576 && p.column < 16384 ? p : undefined
}

export function grid(ctx: ExcelContext, sheet: SheetPart) {
  return sheet.id ? ctx.source.workbook.sheets[sheet.id] : undefined
}

export const yes = (s?: string) => s === '1' || s === 'true'
export const round = (n: number) => Math.round(n * 100) / 100

// Only generated geometry goes here. Workbook text belongs in text nodes only.
export function svg(width: number, height: number, body: string) {
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${body}</svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(doc)
}

export function escapeText(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '�')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
