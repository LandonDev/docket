import { shiftMtime } from '../mtime.testkit'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { importXlsx, readObjects } from 'work-kit/sheet/xlsx'
import { RULES_SET } from '@shared/work/sheets'
import { readObjectsResource } from 'work-kit/sheet/engine'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { ClientRequestSchema, type ClientRequest } from '@shared/contract'
import type { WorkPush } from '@shared/contract-work'
import { SHEET_LOAD_MAX, SHEET_ROW, type SheetView } from '@shared/contract-work-sheets'
import type { SessionMeta } from '@shared/events'
import type { CanvasSource, WorkScope } from '@shared/work'
import { openDb, Store } from '../../db'
import type { SessionRegistry } from '../../sessions'
import { canvasStoreOf } from '../canvas/store'
import { SET_RANGE_VALUES } from './mutations'
import { PACKAGE_UNIT } from './packages'

/**
 * The sheets module end to end over an opened package: a real database,
 * `startWork` with the canvas and sheets modules, the methods through the
 * mount and the tools as a thread's harness calls them. The jobs run in this
 * process (the app runs them in the sheet worker).
 */
const state = vi.hoisted(() => ({ shared: false, routine: null as string | null, said: [] as string[] }))
vi.mock('../scope', async (original) => ({
  ...(await original<typeof import('../scope')>()),
  scopePart: () => ({
    scopeOf: (id: string): WorkScope => ({ sessionId: id, workspaceId: 'w1', sector: null, host: 'env_test', away: false, routineRunId: state.routine, shared: () => state.shared }),
    createWorkspace: async () => {
      throw new Error('not in this test')
    },
    admitSession: () => {}
  })
}))
vi.mock('../threads', () => ({
  threadsPart: () => ({
    threads: {
      start: async () => 'x',
      resume: async () => {},
      ownerSaid: (_id: string, quote: string) => state.said.some((w) => w.includes(quote))
    }
  })
}))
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
const pushes: WorkPush[] = []
const sessions = new Map<string, SessionMeta>()
const registry = {
  get: (id: string) => sessions.get(id) ?? null,
  onRemoved: () => () => {},
  onWorkspaceDeleted: () => () => {},
  refreshOwnMeta: () => {}
} as unknown as SessionRegistry

const call = async <T = unknown,>(method: string, params: unknown): Promise<T> => {
  const out = await work.handle(ClientRequestSchema.parse({ id: '1', method, params } as ClientRequest), LOCAL_PRINCIPAL)
  return (out.handled ? out.result : undefined) as T
}
const tool = async (name: string, args: unknown): Promise<{ text: string; isError?: boolean }> => {
  const r = (await work.tools.call({ id: 't1', scope: 'work' }, name, args, new AbortController().signal)) as { content: Array<{ text?: string }>; isError?: boolean }
  return { text: r.content.map((c) => c.text ?? '').join(''), isError: r.isError }
}
const file = (path: string): CanvasSource => ({ at: 'file', host: 'env_test', path })
/** One of our old charts kept beside a sheet (a row of `work_sheets_charts`), as the app kept them before sheets kept their own. */
const oldChart = (store: string, chart: { id: string; sheet: string; range: string; title: string; row: number; col: number }): void =>
  void db.prepare('INSERT INTO work_sheets_charts (store, id, json) VALUES (?, ?, ?)').run(store, chart.id, JSON.stringify(chart))
let path: string
let itemId: string
const valueAt = (sheet: string, row: number, col: number): unknown => {
  const { workbook } = importXlsx(new Uint8Array(readFileSync(path)))
  const id = workbook.sheetOrder.find((s) => workbook.sheets[s]?.name === sheet)!
  return workbook.sheets[id]?.cellData?.[row]?.[col]?.v
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-sheets-'))
  db = openDb(join(dir, 'test.db'))
  pushes.length = 0
  Object.assign(state, { shared: false, routine: null, said: [] })
  sessions.set('t1', { id: 't1', provider: 'claude', workspaceId: 'w1', scope: 'work' } as SessionMeta)
  work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: () => {}, remoteFence: { roots: () => [dir], denied: () => [] } }, [canvas, sheets])
  work.pushes.onPush((p) => pushes.push(p))
  await call('work.set', { enabled: true })
  path = join(dir, 'Budget.xlsx')
  copyFileSync(join(CORPUS, 'formulas.xlsx'), path)
  itemId = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(path), title: 'Budget.xlsx' }).id
  pushes.length = 0
})
afterEach(() => {
  work.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe("what a subagent's sheet call says it did (work/working.ts)", () => {
  const kid = async (name: string, args: unknown) => (await work.tools.call({ id: 'k1', parentId: 't1', scope: 'work' } as SessionMeta, name, args, new AbortController().signal)) as { isError?: boolean }
  const said = () => (registry as unknown as { workingOf: (m: SessionMeta) => { things: { kind: string; item?: string; effect: string }[] } | null }).workingOf(sessions.get('k1')!)?.things.map((t) => [t.kind, t.item ?? null, t.effect]) ?? []
  beforeEach(() => void sessions.set('k1', { id: 'k1', parentId: 't1', provider: 'claude', workspaceId: 'w1', scope: 'work' } as SessionMeta))

  it('reads, writes and suggests by the write rule, on the item in its root\'s pane', async () => {
    await kid('sheet_read', { item: itemId, range: 'Data!A1:B2' })
    expect(said()).toEqual([['sheet', itemId, 'read']])
    await kid('sheet_write', { item: itemId, cells: [{ at: 'A2', v: 9 }], because: 'own' })
    expect(said()).toEqual([['sheet', itemId, 'write']])
    state.shared = true
    await kid('sheet_write', { item: itemId, cells: [{ at: 'A3', v: 9 }], because: 'own' })
    expect(said()).toEqual([['sheet', itemId, 'suggest']])
    await kid('sheet_format', { item: itemId, range: 'Data!A1', format: { bold: true }, because: 'own' })
    expect(said()).toEqual([['sheet', itemId, 'suggest']])
    state.shared = false
    await kid('sheet_format', { item: itemId, range: 'Data!A1', format: { bold: true }, because: 'own' })
    expect(said()).toEqual([['sheet', itemId, 'write']])
  })

  it('says a suggestion of sheet_suggest as one', async () => {
    await kid('sheet_suggest', { item: itemId, cells: [{ at: 'A2', v: 4 }] })
    expect(said()).toEqual([['sheet', itemId, 'suggest']])
  })

  it('says nothing for a refused call: no such item, or a file that is not there', async () => {
    expect((await kid('sheet_write', { item: 'nope', cells: [{ at: 'A2', v: 9 }], because: 'own' })).isError).toBe(true)
    expect((await kid('sheet_read', { file: join(dir, 'missing.xlsx'), range: 'A1' })).isError).toBe(true)
    expect(said()).toEqual([])
  })
})

describe('a package in the canvas', () => {
  it('opens with its view and loads its bytes by range at the view\'s rev', async () => {
    const view = await call<SheetView>('work.sheets.open', { itemId })
    expect(view).toMatchObject({ itemId, sessionId: 't1', name: 'Budget.xlsx', store: 'package', rev: 0, shared: false, mode: 'writes', suggestions: [] })
    expect(view.reach).toBeUndefined()
    // Each tab's name by its sheet id, so the phone's Review Changes can name a cell's tab.
    const book = importXlsx(new Uint8Array(readFileSync(path))).workbook
    expect(view.tabs).toEqual(Object.fromEntries(book.sheetOrder.map((id) => [id, book.sheets[id]!.name])))
    expect(Object.values(view.tabs ?? {})).toContain('Data')
    const size = readFileSync(path).length
    const a = await call<{ data: string; size: number; format: string }>('work.sheets.load', { itemId, rev: 0, offset: 0, length: 1000 })
    const b = await call<{ data: string }>('work.sheets.load', { itemId, rev: 0, offset: 1000, length: size })
    expect(a).toMatchObject({ size, format: 'xlsx' })
    expect(Buffer.concat([Buffer.from(a.data, 'base64'), Buffer.from(b.data, 'base64')]).equals(readFileSync(path))).toBe(true)
  })

  it('carries the book\'s first piece with the view when asked, the same bytes a load answers', async () => {
    const plain = await call<SheetView & { first?: unknown }>('work.sheets.open', { itemId })
    expect(plain.first).toBeUndefined()
    const view = await call<SheetView & { first?: { data: string; size: number; rev: number; format: string } }>('work.sheets.open', { itemId, first: true })
    const load = await call<{ data: string; size: number; rev: number; format: string }>('work.sheets.load', { itemId, rev: view.rev, offset: 0, length: SHEET_LOAD_MAX })
    expect(view.first).toEqual(load)
    expect(Buffer.from(view.first!.data, 'base64').equals(readFileSync(path))).toBe(true)
  })

  it('saves the owner\'s edit, pushes the new rev, and takes an edit made one revision behind', async () => {
    const view = await call<SheetView>('work.sheets.open', { itemId })
    const sheet = importXlsx(new Uint8Array(readFileSync(path))).workbook.sheetOrder[0]
    const m = { id: SET_RANGE_VALUES, params: { unitId: PACKAGE_UNIT, subUnitId: sheet, cellValue: { 1: { 0: { v: 42 } } } } }
    expect(await call('work.sheets.edit', { itemId, baseRev: view.rev, mutations: [m] })).toEqual({ rev: 1 })
    expect(valueAt('Data', 1, 0)).toBe(42)
    expect(pushes.some((p) => p.push === 'work.sheets' && p.itemId === itemId && p.rev === 1)).toBe(true)
    // Only cell edits came between, so the cells are where the editor saw them.
    expect(await call('work.sheets.edit', { itemId, baseRev: 0, mutations: [m] })).toEqual({ rev: 2 })
  })

  it('reads cells for an agent, with formulas', async () => {
    const r = await tool('sheet_read', { item: itemId, range: 'Data!A1:B2' })
    expect(r.isError).toBeUndefined()
    expect(r.text.split('\n')[0]).toBe('Data')
    expect(r.text).toContain('A2 1')
  })

  it('on his own sheet an agent\'s own idea is written, with the written line and Undo', async () => {
    const r = await tool('sheet_write', { item: itemId, cells: [{ at: 'A2', v: 9 }], because: 'own' })
    expect(r.text).toBe('Wrote A2.')
    expect(valueAt('Data', 1, 0)).toBe(9)
    const view = await call<SheetView>('work.sheets.open', { itemId })
    expect(view.written?.text).toBe('Wrote A2')
    await call('work.sheets.undo', { itemId, writeId: view.written!.id })
    expect(valueAt('Data', 1, 0)).toBe(1)
    expect((await call<SheetView>('work.sheets.open', { itemId })).written).toBeUndefined()
  })

  it('on a shared sheet an agent\'s own idea waits as suggestions; what the owner asked for is written at once', async () => {
    state.shared = true
    const own = await tool('sheet_write', { item: itemId, cells: [{ at: 'A2', v: 5 }, { at: 'B2', v: 'x' }], because: 'own', reason: 'Round the totals' })
    expect(own.text).toMatch(/^Suggested in the sheet: 2 cells, because others share this sheet/)
    expect(valueAt('Data', 1, 0)).toBe(1)
    const view = await call<SheetView>('work.sheets.open', { itemId })
    expect(view.suggestions.map((s) => [s.row, s.col, s.base?.v, s.proposed?.v, s.state, s.reason])).toEqual([
      [1, 0, 1, 5, 'pending', 'Round the totals'],
      [1, 1, view.suggestions[1].base?.v, 'x', 'pending', 'Round the totals']
    ])
    // a quote he never typed does not count as asked
    const fake = await tool('sheet_write', { item: itemId, cells: [{ at: 'A3', v: 1 }], because: 'asked', quote: 'set A3 to one please' })
    expect(fake.text).toMatch(/quote was not found/)
    state.said = ['please set A4 to 100 in the budget']
    const asked = await tool('sheet_write', { item: itemId, cells: [{ at: 'A4', v: 100 }], because: 'asked', quote: 'set A4 to 100' })
    expect(asked.text).toBe('Wrote A4.')
    expect(valueAt('Data', 3, 0)).toBe(100)
    // A routine's run suggests on a shared sheet: no grant covers its write (milestone 50's hold review, finding 6); on his own it writes.
    state.routine = 'run1'
    expect((await tool('sheet_write', { item: itemId, cells: [{ at: 'A5', v: 7 }], because: 'routine' })).text).toMatch(/^Suggested in the sheet: 1 cell, because .* none does, so this counts as your own idea\.$/)
    expect(valueAt('Data', 4, 0)).not.toBe(7)
    state.shared = false
    expect((await tool('sheet_write', { item: itemId, cells: [{ at: 'A6', v: 8 }], because: 'routine' })).text).toBe('Wrote A6.')
  })

  it('accepts one suggestion into the file and leaves the rest; an owner edit over a pending cell makes it a conflict', async () => {
    await tool('sheet_suggest', { item: itemId, cells: [{ at: 'A2', v: 5 }, { at: 'A3', v: 6 }, { at: 'A4', v: 8 }] })
    let view = await call<SheetView>('work.sheets.open', { itemId })
    const [a2, a3] = view.suggestions
    view = await call<SheetView>('work.sheets.review', { itemId, which: { ids: [a2.id] }, verdict: 'accept' })
    expect(valueAt('Data', 1, 0)).toBe(5)
    expect(view.suggestions.map((s) => s.row)).toEqual([2, 3])
    const m = { id: SET_RANGE_VALUES, params: { unitId: PACKAGE_UNIT, subUnitId: a3.sheet, cellValue: { 2: { 0: { v: 99 } } } } }
    await call('work.sheets.edit', { itemId, baseRev: view.rev, mutations: [m] })
    view = await call<SheetView>('work.sheets.open', { itemId })
    expect(view.suggestions.find((s) => s.id === a3.id)?.state).toBe('conflict')
    view = await call<SheetView>('work.sheets.review', { itemId, which: 'all', verdict: 'reject' })
    expect(view.suggestions).toEqual([])
    expect(valueAt('Data', 2, 0)).toBe(99)
  })

  it('accepts all over a package; a change from outside orphans what waits; a cell changed since is not written', async () => {
    await tool('sheet_suggest', { item: itemId, cells: [{ at: 'A2', v: 5 }, { at: 'A3', v: 6 }] })
    let view = await call<SheetView>('work.sheets.review', { itemId, which: 'all', verdict: 'accept' })
    expect(view.suggestions).toEqual([])
    expect([valueAt('Data', 1, 0), valueAt('Data', 2, 0)]).toEqual([5, 6])

    await tool('sheet_suggest', { item: itemId, cells: [{ at: 'A4', v: 8 }] })
    // He types over A4 in the canvas: accepting it now would write over his edit.
    const sheet = importXlsx(new Uint8Array(readFileSync(path))).workbook.sheetOrder[0]
    view = await call<SheetView>('work.sheets.open', { itemId })
    await call('work.sheets.edit', { itemId, baseRev: view.rev, mutations: [{ id: SET_RANGE_VALUES, params: { unitId: PACKAGE_UNIT, subUnitId: sheet, cellValue: { 3: { 0: { v: 77 } } } } }] })
    view = await call<SheetView>('work.sheets.review', { itemId, which: 'all', verdict: 'accept' })
    expect(view.suggestions.map((s) => s.state)).toEqual(['conflict'])
    expect(valueAt('Data', 3, 0)).toBe(77)
    await call('work.sheets.review', { itemId, which: 'all', verdict: 'reject' })

    await tool('sheet_suggest', { item: itemId, cells: [{ at: 'A5', v: 9 }] })
    // Excel saves the file with rows inserted: no cell is where the agent saw it for sure.
    copyFileSync(join(CORPUS, 'formats.xlsx'), path)
    shiftMtime(path, 5_000)
    view = await call<SheetView>('work.sheets.open', { itemId })
    expect(view.suggestions.map((s) => s.state)).toEqual(['orphaned'])
    await expect(call('work.sheets.review', { itemId, which: { ids: [view.suggestions[0].id] }, verdict: 'accept' })).rejects.toThrow(/changed since/)
  })

  it('accepts over the file it checked: a co-author\'s save that lands after the check refuses the write, and his file stands', async () => {
    // Council r1 (Sol 4): the check read A2, Excel saved rows put in, and the checked A2 went into the new file.
    await tool('sheet_suggest', { item: itemId, cells: [{ at: 'A2', v: 5 }] })
    const view = await call<SheetView>('work.sheets.open', { itemId })
    const { PackageStore } = await import('./packages')
    const real = PackageStore.prototype.cellsAt
    const spy = vi.spyOn(PackageStore.prototype, 'cellsAt').mockImplementationOnce(async function (this: InstanceType<typeof PackageStore>, ...args: Parameters<typeof real>) {
      const got = await real.apply(this, args)
      copyFileSync(join(CORPUS, 'formats.xlsx'), path)
      shiftMtime(path, 5_000)
      return got
    })
    try {
      await expect(call('work.sheets.review', { itemId, which: { ids: [view.suggestions[0].id] }, verdict: 'accept' })).rejects.toThrow(/changed while accepting/)
    } finally {
      spy.mockRestore()
    }
    expect(readFileSync(path).equals(readFileSync(join(CORPUS, 'formats.xlsx')))).toBe(true)
    expect((await call<SheetView>('work.sheets.open', { itemId })).suggestions.map((s) => s.state)).toEqual(['orphaned'])
  })

  it('a press naming a pending cell and one changed since writes the pending one and answers the view: never a failure after a write', async () => {
    // Council r2 (Sol 10): the host wrote A2, then threw for A3, and the window kept the old review.
    await tool('sheet_suggest', { item: itemId, cells: [{ at: 'A2', v: 5 }, { at: 'A3', v: 6 }] })
    let view = await call<SheetView>('work.sheets.open', { itemId })
    const sheet = importXlsx(new Uint8Array(readFileSync(path))).workbook.sheetOrder[0]
    await call('work.sheets.edit', { itemId, baseRev: view.rev, mutations: [{ id: SET_RANGE_VALUES, params: { unitId: PACKAGE_UNIT, subUnitId: sheet, cellValue: { 2: { 0: { v: 77 } } } } }] })
    view = await call<SheetView>('work.sheets.review', { itemId, which: { ids: view.suggestions.map((s) => s.id) }, verdict: 'accept' })
    expect([valueAt('Data', 1, 0), valueAt('Data', 2, 0)]).toEqual([5, 77])
    expect(view.suggestions.map((s) => [s.row, s.state])).toEqual([[2, 'conflict']])
    // one by itself that cannot be taken is still refused in words, and nothing is written
    await expect(call('work.sheets.review', { itemId, which: { ids: [view.suggestions[0]!.id] }, verdict: 'accept' })).rejects.toThrow(/changed since/)
  })

  it('a file moved away keeps both: its newest kept copy is put back where it was, and the moved file is left alone', async () => {
    const view = await call<SheetView>('work.sheets.open', { itemId })
    const sheet = importXlsx(new Uint8Array(readFileSync(path))).workbook.sheetOrder[0]
    const m = { id: SET_RANGE_VALUES, params: { unitId: PACKAGE_UNIT, subUnitId: sheet, cellValue: { 1: { 0: { v: 42 } } } } }
    expect(await call('work.sheets.edit', { itemId, baseRev: view.rev, mutations: [m] })).toEqual({ rev: 1 })
    const saved = readFileSync(path)
    // moved in the Finder, and changed there since
    mkdirSync(join(dir, 'Elsewhere'))
    const moved = join(dir, 'Elsewhere', 'Budget.xlsx')
    renameSync(path, moved)
    writeFileSync(moved, 'his newer bytes')
    const gone = await call<SheetView>('work.sheets.open', { itemId })
    expect(gone.missing).toBe(true)
    const back = await call<SheetView>('work.sheets.restore', { itemId, rev: gone.rev })
    expect(back.missing).toBeUndefined()
    expect(back.rev).toBe(1)
    expect(readFileSync(path).equals(saved)).toBe(true)
    expect(readFileSync(moved, 'utf8')).toBe('his newer bytes')
    expect(valueAt('Data', 1, 0)).toBe(42)
    // the file put back is the one the sheet stands on: the next edit saves into it, with no change from outside between
    expect(await call('work.sheets.edit', { itemId, baseRev: 1, mutations: [m] })).toEqual({ rev: 2 })
  })

  it('lists history and compares two revisions', async () => {
    await tool('sheet_write', { item: itemId, cells: [{ at: 'A2', v: 3 }], because: 'own' })
    const { revisions } = await call<{ revisions: { rev: number; label: string }[] }>('work.sheets.history', { itemId })
    expect(revisions.map((r) => [r.rev, r.label])).toEqual([
      [1, 'Wrote A2'],
      [0, 'As opened']
    ])
    const diff = await call<{ cells: { sheetName: string; row: number; col: number; before: { v: unknown }; after: { v: unknown } }[] }>('work.sheets.compare', { itemId, from: 0, to: 1 })
    expect(diff.cells.find((c) => c.sheetName === 'Data')).toMatchObject({ row: 1, col: 0, before: { v: 1 }, after: { v: 3 } })
  })

  it('offers the switch for a file with macros, and says where Excel is not', async () => {
    const xlsm = join(dir, 'Macro.xlsm')
    copyFileSync(join(CORPUS, 'macro.xlsm'), xlsm)
    const id = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(xlsm), title: 'Macro.xlsm' }).id
    const view = await call<SheetView>('work.sheets.open', { itemId: id })
    expect(view.reach?.to).toBe('excel')
    expect(view.reach!.parts).toContain('macros')
    if (process.platform === 'linux') await expect(call('work.sheets.switch', { itemId: id })).rejects.toThrow(/Excel is not on this host/)
  })

  it('shows an old chart row of an opened Excel file as the chart it becomes, and writes it into the file with the next change to its tab\'s charts', async () => {
    const sheet = importXlsx(new Uint8Array(readFileSync(path))).workbook.sheetOrder[0]!
    const chart = { id: 'c1', sheet, range: 'A1:B5', title: 'Totals', row: 2, col: 4 }
    const before = readFileSync(path)
    oldChart(`file:${path}`, chart)
    const view = await call<SheetView>('work.sheets.open', { itemId })
    // Drawn as a real chart on the grid, and nothing is written yet.
    expect(view.legacyCharts).toMatchObject([{ id: 'legacy:c1', sheet: 'Data', kind: 'bar', title: { text: 'Totals' }, series: [{ categories: { ref: "'Data'!$A$1:$A$5" }, values: { ref: "'Data'!$B$1:$B$5" } }] }])
    expect(readFileSync(path).equals(before)).toBe(true)
    // His next change to that tab's charts sends the tab's list, the old chart in it.
    const list = { id: RULES_SET, params: { kind: 'charts', subUnitId: sheet, list: view.legacyCharts } }
    const got = await call<{ rev: number; ids?: Record<string, { id: string }> }>('work.sheets.edit', { itemId, baseRev: view.rev, mutations: [list] })
    const [written] = readObjects(new Uint8Array(readFileSync(path))).charts
    expect(written).toMatchObject({ sheet: 'Data', kind: 'bar', title: { text: 'Totals' } })
    expect(got.ids).toEqual({ 'legacy:c1': { id: written!.id } })
    // The row is done with: the file holds the chart now.
    const after = await call<SheetView>('work.sheets.open', { itemId })
    expect(after.legacyCharts).toBeUndefined()
  })

  it('shows an old chart row of a workbook desktop Excel or Google holds as the chart it becomes, to see: no control to change it', async () => {
    const { setCarrier } = await import('../office/index')
    const { FakeOffice } = await import('../office/fake')
    const { GOOGLE_MIME } = await import('../google/client')
    const book = 'https://contoso.sharepoint.com/sites/t/Budget.xlsx'
    const office = new FakeOffice()
    office.addBook(book, { Data: { A1: 'Rent', B1: 1200 } })
    setCarrier(() => office)
    try {
      const sources: Array<[CanvasSource, string]> = [
        [{ at: 'microsoft', host: 'env_test', app: 'excel', name: 'Budget.xlsx', ref: { kind: 'url', url: book } }, `excel:${book}`],
        [{ at: 'google', account: 'me@example.com', fileId: 'sh1', mime: GOOGLE_MIME.sheet } as CanvasSource, 'google:sh1']
      ]
      for (const [source, store] of sources) {
        const id = canvasStoreOf(db).open('t1', { kind: 'sheet', source, title: 'Budget' }).id
        // these workbooks name each sheet by its tab, as the row names its sheet
        oldChart(store, { id: 'c1', sheet: 'Data', range: 'A1:B5', title: 'Totals', row: 2, col: 4 })
        const view = await call<SheetView>('work.sheets.open', { itemId: id })
        expect(view.legacyCharts, store).toMatchObject([{ id: 'legacy:c1', sheet: 'Data', kind: 'bar', title: { text: 'Totals' }, series: [{ values: { ref: "'Data'!$B$1:$B$5" } }] }])
        // the store keeps no charts: none of the controls that would change one
        for (const control of ['chart', 'picture', 'objects']) expect(view.row ?? [], store).not.toContain(control)
      }
    } finally {
      setCarrier(() => null)
    }
  })

  it('ends an old chart row he took off the grid: its tab\'s list was saved without it', async () => {
    const sheet = importXlsx(new Uint8Array(readFileSync(path))).workbook.sheetOrder[0]!
    oldChart(`file:${path}`, { id: 'c1', sheet, range: 'A1:B5', title: 'Totals', row: 2, col: 4 })
    const view = await call<SheetView>('work.sheets.open', { itemId })
    await call('work.sheets.edit', { itemId, baseRev: view.rev, mutations: [{ id: RULES_SET, params: { kind: 'charts', subUnitId: sheet, list: [] } }] })
    expect((await call<SheetView>('work.sheets.open', { itemId })).legacyCharts).toBeUndefined()
    expect(readObjects(new Uint8Array(readFileSync(path))).charts).toEqual([])
  })
})

describe('a .csv in the canvas, and the model writer', () => {
  /** The Work service's sheet host, in this process: main's calls go to it as they would over the socket. */
  const serve = async (): Promise<void> => {
    const { SheetHost } = await import('./host/host')
    const { TcsheetBackend } = await import('./host/backends')
    const host = new SheetHost((ref) => new TcsheetBackend((ref as { tcsheet: string }).tcsheet))
    const service = (work.ctx as unknown as { service: { internal: (route: string, body: Record<string, never>) => Promise<unknown> } }).service
    service.internal = async (route, b: Record<string, never>) => {
      const op = route.split('/').pop()!
      const call = host as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
      if (op === 'open') return call.open(b.sheet)
      if (op === 'snapshot') return call.snapshot(b.sheet, b.rev, b.offset, b.length)
      if (op === 'apply') return call.apply(b.sheet, b.baseRev, b.mutations, b.by)
      throw new Error(`not in this test: ${op}`)
    }
  }

  it('shows an old chart row of a .tcsheet as the chart it becomes, and keeps it with the sheet at the next change to its tab\'s charts', async () => {
    await serve()
    const { TcsheetBackend } = await import('./host/backends')
    const plan = join(dir, 'Plan.tcsheet')
    TcsheetBackend.create(plan, 'Plan')
    const id = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(plan), title: 'Plan' }).id
    oldChart(`tcsheet:${plan}`, { id: 'c1', sheet: 'sheet1', range: 'A1:B5', title: 'Totals', row: 2, col: 4 })
    const view = await call<SheetView>('work.sheets.open', { itemId: id })
    expect(view.row).toEqual(expect.arrayContaining(['chart', 'picture', 'objects']))
    expect(view.legacyCharts).toMatchObject([{ id: 'legacy:c1', sheet: 'Sheet1', kind: 'bar', title: { text: 'Totals' } }])
    const list = { id: RULES_SET, params: { unitId: 'workbook', kind: 'charts', subUnitId: 'sheet1', list: view.legacyCharts } }
    await call('work.sheets.edit', { itemId: id, baseRev: view.rev, mutations: [list] })
    // kept with the sheet now, and the row is done with
    expect((await call<SheetView>('work.sheets.open', { itemId: id })).legacyCharts).toBeUndefined()
    const { SheetHost } = await import('./host/host')
    const cold = new SheetHost(() => new TcsheetBackend(plan))
    const snapshot = JSON.parse((await cold.snapshotJson({ tcsheet: plan })).json) as Parameters<typeof readObjectsResource>[0]
    cold.close()
    expect(readObjectsResource(snapshot)?.charts.map((c) => [c.id, c.title?.text])).toEqual([['legacy:c1', 'Totals']])
  })

  it('says which format controls a sheet keeps: every one for a .tcsheet and for an opened Excel file', async () => {
    await serve()
    const { TcsheetBackend } = await import('./host/backends')
    const path = join(dir, 'Plan.tcsheet')
    TcsheetBackend.create(path, 'Plan')
    const id = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(path), title: 'Plan' }).id
    const view = await call<SheetView>('work.sheets.open', { itemId: id })
    expect(view.store).toBe('tcsheet')
    expect(view.row).toEqual([...SHEET_ROW.tcsheet])
    expect(view.row).toContain('fill')
    const pkg = await call<SheetView>('work.sheets.open', { itemId })
    expect(pkg.store).toBe('package')
    expect(pkg.row).toEqual([...SHEET_ROW.package])
    expect(pkg.row).toContain('borders')
    // What a note's pop-over offers, by store: an Excel file rewords a note it has; a sheet of ours makes and removes them too.
    expect(view.notes).toEqual(['edit', 'add', 'remove'])
    expect(pkg.notes).toEqual(['edit'])
  })

  it('opens a .csv as a sheet of its own, and saves it back as .csv and out as .xlsx', async () => {
    await serve()
    const csv = join(dir, 'People.csv')
    writeFileSync(csv, 'name,age\r\nAda,36\r\n')
    const id = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(csv), title: 'People.csv' }).id
    const view = await call<SheetView>('work.sheets.open', { itemId: id })
    expect(view).toMatchObject({ store: 'csv', rev: 0, name: 'People.csv' })
    // a sheet read from a .csv keeps cell contents only: the host lists no format control for it
    expect(view.row).toBeUndefined()
    await call('work.sheets.edit', { itemId: id, baseRev: 0, mutations: [{ id: SET_RANGE_VALUES, params: { unitId: 'workbook', subUnitId: 'sheet1', cellValue: { 2: { 0: { v: 'Grace' }, 1: { v: 45 } } } } }] })
    const back = await call<{ path: string; folder?: string }>('work.sheets.export', { itemId: id, format: 'csv' })
    expect(back.path).toBe(csv)
    // the folder it landed in, for the toast to name and Show
    expect(back.folder).toBe(dir)
    expect(readFileSync(csv, 'utf8')).toBe('name,age\r\nAda,36\r\nGrace,45\r\n')
    const x = await call<{ path: string }>('work.sheets.export', { itemId: id, format: 'xlsx' })
    expect(x.path).toBe(join(dir, 'People.xlsx'))
    const { workbook } = importXlsx(new Uint8Array(readFileSync(x.path)))
    expect(workbook.sheets[workbook.sheetOrder[0]]?.cellData?.[2]?.[1]?.v).toBe(45)
    expect((await call<{ path: string }>('work.sheets.export', { itemId: id, format: 'xlsx' })).path).toBe(join(dir, 'People (2).xlsx'))
  })

  it('names no folder for a sheet written among the item\'s own files, which no place shows', async () => {
    await serve()
    const { TcsheetBackend } = await import('./host/backends')
    const path = join(dir, 'Plan.tcsheet')
    TcsheetBackend.create(path, 'Plan')
    const id = canvasStoreOf(db).open('t1', { kind: 'sheet', source: file(path), title: 'Plan' }).id
    await call<SheetView>('work.sheets.open', { itemId: id })
    const out = await call<{ path: string; folder?: string }>('work.sheets.export', { itemId: id, format: 'xlsx' })
    expect(out.path.endsWith('Plan.xlsx')).toBe(true)
    expect(out.folder).toBeUndefined()
  })

  it('writes one sheet of an opened package as .csv beside it, and refuses to write it as .xlsx', async () => {
    const out = await call<{ path: string; folder?: string }>('work.sheets.export', { itemId, format: 'csv', sheet: 'Data' })
    expect(out.path).toBe(join(dir, 'Budget.csv'))
    expect(out.folder).toBe(dir)
    expect(readFileSync(out.path, 'utf8').split('\r\n')[1]).toMatch(/^1,/)
    await expect(call('work.sheets.export', { itemId, format: 'xlsx' })).rejects.toThrow(/Excel file already/)
  })
})
