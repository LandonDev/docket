import type { SheetObjects } from 'work-kit/sheet/xlsx'
import { SHEET_PROTECTION_NOTICE } from '@shared/work/excelView'
import type { ExcelItem } from '@shared/work/excelView/types'
import { cellName, type A1Range } from './a1'

export interface ExcelRead {
  cells: Record<string, string[]>
  incomplete: boolean
  truncated: boolean
  other: boolean
  partial: boolean
  protection?: string
}

const controls = new Set(['checkbox', 'radio', 'button', 'control'])

// The grid draws native charts and floating pictures itself. Keep the preview
// reader's anchors and fill in any missing from the importer's object list.
// Absolute positions and chart sheets have no cell address.
export function excelReadItems(details: ExcelItem[], objects: SheetObjects): ExcelItem[] {
  const items: ExcelItem[] = []
  const previews = new Set<string>()
  for (const { kind, sheet, anchor, label, state, caption, limited } of details) {
    if (kind === 'chart') {
      if (!anchor) continue
      previews.add(JSON.stringify([sheet, anchor.row, anchor.column]))
      items.push({ kind, sheet, anchor, label: 'Chart', limited })
    } else items.push({ kind, sheet, anchor, label, state, caption, limited })
  }
  for (const { sheet, anchor, chartsheet, flags, kind } of objects.charts) {
    if (chartsheet || anchor.kind === 'absolute') continue
    const { row, column } = anchor.from
    if (previews.has(JSON.stringify([sheet, row, column]))) continue
    items.push({ kind: 'chart', sheet, anchor: { row, column }, label: 'Chart', limited: kind === 'other' || flags.threeD })
  }
  for (const { sheet, anchor } of objects.pictures) {
    if (anchor.kind === 'absolute') continue
    const { row, column } = anchor.from
    items.push({ kind: 'image', sheet, anchor: { row, column }, label: 'Image' })
  }
  return items
}

/** Only send the anchor's own content. A chart, sparkline, link or pivot can
 * describe cells outside the request (even on hidden rows or another sheet). */
export function excelRange(items: ExcelItem[], sheet: string, range: A1Range, hidden: Set<number>): ExcelRead {
  const result: ExcelRead = { cells: {}, incomplete: false, truncated: false, other: false, partial: false }
  let left = 16_000
  for (const { sheet: tab, anchor, kind, label, caption, state, limited } of items) {
    if (tab !== undefined && sheet !== tab) continue
    if (!anchor) {
      if (kind === 'warning' && label === SHEET_PROTECTION_NOTICE) result.protection = SHEET_PROTECTION_NOTICE
      else if (kind === 'warning' || controls.has(kind)) result.incomplete = true
      continue
    }
    const { row, column } = anchor
    if (row < range.startRow || row > range.endRow || column < range.startColumn || column > range.endColumn || hidden.has(row)) continue
    const at = cellName(row, column)
    let text: string
    if (controls.has(kind)) {
      if (limited || state === 'unknown') result.incomplete = true
      text = label
      if (state && !label.toLowerCase().split(/\W+/).includes(state)) text += `, ${state}`
      if (caption && !label.includes(caption)) text += ` ${caption}`
    } else {
      result.other = true
      if (limited) result.partial = true
      text = (kind === 'text' || kind === 'shape') && caption ? `${kind} ${caption}` : kind
    }
    if (text.length > 512) {
      // The label can end with the state after a long caption.
      text = text.slice(0, 490) + (state ? `…, ${state}` : '…')
      result.truncated = true
    }
    const words = JSON.stringify(text)
    if (words.length + at.length + 4 > left) {
      result.truncated = true
      break
    }
    left -= words.length + at.length + 4
    ;(result.cells[at] ??= []).push(words)
  }
  return result
}
