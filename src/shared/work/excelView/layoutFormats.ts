import { parseTheme, resolveColor, RESOURCE_NAMES } from 'work-kit/sheet/xlsx'
import type { ExcelContext, ExcelItem } from './types'
import { elements, first, openTag, rangeRef, unescapeXml, type El } from './xml'
import { picture, short } from './layoutPreview'

const MAX_RULES = 1024
const on = (s?: string) => s === '1' || s === 'true'
const off = (s?: string) => s === '0' || s === 'false'
const text = (s = '') => short(unescapeXml(s.slice(0, 512)).trim(), 160)
const words = (s: string) => short(s, 64).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()

// work-kit gives each mapped rule its source ordinal before sorting by priority.
// Consult that list only for workbooks with unmapped classic rules. This keeps
// future rule kinds visible without duplicating the importer's support table.
export function formatContext(ctx: ExcelContext) {
  const skipped = new Set(ctx.source.report.unsupported.filter(f => f.kind === 'conditionalFormatKinds').map(f => f.where))
  const imported = new Set<string>()
  if (skipped.size) {
    const saved = ctx.source.workbook.resources?.find(r => r.name === RESOURCE_NAMES.conditionalFormats)?.data
    if (saved && saved.length <= 4_000_000) {
      const sheets: Record<string, { cfId: string }[]> = JSON.parse(saved)
      for (const rules of Object.values(sheets)) for (const rule of rules.slice(0, MAX_RULES)) imported.add(rule.cfId)
    }
  }
  let theme: string[] | undefined
  let styles: El[] | undefined
  function color(el?: El) {
    if (!el) return
    theme ??= parseTheme(ctx.text('xl/theme/theme1.xml'))
    const hex = resolveColor(el.attrs, theme)
    return hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : undefined
  }
  function style(id?: string) {
    if (id === undefined || !/^\d{1,4}$/.test(id)) return
    styles ??= elements(first(ctx.text('xl/styles.xml') ?? '', 'dxfs')?.inner ?? '', 'dxf', MAX_RULES)
    return styles[Number(id)]
  }
  return { color, style, skipped, imported }
}
type Context = ReturnType<typeof formatContext>

function legend(colors: string[], bars: boolean) {
  if (!colors.length) return
  if (bars) {
    const [positive, negative] = colors
    const zero = negative ? 104 : 4
    const left = negative ? `<rect x="20" y="6" width="84" height="18" fill="${negative}"/>` : ''
    return picture(320, 30, `${left}<rect x="${zero}" y="6" width="186" height="18" fill="${positive}"/><path d="M${zero} 2v26" stroke="#808080"/>`)
  }
  return picture(320, 24, colors.map((c, i) =>
    `<rect x="${320 * i / colors.length}" width="${320 / colors.length}" height="24" fill="${c}"/>`
  ).join(''))
}

// A key for the threshold order, not a claim about which cells pass the rule.
function icons(count: number, reverse: boolean, name: string) {
  const marks = Array.from({ length: count }, (_, i) => {
    const rank = (reverse ? count - 1 - i : i) / (count - 1)
    const color = rank < 0.4 ? '#bd3830' : rank > 0.6 ? '#18754b' : '#a26b07'
    if (name === '3Stars' || name === '5Boxes') {
      const path = name === '3Stars' ? 'M0 -10 3 -3 10 -3 5 2 6 9 0 5 -6 9 -5 2 -10 -3 -3 -3Z' : 'M-8 -8H8V8H-8Z'
      const ink = name === '3Stars' ? '#a26b07' : '#565a61'
      return `<g transform="translate(${(i + 0.5) * 32} 13)"><clipPath id="p${i}"><path d="${path}"/></clipPath><rect x="-10" y="-10" width="${rank * 20}" height="20" clip-path="url(#p${i})" fill="${ink}"/><path d="${path}" fill="none" stroke="${ink}"/></g>`
    }
    const mark = name.endsWith('Arrows')
      ? `<path transform="rotate(${90 - rank * 180})" d="M-9 -3H1V-8L10 0 1 8V3H-9Z"/>`
      : name === '3Triangles' ? (rank === 0.5 ? '<path d="M-8 -2H8V2H-8Z"/>' : `<path transform="rotate(${rank ? 0 : 180})" d="M-9 7L0 -7 9 7Z"/>`)
      : '<circle r="8"/>'
    return `<g transform="translate(${(i + 0.5) * 32} 13)" fill="${color}">${mark}</g>`
  })
  return picture(count * 32, 26, marks.join(''))
}

function describe(rule: El, base: El | undefined, ctx: Context) {
  const a = { ...rule.attrs }
  if (!a.priority && base?.attrs.priority) a.priority = base.attrs.priority
  if (!a.stopIfTrue && base?.attrs.stopIfTrue) a.stopIfTrue = base.attrs.stopIfTrue
  const info: string[] = []
  if (a.priority) info.push(`Priority ${short(a.priority, 16)}`)
  if (on(a.stopIfTrue)) info.push('Stop if true')
  for (const key of ['operator', 'text', 'timePeriod', 'rank', 'stdDev', 'aboveAverage', 'equalAverage', 'percent', 'bottom']) {
    if (a[key]) info.push(words(key) + ' ' + short(a[key], 100))
  }
  for (const f of [...elements(rule.inner, 'formula', 3), ...elements(rule.inner, 'f', 3)]) {
    // xm:f inside a threshold belongs with that threshold.
    if (!first(rule.inner, 'cfvo')) info.push('Formula ' + text(f.inner))
  }
  const bar = first(rule.inner, 'dataBar')
  const set = first(rule.inner, 'iconSet')
  const scale = first(rule.inner, 'colorScale')
  const visual = bar ?? set ?? scale
  const colors: string[] = []
  let src: string | undefined
  if (visual) {
    const v = visual.attrs
    const stops = elements(visual.inner, 'cfvo', 8)
    const thresholds = stops.map(s => {
      const value = s.attrs.val ?? text(first(s.inner, 'f')?.inner)
      return [off(s.attrs.gte) ? '>' : '', words(s.attrs.type ?? 'value'), value].filter(Boolean).join(' ')
    })
    if (thresholds.length) info.push('Thresholds ' + thresholds.join(', '))
    if (off(v.showValue) || off(first(base?.inner ?? '', 'dataBar')?.attrs.showValue)) info.push('Hide values')
    if (bar) {
      const positive = ctx.color(first(bar.inner, 'fillColor') ?? first(bar.inner, 'color') ?? first(base?.inner ?? '', 'color'))
      const negative = on(v.negativeBarColorSameAsPositive) ? positive : ctx.color(first(bar.inner, 'negativeFillColor'))
      if (positive) colors.push(positive)
      if (positive && negative) colors.push(negative)
      if (negative) info.push('Negative fill ' + negative)
      info.push(off(v.gradient) ? 'Solid' : 'Gradient')
      if (v.axisPosition) info.push('Axis ' + words(v.axisPosition))
      if (v.direction) info.push('Direction ' + words(v.direction))
      if (v.minLength || v.maxLength) info.push(`Length ${v.minLength ?? 0}–${v.maxLength ?? 100}%`)
      if (on(v.border)) info.push('Border')
      for (const key of ['borderColor', 'negativeBorderColor', 'axisColor']) {
        const c = ctx.color(first(bar.inner, key))
        if (c) info.push(words(key) + ' ' + c)
      }
    } else if (set) {
      const name = short(v.iconSet ?? '3TrafficLights1', 64)
      info.push(name)
      if (on(v.reverse)) info.push('Reversed')
      const custom = elements(set.inner, 'cfIcon', 8).map(i => `${i.attrs.iconSet ?? name} ${i.attrs.iconId ?? ''}`)
      if (custom.length) info.push('Custom icons ' + custom.join(', '))
      const n = stops.length || Number(name[0])
      if (!custom.length && n >= 2 && n <= 5 && /^[345](?:Arrows|TrafficLights[12]?|Stars|Triangles|Boxes)$/.test(name)) {
        src = icons(n, on(v.reverse), name)
      }
    } else if (scale) {
      for (const el of elements(scale.inner, 'color', 8)) {
        const c = ctx.color(el)
        if (c) colors.push(c)
      }
    }
  } else {
    const dxf = first(rule.inner, 'dxf') ?? ctx.style(a.dxfId)
    if (a.dxfId) info.push('Style ' + a.dxfId)
    if (dxf && dxf.inner.length < 16384) {
      const fill = ctx.color(first(dxf.inner, 'bgColor')) ?? ctx.color(first(dxf.inner, 'fgColor'))
      const font = first(dxf.inner, 'font')
      const ink = ctx.color(first(font?.inner ?? '', 'color'))
      if (fill) colors.push(fill)
      if (ink) info.push('Text color ' + ink)
      if (first(font?.inner ?? '', 'b')) info.push('Bold')
      if (first(font?.inner ?? '', 'i')) info.push('Italic')
      const fmt = first(dxf.inner, 'numFmt')?.attrs.formatCode
      if (fmt) info.push('Number format ' + fmt)
    }
  }
  if (colors.length) {
    info.push((bar ? 'Bar colors ' : 'Colors ') + colors.join(', '))
    src = legend(colors, !!bar)
  }
  const limit = src ? 'Approximate key only. Check cell results in Excel.' : 'Check the effect on cells in Excel.'
  return { detail: [short(info.join(' · '), 880), limit].filter(Boolean).join('. '), src }
}

export function* formats(xml: string, id: string, name: string, ctx: Context): Generator<ExcelItem> {
  const extension = openTag(xml, 'conditionalFormattings')
  if (!ctx.skipped.has(name) && !extension) return
  const bases = new Map<string, { rule: El; ref: string }>()
  // Excel appends the extensions after the classic rules. Reserve a separate
  // pass so a long list of supported rules cannot crowd out the extensions.
  yield* readBlocks(xml.slice(0, extension?.index), true)
  if (extension) yield* readBlocks(xml.slice(extension.index), false)

  function* readBlocks(part: string, classic: boolean): Generator<ExcelItem> {
    let total = 0
    const blocks = elements(part, 'conditionalFormatting', MAX_RULES + 1)
    for (const block of blocks) {
      const saved = short(block.attrs.sqref ?? unescapeXml(first(block.inner, 'sqref')?.inner ?? ''), 1024)
      for (const rule of elements(block.inner, 'cfRule', MAX_RULES + 1 - total)) {
        if (++total > MAX_RULES) break
        if (classic) {
          const key = text(first(rule.inner, 'id')?.inner)
          if (key && rule.inner.length < 16384) bases.set(key, { rule, ref: saved })
          if (!ctx.skipped.has(name) || ctx.imported.has(`${id}-cf${total}`)) continue
        }
        const base = classic ? undefined : bases.get(rule.attrs.id ?? '')
        const refs = short((saved || base?.ref || '').slice(0, 1024).trim().replace(/\s+/g, ' '), 300)
        const range = rangeRef(refs.split(' ')[0])
        const anchor = range && range.startRow >= 0 && range.endRow < 1048576 && range.startColumn >= 0 && range.endColumn < 16384
          ? { row: range.startRow, column: range.startColumn, endRow: range.endRow + 1, endColumn: range.endColumn + 1 } : undefined
        const kind = words(rule.attrs.type || base?.rule.attrs.type || 'unknown rule')
        yield {
          kind: 'format', anchor, limited: true,
          label: `${classic ? 'Conditional format' : 'Extended format'} · ${kind} · ${refs || 'Range unavailable'}`,
          ...describe(rule, base?.rule, ctx)
        }
      }
      if (total > MAX_RULES) break
    }
    if (total > MAX_RULES || blocks.length > MAX_RULES) {
      yield { kind: 'warning', limited: true, label: `Only the first 1,024 ${classic ? 'classic' : 'extended'} conditional rules were checked.` }
    }
  }
}
