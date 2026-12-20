import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MadeRow } from '../../../shared/contract-resources-made'
import { createToday, cursorOf, frontmatterThread, newestFirst, markdownTitle, pageOf, pageTitle, scopeThreads, type CanvasItemRow, type MadeSession } from './today'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'made-today-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const thread = (id: string, more: Partial<MadeSession> = {}): MadeSession => ({
  id,
  parentId: null,
  projectId: 'p1',
  workspaceId: null,
  title: `Thread ${id}`,
  provider: 'claude',
  model: 'claude-fable-5-2',
  reasoning: 'high',
  planPath: null,
  masterId: null,
  isMaster: false,
  ...more
})

function write(path: string, text: string, at?: number): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
  if (at) utimesSync(path, at / 1000, at / 1000)
}

/** A master `M1` with two batch threads, a subagent under one, a sub-master `S1` with its own thread, and a stranger. */
function world(over: { titles?: Record<string, Record<string, string>>; canvas?: CanvasItemRow[]; looks?: Record<string, { title: string; at: number; thumb?: string; picture?: string }[]> } = {}) {
  const cwd = join(root, 'repo')
  const sessions = [
    thread('MASTER0001', { isMaster: true }),
    thread('CHILD00001', { masterId: 'MASTER0001' }),
    thread('CHILD00002', { masterId: 'MASTER0001', planPath: join(cwd, '.temp-code', 'plan-CHILD00002.md') }),
    thread('SUBAGENT01', { parentId: 'CHILD00001', projectId: null }),
    thread('SUBMASTER1', { masterId: 'MASTER0001', isMaster: true }),
    thread('SUBCHILD01', { masterId: 'SUBMASTER1', planPath: join(root, 'ws', '.temp-code', 'reports', 'SUBCHILD01.md') }),
    thread('STRANGER01', { projectId: 'p2' })
  ]
  const today = createToday({
    sessions: () => sessions,
    project: (id) => (id === 'p1' ? { cwd, workspaceId: 'w1' } : id === 'p2' ? { cwd: join(root, 'other'), workspaceId: 'w2' } : null),
    workspacePath: (id) => (id === 'w1' ? join(root, 'ws') : null),
    pagesRoot: () => join(root, 'pages'),
    looks: (id) => over.looks?.[id] ?? [],
    pageTitles: async (id) => new Map(Object.entries(over.titles?.[id] ?? {})),
    canvasItems: (ids) => (over.canvas ?? []).filter((item) => ids.includes(item.session_id))
  })
  return { today, sessions, cwd }
}

describe('scopeThreads', () => {
  it("takes a master's batch, a sub-master's batch and every subagent under them", () => {
    const { sessions } = world()
    const ids = [...scopeThreads({ master: 'MASTER0001' }, sessions, () => 'w1').keys()].sort()
    expect(ids).toEqual(['CHILD00001', 'CHILD00002', 'MASTER0001', 'SUBAGENT01', 'SUBCHILD01', 'SUBMASTER1'])
  })

  it("takes a project's threads, and a workspace's through its projects", () => {
    const { sessions } = world()
    expect(scopeThreads({ project: 'p2' }, sessions, () => null).has('STRANGER01')).toBe(true)
    expect(scopeThreads({ project: 'p2' }, sessions, () => null).has('MASTER0001')).toBe(false)
    const ws = scopeThreads({ workspace: 'w2' }, sessions, (p) => (p === 'p2' ? 'w2' : 'w1'))
    expect([...ws.keys()]).toEqual(['STRANGER01'])
  })
})

describe('the sources', () => {
  it("lists a thread's pages by their own title, a subagent's under its thread's house", async () => {
    write(join(root, 'pages', 'CHILD00001', 'how.html'), '<html><head><title>How the &amp; batch went</title></head></html>', 2_000_000)
    write(join(root, 'pages', 'SUBAGENT01', 'seen.html'), '<html><body>No title</body></html>', 1_000_000)
    write(join(root, 'pages', 'STRANGER01', 'no.html'), '<title>Not this</title>')
    const { rows } = await world().today.list({ scope: { master: 'MASTER0001' } })
    expect(rows.map((row) => [row.kind, row.title])).toEqual([
      ['page', 'How the & batch went'],
      ['page', 'Thread SUBAGENT01']
    ])
    expect(rows[0]!.open).toEqual({ at: 'page', sessionId: 'CHILD00001', pageId: 'how' })
    expect(rows[1]!.house).toEqual({ masterId: 'MASTER0001', projectId: 'p1', workspaceId: 'w1' })
  })

  it("names a page by its call's title before its own <title>", async () => {
    write(join(root, 'pages', 'CHILD00001', 'a.html'), '<title>Its own</title>')
    write(join(root, 'pages', 'CHILD00001', 'b.html'), '<title>Its own too</title>')
    const { rows } = await world({ titles: { CHILD00001: { a: 'From the call' } } }).today.list({ scope: { master: 'MASTER0001' } })
    expect(rows.map((row) => row.title).sort()).toEqual(['From the call', 'Its own too'])
  })

  it("answers without a title it is still reading, and keeps that answer only a moment", async () => {
    write(join(root, 'pages', 'CHILD00001', 'a.html'), '<p>no title</p>')
    let release: () => void = () => {}
    const slow = new Promise<void>((done) => (release = done))
    let reads = 0
    const now = { t: 1_000 }
    const today = createToday({
      sessions: () => [thread('MASTER0001', { isMaster: true }), thread('CHILD00001', { masterId: 'MASTER0001' })],
      project: () => null,
      workspacePath: () => null,
      pagesRoot: () => join(root, 'pages'),
      looks: () => [],
      pageTitles: async () => (reads++, await slow, new Map([['a', 'Named at last']])),
      canvasItems: () => [],
      now: () => now.t
    })
    const first = await today.list({ scope: { master: 'MASTER0001' } })
    expect(first.rows[0]!.title).toBe('Thread CHILD00001')
    release()
    now.t += 3_000
    expect((await today.list({ scope: { master: 'MASTER0001' } })).rows[0]!.title).toBe('Named at last')
  }, 10_000)

  it("lists a prototype's looks as one row with its count", async () => {
    const { today } = world({ looks: { CHILD00001: [{ title: 'A', at: 5, thumb: '/a.png' }, { title: 'B', at: 9, picture: '/b.png' }] } })
    const { rows } = await today.list({ scope: { master: 'MASTER0001' } })
    expect(rows).toEqual([expect.objectContaining({ kind: 'looks', title: 'Thread CHILD00001', madeAt: 5, changedAt: 9, count: { n: 2, noun: 'looks' }, thumb: '/b.png', open: { at: 'looks', sessionId: 'CHILD00001' } })])
  })

  it("lists a thread's plan and report by their titles", async () => {
    const { cwd, today } = world()
    write(join(cwd, '.temp-code', 'plan-CHILD00002.md'), '# The plan for R\n\nBody')
    write(join(root, 'ws', '.temp-code', 'reports', 'SUBCHILD01.md'), '---\ntitle: "What it costs"\n---\n# Other')
    const { rows } = await today.list({ scope: { master: 'MASTER0001' } })
    expect(rows.map((row) => [row.kind, row.title, row.by.sessionId]).sort()).toEqual([
      ['plan', 'The plan for R', 'CHILD00002'],
      ['report', 'What it costs', 'SUBCHILD01']
    ])
    expect(rows.find((row) => row.kind === 'report')!.house.masterId).toBe('SUBMASTER1')
  })

  it('ties a hand-made report to the thread its head names, once', async () => {
    const { cwd, today } = world()
    write(join(root, 'ws', '.temp-code', 'reports', 'r7-handoff.md'), '# Hand-off\n\nThread CHILD00001, branch x.')
    write(join(cwd, '.temp-code', 'plans', 'r7-plan.md'), '# A plan\n\nFrom STRANGER01.')
    write(join(cwd, '.temp-code', 'plans', 'loose.md'), '# Nobody')
    const { rows } = await today.list({ scope: { master: 'MASTER0001' } })
    expect(rows.map((row) => [row.kind, row.title, row.by.sessionId])).toEqual([['report', 'Hand-off', 'CHILD00001']])
  })

  it("files a hand-made file under the thread its frontmatter names, never under a thread it only quotes", async () => {
    const { cwd, today } = world()
    write(join(cwd, '.temp-code', 'reports', 'review.md'), '---\nthread: CHILD00002\n---\n# A review\n\nOf CHILD00001.')
    write(join(cwd, '.temp-code', 'reports', 'other.md'), '---\nsession: STRANGER01\n---\n# Not ours\n\nQuotes CHILD00001.')
    const { rows } = await today.list({ scope: { master: 'MASTER0001' } })
    expect(rows.map((row) => [row.title, row.by.sessionId])).toEqual([['A review', 'CHILD00002']])
  })

  it('keeps the newest pages when a scope has more than the cut', async () => {
    for (let i = 0; i < 502; i++) write(join(root, 'pages', i % 2 ? 'CHILD00001' : 'SUBAGENT01', `p${i}.html`), `<title>Page ${i}</title>`, 1_000_000 + i * 1000)
    const { rows } = await world().today.list({ scope: { master: 'MASTER0001' }, limit: 100 })
    expect(rows[0]!.title).toBe('Page 501')
    const all = await world().today.list({ scope: { master: 'MASTER0001' }, kind: ['page'], limit: 100, cursor: undefined })
    expect(all.counts.page).toBe(500)
  })

  it("lists a thread's Work documents, sheets and decks, each source once", async () => {
    const source = JSON.stringify({ at: 'file', host: 'local', path: '/w/Budget.tcsheet' })
    const item = (id: string, kind: string, src = source): CanvasItemRow => ({ id, session_id: 'CHILD00001', workspace_id: 'job1', kind, title: 'Budget', source: src, created_at: 1, updated_at: 2 })
    const { today } = world({ canvas: [item('a', 'sheet'), item('b', 'sheet'), item('c', 'mail', '{"at":"mail"}')] })
    const { rows } = await today.list({ scope: { master: 'MASTER0001' } })
    expect(rows).toEqual([expect.objectContaining({ kind: 'sheet', title: 'Budget', open: { at: 'work', workspaceId: 'job1', source: JSON.parse(source) } })])
  })
})

describe('pageOf', () => {
  const row = (id: string, changedAt: number, kind: MadeRow['kind'] = 'page', title = id): MadeRow => ({
    id,
    kind,
    title,
    by: { sessionId: 's', title: 'Maker', provider: 'claude', model: 'm', reasoning: null },
    house: { masterId: null, projectId: null, workspaceId: null },
    madeAt: changedAt,
    changedAt,
    open: { at: 'looks', sessionId: 's' }
  })
  const rows = [row('e', 50), row('d', 40, 'plan'), row('c', 30), row('b', 30, 'plan', 'Budget'), row('a', 10)].sort(newestFirst)

  it('pages by the last row, with no row twice or lost', () => {
    const first = pageOf(rows, { limit: 2 })
    expect(first.rows.map((r) => r.id)).toEqual(['e', 'd'])
    expect(first.next).toBe(cursorOf(rows[1]!))
    const second = pageOf(rows, { limit: 2, cursor: first.next })
    expect(second.rows.map((r) => r.id)).toEqual(['b', 'c'])
    const third = pageOf(rows, { limit: 2, cursor: second.next })
    expect(third.rows.map((r) => r.id)).toEqual(['a'])
    expect(third.next).toBeUndefined()
  })

  it('counts every kind under the text, and shows the kinds asked', () => {
    const list = pageOf(rows, { kind: ['plan'], text: 'b' })
    expect(list.counts).toEqual({ plan: 1 })
    expect(list.rows.map((r) => r.id)).toEqual(['b'])
    expect(pageOf(rows, { text: 'maker' }).rows).toHaveLength(5)
  })
})

describe('titles', () => {
  it('reads a page title and a markdown title', () => {
    expect(pageTitle('<title>\n  A  &lt;b&gt; page </title>')).toBe('A <b> page')
    expect(pageTitle('<h1>none</h1>')).toBeNull()
    expect(markdownTitle("---\ntitle: 'Front'\n---\n# Head")).toBe('Front')
    expect(markdownTitle('Intro\n# Head\n')).toBe('Head')
    expect(markdownTitle('nothing')).toBeNull()
    expect(frontmatterThread('---\nthread: "zqGzrz8ahD2U"\n---\n')).toBe('zqGzrz8ahD2U')
    expect(frontmatterThread('# no front\nthread: zqGzrz8ahD2U')).toBeNull()
  })
})

describe('the cache', () => {
  it('keeps a scope 30 s', async () => {
    let now = 1_000
    const sessions = [thread('MASTER0001', { isMaster: true })]
    let reads = 0
    const today = createToday({
      sessions: () => (reads++, sessions),
      project: () => null,
      workspacePath: () => null,
      pagesRoot: () => null,
      looks: () => [],
      canvasItems: () => [],
      now: () => now
    })
    await today.list({ scope: { master: 'MASTER0001' } })
    await today.list({ scope: { master: 'MASTER0001' }, text: 'x' })
    expect(reads).toBe(1)
    now += 30_000
    await today.list({ scope: { master: 'MASTER0001' } })
    expect(reads).toBe(2)
  })
})
