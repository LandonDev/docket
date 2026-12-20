import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import { noLooks } from '@shared/looks'
import { renderKitDocument } from '@shared/pageKit/render'
import { KIT, readParts } from '@shared/pageKit/schema'
import { makeRig, type Rig, WS, window } from '../files/testkit'
import { closeFilesState } from '../files/handle'
import { files } from '../files/index'
import { readOnlyOf } from '../files/readOnly'
import { file } from './file'
import { ResourceHost } from './host'
import { houseOf } from './house'
import { madeUpBatches, madeUpSources, RUN_NOW, RUN_ZONE } from './run.fixtures'
import { packRun, runFacts, safe, unpackRun } from './runFacts'
import { refuseRunWrites, RUN_NAME, RunRecords, writeRun, type RunInputs } from './runRecord'
import { Store } from './store'

const kinds = (parts: { kind: string }[]) => parts.map((p) => p.kind)

describe('a made-up batch, to run.json, to parts', () => {
  it('counts the batch and lays out look E in order', async () => {
    const f = (await runFacts(madeUpSources(), 'm-guide', RUN_NOW))!
    expect(f.counts).toEqual({ total: 54, landed: 14, working: 9, review: 3, needs: 2, stopped: 0 })
    expect(f.reviews).toMatchObject({ passed: 14, open: 3, average: 1.7, rounds: [7, 5, 1, 1] })
    expect(f.reviews.skipped).toEqual([{ label: 'Astra', times: 2, until: Date.UTC(2026, 11, 19, 18, 10) }])
    expect(f.decisions.map((d) => d.away)).toEqual([true, true, false])
    expect(f.unproven.map((u) => u.thread)).toEqual(['Away page', 'Keys page'])

    const { bytes } = packRun(f, RUN_ZONE)
    const page = unpackRun(bytes)
    expect(page.title).toBe('Publish the guide')
    expect(kinds(page.parts)).toEqual([
      'scores', 'text', 'heading', 'timeline', 'heading', 'table', 'heading', 'scores', 'heading', 'columns', 'heading', 'timeline', 'heading', 'timeline', 'heading', 'text'
    ])
    const html = renderKitDocument(page.parts, page.title)
    expect(html).toContain('14 of 54')
    expect(html).toContain('26%')
    expect(html).toContain('about 5:20 PM')
    expect(html).toContain('<strong>26%</strong> landed · about 5:20 PM · written by Docket at 2:41 PM')
    // The run plan: what has run, then what is not begun, the planned threads before the steps after them.
    const plan = page.parts.find((p) => p.kind === 'timeline') as unknown as { moments: { time: string; title: string }[] }
    const waiting = plan.moments.filter((m) => !/\d/.test(m.time))
    expect(waiting.map((m) => m.time)).toEqual(['Next', ...waiting.slice(1).map(() => 'Later')])
    expect(waiting[0]!.title).toMatch(/more threads planned/)
    // Decisions, newest first.
    expect(f.decisions.map((d) => d.at)).toEqual([...f.decisions.map((d) => d.at)].sort((a, b) => a - b))
    const said = page.parts.filter((p) => p.kind === 'timeline').at(-1) as unknown as { moments: { title: string }[] }
    expect(said.moments[0]!.title).toBe(f.decisions.at(-1)!.text)
    expect(html).toContain('17 of 28 shown: what needs you, what is at work, the last three to land.')
    expect(html).toContain('Astra’s seat was skipped twice: it was at its limit until 12:10 PM.')
    // What needs him comes first, then what is at work, with the model and the scores it has.
    const table = page.parts.find((p) => p.kind === 'table') as unknown as { rows: { text?: string; detail?: string }[][] }
    expect(table.rows[0]![0]).toMatchObject({ text: 'Cover look', detail: '**Needs you** Pick a look' })
    expect(JSON.stringify(table.rows)).toContain('Fable 5.2 High')
    expect(JSON.stringify(table.rows)).toContain('None yet')
    // run.json holds the facts themselves.
    const { unzipSync, strFromU8 } = await import('fflate')
    expect(JSON.parse(strFromU8(unzipSync(bytes)['run.json']!))).toMatchObject({ masterId: 'm-guide', counts: f.counts })
  })

  it('reads a finished batch whole, with its failed step and its stopped thread', async () => {
    const f = (await runFacts(madeUpSources(), 'm-sheets', RUN_NOW))!
    expect(f.finishedAt).not.toBeNull()
    expect(f.threads.find((t) => t.title === 'Pie charts')?.state).toBe('stopped')
    expect(f.plan.map((p) => p.title)).toEqual(['Batch started', 'Gate failed', 'Publish skipped'])
    const html = renderKitDocument(unpackRun(packRun(f, RUN_ZONE).bytes).parts, f.title)
    expect(html).toContain('<strong>75%</strong> landed · stopped 9:30 AM')
    expect(html).not.toContain('shown:')
    // An ended batch has nothing at work, and its table holds every landing, so no Landed list repeats them.
    expect(html).toContain('<dt>Stopped</dt>')
    expect(html).toContain('<dt>Took</dt>')
    expect(html).not.toContain('<dt>At work</dt>')
    expect(html).not.toMatch(/>Landed<\/h2>/)
  })

  it('keeps a fenced thread to its state, and no link in a thread’s words goes live', async () => {
    const batches = madeUpBatches()
    batches.get('m-guide')!.state.children![0]!.title = 'See [the page](https://example.com)'
    const f = (await runFacts(madeUpSources(batches, (id) => id === 'g-work-1' || id === 'g-landed-3'), 'm-guide', RUN_NOW))!
    expect(f.threads.find((t) => t.id.endsWith('g-work-1'))).toMatchObject({ title: 'A fenced thread', line: undefined, state: 'working' })
    expect(f.decisions.map((d) => d.text).join(' ')).not.toMatch(/dark pictures|search page/i)
    const html = renderKitDocument(unpackRun(packRun(f, RUN_ZONE).bytes).parts, f.title)
    expect(html).not.toContain('href="https://example.com"')
    expect(safe('[a](https://x)')).toBe('[a]\u2060(https://x)')
  })

  it('asks after a thread on another host by its host and session', async () => {
    const asked: string[] = []
    const src = { ...madeUpSources(), fenced: (_m: string, id: string) => (asked.push(id), false) }
    const f = (await runFacts(src, 'm-guide', RUN_NOW))!
    expect(asked).toContain('env_mac:g-work-1')
    expect(f.threads.some((t) => t.title === 'A fenced thread')).toBe(false)
  })

  it('leaves the model and the time out of a narrow table, which stays one row a thread', () => {
    const parts = readParts([{ table: { columns: ['Thread', { name: 'Model', wide: true }, { name: 'Scores', end: true }, { name: 'Took', end: true, wide: true }], rows: [['A', 'B', 1, '2 min']] } }])
    const html = renderKitDocument(parts, 'T')
    expect(html).toContain('<th scope="col" class="k-wide">Model</th>')
    expect(html).toContain('<table class="k-table">')
  })
})

describe('the record on disk', () => {
  let rig: Rig, store: Store, inputs: RunInputs, reads: number
  const master = { id: 'm-guide', title: 'Publish the guide', workspaceId: WS, isMaster: true, masterId: null, projectId: null, parentId: null, provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high' } as unknown as SessionMeta
  beforeEach(() => {
    rig = makeRig()
    rig.db.exec(`ALTER TABLE workspaces ADD COLUMN link_id TEXT; ALTER TABLE workspaces ADD COLUMN home TEXT;
      CREATE TABLE projects(id TEXT,name TEXT,workspace_id TEXT,lifeos_project_id TEXT);
      CREATE TABLE work_links_rows(id,work_host,work_workspace_id,work_name,work_sector,code_host,code_workspace_id,code_link_id,code_name,made_at);`)
    store = new Store(rig.ctx)
    reads = 0
    const sources = madeUpSources()
    inputs = {
      sources: { ...sources, timeline: (id) => (reads++, sources.timeline(id)) },
      sessions: () => new Map([[master.id, master]]),
      zone: () => RUN_ZONE
    }
  })
  afterEach(() => {
    vi.useRealTimers()
    closeFilesState(rig.db)
    rig.close()
  })

  it('writes the record into the master’s house, listed as a run, and a shell’s write is replaced by the next', async () => {
    const r = (await writeRun(store, inputs, 'm-guide', RUN_NOW))!
    expect(r.path).toBe(join(houseOf(rig.ctx, master, inputs.sessions()).folder, RUN_NAME))
    expect(r.row).toMatchObject({ id: 'run:m-guide', kind: 'run', title: 'Publish the guide', open: { at: 'saved' } })
    expect(store.get('run:m-guide')?.path).toBe(r.path)
    expect(store.marked(r).seen).toBe(false)
    writeFileSync(r.path, 'a shell wrote this')
    const again = (await writeRun(store, inputs, 'm-guide', RUN_NOW + 60_000))!
    expect(again.path).toBe(r.path)
    expect(unpackRun(readFileSync(r.path)).title).toBe('Publish the guide')
  })

  it('opens as a stored kit page, one file a version, and Docket alone names and files it', async () => {
    const pages = join(rig.base, 'pages')
    const host = new ResourceHost(rig.ctx, {
      sessions: () => [master],
      looks: (id) => noLooks(id),
      attachments: () => [],
      pagesRoot: () => pages,
      pageTitles: async () => new Map(),
      today: async () => [],
      ownFile: async () => false,
      work: async () => rig.ctx
    })
    try {
      await writeRun(host.store, inputs, 'm-guide', RUN_NOW)
      const view = (await host.change({ act: 'open', id: 'run:m-guide' })) as { page: { sessionId: string; pageId: string; title: string; kit: number } }
      expect(view.page).toMatchObject({ title: 'Publish the guide', kit: KIT })
      const dir = join(pages, view.page.sessionId)
      expect(readdirSync(dir)).toEqual([view.page.pageId + '.html'])
      expect(readFileSync(join(dir, view.page.pageId + '.html'), 'utf8')).toContain('14 of 54')
      await writeRun(host.store, inputs, 'm-guide', RUN_NOW + 60_000)
      const next = (await host.change({ act: 'open', id: 'run:m-guide' })) as typeof view
      expect(next.page.sessionId).toBe(view.page.sessionId)
      expect(readdirSync(dir)).toEqual([next.page.pageId + '.html'])
      await expect(host.change({ act: 'rename', id: 'run:m-guide', title: 'Mine' })).rejects.toThrow('Docket names and files run records.')
      await expect(host.change({ act: 'move', id: 'run:m-guide', to: 'x' })).rejects.toThrow('Docket names and files run records.')
    } finally {
      host.watch.close()
    }
  })

  it('rewrites at most once a minute while the batch runs, and once more when it ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(RUN_NOW)
    const runs = new RunRecords(store, inputs)
    runs.changed('m-guide', false)
    await vi.waitFor(() => expect(reads).toBe(1))
    for (let i = 0; i < 20; i++) runs.changed('m-guide', false)
    runs.touched('m-guide')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(reads).toBe(1)
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(reads).toBe(2))
    runs.changed('m-guide', false)
    runs.changed('m-guide', true)
    await vi.waitFor(() => expect(reads).toBe(3))
    runs.changed('m-guide', true)
    // A review moving after the end leaves the ended record be.
    runs.touched('m-guide')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(reads).toBe(3)
    runs.dispose()
  })

  it('refuses every other writer: a thread’s filing, and his edit in Files', async () => {
    const r = (await writeRun(store, inputs, 'm-guide', RUN_NOW))!
    const h = houseOf(rig.ctx, master, inputs.sessions())
    await expect(
      file(store, { house: h, by: { sessionId: 'x', title: 'x', model: 'm', provider: 'claude', reasoning: null }, source: 'tool', title: 'Mine', ext: '.tcrun', bytes: new Uint8Array([1]), words: '' })
    ).rejects.toThrow('Only Docket writes run records.')
    const off = refuseRunWrites()
    try {
      expect(readOnlyOf(rig.ctx, { host: rig.ctx.host, path: r.path })).toMatchObject({ refused: 'Only Docket writes run records.' })
      expect(readOnlyOf(rig.ctx, { host: rig.ctx.host, path: join(h.folder, 'Notes.md') })).toBeNull()
    } finally {
      off()
    }
    // Files' own edit verb, in a workspace folder: refused before a byte is written.
    const there = join(rig.folder, 'Copied.tcrun')
    writeFileSync(there, readFileSync(r.path))
    const req = ClientRequestSchema.parse({ id: '1', method: 'work.files.write', params: { workspaceId: WS, ref: { at: 'file', host: rig.ctx.host, path: there }, text: 'x', version: 'v' } })
    await expect(files.handle!(req, rig.ctx, window)).rejects.toThrow('Only Docket writes run records.')
    expect(existsSync(there) && readFileSync(there, 'utf8')).not.toBe('x')
  })
})
