import type { ExcelItem, ExcelReader } from './types'
import { attrs, cellRef, columnName, elements, first, openTag } from './xml'
import { address, extent, preview, short, type Excerpt, type Grid } from './layoutPreview'
import { formatContext, formats } from './layoutFormats'

const ROWS = 1048576
const COLS = 16384
const yes = (s?: string) => s === '1' || s === 'true'
const no = (s?: string) => s === '0' || s === 'false'

type Span = { start: number; end: number; level: number; hidden: boolean; collapsed: boolean }

// Read start tags only. A column span can cover all 16,384 columns.
// Ordinary rows between outline members need no storage.
function spans(xml: string, rows: boolean) {
  const spans: Span[] = []
  let next = 1
  let scanned = 0
  for (let pos = 0; ; ) {
    const tag = openTag(xml, rows ? 'row' : 'col', pos)
    if (!tag) return { spans, partial: false }
    if (++scanned > 150000 || spans.length >= 12000) return { spans, partial: true }
    pos = tag.end
    const a = attrs(tag.attrs)
    const start = Number(rows ? a.r ?? next : a.min) - 1
    const end = rows ? start : Number(a.max) - 1
    if (!Number.isInteger(start) || start < 0 || !Number.isInteger(end) || end < start || end >= (rows ? ROWS : COLS)) continue
    next = end + 2
    const level = Number(a.outlineLevel ?? 0)
    if ((!level && !yes(a.collapsed)) || !Number.isInteger(level) || level < 0 || level > 7) continue
    const hidden = yes(a.hidden)
    const collapsed = yes(a.collapsed)
    const prev = spans.at(-1)
    if (prev && prev.end + 1 === start && prev.level === level && prev.hidden === hidden && !prev.collapsed && !collapsed) {
      prev.end = end
    } else spans.push({ start, end, level, hidden, collapsed })
  }
}

function* groups(xml: string, grid: Grid, rows: boolean): Generator<ExcelItem> {
  const axis = rows ? 'row' : 'column'
  const outline = first(xml, 'outlinePr')?.attrs
  const after = !no(rows ? outline?.summaryBelow : outline?.summaryRight)
  const { spans: parts, partial } = spans(xml, rows)
  const name = (i: number) => rows ? String(i + 1) : columnName(i)
  for (let level = 1; level <= 7; level++) {
    for (let i = 0; i < parts.length; i++) {
      const { start } = parts[i]
      if (parts[i].level < level) continue
      const before = parts[i - 1]
      let hidden = 0
      let end = start - 1
      // An outer group continues through its nested groups and stops at gaps.
      while (parts[i]?.start === end + 1 && parts[i].level >= level) {
        const part = parts[i++]
        end = part.end
        if (part.hidden) hidden += end - part.start + 1
      }
      const collapsed = after ? parts[i]?.start === end + 1 && parts[i].collapsed
        : before?.end === start - 1 && before.collapsed
      i--
      const size = end - start + 1
      const state = collapsed ? 'collapsed' : hidden === size ? 'hidden' : hidden ? 'partly hidden' : 'expanded'
      const p = {
        row: rows ? start : 0, column: rows ? 0 : start,
        rows: Math.min(rows ? size : ROWS, 5), columns: Math.min(rows ? COLS : size, 4)
      }
      const anchor = rows ? { row: start, column: 0, endRow: end + 1, endColumn: COLS }
        : { row: 0, column: start, endColumn: end + 1, endRow: ROWS }
      const summary = collapsed ? ` · Summary ${axis} ${name(after ? end + 1 : start - 1)}` : ''
      const src = grid && !grid.hidden ? preview(grid, [[p]], axis) : undefined
      const sample = src ? ` Raw values in ${extent(p)}${hidden ? ' (may include hidden values)' : ''}.` : ''
      yield {
        kind: 'group', anchor, src, limited: true,
        label: `${rows ? 'Rows' : 'Columns'} ${name(start)}:${name(end)} · ${state}`,
        detail: `Outline level ${level} · ${hidden} of ${size} hidden${summary}.${sample} Change groups in Excel.`
      }
    }
  }
  if (partial) yield { kind: 'warning', limited: true, label: `Some ${axis} groups may be missing on this large sheet.` }
}

function origin(ref?: string) {
  const p = ref && cellRef(ref)
  return p && p.row >= 0 && p.row < ROWS && p.column < COLS ? p : undefined
}

function* splits(head: string, grid: Grid): Generator<ExcelItem> {
  const views = elements(head, 'sheetView', 17)
  if (views.length > 16) yield { kind: 'warning', limited: true, label: 'Only the first 16 sheet views were checked for splits.' }
  for (const view of views.slice(0, 16)) {
    const pane = first(view.inner, 'pane')?.attrs
    if (!pane || (pane.state && pane.state !== 'split')) continue
    const x = Number(pane.xSplit ?? 0)
    const y = Number(pane.ySplit ?? 0)
    if (!Number.isFinite(x + y) || x < 0 || y < 0 || (!x && !y)) continue
    const top = origin(view.attrs.topLeftCell) ?? { row: 0, column: 0 }
    const lower = origin(pane.topLeftCell)
    const positions = [x && `x ${x} twips`, y && `y ${y} twips`].filter(Boolean)
    const panes: Excerpt[][] = []
    const ranges: string[] = []
    const selections = elements(view.inner, 'selection', 4)
    for (const bottom of y ? [false, true] : [false]) {
      const band: Excerpt[] = []
      for (const right of x ? [false, true] : [false]) {
        const key = (bottom ? 'bottom' : 'top') + (right ? 'Right' : 'Left')
        const row = bottom && lower ? lower.row : top.row
        const column = right && lower ? lower.column : top.column
        const p = { row, column, rows: Math.min(ROWS - row, 3), columns: Math.min(COLS - column, x ? 2 : 4) }
        const selected = selections.find(s => (s.attrs.pane ?? 'topLeft') === key)?.attrs.sqref
        const active = key === (pane.activePane ?? 'topLeft')
        ranges.push(`${key.replace(/([LR])/, ' $1').toLowerCase()} ${extent(p)}${active ? ' (active)' : ''}${selected ? ', selection ' + short(selected, 80) : ''}`)
        band.push(p)
      }
      panes.push(band)
    }
    yield {
      kind: 'split', anchor: lower ?? top, limited: true,
      label: `Split view · ${(x ? 2 : 1) * (y ? 2 : 1)} panes`,
      detail: `${positions.join(' · ')}. ${lower ? 'Raw excerpts' : 'No saved scroll origin. Raw excerpts from the first pane'} · ${ranges.join(' · ')}. Scroll panes separately in Excel.`,
      src: grid && !grid.hidden ? preview(grid, panes) : undefined
    }
  }
}

function destination(url: string, sheets: Map<string, string>) {
  const internal = /^#gid=([^&]+)&range=(.*)$/.exec(url)
  if (internal && sheets.has(internal[1])) return { detail: short(sheets.get(internal[1]) + '!' + internal[2], 512) }
  if (/^mailto:[^\s?@]+@[^\s?@]+$/i.test(url)) return { detail: short(url, 512) }
  if (url.startsWith('#')) return { detail: short(url, 512) }
  if (url.length <= 2048 && /^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url)
      if (!parsed.username && !parsed.password) return { url: parsed.href, detail: parsed.href }
    } catch { /* Keep broken links visible without making them actionable. */ }
  }
  return { detail: 'Open this link in Excel.', limited: true }
}

export const readLayout: ExcelReader = ctx => {
  const items: ExcelItem[] = []
  const { workbook, report } = ctx.source
  const names = new Map(report.sheets.map(s => [s.id, s.name]))
  const styles = formatContext(ctx)
  let previews = 0
  function add(item: ExcelItem) {
    if (items.length >= 512) {
      items.push({ kind: 'warning', limited: true, label: 'More Excel groups, panes, links or rules are available in Excel.' })
      return false
    }
    if (item.src && ++previews > 64) {
      item.src = undefined
      item.detail = (item.detail ?? '') + ' Preview limit reached.'
    }
    items.push(item)
    return true
  }
  for (const link of report.links) {
    const sheet = names.get(link.sheet)
    if (!sheet || link.row < 0 || link.row >= ROWS || link.column < 0 || link.column >= COLS) continue
    const anchor = { row: link.row, column: link.column }
    const target = destination(link.url, names)
    const tip = link.tooltip ? ` · ${short(link.tooltip, 160)}` : ''
    if (!add({ kind: 'link', sheet, anchor, label: `Link on ${address(anchor)}${tip}`, ...target })) return items
  }
  for (const sheet of ctx.sheets) {
    if (!sheet.id) continue
    const xml = sheet.xml
    const start = openTag(xml, 'sheetData')
    const head = start ? xml.slice(0, start.index) : xml
    const end = /<\/(?:[\w.-]+:)?sheetData\s*>/g
    end.lastIndex = start?.end ?? 0
    const tail = start && !start.selfClosing && end.test(xml) ? xml.slice(end.lastIndex) : xml
    // work-kit removes the hidden bit for rows owned by a saved filter.
    // Keep those rows masked in pane and crossing column previews as well.
    const filter = openTag(tail, 'filterState')
    const filterAttrs = filter && attrs(filter.attrs)
    const masked = [filterAttrs?.owned, filterAttrs?.filtered].join(' ')
    const grid = { ...workbook.sheets[sheet.id], filtered: new Set(masked.slice(0, 64000).match(/\d+/g)?.map(Number)) }
    if (masked.length > 64000) {
      grid.hidden = 1
      if (!add({ kind: 'warning', sheet: sheet.name, label: 'Too many filtered rows to preview groups and panes.', limited: true })) return items
    }
    const readers = [splits(head, grid), groups(head, grid, false)]
    if (xml.includes('outlineLevel')) readers.push(groups(xml, grid, true))
    if (tail.includes('conditionalFormatting')) readers.push(formats(tail, sheet.id, sheet.name, styles))
    for (const reader of readers) {
      for (const item of reader) if (!add({ ...item, sheet: sheet.name })) return items
    }
  }
  return items
}
