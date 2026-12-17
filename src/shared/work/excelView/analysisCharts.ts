import type { ChartSeries, ChartSpec, ChartText, SeriesData } from 'work-kit/sheet/xlsx'
import { plain, savedVector } from './analysisCells'
import { plot, type PlotSeries } from './analysisPlot'
import type { ExcelAnchor, ExcelContext, ExcelItem } from './types'
import { elements, first, unescapeXml } from './xml'

const maxSeries = 6,
  maxPoints = 120
const office = ['4472C4', 'ED7D31', '808080', 'C59A00', '5B9BD5', '548235']

function anchorOf(chart: ChartSpec): ExcelAnchor | undefined {
  if (chart.chartsheet || chart.frame) return
  const a = chart.anchor
  const px = (n: number) => n / 9525
  if (a.kind === 'absolute')
    return { row: 0, column: 0, x: px(a.x), y: px(a.y), width: px(a.width), height: px(a.height) }
  const start = {
    row: a.from.row,
    column: a.from.column,
    x: px(a.from.columnOffset),
    y: px(a.from.rowOffset)
  }
  return a.kind === 'oneCell'
    ? { ...start, width: px(a.width), height: px(a.height) }
    : {
        ...start,
        endRow: a.to.row,
        endColumn: a.to.column,
        endX: px(a.to.columnOffset),
        endY: px(a.to.rowOffset)
      }
}

// work-kit reads the layout and title of newer ChartEx parts, but leaves
// their series out. Each series points to a data block by id, not position.
function dimension(xml: string): SeriesData {
  const level = first(xml, 'lvl')?.inner ?? xml
  const cache: SeriesData['cache'] = []
  for (const p of elements(level, 'pt', maxPoints + 1)) {
    const i = Number(p.attrs.idx ?? cache.length)
    if (Number.isInteger(i) && i >= 0 && i <= maxPoints)
      cache[i] = unescapeXml(p.inner.slice(0, 256))
  }
  return {
    ref: unescapeXml(first(xml, 'f')?.inner.slice(0, 257) ?? ''),
    cache: cache.length ? Array.from(cache, (v) => v ?? null) : undefined
  }
}

function extended(ctx: ExcelContext, chart: ChartSpec): ChartSeries[] {
  const part = chart.id.replace(/#\d+$/, '')
  if (!/\.xml$/i.test(part)) return []
  const xml = ctx.text(part)
  if (!xml || xml.length > 2_000_000) return []
  const blocks = new Map(elements(xml, 'data', 128).map((block) => [block.attrs.id, block.inner]))
  const converted = new Map<string, Pick<ChartSeries, 'categories' | 'values'>>()
  return elements(xml, 'series', maxSeries + 1).map((s) => {
    const id = first(s.inner, 'dataId')?.attrs.val ?? ''
    const source = blocks.get(id) ?? ''
    if (!converted.has(id)) {
      const dims = [...elements(source, 'strDim', 8), ...elements(source, 'numDim', 8)]
      const category = dims.find((d) => d.attrs.type === 'cat')
      const value =
        dims.find((d) => d.attrs.type === 'val') ?? dims.find((d) => d.attrs.type === 'size')
      converted.set(id, {
        categories: category && dimension(category.inner),
        values: dimension(value?.inner ?? '')
      })
    }
    const tx = first(s.inner, 'tx')?.inner ?? ''
    return {
      kind: 'column',
      group: 0,
      name: {
        text: unescapeXml(first(tx, 'v')?.inner ?? ''),
        ref: unescapeXml(first(tx, 'f')?.inner ?? '')
      },
      ...converted.get(id)!
    }
  })
}

function numeric(v: unknown): number | null {
  if (typeof v !== 'number' && (typeof v !== 'string' || v.length > 64 || !v.trim())) return null
  const n = Number(v)
  return Number.isFinite(n) && Math.abs(n) <= 1e300 ? n : null
}

function chartItem(ctx: ExcelContext, chart: ChartSpec): ExcelItem {
  const { sheet, flags, axes } = chart
  const readText = (t?: ChartText) => plain(t?.text || savedVector(ctx, sheet, t?.ref, 1)[0])
  const kind = (plain(chart.otherKind, 32) || chart.kind)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
  const type = [
    chart.chartsheet && 'Chart sheet ·',
    flags.pivot && 'Pivot',
    flags.threeD && '3D',
    kind,
    !chart.chartsheet && 'chart'
  ]
    .filter(Boolean)
    .join(' ')
  const title =
    readText(chart.title) || (chart.chartsheet ? plain(sheet) : plain(chart.name)) || plain(sheet)
  const anchor = anchorOf(chart)
  const item: ExcelItem = {
    kind: 'chart',
    sheet,
    anchor,
    label: `${title} · ${type}`,
    limited: true
  }
  const raw = chart.series.length ? chart.series : extended(ctx, chart)
  const theme = (
    ctx.source.workbook.custom as { theme?: { colours?: Record<string, string> } } | undefined
  )?.theme?.colours
  let cut = raw.length > maxSeries
  let hasGaps = false
  function read(data?: SeriesData) {
    const vector = data?.cache?.length
      ? data.cache
      : savedVector(ctx, sheet, data?.ref, maxPoints + 1)
    if (vector.length > maxPoints) cut = true
    return vector.slice(0, maxPoints)
  }
  const series: PlotSeries[] = raw.slice(0, maxSeries).map((s, i) => {
    const slot = s.colour && 'scheme' in s.colour ? s.colour.scheme : 'accent' + (i + 1)
    const colour = s.colour && 'hex' in s.colour ? s.colour.hex : (theme?.[slot] ?? office[i]!)
    const labels = read(s.categories).map((v) => plain(v, 40))
    const values = read(s.values).map(numeric)
    if (!values.length || values.includes(null)) hasGaps = true
    return { name: readText(s.name) || `Series ${i + 1}`, colour, labels, values }
  })
  const xy = kind === 'bubble' || kind === 'scatter'
  const scatter =
    xy && series.every((s) => s.values.every((v, i) => v === null || numeric(s.labels[i]) !== null))
  const lines = ['line', 'stock', 'radar', 'surface', 'area'].includes(kind)
  const mode = scatter ? 'scatter' : lines ? 'lines' : 'columns'
  const sameCategories =
    new Set(series.filter((s) => s.labels.length).map((s) => JSON.stringify(s.labels))).size <= 1
  const byIndex = !scatter && (xy || !sameCategories)
  const xTitle = byIndex ? 'Point' : readText(axes.category?.title) || (scatter ? 'X' : 'Category')
  const yTitle = readText(axes.value?.title) || 'Value'
  const drawable = series.filter((s) => s.values.some((v) => v !== null))
  item.src = plot(
    title,
    byIndex ? drawable.map((s) => ({ ...s, labels: [] })) : drawable,
    mode,
    xTitle,
    yTitle
  )
  item.overlay = !!(anchor && item.src)
  const notes = [
    item.src
      ? `2D approximation with ${mode} on a shared linear scale. ${xTitle} / ${yTitle}.`
      : 'No saved numeric points to plot. Open in Excel for the chart.',
    axes.secondValue && 'Secondary axis omitted.',
    (axes.value?.logBase || axes.category?.logBase) && 'Logarithmic scales omitted.',
    flags.external && 'External data was not refreshed.',
    chart.frame && 'Grouped chart shown in details only.',
    byIndex && 'Horizontal positions use point numbers.',
    kind === 'bubble' && 'Bubble sizes omitted.',
    (chart.grouping === 'stacked' || chart.grouping === 'percent') &&
      'Values shown without stacking.',
    hasGaps && 'Some values are missing or hidden.',
    cut && `Showing up to ${maxSeries} series and ${maxPoints} points per series.`
  ]
  if (item.src) item.label += ' · 2D approximation'
  const samples = series.map((s) => {
    const points = s.values.slice(0, 10).map((v, i) => `${s.labels[i] || i + 1} = ${v ?? '—'}`)
    return `${s.name} — ${points.join(', ') || 'no saved values'}${s.values.length > 10 ? ' …' : ''}`
  })
  item.detail = [...notes.filter(Boolean), ...samples].join(' ')
  return item
}

export function chartItems(ctx: ExcelContext): ExcelItem[] {
  // Match work-kit's isDrawn. Native grid charts already have their own live plot.
  const charts = ctx.source.objects.charts.filter(
    (c) => c.chartsheet || c.kind === 'other' || c.flags.threeD
  )
  const out: ExcelItem[] = []
  let budget = 4_000_000
  for (const chart of charts) {
    if (out.length >= 64 || budget <= 0) {
      out.push({
        kind: 'warning',
        label: 'More charts remain in Excel. This workbook reached the chart preview limit.',
        limited: true
      })
      break
    }
    try {
      const item = chartItem(ctx, chart)
      budget -= item.src?.length ?? 0
      out.push(item)
    } catch {
      out.push({
        kind: 'chart',
        sheet: chart.sheet,
        label: 'The saved chart could not be read. Open it in Excel.',
        limited: true
      })
    }
  }
  for (const tab of ctx.sheets) {
    if (!tab.id && !charts.some((c) => c.sheet === tab.name)) {
      out.push({
        kind: 'chart',
        sheet: tab.name,
        label: 'Chart sheet · No readable saved chart. Open it in Excel.',
        limited: true
      })
    }
  }
  return out
}
