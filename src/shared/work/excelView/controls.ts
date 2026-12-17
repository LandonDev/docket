import type { ExcelAnchor, ExcelContext, ExcelItem, ExcelReader, SheetPart } from './types'
import { attrs, cellRef, elements, first, unescapeXml, type El } from './xml'

type State = NonNullable<ExcelItem['state']>
const MAX_ITEMS = 10_000
const MAX_BAGS = 16_384
const MAX_STYLES = 65_536
const MAX_ROWS = 1_048_576
const MAX_COLS = 16_384

function warning(label: string, sheet?: string): ExcelItem {
  return { kind: 'warning', label, limited: true, sheet }
}

function index(value?: string): number {
  return value && /^\d+$/.test(value.trim()) ? Number(value) : -1
}

function valid(row: number, column: number): boolean {
  return row >= 0 && row < MAX_ROWS && column >= 0 && column < MAX_COLS
}

function booleanState(value?: string): State {
  switch (value?.trim().toLowerCase()) {
    case 'true': case '1': return 'checked'
    case 'false': case '0': return 'unchecked'
    default: return 'unknown'
  }
}

export function checkboxMapping(bags: El[]) {
  const ids = bags.map(bag => {
    const key = bag.attrs.type === 'XFComplement' ? 'XFControls' : 'CellControl'
    return index(elements(bag.inner, 'bagId', 32).find(id => id.attrs.k === key)?.inner)
  })
  const mapper = bags.find(bag => bag.attrs.type === 'XFComplements')
  const array = elements(mapper?.inner ?? '', 'a', 32).find(a => a.attrs.k === 'MappedFeaturePropertyBags')
  return elements(array?.inner ?? '', 'bagId', MAX_STYLES + 1).map(id => {
    const xf = index(id.inner)
    const controls = ids[xf]
    return bags[xf]?.attrs.type === 'XFComplement' && bags[controls]?.attrs.type === 'XFControls'
      && bags[ids[controls]]?.attrs.type === 'Checkbox'
  })
}

// xfComplement.i indexes the mapper's array, NOT the workbook's bag table.
// Resolve the graph once, even if many styles share the same complement.
function checkboxStyles(ctx: ExcelContext, items: ExcelItem[]): Set<number> {
  const styles = new Set<number>()
  const root = [...ctx.rels('').values()].find(r => !r.external && r.type === 'officeDocument')
  const links = [...ctx.rels(root?.target ?? 'xl/workbook.xml').values()]
  const bagsRel = links.find(r => r.type.toLowerCase() === 'featurepropertybag')
  const path = bagsRel?.target ?? 'xl/featurePropertyBag/featurePropertyBag.xml'
  if (!bagsRel && !ctx.names.includes(path)) return styles
  const xml = !bagsRel?.external && ctx.text(path)
  const bags = elements(xml || '', 'bag', MAX_BAGS + 1)
  if (!xml || bags.length > MAX_BAGS) {
    items.push(warning('Excel cell controls could not be read.'))
    return styles
  }
  if (!bags.some(b => b.attrs.type === 'Checkbox')) return styles
  const mapped = checkboxMapping(bags)
  const styleRel = links.find(r => r.type === 'styles')
  const sheet = !styleRel?.external && ctx.text(styleRel?.target ?? 'xl/styles.xml')
  const xfs = elements(first(sheet || '', 'cellXfs')?.inner ?? '', 'xf', MAX_STYLES + 1)
  for (const [id, xf] of xfs.entries()) {
    const ref = first(xf.inner, 'xfComplement')
    if (ref && mapped[index(ref.attrs.i)]) styles.add(id)
  }
  if (!mapped.some(Boolean) || !styles.size || xfs.length > MAX_STYLES || mapped.length > MAX_STYLES) {
    items.push(warning('Some Excel checkbox formats could not be matched to cells.'))
  }
  return styles
}

/** Scan only serialized cells, without an elements array or a walk over a sheet's dimensions. */
export function* checkboxCells(xml: string, styles: Set<number>) {
  // Inherited styles only apply to cells actually present in the file. Never
  // expand a formatted column into a million inferred, unanswered checkboxes.
  const columns = new Map<number, number>()
  let last = 0
  for (const { attrs: a } of elements(first(xml, 'cols')?.inner ?? '', 'col', MAX_COLS)) {
    const start = index(a.min), end = index(a.max)
    if (start <= last || end < start || end > MAX_COLS) continue
    last = end
    const style = index(a.style)
    if (styles.has(style)) {
      for (let i = start - 1; i < end; i++) columns.set(i, style)
    }
  }
  const data = first(xml, 'sheetData')?.inner ?? ''
  const tags = /<(?:[\w.-]+:)?(row|c)(?=[\s/>])/g
  const close = /<\/(?:[\w.-]+:)?c>/g
  let row = -1, column = -1, rowStyle = -1
  let tag: RegExpExecArray | null
  while ((tag = tags.exec(data))) {
    const end = data.indexOf('>', tags.lastIndex)
    if (end < 0) break
    const a = attrs(data.slice(tags.lastIndex, end))
    tags.lastIndex = end + 1
    if (tag[1] === 'row') {
      row = a.r ? index(a.r) - 1 : row + 1
      rowStyle = index(a.s)
      column = -1
      continue
    }
    const ref = a.r ? cellRef(a.r) : { row, column: column + 1 }
    if (!ref || !valid(ref.row, ref.column)) continue
    column = ref.column
    const inherited = rowStyle >= 0 ? rowStyle : columns.get(column) ?? 0
    if (!styles.has(a.s ? index(a.s) : inherited)) continue
    let inner = ''
    if (data[end - 1] !== '/') {
      close.lastIndex = end + 1
      const stop = close.exec(data)
      if (!stop) break
      inner = data.slice(end + 1, stop.index)
      tags.lastIndex = close.lastIndex
    }
    yield { ref, inner, type: a.t }
  }
}

function cellControls(xml: string, sheet: string, styles: Set<number>, items: ExcelItem[]) {
  for (const { ref, inner, type } of checkboxCells(xml, styles)) {
    if (items.length >= MAX_ITEMS) break
    const saved = first(inner, 'v')?.inner
    const state = type === 'b' ? booleanState(saved) : 'unknown'
    const unknown = state === 'unknown'
    items.push({
      kind: 'checkbox', sheet, anchor: ref, state, label: `Checkbox, ${state}`,
      detail: unknown ? 'No saved Boolean answer.' : undefined,
      overlay: !unknown || (!saved && !first(inner, 'is') && !first(inner, 'f')),
      limited: unknown
    })
  }
}

function child(el: El | undefined, name: string): string | undefined {
  const value = el && first(el.inner, name)?.inner
  return value !== undefined ? unescapeXml(value).trim() : undefined
}

function flag(value?: string) {
  return value !== undefined && /^(?:1|t|true|yes|on|)$/i.test(value)
}

function savedState(value: string): State {
  switch (value.toLowerCase()) {
    case 'mixed': case '2': return 'mixed'
    case 'checked': return 'checked'
    case 'unchecked': return 'unchecked'
    default: return booleanState(value)
  }
}

function corners(values: number[]): ExcelAnchor | undefined {
  const [column, x, row, y, endColumn, endX, endRow, endY] = values
  if (values.length !== 8 || !valid(row, column) || !valid(endRow, endColumn)
    || !values.every(n => Number.isFinite(n) && n >= 0 && n < MAX_ROWS)
    || endRow < row || endColumn < column
    || (endRow === row && endY <= y) || (endColumn === column && endX <= x)) return undefined
  return { column, x, row, y, endColumn, endX, endRow, endY }
}

function vmlAnchor(client: El): ExcelAnchor | undefined {
  const anchor = child(client, 'Anchor')
  if (!anchor || anchor.length > 200) return undefined
  return corners(anchor.split(',').map(v => index(v)))
}

function drawingAnchor(xml: string): ExcelAnchor | undefined {
  const point = (name: string) => {
    const el = first(xml, name)
    return [index(child(el, 'col')), index(child(el, 'colOff') ?? '0') / 9525,
      index(child(el, 'row')), index(child(el, 'rowOff') ?? '0') / 9525]
  }
  return corners([...point('from'), ...point('to')])
}

function caption(text?: string) {
  if (!text) return undefined
  // Never return the original HTML in a VML text box or retain a slice of the sheet.
  const plain = text.slice(0, 8192).split('<').map((part, i) =>
    i === 0 ? part : part.slice(part.indexOf('>') + 1)).join('')
  return unescapeXml(plain).replace(/\s+/g, ' ').trim().slice(0, 256) || undefined
}

function shapeId(value?: string) {
  // Work-kit's XML unescaper also decodes the _x0000_ prefix.
  return /^(?:(?:_x0000_|\u0000)s)?(\d{1,10})$/i.exec(value ?? '')?.[1]
}

interface Form {
  type?: string
  name?: string
  caption?: string
  anchor?: ExcelAnchor
  disabled?: boolean
  hidden?: boolean
  activeX?: boolean
  password?: boolean
  states: State[]
  links: string[]
  value?: string
  incomplete?: boolean
}

function record(form: Form, type?: string, checked?: string, link?: string) {
  if (type && type.length <= 64) {
    if (form.type && form.type !== type.toLowerCase()) form.incomplete = true
    else form.type = type.toLowerCase()
  }
  if (checked !== undefined) form.states.push(savedState(checked))
  if (link && link.length <= 256) form.links.push(link.trim().replace(/^=/, ''))
  else if (link) form.incomplete = true
}

function readShape(shape: El, form: Form, client: El) {
  const field = (name: string) => child(client, name)
  record(form, client.attrs.ObjectType, field('Checked'), field('FmlaLink') ?? field('FmlaGroup'))
  form.anchor ??= vmlAnchor(client)
  form.caption ??= caption(first(shape.inner, 'textbox')?.inner)
  form.disabled ||= flag(field('Disabled')) || flag(shape.attrs.disabled) || booleanState(field('Enabled')) === 'unchecked'
  form.hidden ||= /(?:^|;)\s*(?:visibility\s*:\s*hidden|display\s*:\s*none)\s*(?:;|$)/i.test(shape.attrs.style ?? '')
  form.password ||= flag(field('SecretEdit')) || flag(field('PasswordEdit'))
  const value = field('Val') ?? field('Sel')
  if (index(value) >= 0) form.value = value?.slice(0, 12)
}

function readControl(control: El, form: Form, props?: El) {
  const pr = first(control.inner, 'controlPr')
  const a = props?.attrs
  form.name ??= control.attrs.name?.slice(0, 256)
  form.anchor = drawingAnchor(pr?.inner ?? control.inner) ?? form.anchor
  form.disabled ||= flag(control.attrs.disabled) || flag(pr?.attrs.disabled) || flag(a?.disabled) || booleanState(a?.enabled) === 'unchecked'
  form.hidden ||= booleanState(pr?.attrs.visible ?? control.attrs.visible) === 'unchecked'
  form.password ||= flag(a?.passwordEdit)
  record(form, a?.objectType, a?.checked, a?.fmlaLink ?? a?.fmlaGroup)
  if (pr?.attrs.linkedCell) record(form, undefined, undefined, pr.attrs.linkedCell)
  const value = a?.sel ?? a?.val
  if (index(value) >= 0) form.value = value?.slice(0, 12)
  if (a?.sel && index(a.sel) > 0 && index(a.sel) <= 256) {
    const selected = elements(props?.inner ?? '', 'item', 256)[index(a.sel) - 1]
    form.value = selected?.attrs.val?.slice(0, 128) ?? form.value
  }
}

const names = new Map(Object.entries({
  checkbox: 'Checkbox', radio: 'Radio button', button: 'Button', drop: 'Drop-down',
  gbox: 'Group box', label: 'Label', list: 'List box', scroll: 'Scroll bar', spin: 'Spin button',
  edit: 'Edit box', editbox: 'Edit box', dialog: 'Dialog'
}))

// Only local single-cell references. A radio group's link is an ordinal, not a Boolean.
function linkedCell(ctx: ExcelContext, sheet: SheetPart, link: string) {
  const split = link.lastIndexOf('!')
  const name = split < 0 ? sheet.name : link.slice(0, split).replace(/^'(.*)'$/, '$1').replace(/''/g, "'")
  const ref = cellRef(link.slice(split + 1))
  if (!ref || !valid(ref.row, ref.column) || /[\[\]]/.test(name)) return undefined
  const tab = name === sheet.name ? sheet : ctx.sheets.find(s => s.name.toLowerCase() === name.toLowerCase())
  if (!tab?.id) return undefined
  const cell = ctx.source.workbook.sheets[tab.id]?.cellData?.[ref.row]?.[ref.column]
  return { name: tab.name, ...ref, value: cell?.v }
}

function formItem(ctx: ExcelContext, sheet: SheetPart, form: Form): ExcelItem {
  const { anchor, type, activeX, hidden, disabled } = form
  const kind = !activeX && (type === 'checkbox' || type === 'radio' || type === 'button') ? type : 'control'
  const title = activeX ? 'ActiveX control' : names.get(type ?? '') ?? 'Unknown form control'
  const text = form.password || activeX ? undefined : form.caption
  const detail: string[] = []
  let limited = !!(activeX || !names.has(type ?? '') || !anchor || form.incomplete || form.password)
  if (activeX) detail.push('Open in Excel to inspect this control.')
  if (!anchor) detail.push('Position unavailable.')
  if (form.password) detail.push('Password hidden.')
  if (form.incomplete) detail.push('Some control properties are unavailable.')
  if (!form.password && !activeX && form.value !== undefined) detail.push(`Saved value ${form.value}.`)
  const links = new Set<string>()
  const states = new Set(form.states)
  for (const link of activeX ? [] : form.links.slice(0, 4)) {
    const cell = linkedCell(ctx, sheet, link)
    if (!cell) {
      limited = true
      detail.push('Linked cell unavailable.')
      continue
    }
    const key = JSON.stringify([cell.name, cell.row, cell.column])
    if (links.has(key)) continue
    links.add(key)
    detail.push(`Linked to ${link}.`)
    const v = cell.value
    if (kind === 'checkbox' && (v === 1 || v === 0 || typeof v === 'boolean')) {
      states.add(v ? 'checked' : 'unchecked')
    } else if (kind === 'radio' && typeof v === 'number') detail.push(`Group selection ${v}.`)
  }
  let state: State | undefined
  if (kind === 'checkbox' || kind === 'radio') {
    const conflict = states.size > 1 || links.size > 1 || form.links.length > 4
    state = conflict ? 'unknown' : [...states][0] ?? 'unknown'
    if (kind === 'radio' && state === 'mixed') state = 'unknown'
    if (state === 'unknown') {
      detail.push(conflict ? 'Saved states conflict.' : 'No reliable saved state.')
      limited = true
    }
  }
  const label = [title, text || form.name, state, disabled && 'disabled', hidden && 'hidden'].filter(Boolean).join(', ')
  return {
    sheet: sheet.name, kind, label, anchor, state, caption: text, limited,
    detail: detail.join(' ') || undefined,
    overlay: !!anchor && !hidden && !activeX && !form.password && names.has(type ?? '')
  }
}

interface Budget {
  parts: Set<string>
  records: number
  remaining: number
}

function forms(ctx: ExcelContext, sheet: SheetPart, xml: string, items: ExcelItem[], budget: Budget) {
  const byId = new Map<string, Form>()
  function get(id?: string): Form {
    const key = shapeId(id) ?? `anonymous-${byId.size}`
    let form = byId.get(key)
    if (!form) {
      form = { states: [], links: [] }
      byId.set(key, form)
    }
    return form
  }
  // No part may multiply work by being linked from many controls or sheets.
  function read(part: string) {
    if (budget.parts.has(part) || budget.remaining <= 0) return undefined
    budget.parts.add(part)
    let content
    try {
      content = ctx.text(part)
    } catch {
      // Keep independent VML or in-cell answers when an optional part is corrupt.
      return undefined
    }
    if (content) budget.remaining -= content.length
    return content
  }
  let warned = false
  for (const rel of sheet.rels.values()) {
    if (rel.type !== 'vmlDrawing') continue
    const vml = !rel.external && read(rel.target)
    if (!vml) {
      if (!warned) items.push(warning('Some legacy shapes could not be read.', sheet.name))
      warned = true
      continue
    }
    for (const shape of elements(vml, 'shape', budget.records + 1)) {
      if (--budget.records < 0) break
      const client = first(shape.inner, 'ClientData')
      const type = client?.attrs.ObjectType?.toLowerCase()
      if (!client || !type || ['note', 'pict', 'shape', 'rect', 'line', 'oval', 'arc', 'group', 'polygon', 'text'].includes(type)) continue
      readShape(shape, get(shape.attrs.spid ?? shape.attrs.id), client)
    }
    if (budget.records < 0) break
  }
  const controls = elements(xml, 'control', budget.records + 1)
  for (const control of controls) {
    if (--budget.records < 0) break
    const form = get(control.attrs.shapeId)
    const rel = sheet.rels.get(control.attrs['r:id'] ?? '')
    form.activeX ||= rel?.type === 'control' || /\/activeX\//i.test(rel?.target ?? '')
    const props = rel?.type === 'ctrlProp' && !rel.external && !form.activeX
      ? first(read(rel.target) ?? '', 'formControlPr') : undefined
    if (control.attrs['r:id'] && !props && !form.activeX) form.incomplete = true
    readControl(control, form, props)
  }
  if (controls.length && [...byId.values()].some(f => !f.activeX && (!f.anchor || !f.caption))) {
    const drawing = sheet.rels.get(first(xml, 'drawing')?.attrs['r:id'] ?? '')
    if (drawing?.type === 'drawing' && !drawing.external) {
      for (const el of elements(read(drawing.target) ?? '', 'twoCellAnchor', budget.records + 1)) {
        if (--budget.records < 0) break
        const id = shapeId(first(el.inner, 'compatExt')?.attrs.spid ?? first(el.inner, 'cNvPr')?.attrs.id)
        const form = id && byId.get(id)
        if (!form) continue
        form.anchor ??= drawingAnchor(el.inner)
        form.caption ??= caption(first(el.inner, 'txBody')?.inner)
      }
    }
  }
  for (const form of byId.values()) {
    if (items.length >= MAX_ITEMS) break
    items.push(formItem(ctx, sheet, form))
  }
}

export const readControls: ExcelReader = ctx => {
  const items: ExcelItem[] = []
  const budget: Budget = { parts: new Set(), records: 30_000, remaining: 24 * 1024 * 1024 }
  let styles = new Set<number>()
  try {
    styles = checkboxStyles(ctx, items)
  } catch {
    items.push(warning('Excel checkbox formats could not be read.'))
  }
  for (const sheet of ctx.sheets) {
    const legacy = [...sheet.rels.values()].some(rel => ['vmlDrawing', 'ctrlProp', 'control'].includes(rel.type))
    if (!legacy && !styles.size) continue
    try {
      // A VML-only sheet carries positions and answers in the drawing itself.
      const needsSheet = styles.size || [...sheet.rels.values()].some(r => r.type === 'control' || r.type === 'ctrlProp')
      let xml = ''
      if (needsSheet) {
        try {
          xml = sheet.xml
        } catch {
          items.push(warning('Could not check all cells for Excel controls.', sheet.name))
        }
      }
      if (legacy) forms(ctx, sheet, xml, items, budget)
      if (styles.size) cellControls(xml, sheet.name, styles, items)
    } catch {
      items.push(warning('Some Excel controls could not be read.', sheet.name))
    }
    if (items.length >= MAX_ITEMS || budget.records < 0 || budget.remaining <= 0) {
      items.push(warning('Excel control display limit reached. Some controls may be missing.'))
      break
    }
  }
  return items
}
