import { readFileSync } from 'node:fs'
import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { importXlsx } from 'work-kit/sheet/xlsx'
import { readExcelView } from '@shared/work/excelView'
import type { ExcelItem } from '@shared/work/excelView/types'
import { excelRange, excelReadItems } from './excelRead'
import { sheetReadLines } from './tools'
import { parseA1 } from './a1'

const sample = readFileSync(new URL('../../../../shared/work/excelView/controls.test.xlsx', import.meta.url))
const answer: ExcelItem = { kind: 'checkbox', sheet: 'Budget', anchor: { row: 1, column: 2 }, label: 'Checkbox', caption: 'No', state: 'checked' }
const range = parseA1('C2:D3')!
const cells = [[{ at: 'C2' }, { at: 'D2' }]]
const lines = (items: ExcelItem[], hidden: number[] = []) => sheetReadLines(cells, excelRange(items, 'Budget', range, new Set(hidden))).join('\n')

describe('saved Excel details in a range', () => {
  it('combines four readers once and leaves the imported cells and package intact', () => {
    const bytes = Uint8Array.from(sample)
    const source = importXlsx(bytes)
    const before = structuredClone(source.workbook)
    const items = readExcelView(bytes, source)
    expect(items.filter(i => i.kind === 'checkbox')).toHaveLength(7)
    expect(items.filter(i => i.kind === 'sparkline' && i.src)).toHaveLength(3)
    expect(items).toContainEqual(expect.objectContaining({ kind: 'chart', sheet: 'Whole chart', src: expect.stringMatching(/^data:image/) }))
    expect(items).toContainEqual(expect.objectContaining({ kind: 'chart', sheet: 'Additional', overlay: true, src: expect.stringMatching(/^data:image/) }))
    expect(items).toContainEqual(expect.objectContaining({ kind: 'text', overlay: true, caption: expect.stringContaining('Keep the saved answer') }))
    for (const kind of ['link', 'split', 'group']) expect(items.some(i => i.kind === kind)).toBe(true)
    expect(source.workbook).toEqual(before)
    expect(Buffer.from(bytes)).toEqual(sample)
  })

  it('keeps a chart anchor supplied only by the preview and separates partial previews from unknown answers', () => {
    const chart: ExcelItem = { kind: 'chart', anchor: answer.anchor, sheet: 'Budget', label: 'Private title', limited: true }
    const items = excelReadItems([chart], { charts: [], pictures: [], warnings: [] })
    expect(lines(items)).toContain('C2 · saved "chart"')
    expect(lines(items)).toContain('previews are partial')
    expect(lines(items)).not.toMatch(/Private title|may still hold a control/)
    expect(lines([...items, { ...answer, state: 'unknown' }])).toContain('may still hold a control')
  })

  it('does not report blanks for a worksheet missing from the package', () => {
    const files = unzipSync(sample)
    delete files['xl/worksheets/sheet1.xml']
    const bytes = zipSync(files)
    const items = readExcelView(bytes, importXlsx(bytes))
    expect(items).toContainEqual(expect.objectContaining({ sheet: 'Decisions & notes', kind: 'warning', label: expect.stringContaining('saved cells or controls') }))
    expect(excelRange(items, 'Decisions & notes', range, new Set()).incomplete).toBe(true)
  })

  it('warns instead of claiming empty if the second pass failed', () => {
    const items = readExcelView(new Uint8Array(), importXlsx(sample))
    expect(lines(items)).toContain('may still hold a control')
    expect(lines(items)).not.toMatch(/C2 blank|is empty/)
  })

  it('omits other tabs and hidden rows, other columns, derived values and URLs', () => {
    const text = lines([
      answer, { ...answer, sheet: 'Other', label: 'secret' }, { ...answer, anchor: { row: 1, column: 1 }, label: 'secret' },
      ...(['link', 'chart', 'pivot', 'sparkline'] as const).map(kind => ({ kind, label: 'secret', detail: 'secret', src: 'secret', url: 'secret', sheet: 'Budget', anchor: answer.anchor }))
    ])
    expect(text).toContain('C2 · saved "Checkbox, checked No"')
    expect(text).toContain('D2 blank')
    expect(text).not.toContain('secret')
    expect(lines([answer], [1])).not.toContain('checked')
    expect(lines([{ ...answer, state: 'unknown' }])).toContain('unknown')
    expect(lines([{ ...answer, state: 'mixed' }])).toContain('mixed')
  })

  it('explicitly limits both object and value output and never implies a truncated control is blank', () => {
    expect(lines([{ ...answer, label: 'Checkbox, ' + 'x'.repeat(600) + ', checked' }])).toContain('…, checked')
    const result = lines(Array.from({ length: 2000 }, () => answer))
    expect(result).toMatch(/^Limited result/)
    expect(result).not.toContain('D2 blank')
    expect(result.length).toBeLessThan(17_000)
    const large = sheetReadLines([[{ at: 'A1', v: 'x'.repeat(60_000) }]])
    expect(large[0]).toContain('Limited result')
    expect(large.join('').length).toBeLessThan(49_000)
    expect(sheetReadLines([])).toEqual(['(no rows to show)'])
  })

  it("names a sheet's checkbox by its state", () => {
    expect(sheetReadLines([[{ at: 'E4', v: 1, check: true }, { at: 'E5', v: 0, check: false }, { at: 'E6', check: false }, { at: 'E7', v: true, f: '=D7>0', check: true }]])).toEqual([
      'E4 checkbox ticked (TRUE)  |  E5 checkbox not ticked (FALSE)  |  E6 checkbox not ticked (FALSE)  |  E7 checkbox ticked (TRUE) by =D7>0'
    ])
  })
})
