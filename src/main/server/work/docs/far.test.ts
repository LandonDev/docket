import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fileDocName } from 'work-kit/collab-server'
import { WORK_SETTING_KEY, type WorkToolResult } from '@shared/work'
import type { StandInRequest } from '@shared/contract-work-home'
import { openDb, Store } from '../../db'
import { SessionRegistry } from '../../sessions'
import { canvas } from '../canvas'
import { startWork, type WorkPartDeps } from '../ctx'
import { homeToo, jobCopyTiming, jobDocStored, sendWaitingCopies } from '../files/farCopy'
import { files } from '../files'
import { JOB_DOCS, JOB_FILES, jobFileLink, TAKE_JOB_FILES } from '../files/jobLink'
import { blankOf } from '../files/make'
import { fileWritten } from '../files/save'
import type { HomeRoute } from '../home'
import { mountStandInCalls } from '../home/calls'
import { standIns } from '../home/standIn'
import { WORK_MODULES, type ToolCtx } from '../modules'
import { lifeosHostOf } from '../lifeos/ctx'
import { outbox } from '../outbox'
import { outboxHostOf } from '../outbox/ctx'
import { startFakeConvex, type FakeConvex } from '../service/fakeConvex'
import { startWorkService, type RunningService } from '../service/serve'
import { servicePaths } from '../service/config'
import type { LifeosServer } from '../service/wire'
import { readEntry, readZip } from '../sheets/patch/zip'
import { docs } from './index'
import * as guestStore from '../guests/store'
import { modeOf, setMode } from './state'

/*
 * A job's documents from another of his computers: two hosts, the box that holds the job and serves LifeOS's
 * documents and a desktop beside it, each with its own Work service in process, over the real job link.
 */

const SECRET = 'f'.repeat(43)
const peers = new Map<string, ReturnType<typeof jobFileLink>>()
let root: string
let convex: FakeConvex
let services: RunningService[]
let kind: string
/** What the link does to a document's call: carries it, drops it before it is taken, or loses the answer. */
let link: 'up' | 'down' | 'lost' | 'lost save'

function post(socketPath: string, path: string, body: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString() || '{}') as { error?: string }
        if ((res.statusCode ?? 500) >= 400) reject(new Error(parsed.error ?? `HTTP ${res.statusCode}`))
        else resolve(parsed)
      })
    })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}

// LifeOS as either computer reaches it: one account, one store.
const owner = {
  query: async (fn: string, args: { id?: string }) => (fn === 'docs:get' ? (convex.docs.get(args.id ?? '') ?? null) : fn === 'projects:list' ? [{ _id: 'p1', name: 'Fall' }] : []),
  mutation: async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'docs:create') {
      const id = `kd${convex.docs.size + 1}`
      convex.docs.set(id, { _id: id, sector: 'purdue', seq: 0, title: String(args.title), shared: false, markdown: '', plain: '' } as never)
      return id
    }
    if (fn === 'docs:remove') convex.docs.delete(String(args.id))
    return null
  }
}

async function makeHost(id: string, route: HomeRoute, lifeos: LifeosServer) {
  const db = openDb(':memory:')
  const store = new Store(db)
  const dataDir = join(root, id)
  mkdirSync(dataDir, { recursive: true })
  store.setSetting(WORK_SETTING_KEY, '{"enabled":true}')
  store.setSetting('workspace.root', dataDir)
  const registry = new SessionRegistry(store)
  const deps: WorkPartDeps = { db, store, registry, environmentId: id, dataDir, homeRoute: route, log: vi.fn(), whileOn() {} }
  const work = mountStandInCalls(startWork(deps, [canvas, outbox, files, docs]), deps)
  const ctx = work.ctx
  const config = { port: 0, socketPath: servicePaths(dataDir).socketPath, secret: SECRET, dataDir: join(dataDir, 'work-service'), hostedDir: join(dataDir, 'hosted'), host: id, lifeos: { ...lifeos, url: convex.url }, trusted: [], links: [] }
  services.push(await startWorkService(config, { jwt: async () => 'owner-jwt', storeMs: 20, log: () => {}, fileStored: ({ path }) => fileWritten(path) }))
  ctx.service.internal = (path, body) => post(config.socketPath, path, body)
  ctx.service.lifeosServer = () => lifeos
  ctx.lifeos.connected = () => true
  ctx.lifeos.owner = (() => owner) as never
  const folders = jobFileLink(ctx, deps, async (host, verb, ticket) => {
    if (link === 'down' && verb !== TAKE_JOB_FILES) throw new Error('the link is down')
    const answer = await peers.get(host)!.receive(id, verb, ticket)
    if ((link === 'lost' && verb === JOB_DOCS) || (link === 'lost save' && verb === JOB_FILES)) throw new Error('no answer in time')
    return answer
  })
  peers.set(id, folders)
  ctx.peer = function (this: ToolCtx, host) {
    return { call: async (_module, verb, args) => (verb === JOB_DOCS ? folders.docs(this.scope, host, args, this.signal) : folders.start(this.scope, host, args, this.signal)) }
  }
  return { db, registry, work, ctx, route, folders, service: standIns(ctx) }
}

type Host = Awaited<ReturnType<typeof makeHost>>
let box: Host, desk: Host
let folder: string
let thread: { id: string; scope: 'work' }
const words = (r: WorkToolResult) => r.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ')
const call = async (name: string, args: Record<string, unknown>, h = desk, by = thread) => {
  const result = await h.work.tools.call(by, name, args, new AbortController().signal)
  return { text: words(result), error: result.isError === true, item: (result.structuredContent?.item as { id?: string } | string | undefined) }
}
const open = async (path: string) => ((await call('files_open', { place: 'job', path })).item as { id: string }).id
const revision = async (target: Record<string, unknown>) => /Revision (r[0-9a-f]+)/.exec((await call('doc_read', target)).text)![1]
const write = async (target: Record<string, unknown>, markdown: string) => call('doc_write', { ...target, markdown, because: 'own', revision: await revision(target) })
/** What the job's own file says, read off its bytes. */
const atHome = (name: string) => {
  const zip = readZip(new Uint8Array(readFileSync(join(folder, name))))
  return zip.byName.has('preview.md') ? Buffer.from(readEntry(zip, 'preview.md')).toString('utf8') : ''
}
const held = () => outboxHostOf(desk.ctx)!.outbox.list({}).items.filter((i) => i.state === 'held')
const blank = (name: string) => {
  const from = blankOf('tcdoc')
  if (!('from' in from)) throw new Error('a blank document is a file')
  copyFileSync(from.from, join(folder, name))
}

beforeEach(async () => {
  WORK_MODULES.push(files, docs)
  jobCopyTiming.quiet = 40
  kind = 'own'
  link = 'up'
  services = []
  convex = await startFakeConvex()
  root = mkdtempSync(join(tmpdir(), 'far-docs-'))
  box = await makeHost('box', { box: true, ownHost: () => true, ownedPeer: (id) => id === 'desk' && kind === 'own', kind: () => 'own' }, { here: true })
  const ask = async (_method: string, req: StandInRequest) => box.service.receive(req, { kind: 'remote', audience: 'client', caps: ['admin'], keyId: 'owned', name: 'Desk' }, 'desk')
  const up = { id: 'box', connected: true, env: { name: 'Copy box' }, request: ask as never }
  desk = await makeHost('desk', { box: false, ownHost: () => true, link: () => up, name: () => 'Copy box' }, { here: false, host: 'box' })
  folder = (await box.work.createWorkspace({ sector: 'purdue', name: 'Purdue' }, { kind: 'local', caps: ['admin'] })).path
  mkdirSync(folder, { recursive: true })
  blank('Plan.tcdoc')
  const row = await desk.service.ensure({ sector: 'purdue' }, 'box')
  const session = await desk.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  thread = { id: session.id, scope: 'work' }
})
afterEach(async () => {
  for (const h of [box, desk]) {
    h.work.close()
    await h.registry.close()
  }
  await Promise.all(services.map((s) => s.stop().catch(() => {})))
  for (const h of [box, desk]) h.db.close()
  await convex.close()
  peers.clear()
  WORK_MODULES.splice(WORK_MODULES.indexOf(files), 2)
  rmSync(root, { recursive: true, force: true })
})

describe("a job's document opened on another computer", () => {
  it('is written at home before the thread is told so, once', async () => {
    const saves = vi.spyOn(desk.ctx.results, 'add')
    const item = await open('Plan.tcdoc')
    const done = await write({ item }, 'Written on the other computer.')
    expect(done).toMatchObject({ error: false, text: 'Wrote 1 paragraph. The job’s file on Copy box has it.' })
    expect(atHome('Plan.tcdoc')).toContain('Written on the other computer.')
    // The service writes the zip again for the same words (its own debounce): that is no second save.
    await new Promise((r) => setTimeout(r, 1500))
    expect(saves).toHaveBeenCalledTimes(1)
    expect((await call('files_places', {})).text).not.toContain('Save again')
  })

  it('sends what its editor stored, with no thread asking', async () => {
    const item = await open('Plan.tcdoc')
    const source = desk.ctx.canvas.get(item)!.source as { path: string }
    await desk.ctx.service.internal('/internal/docs/write', { file: source.path, shared: false, fence: { sectors: 'all' }, markdown: 'Typed there.', because: 'asked', principal: 'owner' })
    await vi.waitFor(() => expect(atHome('Plan.tcdoc')).toContain('Typed there.'), { timeout: 8000 })
  })

  it('says the change still waits when the home is away, and sends it when the home is back', async () => {
    const item = await open('Plan.tcdoc')
    const rev = await revision({ item })
    link = 'down'
    const done = await call('doc_write', { item, markdown: 'Kept until then.', because: 'own', revision: rev })
    expect(done.error).toBe(false)
    expect(done.text).toBe('Wrote 1 paragraph. The job’s file on Copy box does not have it yet: Copy box did not answer. The change is kept here and is sent when Copy box answers.')
    expect(atHome('Plan.tcdoc')).not.toContain('Kept until then.')
    // His window's save line says the same: stored is stored in the job.
    const { path } = desk.ctx.canvas.get(item)!.source as { path: string }
    await expect(jobDocStored(desk.ctx, fileDocName(path))).rejects.toThrow('Not saved to Copy box')
    link = 'up'
    sendWaitingCopies(desk.ctx)
    await vi.waitFor(() => expect(atHome('Plan.tcdoc')).toContain('Kept until then.'))
    const told = await homeToo(desk.ctx, { content: [], structuredContent: { slide: 2 } }, new Set([path]))
    expect(told).toEqual({ content: [{ type: 'text', text: 'The job’s file on Copy box has it.' }], structuredContent: { slide: 2 } })
    // The item stayed open, and is followed again: its next write goes home too.
    expect((await write({ item }, 'And on.')).text).toContain('Copy box has it.')
    expect(atHome('Plan.tcdoc')).toContain('And on.')
  })

  it('takes a save whose answer was lost for its own, though the service wrote the file again since', async () => {
    const item = await open('Plan.tcdoc')
    const rev = await revision({ item })
    link = 'lost save'
    expect((await call('doc_write', { item, markdown: 'Landed, unheard.', because: 'own', revision: rev })).text).toContain('Copy box did not answer.')
    expect(atHome('Plan.tcdoc')).toContain('Landed, unheard.')
    // The same words under new zip times, then more words: neither is a file someone else changed.
    const { path } = desk.ctx.canvas.get(item)!.source as { path: string }
    const { unzipSync, zipSync } = await import('fflate')
    writeFileSync(path, zipSync(unzipSync(new Uint8Array(readFileSync(path))), { mtime: '2030-01-01' }))
    link = 'up'
    sendWaitingCopies(desk.ctx)
    await vi.waitFor(async () => expect((await call('files_places', {})).text).not.toContain('Save again'))
    link = 'lost save'
    await call('doc_write', { item, markdown: 'Unheard again.', because: 'own', revision: await revision({ item }) })
    // What was typed with no link never left, and does not crowd out the one that did.
    link = 'down'
    for (let n = 0; n < 70; n++) {
      await desk.ctx.service.internal('/internal/docs/write', { file: path, shared: false, fence: { sectors: 'all' }, markdown: `Typed ${n}.`, because: 'asked', principal: 'owner' })
      await jobDocStored(desk.ctx, fileDocName(path)).catch(() => {})
    }
    link = 'up'
    expect((await write({ item }, 'And more.')).text).toContain('Copy box has it.')
    expect(atHome('Plan.tcdoc')).toContain('And more.')
  })

  it('closes no other thread’s copy when one thread is refused', async () => {
    const item = await open('Plan.tcdoc')
    const { path } = desk.ctx.canvas.get(item)!.source as { path: string }
    await expect(desk.folders.start({ ...desk.ctx.scopeOf(thread.id)!, sessionId: 'gone' }, 'box', {})).rejects.toThrow('out of reach')
    expect(existsSync(path)).toBe(true)
  })

  it('says plainly that a file changed at home was not written, and does not try again by itself', async () => {
    const item = await open('Plan.tcdoc')
    const rev = await revision({ item })
    blank('Other.tcdoc')
    const theirs = Buffer.concat([readFileSync(join(folder, 'Other.tcdoc')), Buffer.from(' ')])
    writeFileSync(join(folder, 'Plan.tcdoc'), theirs)
    const done = await call('doc_write', { item, markdown: 'Mine.', because: 'own', revision: rev })
    expect(done).toMatchObject({ error: true, text: expect.stringContaining('does not have it. This file changed on its home.') })
    sendWaitingCopies(desk.ctx)
    await new Promise((r) => setTimeout(r, 50))
    expect(readFileSync(join(folder, 'Plan.tcdoc'))).toEqual(theirs)
    expect((await call('files_places', {})).text).toContain('Save again')
  })

  it('waits for his press where others can open the file, one card for the newest text', async () => {
    mkdirSync(join(folder, 'OneDrive'))
    copyFileSync(join(folder, 'Plan.tcdoc'), join(folder, 'OneDrive', 'Team.tcdoc'))
    const item = await open('OneDrive/Team.tcdoc')
    expect((await write({ item }, 'First.')).text).toContain('does not have it yet: the change waits for the owner’s press.')
    expect((await write({ item }, 'Second.')).text).toContain('waits for the owner’s press.')
    // The link lost in between ends what follows the copy: the older card is known all the same.
    const rev = await revision({ item })
    link = 'down'
    await call('doc_write', { item, markdown: 'Third.', because: 'own', revision: rev })
    link = 'up'
    const { path } = desk.ctx.canvas.get(item)!.source as { path: string }
    // His window's save line does not say saved for what waits for his press.
    await expect(jobDocStored(desk.ctx, fileDocName(path))).rejects.toThrow('waits for your press')
    expect(held()).toHaveLength(1)
    expect(atHome('OneDrive/Team.tcdoc')).not.toContain('First.')
    expect((await outboxHostOf(desk.ctx)!.outbox.send(held()[0]!.ref)).state).toBe('sent')
    expect(atHome('OneDrive/Team.tcdoc')).toContain('Third.')
    // Pressed, the file holds this copy's own words: the next edit is no conflict.
    await jobDocStored(desk.ctx, fileDocName(path))
    for (const text of ['Fourth.', 'Fifth.', 'Sixth.']) expect((await write({ item }, text)).text).toContain('waits for the owner’s press.')
    expect(held()).toHaveLength(1)
    // Turned down, it is not said to wait, and the next edit is proposed.
    await outboxHostOf(desk.ctx)!.outbox.discard(held()[0]!.ref)
    await expect(jobDocStored(desk.ctx, fileDocName(path))).rejects.toThrow('turned this change down')
    expect(atHome('OneDrive/Team.tcdoc')).toContain('Third.')
    expect((await write({ item }, 'Seventh.')).text).toContain('waits for the owner’s press.')
  })

  it('waits for his press on a document he set to take suggestions', async () => {
    setMode(box.ctx, fileDocName(join(folder, 'Plan.tcdoc')), 'suggests')
    const item = await open('Plan.tcdoc')
    expect((await write({ item }, 'My idea.')).text).toContain('waits for the owner’s press.')
    expect(held()[0]!.payload).toMatchObject({ audience: expect.stringContaining('suggestions'), things: [{ shared: false }] })
    expect(`${held()[0]!.summary} ${held()[0]!.effect}`).not.toMatch(/others/i)
    expect(atHome('Plan.tcdoc')).not.toContain('My idea.')
    // Shared since the card was made: it said nothing of others, so its press sends them nothing.
    const linked = vi.spyOn(guestStore, 'fileLinked').mockReturnValue(true)
    const [card] = held()
    expect((await outboxHostOf(desk.ctx)!.outbox.send(card!.ref)).state).toBe('failed')
    linked.mockRestore()
    expect(atHome('Plan.tcdoc')).not.toContain('My idea.')
    // The same words saved again are proposed anew, in the failed card's place.
    const { path } = desk.ctx.canvas.get(item)!.source as { path: string }
    await expect(jobDocStored(desk.ctx, fileDocName(path))).rejects.toThrow('waits for your press')
    expect(held()).toHaveLength(1)
    expect(held()[0]!.ref).not.toEqual(card!.ref)
    // The next save takes a card's place too, and its bytes at the home.
    expect((await write({ item }, 'My second idea.')).text).toContain('waits for the owner’s press.')
    expect(outboxHostOf(desk.ctx)!.outbox.itemNow(card!.ref)?.state).toBe('discarded')
    expect(box.db.prepare("SELECT count(*) AS n FROM work_job_file_changes WHERE kind='edit'").get()).toEqual({ n: 1 })
    // Switched back since: his press still stands.
    setMode(box.ctx, fileDocName(join(folder, 'Plan.tcdoc')), 'writes')
    expect((await outboxHostOf(desk.ctx)!.outbox.send(held()[0]!.ref)).state).toBe('sent')
    expect(atHome('Plan.tcdoc')).toContain('My second idea.')
  })

  it('sends nothing for a suggestion, and refuses a comment that would stay here', async () => {
    const item = await open('Plan.tcdoc')
    await write({ item }, 'A line.')
    const before = readFileSync(join(folder, 'Plan.tcdoc'))
    expect((await call('doc_suggest', { item, markdown: 'Another line.', revision: await revision({ item }) })).error).toBe(false)
    expect(await call('doc_comment', { item, quote: 'A line', body: 'Why?' })).toMatchObject({ error: true, text: expect.stringContaining('would not reach it') })
    await new Promise((r) => setTimeout(r, 1500))
    expect(readFileSync(join(folder, 'Plan.tcdoc'))).toEqual(before)
    expect((await call('files_places', {})).text).not.toContain('Save again')
  })
})

describe('a LifeOS document from a computer that does not serve them', () => {
  const made = () => [...convex.docs.values()].map((d) => ({ title: (d as { title?: string }).title, markdown: d.markdown }))

  it("tells a bridge's harness in words what its data alone held: the document's own id", async () => {
    const params = { sessionId: thread.id, token: desk.work.tools.tokenFor(thread.id), call: 1, tool: 'doc_create', args: { title: 'Shown', markdown: 'Two' } }
    const answer = await desk.work.handle({ id: '1', method: 'app.workCall', params }, LOCAL_PRINCIPAL)
    const said = (answer as { result: WorkToolResult }).result.content.map((c) => (c.type === 'text' ? c.text : ''))
    expect(said[0]).toMatch(/^Made a LifeOS document .* Change it with doc_write\.$/)
    expect(JSON.parse(said[1]!)).toEqual({ source: { at: 'lifeos', table: 'docs', id: expect.any(String) } })
  })

  it('is made and written by the box, and opens beside the thread', async () => {
    const done = await call('doc_create', { title: 'Notes', markdown: '# One\n\nTwo' })
    expect(done.error, done.text).toBe(false)
    expect(done.text).toMatch(/^Made a LifeOS document in this job and opened it in the canvas as item \S+\. Wrote 1 section\. Change it with doc_write\.$/)
    const item = desk.ctx.canvas.get(done.item as string)!
    expect(item).toMatchObject({ sessionId: thread.id, title: 'Notes', source: { at: 'lifeos', table: 'docs', id: 'kd1' } })
    expect(box.ctx.canvas.forSession(thread.id)).toEqual([])
    expect((await call('doc_read', { item: item.id })).text).toContain('# One')
    expect((await write({ item: item.id }, '# One\n\nThree')).text).toContain('Wrote 1 section.')
    expect((await call('doc_read', { doc: 'kd1' })).text).toContain('Three')
    expect((await call('doc_create', { title: 'In a project', project: 'p1' })).text).toContain('a LifeOS document in the project')
  })

  it('is credited to the thread on its own computer', async () => {
    await call('doc_create', { title: 'Notes', markdown: 'Words' })
    const versions = (await box.ctx.service.internal('/internal/history/versions', { docId: 'kd1', fence: { sectors: 'all' } }).catch(() => null)) as unknown
    expect(JSON.stringify(versions ?? convex.versions)).toContain(`agent:desk:${thread.id}`)
  })

  it('takes his "Agent suggests" from the box, where his window set it', async () => {
    await call('doc_create', { title: 'Notes', markdown: 'Words' })
    setMode(box.ctx, 'kd1', 'suggests')
    expect(modeOf(desk.ctx, 'kd1')).toBe('writes')
    expect((await write({ doc: 'kd1' }, 'My idea')).text).toMatch(/suggest/i)
    expect((await call('doc_read', { doc: 'kd1' })).text).toContain('Words')
  })

  it('takes his words from the thread alone: a quote he never typed is the agent’s own idea', async () => {
    await call('doc_create', { title: 'Notes', markdown: 'Words' })
    const row = convex.docs.get('kd1')! as unknown as { shared: boolean }
    row.shared = true
    const rev = await revision({ doc: 'kd1' })
    const said = await call('doc_write', { doc: 'kd1', markdown: 'Changed', because: 'asked', quote: 'please change it', revision: rev })
    expect(said.text).toContain("not found among the owner's words")
    expect((await call('doc_read', { doc: 'kd1' })).text).toContain('Words')
  })

  it('leaves nothing behind when it cannot be made, and names the way that is left', async () => {
    link = 'down'
    const down = await call('doc_create', { title: 'Notes', markdown: 'Words' })
    expect(down).toMatchObject({ error: true, text: expect.stringMatching(/nothing was made\..*files_make makes one in the job's folder instead \(place "job"/) })
    link = 'up'
    const boxes = services[0]!
    vi.spyOn(boxes.collab, 'read').mockRejectedValueOnce(new Error('the disk is full'))
    const failed = await call('doc_create', { title: 'Notes', markdown: 'Words' })
    expect(failed).toMatchObject({ error: true, text: expect.stringContaining('Nothing was made.') })
    desk.ctx.service.lifeosServer = () => ({ here: false, host: null })
    expect((await call('doc_create', { title: 'Notes' })).text).toContain('files_make')
    expect(made()).toEqual([])
    expect(desk.ctx.canvas.forSession(thread.id)).toEqual([])
  })

  it('says a document may be there when only the answer was lost', async () => {
    link = 'lost'
    expect(await call('doc_create', { title: 'Notes', markdown: 'Words' })).toMatchObject({ error: true, text: expect.stringContaining('look with doc_find before you make it again') })
  })

  it('is refused to a computer that is not his, a job that moved, another account and another sector', async () => {
    kind = 'given'
    expect((await call('doc_create', { title: 'Notes' })).text).toMatch(/did not answer, so nothing was made\. files_make makes one/)
    kind = 'own'
    box.db.exec("UPDATE work_job_homes SET home='elsewhere' WHERE sector='purdue'")
    expect((await call('doc_create', { title: 'Notes' })).error).toBe(true)
    box.db.exec("UPDATE work_job_homes SET home='box' WHERE sector='purdue'")
    convex.docs.set('kdlife', { _id: 'kdlife', sector: 'life', seq: 0, title: 'Private', shared: false, markdown: 'secret', plain: 'secret' } as never)
    expect((await call('doc_read', { doc: 'kdlife' })).text).toBe('LifeOS has no such document')
    // Each computer's own LifeOS sign-in goes with the call.
    const mine = lifeosHostOf(desk.ctx)!.directory
    const his = lifeosHostOf(box.ctx)!.directory
    vi.spyOn(his, 'account').mockReturnValue({ issuer: 'lifeos', ownerId: 'him' } as never)
    const signed = vi.spyOn(mine, 'account').mockReturnValue({ issuer: 'lifeos', ownerId: 'someone' } as never)
    expect((await call('doc_create', { title: 'Notes' })).text).toContain('signed in to another LifeOS account')
    signed.mockReturnValue({ issuer: 'lifeos', ownerId: 'him' } as never)
    expect((await call('doc_read', { doc: 'kdlife' })).text).toBe('LifeOS has no such document')
    signed.mockReturnValue(null)
    vi.mocked(his.account).mockReturnValue(null)
    const { serveDocs } = await import('./far')
    const from = { source: 'desk', session: thread.id, sector: 'purdue' }
    const ask = { tool: 'doc_read', args: { doc: 'kd1' }, account: null, said: { his: false, named: false }, routine: false }
    expect(words((await serveDocs(box.ctx, from, { ...ask, account: 'someone' })).result)).toContain('another LifeOS account')
    for (const args of [{ file: join(folder, 'Plan.tcdoc') }, { item: 'x' }, { doc: 'kd1', file: '/etc/x.tcdoc' }]) expect(words((await serveDocs(box.ctx, from, { ...ask, args })).result)).toBe('That call names no LifeOS document.')
    expect((await serveDocs(box.ctx, from, { ...ask, tool: 'doc_find' })).result.isError).toBe(true)
    // The desktop serves none, so it answers none; and a call with no ticket is no call.
    await expect(desk.folders.receive('box', JOB_DOCS, 'window')).rejects.toThrow()
    await expect(box.folders.receive('desk', JOB_DOCS, 'window')).rejects.toThrow()
    await expect(box.folders.receive('desk', JOB_FILES, 'window')).rejects.toThrow()
    expect(made()).toEqual([{ title: 'Private', markdown: 'secret' }])
    expect(readdirSync(folder)).toEqual(['Plan.tcdoc'])
  })
})
