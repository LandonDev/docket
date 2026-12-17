import type { ExcelContext, ExcelItem, ExcelReader } from './types'
import { attrs, elements, first } from './xml'
import { localRange } from './analysisCells'
import { chartItems } from './analysisCharts'
import { pivotItems, results } from './analysisPivots'

function whatIf(ctx: ExcelContext): ExcelItem[] {
  const out: ExcelItem[] = []
  // Only revisit sheets on which the importer found a data table. No cell walk.
  const tabs = new Set(
    ctx.source.report.unsupported.filter((u) => u.kind === 'dataTables').map((u) => u.where)
  )
  for (const tab of ctx.sheets) {
    if (!tabs.has(tab.name)) continue
    const xml = tab.xml
    const before = out.length
    for (const m of xml.matchAll(/<(?:[\w.-]+:)?f\s([^>]{0,2048})>/g)) {
      if (!m[1]!.includes('dataTable')) continue
      const f = attrs(m[1]!)
      if (f.t !== 'dataTable') continue
      if (out.length >= 64)
        return [
          ...out,
          { kind: 'warning', label: 'More what-if tables remain in Excel.', limited: true }
        ]
      const block = results(ctx, tab, f.ref)
      const two = f.dt2D === '1' || f.dt2D === 'true'
      const row = two || f.dtr === '1' || f.dtr === 'true'
      const input = (r?: string) => (localRange(r) ? r : 'unavailable')
      const inputs = [
        row && 'Row input ' + input(f.r1),
        (two || !row) && 'Column input ' + input(two ? f.r2 : f.r1)
      ].filter(Boolean)
      out.push({
        kind: 'whatIf',
        sheet: tab.name,
        anchor: block.anchor,
        label: `What-if data table · ${block.range}`,
        limited: true,
        detail: inputs.join('. ') + '. Saved values only. Recalculate in Excel.\n' + block.text
      })
    }
    if (out.length === before)
      out.push({
        kind: 'whatIf',
        sheet: tab.name,
        label: 'What-if data table · Saved range unavailable.',
        limited: true
      })
  }
  return out
}

function id(raw?: string) {
  return raw && /^\d{1,10}$/.test(raw) ? ' ' + raw : ''
}

// Never surface free-form metadata such as display names, server paths,
// connection strings, commands, parameters, M code or relationship targets.
function sources(ctx: ExcelContext, read: (part: string) => string): ExcelItem[] {
  const out: ExcelItem[] = []
  const report = ctx.source.report.unsupported
  if (
    ctx.names.some((p) => /\/vbaProject\.bin$/i.test(p)) ||
    report.some((u) => u.kind === 'vbaProject')
  ) {
    out.push({
      kind: 'macro',
      label: 'VBA macros present',
      detail: 'Docket does not read or run the VBA project.',
      limited: true
    })
  }
  if (ctx.names.some((p) => /\/macrosheets\/[^/]+\.xml$/i.test(p))) {
    out.push({
      kind: 'macro',
      label: 'Excel 4.0 macro sheet present',
      detail: 'Docket does not run macro sheets.',
      limited: true
    })
  }
  const types = ['', 'ODBC', 'DAO', 'File', 'Web', 'OLE DB', 'Text', 'ADO', 'DSP', 'Data feed']
  const queryCount = ctx.names.filter((p) => /\/queryTables\/[^/]+\.xml$/i.test(p)).length
  if (
    report.some((u) => u.kind === 'powerQuery' && u.count > queryCount) ||
    ctx.names.some((p) => /\/queries\/[^/]+\.xml$/i.test(p))
  ) {
    out.push({
      kind: 'query',
      label: 'Power Query present',
      detail: 'Only saved worksheet results are available. Docket does not load or run queries.',
      limited: true
    })
  }
  for (const part of ctx.names) {
    if (out.length >= 96) {
      out.push({
        kind: 'warning',
        label: 'The data source list reached its preview limit.',
        limited: true
      })
      break
    }
    if (/\/connections\.xml$/i.test(part)) {
      const links = elements(read(part), 'connection', 97)
      for (const c of links) {
        if (out.length >= 96)
          return [
            ...out,
            { kind: 'warning', label: 'More connections remain in Excel.', limited: true }
          ]
        const type = types[Number(c.attrs.type)] || 'Data'
        const saved = ['1', 'true'].includes(c.attrs.saveData ?? '')
        out.push({
          kind: 'connection',
          label: type + ' connection' + id(c.attrs.id),
          limited: true,
          detail:
            (saved ? 'Excel saves the data. ' : '') +
            'Connection details hidden. Docket does not refresh data.'
        })
      }
      if (!links.length)
        out.push({ kind: 'connection', label: 'Connection details unavailable.', limited: true })
    } else if (/\/queryTables\/[^/]+\.xml$/i.test(part)) {
      const table = first(read(part), 'queryTable')
      const fields = elements(table?.inner ?? '', 'queryTableField', 129).length
      out.push({
        kind: 'query',
        label:
          'Query table' +
          (id(table?.attrs.connectionId) ? ' · Connection' + id(table?.attrs.connectionId) : ''),
        limited: true,
        detail:
          (fields ? `${fields > 128 ? 'Over 128' : fields} saved fields. ` : '') +
          'Docket shows saved results only and does not run the query.'
      })
    } else if (/\/externalLinks\/[^/]+\.xml$/i.test(part)) {
      const xml = read(part)
      const book = first(xml, 'externalBook')
      const sheets = elements(book?.inner ?? '', 'sheetName', 17)
      const names = sheets
        .slice(0, 16)
        .map((s) => s.attrs.val)
        .filter((v) => v && /^[\p{L}\p{N} _.-]{1,31}$/u.test(v))
      const cells = elements(book?.inner ?? '', 'cell', 501).length
      const kind = book
        ? 'External workbook'
        : first(xml, 'ddeLink')
          ? 'DDE link'
          : first(xml, 'oleLink')
            ? 'OLE link'
            : 'External link'
      out.push({
        kind: 'external',
        label:
          kind + (names.length ? ' · ' + names.join(', ') + (sheets.length > 16 ? ' …' : '') : ''),
        limited: true,
        detail:
          (book ? `${cells > 500 ? 'Over 500' : cells} cached cells. ` : '') +
          'Target hidden. Docket does not open or refresh this link.'
      })
    }
  }
  return out
}

export const readAnalysis: ExcelReader = (ctx) => {
  const out = chartItems(ctx)
  // Bound repeated references as well as the package's inflated size.
  let remaining = 24_000_000
  let skipped = false
  function read(part: string) {
    if (remaining <= 0 || !/\.xml$/i.test(part)) {
      skipped = true
      return ''
    }
    let xml: string | undefined
    try {
      xml = ctx.text(part)
    } catch {
      skipped = true
      return ''
    }
    remaining -= (xml?.length ?? 0) + 1024
    if (!xml || xml.length > 4_000_000 || remaining < 0) {
      skipped = true
      return ''
    }
    return xml
  }
  function add(readItems: () => ExcelItem[], what: string) {
    try {
      out.push(...readItems())
    } catch {
      out.push({
        kind: 'warning',
        label: `Some ${what} could not be read. Open the workbook in Excel.`,
        limited: true
      })
    }
  }
  add(() => sources(ctx, read), 'data sources')
  if (
    ctx.sheets.some((tab) =>
      [...tab.rels.values()].some((r) => r.type === 'pivotTable' || r.type === 'slicer')
    )
  ) {
    add(() => {
      const root = [...ctx.rels('').values()].find(
        (r) => r.type === 'officeDocument' && !r.external
      )
      return pivotItems(ctx, root?.target ?? 'xl/workbook.xml', read)
    }, 'pivot tables or filters')
  }
  add(() => whatIf(ctx), 'what-if tables')
  if (skipped)
    out.push({
      kind: 'warning',
      label: 'Some saved analysis data was missing or too large to preview.',
      limited: true
    })
  return out
}
