import type { ImportResult } from 'work-kit/sheet/xlsx'
import { columnName } from './xml'

export type Grid = ImportResult['workbook']['sheets'][string] & { filtered: Set<number> }
export type Point = { row: number; column: number }
export const address = (p: Point) => columnName(p.column) + (p.row + 1)
export const short = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + '…' : s

// Only this module writes text into SVG. Keep XML controls, lone surrogates and
// directional overrides out, even when a workbook splits a character at the cutoff.
function escape(s: string) {
  return s.replace(/[\x00-\x1f\ud800-\udfff\ufffe\uffff\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function picture(width: number, height: number, content: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui,sans-serif" font-size="12" fill="#25272a">${content}</svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

export interface Excerpt extends Point {
  rows: number
  columns: number
}

export function extent(p: Excerpt) {
  return address(p) + ':' + address({ row: p.row + p.rows - 1, column: p.column + p.columns - 1 })
}

// Fetch only the named rectangle. Split panes never reveal hidden values.
// A group preview can reveal its own axis, never an intersecting hidden one.
export function preview(grid: Grid, panes: Excerpt[][], group?: 'row' | 'column') {
  const width = 320
  const paneWidth = (width + 6) / panes[0].length - 6
  const line = 23
  let body = ''
  let y = 0
  for (const band of panes) {
    let x = 0
    const height = (band[0].rows + 1) * line
    for (const p of band) {
      const gutter = p.row + p.rows >= 10000 ? 58 : 36
      const step = (paneWidth - gutter) / p.columns
      body += `<g transform="translate(${x} ${y})"><rect width="${paneWidth}" height="${height}" fill="#f1f2f4"/>`
      const text = (at: number, top: number, value: string, align: 'middle' | 'end' | 'start') =>
        `<text x="${at}" y="${top + 16}" text-anchor="${align}">${escape(value)}</text>`
      for (let i = 0; i < p.columns; i++) {
        body += text(gutter + (i + 0.5) * step, 0, columnName(p.column + i), 'middle')
      }
      for (let j = 0; j < p.rows; j++) {
        const row = p.row + j
        const top = (j + 1) * line
        body += text(gutter - 6, top, String(row + 1), 'end')
        for (let i = 0; i < p.columns; i++) {
          const column = p.column + i
          const left = gutter + step * i
          body += `<rect x="${left}" y="${top}" width="${step}" height="${line}" fill="#fff" stroke="#dddfe2"/>`
          if (grid.filtered.has(row) || (group !== 'row' && grid?.rowData?.[row]?.hd) || (group !== 'column' && grid?.columnData?.[column]?.hd)) {
            body += text(left + step / 2, top, 'Hidden', 'middle')
            continue
          }
          const cell = grid?.cellData?.[row]?.[column]
          const value = cell?.v ?? cell?.p?.body?.dataStream ?? (cell?.f || cell?.si ? 'Formula' : '')
          if (value === '') continue
          const numeric = typeof value === 'number'
          const s = cell?.t === 3 ? (value ? 'TRUE' : 'FALSE') : short(String(value), 80).trim()
          // Nested SVG viewports clip wide glyphs inside their own cell.
          body += `<svg x="${left + 4}" y="${top}" width="${step - 8}" height="${line}" overflow="hidden">`
          body += text(numeric ? step - 8 : 0, 0, short(s, Math.floor((step - 8) / 8)), numeric ? 'end' : 'start') + '</svg>'
        }
      }
      body += '</g>'
      x += paneWidth + 6
    }
    y += height + 6
  }
  return picture(width, y - 6, body)
}
