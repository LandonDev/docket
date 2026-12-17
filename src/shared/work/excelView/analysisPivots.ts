import type { ExcelContext, ExcelItem, SheetPart } from './types'
import { attrs, elements, first, type El } from './xml'
import { localRange, plain, savedCell } from './analysisCells'

const on = (v?: string) => v === '1' || v === 'true'
const fieldLimit = 128,
  memberLimit = 1024

/** The cell block Excel saved, never a roll-up of underlying cache records. */
export function results(ctx: ExcelContext, tab: SheetPart, ref?: string) {
  const r = localRange(ref)
  if (!r) return { range: 'Range unavailable', text: 'No saved range.' }
  const { startRow: row, startColumn: column, endRow, endColumn } = r
  const rows: string[] = []
  let found = false,
    hidden = false
  for (let i = row; i <= Math.min(row + 15, endRow); i++) {
    const values: string[] = []
    for (let j = column; j <= Math.min(column + 9, endColumn); j++) {
      const cell = savedCell(ctx, tab, i, j)
      if (cell === undefined) hidden = true
      const v = plain(cell, 32)
      if (v) found = true
      values.push(v || '—')
    }
    rows.push(`${i + 1}  ${values.join(' | ')}`)
  }
  const cut = endRow - row >= 16 || endColumn - column >= 10
  return {
    anchor: { row, column, endRow: endRow + 1, endColumn: endColumn + 1 },
    range: ref,
    text: [
      cut ? 'Preview of up to 16 rows and 10 columns.' : '',
      hidden ? 'Hidden rows and columns omitted.' : '',
      found ? rows.join('\n') : 'No saved results in this preview.'
    ]
      .filter(Boolean)
      .join('\n')
  }
}

interface CacheField {
  name: string
  members: string[]
}
interface Cache {
  fields: CacheField[]
  id?: string
  cut: boolean
}

function readCache(xml: string): Cache {
  const fields = elements(first(xml, 'cacheFields')?.inner ?? '', 'cacheField', fieldLimit + 1)
  const id = first(first(xml, 'extLst')?.inner ?? '', 'pivotCacheDefinition')?.attrs.pivotCacheId
  let remaining = 8192
  const parsed = fields.slice(0, fieldLimit).map((field) => {
    const members: string[] = []
    // The item index spans mixed types. Keep blank entries in place.
    const source = first(field.inner, 'sharedItems')?.inner ?? ''
    for (const m of source.matchAll(/<(?:[\w.-]+:)?([snbdme])(?=[\s/>])([^<>]*)>/g)) {
      if (members.length >= memberLimit || !remaining) break
      remaining--
      const v = attrs(m[2]!).v
      members.push(
        m[1] === 'm' ? '(blank)' : m[1] === 'b' ? (on(v) ? 'True' : 'False') : plain(v, 48)
      )
    }
    return { name: plain(field.attrs.name), members }
  })
  return { fields: parsed, id, cut: fields.length > fieldLimit }
}

function pivot(ctx: ExcelContext, tab: SheetPart, xml: string, cache?: Cache): ExcelItem {
  const root = first(xml, 'pivotTableDefinition')
  const block = results(ctx, tab, first(xml, 'location')?.attrs.ref)
  const fields = elements(xml, 'pivotField', fieldLimit)
  const name = (index: number) =>
    plain(fields[index]?.attrs.name) ||
    cache?.fields[index]?.name ||
    (index === -2 ? 'Values' : Number.isInteger(index) ? `Field ${index + 1}` : 'Unknown field')
  const axes = (tag: string) =>
    elements(first(xml, tag)?.inner ?? '', 'field', 16).map((f) => name(Number(f.attrs.x)))
  const measures = elements(xml, 'dataField', 16).map(
    ({ attrs: a }) => plain(a.name) || [plain(a.subtotal) || 'sum', name(Number(a.fld))].join(' ')
  )
  const filters = elements(xml, 'pageField', 16).map(({ attrs: a }) => {
    const i = Number(a.fld)
    const items = elements(fields[i]?.inner ?? '', 'item', memberLimit + 1)
    const caption = (el?: El) =>
      plain(el?.attrs.n) || cache?.fields[i]?.members[Number(el?.attrs.x)]
    let selected = !fields[i] || items.length > memberLimit ? 'Selection unavailable' : 'All'
    if (a.item !== undefined && a.item !== '1048832')
      selected =
        (Number(a.item) < memberLimit && caption(items[Number(a.item)])) || 'Selection unavailable'
    else if (
      items.some((it) => on(it.attrs.h)) ||
      on(fields[i]?.attrs.multipleItemSelectionAllowed)
    ) {
      const visible = items.filter((it) => !on(it.attrs.h) && it.attrs.x !== undefined)
      const names = visible.slice(0, 12).map(caption)
      selected =
        items.length > memberLimit || !names.length || names.some((n) => !n)
          ? 'Selection unavailable'
          : names.join(', ') + (visible.length > 12 ? ' …' : '')
    }
    return name(i) + ' = ' + selected
  })
  const describe = (title: string, list: string[]) =>
    list.length ? title + ' ' + list.join(', ') + '.' : ''
  const detail = [
    describe('Rows', axes('rowFields')),
    describe('Columns', axes('colFields')),
    describe('Values', measures),
    describe('Filters', filters),
    describe('Fields', cache?.fields.slice(0, 16).map((f) => f.name) ?? []),
    !cache && 'Field cache unavailable.',
    (cache?.cut || (cache?.fields.length ?? 0) > 16) && 'Field list shortened.',
    'Saved results only. Change filters or refresh in Excel.'
  ]
    .filter(Boolean)
    .join(' ')
  return {
    kind: 'pivot',
    sheet: tab.name,
    anchor: block.anchor,
    label: `Pivot table · ${plain(root?.attrs.name) || 'Unnamed'} · ${block.range}`,
    detail: detail + '\n' + block.text,
    limited: true
  }
}

// A table slicer saves its choices in the source table's AutoFilter.
function tableSelection(table: El | undefined, source: string) {
  if (!table) return
  const index = elements(table.inner, 'tableColumn', fieldLimit).findIndex(
    (c) => c.attrs.name === source
  )
  if (index < 0) return
  const filter = first(table.inner, 'autoFilter')
  if (!filter) return
  const cols = elements(filter.inner, 'filterColumn', fieldLimit + 1)
  const column = cols.find((c) => Number(c.attrs.colId) === index)
  if (!column) return cols.length > fieldLimit ? undefined : 'All selected.'
  const filters = first(column.inner, 'filters')
  if (!filters || first(filters.inner, 'dateGroupItem')) return
  const labels = elements(filters.inner, 'filter', 17).map((f) => plain(f.attrs.val, 48))
  if (on(filters.attrs.blank)) labels.push('(blank)')
  if (labels.length)
    return 'Selected · ' + labels.slice(0, 16).join(', ') + (labels.length > 16 ? ' …' : '')
  return undefined
}

function selection(
  xml: string,
  caches: Map<string, Cache>,
  byName: Map<string, Cache>,
  tables: Map<string, El>
) {
  const root = first(xml, 'slicerCacheDefinition')
  const source = plain(root?.attrs.sourceName)
  const tableId = first(xml, 'tableSlicerCache')?.attrs.tableId
  if (tableId)
    return {
      source,
      text: tableSelection(tables.get(tableId), source) ?? 'Table filter unavailable.'
    }
  const table = first(xml, 'tabular')
  const link = first(xml, 'pivotTable')?.attrs.name
  const id = table?.attrs.pivotCacheId
  const cache =
    (link && byName.get(link)) ||
    [...caches.values()].find((c) => id && c.id === id) ||
    caches.get(id ?? '')
  const members = cache?.fields.find((f) => f.name === source)?.members
  const items = elements(table?.inner ?? '', 'i', memberLimit + 1)
  const selected = items.filter((i) => on(i.attrs.s))
  let text = 'Selection unavailable.'
  if (items.length > memberLimit) text = 'Selection exceeds the preview limit.'
  else if (selected.length) {
    const labels = selected
      .slice(0, 16)
      .map((i) => members?.[Number(i.attrs.x)] || plain(i.attrs.c))
    const count =
      selected.length === items.length
        ? 'All selected'
        : `${selected.length} of ${items.length} selected`
    text = labels.every(Boolean)
      ? count + ' · ' + labels.join(', ') + (selected.length > 16 ? ' …' : '')
      : count + '. Item labels unavailable.'
  } else if (first(xml, 'olap')) {
    const picks = elements(xml, 'selection', 17)
    const labels = picks
      .slice(0, 16)
      .map((p) => plain(p.attrs.n?.slice(-200).match(/\[([^\]]+)\]$/)?.[1]))
    if (labels.length && labels.every(Boolean))
      text = 'Selected · ' + labels.join(', ') + (picks.length > 16 ? ' …' : '')
  }
  return { source, text }
}

export function pivotItems(
  ctx: ExcelContext,
  workbook: string,
  read: (part: string) => string
): ExcelItem[] {
  const out: ExcelItem[] = []
  const caches = new Map<string, Cache>(),
    byName = new Map<string, Cache>()
  const definitions = new Map<string, Cache>()
  function load(part?: string) {
    if (!part || !/\.xml$/i.test(part)) return
    if (!definitions.has(part) && definitions.size < 32)
      definitions.set(part, readCache(read(part)))
    return definitions.get(part)
  }
  const links = ctx.rels(workbook)
  for (const { attrs: a } of elements(read(workbook), 'pivotCache', 32)) {
    const rel = links.get(a['r:id'] ?? '')
    const cache = rel && !rel.external && rel.type === 'pivotCacheDefinition' && load(rel.target)
    if (cache && a.cacheId) caches.set(a.cacheId, cache)
  }
  const slicers: { tab: SheetPart; el: El }[] = []
  tabs: for (const tab of ctx.sheets) {
    for (const rel of tab.rels.values()) {
      if (rel.external || !/\.xml$/i.test(rel.target)) continue
      if (out.length + slicers.length >= 96) {
        out.push({
          kind: 'warning',
          limited: true,
          label: 'More pivot tables or slicers remain in Excel.'
        })
        break tabs
      }
      if (rel.type === 'pivotTable') {
        const xml = read(rel.target)
        const a = first(xml, 'pivotTableDefinition')?.attrs
        const local = [...ctx.rels(rel.target).values()].find(
          (r) => !r.external && r.type === 'pivotCacheDefinition'
        )
        const cache = load(local?.target) ?? caches.get(a?.cacheId ?? '')
        if (cache && a?.name) byName.set(a.name, cache)
        out.push(pivot(ctx, tab, xml, cache))
      } else if (rel.type === 'slicer') {
        for (const el of elements(read(rel.target), 'slicer', 97)) {
          if (out.length + slicers.length >= 96) {
            out.push({ kind: 'warning', limited: true, label: 'More slicers remain in Excel.' })
            break tabs
          }
          slicers.push({ tab, el })
        }
      }
    }
  }
  if (!slicers.length) return out
  const tables = new Map<string, El>()
  for (const part of ctx.names.filter((p) => /\/tables\/[^/]+\.xml$/i.test(p)).slice(0, 64)) {
    const table = first(read(part), 'table')
    if (table?.attrs.id) tables.set(table.attrs.id, table)
  }
  const choices = new Map<string, ReturnType<typeof selection>>()
  for (const part of ctx.names.filter((p) => /\/slicerCaches\/[^/]+\.xml$/i.test(p)).slice(0, 96)) {
    const xml = read(part)
    const name = first(xml, 'slicerCacheDefinition')?.attrs.name
    if (name) choices.set(name, selection(xml, caches, byName, tables))
  }
  for (const { tab, el } of slicers) {
    const saved = choices.get(el.attrs.cache ?? '')
    const caption = plain(el.attrs.caption) || saved?.source || plain(el.attrs.name)
    out.push({
      kind: 'slicer',
      sheet: tab.name,
      label: 'Slicer · ' + caption,
      limited: true,
      detail: (saved?.text ?? 'Selection unavailable.') + ' Change filters in Excel.'
    })
  }
  return out
}
