import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { noLooks } from '@shared/looks'
import type { SessionMeta, UserTextBy } from '@shared/events'
import { makeRig, WS, type Rig } from '../files/testkit'
import { closeFilesState } from '../files/handle'
import { sharedOf } from '../files/policy'
import { archiveJob } from './archiveJobs'
import { ResourceHost } from './host'
import { packPage, unpackPage } from './pageFile'
import { resourceSearch } from './search'
import { MADE_SQL, madeFor, type RecordOf } from './store'
import { firstSentence, ShownPages, wordsOf, type ReadRows } from './shown'

const OWNER: UserTextBy = { kind: 'owner' }
const THREAD: UserTextBy = { kind: 'thread', sessionId: 'child' }

/** A log as the host keeps it, read through the same projection the reader worker runs. */
function logOf(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS events (session_id TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (session_id, seq))')
  const last = (id: string) => Number(db.prepare('SELECT max(seq) AS seq FROM events WHERE session_id=?').get(id)?.seq ?? 0)
  const rows: ReadRows = async (id, o) =>
    (db.prepare(`SELECT seq, ts, ${o.payloadSql} AS payload FROM events WHERE session_id=? AND seq>? AND seq<=? AND (${o.whereSql}) ORDER BY seq`).all(id, o.afterSeq, o.throughSeq ?? 1e15) as { seq: number; ts: number; payload: string }[]).map((r) => ({ seq: r.seq, ts: r.ts, event: JSON.parse(r.payload) }))
  const say = (id: string, ...events: unknown[]) => {
    for (const e of events) {
      const seq = last(id) + 1
      db.prepare('INSERT INTO events VALUES(?,?,?,?)').run(id, seq, seq * 1000, JSON.stringify(e))
    }
  }
  return { last, rows, say }
}
const user = (text: string, by?: UserTextBy, more: object = {}) => ({ type: 'user-text', text, ...(by ? { by } : {}), ...more })
const words = (text: string, delta = false) => ({ type: 'assistant-text', text, delta })
const shown = (session: string, page: string, title: string) => ({
  type: 'tool-result',
  callId: page,
  isError: false,
  output: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ htmlRender: { sessionId: session, pageId: page, title, height: 400 }, message: 'shown' }) }] })
})
const END = { type: 'turn-complete' }

describe('what a page was about', () => {
  let db: DatabaseSync, log: ReturnType<typeof logOf>, pages: ShownPages
  beforeEach(async () => {
    db = new DatabaseSync(':memory:')
    log = logOf(db)
    const { ensureShown } = await import('./shown')
    ensureShown(db)
    pages = new ShownPages(db, log.rows, log.last)
  })
  afterEach(() => db.close())
  const about = async (...events: unknown[]) => {
    log.say('m', ...events)
    await pages.read('m')
    return pages.get('page:m:p')
  }

  it('is his message of the turn, with its time and its place', async () => {
    expect(await about(user('Compare the two **plans**\nand show me', OWNER), words('On it.'), shown('m', 'p', 'Plans'), words('The first is cheaper.'), END)).toMatchObject({
      about: 'Compare the two plans\nand show me',
      title: 'Plans',
      seq: 3,
      at: 3000
    })
  })
  it('is his newest message when he wrote again before the page', async () => {
    expect((await about(user('First ask', OWNER), user('No, the second plan', { kind: 'key', keyId: 'k', owner: true }, { steerId: 's' }), shown('m', 'p', 'x'), END))?.about).toBe('No, the second plan')
  })
  it('is the first sentence the master wrote after the page in a turn a report started', async () => {
    const report = '<subagent-report agent="a">raw report with /Users/x/secret.png</subagent-report>'
    expect((await about(user(report, THREAD), words('Reading the report.'), shown('m', 'p', 'x'), words('Both builds '), { ...words('landed. More follows.'), delta: true }, END))?.about).toBe('Both builds')
  })
  it('joins a streamed reply before it takes its first sentence, and reads the last words before the page when none follow', async () => {
    log.say('m', user('<merge-report>x</merge-report>', { kind: 'app' }), shown('m', 'p', 'x'), words('Both builds ', true), words('landed today. More follows.', true), END)
    log.say('m', user('A timer fired', { kind: 'app' }), words('The week in one page.'), shown('m', 'q', 'y'), END)
    await pages.read('m')
    expect(pages.get('page:m:p')?.about).toBe('Both builds landed today.')
    expect(pages.get('page:m:q')?.about).toBe('The week in one page.')
  })
  it('never takes a press the host wrote in his name, a forward, or his message of an earlier turn', async () => {
    log.say('m', user('An earlier ask', OWNER), END)
    expect((await about(user('Start the thread again', OWNER, { order: true }), user('Thread A said: x', OWNER, { forward: true }), shown('m', 'p', 'x'), words('Three threads are left.'), END))?.about).toBe('Three threads are left.')
  })
  it('reads an old row with no writer as his, unless it is a report', async () => {
    log.say('m', user('Show the costs'), shown('m', 'p', 'x'), END, user('<system-notice>x</system-notice>'), shown('m', 'q', 'x'), END)
    await pages.read('m')
    expect(pages.get('page:m:p')?.about).toBe('Show the costs')
    expect(pages.get('page:m:q')?.about).toBeNull()
  })
  it('is known before the turn ends for his message, and filled at its end for the master’s words', async () => {
    expect((await about(user('Show the costs', OWNER), shown('m', 'p', 'x')))?.about).toBe('Show the costs')
    log.say('m', END, user('<x-report>1</x-report>', THREAD), shown('m', 'q', 'x'))
    await pages.read('m')
    expect(pages.get('page:m:q')).toMatchObject({ about: null, seq: 5 })
    log.say('m', words('All four are done.'), END)
    await pages.read('m')
    expect(pages.get('page:m:q')).toMatchObject({ about: 'All four are done.', seq: 5 })
  })
  it('takes no page of another thread that an answer quotes, and keeps the first place of its own', async () => {
    log.say('m', user('Show it', OWNER), shown('m', 'p', 'x'), END, user('Read the log', OWNER), shown('w', 'z', 'theirs'), shown('m', 'p', 'x'), END)
    await pages.read('m')
    expect(pages.get('page:m:z')).toBeUndefined()
    expect(pages.get('page:m:p')).toMatchObject({ seq: 2, about: 'Show it' })
  })
  it('holds no path, notice, report block or picture stand-in', () => {
    expect(wordsOf('Look at `/Users/me/Library/App Support/shot one.png` and ~/work/notes.md, then /srv/agents/x/plan.json.')).toBe('Look at shot one.png and notes.md, then plan.json.')
    expect(wordsOf('Fix src/main/server/a.ts and/or its test (/Users/me/a/b.ts)')).toBe('Fix a.ts and/or its test (b.ts)')
    expect(wordsOf('/Users/me/shot.png\n[Image #1]')).toBe('')
    expect(wordsOf('<system-reminder>be <b>quiet</b></system-reminder>\n\n## Do this\n- one')).toBe('Do this\none')
    expect(wordsOf('Three things:\n\n1. the cost\n2) the time')).toBe('Three things:\n1. the cost\n2) the time')
    expect(wordsOf('Go on <subagent-report id="1">cut short /Users/me')).toBe('Go on')
    expect(wordsOf('See https://example.com/a/b.html')).toBe('See https://example.com/a/b.html')
    expect(wordsOf('Run /council on 3/4 of it')).toBe('Run /council on 3/4 of it')
    expect(firstSentence('Done. The build is 1.0.5 now. More.')).toBe('Done. The build is 1.0.5 now.')
  })
})

describe('a page past the old limit', () => {
  it('files a page with 18 MB of pictures, and opens it with them', async () => {
    const src = 'data:image/png;base64,' + randomBytes(18 * 1024 * 1024).toString('base64')
    const { bytes, words } = await archiveJob({ kind: 'page', title: 't', html: '<p>Hello</p><img src="' + src + '" onerror="x()"><script>"' + src + '"</script>' })
    expect(words).toBe('Hello')
    const { html } = await archiveJob({ kind: 'readPage', bytes })
    expect(html.includes('<img src="' + src + '">')).toBe(true)
    expect(/onerror|<script/.test(html)).toBe(false)
  }, 60_000)
  it('leaves a forged stand-in as an empty picture', () => {
    const forged = 'data:image/png;base64,tc-' + 'a'.repeat(64)
    expect(unpackPage(packPage('t', `<img src="${forged}"><img src="tc-entry:pictures/${'a'.repeat(64)}.png">`).bytes).html).not.toContain('tc-entry')
  })
})

describe("a master's own pages", () => {
  let rig: Rig, host: ResourceHost, threads: SessionMeta[], pages: string, log: ReturnType<typeof logOf>
  const thread = (id: string, over: Partial<SessionMeta> = {}) =>
    ({ id, title: id, workspaceId: WS, cwd: rig.folder, masterId: null, projectId: null, parentId: null, provider: 'claude', model: 'm', reasoning: 'high', ...over }) as SessionMeta
  const page = (id: string, p: string, body = '<h1>Hello</h1>') => {
    const path = join(pages, id, p + '.html')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, body)
    return path
  }
  /** As html_render does: the page is stored, then filed, and its answer lands in the thread's log. */
  const show = async (id: string, p: string, title: string, ask = 'Show me') => {
    page(id, p)
    await host.publish(id, p, title)
    log.say(id, user(ask, OWNER), shown(id, p, title), END)
    await host.shown.read(id)
  }
  const start = () => {
    host = new ResourceHost(rig.ctx, {
      sessions: () => threads,
      looks: (id) => noLooks(id),
      attachments: () => [],
      pagesRoot: () => pages,
      pageTitles: async () => new Map(),
      rows: log.rows,
      lastSeq: log.last,
      ownFile: async () => true,
      work: async () => rig.ctx
    })
    host.restMs = 0
  }
  const inMaster = (master = 'master01', more = {}) => host.list({ scope: { master }, ...more })
  const inJob = (workspace = WS) => host.list({ scope: { workspace } })
  beforeEach(() => {
    rig = makeRig()
    rig.db.exec(`ALTER TABLE workspaces ADD COLUMN link_id TEXT;
    ALTER TABLE workspaces ADD COLUMN home TEXT;
    CREATE TABLE projects(id TEXT,name TEXT,workspace_id TEXT,lifeos_project_id TEXT);
    CREATE TABLE work_links_rows(id,work_host,work_workspace_id,work_name,work_sector,code_host,code_workspace_id,code_link_id,code_name,made_at);`)
    threads = [
      thread('master01', { isMaster: true }),
      thread('child', { masterId: 'master01' }),
      thread('agent', { parentId: 'master01' }),
      thread('nested01', { masterId: 'master01', isMaster: true }),
      thread('elsewhere', { workspaceId: 'w2', cwd: rig.otherFolder, isMaster: true })
    ]
    pages = join(rig.base, 'pages')
    log = logOf(rig.db as unknown as DatabaseSync)
    start()
  })
  afterEach(async () => {
    await host.fileOlder()
    host.watch.close()
    closeFilesState(rig.db)
    rig.close()
  })

  it('count by one rule, in code and in SQL', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE resources(source TEXT,kind TEXT)')
    const sources: RecordOf['source'][] = ['publish', 'looks', 'tool', 'folder', 'run', 'keep', 'shown']
    for (const source of sources)
      for (const kind of ['page', 'run'] as const) {
        db.exec(`DELETE FROM resources; INSERT INTO resources VALUES('${source}','${kind}')`)
        expect(!!db.prepare(`SELECT 1 FROM resources r WHERE ${MADE_SQL}`).get(), source + ' ' + kind).toBe(madeFor({ source, row: { kind } } as never))
      }
    db.close()
  })

  it('are listed as they are shown, with the time and what they were about; no other thread’s is', async () => {
    await show('master01', 'p1', 'Plans', 'Compare the plans')
    await show('child', 'c1', 'Worker page')
    await show('agent', 'a1', 'Agent page')
    const { rows, counts } = await inMaster()
    expect(rows).toMatchObject([{ id: 'page:master01:p1', title: 'Plans', about: 'Compare the plans', filed: true, shown: true }])
    expect(counts).toEqual({ page: 1 })
    expect((await inJob()).rows.map((r) => r.title)).toEqual(['Plans'])
    expect(((await host.tool(threads[0]!, { tool: 'resources_list', args: {} })) as { title: string }[]).map((r) => r.title)).toEqual(['Plans'])
    expect((await inMaster('master01', { text: 'compare' })).rows).toHaveLength(1)
    expect((await inMaster('master01', { text: 'worker' })).rows).toHaveLength(0)
    // A worker's page he keeps is listed, as before.
    await host.change({ act: 'keep', sessionId: 'child', pageId: 'c1' })
    expect((await inMaster()).rows.map((r) => r.title).sort()).toEqual(['Plans', 'Worker page'])
  })

  it('stand in their own master’s Resources, not in its master’s', async () => {
    await show('nested01', 'n1', 'Nested')
    expect((await inMaster()).rows).toEqual([])
    expect((await inMaster('nested01')).rows.map((r) => r.title)).toEqual(['Nested'])
    expect((await inJob()).rows.map((r) => r.title)).toEqual(['Nested'])
  })

  it('open live with their words and place; the sealed copy once the live one is gone', async () => {
    await show('master01', 'p1', 'Plans', 'Compare the plans')
    const at = { sessionId: 'master01', seq: 2 }
    expect(await host.change({ act: 'open', id: 'page:master01:p1' })).toEqual({ page: { sessionId: 'master01', pageId: 'p1', title: 'Plans', kit: 0 }, about: 'Compare the plans', at })
    expect((await inMaster()).rows[0]).toMatchObject({ seen: true })
    writeFileSync(join(pages, 'master01', 'p1.page.json'), '{}')
    expect(await host.change({ act: 'open', id: 'page:master01:p1' })).toMatchObject({ page: { kit: 1 } })
    rmSync(join(pages, 'master01'), { recursive: true })
    expect(await host.change({ act: 'open', id: 'page:master01:p1' })).toMatchObject({ html: expect.stringContaining('Hello'), about: 'Compare the plans', at })
    // The thread is gone: the page stays, with no place to go to.
    threads = threads.filter((s) => s.id !== 'master01')
    expect(await host.change({ act: 'open', id: 'page:master01:p1' })).not.toHaveProperty('at')
  })

  it('put one title under its newest page, and count it once', async () => {
    for (const [p, title] of [['p1', 'Status'], ['p2', 'Plans'], ['p3', 'status ']] as const) {
      page('master01', p)
      log.say('master01', user('Ask ' + p, OWNER), shown('master01', p, title), END)
    }
    await host.fileOlder('master01')
    const { rows, counts } = await inMaster()
    expect(rows.map((r) => [r.id, r.about, r.earlier?.map((e) => [e.id, e.about])])).toEqual([
      ['page:master01:p3', 'Ask p3', [['page:master01:p1', 'Ask p1']]],
      ['page:master01:p2', 'Ask p2', undefined]
    ])
    expect(counts).toEqual({ page: 2 })
    await host.change({ act: 'pin', id: 'page:master01:p1', on: true })
    expect((await inMaster()).rows.map((r) => [r.id, r.earlier])).toEqual([['page:master01:p1', undefined], ['page:master01:p3', undefined], ['page:master01:p2', undefined]])
  })

  it('from before are listed at once and filed once, in the background', async () => {
    // One filed as a by-product, one never filed.
    threads[0]!.isMaster = false
    threads[0]!.masterId = 'nested01'
    await show('master01', 'p1', 'Filed before')
    expect(host.store.get('page:master01:p1')?.source).toBe('publish')
    threads[0]!.isMaster = true
    threads[0]!.masterId = null
    page('master01', 'p2')
    log.say('master01', user('The old ask', OWNER), shown('master01', 'p2', 'Never filed'), END)
    host.watch.close()
    start()
    expect((await inMaster()).rows.map((r) => [r.title, r.about, !!r.filed]).sort()).toEqual([['Filed before', 'Show me', true], ['Never filed', 'The old ask', false]])
    await host.fileOlder('master01')
    expect((await inMaster()).rows.every((r) => r.filed)).toBe(true)
    expect(host.store.get('page:master01:p2')).toMatchObject({ source: 'shown', row: { title: 'Never filed' } })
    // One he deletes stays out: the sweep never brings it back.
    await host.change({ act: 'trash', id: 'page:master01:p2' })
    await host.fileOlder('master01')
    expect((await inMaster()).rows.map((r) => r.title)).toEqual(['Filed before'])
    expect(existsSync(join(pages, 'master01', 'p2.html'))).toBe(true)
  })

  it('that cannot be filed are listed from the live page, and tried three times at most', async () => {
    rig.db.prepare("UPDATE workspaces SET home='elsewhere' WHERE id=?").run(WS)
    await show('master01', 'p1', 'Far job', 'Show the far job')
    expect(host.store.failures()).toEqual([{ id: 'page:master01:p1', session: 'master01' }])
    expect((await inMaster()).rows).toMatchObject([{ title: 'Far job', about: 'Show the far job', open: { at: 'page', sessionId: 'master01', pageId: 'p1' } }])
    expect(await host.change({ act: 'open', id: 'page:master01:p1' })).toMatchObject({ page: { pageId: 'p1' }, at: { seq: 2 } })
    // Its house cannot be named here, so no wider list shows it.
    expect((await inJob()).rows).toEqual([])
    await host.fileOlder('master01')
    await host.fileOlder('master01')
    expect(host.shown.get('page:master01:p1')?.tries).toBe(1)
    for (let i = 0; i < 4; i++) {
      host.watch.close()
      start()
      await host.fileOlder('master01')
    }
    expect(host.shown.get('page:master01:p1')?.tries).toBe(3)
    rmSync(join(pages, 'master01', 'p1.html'))
    expect((await inMaster()).rows).toEqual([])
  })

  it('keep to their job: another job’s list, master and search never hold the page or its words', async () => {
    await show('master01', 'p1', 'Grades', 'Compare the grades')
    await show('elsewhere', 'e1', 'Other job', 'Something else')
    for (const list of [await inJob('w2'), await inMaster('elsewhere')]) {
      expect(list.rows.map((r) => r.title)).toEqual(['Other job'])
      expect(JSON.stringify(list)).not.toContain('grades')
    }
    const reach = (id: string, sector: string | null) => ({ text: 'Grades', limit: 10, reach: { workspaces: [{ id, name: id, sector }] } }) as never
    const sector = (rig.db.prepare('SELECT sector FROM workspaces WHERE id=?').get(WS)?.sector ?? null) as string | null
    expect((await resourceSearch.search(reach(WS, sector), rig.ctx)).map((h) => h.title)).toEqual(['Grades'])
    expect(await resourceSearch.search(reach('w2', null), rig.ctx)).toEqual([])
    expect(sharedOf(rig.ctx, { at: 'file', host: rig.ctx.host, path: host.store.get('page:master01:p1')!.path })).toBeFalsy()
  })

  it('stay quick to list in hundreds', async () => {
    await show('master01', 'p0', 'Page 0')
    const r = host.store.get('page:master01:p0')!
    for (let i = 1; i < 400; i++) {
      host.shown.add('master01', 'p' + i, i * 1000, 'Page ' + i)
      const path = r.path.replace('Page 0', 'Page ' + i)
      writeFileSync(path, 'x')
      host.store.put({ ...r, path, stamp: statSync(path).mtimeMs, row: { ...r.row, id: 'page:master01:p' + i, title: 'Page ' + i } })
    }
    const at = performance.now()
    const { rows, counts } = await inMaster()
    // About 40 ms on a busy Mac; the bound only catches a list that judges its house again for every page or reads one.
    expect(performance.now() - at).toBeLessThan(1500)
    expect(rows).toHaveLength(50)
    expect(counts.page).toBe(400)
  })
})
