import type { ExcelItem } from '@shared/work/excelView/types'
import { cellName, type A1Range } from './a1'

export interface ExcelRead {
  cells: Record<string, string[]>
  incomplete: boolean
  truncated: boolean
  other: boolean
}

const controls = new Set(['checkbox', 'radio', 'button', 'control'])

/** Only send the anchor's own content. A chart, sparkline, link or pivot can
 * describe cells outside the request (even on hidden rows or another sheet). */
export function excelRange(items: ExcelItem[], sheet: string, range: A1Range, hidden: Set<number>): ExcelRead {
  const result: ExcelRead = { cells: {}, incomplete: false, truncated: false, other: false }
  let left = 16_000
  for (const { sheet: tab, anchor, kind, label, caption, state, limited } of items) {
    if (tab !== undefined && sheet !== tab) continue
    if (!anchor) {
      if (kind === 'warning' || controls.has(kind)) result.incomplete = true
      continue
    }
    const { row, column } = anchor
    if (row < range.startRow || row > range.endRow || column < range.startColumn || column > range.endColumn || hidden.has(row)) continue
    if (limited || state === 'unknown') result.incomplete = true
    const at = cellName(row, column)
    let text: string
    if (controls.has(kind)) {
      text = label
      if (state && !label.toLowerCase().split(/\W+/).includes(state)) text += `, ${state}`
      if (caption && !label.includes(caption)) text += ` ${caption}`
    } else {
      result.other = true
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
