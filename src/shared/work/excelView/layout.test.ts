import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { importXlsx } from 'work-kit/sheet/xlsx'
import { excelContext } from './context'
import { readLayout } from './layout'
import type { ExcelItem } from './types'

function example(name: string, edit?: (xml: string) => string) {
  const path = `../../../main/server/work/sheets/harness/corpus/${name}.xlsx`
  const original = readFileSync(new URL(path, import.meta.url))
  if (!edit) return excelContext(original, importXlsx(original))
  const parts = unzipSync(original)
  const sheet = 'xl/worksheets/sheet1.xml'
  parts[sheet] = strToU8(edit(strFromU8(parts[sheet])))
  const bytes = zipSync(parts)
  return excelContext(bytes, importXlsx(bytes))
}

function svg(item: ExcelItem) {
  expect(item.overlay).toBeFalsy()
  expect(item.src).toMatch(/^data:image\/svg\+xml/)
  return decodeURIComponent(item.src!.split(',')[1])
}

describe('Excel outlines and split panes', () => {
  it('keeps the real nested row groups separate and scopes hidden values to the picture', () => {
    const ctx = example('layout')
    const items = readLayout(ctx)
    const [outer, inner] = items.filter(item => item.kind === 'group')
    expect(outer.label).toBe('Rows 11:16 · partly hidden')
    expect(outer.detail).toContain('2 of 6 hidden')
    expect(inner).toMatchObject({ label: 'Rows 13:14 · hidden', sheet: 'Layout', limited: true, anchor: { row: 12, endRow: 14 } })
    expect(inner.detail).toContain('Outline level 2')
    expect(inner.detail).toContain('A13:D14')
    expect(svg(inner)).toContain('>120<')
    expect(svg(inner)).not.toContain('>140<')
    expect(JSON.stringify(items.map(({ src, ...rest }) => rest))).not.toContain('120')
    expect(ctx.source.workbook.sheets.sheet1.rowData?.[12]?.hd).toBe(1)
  })

  it('locates all four excerpts and selections without treating frozen panes as splits', () => {
    const splits = readLayout(example('layout')).filter(item => item.kind === 'split')
    expect(splits).toHaveLength(1)
    const [split] = splits
    expect(split).toMatchObject({ sheet: 'Split', anchor: { row: 1, column: 2 }, limited: true })
    for (const part of ['2235 twips', '600 twips', 'A1:B3', 'C1:D3', 'A2:B4', 'C2:D4', 'selection C2']) {
      expect(split.detail).toContain(part)
    }
    expect(svg(split)).toContain('>9<')
  })

  it('reads adjacent column runs, summary markers on either side and escaped values, even at grid limits', () => {
    const ctx = example('layout', xml => xml
      .replace('<sheetPr>', '<sheetPr><outlinePr summaryRight="0"/>')
      .replace(/<cols>.*?<\/cols>/, `<cols>
        <col min="1" max="1" collapsed="true"/>
        <col min="2" max="3" hidden="1" outlineLevel="1"/>
        <col min="4" max="16384" hidden="1" outlineLevel="1"/>
      </cols>`)
      .replace(/<sheetData>.*?<\/sheetData>/, `<sheetData>
        <row r="1"><c r="B1" t="inlineStr"><is><t>&lt;x&gt;&amp;</t></is></c></row>
        <row r="2" hidden="1" outlineLevel="1"><c r="A2"><v>3456</v></c><c r="B2"><v>9876</v></c></row>
        <row r="3" collapsed="1"/>
        <row r="6" outlineLevel="1"/>
      </sheetData>`))
    const [cols, row, gap] = readLayout(ctx).filter(item => item.kind === 'group')
    expect(cols.label).toBe('Columns B:XFD · collapsed')
    expect(cols.detail).toContain('Summary column A')
    expect(svg(cols)).toContain('&lt;x&gt;&amp;')
    expect(svg(cols)).not.toContain('9876')
    expect(row.label).toBe('Rows 2:2 · collapsed')
    expect(row.detail).toContain('Summary row 3')
    expect(svg(row)).toContain('>3456<')
    expect(svg(row)).not.toContain('9876')
    expect(gap.label).toBe('Rows 6:6 · expanded')
  })

  it('keeps filter-owned values out of excerpts even when the importer clears their hidden flag', () => {
    const ctx = example('layout', xml => xml.replace('</sheetData>', `</sheetData>
      <autoFilter ref="A1:J20"/><extLst><ext uri="{5ED4AF2C-1B8D-4D88-9343-50D3187BA774}">
      <filterState filtered="12" owned="12"/></ext></extLst>`))
    expect(ctx.source.workbook.sheets.sheet1.rowData?.[12]?.hd).toBeFalsy()
    const [group] = readLayout(ctx).filter(i => i.kind === 'group')
    expect(svg(group)).toContain('Hidden')
    expect(svg(group)).not.toContain('>120<')
  })

  it('omits hidden sheet previews and caps images without dropping the remaining groups', () => {
    const ctx = example('layout', xml => xml.replace(/<sheetData>.*?<\/sheetData>/,
      '<sheetData>' + Array.from({ length: 68 }, (_, i) => `<row r="${i * 2 + 1}" outlineLevel="1"/>`).join('') + '</sheetData>'))
    const groups = readLayout(ctx).filter(i => i.kind === 'group')
    expect(groups).toHaveLength(68)
    expect(groups.filter(i => i.src)).toHaveLength(64)
    expect(groups.at(-1)?.detail).toContain('Preview limit reached')
    ctx.source.workbook.sheets.sheet1.hidden = 1
    expect(readLayout(ctx).some(i => i.kind === 'group' && i.src)).toBe(false)
  })

  it('reads single-axis splits from the scrolled origin and masks hidden cells', () => {
    const ctx = example('layout', xml => xml.replace(/<sheetViews>.*?<\/sheetViews>/, `<sheetViews>
      <sheetView topLeftCell="A12"><pane ySplit="600" topLeftCell="A15" state="split" activePane="bottomLeft"/></sheetView>
      <sheetView><pane xSplit="180" topLeftCell="XFD1"/></sheetView>
    </sheetViews>`))
    const [vertical, horizontal] = readLayout(ctx).filter(i => i.kind === 'split')
    expect(vertical.detail).toContain('bottom left A15:D17 (active)')
    expect(svg(vertical)).toContain('Hidden')
    expect(svg(vertical)).not.toContain('>120<')
    expect(horizontal.detail).toContain('top right XFD1:XFD3')
  })
})

describe('links on live Excel cells', () => {
  it('leaves text links to the grid and keeps numbers, dates and formulas intact', () => {
    expect(readLayout(example('objects')).filter(i => i.kind === 'link')).toEqual([])
    const ctx = example('objects', xml => xml
      .replace(/<c r="E2".*?<\/c>/, '<c r="E2"><v>500</v></c>')
      .replace(/<c r="E3".*?<\/c>/, '<c r="E3" t="d"><v>2026-01-10</v></c>')
      .replace(/<c r="E5".*?<\/c>/, '<c r="E5"><f>2+3</f><v>5</v></c>'))
    const before = JSON.stringify(ctx.source.workbook)
    const links = readLayout(ctx).filter(i => i.kind === 'link')
    expect(links.map(i => i.anchor)).toEqual([1, 2, 4].map(row => ({ row, column: 4 })))
    expect(links[0]).toMatchObject({ sheet: 'Objects', url: 'https://example.com/report?id=1' })
    expect(links[1].detail).toBe('Second!A1')
    expect(links[2].label).toContain('A tooltip')
    expect(links[2].url).toBe('https://example.com/a#frag')
    expect(ctx.source.workbook.sheets.sheet1.cellData?.[4]?.[4]?.f).toBe('=2+3')
    expect(JSON.stringify(ctx.source.workbook)).toBe(before)
  })

  it('does not hand out active or credential-bearing links and stops at a workbook limit', () => {
    const ctx = example('objects')
    for (const url of ['javascript:alert(1)', 'file:///private', 'https://user:password@example.org/']) {
      ctx.source.report.links.push({ sheet: 'sheet1', row: 0, column: 0, url })
    }
    expect(readLayout(ctx).filter(i => i.kind === 'link').every(i => i.limited && !i.url)).toBe(true)
    ctx.source.report.links.push(...Array(600).fill(ctx.source.report.links[0]))
    const result = readLayout(ctx)
    expect(result).toHaveLength(513)
    expect(result.at(-1)?.kind).toBe('warning')
    expect(JSON.stringify(result)).not.toContain('password')
  })
})

describe('conditional formatting outside the grid', () => {
  it('joins a real x14 data bar to its base and leaves supported classic rules alone', () => {
    const items = readLayout(example('conditional'))
    expect(items).toHaveLength(1)
    const [bar] = items
    expect(bar).toMatchObject({ kind: 'format', sheet: 'Rules', anchor: { row: 1, column: 4, endRow: 41, endColumn: 5 } })
    expect(bar.label).toContain('E2:E41')
    for (const part of ['Priority 4', 'auto min', 'Solid', 'axis color #000000', 'Approximate']) expect(bar.detail).toContain(part)
    expect(svg(bar)).toContain('#638EC6')
    expect(svg(bar)).toContain('#FF0000')
    const [formula] = readLayout(example('moves/reads')).filter(i => i.kind === 'format')
    expect(formula.detail).toContain('formula $J$1')
  })

  it('still shows later extensions after the classic scan reaches its limit', () => {
    const classic = '<conditionalFormatting sqref="A1"><cfRule type="duplicateValues" priority="1"/></conditionalFormatting>'
    const items = readLayout(example('conditional', xml => xml.replace('</sheetData>', '</sheetData>' + classic.repeat(1025))))
    expect(items.some(i => i.kind === 'warning' && i.sheet === 'Rules')).toBe(true)
    const bar = items.find(i => i.kind === 'format')!
    expect(bar.label).toContain('E2:E41')
    expect(bar.detail).toContain('Negative fill #FF0000')
  })

  it('keeps unsupported classic kinds and independent extension rules with their actual ranges', () => {
    const ctx = example('objects', xml => xml.replace('</sheetData>', `</sheetData>
      <conditionalFormatting sqref="A1:A2"><cfRule type="duplicateValues" priority="4"/></conditionalFormatting>
      <conditionalFormatting sqref="C4:D9 F3">
        <cfRule type="timePeriod" timePeriod="nextQuarter" priority="2" stopIfTrue="1"><formula>A1&gt;2</formula></cfRule>
      </conditionalFormatting>
      <extLst><ext><x14:conditionalFormattings xmlns:x14="urn:x14" xmlns:xm="urn:xm">
        <x14:conditionalFormatting><x14:cfRule type="iconSet" priority="1">
          <x14:iconSet iconSet="3Stars" reverse="1" showValue="0">
            <x14:cfvo type="num"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="num"><xm:f>50</xm:f></x14:cfvo>
            <x14:cfvo type="num" gte="0"><xm:f>90</xm:f></x14:cfvo>
          </x14:iconSet>
        </x14:cfRule><xm:sqref>B3:B20</xm:sqref></x14:conditionalFormatting>
        <x14:conditionalFormatting><x14:cfRule type="expression"><xm:f>A1&gt;B1</xm:f>
          <x14:dxf><fill><patternFill><bgColor rgb="FFCCDD22"/></patternFill></fill></x14:dxf>
        </x14:cfRule><xm:sqref>H8</xm:sqref></x14:conditionalFormatting>
      </x14:conditionalFormattings></ext></extLst>`))
    const formats = readLayout(ctx).filter(i => i.kind === 'format')
    expect(formats).toHaveLength(3)
    const [time, icons, fill] = formats
    expect(time.label).toContain('C4:D9 F3')
    expect(time.detail).toContain('nextQuarter')
    expect(time.detail).toContain('Stop if true')
    expect(time.detail).toContain('Formula A1>2')
    expect(icons.label).toContain('B3:B20')
    for (const part of ['3Stars', 'Reversed', 'Hide values', '> num 90']) expect(icons.detail).toContain(part)
    expect(svg(icons)).toContain('clipPath')
    expect(fill.detail).toContain('Formula A1>B1')
    expect(svg(fill)).toContain('#CCDD22')
  })
})
