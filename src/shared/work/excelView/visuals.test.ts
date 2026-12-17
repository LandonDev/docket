import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { importXlsx } from 'work-kit/sheet/xlsx'
import { excelContext } from './context'
import { readVisuals } from './visuals'
import type { ExcelItem } from './types'

const corpus = (name: string) =>
  readFileSync(
    new URL(`../../../main/server/work/sheets/harness/corpus/${name}.xlsx`, import.meta.url)
  )
const objects = corpus('objects')
const charts = corpus('charts')
const sheet = 'xl/worksheets/sheet1.xml'
const drawing = 'xl/drawings/drawing1.xml'
const images = 'xl/richData/_rels/richValueRel.xml.rels'

function example(input: Uint8Array, edits?: Record<string, string | ((xml: string) => string)>) {
  if (edits) {
    const files = unzipSync(input)
    for (const [part, edit] of Object.entries(edits))
      files[part] = strToU8(typeof edit === 'string' ? edit : edit(strFromU8(files[part])))
    input = zipSync(files)
  }
  return excelContext(input, importXlsx(input))
}

function svg(item: ExcelItem) {
  expect(item.src).toMatch(/^data:image\/svg\+xml;/)
  const markup = decodeURIComponent(item.src!.split(',')[1]!)
  expect(markup).not.toMatch(/NaN|Infinity|<script|<image|<foreignObject| href=|url\(/)
  return markup
}

const one = (body: string) =>
  `<x:oneCellAnchor><x:from><x:col>1</x:col><x:colOff>9525</x:colOff><x:row>2</x:row></x:from><x:ext cx="1905000" cy="476250"/>${body}</x:oneCellAnchor>`
const shape = (preset: string, extra = '') =>
  `<x:sp><x:spPr><a:prstGeom prst="${preset}"/><a:solidFill><a:srgbClr val="89ABCD"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="102030"/></a:solidFill></a:ln></x:spPr>${extra}</x:sp>`
function shapes(xml: string, controls = '') {
  return readVisuals(
    example(objects, {
      [drawing]: `<x:wsDr>${xml}</x:wsDr>`,
      [sheet]: (s) => s.replace('</worksheet>', controls + '</worksheet>')
    })
  ).filter((i) => i.kind === 'shape')
}

describe('saved Excel drawing objects', () => {
  it.each(['pivot', 'links_dest'])(
    'ignores namespace-only drawing declarations on all tabs in %s.xlsx',
    (name) => {
      const ctx = example(corpus(name))
      expect(ctx.sheets.length).toBe(name === 'pivot' ? 3 : 1)
      for (const tab of ctx.sheets) expect(tab.xml).toContain('drawingml')
      expect(readVisuals(ctx)).toEqual([])
    }
  )

  it('reports actual drawing tags with missing or external relationships', () => {
    const ctx = example(objects)
    for (const rel of ctx.sheets[0].rels.values()) if (rel.type === 'drawing') rel.external = true
    expect(readVisuals(ctx)[0]).toMatchObject({
      kind: 'warning',
      label: 'External drawing skipped.'
    })
    ctx.sheets[0].rels.clear()
    expect(readVisuals(ctx)[0]).toMatchObject({
      kind: 'warning',
      label: 'Missing worksheet drawing link.'
    })
  })

  it('gives a horizontal connector a visible frame and caps oversized shapes', () => {
    const line =
      '<twoCellAnchor><from><row>1</row><col>1</col></from><to><row>1</row><col>4</col></to><cxnSp><spPr><prstGeom prst="straightConnector1"/></spPr></cxnSp></twoCellAnchor>'
    const items = shapes(line + one(shape('rect', ' '.repeat(65536))))
    expect(items[0].anchor).toMatchObject({ row: 1, endRow: 1, endY: 1, endColumn: 4 })
    expect(svg(items[0])).toContain('M0 0L100 100')
    expect(items[1]).toMatchObject({ limited: true, label: 'Shape too complex to display.' })
  })

  it('places the corpus text and cell image without duplicating either floating picture or changing the grid', () => {
    const ctx = example(objects)
    const before = JSON.stringify(ctx.source.workbook)
    expect(ctx.source.objects.pictures).toHaveLength(2)
    const items = readVisuals(ctx)
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      sheet: 'Objects',
      kind: 'text',
      caption: 'A text box',
      anchor: { row: 19, column: 6, endColumn: 9, endRow: 22, endX: 8 },
      overlay: true
    })
    expect(svg(items[0])).toContain('A text box')
    expect(svg(items[0])).toContain('fill="#FFFFFF"')
    expect(items[1]).toMatchObject({
      kind: 'image',
      sheet: 'Second',
      anchor: { row: 1, column: 1 },
      overlay: true
    })
    expect(items[1].src).toBe(
      'data:image/png;base64,' + Buffer.from(ctx.bytes('xl/media/image1.png')!).toString('base64')
    )
    expect(JSON.stringify(ctx.source.workbook)).toBe(before)
  })

  it('converts EMUs, preserves geometry, line, fill, paragraphs and escaped text', () => {
    const text =
      '<txBody><p><r><rPr b="1" sz="1200"/><t>5 &amp; 6</t></r></p><p><t>&lt;script&gt;</t></p></txBody>'
    const items = shapes(
      one(shape('ellipse', text)) +
        one(shape('diamond')) +
        one(shape('rightArrow')) +
        one(shape('roundRect'))
    )
    expect(items[0].anchor).toEqual({ row: 2, column: 1, x: 1, y: 0, width: 200, height: 50 })
    expect(items[0].caption).toBe('5 & 6\n<script>')
    const source = svg(items[0])
    for (const token of [
      '<ellipse',
      'fill="#89ABCD"',
      'stroke="#102030"',
      'font-weight="700"',
      '5 &amp; 6',
      '&lt;script&gt;'
    ])
      expect(source).toContain(token)
    expect(svg(items[1])).toContain('M50 0L100 50')
    expect(svg(items[2])).toContain('M0 25H60')
    expect(svg(items[3])).toContain(' rx=')
  })

  it('uses absolute frames and ignores unsafe color strings and hidden control fallbacks', () => {
    const unsafe = shape('triangle').replace('89ABCD', 'url(https://example.org)')
    const abs = `<absoluteAnchor><pos x="19050" y="9525"/><ext cx="952500" cy="95250"/>${unsafe}</absoluteAnchor>`
    const items = shapes(
      abs +
        one(shape('rect', '<compatExt spid="_x0000_s42"/>')) +
        one(shape('rect', '<cNvPr hidden="1"/>')),
      '<control shapeId="42"/>'
    )
    expect(items).toHaveLength(1)
    expect(items[0].anchor).toEqual({ column: 0, row: 0, x: 2, y: 1, width: 100, height: 10 })
    expect(svg(items[0])).not.toContain('example.org')
  })

  it('keeps unsupported paths, groups and broken positions in details', () => {
    const items = shapes(
      one(shape('cloud')) +
        one(`<grpSp>${shape('rect', '<txBody><p><t>Grouped</t></p></txBody>')}</grpSp>`) +
        one(shape('line')).replace('<x:row>2', '<x:row>-1')
    )
    expect(items).toHaveLength(3)
    expect(items.every((i) => i.limited && !i.overlay && !i.src)).toBe(true)
    expect(items[0].detail).toContain('cloud')
    expect(items[1].caption).toBe('Grouped')
    expect(items[2].detail).toContain('position')
  })
})

describe('rich-data pictures', () => {
  it('resolves metadata type, future metadata, structure, field and relationship indexes independently', () => {
    const ctx = example(objects, {
      'xl/metadata.xml':
        '<metadata><metadataType name="OTHER"/><metadataType name="XLRICHVALUE"/><futureMetadata name="XLRICHVALUE"><bk/><bk><rvb i="1"/></bk></futureMetadata><valueMetadata><bk><rc t="1" v="0"/><rc t="2" v="1"/></bk></valueMetadata></metadata>',
      'xl/richData/rdrichvaluestructure.xml':
        '<rvStructures><s t="other"/><s t="_localImage"><k n="Text"/><k n="_rvRel:LocalImageIdentifier"/></s></rvStructures>',
      'xl/richData/rdrichvalue.xml':
        '<rvData><rv s="0"/><rv s="1"><v>A &amp; B</v><v>1</v></rv></rvData>',
      'xl/richData/richValueRel.xml':
        '<richValueRels><rel r:id="missing"/><rel r:id="rId1"/></richValueRels>'
    })
    const item = readVisuals(ctx).find((i) => i.kind === 'image')!
    expect(item.label).toContain('A & B')
    expect(item.src).toMatch(/^data:image\/png;base64,/)
  })

  it('never reads external targets or exposes their address', () => {
    const ctx = example(objects, {
      [images]: (s) =>
        s.replace(
          'Target="../media/image1.png"',
          'TargetMode="External" Target="https://example.org/private"'
        )
    })
    const read = vi.spyOn(ctx, 'bytes')
    const item = readVisuals(ctx).find((i) => i.kind === 'image')!
    expect(read).not.toHaveBeenCalled()
    expect(item.limited).toBe(true)
    expect(item.detail).toContain('External')
    expect(JSON.stringify(item)).not.toContain('example.org')
    expect(item.src).toBeUndefined()
  })

  it('rejects disguised SVG, oversized dimensions and missing media', () => {
    for (const data of [
      strToU8('<svg onload="alert(1)"/>'),
      undefined,
      (() => {
        const png = unzipSync(objects)['xl/media/image1.png']
        png.set([0, 0, 255, 255, 0, 0, 255, 255], 16)
        return png
      })()
    ]) {
      const ctx = example(objects)
      ctx.bytes = () => data
      const item = readVisuals(ctx).find((i) => i.kind === 'image')!
      expect(item.limited).toBe(true)
      expect(item.src).toBeUndefined()
      expect(item.overlay).toBeFalsy()
    }
  })
})

const spark = (range: string, cell = 'F1') =>
  `<x:sparkline><xm:f>${range}</xm:f><xm:sqref>${cell}</xm:sqref></x:sparkline>`
function trends(
  spec: string,
  attrs = '',
  cells = '<c r="A1"><v>-2</v></c><c r="B1"><v>0</v></c><c r="C1"><v>6</v></c>'
) {
  const xml = `<worksheet><sheetData><row r="1">${cells}</row></sheetData>
  <x:sparklineGroup ${attrs}><x:colorSeries rgb="FF118833"/><x:colorNegative rgb="FF990000"/><x:sparklines>${spec}</x:sparklines></x:sparklineGroup></worksheet>`
  return readVisuals(example(charts, { [sheet]: xml })).filter((i) => i.kind === 'sparkline')
}

describe('saved sparklines', () => {
  it('plots all eight corpus ranges including cached formula values', () => {
    const items = readVisuals(example(charts))
    expect(items).toHaveLength(8)
    expect(items.every((i) => i.overlay && i.anchor?.column === 9 && i.kind === 'sparkline')).toBe(
      true
    )
    const j2 = items.find((i) => i.anchor?.row === 1)!
    expect(j2.detail).toContain('100, 60, 40, 50, 56, 46, 52')
    expect(svg(j2).match(/<rect /g)).toHaveLength(7)
  })

  it('reads quoted sheet names and absolute refs, markers and right-to-left positions', () => {
    const [item] = trends(spark("'Data'!$A$1:$C$1"), 'markers="1" rightToLeft="1" negative="1"')
    const picture = svg(item)
    expect(picture).toContain('M98 22L50 17L2 2')
    expect(picture).toContain('fill="#990000"')
    expect(picture).toContain('stroke="#118833"')
    expect(picture.match(/<circle /g)).toHaveLength(3)
  })

  it('scales columns by magnitude and win/loss by sign, leaving zero blank', () => {
    const bars = svg(trends(spark('A1:C1'), 'type="column" displayXAxis="1"')[0])
    expect(bars).toContain('height="5"')
    expect(bars).toContain('height="15"')
    expect(bars).toContain('M2 17H98')
    const wins = trends(spark('Data!A1:C1'), 'type="stacked" negative="1"')[0]
    expect(wins.label).toContain('Win/loss')
    expect(svg(wins).match(/height="10"/g)).toHaveLength(2)
    expect(svg(wins)).toContain('fill="#990000"')
  })

  it('keeps true gaps, spans, zeros and uncached formulas distinct', () => {
    const cells = '<c r="A1"><v>3</v></c><c r="C1"><v>9</v></c>'
    const line = spark('A1:C1')
    expect(svg(trends(line, '', cells)[0])).toContain('M2 22M98 2')
    expect(svg(trends(line, 'displayEmptyCellsAs="span"', cells)[0])).toContain('M2 22L98 2')
    expect(trends(line, 'displayEmptyCellsAs="zero"', cells)[0].detail).toContain('3, 0, 9')
    const uncached = trends(
      line,
      'displayEmptyCellsAs="zero"',
      cells.replace('<v>9</v>', '<f>A1+6</f>')
    )[0]
    expect(uncached.detail).toContain('3, 0, –')
    expect(uncached.limited).toBe(true)
  })

  it('uses shared and custom axes and leaves ordinary cells readable', () => {
    const items = trends(
      spark('A1:B1', 'A1') + spark('B1:C1', 'G1'),
      'minAxisType="group" maxAxisType="group"'
    )
    expect(svg(items[0])).toContain('M2 22L98 17')
    expect(items[0].overlay).toBe(false)
    expect(items[1].overlay).toBe(true)
    expect(svg(trends(spark('B1:C1'), 'minAxisType="custom" manualMin="-6"')[0])).toContain(
      'M2 12L98 2'
    )
  })

  it('reports inaccessible, empty, malformed and overlong ranges without returning raw targets or fabricated marks', () => {
    const items = trends(
      ['[private.xlsx]Data!A1:C1', 'Z1:Z3', 'A1:B2', 'A1:A1048576', 'A1:B2:C3', 'Other!A1:C1']
        .map((r) => spark(r))
        .join('')
    )
    expect(items).toHaveLength(6)
    expect(items.every((i) => i.limited && !i.src && !i.overlay && i.detail)).toBe(true)
    expect(JSON.stringify(items)).not.toContain('private.xlsx')
  })
})

describe('visual display limits and variations', () => {
  it('uses package relationships even when rich-data parts have custom paths', () => {
    const files = unzipSync(objects)
    const rels = 'xl/_rels/workbook.xml.rels'
    const entries = Object.keys(files).filter((path) => path.startsWith('xl/richData/'))
    let links = strFromU8(files[rels])
    for (const [i, path] of entries.entries()) {
      if (path.includes('_rels')) continue
      const changed = `xl/parts/part${i}.xml`
      links = links.replace(path.slice(3), changed.slice(3))
      files[changed] = files[path]
      if (path.endsWith('/richValueRel.xml'))
        files[`xl/parts/_rels/part${i}.xml.rels`] = files[images]
    }
    for (const path of entries) delete files[path]
    files[rels] = strToU8(links)
    const items = readVisuals(example(zipSync(files)))
    expect(items.find((item) => item.kind === 'image')?.src).toMatch(/^data:image\/png;base64,/)
  })

  it('honors hidden rows, date spacing limits and vertical cross-sheet ranges', () => {
    const source =
      '<worksheet><sheetData><row r="1"><c r="A1"><v>2</v></c></row><row hidden="1" r="2"><c r="A2"><v>97</v></c></row><row r="3"><c r="A3"><v>8</v></c></row></sheetData></worksheet>'
    const target = `<worksheet><sparklineGroup dateAxis="1">${spark('Objects!A1:A3')}</sparklineGroup><sparklineGroup displayHidden="1">${spark('Objects!A1:A3', 'F2')}</sparklineGroup></worksheet>`
    const items = readVisuals(
      example(objects, { [sheet]: source, 'xl/worksheets/sheet2.xml': target })
    )
    expect(items[0]).toMatchObject({ kind: 'sparkline', limited: true, sheet: 'Second' })
    expect(items[0].detail).toContain('2, 8')
    expect(items[0].detail).not.toContain('97')
    expect(items[1].detail).toContain('2, 97, 8')
  })

  it('caps repeated output and flags unsupported options instead of inventing a plot', () => {
    const items = trends(spark('A1:A1').repeat(2002))
    expect(items).toHaveLength(2000)
    expect(trends(spark('A1:C1'), 'type="unknown"')[0]).toMatchObject({ limited: true })
    expect(trends(spark('A1:C1'), 'minAxisType="custom" manualMin="100"')[0]).toMatchObject({
      limited: true,
      overlay: false
    })
  })

  it('calls out simplified styles and never copies a picture fill into the SVG', () => {
    const special = shape('rect', '<txBody><bodyPr vert="vert"/><p><t>Text</t></p></txBody>')
      .replace('<a:ln>', '<a:ln><a:tailEnd type="triangle"/>')
      .replace(
        '<a:prstGeom',
        '<a:xfrm rot="5400000"/><a:blipFill><a:blip r:link="private"/></a:blipFill><a:prstGeom'
      )
    const [item] = shapes(one(special))
    expect(item.limited).toBe(true)
    expect(item.detail).toMatch(/Vertical text.*Rotation.*picture fill.*Line ends/)
    expect(svg(item)).not.toContain('private')
  })
})
