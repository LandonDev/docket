import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PictureOps, type PictureOp, type PictureSetDoc } from '@shared/contract-resources-pictures'
import { ResourceCall } from '@shared/contract-resources-made'
import { ClientRequestSchema } from '@shared/contract'
import { requiredCapability } from '@shared/capabilities'
import { noLooks, type ThreadLooks } from '@shared/looks'
import type { SessionMeta } from '@shared/events'
import { makeRig, type Rig, WS } from '../files/testkit'
import { closeFilesState } from '../files/handle'
import { readMediaRange, resetMediaTokens, serveFileAsset, serveMedia } from '../../media'
import { houseOf } from './house'
import { ResourceHost } from './host'
import { packPictures } from './pageFile'
import { threadMap } from './filing'
import * as handles from './file'
import { applyOps, packSet, pictureSize, readSet, type Who } from './pictures'

// Picture sets (`.tcpics`): the file, its ops, the window's requests behind the asset scheme, and pictures_edit.

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (real) => {
  const os = await real<typeof import('node:os')>()
  return { ...os, homedir: () => home.dir || os.homedir() }
})

let rig: Rig, host: ResourceHost, threads: SessionMeta[], looks: ThreadLooks
const png = (w = 1, h = 1, tail = 0) => {
  const b = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return Buffer.concat([b, Buffer.alloc(tail)])
}
const data = (b: Buffer) => b.toString('base64')
function thread(id: string, over: Partial<SessionMeta> = {}) {
  return { id, title: id, workspaceId: WS, cwd: rig.folder, masterId: null, projectId: null, parentId: null, provider: 'claude', model: 'm', reasoning: 'high', ...over } as SessionMeta
}
function write(path: string, bytes: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)
  return path
}
const house = (i = 1) => houseOf(rig.ctx, threads[i], threadMap(host.inputs))
const tokenOf = (src: string) => /file\/([a-f0-9]{32})\//.exec(src)![1]
const fetch = (src: string) => serveFileAsset(new Request(src.replace(/\?.*$/, '')))
beforeEach(() => {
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
  looks = noLooks('child')
  host = new ResourceHost(rig.ctx, {
    sessions: () => threads,
    looks: (id) => (id === 'child' ? looks : noLooks(id)),
    attachments: (id) => [join(rig.base, 'attachments', id)],
    pagesRoot: () => join(rig.base, 'pages'),
    pageTitles: async () => new Map(),
    today: async () => [],
    ownFile: async (id, path) => path.startsWith(threads.find((s) => s.id === id)!.cwd + '/'),
    work: async () => rig.ctx
  })
  resetMediaTokens()
})
afterEach(() => {
  host.watch.close()
  closeFilesState(rig.db)
  rig.close()
})

const empty: PictureSetDoc = { format: 2, title: 'Set', layout: 'one', pictures: [], notes: [], rev: 0 }
const bytesWho: Who = { by: 'you', add: async (op) => Buffer.from(op.data!, 'base64') }
const ops = (list: unknown[]) => PictureOps.parse(list) as PictureOp[]

it('applies an edit as one change: a rev once, notes on a spot, answers and done', async () => {
  const one = await applyOps(empty, ops([{ op: 'add', data: data(png(4, 3)), label: 'Home' }, { op: 'add', data: data(png(2, 2, 1)) }]), bytesWho, 5)
  expect(one.doc.rev).toBe(1)
  expect(one.doc.pictures).toMatchObject([{ label: 'Home', w: 4, h: 3, by: 'you', at: 5 }, { w: 2, h: 2 }])
  expect(Object.keys(one.added)).toHaveLength(2)
  const [a, b] = one.doc.pictures.map((p) => p.id)
  const two = await applyOps(
    one.doc,
    ops([
      { op: 'note', picture: a, x: 0.25, y: 1, text: 'Move this up' },
      { op: 'caption', picture: b, caption: 'After' },
      { op: 'layout', layout: 'pair' }
    ]),
    { ...bytesWho, by: 'child' }
  )
  expect(two.doc).toMatchObject({ rev: 2, layout: 'pair', notes: [{ picture: a, x: 0.25, y: 1, by: 'child', rev: 2, answers: [] }] })
  expect(two.doc.pictures[1].caption).toBe('After')
  const note = two.doc.notes[0].id
  const three = await applyOps(two.doc, ops([{ op: 'answer', note, text: 'Done' }, { op: 'done', note, done: true }]), bytesWho)
  expect(three.doc.notes[0]).toMatchObject({ rev: 3, done: true, answers: [{ text: 'Done', by: 'you' }] })
  expect(two.doc.notes[0].answers).toEqual([])
  expect(PictureOps.safeParse([{ op: 'note', picture: a, x: 1.5, y: 0, text: 'x' }]).success).toBe(false)
  expect(PictureOps.safeParse([{ op: 'layout', layout: 'one', extra: 1 }]).success).toBe(false)
})

it('refuses the whole edit when a picture or note is gone, orders named ones first and drops a removed picture with its notes', async () => {
  const one = await applyOps(empty, ops([1, 2, 3].map((n) => ({ op: 'add', data: data(png(n, n)) }))), bytesWho)
  const [a, b, c] = one.doc.pictures.map((p) => p.id)
  const noted = (await applyOps(one.doc, ops([{ op: 'note', picture: b, x: 0, y: 0, text: 'Here' }]), bytesWho)).doc
  await expect(applyOps(noted, ops([{ op: 'layout', layout: 'walk' }, { op: 'caption', picture: 'gone', label: 'x' }]), bytesWho)).rejects.toThrow(
    'no longer in this set'
  )
  await expect(applyOps(noted, ops([{ op: 'answer', note: 'gone', text: 'x' }]), bytesWho)).rejects.toThrow('no longer in this set')
  expect(noted.layout).toBe('one')
  const ordered = (await applyOps(noted, ops([{ op: 'order', pictures: [c, a] }]), bytesWho)).doc
  expect(ordered.pictures.map((p) => p.id)).toEqual([c, a, b])
  const removed = (await applyOps(ordered, ops([{ op: 'remove', picture: b }]), bytesWho)).doc
  expect(removed.pictures.map((p) => p.id)).toEqual([c, a])
  expect(removed.notes).toEqual([])
  const zip = unzipSync(packSet(removed, { ...one.added }).bytes)
  expect(Object.keys(zip).filter((k) => k.startsWith('pictures/'))).toHaveLength(2)
})

it('keeps no words for a private set and reads an R2 set with its caption as the label', () => {
  const r2 = packPictures('Old', 'child', [{ id: 'a', caption: 'Look', note: 'Why', at: 1, w: 10.5, h: 4, data: png() }], [{ round: 1, text: 'not a spot' }])
  const { doc } = readSet(r2.bytes)
  expect(doc).toMatchObject({ format: 2, rev: 1, notes: [], pictures: [{ id: 'a', label: 'Look', caption: 'Why', w: 10.5 }] })
  expect(doc.private).toBeUndefined()
  const { entries } = readSet(r2.bytes)
  expect(packSet({ ...doc, private: true }, entries).words).toBe('')
  expect(strFromU8(unzipSync(packSet({ ...doc, private: true }, entries).bytes)['preview.md'])).toBe('')
  expect(packSet(doc, entries).words).toContain('Look')
  expect(pictureSize(png(640, 480))).toEqual({ w: 640, h: 480 })
})

it('makes his set, serves its pictures only by token and re-fences them at every fetch', async () => {
  const { id } = await host.newPictures({ workspace: WS }, 'Screens', ops([{ op: 'add', data: data(png(8, 6)), caption: 'First' }]))
  const r = host.store.get(id)!
  expect(r.path.startsWith(house(2).folder + '/')).toBe(true)
  expect(r.row).toMatchObject({ kind: 'looks', by: { sessionId: 'you' }, count: { n: 1, noun: 'picture' } })
  const view = await host.pictures(id)
  const src = view.pictures[0].src
  expect(src).toMatch(/^tempcode-asset:\/\/file\/[a-f0-9]{32}\/[\w-]+\.png/)
  expect(src).not.toContain(rig.folder)
  const res = await fetch(src)
  expect(res.status).toBe(200)
  expect(Buffer.from(await res.arrayBuffer()).equals(png(8, 6))).toBe(true)
  expect((await readMediaRange(tokenOf(src), 4, 4))!.size).toBe(png(8, 6).length)
  expect(serveMedia(new Request(src)).status).toBe(404)
  await expect(host.editPictures(id, ops([{ op: 'add', path: join(rig.folder, 'x.png') }]))).rejects.toThrow('this computer')
  // a link in place of the set, a set moved aside, and a set in Trash serve nothing
  const aside = r.path + '.moved'
  renameSync(r.path, aside)
  symlinkSync(aside, r.path)
  expect((await fetch(src)).status).toBe(404)
  expect(await readMediaRange(tokenOf(src), 0, 4)).toBeNull()
})

// R2's rule: a filed resource is replaced only on Linux, where the write goes through the held folder.
const linux = it.runIf(process.platform === 'linux')
linux('saves his and a thread’s edits, tells the watchers, and charges the thread for what it adds', async () => {
  const { id } = await host.newPictures({ master: 'master01' }, 'Review', ops([{ op: 'add', data: data(png()) }]))
  const changes: [string, number][] = []
  const off = host.onPictures((i, rev) => changes.push([i, rev]))
  const first = (await host.pictures(id)).pictures[0]
  const view = await host.editPictures(id, ops([{ op: 'note', picture: first.id, x: 0.5, y: 0.5, text: 'Tighten' }]))
  expect(view).toMatchObject({ rev: 2, notes: [{ text: 'Tighten', by: 'you' }] })
  const shot = write(join(rig.folder, 'shots', 'b.png'), png(3, 3))
  const call = (s: SessionMeta, list: unknown[]) => host.tool(s, ResourceCall.parse({ tool: 'pictures_edit', args: { set: id, ops: list } }))
  const outline = (await call(threads[1], [{ op: 'add', path: shot, label: 'Fixed' }, { op: 'answer', note: view.notes[0].id, text: 'Done' }])) as {
    rev: number
    pictures: { id: string; label?: string }[]
  }
  expect(outline).toMatchObject({ rev: 3, pictures: [{ id: first.id }, { label: 'Fixed' }] })
  expect(JSON.stringify(outline)).not.toContain('src')
  expect((await host.pictures(id)).names).toEqual({ child: 'child' })
  expect(Number(rig.db.prepare("SELECT bytes FROM resource_daily WHERE session='child'").get()?.bytes)).toBe(png(3, 3).length)
  expect(await host.tool(threads[1], { tool: 'resource_read', args: { id } })).toMatchObject({ rev: 3, notes: [{ text: 'Tighten', answers: [{ text: 'Done' }] }] })
  expect(changes).toEqual([
    [id, 2],
    [id, 3]
  ])
  off()
  const words = rig.db.prepare('SELECT words FROM resource_words WHERE id=?').get(id)
  expect(String(words?.words)).toContain('Tighten')
})

it('keeps a thread to its own house and paths, and checks sizes before it reads a byte', async () => {
  const { id } = await host.newPictures({ master: 'master01' }, 'Review', ops([{ op: 'add', data: data(png()) }]))
  const call = (s: SessionMeta, list: unknown[]) => host.tool(s, ResourceCall.parse({ tool: 'pictures_edit', args: { set: id, ops: list } }))
  await expect(call(threads[1], [{ op: 'add', data: data(png()) }])).rejects.toThrow('by its path')
  await expect(call(threads[1], [{ op: 'add', path: write(join(rig.otherFolder, 'c.png'), png()) }])).rejects.toThrow('reach')
  mkdirSync(join(rig.folder, 'shots'), { recursive: true })
  symlinkSync(write(join(rig.otherFolder, 'd.png'), png()), join(rig.folder, 'shots', 'link.png'))
  await expect(call(threads[1], [{ op: 'add', path: join(rig.folder, 'shots', 'link.png') }])).rejects.toThrow('reach')
  const big = write(join(rig.folder, 'shots', 'big.png'), png())
  truncateSync(big, 21 * 1024 * 1024)
  const read = vi.spyOn(handles, 'streamBytes')
  await expect(call(threads[1], [{ op: 'add', path: big }])).rejects.toThrow('too large')
  expect(read).not.toHaveBeenCalled()
  expect(rig.db.prepare("SELECT bytes FROM resource_daily WHERE session='child'").get()).toBeUndefined()
  await expect(call(threads[2], [{ op: 'layout', layout: 'walk' }])).rejects.toThrow('moved')
})

// Off Linux only: forcing the platform on Linux trips other darwin-only path checks before the write.
it.skipIf(process.platform === 'linux')('refuses to replace a set off Linux and leaves the file as it was', async () => {
  const { id } = await host.newPictures({ workspace: WS }, 'Kept', ops([{ op: 'add', data: data(png()) }]))
  const path = host.store.get(id)!.path
  const before = readFileSync(path)
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  try {
    Object.defineProperty(process, 'platform', { ...original, value: 'darwin' })
    await expect(host.editPictures(id, ops([{ op: 'layout', layout: 'walk' }]))).rejects.toThrow('safely replace')
  } finally {
    Object.defineProperty(process, 'platform', original)
  }
  expect(readFileSync(path).equals(before)).toBe(true)
  expect((await host.pictures(id)).rev).toBe(1)
})

it('holds a set to 100 MB, counted before it is packed', () => {
  const big = new Uint8Array(51 * 1024 * 1024)
  big.set(png(), 0)
  const doc = { ...empty, pictures: [1, 2].map((n) => ({ id: 'p' + n, entry: 'pictures/x.png', by: 'you', at: n })) }
  expect(() => packSet(doc, { 'pictures/x.png': big })).toThrow('100 MB')
})

linux('adds newly pinned looks to a looks set without undoing his edits', async () => {
  const look = (id: string, at: number) => ({ id, title: 'Look ' + id, note: '', round: 1, at, picture: write(join(rig.base, 'attachments', 'child', 'looks', id + '.png'), png(at, 1)) })
  looks.looks.push(look('a', 100))
  await host.looks('child', undefined, true)
  const id = 'looks:child'
  await host.editPictures(id, ops([{ op: 'caption', picture: 'a', caption: 'Keep this' }]))
  looks.looks.push(look('b', 200))
  await host.looks('child', undefined, true)
  const view = await host.pictures(id)
  expect(view.pictures).toMatchObject([{ id: 'a', label: 'Look a', caption: 'Keep this' }, { id: 'b', label: 'Look b' }])
  await host.looks('child', undefined, true)
  expect((await host.pictures(id)).rev).toBe(view.rev)
  expect(JSON.parse(strFromU8(unzipSync(new Uint8Array(readFileSync(host.store.get(id)!.path)))['set.json'])).format).toBe(2)
})

linux('takes a proof picture only into a private set of the thread that made it', async () => {
  home.dir = join(rig.base, 'home')
  const repo = threads[5]
  const proof = (name: string) => write(join(home.dir, '.one-docket-proof', 'repo', name), png(2, 2, name.length))
  const checkout = houseOf(rig.ctx, repo, threadMap(host.inputs), true)
  execFileSync('git', ['init', '-q', checkout.root])
  write(join(checkout.root, '.gitignore'), '.temp-code/\n')
  const call = (args: unknown) => host.tool(repo, ResourceCall.parse(args))
  const open = (await call({ tool: 'resource_file', args: { path: write(join(repo.cwd, 'open.png'), png()) } })) as { id: string }
  const shut = (await call({ tool: 'resource_file', args: { path: proof('a.png') } })) as { id: string }
  expect(host.store.get(shut.id)!.row.private).toBe(true)
  await expect(call({ tool: 'pictures_edit', args: { set: open.id, ops: [{ op: 'add', path: proof('b.png') }] } })).rejects.toThrow('private set')
  const outline = (await call({ tool: 'pictures_edit', args: { set: shut.id, ops: [{ op: 'add', path: proof('c.png'), caption: 'Still private' }] } })) as {
    pictures: unknown[]
  }
  expect(outline.pictures).toHaveLength(2)
  expect(host.store.get(shut.id)!.row.private).toBe(true)
  expect(String(rig.db.prepare('SELECT words FROM resource_words WHERE id=?').get(shut.id)?.words ?? '')).not.toContain('Still private')
  home.dir = ''
})

it('stops serving a set’s pictures once it is in Trash', async () => {
  const { id } = await host.newPictures({ workspace: WS }, 'Gone', ops([{ op: 'add', data: data(png()) }]))
  const src = (await host.pictures(id)).pictures[0].src
  expect((await fetch(src)).status).toBe(200)
  await host.change({ act: 'trash', id })
  expect((await fetch(src)).status).toBe(404)
  await expect(host.pictures(id)).rejects.toThrow()
})

it('takes the window’s requests by id only, and asks approve to change a set', () => {
  const parse = (method: string, params: unknown) => ClientRequestSchema.safeParse({ id: '1', method, params }).success
  expect(parse('resources.pictures.get', { id: 'r_abc', watch: true })).toBe(true)
  expect(parse('resources.pictures.get', { path: '/etc/passwd' })).toBe(false)
  expect(parse('resources.pictures.edit', { id: 'r_abc', ops: [{ op: 'add', data: 'AA==', label: 'x' }] })).toBe(true)
  expect(parse('resources.pictures.edit', { id: 'r_abc', ops: [] })).toBe(false)
  expect(parse('resources.pictures.new', { scope: { workspace: WS }, title: ' ', ops: [{ op: 'layout', layout: 'one' }] })).toBe(false)
  expect(requiredCapability({ method: 'resources.pictures.get' })).toBe('read')
  expect(requiredCapability({ method: 'resources.pictures.edit' })).toBe('approve')
  expect(requiredCapability({ method: 'resources.pictures.new' })).toBe('approve')
})
