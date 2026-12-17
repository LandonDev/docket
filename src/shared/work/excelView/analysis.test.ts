import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { importXlsx, type ChartSpec } from 'work-kit/sheet/xlsx'
import { excelContext } from './context'
import { readAnalysis } from './analysis'
import type { ExcelItem } from './types'

function fixture(name: string, edit?: (parts: Record<string, Uint8Array>) => void) {
  const file = readFileSync('src/main/server/work/sheets/harness/corpus/' + name)
  const parts = unzipSync(file)
  edit?.(parts)
  const bytes = edit ? zipSync(parts) : file
  return excelContext(bytes, importXlsx(bytes))
}

function synthetic(change: Partial<ChartSpec>) {
  const ctx = fixture('charts.xlsx')
  const base = ctx.source.objects.charts.find((c) => c.otherKind === 'radar')!
  ctx.source.objects.charts = [{ ...base, ...change }]
  return readAnalysis(ctx).find((i) => i.sheet === 'Data' && i.kind === 'chart')!
}

function svg(item: ExcelItem) {
  expect(item.src).toMatch(/^data:image\/svg\+xml/)
  return decodeURIComponent(item.src!.split(',')[1]!)
}

describe('saved Excel plots', () => {
  it('covers just the radar and stock placeholders, and gives the chart sheet its own plot', () => {
    const items = readAnalysis(fixture('charts.xlsx')).filter((i) => i.kind === 'chart')
    expect(items).toHaveLength(3)
    const [radar, stock, whole] = items
    expect(radar).toMatchObject({ sheet: 'Data', overlay: true, limited: true })
    expect(radar!.anchor?.column).toBeGreaterThan(0)
    expect(radar!.detail).toContain('Jan = 100')
    const drawing = svg(radar!)
    for (const word of [
      'Sales',
      'Cost',
      'Month',
      'Value',
      'Jan',
      'Aug',
      '2D approximation',
      '<circle'
    ])
      expect(drawing).toContain(word)
    expect(stock!.label).toContain('Stock HLC')
    expect(svg(stock!)).toContain('High')
    expect(stock!.src).not.toBe(radar!.src)
    expect(whole).toMatchObject({ sheet: 'ChartSheet', overlay: false })
    expect(whole!.anchor).toBeUndefined()
    expect(svg(whole!)).toContain('Chartsheet column')
    expect(whole!.detail).toContain('Sales')
  })

  it('uses saved cells for uncached 3D series, ignores external references and escapes SVG text', () => {
    const item = synthetic({
      kind: 'column',
      otherKind: undefined,
      flags: { threeD: true, external: true },
      title: { text: '<&</text><script>\ud800' },
      anchor: {
        kind: 'oneCell',
        from: { column: 1, row: 3, columnOffset: 9525, rowOffset: 0 },
        width: 952500,
        height: 476250
      },
      series: [
        {
          kind: 'column',
          group: 0,
          name: { ref: "'Data'!$B$1" },
          categories: { ref: 'Data!A2:A9' },
          values: { ref: "'Data'!$B$2:$B$9" }
        },
        { kind: 'column', group: 0, values: { ref: '[secret.xlsx]Data!$B$2:$B$9' } }
      ]
    })
    expect(item.label).toContain('3D column')
    expect(item.anchor).toMatchObject({ row: 3, column: 1, x: 1, width: 100, height: 50 })
    expect(item.detail).toContain('Sales — Jan = 100')
    expect(item.detail).toContain('Series 2 — no saved values')
    expect(JSON.stringify(item)).not.toContain('secret')
    expect(svg(item)).toContain('&lt;script&gt;')
    expect(svg(item)).not.toMatch(/<script|NaN|Infinity/)
  })

  it('reads ChartEx dimensions by data id and keeps sparse indices', () => {
    const ctx = fixture('charts.xlsx', (parts) => {
      parts['xl/charts/chart8.xml'] =
        strToU8(`<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">
      <cx:chartData><cx:data id="1"><cx:numDim type="val"><cx:lvl><cx:pt idx="0">999</cx:pt></cx:lvl></cx:numDim></cx:data>
      <cx:data id="7"><cx:strDim type="cat"><cx:lvl><cx:pt idx="2">East</cx:pt></cx:lvl></cx:strDim>
      <cx:numDim type="val"><cx:lvl><cx:pt idx="0">-10</cx:pt><cx:pt idx="2">14</cx:pt><cx:pt idx="99999999">999</cx:pt></cx:lvl></cx:numDim></cx:data></cx:chartData>
      <cx:chart><cx:plotArea><cx:plotAreaRegion><cx:series layoutId="waterfall"><cx:tx><cx:txData><cx:v>Change</cx:v></cx:txData></cx:tx><cx:dataId val="7"/></cx:series></cx:plotAreaRegion></cx:plotArea></cx:chart></cx:chartSpace>`)
      const rel = 'xl/drawings/_rels/drawing1.xml.rels'
      parts[rel] = strToU8(
        strFromU8(parts[rel]!).replace(
          /\/chart" Target="\.\.\/charts\/chart8.xml"/,
          '/chartEx" Target="../charts/chart8.xml"'
        )
      )
      const drawing = 'xl/drawings/drawing1.xml'
      parts[drawing] = strToU8(
        strFromU8(parts[drawing]!).replace(
          /<c:chart [^>]+r:id="rId8"\s*\/>/,
          '<cx:chart xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId8"/>'
        )
      )
    })
    const item = readAnalysis(ctx).find((i) => i.label.includes('waterfall'))!
    expect(item.detail).toContain('Change — 1 = -10, 2 = —, East = 14')
    expect(svg(item)).toContain('East')
    expect(item.detail).not.toContain('999')
  })

  it('uses actual X positions, preserves missing values and bounds long series', () => {
    const bubble = synthetic({
      otherKind: 'bubble',
      series: [
        {
          kind: 'scatter',
          group: 0,
          values: { cache: [3, 0, null, -1] },
          categories: { cache: [2, 1, 3, 5] }
        }
      ]
    })
    expect(svg(bubble)).toContain('cx="200"')
    expect(svg(bubble).match(/<circle/g)).toHaveLength(3)
    expect(bubble.detail).toContain('Bubble sizes omitted')
    const long = synthetic({
      series: [{ kind: 'line', group: 0, values: { cache: Array(500).fill(1) } }]
    })
    expect(svg(long).match(/<circle/g)).toHaveLength(120)
    expect(long.detail).toContain('120 points')
  })

  it('leaves the underlying frame alone if a series has no readable saved values', () => {
    const missing = synthetic({
      series: [{ kind: 'line', group: 0, values: { ref: 'HYPERLINK("secret")' } }]
    })
    expect(missing.src).toBeUndefined()
    expect(missing.overlay).toBe(false)
    expect(missing.detail).toContain('No saved numeric points')
    expect(missing.detail).not.toContain('secret')
  })
})

describe('saved analysis details', () => {
  it('reads both pivots from their own saved result ranges and joins their shared fields', () => {
    const pivots = readAnalysis(fixture('pivot.xlsx')).filter((i) => i.kind === 'pivot')
    expect(pivots).toHaveLength(2)
    expect(pivots[0]).toMatchObject({
      sheet: 'Pivot',
      anchor: { row: 5, column: 0, endRow: 12, endColumn: 7 }
    })
    expect(pivots[0]!.label).toContain('SalesByRegion · A6:G12')
    for (const word of [
      'Rows Region',
      'Columns Product',
      'Year = All',
      'Sum - Units',
      'East | 66 | 90',
      'Total Result | 204 | 300 | 276 | 252 | 228 | 1260'
    ])
      expect(pivots[0]!.detail).toContain(word)
    expect(pivots[1]!.label).toContain('PriceByProduct · A5:C17')
    expect(pivots[1]!.detail).toContain('Average - Price, Count - Units')
    expect(pivots[1]!.detail).toContain('Apple')
  })

  it('resolves pivot filters through item indices and slicer selections through cache members', () => {
    const ctx = fixture('pivot.xlsx', (parts) => {
      const rel = 'xl/worksheets/_rels/sheet2.xml.rels'
      parts[rel] = strToU8(
        strFromU8(parts[rel]!).replace(
          '</Relationships>',
          '<Relationship Id="s1" Type="x/slicer" Target="../slicers/slicer1.xml"/></Relationships>'
        )
      )
      const p = 'xl/pivotTables/pivotTable1.xml'
      parts[p] = strToU8(
        strFromU8(parts[p]!).replace('<pageField fld="2"', '<pageField item="1" fld="2"')
      )
      parts['xl/slicers/slicer1.xml'] = strToU8(
        '<slicers><slicer cache="Places" caption="Area"/><slicer cache="Unknown" caption="Missing"/></slicers>'
      )
      parts['xl/slicerCaches/slicerCache1.xml'] = strToU8(
        '<slicerCacheDefinition name="Places" sourceName="Region"><tabular pivotCacheId="1"><items><i x="2" s="1"/><i x="1"/><i x="0" s="1"/></items></tabular></slicerCacheDefinition>'
      )
    })
    const items = readAnalysis(ctx)
    expect(items.find((i) => i.sheet === 'Pivot' && i.kind === 'pivot')?.detail).toContain(
      'Year = 2025'
    )
    expect(items.find((i) => i.label.includes('Area'))?.detail).toContain(
      '2 of 3 selected · South, East'
    )
    expect(items.find((i) => i.label.includes('Missing'))?.detail).toContain(
      'Selection unavailable'
    )
  })

  it('reports what-if input cells and the saved results without recalculating', () => {
    const ctx = fixture('charts.xlsx', (parts) => {
      const sheet = 'xl/worksheets/sheet1.xml'
      parts[sheet] = strToU8(
        strFromU8(parts[sheet]!).replace(
          '<v>100</v>',
          '<f t="dataTable" ref="B2:C4" dt2D="1" r1="$F$5" r2="D4"/><v>100</v>'
        )
      )
    })
    const item = readAnalysis(ctx).find((i) => i.kind === 'whatIf')!
    expect(item.label).toContain('B2:C4')
    expect(item.detail).toContain('Row input $F$5. Column input D4.')
    expect(item.detail).toContain('100 |')
    expect(item.anchor).toMatchObject({ column: 1, row: 1, endRow: 4, endColumn: 3 })
  })

  it('identifies VBA without reading the project, and reports cached external sheets without a path', () => {
    const ctx = fixture('macro.xlsm')
    const read = ctx.text
    const names: string[] = []
    const items = readAnalysis({
      ...ctx,
      text: (p) => {
        names.push(p)
        return read(p)
      },
      bytes: () => {
        throw Error('Unexpected byte read')
      }
    })
    expect(items.find((i) => i.kind === 'macro')?.label).toContain('VBA')
    expect(names.some((n) => n.endsWith('.bin'))).toBe(false)
    const links = readAnalysis(fixture('links_dest.xlsx'))
    expect(links.find((i) => i.kind === 'external')).toMatchObject({
      label: 'External workbook · Prices',
      detail: expect.stringContaining('10 cached cells')
    })
    expect(JSON.stringify(links)).not.toMatch(/links_source|file:|\.xlsx/)
  })

  it('keeps connection strings, credentials, commands, query payloads and link targets out of the view', () => {
    const ctx = fixture('links_dest.xlsx', (parts) => {
      parts['xl/connections.xml'] = strToU8(
        '<connections><connection type="5" id="7" name="secret"><dbPr connection="password=secret" command="secret"/></connection></connections>'
      )
      parts['xl/queryTables/queryTable1.xml'] = strToU8(
        '<queryTable name="secret" connectionId="7"><queryTableField name="secret"/></queryTable>'
      )
      parts['customXml/item1.xml'] = strToU8('<DataMashup>secret</DataMashup>')
      parts['xl/externalLinks/_rels/externalLink1.xml.rels'] = strToU8(
        '<Relationships><Relationship TargetMode="External" Target="https://secret"/></Relationships>'
      )
    })
    const items = readAnalysis(ctx)
    expect(items.map((i) => i.label)).toEqual(
      expect.arrayContaining([
        'OLE DB connection 7',
        'Query table · Connection 7',
        'Power Query present'
      ])
    )
    expect(JSON.stringify(items)).not.toMatch(/secret|password|https:/)
  })
})

it('reads table slicer choices and blanks from the table AutoFilter', () => {
  const ctx = fixture('tables.xlsx', (parts) => {
    const rel = 'xl/worksheets/_rels/sheet1.xml.rels'
    parts[rel] = strToU8(
      strFromU8(parts[rel]!).replace(
        '</Relationships>',
        '<Relationship Id="sel" Type="x/slicer" Target="../slicers/slicer1.xml"/></Relationships>'
      )
    )
    const table = 'xl/tables/table1.xml'
    parts[table] = strToU8(
      strFromU8(parts[table]!).replace(
        '<autoFilter ref="B2:F31"/>',
        '<autoFilter ref="B2:F31"><filterColumn colId="0"><filters blank="1"><filter val="East"/></filters></filterColumn></autoFilter>'
      )
    )
    parts['xl/slicers/slicer1.xml'] = strToU8('<slicers><slicer cache="RegionCache"/></slicers>')
    parts['xl/slicerCaches/slicerCache1.xml'] = strToU8(
      '<slicerCacheDefinition name="RegionCache" sourceName="Region"><extLst><ext><x15:tableSlicerCache tableId="1" column="1"/></ext></extLst></slicerCacheDefinition>'
    )
  })
  expect(readAnalysis(ctx).find((i) => i.kind === 'slicer')).toMatchObject({
    label: 'Slicer · Region',
    detail: expect.stringContaining('East, (blank)')
  })
})

it('plots a 3D group from a real chart part, even without a dedicated sheet tab in the grid', () => {
  const ctx = fixture('charts.xlsx', (parts) => {
    const chart = 'xl/charts/chart1.xml'
    parts[chart] = strToU8(strFromU8(parts[chart]!).replaceAll('c:barChart', 'c:bar3DChart'))
  })
  const item = readAnalysis(ctx).find((i) => i.label.includes('3D column'))!
  expect(item.overlay).toBe(true)
  expect(svg(item).match(/<rect /g)!.length).toBeGreaterThan(10)
  expect(item.detail).toContain('Aug = 212')
})

it('limits repeated charts, avoids reading external pivots and reports incomplete previews', () => {
  const ctx = fixture('charts.xlsx')
  const radar = ctx.source.objects.charts.find((c) => c.otherKind === 'radar')!
  ctx.source.objects.charts = Array(100).fill(radar)
  ctx.sheets[0]!.rels.set('foreign', {
    type: 'pivotTable',
    external: true,
    target: 'https://secret'
  })
  const items = readAnalysis(ctx)
  expect(items.filter((i) => i.overlay)).toHaveLength(64)
  expect(items.some((i) => i.kind === 'warning' && i.label.includes('chart preview limit'))).toBe(
    true
  )
  expect(items.some((i) => i.kind === 'pivot')).toBe(false)
  expect(items.find((i) => i.sheet === 'ChartSheet')?.label).toContain('No readable saved chart')
})

it('omits hidden rows and columns when reading a grid range for results or a missing series cache', () => {
  const ctx = fixture('pivot.xlsx')
  const tab = ctx.sheets.find((t) => t.name === 'Pivot')!
  const data = ctx.source.workbook.sheets[tab.id!]!
  data.rowData = { 7: { hd: 1 } }
  data.columnData = { 2: { hd: 1 } }
  const radar = fixture('charts.xlsx').source.objects.charts.find((c) => c.otherKind === 'radar')!
  ctx.source.objects.charts = [
    {
      ...radar,
      sheet: tab.name,
      series: [{ kind: 'line', group: 0, values: { ref: 'Pivot!B8:B10' } }]
    }
  ]
  const items = readAnalysis(ctx)
  const pivot = items.find((i) => i.sheet === 'Pivot' && i.kind === 'pivot')!
  expect(pivot.detail).toContain('Hidden rows and columns omitted.')
  expect(pivot.detail).not.toContain('East')
  expect(pivot.detail).not.toContain('Banana')
  expect(pivot.detail).toContain('North | 6 | — | 54')
  expect(items.find((i) => i.kind === 'chart')?.detail).toContain('1 = —, 2 = 6, 3 = 96')
})

it('does not present a truncated pivot filter as All', () => {
  const ctx = fixture('pivot.xlsx', (parts) => {
    const part = 'xl/pivotTables/pivotTable1.xml'
    parts[part] = strToU8(
      strFromU8(parts[part]!).replace(
        '<items count="3">',
        '<items count="1030">' + '<item x="0"/>'.repeat(1026) + '<item x="1" h="1"/>'
      )
    )
  })
  const detail = readAnalysis(ctx).find((i) => i.kind === 'pivot' && i.sheet === 'Pivot')?.detail
  expect(detail).toContain('Year = Selection unavailable')
  expect(detail).toContain('East | 66')
})
