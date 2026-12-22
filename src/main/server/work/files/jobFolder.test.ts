import { WORK_MODULES } from '../modules'
import { canvas } from '../canvas'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { WORK_SETTING_KEY, type WorkToolResult } from '@shared/work'
import type { StandInRequest } from '@shared/contract-work-home'
import { openDb, Store } from '../../db'
import { SessionRegistry } from '../../sessions'
import { startWork, type WorkPartDeps } from '../ctx'
import type { HomeRoute } from '../home'
import { standIns } from '../home/standIn'
import { mountStandInCalls } from '../home/calls'
import { outbox } from '../outbox'
import { outboxHostOf } from '../outbox/ctx'
import { files } from './index'
import { JOB_FILES, TAKE_JOB_FILES, jobFileLink } from './jobLink'
import { readWhole, saveFile } from './save'
import { clearAbandonedJobCopies, discardJobCopy, dropJobCopies } from './farCopy'
import { filesTools } from './tools'
import { pathNamed } from './named'
import type { ToolCtx } from '../modules'

let root: string
let kind: string
const peers = new Map<string, ReturnType<typeof jobFileLink>>()
function makeHost(id: string, route: HomeRoute) {
  const db = openDb(':memory:')
  const store = new Store(db)
  const dataDir = join(root, id)
  store.setSetting(WORK_SETTING_KEY, '{"enabled":true}')
  store.setSetting('workspace.root', dataDir)
  const registry = new SessionRegistry(store)
  const deps: WorkPartDeps = { db, store, registry, environmentId: id, dataDir, homeRoute: route, log: vi.fn(), whileOn() {} }
  const work = mountStandInCalls(startWork(deps, [canvas, outbox, files]), deps)
  const ctx = work.ctx
  ctx.lifeos.connected = () => true
  const link = jobFileLink(ctx, deps, (host, verb, ticket) => peers.get(host)!.receive(id, verb, ticket))
  peers.set(id, link)
  ctx.peer = function (this: ToolCtx, host) {
    return { call: (_module, verb, args) => {
      if (verb !== JOB_FILES) throw new Error('Bridge off')
      return link.start(this.scope, host, args)
    } }
  }
  return { db, store, registry, work, ctx, route, link, service: standIns(ctx) }
}

let box: ReturnType<typeof makeHost>, peer: typeof box
let folder: string, scope: ToolCtx
const call = async (name: string, args: Record<string, unknown> = {}, c = scope) => {
  const tool = filesTools.find(t => t.name === 'files_' + name)!
  const result = await tool.run(tool.input.parse(args), c)
  return { ...result, text: result.content.map(c => c.type === 'text' ? c.text : '').join(' ') }
}
const open = (path: string) => call('open', { place: 'job', path })
const held = () => outboxHostOf(peer.ctx)!.outbox
const change = async (r: WorkToolResult, text: string) => {
  const id = (r.structuredContent?.item as { id: string }).id
  const source = peer.ctx.canvas.get(id)!.source
  if (source.at !== 'file') throw new Error('Expected a working copy')
  const copy = source.path
  const old = await readWhole(copy, 1024)
  await saveFile({ roots: [peer.ctx.dataDir] }, copy, copy, Buffer.from(text), old.version)
  return copy
}

beforeEach(async () => {
  WORK_MODULES.push(files)
  root = mkdtempSync(join(tmpdir(), 'job-folder-'))
  kind = 'own'
  box = makeHost('box', { box: true, ownHost: () => true, ownedPeer: id => id === 'peer' && ['own', 'giver'].includes(kind), kind: () => 'own' })
  const request = async (_method: string, req: StandInRequest) =>
    box.service.receive(req, { kind: 'remote', audience: 'client', caps: ['admin'], keyId: 'owned', name: 'Peer' }, 'peer')
  const link = { id: 'box', connected: true, env: { name: 'Copy box' }, request: request as never }
  peer = makeHost('peer', { box: false, ownHost: () => true, link: () => link, name: () => 'Copy box' })
  const home = await box.work.createWorkspace({ sector: 'purdue', name: 'Purdue' }, { kind: 'local', caps: ['admin'] })
  folder = home.path
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'Schedule.txt'), 'first draft')
  const row = await peer.service.ensure({ sector: 'purdue' }, 'box')
  const session = await peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  scope = { ...peer.ctx, scope: peer.ctx.scopeOf(session.id)!, sessionId: session.id, signal: new AbortController().signal }
})
afterEach(async () => {
  for (const h of [box, peer]) {
    h.work.close()
    await h.registry.close()
    h.db.close()
  }
  peers.clear()
  WORK_MODULES.pop()
  rmSync(root, { recursive: true, force: true })
})

it('names a folded copy’s original local folder for this computer and keeps the home first', async () => {
  const { hostLabel } = await import('../../../hostLabel')
  const id = scope.scope.workspaceId!
  peer.db.prepare('INSERT INTO work_folded_jobs VALUES (?,?)').run(id, 'peer')
  const local = peer.store.listWorkspaces().find(w => w.id === id)!
  writeFileSync(join(local.path, 'Local.txt'), 'local only')
  expect((await call('places')).structuredContent?.places).toMatchObject([
    { place: 'job', host: 'box' }, { place: 'folder', name: hostLabel() }
  ])
  expect((await call('list', { place: 'folder' })).text).toContain('Local.txt')
  expect((await call('list', { place: 'job' })).text).not.toContain('Local.txt')
})

it('lists the home first, searches it and opens just the requested file, distinct from scratch', async () => {
  expect((await call('places')).structuredContent?.places).toMatchObject([
    { place: 'job', host: 'box' }, { place: 'folder', name: 'Thread scratch folder' }
  ])
  expect((await call('list', { place: 'job' })).text).toContain('Schedule.txt')
  expect((await call('list', { place: 'folder' })).text).not.toContain('Schedule.txt')
  expect((await call('search', { query: 'Schedule', place: 'job' })).text).toContain('Schedule.txt')
  expect((await open('Schedule.txt')).text).toContain('first draft')
})

it('a name another tool is given is not the scratch file while the home has one of that name, or cannot say', async () => {
  const local = join(peer.store.listWorkspaces().find(w => w.id === scope.scope.workspaceId)!.path, 'Schedule.txt')
  // Only the home has it: named, with the way to open it.
  await expect(pathNamed(scope, 'Schedule.txt')).rejects.toThrow(/in the job's folder on another computer:\n\{"place":"job","path":"Schedule.txt"\}\n.*files_open/)
  mkdirSync(join(local, '..'), { recursive: true })
  writeFileSync(local, 'scratch')
  await expect(pathNamed(scope, 'Schedule.txt')).rejects.toThrow(/^2 files are named "Schedule.txt"/)
  const mine = join(local, '..', 'Mine.txt')
  writeFileSync(mine, 'scratch')
  expect(await pathNamed(scope, 'Mine.txt')).toBe(mine)
  // An accent spelled the other way on the home's disk is the same name.
  writeFileSync(join(folder, 'Cafe\u0301.txt'), 'home')
  writeFileSync(join(local, '..', 'Caf\u00e9.txt'), 'scratch')
  await expect(pathNamed(scope, 'Caf\u00e9.txt')).rejects.toThrow(/"place":"job"/)
  peers.delete('box')
  await expect(pathNamed(scope, 'Mine.txt')).rejects.toThrow('is out of reach')
  expect(await pathNamed(scope, mine)).toBe(mine)
})

it('saves a change through the working copy and refuses overwriting a newer home edit', async () => {
  const disk = join(folder, 'Schedule.txt')
  const item = await open('Schedule.txt')
  expect(item.text).toContain('first draft')
  const copy = await change(item, 'updated')
  await vi.waitFor(() => expect(readFileSync(disk, 'utf8')).toBe('updated'))
  writeFileSync(disk, 'newer')
  await change(item, 'stale')
  await vi.waitFor(() => expect(peer.ctx.canvas.forSession(scope.sessionId)).toHaveLength(1))
  expect(readFileSync(disk, 'utf8')).toBe('newer')
  peer.ctx.canvas.close((item.structuredContent!.item as { id: string }).id)
  expect(readFileSync(copy, 'utf8')).toBe('stale')
  expect((await call('places')).text).toContain('Save again')
})

it('holds a shared edit for his press on the stand-in, including its version', async () => {
  mkdirSync(join(folder, 'OneDrive'))
  const disk = join(folder, 'OneDrive', 'Team.txt')
  writeFileSync(disk, 'before')
  await change(await open('OneDrive/Team.txt'), 'proposed')
  await vi.waitFor(() => expect(held().list({}).items, JSON.stringify(vi.mocked(peer.ctx.log).mock.calls)).toHaveLength(1))
  const item = held().list({}).items[0]!
  expect(item).toMatchObject({ state: 'held', pressOnly: true, sessionId: scope.sessionId })
  expect(readFileSync(disk, 'utf8')).toBe('before')
  expect((await held().send(item.ref)).state).toBe('sent')
  expect(readFileSync(disk, 'utf8')).toBe('proposed')
})

it('runs a rename at home with Undo, and keeps the operation private to that thread', async () => {
  const result = await call('move', { place: 'job', paths: ['Schedule.txt'], name: 'Timetable.txt' })
  expect(result.text).toContain('Timetable.txt')
  const undo = result.structuredContent!.undo as { op: string }
  expect(existsSync(join(folder, 'Timetable.txt'))).toBe(true)
  const other = await peer.registry.create({ threadType: 'chat', workspaceId: scope.scope.workspaceId }, { eager: false })
  expect((await call('undo', undo, { ...scope, sessionId: other.id, scope: peer.ctx.scopeOf(other.id)! })).isError).toBe(true)
  expect((await call('undo', undo)).isError).toBeFalsy()
  expect(existsSync(join(folder, 'Schedule.txt'))).toBe(true)
})

it('refuses a parent, absolute path, links into other places and cross-place writes', async () => {
  writeFileSync(join(root, 'outside.txt'), 'private material')
  symlinkSync(root, join(folder, 'link'))
  linkSync(join(root, 'outside.txt'), join(folder, 'hard.txt'))
  for (const path of ['hard.txt', '../outside.txt', join(root, 'outside.txt'), 'link/outside.txt', 'link\\outside.txt']) {
    const reply = await open(path)
    expect(reply.isError).toBe(true)
    expect(reply.text).not.toContain('private material')
  }
  expect((await call('copy', { place: 'job', paths: ['Schedule.txt'], to: { place: 'folder' } })).isError).toBe(true)
  expect((await call('move', { place: 'job', paths: ['Schedule.txt'], name: '../other.txt' })).isError).toBe(true)
})

it.each(['given', 'managed', 'unknown'])('refuses a %s computer even after a previous opening', async bad => {
  expect((await open('Schedule.txt')).text).toContain('first draft')
  kind = bad
  expect((await open('Schedule.txt')).isError).toBe(true)
})
it('rejects a window, a false sector, an unfenced caller and a removed home', async () => {
  await expect(box.link.receive('peer', JOB_FILES, { sector: 'purdue' })).rejects.toThrow()
  await expect(box.link.receive('peer', JOB_FILES, 'window')).rejects.toThrow()
  await expect(box.link.receive('peer', TAKE_JOB_FILES, 'window')).rejects.toThrow()
  await expect(peer.link.start({ ...scope.scope, sector: 'life' }, 'box', {})).rejects.toThrow()
  await expect(peer.link.start({ ...scope.scope, sessionId: 'window' }, 'box', {})).rejects.toThrow()
  const actual = peer.registry.get(scope.sessionId)!
  vi.spyOn(peer.registry, 'get').mockReturnValueOnce({ ...actual, scope: 'code' })
  expect((await open('Schedule.txt')).isError).toBe(true)
  box.db.exec("DELETE FROM work_job_homes WHERE sector='purdue'")
  expect((await open('Schedule.txt')).isError).toBe(true)
})
it('checks the pinned project job at ticket redemption and refuses an unlinked repo or reviewer', async () => {
  const row = peer.registry.listWorkspaces().find(w => w.id === scope.scope.workspaceId)!
  const actual = peer.registry.get(scope.sessionId)!
  const project = { ...actual, scope: 'code' as const, linkFrom: { by: 'thread' as const, host: 'peer', workspaceId: row.id, projectSector: row.sector! } }
  const get = vi.spyOn(peer.registry, 'get').mockReturnValue(project)
  const confirm = vi.spyOn(peer.registry.projectSites!, 'confirm').mockResolvedValue(row)
  expect((await call('list', { place: 'job' })).text).toContain('Schedule.txt')
  expect(confirm).toHaveBeenCalledWith(project)
  confirm.mockResolvedValueOnce(row).mockRejectedValueOnce(new Error('Revoked'))
  await expect(peer.link.start(scope.scope, 'box', { tool: 'describe' })).rejects.toThrow('Revoked')
  get.mockReturnValue({ ...project, agentType: 'reviewer' })
  await expect(peer.link.start(scope.scope, 'box', { tool: 'describe' })).rejects.toThrow()
})

it('keeps an unreachable home listed, names it and never answers from an old copy', async () => {
  expect((await open('Schedule.txt')).text).toContain('first draft')
  box.work.settings.set({ enabled: false })
  expect((await call('places')).text).toMatch(/unreachable[\s\S]*Retry/)
  const reply = await open('Schedule.txt')
  expect(reply.text).toContain('Copy box')
  expect(reply.text).not.toContain('first draft')
})

it('creates, copies, moves and trashes only inside the job folder', async () => {
  const make = await call('make', { place: 'job', path: '', name: 'Fall', kind: 'folder' })
  expect(make.isError, make.text).toBeFalsy()
  const copy = await call('copy', { place: 'job', paths: ['Schedule.txt'], to: { place: 'job', path: 'Fall' } })
  expect(copy.isError, copy.text).toBeFalsy()
  expect(readFileSync(join(folder, 'Fall/Schedule.txt'), 'utf8')).toBe('first draft')
  const trash = await call('trash', { place: 'job', paths: ['Schedule.txt'] })
  expect(trash.isError, trash.text).toBeFalsy()
  expect(existsSync(join(folder, 'Schedule.txt'))).toBe(false)
  const move = await call('move', { place: 'job', paths: ['Fall/Schedule.txt'], to: { place: 'job', path: '' } })
  expect(move.isError, move.text).toBeFalsy()
  expect(existsSync(join(folder, 'Schedule.txt'))).toBe(true)
})

it('holds a shared rename and rechecks the original when the owner presses', async () => {
  mkdirSync(join(folder, 'OneDrive'))
  const disk = join(folder, 'OneDrive/Team.txt')
  writeFileSync(disk, 'before')
  const result = await call('move', { place: 'job', paths: ['OneDrive/Team.txt'], name: 'New.txt' })
  expect(result.structuredContent?.held, result.text).toBeTruthy()
  const item = held().list({}).items[0]!
  expect(item.pressOnly).toBe(true)
  expect(existsSync(disk)).toBe(true)
  const sent = await held().send(item.ref)
  expect(sent.state, sent.error ?? '').toBe('sent')
  expect(readFileSync(join(folder, 'OneDrive/New.txt'), 'utf8')).toBe('before')
})

it('binds the editor to this open item, waits for a home save, then applies Undo from Results', async () => {
  const reply = await open('Schedule.txt')
  const itemId = (reply.structuredContent!.item as { id: string }).id
  const ref = peer.ctx.canvas.get(itemId)!.source
  const workspaceId = scope.scope.workspaceId!
  const read = { id: 'test', method: 'work.files.read', params: { itemId, workspaceId, ref, offset: 0, length: 1024 } } as const
  const owner = { kind: 'local' as const, caps: [] }
  const { filesHandle } = await import('./handle')
  await expect(filesHandle(read, peer.ctx, { kind: 'remote', caps: ['read'] })).rejects.toThrow('home')
  const got = await filesHandle(read, peer.ctx, owner) as { result: { version: string } }
  const add = vi.spyOn(scope.results, 'add')
  const write = { id: 'test', method: 'work.files.write', params: { workspaceId, ref, text: 'owner edit', version: got.result.version } } as const
  await expect(filesHandle(write, peer.ctx, { kind: 'remote', caps: ['operate'] })).rejects.toThrow('home')
  await filesHandle(write, peer.ctx, owner)
  expect(readFileSync(join(folder, 'Schedule.txt'), 'utf8')).toBe('owner edit')
  const args = add.mock.calls.at(-1)?.[0].undo?.args
  expect(args).toMatchObject({ op: expect.stringMatching(/^job:edit:/) })
  const undone = await call('undo', args as { op: string })
  expect(undone.isError, undone.text).toBeFalsy()
  expect(readFileSync(join(folder, 'Schedule.txt'), 'utf8')).toBe('first draft')
})

it('leaves a changed shared file alone when the old card is pressed', async () => {
  mkdirSync(join(folder, 'OneDrive'))
  const path = join(folder, 'OneDrive/Team.txt')
  writeFileSync(path, 'before')
  await change(await open('OneDrive/Team.txt'), 'proposed')
  await vi.waitFor(() => expect(held().list({}).items).toHaveLength(1))
  const item = held().list({}).items[0]!
  writeFileSync(path, 'updated elsewhere')
  expect((await held().send(item.ref)).state).not.toBe('sent')
  expect(readFileSync(path, 'utf8')).toBe('updated elsewhere')
})

it('opens a unique name on the home and asks for the exact path if two match', async () => {
  expect((await call('open', { name: 'Schedule.txt' })).text).toContain('first draft')
  mkdirSync(join(folder, 'other'))
  writeFileSync(join(folder, 'other', 'Schedule.txt'), 'second')
  expect((await call('open', { name: 'Schedule.txt' })).text).toContain('Several job files')
})

it('clears abandoned working copies on restart and drops live copies when the home is lost', async () => {
  const item = (await open('Schedule.txt')).structuredContent!.item as { id: string }
  const source = peer.ctx.canvas.get(item.id)!.source
  if (source.at !== 'file') throw new Error('Expected a working copy')
  const parent = join(peer.ctx.dataDir, 'work-job-open')
  expect(source.path.startsWith(parent)).toBe(true)
  const abandoned = mkdtempSync(join(parent, 'job-'))
  writeFileSync(join(abandoned, 'old.txt'), 'old')
  clearAbandonedJobCopies(peer.ctx)
  expect(existsSync(abandoned)).toBe(false)
  expect(existsSync(source.path)).toBe(true)
  box.work.settings.set({ enabled: false })
  expect((await call('places')).text).toContain('Retry')
  expect(existsSync(source.path)).toBe(false)
})

it('marks a missing home folder as unreachable even when the home itself answers', async () => {
  rmSync(folder, { recursive: true })
  expect((await call('places')).text).toMatch(/unreachable[\s\S]*Retry/)
})

it('relays between two own desktops through the box and honours a change to the map', async () => {
  const desk = makeHost('desk', { ...peer.route })
  try {
    const path = join(root, 'desk-job')
    mkdirSync(path)
    writeFileSync(join(path, 'Schedule.txt'), 'desktop home')
    await desk.registry.createWorkspace(path, 'Purdue', { kind: 'work', sector: 'purdue' })
    peer.db.exec("UPDATE workspaces SET home='desk' WHERE sector='purdue'")
    box.db.exec("UPDATE work_job_homes SET home='desk' WHERE sector='purdue'")
    box.route.ownedPeer = id => id === 'peer' || id === 'desk'
    expect((await open('Schedule.txt')).text).toContain('desktop home')
    box.route.ownedPeer = id => id === 'peer'
    expect((await open('Schedule.txt')).isError).toBe(true)
    box.route.ownedPeer = id => id === 'peer' || id === 'desk'
    box.db.exec("UPDATE work_job_homes SET home='box' WHERE sector='purdue'")
    expect((await open('Schedule.txt')).isError).toBe(true)
  } finally {
    desk.work.close()
    await desk.registry.close()
    desk.db.close()
  }
})

it('moves once when two presses arrive together and returns the receipt on a later retry', async () => {
  mkdirSync(join(folder, 'OneDrive'))
  mkdirSync(join(folder, 'OneDrive', 'done'))
  writeFileSync(join(folder, 'OneDrive', 'Team.txt'), 'one')
  const heldMove = await call('move', { place: 'job', paths: ['OneDrive/Team.txt'], to: { place: 'job', path: 'OneDrive/done' } })
  expect(heldMove.structuredContent?.held, heldMove.text).toBeTruthy()
  const row = box.db.prepare("SELECT id FROM work_job_file_changes WHERE kind='change'").get()!
  const { fileActKind } = await import('./tools')
  const act = vi.spyOn(fileActKind, 'execute')
  const press = () => peer.link.start(scope.scope, 'box', { tool: 'press', op: row.id })
  try {
    const [first, second] = await Promise.all([press(), press()])
    expect(first).toMatchObject({ result: { content: [{ text: expect.stringMatching(/Moved/i) }] } })
    expect(second).toEqual(first)
    expect(await press()).toEqual(first)
    expect(act).toHaveBeenCalledTimes(1)
    expect(box.db.prepare('SELECT id FROM work_job_file_changes WHERE id=?').get(row.id)).toBeFalsy()
    expect(readFileSync(join(folder, 'OneDrive', 'done', 'Team.txt'), 'utf8')).toBe('one')
  } finally { act.mockRestore() }
})

it('preserves an unsent canvas edit across disconnect, close and restart until Save again succeeds', async () => {
  const { filesHandle } = await import('./handle')
  const reply = await open('Schedule.txt')
  const itemId = (reply.structuredContent!.item as { id: string }).id
  const ref = peer.ctx.canvas.get(itemId)!.source
  if (ref.at !== 'file') throw new Error('Expected a working copy')
  const workspaceId = scope.scope.workspaceId!
  const owner = { kind: 'local' as const, caps: [] }
  const version = (await readWhole(ref.path, 1024)).version
  box.work.settings.set({ enabled: false })
  const write = { id: 'x', method: 'work.files.write', params: { workspaceId, ref, text: 'keep my edits', version } } as const
  await expect(filesHandle(write, peer.ctx, owner)).rejects.toThrow('Not saved to Copy box')
  peer.ctx.canvas.close(itemId)
  dropJobCopies(peer.ctx)
  clearAbandonedJobCopies(peer.ctx)
  const places = await call('places')
  expect(places.text).toContain('Not saved to Copy box')
  expect(places.text).toContain('Save again')
  expect(places.text).not.toContain('keep my edits')
  expect(readFileSync(ref.path, 'utf8')).toBe('keep my edits')
  expect(readFileSync(join(folder, 'Schedule.txt'), 'utf8')).toBe('first draft')
  const retry = { place: 'job', saveAgain: itemId }
  expect((await call('open', retry)).isError).toBe(true)
  expect(readFileSync(ref.path, 'utf8')).toBe('keep my edits')
  box.work.settings.set({ enabled: true })
  const saved = await call('open', retry)
  expect(saved.isError, saved.text).toBeFalsy()
  expect(readFileSync(join(folder, 'Schedule.txt'), 'utf8')).toBe('keep my edits')
  expect(existsSync(ref.path)).toBe(false)
  expect((await call('places')).text).not.toContain('Save again')
})

it('keeps a conflicting edit private and only lets the owner discard it', async () => {
  const reply = await open('Schedule.txt')
  const itemId = (reply.structuredContent!.item as { id: string }).id
  const workspaceId = scope.scope.workspaceId!
  writeFileSync(join(folder, 'Schedule.txt'), 'edited on the home')
  const path = await change(reply, 'my other version')
  await vi.waitFor(() => expect(vi.mocked(peer.ctx.log).mock.calls.join()).toContain('Not saved to'))
  dropJobCopies(peer.ctx)
  expect((await call('open', { place: 'job', saveAgain: itemId })).isError).toBe(true)
  expect(readFileSync(join(folder, 'Schedule.txt'), 'utf8')).toBe('edited on the home')
  expect(() => discardJobCopy(peer.ctx, workspaceId, itemId, { kind: 'model', sessionId: scope.sessionId, caps: [] })).toThrow()
  expect(() => discardJobCopy(peer.ctx, workspaceId, itemId, { kind: 'remote', caps: ['admin'] })).toThrow()
  expect(readFileSync(path, 'utf8')).toBe('my other version')
  const { filesHandle } = await import('./handle')
  await filesHandle({ id: 'x', method: 'work.files.tabClose', params: { workspaceId, tabId: 'job:' + itemId, discard: true } },
    peer.ctx, { kind: 'local', caps: [] })
  expect(existsSync(path)).toBe(false)
  expect((await call('places')).text).not.toContain('Save again')
})

it('evicts only Undo, preserving every waiting proposal even on a second save to the same file', async () => {
  const { journal, historyBytes } = await import('./jobHistory')
  const history = journal(scope, 9)
  const other = journal({ ...scope, sessionId: 'another-thread' }, 9)
  const first = (await history.stage(Buffer.from('one'))).publish('edit', 'Draft', 'v1')
  const undo = (await other.stage(Buffer.from('old'))).publish('undo', 'Notes', 'v1')
  const second = (await history.stage(Buffer.from('second'))).publish('edit', 'Draft', 'v1')
  expect(() => other.get(undo)).toThrow()
  await expect(other.stage(Buffer.from('x'))).rejects.toThrow('waiting for approval')
  expect((await historyBytes(scope, first, history.get(first))).toString()).toBe('one')
  expect((await historyBytes(scope, second, history.get(second))).toString()).toBe('second')
  history.drop(first)
  const staging = history.stage(Buffer.from('new'))
  await expect(other.stage(Buffer.from('x'))).rejects.toThrow('still saving')
  const saved = await staging
  saved.cancel()
  const next = (await other.stage(Buffer.from('new'))).publish('undo', 'Notes', 'v2')
  expect(other.get(next).kind).toBe('undo')
})

it('keeps only the latest Undo bytes for each file and thread and evicts oldest first within this job', async () => {
  const { journal, historyBytes, JOB_HISTORY_BYTES } = await import('./jobHistory')
  expect(JOB_HISTORY_BYTES).toBe(512 * 1024 * 1024)
  const db = peer.db
  const history = journal(scope, 9)
  const other = journal({ ...scope, sessionId: 'another-thread' }, 9)
  const file = (id: string) => join(peer.ctx.dataDir, 'work-job-history', id)
  const put = async (name: string, bytes: string, j = history) =>
    (await j.stage(Buffer.from(bytes))).publish('undo', name, 'v1')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
  try {
    const first = await put('Draft', 'aaa')
    const second = await put('Draft', 'bbb', other)
    const newest = (await history.stage(Buffer.from('ccc'))).publish('undo', 'Draft', 'v2')
    expect(existsSync(file(first))).toBe(false)
    expect(existsSync(file(second))).toBe(true)
    expect(() => history.get(second)).toThrow()
    expect((await historyBytes(scope, newest, history.get(newest))).toString()).toBe('ccc')
    const last = await put('Another', 'ddd')
    expect(existsSync(file(second))).toBe(true)
    const extra = await put('Next', 'ee')
    expect(existsSync(file(second))).toBe(false)
    expect(() => other.get(second)).toThrow()
    for (const id of [newest, last, extra]) expect(existsSync(file(id))).toBe(true)
    expect(db.prepare('PRAGMA table_info(work_job_file_changes)').all().map(c => c.type)).not.toContain('BLOB')
    await expect(history.stage(Buffer.alloc(10))).rejects.toThrow('limit')
    expect(readFileSync(file(newest), 'utf8')).toBe('ccc')
    clock.mockReturnValue(Date.now() + 31 * 86400_000)
    journal(scope)
    expect(existsSync(file(newest))).toBe(false)
    expect(() => history.get(last)).toThrow()
  } finally { clock.mockRestore() }
})

it('keeps the history limit separate for each job and rejects changed proposal bytes', async () => {
  const { journal, historyBytes, sweepHistory } = await import('./jobHistory')
  const first = journal(scope, 4)
  mkdirSync(join(root, 'second-job'))
  const row = await peer.registry.createWorkspace(join(root, 'second-job'), 'Life', { kind: 'work', sector: 'life' })
  const second = journal({ ...scope, scope: { ...scope.scope, workspaceId: row.id } }, 4)
  const original = (await first.stage(Buffer.from('mine'))).publish('edit', 'Draft', 'v1')
  const other = (await second.stage(Buffer.from('more'))).publish('edit', 'Draft', 'v1')
  expect((await historyBytes(scope, original, first.get(original))).toString()).toBe('mine')
  writeFileSync(join(scope.dataDir, 'work-job-history', original), 'oops')
  await expect(historyBytes(scope, original, first.get(original))).rejects.toThrow()
  peer.db.prepare('DELETE FROM work_job_file_changes WHERE id=?').run(other)
  sweepHistory(scope)
  expect(existsSync(join(scope.dataDir, 'work-job-history', other))).toBe(false)
  expect(existsSync(join(scope.dataDir, 'work-job-history', original))).toBe(true)
})

it.each(['archive', 'delete'])('drops an open copy on thread %s', async how => {
  const reply = await open('Schedule.txt')
  const itemId = (reply.structuredContent!.item as { id: string }).id
  const ref = peer.ctx.canvas.get(itemId)!.source
  if (ref.at !== 'file') throw new Error('Expected a working copy')
  expect(existsSync(ref.path)).toBe(true)
  if (how === 'archive') await peer.registry.setArchived(scope.sessionId, true)
  else await peer.registry.delete(scope.sessionId)
  expect(existsSync(ref.path)).toBe(false)
  expect((await open('Schedule.txt')).isError).toBe(true)
})

it('rejects a returned file replaced with a link before the save is acknowledged', async () => {
  const { onFileSaved } = await import('./save')
  const disk = join(folder, 'Schedule.txt')
  const outside = join(root, 'outside.txt')
  writeFileSync(outside, 'elsewhere')
  const item = await open('Schedule.txt')
  const off = onFileSaved(path => {
    if (path === disk) {
      rmSync(path)
      symlinkSync(outside, path)
    }
  })
  try {
    const copy = await change(item, 'save now')
    await vi.waitFor(() => expect(vi.mocked(peer.ctx.log).mock.calls.join()).toContain('Not saved to'))
    expect(readFileSync(copy, 'utf8')).toBe('save now')
    expect(readFileSync(outside, 'utf8')).toBe('elsewhere')
    expect((await call('places')).text).toContain('Save again')
  } finally { off() }
})

it('refuses a name whose native spelling differs from the requested component', async () => {
  const { realpathSync } = await import('node:fs')
  const { jobPath } = await import('./jobFolder')
  const native = realpathSync.native
  const real = vi.spyOn(realpathSync, 'native').mockImplementation(((path: string) =>
    path.endsWith('Schedule.txt') ? join(folder, 'SCHEDULE.txt') : native(path)) as typeof native)
  try {
    expect(() => jobPath(folder, 'Schedule.txt')).toThrow('inside this job')
  } finally { real.mockRestore() }
})

it('lets the local window retry an unsent edit and keeps another thread from doing so', async () => {
  const { filesHandle } = await import('./handle')
  const reply = await open('Schedule.txt')
  const id = (reply.structuredContent!.item as { id: string }).id
  const workspaceId = scope.scope.workspaceId!
  const sibling = await peer.registry.create({ threadType: 'chat', workspaceId }, { eager: false })
  const other = { ...scope, scope: peer.ctx.scopeOf(sibling.id)!, sessionId: sibling.id }
  box.work.settings.set({ enabled: false })
  const draft = await change(reply, 'recover this one')
  await vi.waitFor(() => expect(vi.mocked(peer.ctx.log).mock.calls.join()).toContain('Not saved to'))
  box.work.settings.set({ enabled: true })
  expect((await call('places', {}, other)).text).not.toContain('Save again')
  expect((await call('open', { place: 'job', saveAgain: id }, other)).isError).toBe(true)
  const req = { id: 'retry', method: 'work.files.copyBack', params: { workspaceId, tabId: 'job:' + id } } as const
  await expect(filesHandle(req, peer.ctx, { kind: 'remote', caps: ['operate'] })).rejects.toThrow()
  expect(readFileSync(draft, 'utf8')).toBe('recover this one')
  await filesHandle(req, peer.ctx, { kind: 'local', caps: [] })
  expect(readFileSync(join(folder, 'Schedule.txt'), 'utf8')).toBe('recover this one')
  expect(existsSync(draft)).toBe(false)
})
