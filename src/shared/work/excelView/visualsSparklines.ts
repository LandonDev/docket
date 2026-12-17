import { CellValueType } from '@univerjs/core'
import { fromExcelColour, resolveColour, type OfficeTheme } from 'work-kit/format/theme'
import type { ExcelItem, SheetPart } from './types'
import { elements, first, unescapeXml, type Attrs, type El } from './xml'
import { address, grid, round, svg, yes, type Visuals } from './visualsCommon'

interface Series {
  item: ExcelItem
  data: (number | null)[]
  min: number
  max: number
}

function series(
  state: Visuals,
  sheet: SheetPart,
  spark: El,
  group: Attrs,
  label: string
): Series | undefined {
  const target = first(spark.inner, 'sqref')?.inner ?? ''
  const anchor = address(target)
  const item: ExcelItem = { kind: 'sparkline', sheet: sheet.name, label, anchor }
  function skip(detail: string) {
    state.emit({ ...item, limited: true, detail })
    return undefined
  }
  if (!anchor) return skip('Missing or invalid sparkline position.')
  const ref = unescapeXml(first(spark.inner, 'f')?.inner ?? '')
    .trim()
    .replace(/^=/, '')
  // One local A1 range only. Never evaluate a formula, reference a file or expose its path.
  if (/[\[\]]/.test(ref)) return skip('External or structured sparkline reference skipped.')
  const match =
    /^(?:(?:'((?:[^']|''){1,128})'|([^'!:\s]{1,64}))!)?(\$?[a-z]{1,3}\$?\d{1,7})(?::(\$?[a-z]{1,3}\$?\d{1,7}))?$/i.exec(
      ref
    )
  if (!match) return skip('The sparkline needs a saved row or column of numbers.')
  const tab = match[1]?.replace(/''/g, "'") ?? match[2]
  const source = tab
    ? state.ctx.sheets.find((s) => s.name.toLowerCase() === tab.toLowerCase())
    : sheet
  const ws = source && grid(state.ctx, source)
  if (!ws) return skip('The sparkline source sheet is unavailable.')
  const a = address(match[3]!),
    b = address(match[4] ?? match[3]!)
  if (!a || !b || (a.row !== b.row && a.column !== b.column))
    return skip('Expected one row or column for this sparkline.')
  const length = Math.abs(b.row - a.row) + Math.abs(b.column - a.column) + 1
  if (length > 1024 || length > state.points)
    return skip('Sparkline range exceeds the display limit.')
  state.points -= length
  const data: Series['data'] = []
  let min = Infinity,
    max = -Infinity,
    missing = false
  for (let i = 0; i < length; i++) {
    const row = Math.min(a.row, b.row) + (a.row === b.row ? 0 : i)
    const column = Math.min(a.column, b.column) + (a.column === b.column ? 0 : i)
    if (!yes(group.displayHidden) && (ws.rowData?.[row]?.hd || ws.columnData?.[column]?.hd))
      continue
    const cell = ws.cellData?.[row]?.[column]
    const value = cell?.v
    let n: number | null = null
    if (typeof value === 'number' && cell?.t !== CellValueType.BOOLEAN && Number.isFinite(value))
      n = value
    else if (cell?.f || cell?.si || (value != null && value !== '')) missing = true
    else if (group.displayEmptyCellsAs === 'zero') n = 0
    if (n !== null) {
      min = Math.min(min, n)
      max = Math.max(max, n)
    }
    data.push(n)
  }
  if (min === Infinity) return skip('No saved numeric values to plot.')
  const notes: string[] = []
  if (missing) notes.push('Some cells lack a saved number.')
  if (yes(group.dateAxis)) notes.push('Dates are evenly spaced.')
  const dest = grid(state.ctx, sheet)?.cellData?.[anchor.row]?.[anchor.column]
  if ((dest?.v != null && dest.v !== '') || dest?.f) {
    notes.push('The cell already has a value. See the sparkline here.')
    item.overlay = false
  } else item.overlay = true
  item.limited = notes.length > 0
  const sample =
    data
      .slice(0, 24)
      .map((v) => v ?? '–')
      .join(', ') + (data.length > 24 ? '…' : '')
  item.detail = [ref, sample, ...notes].join(' · ')
  return { item, data, min, max }
}

function palette(theme: OfficeTheme, xml: string) {
  function color(name: string, fallback: string) {
    const a = first(xml, 'color' + name)?.attrs
    if (a?.rgb && /^(?:[\da-f]{2})?[\da-f]{6}$/i.test(a.rgb)) return '#' + a.rgb.slice(-6)
    const slot = fromExcelColour(Number(a?.theme), Number(a?.tint ?? 0))
    return slot ? resolveColour(slot, theme, 'excel') : fallback
  }
  const base = color('Series', '#376092')
  return {
    base,
    axis: color('Axis', '#000000'),
    negative: color('Negative', '#C00000'),
    markers: color('Markers', base),
    high: color('High', base),
    low: color('Low', base),
    first: color('First', base),
    last: color('Last', base)
  }
}

function plot(
  s: Series,
  group: Attrs,
  colors: ReturnType<typeof palette>,
  groupMin: number,
  groupMax: number
) {
  const { data } = s
  const line = !group.type || group.type === 'line'
  const winLoss = group.type === 'stacked'
  const min =
    group.minAxisType === 'group'
      ? groupMin
      : group.minAxisType === 'custom'
        ? Number(group.manualMin)
        : s.min
  const max =
    group.maxAxisType === 'group'
      ? groupMax
      : group.maxAxisType === 'custom'
        ? Number(group.manualMax)
        : s.max
  const lo = winLoss ? -1 : line || group.minAxisType === 'custom' ? min : Math.min(0, min)
  const hi = winLoss ? 1 : line || group.maxAxisType === 'custom' ? max : Math.max(0, max)
  if (!Number.isFinite(hi - lo) || hi < lo) return
  const y = (v: number) =>
    hi === lo ? 12 : round(2 + 20 * ((hi - Math.max(lo, Math.min(hi, v))) / (hi - lo)))
  const zero = y(0)
  const width = 96 / data.length
  const weight = (Number(group.lineWeight) * 4) / 3
  const stroke = weight >= 0.25 && weight <= 12 ? round(weight) : 1.5
  let path = '',
    marks = '',
    move = true
  const span = group.displayEmptyCellsAs === 'span'
  const singlePoint = span && data.filter((v) => v !== null).length === 1
  const axis =
    yes(group.displayXAxis) && lo <= 0 && hi >= 0
      ? `<path d="M2 ${zero}H98" stroke="${colors.axis}" stroke-width="1"/>`
      : ''
  for (const [i, v] of data.entries()) {
    if (v === null) {
      if (!span) move = true
      continue
    }
    const k = yes(group.rightToLeft) ? data.length - 1 - i : i
    const x = round(
      2 + (line && data.length > 1 ? (96 * k) / (data.length - 1) : (k + 0.5) * width)
    )
    const top = y(winLoss ? Math.sign(v) : v)
    const highlight =
      (yes(group.first) && i === 0 && colors.first) ||
      (yes(group.last) && i === data.length - 1 && colors.last) ||
      (yes(group.high) && v === s.max && colors.high) ||
      (yes(group.low) && v === s.min && colors.low) ||
      (yes(group.negative) && v < 0 && colors.negative)
    if (line) {
      path += `${move ? 'M' : 'L'}${x} ${top}`
      const isolated = singlePoint || (!span && move && data[i + 1] == null)
      if (highlight || yes(group.markers) || isolated)
        marks += `<circle cx="${x}" cy="${top}" r="1.9" fill="${highlight || (isolated ? colors.base : colors.markers)}"/>`
      move = false
    } else if (top !== zero) {
      marks += `<rect x="${round(x - width * 0.38)}" y="${Math.min(top, zero)}" width="${round(width * 0.76)}" height="${round(Math.abs(zero - top))}" fill="${highlight || colors.base}"/>`
    }
  }
  if (path)
    path = `<path d="${path}" fill="none" stroke="${colors.base}" stroke-width="${stroke}" stroke-linejoin="round" stroke-linecap="round"/>`
  return svg(100, 24, axis + path + marks)
}

export function sparklines(state: Visuals, sheet: SheetPart, xml: string) {
  const groups = elements(xml, 'sparklineGroup', 2001)
  if (groups.length > 2000)
    state.emit({
      kind: 'warning',
      sheet: sheet.name,
      limited: true,
      label: 'Too many sparkline groups to display.'
    })
  for (const g of groups) {
    if (!state.remaining) return
    const type = g.attrs.type ?? 'line'
    const label =
      type === 'column'
        ? 'Column sparkline'
        : type === 'stacked'
          ? 'Win/loss sparkline'
          : 'Line sparkline'
    if (!['line', 'column', 'stacked'].includes(type)) {
      state.emit({
        kind: 'sparkline',
        sheet: sheet.name,
        label: 'Unsupported sparkline type.',
        limited: true
      })
      continue
    }
    const colors = palette(state.theme, g.inner)
    const list: Series[] = []
    let low = Infinity,
      high = -Infinity
    for (const spark of elements(g.inner, 'sparkline', state.remaining)) {
      const s = series(state, sheet, spark, g.attrs, label)
      if (!s) continue
      list.push(s)
      low = Math.min(low, s.min)
      high = Math.max(high, s.max)
    }
    for (const s of list) {
      const src = plot(s, g.attrs, colors, low, high)
      state.emit(
        src
          ? { ...s.item, src }
          : { ...s.item, limited: true, overlay: false, detail: 'Invalid sparkline axis limits.' }
      )
      if (!state.remaining) return
    }
  }
}
