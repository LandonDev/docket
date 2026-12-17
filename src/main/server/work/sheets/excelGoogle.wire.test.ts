import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { ClientRequestSchema, type ClientRequest } from '@shared/contract'
import type { SheetView } from '@shared/contract-work-sheets'
import type { SessionMeta } from '@shared/events'
import type { CanvasSource, WorkScope } from '@shared/work'
import { openDb, Store } from '../../db'
import type { SessionRegistry } from '../../sessions'
import { fetchedFile, registerCanvasFetcher } from '../canvas/fetch'
import { canvasStoreOf } from '../canvas/store'

/**
 * SHT9 through the mount (index.ts, held.ts, jobs.ts, tools.ts): what waits in Excel as the view and
 * `sheet_read` say it, Save to Google Sheets as the view offers it, and Check in Excel's two methods on a host
 * with no Office in reach. The parts themselves are checkExcel.test.ts, toGoogle.test.ts and excelWaits.test.ts.
 */
vi.mock('../scope', async (original) => ({
  ...(await original<typeof import('../scope')>()),
  scopePart: () => ({
    scopeOf: (id: string): WorkScope => ({ sessionId: id, workspaceId: 'w1', sector: null, host: 'env_test', away: false, routineRunId: null, shared: () => false }),
    createWorkspace: async () => {
      throw new Error('not in this test')
    },
    admitSession: () => {}
  })
}))
vi.mock('../threads', () => ({ threadsPart: () => ({ threads: { start: async () => 'x', resume: async () => {}, ownerSaid: () => false } }) }))
const { startWork } = await import('../ctx')
const { canvas } = await import('../canvas/index')
const { sheets } = await import('./index')
const { setJobs } = await import('./held')
const { localJobs } = await import('./workerClient')
setJobs(localJobs)

const CORPUS = join(import.meta.dirname, 'harness/corpus')
let dir: string
let db: ReturnType<typeof openDb>
let work: ReturnType<typeof startWork>
const sessions = new Map<string, SessionMeta>()
const registry = { get: (id: string) => sessions.get(id) ?? null, onRemoved: () => () => {}, onWorkspaceDeleted: () => () => {} } as unknown as SessionRegistry

const call = async <T = unknown,>(method: string, params: unknown): Promise<T> => {
  const out = await work.handle(ClientRequestSchema.parse({ id: '1', method, params } as ClientRequest), LOCAL_PRINCIPAL)
  return (out.handled ? out.result : undefined) as T
}
const tool = async (name: string, args: unknown): Promise<string> => {
  const r = (await work.tools.call({ id: 't1', scope: 'work' }, name, args, new AbortController().signal)) as { content: Array<{ text?: string }> }
  return r.content.map((c) => c.text ?? '').join('')
}
const file = (path: string, host = 'env_test'): CanvasSource => ({ at: 'file', host, path })
const open = (corpus: string, name: string, host?: string): string => {
  const path = join(dir, name)
  copyFileSync(join(CORPUS, corpus), path)
  return canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(path, host), title: name }).id
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-sht9-'))
  db = openDb(join(dir, 'test.db'))
  sessions.set('t1', { id: 't1', provider: 'claude', workspaceId: 'w1', scope: 'work' } as SessionMeta)
  work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: () => {}, remoteFence: { roots: () => [dir], denied: () => [] } }, [canvas, sheets])
  await call('work.set', { enabled: true })
})
afterEach(() => {
  work.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('what waits in Excel', () => {
  it('is counted in the view of an opened Excel file, and absent where the grid reaches everything', async () => {
    expect((await call<SheetView>('work.sheets.open', { itemId: open('pivot.xlsx', 'Pivot.xlsx') })).reach).toEqual({ parts: ['2 pivot tables'], to: 'excel' })
    expect((await call<SheetView>('work.sheets.open', { itemId: open('macro.xlsm', 'Macro.xlsm') })).reach?.parts).toEqual(['macros', 'a form control'])
    expect((await call<SheetView>('work.sheets.open', { itemId: open('formulas.xlsx', 'Budget.xlsx') })).reach).toBeUndefined()
  })

  it('reads exact saved answers from the canvas and a file without writing the package', async () => {
    const path = join(dir, 'Answers.xlsx')
    copyFileSync(join(import.meta.dirname, '../../../../shared/work/excelView/controls.test.xlsx'), path)
    const before = readFileSync(path)
    const item = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(path), title: 'Answers.xlsx' }).id
    const read = await tool('sheet_read', { item, range: 'C2:C6' })
    expect(read).toContain('C2 · saved "Checkbox, No, checked"')
    expect(read).toContain('C3 · saved "Checkbox, No, unchecked"')
    expect(read).toContain('C4 1 · saved "Checkbox, checked"')
    expect(read).toContain('C5 0 · saved "Checkbox, unchecked"')
    expect(read).toContain('C6 blank')
    expect(read).not.toMatch(/B7|Additional|Status|https:|data:image/)
    expect(await tool('sheet_read', { file: path, range: 'Additional!C2' })).toContain('C2 0 · saved "Checkbox, unchecked"')
    expect(await tool('sheet_read', { item, range: 'E2:E9' })).not.toContain('Checkbox')
    expect(await tool('sheet_read', { item, range: 'D9' })).toContain('Comment body')
    expect(await tool('sheet_read', { item, range: 'F2' })).not.toMatch(/I7|K7|3, 8, 5/)
    expect(readFileSync(path)).toEqual(before)
  })

  it('opens a fetched Mail workbook and reads both kinds of checkbox without changing the copy', async () => {
    const bytes = readFileSync(join(import.meta.dirname, '../../../../shared/work/excelView/controls.test.xlsx'))
    const source: CanvasSource = {
      at: 'mail', threadId: 'thread', messageId: 'message', partId: '1', name: 'Answers.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: bytes.length
    }
    const item = canvasStoreOf(db).open('t1', { kind: 'sheet', source, title: source.name })
    const off = registerCanvasFetcher({ at: 'mail', fetch: async (_item, _ctx, to) => writeFileSync(to.dest, bytes) })
    try {
      await call('work.canvas.fetch', { itemId: item.id })
      const view = await call<SheetView & { first: { format: string; data: string } }>('work.sheets.open', { itemId: item.id, first: true })
      expect(view.first.format).toBe('xlsx')
      expect(view.first.data).toBe(bytes.toString('base64'))
      const read = await tool('sheet_read', { item: item.id, range: 'C2:C6' })
      expect(read).toContain('C2 · saved "Checkbox, No, checked"\nC3 · saved "Checkbox, No, unchecked"')
      expect(read).toContain('C4 1 · saved "Checkbox, checked"\nC5 0 · saved "Checkbox, unchecked"\nC6 blank')
      expect(readFileSync(fetchedFile(dir, item)).equals(bytes)).toBe(true)
    } finally {
      off()
    }
  })

  it.each([
    ['objects.xlsx', 'Objects!G10', 'G10 · saved "image"'],
    ['objects.xlsx', 'Second!B2', 'B2 "#VALUE!" · saved "image"'],
    ['objects.xlsx', 'Objects!G20', 'G20 · saved "text A text box"'],
    ['charts.xlsx', 'Data!J2:K2', 'J2 · saved "sparkline"  |  K2 · saved "chart"'],
    ['charts.xlsx', 'Data!T50', 'T50 · saved "chart"'],
    ['charts.xlsx', 'Data!K82', 'K82 · saved "chart"'],
    ['pivot.xlsx', 'Pivot!A6', 'A6 "Sum - Units" · saved "pivot"'],
    ['layout.xlsx', 'Split!C2', 'C2 3 · saved "split"'],
    ['protect_print.xlsx', 'Report!B3', 'B3 2'],
    ['macro.xlsm', 'Main!B1', 'B1 · saved "Button, Press Me"']
  ])('reads %s at %s without returning preview data or changing the package', async (name, range, expected) => {
    const item = open(name, name)
    const view = await call<SheetView & { first: { data: string } }>('work.sheets.open', { itemId: item, first: true })
    const bytes = readFileSync(join(CORPUS, name))
    expect(view.first.data).toBe(bytes.toString('base64'))
    const read = await tool('sheet_read', { item, range })
    expect(read.split('\n')).toContain(expected)
    if (name === 'protect_print.xlsx') expect(read).toContain('Check sheet protection in Excel.')
    expect(read).not.toMatch(/data:image|https?:|xl\/|SalesByRegion|Radar|may still hold a control/)
    expect(readFileSync(join(dir, name)).equals(bytes)).toBe(true)
  })

  it('reports a native chart only at its anchor without offering an extra Excel switch', async () => {
    const item = open('print/chart-print.xlsx', 'Native.xlsx')
    expect((await call<SheetView>('work.sheets.open', { itemId: item })).reach).toBeUndefined()
    expect(await tool('sheet_read', { item, range: 'D5' })).toContain('· saved "chart"')
    expect(await tool('sheet_read', { item, range: 'E5' })).not.toContain('· saved')
  })

  it('applies uncached filter criteria to both cells and picture anchors in visible reads', async () => {
    const objects = open('objects.xlsx', 'Filtered.xlsx')
    const visible = await tool('sheet_read', { item: objects, range: 'A2:G10', rows: 'visible' })
    expect(visible).not.toMatch(/A2 |G2 · saved/)
    expect(visible).toContain('3 hidden rows left out')
    expect(visible).toContain('G10 · saved "image"')
    expect(await tool('sheet_read', { item: objects, range: 'G3:G4', rows: 'visible' })).toContain('2 hidden rows left out')
    expect(await tool('sheet_read', { item: objects, range: 'G2' })).toContain('G2 · saved "image"')
  })

  it('refuses an unbounded visible filter without exposing cells or changing ordinary reads', async () => {
    const file = join(dir, 'Complex.xlsx')
    const files = unzipSync(readFileSync(join(CORPUS, 'objects.xlsx')))
    const part = 'xl/worksheets/sheet1.xml'
    files[part] = strToU8(strFromU8(files[part]).replace('operator="greaterThan" val="10"', 'val="a*b*c*d"'))
    writeFileSync(file, zipSync(files))
    const read = await tool('sheet_read', { file, range: 'A2:G10', rows: 'visible' })
    expect(read).toContain('too complex')
    expect(read).not.toMatch(/item1|saved "image"/)
    expect(await tool('sheet_read', { file, range: 'G2' })).toContain('G2 · saved "image"')
  })

  it('filters controls before returning visible rows and rereads a changed file', async () => {
    const file = join(dir, 'Visible.xlsx')
    const original = readFileSync(join(import.meta.dirname, '../../../../shared/work/excelView/controls.test.xlsx'))
    const files = unzipSync(original)
    const part = 'xl/worksheets/sheet1.xml'
    files[part] = strToU8(strFromU8(files[part]).replace('<row r="2"', '<row r="2" hidden="1"'))
    writeFileSync(file, zipSync(files))
    const args = { file, range: 'C2:C3', rows: 'visible' }
    const visible = await tool('sheet_read', args)
    expect(visible).not.toContain('C2')
    expect(visible).toContain('C3 · saved "Checkbox, No, unchecked"')
    expect(visible).toContain('1 hidden row')
    writeFileSync(file, original)
    expect(await tool('sheet_read', args)).toContain('C2 · saved "Checkbox, No, checked"')
  })

  it('is said to a thread that reads the workbook, once, after the cells', async () => {
    open('pivot.xlsx', 'Pivot.xlsx')
    const read = await tool('sheet_read', { file: join(dir, 'Pivot.xlsx'), range: 'A1:B2' })
    expect(read.endsWith('\n\nThis workbook also holds 2 pivot tables: only Excel changes those, and the owner opens the file there with the switch beside the sheet.')).toBe(true)
    open('formulas.xlsx', 'Budget.xlsx')
    expect(await tool('sheet_read', { file: join(dir, 'Budget.xlsx'), range: 'A1:B2' })).not.toContain('only Excel')
  })
})

describe('Save to Google Sheets, as the view offers it', () => {
  it('is offered for his own workbook and not for one on another host of his', async () => {
    expect((await call<SheetView>('work.sheets.open', { itemId: open('formulas.xlsx', 'Budget.xlsx') })).canUpload).toBe(true)
    const far = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(join(dir, 'Budget.xlsx'), 'env_other'), title: 'Far.xlsx' })
    const { canSaveToGoogle } = await import('./toGoogle')
    expect(canSaveToGoogle({ db, host: 'env_test', dataDir: dir }, far)).toBe(false)
  })
})

describe('Check in Excel on a host with no Office in reach', () => {
  it('says none, and a press is answered notInReach with nothing drawn', async () => {
    const itemId = open('formulas.xlsx', 'Budget.xlsx')
    expect(await call('work.sheets.previewOffice', { itemId })).toEqual({ app: 'excel', state: 'none' })
    expect(await call('work.sheets.preview', { itemId, format: 'xlsx', by: 'office' })).toEqual({ notInReach: 'none' })
  })
})
