import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import { noLooks } from '@shared/looks'
import { renderKitDocument } from '@shared/pageKit/render'
import { KIT, readParts } from '@shared/pageKit/schema'
import { makeRig, type Rig, WS, window } from '../files/testkit'
import { closeFilesState } from '../files/handle'
import { files } from '../files/index'
import { withFileLocks } from '../files/write'
import { readOnlyOf } from '../files/readOnly'
import { file } from './file'
import { ResourceHost } from './host'
import { houseOf } from './house'
import { madeUpBatches, madeUpSources, RUN_NOW, RUN_ZONE } from './run.fixtures'
import { packRun, RUN_TIMELINE_MAX, runFacts, runFence, safe, unpackRun } from './runFacts'
import { archiveJob } from './archiveJobs'
import { zipRun } from './runFile'
import { refuseRunWrites, RUN_NAME, RunRecords, writeRun, ZIP_WAIT_MS, type RunInputs } from './runRecord'
import { Store } from './store'

// Both as they are, counted: which side of the worker zips a record.
vi.mock('./archiveJobs', async (real) => {
  const mod = await real<typeof import('./archiveJobs')>()
  return { ...mod, archiveJob: vi.fn(mod.archiveJob) }
})
vi.mock('./runFile', async (real) => {
  const mod = await real<typeof import('./runFile')>()
  return { ...mod, zipRun: vi.fn(mod.zipRun) }
})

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
      'scores', 'text', 'heading', 'timeline', 'heading', 'table', 'heading', 'table', 'heading', 'text', 'heading', 'columns', 'heading', 'timeline', 'heading', 'text'
    ])
    const html = renderKitDocument(page.parts, page.title)
    expect(html).toContain('14 of 54')
    // No fact twice: the tile says what landed, so the line says only when it ends and when it was written.
    expect(html).not.toContain('26%')
    expect(html).toContain('Done about 5:20 PM · written by Docket at 2:41 PM')
    expect(html).not.toContain('Open now')
    expect(html).not.toContain('on average')
    expect(html).toContain('14 threads passed')
    // The run plan: what has run, then what is not begun, the planned threads before the steps after them.
    const plan = page.parts.find((p) => p.kind === 'timeline') as unknown as { moments: { time: string; title: string }[] }
    const waiting = plan.moments.filter((m) => !/\d/.test(m.time))
    expect(waiting.map((m) => m.time)).toEqual(['Next', ...waiting.slice(1).map(() => 'Later')])
    expect(waiting[0]!.title).toMatch(/more threads planned/)
    // Decisions, newest first.
    expect(f.decisions.map((d) => d.at)).toEqual([...f.decisions.map((d) => d.at)].sort((a, b) => a - b))
    const said = page.parts.filter((p) => p.kind === 'timeline').at(-1) as unknown as { moments: { title: string }[] }
    expect(said.moments[0]!.title).toBe(f.decisions.at(-1)!.text)
    expect(html).not.toContain('shown:')
    expect(html).toContain('Astra’s seat was skipped twice: it was at its limit until 12:10 PM.')
    // What needs him comes first, then what is at work, with the model and the scores it has.
    const table = page.parts.find((p) => p.kind === 'table') as unknown as { rows: { text?: string; detail?: string }[][] }
    expect(table.rows[0]![0]).toMatchObject({ text: 'Cover look', detail: '**Needs you** Pick a look' })
    expect(JSON.stringify(table.rows)).toContain('Fable 5.2 High')
    expect(JSON.stringify(table.rows)).not.toContain('None yet')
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
    // Read next month, an ended record still says the day it stopped.
    expect(html).toContain('Stopped Dec 19, 9:30 AM · written by Docket')
    expect(html).not.toContain('shown:')
    // An ended batch has nothing at work, and its table holds every landing, so no Landed list repeats them.
    // "Stopped" names the batch's end alone: no tile counts stopped threads.
    expect(html).not.toContain('<dt>Stopped</dt>')
    expect(html).toContain('<dt>Took</dt>')
    expect(html).not.toContain('<dt>At work</dt>')
    expect(html).not.toMatch(/>Landed<\/h2>/)
  })

  it('keeps a fenced thread to its state, and no link in a thread’s words goes live', async () => {
    const batches = madeUpBatches()
    batches.get('m-guide')!.state.children![0]!.title = 'See [the page](https://example.com)'
    const f = (await runFacts(madeUpSources(batches, (id) => id === 'g-work-1' || id === 'g-landed-3'), 'm-guide', RUN_NOW))!
    expect(f.threads.find((t) => t.id.endsWith('g-work-1'))).toMatchObject({ title: 'A thread kept to its job', line: undefined, state: 'working' })
    expect(f.decisions.map((d) => d.text).join(' ')).not.toMatch(/dark pictures|search page/i)
    const html = renderKitDocument(unpackRun(packRun(f, RUN_ZONE).bytes).parts, f.title)
    expect(html).not.toContain('href="https://example.com"')
    expect(safe('[a](https://x)')).toBe('[a]\u2060(https://x)')
  })

  it('names the day a finished batch ended', async () => {
    const f = (await runFacts(madeUpSources(), 'm-phone', RUN_NOW))!
    const html = renderKitDocument(unpackRun(packRun(f, RUN_ZONE).bytes).parts, f.title)
    expect(html).toMatch(/Finished Dec 19, \d{1,2}:\d{2} [AP]M · written by Docket/)
    // Four passed reviews read as words, with no chart of empty columns.
    expect(html).toContain('4 threads passed, at 9 on every seat.')
    expect(html).not.toContain('Rounds a thread took to pass')
  })

  it('lists every thread of a big batch once: the open ones in one table, the landed in another', async () => {
    const batches = madeUpBatches()
    const b = batches.get('m-guide')!.state
    const make = (i: number, status: string) => ({ ...b.children![0]!, sessionId: 'big-' + i, title: 'Big thread ' + i + '.', status, asks: false }) as NonNullable<typeof b.children>[number]
    const children = Array.from({ length: 80 }, (_, i) => make(i, i < 30 ? 'idle' : i < 40 ? 'queued' : i < 45 ? 'done' : 'running'))
    Object.assign(b, { children, landed: children.slice(0, 30).map((c) => c.sessionId), landedAt: {}, done: children.slice(40, 45).map((c) => c.sessionId), needs: [], blocked: null })
    const f = (await runFacts(madeUpSources(batches), 'm-guide', RUN_NOW))!
    const parts = unpackRun(packRun(f, RUN_ZONE).bytes).parts
    const html = renderKitDocument(parts, f.title)
    for (let i = 0; i < 80; i++) expect(html.split('Big thread ' + i + '.').length - 1, 'Big thread ' + i).toBe(1)
    expect(html).toContain('<strong>Queued</strong>')
    expect(html).toContain('<strong>Done, not landed</strong>')
    const tables = parts.filter((p) => p.kind === 'table') as unknown as { rows: unknown[]; filter: boolean }[]
    expect(tables.map((t) => [t.rows.length, t.filter])).toEqual([[50, true], [30, true]])
  })

  it('keeps a step’s name as words, says a paused thread is paused, and says when the timeline was cut', async () => {
    const batches = madeUpBatches()
    const b = batches.get('m-guide')!.state
    b.steps[0]!.name = '[x](https://e.com)'
    const paused = b.children!.find((c) => !b.landed.includes(c.sessionId) && !c.asks && c.status === 'running')!
    paused.status = 'paused'
    const pausedTitle = paused.title
    const g = batches.get('m-guide')!
    while (g.timeline.length < RUN_TIMELINE_MAX) g.timeline.push({ kind: 'started', at: g.createdAt, sessionId: 'old-' + g.timeline.length })
    const f = (await runFacts(madeUpSources(batches), 'm-guide', RUN_NOW))!
    expect(f.clipped).toBe(true)
    expect(f.threads.find((t) => t.title === pausedTitle)?.state).toBe('paused')
    const html = renderKitDocument(unpackRun(packRun(f, RUN_ZONE).bytes).parts, f.title)
    expect(html).not.toContain('<a')
    expect(html).toContain('<strong>Paused</strong>')
    expect(html).toContain('Docket read the newest 4,000 lines of this batch')
  })

  it('asks after a thread on another host by its host and session', async () => {
    const asked: string[] = []
    const src = { ...madeUpSources(), fenced: (_m: string, id: string) => (asked.push(id), false) }
    const f = (await runFacts(src, 'm-guide', RUN_NOW))!
    expect(asked).toContain('env_mac:g-work-1')
    expect(f.threads.some((t) => t.title === 'A thread kept to its job')).toBe(false)
  })

  it('judges a fence from the stored rows and each far record once a pass: thousands of asks in one record read each far thread once', async () => {
    const farAsks: string[] = []
    const rowAsks: string[] = []
    const rows: Record<string, { scope?: 'work' | 'code' | null; linkFrom?: { by: string } | null }> = {
      master: { scope: 'code' },
      'work-master': { scope: 'work' },
      'kid-code': { scope: 'code' },
      'kid-work': { scope: 'work' },
      'kid-linked': { scope: 'code', linkFrom: { by: 'thread' } }
    }
    const fenced = runFence({
      far: (masterId, id) => (farAsks.push(`${masterId} ${id}`), id.startsWith('env_far:') ? id.endsWith('work') : id.startsWith('env_unknown:') ? undefined : null),
      row: (id) => (rowAsks.push(id), (rows[id] as never) ?? null)
    })
    // His own master reads a code thread's words, and no fenced thread's: a local one by its row, a far one by its record.
    expect(fenced('master', 'env_here:kid-code')).toBe(false)
    expect(fenced('master', 'env_here:kid-work')).toBe(true)
    expect(fenced('master', 'env_here:kid-linked')).toBe(true)
    expect(fenced('master', 'env_far:code')).toBe(false)
    expect(fenced('master', 'env_far:work')).toBe(true)
    // Not known reads as fenced; an entry the timeline knew the fence of says it.
    expect(fenced('master', 'env_unknown:x')).toBe(true)
    expect(fenced('master', 'gone', { kind: 'thread-status', at: 1, work: false, fenceKnown: true } as never)).toBe(false)
    expect(fenced('master', 'gone', { kind: 'thread-status', at: 1 } as never)).toBe(true)
    // A master inside the fence reads its own job's threads; a master that is gone reads nothing.
    expect(fenced('work-master', 'env_here:kid-work')).toBe(false)
    expect(fenced('no-such-master', 'env_here:kid-code')).toBe(true)
    // The row asked is the thread's own id, after its host's.
    expect(rowAsks).toContain('kid-code')
    expect(rowAsks).not.toContain('env_here:kid-code')

    // One pass of a record: 4,000 timeline lines over two threads ask each far record once.
    farAsks.length = 0
    for (let i = 0; i < 2_000; i++) {
      fenced('master', 'env_far:work')
      fenced('master', 'env_here:kid-code')
    }
    expect(farAsks).toEqual([])
    // The next run of the loop is another pass: what a far record says is read again.
    await Promise.resolve()
    await Promise.resolve()
    fenced('master', 'env_far:work')
    fenced('master', 'env_far:work')
    expect(farAsks).toEqual(['master env_far:work'])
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

  it('is zipped by the worker, never on the loop; here when the worker fails, so no record is lost', async () => {
    vi.mocked(zipRun).mockClear()
    const r = (await writeRun(store, inputs, 'm-guide', RUN_NOW))!
    expect(zipRun).toHaveBeenCalledTimes(0)
    const entries = unzipSync(readFileSync(r.path))
    vi.mocked(archiveJob).mockRejectedValueOnce(new Error('no worker'))
    await writeRun(store, inputs, 'm-guide', RUN_NOW)
    expect(zipRun).toHaveBeenCalledTimes(1)
    expect(unzipSync(readFileSync(r.path))).toEqual(entries)
    expect(Object.keys(entries)).toEqual(['run.json', 'page.json', 'preview.md'])
  })

  it('waits for no page being packed, and no longer than its limit for the worker', async () => {
    vi.mocked(zipRun).mockClear()
    // The pages' lane is held: the record's zip has its own.
    let free!: () => void
    const held = withFileLocks(['resources:archive-worker'], () => new Promise<void>((done) => (free = done)))
    await writeRun(store, inputs, 'm-guide', RUN_NOW)
    expect(zipRun).toHaveBeenCalledTimes(0)
    free()
    await held
    // A worker that never answers: the loop zips at the limit, not before it.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.mocked(archiveJob).mockReturnValueOnce(new Promise(() => {}))
    const asked = vi.mocked(archiveJob).mock.calls.length
    const written = writeRun(store, inputs, 'm-guide', RUN_NOW + 60_000)
    await vi.waitFor(() => expect(archiveJob).toHaveBeenCalledTimes(asked + 1), { interval: 1 })
    await vi.advanceTimersByTimeAsync(ZIP_WAIT_MS - 1_500)
    expect(zipRun).toHaveBeenCalledTimes(0)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(zipRun).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
    expect(unpackRun(readFileSync((await written)!.path)).title).toBe('Publish the guide')
  })

  it('opens as a stored kit page, one file a version, and Docket alone names and files it', async () => {
    const pages = join(rig.base, 'pages')
    const host = new ResourceHost(rig.ctx, {
      sessions: () => [master],
      looks: (id) => noLooks(id),
      attachments: () => [],
      pagesRoot: () => pages,
      pageTitles: async () => new Map(),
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
      // Thrown away, it takes its stored page with it.
      await host.change({ act: 'trash', id: 'run:m-guide' })
      expect(existsSync(dir)).toBe(false)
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
