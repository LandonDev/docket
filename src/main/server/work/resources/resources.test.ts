import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { open, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResourceAction, ResourceCall } from '@shared/contract-resources-made'
import { noLooks, type ThreadLooks } from '@shared/looks'
import type { SessionMeta } from '@shared/events'
import { makeRig, type Rig, WS } from '../files/testkit'
import { handles } from '../../taskLog'
import { saveFile, versionWord } from '../files/save'
import { versionOf, writeSeams } from '../files/write'
import { closeFilesState } from '../files/handle'
import { sweepAttachmentRoots } from '../../attachmentUploads'
import { needClearRefusal } from '../../needClear'
import { houseOf, fenced, leaf } from './house'
import { ResourceHost } from './host'
import { entriesOf, packPage, unpackPage, PAGE_CSP } from './pageFile'
import { KIT } from '@shared/pageKit/schema'
import { file } from './file'
import { maker, threadMap } from './filing'
import { defaultResource, markCreated } from './defaults'
import { resourceSearch } from './search'
import { ftsQuery } from './words'
import type { SearchAsk } from '../search/source'
import type { WorkCtx } from '../modules'

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, open: vi.fn(fs.open), rename: vi.fn(fs.rename) }
})

let rig: Rig, host: ResourceHost, threads: SessionMeta[], looks: ThreadLooks, pages: string, attachments: string, checkouts: string[]
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
function thread(id: string, over: Partial<SessionMeta> = {}) {
  return {
    id,
    title: id,
    workspaceId: WS,
    cwd: rig.folder,
    masterId: null,
    projectId: null,
    parentId: null,
    provider: 'claude',
    model: 'm',
    reasoning: 'high',
    ...over
  } as SessionMeta
}
function write(path: string, bytes: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)
  return path
}
function privateHouse() {
  const h = houseOf(rig.ctx, threads[5], threadMap(host.inputs), true)
  execFileSync('git', ['init', '-q', h.root])
  write(join(h.root, '.gitignore'), '.temp-code/\n')
  return h
}
function house(i = 1) {
  return houseOf(rig.ctx, threads[i], threadMap(host.inputs))
}
const page = (id: string, p = 'p') => write(join(pages, id, p + '.html'), '<h1>Hello</h1>')
const list = () => host.list({ scope: { workspace: WS } })
beforeEach(() => {
  checkouts = []
  rig = makeRig()
  rig.db.exec(`ALTER TABLE workspaces ADD COLUMN link_id TEXT;
  ALTER TABLE workspaces ADD COLUMN home TEXT;
  CREATE TABLE projects(id TEXT,name TEXT,workspace_id TEXT,lifeos_project_id TEXT);
  INSERT INTO projects VALUES('pr','Project','w1','life'),('repo','Repo','code1',NULL);
  CREATE TABLE work_links_rows(id,work_host,work_workspace_id,work_name,work_sector,code_host,code_workspace_id,code_link_id,code_name,made_at);
  INSERT INTO work_links_rows VALUES ('link','env_box','w1','Job','purdue','env_box','code1','wl_a','Repo',1);
  UPDATE workspaces SET link_id='wl_a' WHERE id='code1';`)
  threads = [
    thread('master01', { isMaster: true }),
    thread('child', { masterId: 'master01' }),
    thread('chat'),
    thread('other', { workspaceId: 'w2', cwd: rig.otherFolder }),
    thread('project', { projectId: 'pr', workspaceId: null }),
    thread('repo', { projectId: 'repo', workspaceId: null, cwd: rig.outside })
  ]
  pages = join(rig.base, 'pages')
  attachments = join(rig.base, 'attachments')
  looks = noLooks('child')
  host = new ResourceHost(rig.ctx, {
    sessions: () => threads,
    looks: (id) => (id === 'child' ? looks : noLooks(id)),
    attachments: (id) => [join(attachments, id)],
    pagesRoot: () => pages,
    pageTitles: async () => new Map(),
    ownFile: async (id, path) => [threads.find((s) => s.id === id)!.cwd, ...checkouts].some((dir) => path.startsWith(dir + '/')),
    checkouts: (id) => (id === 'child' ? checkouts : []),
    work: async () => rig.ctx
  })
})
afterEach(() => {
  delete writeSeams.beforeWrite
  delete writeSeams.afterMake
  host.watch.close()
  closeFilesState(rig.db)
  rig.close()
})

it('keeps master, child, nested master, project, linked repo and workspace in their own folders', () => {
  const h = house()
  expect(h.key).toBe(house(0).key)
  expect(h.folder).toContain('Resources/_Workspace/master01')
  threads.push(thread('nested', { masterId: 'master01', isMaster: true }), thread('agent', { parentId: 'nested' }))
  expect(house(6).folder.startsWith(h.folder + '/')).toBe(true)
  expect(house(7)).toEqual(house(6))
  expect(house(2).folder).toBe(dirname(h.folder))
  expect(house(4).folder).toBe(join(rig.folder, 'Resources', 'Project'))
  expect(house(5)).toMatchObject({ job: WS, code: true, projectRef: 'code:wl_a:repo' })
  threads[0].title = 'Renamed'
  expect(house().folder).toBe(h.folder)
})
it('lists a workspace with the same number of statements and one read of the threads, however many threads the host holds', async () => {
  const count = async () => {
    const prepare = vi.spyOn(rig.db, 'prepare')
    const sessions = vi.spyOn(host.inputs, 'sessions')
    const houses = host.houses({ workspace: WS }).map((h) => h.key)
    sessions.mockClear()
    prepare.mockClear()
    await list()
    const seen = { houses, statements: prepare.mock.calls.length, reads: sessions.mock.calls.length }
    prepare.mockRestore()
    sessions.mockRestore()
    return seen
  }
  await list()
  const few = await count()
  expect(few.reads).toBe(1)
  expect(few.houses).toEqual([house(0).key, house(2).key, house(4).key])
  for (let i = 0; i < 300; i++) threads.push(thread('p' + i, { projectId: i % 2 ? 'pr' : 'repo', workspaceId: null }))
  expect(await count()).toEqual(few)
})
it("files a picture from the repo a job's thread opened, and from no other checkout (row 43)", async () => {
  const shot = write(join(rig.outside, 'shot.png'), png)
  const put = (i: number) => host.tool(threads[i], { tool: 'resource_file', args: { path: shot, title: 'Shot' } })
  await expect(put(1)).rejects.toThrow('outside this thread')
  checkouts = [rig.outside, join(rig.base, 'removed')]
  await expect(put(1)).resolves.toHaveProperty('id')
  await expect(put(2)).rejects.toThrow('outside this thread')
})
it('splits repeated pictures once and reseals untrusted markup at open', () => {
  const src = 'data:image/png;base64,' + png.toString('base64')
  const bad =
    '<meta http-equiv="refresh" content="0;url=https://invalid"><base href="https://invalid"><script>fetch(1)</script><iframe src="https://invalid"></iframe><img src="https://invalid" onerror="alert(1)"><a href="https://invalid">x</a>'
  const { bytes } = packPage('x', bad + '<img src="' + src + '"><img src="' + src + '">')
  expect(Object.keys(entriesOf(bytes)).filter((k) => k.startsWith('pictures/'))).toHaveLength(1)
  const html = unpackPage(bytes).html
  expect(html).toContain(PAGE_CSP)
  expect(html).not.toMatch(/<script|<iframe|refresh|onerror|https:/)
  expect(html.split(src)).toHaveLength(3)
})
it('files a project page at publish but lists a page only once he keeps it', async () => {
  page('project')
  page('chat')
  await host.page('project', 'p')
  await host.page('chat', 'p')
  expect(host.store.all().map((r) => r.source)).toEqual(['publish'])
  expect((await list()).rows).toEqual([])
  await host.change({ act: 'keep', sessionId: 'chat', pageId: 'p' })
  await host.change({ act: 'keep', sessionId: 'project', pageId: 'p' })
  expect((await list()).rows.map((r) => r.id).sort()).toEqual(['page:chat:p', 'page:project:p'])
  expect(host.store.all().map((r) => r.source)).toEqual(['keep', 'keep'])
  expect(host.store.db.prepare('SELECT source FROM resources ORDER BY id').all().map((r) => r.source)).toEqual(['keep', 'keep'])
  await expect(host.change({ act: 'keep', sessionId: 'chat', pageId: '../p' })).rejects.toThrow()
})
it('carries a page he kept before Keep had its own source into the list, even when its chat is gone, and leaves a turn\'s page out', async () => {
  threads.push(thread('gone'))
  for (const id of ['project', 'chat', 'gone']) page(id)
  await host.page('project', 'p')
  // The old Keep filed a chat's page as `publish`.
  await host.page('chat', 'p', undefined, true)
  await host.page('gone', 'p', undefined, true)
  expect(host.store.all().map((r) => r.source)).toEqual(['publish', 'publish', 'publish'])
  host.watch.close()
  threads = threads.filter((s) => s.id !== 'gone')
  // As a database from before this carry: the first host here found nothing to carry and marked it run.
  host.store.db.exec('DELETE FROM resource_once')
  host = new ResourceHost(rig.ctx, host.deps)
  expect((await list()).rows.map((r) => r.id).sort()).toEqual(['page:chat:p', 'page:gone:p'])
  expect(Object.fromEntries(host.store.all().map((r) => [r.row.id, r.source]))).toEqual({ 'page:chat:p': 'keep', 'page:gone:p': 'keep', 'page:project:p': 'publish' })
  // Once: a `publish` page that reaches such a house later (a move) stays out of the list.
  const moved = host.store.get('page:project:p')!
  host.store.put({ ...moved, house: host.store.get('page:chat:p')!.house })
  host.watch.close()
  host = new ResourceHost(rig.ctx, host.deps)
  expect(host.store.get('page:project:p')!.source).toBe('publish')
})
it('lists only what was made on purpose: never a turn\'s page, looks or a run record', async () => {
  const by = maker(threads[1])
  await file(host.store, { house: house(), source: 'tool', by, title: 'Brief', ext: '.md', bytes: Buffer.from('x'), words: 'x' })
  await file(host.store, { house: house(), source: 'publish', by, title: 'Turn page', ext: '.tcpage', bytes: Buffer.from('x'), words: 'x' })
  await file(host.store, { house: house(), source: 'looks', by, title: 'Looks', ext: '.tcpics', bytes: Buffer.from('x'), words: 'x' })
  write(join(house().folder, 'Dropped.pdf'), 'pdf')
  write(join(house().folder, 'Run.tcrun'), '{}')
  await host.watch.scan(house())
  const { rows, counts } = await list()
  expect(rows.map((r) => r.title).sort()).toEqual(['Brief', 'Dropped'])
  expect(counts).toEqual({ report: 1, file: 1 })
  expect(((await host.tool(threads[1], { tool: 'resources_list', args: {} })) as { title: string }[]).map((r) => r.title).sort()).toEqual(['Brief', 'Dropped'])
  // Nothing left the disk: a by-product is still filed and opens where it lives.
  expect(host.store.all().map((r) => r.source).sort()).toEqual(['folder', 'looks', 'publish', 'tool'])
})
it('five windows that ask one list at once share one read; another ask, or a later one, reads again', async () => {
  write(join(house().folder, 'Dropped.pdf'), 'pdf')
  const reads = vi.spyOn(host.store, 'all')
  const ask = (limit?: number) => host.listOnce({ scope: { workspace: WS }, ...(limit ? { limit } : {}) })
  const answers = await Promise.all([ask(), ask(), ask(), ask(), ask(), ask(5)])
  expect(reads).toHaveBeenCalledTimes(2)
  expect(answers.map((a) => a.rows.map((r) => r.title))).toEqual(Array(6).fill(['Dropped']))
  write(join(house().folder, 'Later.pdf'), 'pdf')
  expect((await ask()).rows.map((r) => r.title).sort()).toEqual(['Dropped', 'Later'])
  expect(reads).toHaveBeenCalledTimes(3)
})
it('estimates without filing, rejects stale presses and retains pages and looks across sweep and deletion', async () => {
  page('child')
  const first = await host.backfill()
  expect(first.count).toBe(1)
  expect(existsSync(join(rig.folder, 'Resources'))).toBe(false)
  looks.looks.push({
    id: 'a',
    title: 'Look',
    note: 'Caption',
    round: 1,
    at: 100,
    picture: write(join(attachments, 'child', 'looks', 'a.png'), png)
  })
  await expect(host.backfill(undefined, first.token)).rejects.toThrow('changed')
  const again = await host.backfill()
  expect(await host.backfill(undefined, again.token)).toMatchObject({ filed: 2, failed: 0 })
  expect((await host.backfill()).count).toBe(0)
  await host.archive('master01', true)
  threads = []
  await sweepAttachmentRoots([attachments], () => ({ archived: true, updatedAt: 0 }), { archivedDays: 0, between: async () => {} })
  rmSync(pages, { recursive: true })
  expect(host.store.all()).toHaveLength(2)
  expect(await host.change({ act: 'open', id: 'page:child:p' })).toMatchObject({ html: expect.stringContaining('Hello') })
  expect(await host.change({ act: 'open', id: 'looks:child' })).toEqual({ set: 'looks:child' })
  expect((await host.pictures('looks:child')).pictures).toMatchObject([{ label: 'Look', caption: 'Caption' }])
})
it('copies only owned files and never accepts a path, run record or another house on read', async () => {
  const path = write(join(rig.folder, 'source.txt'), 'private words')
  const put = (name: string) => host.tool(threads[1], { tool: 'resource_file', args: { path: name, title: '../../bad; $(pwd)' } })
  const { id } = (await put(path)) as { id: string }
  const read = { tool: 'resource_read', args: { id } } as const
  expect(await host.tool(threads[1], read)).toMatchObject({ text: 'private words' })
  for (const i of [2, 3, 5]) {
    await expect(host.tool(threads[i], read)).rejects.toThrow()
    expect(await host.tool(threads[i], { tool: 'resources_list', args: {} })).toEqual([])
  }
  await expect(put('../not-here')).rejects.toThrow()
  await expect(put(write(join(rig.otherFolder, 'a.txt'), 'secret'))).rejects.toThrow()
  await expect(put(write(join(rig.folder, 'a.tcrun'), 'fake'))).rejects.toThrow()
  expect(ResourceCall.safeParse({ tool: 'resource_file', args: { path, kind: 'run' } }).success).toBe(false)
  expect(ResourceAction.safeParse({ act: 'trash', path }).success).toBe(false)
  expect(dirname(host.store.get(id)!.path)).toBe(house().folder)
  expect(leaf('../../x')).not.toContain('/')
  expect(readFileSync(path, 'utf8')).toBe('private words')
})
it('rejects source, destination and later read links outside the house', async () => {
  const bad = write(join(rig.otherFolder, 'out.txt'), 'secret')
  const link = join(rig.folder, 'link.txt')
  symlinkSync(bad, link)
  await expect(host.tool(threads[1], { tool: 'resource_file', args: { path: link } })).rejects.toThrow()
  const root = join(rig.folder, 'Resources')
  symlinkSync(rig.otherFolder, root)
  expect(() => fenced(rig.ctx, house(), join(house().folder, 'a.txt'), false, true)).toThrow()
  rmSync(root)
  const path = write(join(house().folder, 'x.txt'), 'hi')
  const m = (await list()).rows[0]
  rmSync(path)
  symlinkSync(bad, path)
  await expect(host.change({ act: 'open', id: m.id })).rejects.toThrow()
  await expect(host.change({ act: 'trash', id: m.id })).rejects.toThrow()
  expect(readFileSync(bad, 'utf8')).toBe('secret')
})
it('does not index private words or previews, and refuses shared or Work destinations', async () => {
  const h = privateHouse()
  const args = {
    source: 'tool' as const,
    by: maker(threads[5]),
    bytes: png,
    ext: '.png',
    private: true,
    words: 'Secret',
    title: 'Proof'
  }
  const r = await file(host.store, { ...args, house: h })
  expect(host.store.previews(r.row)).toBeUndefined()
  expect(rig.db.prepare('SELECT * FROM resource_words').all()).toHaveLength(0)
  await expect(file(host.store, { ...args, house: house() })).rejects.toThrow()
  expect(r.path.startsWith(join(rig.outside, '.temp-code', 'resources') + '/')).toBe(true)
  expect(await host.tool(threads[5], { tool: 'resources_list', args: {} })).toMatchObject([{ title: 'Proof' }])
  expect(await host.tool(threads[1], { tool: 'resources_list', args: {} })).toEqual([])
  await expect(file(host.store, { ...args, house: house(5) })).rejects.toThrow('outside every job')
  rig.db.prepare('UPDATE workspaces SET path=? WHERE id=?').run(rig.team, 'code1')
  rig.db.exec('DELETE FROM resource_folders')
  await expect(file(host.store, { ...args, house: houseOf(rig.ctx, threads[5], threadMap(host.inputs), true) })).rejects.toThrow(
    'shared'
  )
  expect(host.store.visible(r)).toBe(false)
})
it('uses Files marks, rename, move, Trash and Undo without touching the original', async () => {
  const original = write(join(rig.folder, 'x.txt'), 'one')
  const { id } = (await host.tool(threads[1], { tool: 'resource_file', args: { path: original } })) as { id: string }
  await host.change({ act: 'pin', id, on: true })
  expect((await list()).rows[0].pinned).toBe(true)
  await host.change({ act: 'rename', id, title: 'New' })
  expect(host.store.get(id)?.path).toBe(join(house().folder, 'New.txt'))
  const choices = (await host.change({ act: 'destinations', id })) as { id: string; title: string }[]
  await host.change({ act: 'move', id, to: choices.find((c) => c.title === 'Project')!.id })
  expect(host.store.get(id)?.path).toBe(join(house(4).folder, 'New.txt'))
  await host.change({ act: 'trash', id })
  expect((await list()).rows).toHaveLength(0)
  await host.change({ act: 'undo', id })
  expect(await host.change({ act: 'open', id })).toEqual({ text: 'one' })
  expect(readFileSync(original, 'utf8')).toBe('one')
})
it('requires the owner window for resource actions', () => {
  const where = { desktop: true, peer: false }
  expect(needClearRefusal({ kind: 'local' }, where)).toBeTruthy()
  expect(needClearRefusal({ kind: 'local', ownWindow: true }, where)).toBeNull()
})
it('defaults only batch tools to their Resources folder and makes a Files mark', () => {
  rig.scopes.set('t1', { workspaceId: WS })
  rig.db.exec(`CREATE TABLE sessions(id,parent_id,workspace_id,project_id,master_id,is_master,title,provider,model,reasoning);
    INSERT INTO sessions VALUES('t1',NULL,'w1',NULL,'master01',0,'Writer','claude','m','high'),('master01',NULL,'w1',NULL,NULL,1,'master01','claude','m','high')`)
  for (const ext of ['.tcdoc', '.tcsheet', '.pptx'])
    expect(defaultResource(rig.ctx, 't1', 'Title', ext)).toBe(join(house().folder, 'Title' + ext))
  const path = join(house().folder, 'Title.tcdoc')
  write(path, 'sample')
  markCreated(rig.ctx, 't1', { title: 'Title', source: { at: 'file', path, host: rig.ctx.host } } as never)
  expect(rig.db.prepare('SELECT made_by FROM work_files_marks').get()?.made_by).toBe('Writer')
  expect(host.store.all()[0].row.by).toMatchObject({ sessionId: 't1', title: 'Writer' })
  rig.db.prepare("UPDATE workspaces SET home='remote' WHERE id=?").run(WS)
  expect(defaultResource(rig.ctx, 't1', 'Title', '.tcsheet')).toBeUndefined()
  rig.db.prepare('UPDATE workspaces SET home=NULL WHERE id=?').run(WS)
  rig.db.exec('UPDATE sessions SET master_id=NULL')
  expect(defaultResource(rig.ctx, 't1', 'A', '.tcdoc')).toBeUndefined()
})

it('keeps all three calls behind the session-bound bridge envelope', async () => {
  const url = new URL('../../../../../scripts/app-mcp-bridge.mjs', import.meta.url).href
  const bridge = await import(/* @vite-ignore */ url)
  for (const tool of ['resource_file', 'resource_read', 'resources_list', 'pictures_edit']) {
    expect(bridge.METHOD_FOR[tool]).toBe('app.resource')
    expect(bridge.wireArgs(tool, { id: 'r' })).toEqual({ call: { tool, args: { id: 'r' } } })
    expect(bridge.TOOLS.find((t: { name: string }) => t.name === tool)._meta['anthropic/alwaysLoad']).toBe(false)
  }
})

it('allows a host data alias but refuses links under it and keeps a surviving thumb', async () => {
  const actual = join(rig.base, 'alias-target')
  mkdirSync(actual)
  const alias = join(rig.base, 'alias')
  symlinkSync(actual, alias)
  pages = join(alias, 'pages')
  attachments = join(alias, 'attachments')
  page('child')
  const dir = join(actual, 'attachments', 'child', 'looks')
  looks.looks.push({
    id: 'a',
    title: 'A',
    note: '',
    at: 3,
    round: 1,
    picture: join(dir, 'gone.png'),
    thumb: write(join(dir, 'a.png'), png)
  })
  expect((await host.backfill()).count).toBe(2)
  const link = join(pages, 'project')
  symlinkSync(join(actual, 'pages', 'child'), link)
  await expect(host.page('project', 'p')).rejects.toThrow()
})
it('puts the rule in the real head even when the input forges a head in an attribute', () => {
  const { bytes } = packPage('x', '<html title="<head>"><head data-x=">"><title>Hi</title></head><body>Page</body>')
  const html = unpackPage(bytes).html
  expect(html.startsWith('<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"')).toBe(true)
  expect(html.indexOf(PAGE_CSP)).toBeLessThan(html.indexOf('Hi'))
})
it('stores previews from the isolated window in both themes and invalidates by version', async () => {
  const { setHtmlPreviewer } = await import('../../htmlRender')
  const { renderPageThumbs } = await import('./thumbs')
  const { readBytes } = await import('./file')
  page('child')
  const record = (await host.page('child', 'p'))!
  const seen = new Set<string>()
  setHtmlPreviewer({
    measure: async () => ({ heights: [] }),
    preview: async ({ html, appearance }) => {
      if (html.includes(PAGE_CSP)) seen.add(appearance)
      return { png: png.toString('base64'), contentHeight: 1, capturedHeight: 1, consoleMessages: [] }
    }
  })
  try {
    await renderPageThumbs(host.store, record, () => readBytes(host.store, record))
    expect([...seen]).toEqual(['light', 'dark'])
    expect(host.store.previews(record.row)?.dark).toContain('data:image/png')
    expect(host.store.previews({ ...record.row, changedAt: 0 })).toBeUndefined()
  } finally {
    setHtmlPreviewer(null)
  }
})
it('keeps a plan kind, refuses ambiguous jobs and will not write a tracked fallback', async () => {
  const path = write(join(rig.folder, 'outline.md'), '# Outline')
  const { id } = (await host.tool(threads[1], { tool: 'resource_file', args: { path, kind: 'plan' } })) as { id: string }
  expect(host.store.get(id)?.row.kind).toBe('plan')
  rig.db.exec('INSERT INTO work_links_rows SELECT * FROM work_links_rows')
  expect(() => house(5)).toThrow('more than one')
  rig.db.exec('DELETE FROM work_links_rows')
  const h = house(5)
  execFileSync('git', ['init', '-q', h.root])
  const dest = join(h.folder, 'Note.txt')
  expect(() => fenced(rig.ctx, h, dest, false, true)).toThrow('ignore')
  write(join(h.root, '.gitignore'), '.temp-code/\n')
  expect(fenced(rig.ctx, h, dest, false, true)).toBeUndefined()
})
it('rejects an unverified custom sector and a job whose home moved', () => {
  rig.db.exec("UPDATE workspaces SET sector='custom' WHERE id='w1'; UPDATE work_links_rows SET work_sector='custom'")
  expect(() => house(5)).toThrow('grant')
  rig.db.exec("UPDATE workspaces SET home='different' WHERE id='w1'")
  expect(() => house(5)).toThrow('home')
})
it('keeps private sets out of search after a folder copy and refuses a Work house', async () => {
  const { packPictures } = await import('./pageFile')
  const packed = packPictures('A', 'repo', [{ id: 'a', caption: 'Secret', at: 1, data: png }], [], true)
  const checkout = privateHouse()
  write(join(checkout.folder, 'Proof.tcpics'), Buffer.from(packed.bytes))
  write(join(house(5).folder, 'Proof.tcpics'), Buffer.from(packed.bytes))
  write(join(house().folder, 'Proof.tcpics'), Buffer.from(packed.bytes))
  await host.watch.scan(checkout)
  await host.watch.scan(house(5))
  await host.watch.scan(house())
  expect(host.store.all()).toHaveLength(1)
  expect(host.store.all()[0].row.private).toBe(true)
  expect(rig.db.prepare('SELECT * FROM resource_words').all()).toHaveLength(0)
})

it.each(['before', 'during', 'after'])(
  'refuses a Resources parent swap %s the write without writing into the other job',
  async (when) => {
    const h = house()
    const path = join(h.folder, 'Swap.txt')
    fenced(rig.ctx, h, path, false, true)
    const root = join(h.root, 'Resources')
    const foreign = path.replace(h.root, rig.otherFolder)
    mkdirSync(dirname(foreign), { recursive: true })
    function swap() {
      renameSync(root, root + '-old')
      symlinkSync(join(rig.otherFolder, 'Resources'), root)
    }
    if (when === 'before') swap()
    else if (when === 'during') writeSeams.beforeWrite = swap
    else writeSeams.afterMake = swap
    await expect(
      file(host.store, {
        house: h,
        source: 'tool',
        by: maker(threads[1]),
        title: 'Swap',
        ext: '.txt',
        bytes: Buffer.from('mine'),
        words: ''
      })
    ).rejects.toThrow()
    expect(existsSync(foreign)).toBe(false)
    expect(host.store.all()).toHaveLength(0)
  }
)
it.runIf(process.platform === 'linux')('adds to an existing looks set in its original house and keeps what is in it', async () => {
  const pic = write(join(attachments, 'child', 'looks', '1.png'), png)
  looks.looks.push({ id: 'one', picture: pic, title: 'One', at: 1, note: 'first', round: 1 })
  await host.looks('child')
  looks.looks[0].note = 'updated'
  await host.looks('child', undefined, true)
  expect(await host.change({ act: 'open', id: 'looks:child' })).toEqual({ set: 'looks:child' })
  expect((await host.pictures('looks:child')).pictures).toMatchObject([{ id: 'one', caption: 'first' }])
})

it('never asks Git about a Work house and retires rows moved outside it', async () => {
  const h = house()
  mkdirSync(join(h.folder, '.git'), { recursive: true })
  const saved = await file(host.store, {
    house: h,
    source: 'tool',
    by: maker(threads[1]),
    title: 'Note',
    ext: '.txt',
    bytes: Buffer.from('ok'),
    words: 'ok'
  })
  const to = join(h.root, 'Note.txt')
  renameSync(saved.path, to)
  host.store.moved(saved.path, to)
  expect(host.store.get(saved.row.id)?.trash).toBe('outside')
})
it('refuses private proof in a checkout nested in a job', () => {
  const nested = join(rig.folder, 'repo')
  mkdirSync(nested)
  rig.db.prepare("UPDATE workspaces SET path=? WHERE id='code1'").run(nested)
  const h = privateHouse()
  expect(() => fenced(rig.ctx, h, join(h.folder, 'Proof.tcpics'), true, true)).toThrow('outside Work')
})

it('files good pages despite a bad neighbor, then clears the failure on retry', async () => {
  page('child', 'good')
  const bad = join(pages, 'child', 'bad.html')
  symlinkSync(page('other'), bad)
  await host.archive('master01', true)
  expect(host.store.all().map((r) => r.row.id)).toEqual(['page:child:good'])
  expect(host.store.failures()).toMatchObject([{ id: 'page:child:bad' }])
  rmSync(bad)
  page('child', 'bad')
  const summary = await host.backfill()
  expect(summary.count).toBe(1)
  await host.backfill(undefined, summary.token)
  expect(host.store.failures()).toEqual([])
})

it.each(['linked folder', 'remote home', 'bad page', '.git', 'host down'])(
  'Archive and Delete succeed with %s',
  async (issue) => {
    const { openDb, Store } = await import('../../db')
    const { SessionRegistry } = await import('../../sessions')
    const db = openDb(join(rig.base, 'sessions.db'))
    const registry = new SessionRegistry(new Store(db))
    try {
      const s = await registry.create({ cwd: rig.folder }, { eager: false })
      threads.push(thread(s.id, { masterId: 'master01' }))
      const source = page(s.id)
      registry.resourceHost = async () => host
      if (issue === 'linked folder') symlinkSync(rig.otherFolder, join(rig.folder, 'Resources'))
      if (issue === 'remote home') rig.db.prepare("UPDATE workspaces SET home='elsewhere' WHERE id=?").run(WS)
      if (issue === 'bad page') {
        rmSync(source)
        symlinkSync(page('other'), source)
      }
      if (issue === '.git') mkdirSync(join(house().folder, '.git'), { recursive: true })
      if (issue === 'host down')
        registry.resourceHost = async () => {
          throw new Error('unavailable')
        }
      await registry.setArchived(s.id, true)
      expect(registry.get(s.id)?.archived).toBe(true)
      await registry.delete(s.id)
      expect(registry.get(s.id)).toBeFalsy()
      if (issue === '.git') expect(host.store.all()).toHaveLength(1)
      else if (issue !== 'host down') expect(host.store.failures()).toMatchObject([{ session: s.id, id: 'page:' + s.id + ':p' }])
    } finally {
      await registry.close()
      db.close()
    }
  },
  30000
)

it('preflights count, single and aggregate sizes, and page bytes before streaming', async () => {
  const { FILE_BYTES, PAGE_BYTES } = await import('./limits')
  const path = write(join(rig.folder, 'bogus.png'), 'bad')
  const put = (paths: string[]) => host.tool(threads[1], { tool: 'resource_file', args: { paths } })
  const many = Array<string>(51).fill(path)
  expect(ResourceCall.safeParse({ tool: 'resource_file', args: { paths: many } }).success).toBe(false)
  await expect(put(many)).rejects.toThrow('50 files')
  truncateSync(path, FILE_BYTES + 1)
  await expect(put([path])).rejects.toThrow('25 MB')
  truncateSync(path, FILE_BYTES)
  await expect(put(Array(5).fill(path))).rejects.toThrow('100 MB')
  truncateSync(path, PAGE_BYTES + 1)
  await expect(host.tool(threads[1], { tool: 'resource_file', args: { path, kind: 'page' } })).rejects.toThrow('2 MB')
  const large = write(join(house().folder, 'big.md'), '')
  truncateSync(large, FILE_BYTES + 1)
  await host.watch.scan(house())
  expect(host.store.all()).toHaveLength(0)
  expect(rig.db.prepare('SELECT * FROM resource_daily').all()).toEqual([])
})
it('stops a growing descriptor, checks each picture, and charges a failed write', async () => {
  const { streamBytes } = await import('./file')
  const good = write(join(rig.folder, 'a.png'), png)
  const bad = write(join(rig.folder, 'b.png'), 'this is not a picture')
  const handle = await open(bad)
  try {
    await expect(streamBytes(handle, 1)).rejects.toThrow('grew')
  } finally {
    await handle.close()
  }
  await expect(host.tool(threads[1], { tool: 'resource_file', args: { paths: [good, bad, good] } })).rejects.toThrow('picture')
  writeSeams.beforeWrite = () => {
    throw new Error('disk full')
  }
  await expect(host.tool(threads[1], { tool: 'resource_file', args: { path: good } })).rejects.toThrow('disk full')
  expect(rig.db.prepare('SELECT bytes FROM resource_daily').get()?.bytes).toBe(png.length)
})
it('shares the 500 MB day across concurrent calls and keeps separate threads independent', async () => {
  const { DAILY_BYTES, reserveDaily } = await import('./limits')
  const path = write(join(rig.folder, 'one.txt'), 'one')
  reserveDaily(rig.db, 'child', DAILY_BYTES - 3)
  const put = (s: SessionMeta) => host.tool(s, { tool: 'resource_file', args: { path } })
  const calls = await Promise.allSettled([put(threads[1]), put(threads[1])])
  expect(calls.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  await expect(put(threads[1])).rejects.toThrow('500 MB')
  await expect(put(threads[0])).resolves.toHaveProperty('id')
  rig.db.exec("UPDATE resource_daily SET day='2000-01-01'")
  await expect(put(threads[1])).resolves.toHaveProperty('id')
})
it('files only the calling code thread’s own proofs into the ignored checkout', async () => {
  const checkout = privateHouse()
  vi.stubEnv('HOME', rig.base)
  try {
    const source = (id: string) => write(join(rig.base, '.one-docket-proof', id, 'a.png'), png)
    const put = (s: SessionMeta, id: string) => host.tool(s, { tool: 'resource_file', args: { path: source(id) } })
    await expect(put(threads[1], 'child')).rejects.toThrow()
    await expect(put(threads[5], 'other')).rejects.toThrow()
    const { id } = (await put(threads[5], 'repo')) as { id: string }
    const r = host.store.get(id)!
    expect(r.row.private).toBe(true)
    expect(dirname(r.path)).toBe(checkout.folder)
    expect(existsSync(join(rig.folder, 'Resources'))).toBe(false)
    expect(await host.tool(threads[5], { tool: 'resource_read', args: { id } })).toMatchObject({ id })
    await expect(host.tool(threads[1], { tool: 'resource_read', args: { id } })).rejects.toThrow()
    host.store.moved(r.path, join(rig.base, 'other.tcpics'))
    expect(host.store.get(id)?.trash).toBe('outside')
  } finally {
    vi.unstubAllEnvs()
  }
})
it('packs and opens HTML away from the main loop', async () => {
  const path = write(join(rig.folder, 'local.html'), '<p>Readable</p><script>fetch("bad")</script>')
  const { id } = (await host.tool(threads[1], { tool: 'resource_file', args: { path } })) as { id: string }
  const answer = await host.change({ act: 'open', id })
  expect(answer).toMatchObject({ html: expect.stringContaining('Readable') })
  expect(answer).toMatchObject({ html: expect.not.stringContaining('fetch(') })
})

it('transfers multiple images to the worker and charges even repeated sources', async () => {
  const path = write(join(rig.folder, 'picture.png'), png)
  const { id } = (await host.tool(threads[1], { tool: 'resource_file', args: { paths: [path, path] } })) as { id: string }
  expect(await host.change({ act: 'open', id })).toEqual({ set: id })
  expect((await host.pictures(id)).pictures).toMatchObject([{ label: 'picture.png' }, { label: 'picture.png' }])
  expect(rig.db.prepare('SELECT bytes FROM resource_daily').get()?.bytes).toBe(2 * png.length)
})
it('records a linked page folder and retries a surviving project outside a batch', async () => {
  const root = dirname(page('other'))
  symlinkSync(root, join(pages, 'project'))
  await host.archive('project', false)
  expect(host.store.failures()).toMatchObject([{ id: 'pages:project' }])
  rmSync(join(pages, 'project'))
  page('project')
  const listing = await host.backfill()
  expect(listing.count).toEqual(1)
  await host.backfill(undefined, listing.token)
  expect(host.store.failures()).toEqual([])
})

// Simulate the short swap inside the OS operation itself. All the caller's folder checks
// see the original directory, even the check immediately after the exclusive open.
async function swapped<T>(run: () => Promise<T>) {
  const root = join(rig.folder, 'Resources')
  renameSync(root, root + '-held')
  symlinkSync(join(rig.otherFolder, 'Resources'), root)
  try {
    return await run()
  } finally {
    rmSync(root)
    renameSync(root + '-held', root)
  }
}

for (const platform of ['darwin', 'win32'] as const) {
  it.each(['missing', 'different'])(
    'checks the open file on ' + platform + ' before writing when the intended entry is %s',
    async (entry) => {
      const original = Object.getOwnPropertyDescriptor(process, 'platform')!
      const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      const h = house(2)
      const path = join(h.folder, 'Race.plist')
      const foreign = path.replace(h.root, rig.otherFolder)
      mkdirSync(dirname(foreign), { recursive: true })
      const lookup = vi.spyOn(handles, 'pathOf').mockResolvedValue(platform === 'darwin' ? foreign : null)
      let opened = false
      const writeBytes = vi.fn()
      vi.mocked(open).mockImplementation(async (name, flags, mode) => {
        if (flags !== 'wx' || name !== path) return real.open(name, flags, mode)
        const out = await swapped(() => real.open(name, flags, mode))
        opened = true
        if (entry === 'different') write(path, 'unrelated')
        const originalWrite = out.writeFile.bind(out)
        vi.spyOn(out, 'writeFile').mockImplementation((data, options) => {
          writeBytes()
          return originalWrite(data, options)
        })
        return out
      })
      try {
        Object.defineProperty(process, 'platform', { ...original, value: platform })
        await expect(
          file(host.store, {
            house: h,
            source: 'tool',
            by: maker(threads[2]),
            title: 'Race',
            ext: '.plist',
            bytes: Buffer.from('mine'),
            words: ''
          })
        ).rejects.toThrow()
        expect(opened).toBe(true)
        expect(writeBytes).not.toHaveBeenCalled()
        expect(lookup).toHaveBeenCalled()
        if (platform === 'darwin') expect(existsSync(foreign)).toBe(false)
        else if (existsSync(foreign)) expect(readFileSync(foreign)).toHaveLength(0)
        if (entry === 'different') expect(readFileSync(path, 'utf8')).toBe('unrelated')
        expect(host.store.all()).toHaveLength(0)
        expect(rig.db.prepare('SELECT bytes FROM resource_daily').get()?.bytes).toBe(4)
      } finally {
        Object.defineProperty(process, 'platform', original)
        vi.mocked(open).mockReset()
        lookup.mockRestore()
      }
    }
  )
  it('refuses a set replacement before a path-based rename on ' + platform, async () => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const h = house(2)
    const input = {
      id: 'looks:chat',
      title: 'Current',
      ext: '.tcpics',
      source: 'looks' as const,
      by: maker(threads[2]),
      house: h,
      words: ''
    }
    const kept = await file(host.store, { ...input, bytes: Buffer.from('original') })
    const foreign = write(kept.path.replace(h.root, rig.otherFolder), 'other')
    const version = versionWord(await versionOf(kept.path))
    const next = Buffer.from('new')
    vi.mocked(rename)
      .mockClear()
      .mockImplementation((from, to) => swapped(() => real.rename(from, to)))
    vi.mocked(open).mockClear()
    try {
      Object.defineProperty(process, 'platform', { ...original, value: platform })
      await expect(file(host.store, { ...input, bytes: next, sourceBytes: next.length })).rejects.toThrow('safely replace')
      await expect(saveFile({ roots: [h.root], bindWrite: (path) => path }, 'test', kept.path, next, version)).rejects.toThrow(
        'safely replace'
      )
      expect(vi.mocked(open).mock.calls.some(([, flags]) => flags === 'wx')).toBe(false)
      expect(rename).not.toHaveBeenCalled()
      expect(readFileSync(kept.path, 'utf8')).toBe('original')
      expect(readFileSync(foreign, 'utf8')).toBe('other')
      expect(rig.db.prepare('SELECT bytes FROM resource_daily').get()?.bytes).toBe(next.length)
    } finally {
      Object.defineProperty(process, 'platform', original)
      vi.mocked(rename).mockReset()
    }
  })
}

describe('find (R6)', () => {
  const reach = (workspaces: { id: string; sector: string | null }[]) =>
    ({ text: '', reach: { workspaces: workspaces.map((w) => ({ ...w, name: w.id })), chats: false, sessionId: null }, limit: 10, by: { kind: 'window' }, signal: new AbortController().signal }) as unknown as SearchAsk
  const find = (text: string, workspaces = [{ id: WS, sector: 'purdue' }]) => resourceSearch.search({ ...reach(workspaces), text }, rig.ctx as unknown as WorkCtx)
  it('files the words of a tool file, a page and a picture set, and finds them by a word inside', async () => {
    await file(host.store, { house: house(), source: 'tool', by: maker(threads[1]), title: 'Notes', ext: '.md', bytes: Buffer.from('tangerine'), words: 'tangerine harbour' })
    write(join(pages, 'child', 'p.html'), '<h1>Plan</h1><p>The marmalade budget</p><script>secret()</script>')
    await host.page('child', 'p')
    const { packPictures } = await import('./pageFile')
    write(join(house().folder, 'Shots.tcpics'), Buffer.from(packPictures('Shots', 'child', [{ id: 'a', caption: 'Lobby', note: 'periwinkle wall', at: 1, data: png }]).bytes))
    await host.watch.scan(house())
    expect([...host.store.find('harb').keys()]).toHaveLength(1)
    // A by-product stays indexed but takes no slot under find's limit.
    expect(host.store.find('marmalade').size).toBe(0)
    expect(host.store.find('secret').size).toBe(0)
    expect(host.store.find('periwinkle').size).toBe(1)
    expect((await host.list({ scope: { workspace: WS }, text: 'marmalade' })).rows).toEqual([])
    expect(await find('marmalade')).toEqual([])
    await host.change({ act: 'keep', sessionId: 'child', pageId: 'p' })
    expect([...host.store.find('marmalade').keys()]).toEqual(['page:child:p'])
    expect((await host.list({ scope: { workspace: WS }, text: 'marmalade' })).rows.map((r) => r.id)).toEqual(['page:child:p'])
    expect(await find('marmalade')).toMatchObject([{ title: expect.any(String) }])
    expect(await host.tool(threads[1], { tool: 'resources_list', args: { text: 'periwinkle' } } as ResourceCall)).toMatchObject([{ title: 'Shots' }])
  })
  it('answers resources.made in its own job and sector only', async () => {
    await file(host.store, { house: house(), source: 'tool', by: maker(threads[1]), title: 'Brief', ext: '.md', bytes: Buffer.from('x'), words: 'quokka census' })
    const hits = await find('quokka')
    expect(hits).toMatchObject([{ kind: 'made', title: 'Brief', workspaceId: WS, open: { to: 'file' } }])
    expect(hits[0].snippet).toContain('quokka')
    expect(await find('quokka', [{ id: 'w2', sector: 'ref' }])).toEqual([])
    expect(await find('quokka', [{ id: WS, sector: 'ref' }])).toEqual([])
  })
  it('never finds a private set or a trashed resource', async () => {
    const saved = await file(host.store, { house: house(), source: 'tool', by: maker(threads[1]), title: 'Old', ext: '.md', bytes: Buffer.from('x'), words: 'wombat' })
    expect(await find('wombat')).toHaveLength(1)
    await host.change({ act: 'trash', id: saved.row.id })
    expect(await find('wombat')).toEqual([])
    expect(host.store.find('wombat').size).toBe(0)
  })
  it('quotes every search term', () => {
    expect(ftsQuery('a "b" OR c*')).toBe('"a"* "b"* "or"* "c"*')
  })
})

describe("the sister's one act: a page of her words into her master's Resources", () => {
  const sister = { id: 'sister01', model: 'm', provider: 'claude', reasoning: 'high' } as const
  const parts = ['The finding first.', { heading: 'Each build' }, { table: { columns: ['Build', 'State'], rows: [['Side column', 'Landed']] } }]
  it("files into the master's house, stamped as hers, and lists as a page", async () => {
    const made = await host.sisterPage(threads[0], sister, 'Where the batch stands', parts)
    const r = host.store.get(made.id)!
    expect(r).toMatchObject({ source: 'tool', house: { key: house(0).key } })
    expect(r.row).toMatchObject({ kind: 'page', title: 'Where the batch stands', by: { sessionId: 'sister01', title: 'Sister' } })
    expect(dirname(r.path)).toBe(house(0).folder)
    expect(readFileSync(r.path).length).toBeGreaterThan(0)
    expect((await list()).rows.map((x) => x.id)).toContain(made.id)
  })
  it('cannot write outside Resources: a title is a leaf in the house folder', async () => {
    const made = await host.sisterPage(threads[0], sister, '../../../etc/passwd', parts)
    expect(dirname(host.store.get(made.id)!.path)).toBe(house(0).folder)
  })
  it('never overwrites: each act is a new resource, and a refile of another maker’s resource is refused', async () => {
    const a = await host.sisterPage(threads[0], sister, 'Same', parts)
    const b = await host.sisterPage(threads[0], sister, 'Same', parts)
    expect(a.id).not.toBe(b.id)
    expect(host.store.get(a.id)!.path).not.toBe(host.store.get(b.id)!.path)
    const theirs = await host.tool(threads[1], { tool: 'board_edit', args: { title: 'Their board' } } as ResourceCall)
    const r = host.store.get((theirs as { id: string }).id)!
    await expect(file(host.store, { id: r.row.id, house: r.house, by: { ...maker(threads[1]), sessionId: 'sister01', title: 'Sister' }, source: r.source, title: 'x', ext: '.tcboard', bytes: Buffer.from('x'), words: 'x' })).rejects.toThrow('This resource moved.')
  })
  it('holds words only: a picture anywhere in the page is refused, and bad parts teach the shape', async () => {
    const pic = { pictures: [['/etc/shot.png']] }
    for (const bad of [[pic], [{ fold: 'More', parts: [pic] }], [{ tabs: [{ tab: 'A', parts: ['a'] }, { tab: 'B', parts: [pic] }] }], [{ compare: { before: { pictures: [['/a.png']] }, after: 'b' } }]])
      await expect(host.sisterPage(threads[0], sister, 't', bad)).rejects.toThrow('leave out pictures')
    await expect(host.sisterPage(threads[0], sister, 't', [])).rejects.toThrow('parts is empty')
    expect(host.store.db.prepare('SELECT COUNT(*) n FROM resources').get()?.n).toBe(0)
  })
  it('files the page fence she is taught, and it opens as a kit page drawn from its parts in the house theme', async () => {
    rig.db.exec(`CREATE TABLE sessions(id,sister_of); INSERT INTO sessions VALUES('sister01','master01')`)
    const made = await host.sisterPage(threads[0], sister, 'Shapes', [{ bars: [['Building', 3], ['Waiting', 1]], unit: 'h' }, { scores: [{ value: '4 of 6', label: 'Landed' }] }])
    const { page } = (await host.change({ act: 'open', id: made.id })) as { page: { sessionId: string; pageId: string; title: string; kit: number } }
    expect(page).toMatchObject({ title: 'Shapes', kit: KIT })
    const dir = join(pages, page.sessionId)
    const drawn = readFileSync(join(dir, page.pageId + '.html'), 'utf8')
    for (const word of ['id="tc-theme"', 'Building', '4 of 6']) expect(drawn).toContain(word)
    // The file keeps a sealed copy too, for thumbs and find; trashed, the drawn page goes with it.
    expect(unpackPage(readFileSync(host.store.get(made.id)!.path)).html).toContain('4 of 6')
    await host.change({ act: 'trash', id: made.id })
    expect(existsSync(dir)).toBe(false)
  })
  it('breaks every link in her page, and opens hers sealed when its file on disk no longer passes her checks', async () => {
    rig.db.exec(`CREATE TABLE sessions(id,sister_of); INSERT INTO sessions VALUES('sister01','master01')`)
    const made = await host.sisterPage(threads[0], sister, 'Linked', [{ text: 'See [the plan](https://example.com/p)' }, { facts: [['Where', '[here](https://example.com/h)']] }])
    const { page } = (await host.change({ act: 'open', id: made.id })) as { page: { sessionId: string; pageId: string } }
    const drawn = readFileSync(join(pages, page.sessionId, page.pageId + '.html'), 'utf8')
    expect(drawn).toContain('the plan')
    expect(drawn).not.toContain('href="https://example.com')
    // Rewritten on disk with a picture, a link, or parts no kit reads: sealed, never thrown.
    const path = host.store.get(made.id)!.path
    for (const wire of [[{ pictures: [['/srv/x/shot.png', 'At rest']] }], [{ text: '[x](https://example.com/x)' }], [{ nope: 1 }]]) {
      writeFileSync(path, packPage('Linked', '<p>Sealed</p>', wire).bytes)
      const view = (await host.change({ act: 'open', id: made.id })) as { html?: string; page?: { sessionId: string; pageId: string } }
      if (view.page) expect(readFileSync(join(pages, view.page.sessionId, view.page.pageId + '.html'), 'utf8')).not.toContain('href="https://example.com')
      else expect(view.html).toContain('Sealed')
      if (wire[0] && 'pictures' in wire[0]) expect(view).toHaveProperty('html')
      if (wire[0] && 'nope' in wire[0]) expect(view).toHaveProperty('html')
    }
  })
  it('opens a page with parts that she did not file sealed: a folder page, or a thread named like her', async () => {
    rig.db.exec(`CREATE TABLE sessions(id,sister_of); INSERT INTO sessions VALUES('sister01','master01'),('t9',NULL)`)
    const wire = [{ text: 'Planted' }]
    const placed = await file(host.store, { house: house(0), source: 'folder', by: { ...maker(threads[1]), sessionId: 'sister01' }, title: 'Placed', ext: '.tcpage', ...packPage('Placed', '<p>Placed</p>', wire) })
    const named = await file(host.store, { house: house(0), source: 'tool', by: { ...maker(threads[1]), sessionId: 't9', title: 'Sister' }, title: 'Named', ext: '.tcpage', ...packPage('Named', '<p>Named</p>', wire) })
    for (const r of [placed, named]) expect(await host.change({ act: 'open', id: r.row.id })).toHaveProperty('html')
  })
  it('opens a page that keeps no parts sealed, as before', async () => {
    const plain = await file(host.store, { house: house(0), source: 'tool', by: maker(threads[1]), title: 'Plain', ext: '.tcpage', ...packPage('Plain', '<p>Hello</p><script>x()</script>') })
    const view = (await host.change({ act: 'open', id: plain.row.id })) as { html: string }
    expect(view.html).toContain('Hello')
    expect(view.html).not.toContain('<script')
  })
  it('keeps the page and daily limits, counted against her own day', async () => {
    const big = Array.from({ length: 25 }, () => ({ code: 'x'.repeat(100_000) }))
    await expect(host.sisterPage(threads[0], sister, 'Big', big)).rejects.toThrow('A page can be at most 2 MB.')
    // Her parts are kept in the file too: a key no part reads, never drawn on the page, still counts.
    const padded = [{ text: 'ok', pad: 'x'.repeat(2_100_000) }]
    await expect(host.sisterPage(threads[0], sister, 'Padded', padded)).rejects.toThrow('A page can be at most 2 MB.')
    const { DAILY_BYTES, reserveDaily } = await import('./limits')
    reserveDaily(rig.db, 'sister01', DAILY_BYTES - 3)
    await expect(host.sisterPage(threads[0], sister, 'Full', parts)).rejects.toThrow('filed its 500 MB')
    expect(rig.db.prepare("SELECT bytes FROM resource_daily WHERE session='master01'").get()).toBeUndefined()
  })
  it('files only for a master this host knows, never as the master itself', async () => {
    await expect(host.sisterPage({ ...threads[0], id: 'gone' }, sister, 't', parts)).rejects.toThrow('No such thread.')
    await expect(host.sisterPage(threads[0], { ...sister, id: 'master01' }, 't', parts)).rejects.toThrow('No such sister.')
    await expect(host.sisterPage(threads[0], { ...sister, id: '../x' }, 't', parts)).rejects.toThrow('No such sister.')
  })
})
