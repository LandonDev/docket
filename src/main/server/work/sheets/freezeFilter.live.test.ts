import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { importXlsx } from 'work-kit/sheet/xlsx'
import { Toolchain } from '../formats/tools'
import { readText, readZip } from './patch/zip'
import { writeXlsxWhole } from './writer'

/**
 * A frozen header and a filter in a real file, through LibreOffice (TEMP_CODE_WORK_TOOLS_DATA names the toolchain's
 * data folder): our writer writes the pane as Excel does and our importer reads it back; LibreOffice opens our filter
 * as its own, the same rows hidden, and what it writes back as .xlsx our importer opens filtered, every value and
 * formula as it was. A freeze is a view setting, and LibreOffice run headless keeps none (its settings.xml has no
 * view), so the pane is held here by its XML, and Excel's own panes by layoutMatrix.test.ts.
 */

const REAL = process.env.TEMP_CODE_WORK_TOOLS_DATA
const soffice = REAL ? new Toolchain(REAL).bin('libreoffice') : null
const dir = mkdtempSync(join(tmpdir(), 'freeze-filter-live-'))
afterAll(() => void (process.env.KEEP_LIVE ? console.log('kept', dir) : rmSync(dir, { recursive: true, force: true })))

const ROWS = 20
/** Rows (0-based) whose Paid is No: what the filter hides. */
const NO = Array.from({ length: ROWS }, (_, i) => i + 1).filter((r) => r % 2 === 0)

function book() {
  const cellData: Record<number, Record<number, { v?: string | number; f?: string; t?: number }>> = { 0: { 0: { v: 'Name', t: 1 }, 1: { v: 'Miles', t: 1 }, 2: { v: 'Double', t: 1 }, 3: { v: 'Paid', t: 1 } } }
  for (let r = 1; r <= ROWS; r++) cellData[r] = { 0: { v: `Person ${r}`, t: 1 }, 1: { v: r * 3, t: 2 }, 2: { f: `=B${r + 1}*2`, v: r * 6, t: 2 }, 3: { v: r % 2 ? 'Yes' : 'No', t: 1 } }
  const filter = { s1: { ref: { startRow: 0, endRow: ROWS, startColumn: 0, endColumn: 3 }, filterColumns: [{ colId: 3, filters: { filters: ['Yes'] } }], cachedFilteredOut: NO } }
  return {
    id: 'book',
    sheetOrder: ['s1'],
    sheets: { s1: { id: 's1', name: 'Review', rowCount: 100, columnCount: 10, cellData, freeze: { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 } } },
    resources: [{ name: 'SHEET_FILTER_PLUGIN', data: JSON.stringify(filter) }]
  }
}

function convert(input: string, to: string): string {
  const profile = mkdtempSync(join(dir, 'profile-'))
  const r = spawnSync(soffice!, [`-env:UserInstallation=${pathToFileURL(profile).href}`, '--headless', '--norestore', '--nologo', '--nodefault', '--convert-to', to, '--outdir', dir, input], { timeout: 120_000, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`LibreOffice failed: ${r.stderr || r.stdout}`)
  return input.replace(/\.[a-z]+$/, `.${to.split(':')[0]}`)
}

type Read = { sheets: Record<string, { name: string; freeze?: { xSplit: number; ySplit: number }; rowData?: Record<number, { hd?: number }>; cellData?: Record<number, Record<number, { v?: unknown; f?: string }>> }>; resources?: { name: string; data: string }[] }
const hiddenOf = (wb: Read, filter: { cachedFilteredOut?: number[] } | undefined): number[] => {
  const sheet = Object.values(wb.sheets)[0]!
  const marked = Object.entries(sheet.rowData ?? {}).filter(([, row]) => row?.hd).map(([r]) => Number(r))
  return [...new Set([...marked, ...(filter?.cachedFilteredOut ?? [])])].sort((a, b) => a - b)
}
const filterOf = (wb: Read) => Object.values(JSON.parse(wb.resources?.find((r) => r.name === 'SHEET_FILTER_PLUGIN')?.data ?? '{}') as Record<string, { ref: { startRow: number; endRow: number; startColumn: number; endColumn: number }; filterColumns?: { colId: number; filters?: { filters?: string[] } }[]; cachedFilteredOut?: number[] }>)[0]

describe.skipIf(!soffice)('a frozen header and a filter through LibreOffice (TEMP_CODE_WORK_TOOLS_DATA)', () => {
  it('our file keeps its pane and opens in LibreOffice filtered, and LibreOffice\'s .xlsx opens here filtered the same', () => {
    const ours = join(dir, 'ours.xlsx')
    writeFileSync(ours, writeXlsxWhole(book() as never).bytes)
    // The pane as Excel writes it, and ours read back by ours.
    expect(readText(readZip(new Uint8Array(readFileSync(ours))), 'xl/worksheets/sheet1.xml')).toMatch(/<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"\/>/)
    const self = importXlsx(new Uint8Array(readFileSync(ours))).workbook as unknown as Read
    expect(Object.values(self.sheets)[0]!.freeze).toMatchObject({ xSplit: 1, ySplit: 1 })
    expect(filterOf(self)?.filterColumns).toEqual([{ colId: 3, filters: { filters: ['Yes'] } }])
    expect(hiddenOf(self, filterOf(self))).toEqual(NO)

    // LibreOffice's own reading: the frozen split in its view settings, the filter as a database range, the No rows hidden by it.
    const ods = convert(ours, 'ods')
    const zip = readZip(new Uint8Array(readFileSync(ods)))
    const content = readText(zip, 'content.xml')
    expect(content).toMatch(/table:database-range[^>]*table:display-filter-buttons="true"/)
    expect(content).toMatch(/table:filter-condition[^>]*table:value="Yes"/)
    const filtered = [...content.matchAll(/<table:table-row[^>]*table:visibility="filter"[^>]*?(?:table:number-rows-repeated="(\d+)")?[^>]*>/g)].reduce((n, m) => n + Number(m[1] ?? 1), 0)
    expect(filtered).toBe(NO.length)

    // And back: LibreOffice's .xlsx opened by our importer.
    const back = convert(ods, 'xlsx:Calc MS Excel 2007 XML')
    const wb = importXlsx(new Uint8Array(readFileSync(back))).workbook as unknown as Read
    const sheet = Object.values(wb.sheets)[0]!
    const f = filterOf(wb)
    expect(f?.ref).toMatchObject({ startRow: 0, endRow: ROWS, startColumn: 0, endColumn: 3 })
    expect(f?.filterColumns?.find((c) => c.colId === 3)?.filters?.filters).toEqual(['Yes'])
    expect(hiddenOf(wb, f)).toEqual(NO)
    for (let r = 1; r <= ROWS; r++) {
      expect(sheet.cellData?.[r]?.[0]?.v).toBe(`Person ${r}`)
      expect(sheet.cellData?.[r]?.[2]?.f).toBe(`=B${r + 1}*2`)
      expect(Number(sheet.cellData?.[r]?.[2]?.v)).toBe(r * 6)
    }
  }, 300_000)
})
