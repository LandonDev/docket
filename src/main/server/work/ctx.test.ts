import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { PILLAR_IDS, PILLAR_MILESTONE, workToolNameProblem, type WorkScope } from '@shared/work'
import { openDb, Store } from '../db'
import { fenceRequest } from '../remote/fence'
import type { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { inputShapeOf, loadWorkModules, WORK_MODULES, type Caller } from './modules'
import { ensureWorkTables } from './schema'

/** The frame as it ships: every pillar a stub, every member of the context a stub that says which milestone builds it. */

let dir: string
let db: ReturnType<typeof openDb>
let work: Work
// The registry is filled by a load (work/modules.ts), as the host does at boot.
beforeAll(async () => void (await loadWorkModules()))
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-work-ctx-'))
  db = openDb(join(dir, 'test.db'))
  // one thread exists, so a bridge call with its token gets as far as the module
  const registry = { get: (id: string) => (id === 't1' ? { id: 't1', provider: 'codex' } : null) } as unknown as SessionRegistry
  work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: () => {} })
})
afterEach(() => {
  work.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const req = (method: string, params?: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest

describe('the module list', () => {
  it('holds one module per pillar, in the pillars\' order', () => {
    expect(WORK_MODULES.map((m) => m.id)).toEqual([...PILLAR_IDS])
  })
  it("every module's ensure runs on a fresh database, and again on one it already made", () => {
    expect(() => ensureWorkTables(db)).not.toThrow()
    expect(() => ensureWorkTables(db)).not.toThrow()
  })
  it('a module whose ensure fails never stops the host: the fault is logged and comes back as the pillar\'s word', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = { id: 'mail' as const, ensure: () => void db.exec('CREATE TABLE') }
    const fine = { id: 'tasks' as const, ensure: () => void db.exec('CREATE TABLE IF NOT EXISTS work_tasks_fake (id TEXT PRIMARY KEY)') }
    const failed = ensureWorkTables(db, [broken, fine])
    expect([...failed.keys()]).toEqual(['mail'])
    expect(failed.get('mail')).toMatch(/^work: mail could not make its tables: /)
    expect(String(said.mock.calls[0][0])).toMatch(/^\[work\] work: mail could not make its tables: /)
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'work_tasks_fake'`).get()).toEqual({ name: 'work_tasks_fake' })
    said.mockRestore()
  })
  it('every tool a module registers has a name Claude can carry and a z.object input', () => {
    const scope: WorkScope = { sessionId: 's', workspaceId: 'w', sector: 'purdue', host: 'env_test', away: false, routineRunId: null, shared: () => false }
    const names = new Set<string>()
    for (const module of WORK_MODULES) {
      for (const tool of module.tools?.(scope) ?? []) {
        expect(workToolNameProblem(tool.name), `${module.id}: ${tool.name}`).toBeNull()
        expect(inputShapeOf(tool.input), `${module.id}: ${tool.name} input`).not.toBeNull()
        expect(names.has(tool.name), `${tool.name} registered twice`).toBe(false)
        names.add(tool.name)
      }
    }
  })
})

describe('the context', () => {
  it('has the host, the database, the switch and the settings built', () => {
    const { ctx } = work
    expect(ctx.host).toBe('env_test')
    expect(ctx.db).toBe(db)
    expect(ctx.enabled()).toBe(false)
    expect(ctx.settings.workspace('w1')).toEqual({ mayUseDesktop: [], voice: false, windowsVm: true })
    expect(() => ctx.log('a line')).not.toThrow()
  })
  it('has the canvas built (milestone 9): a thread with no items lists none, and an unknown thread or item is refused by name', () => {
    const { ctx } = work
    expect(ctx.canvas.forSession('s')).toEqual([])
    expect(() => ctx.canvas.open('s', 'pdf', { at: 'thread' }, 'A')).toThrow('unknown thread: s')
    expect(() => ctx.canvas.open('t1', 'pdf', { at: 'thread' }, 'A')).toThrow('this thread carries no job: t1')
    expect(() => ctx.canvas.close('i')).toThrow('no canvas item i')
  })
  it('has tell built (the digest): it does nothing while Work is off, and with Work on a tell is in the ledger the wire lists', async () => {
    const { ctx } = work
    expect(() => ctx.tell({ kind: 'routines.done', workspaceId: null, title: 'Morning summary' })).not.toThrow()
    await work.handle(req('work.set', { enabled: true }), LOCAL_PRINCIPAL)
    expect((await work.handle(req('work.digest.list', {}), LOCAL_PRINCIPAL)) as unknown).toMatchObject({ result: { rows: [], waiting: 0 } })
    ctx.tell({ kind: 'routines.done', workspaceId: null, title: 'Morning summary', key: 'run:1' })
    ctx.tell.quiet('t1')
    const listed = (await work.handle(req('work.digest.list', {}), LOCAL_PRINCIPAL)) as { result: { rows: { title: string; group: string; how: string }[]; groups: string[] } }
    expect(listed.result.rows).toMatchObject([{ title: 'Morning summary', group: 'results', how: 'waiting', host: 'env_test' }])
    // the groups some module on this host lists a kind for
    expect(listed.result.groups).toEqual(expect.arrayContaining(['results', 'ending', 'people', 'system']))
    ctx.tell.done('run:1')
    expect((await work.handle(req('work.digest.list', {}), LOCAL_PRINCIPAL)) as unknown).toMatchObject({ result: { rows: [] } })
  })
  it('names its data folder, and reads a canvas item by id and the pane a thread opens into', () => {
    const { ctx } = work
    expect(ctx.dataDir).toBe(dir)
    expect(ctx.canvas.get('no-such-item')).toBeNull()
    // a thread the registry does not know is its own pane
    expect(ctx.canvas.paneOf('s')).toBe('s')
  })
  it("answers the listener's fence for a file reached by id: the window and a thread always, a remote key only under its roots and never in a denied folder", () => {
    const roots = join(dir, 'job')
    mkdirSync(join(roots, 'private'), { recursive: true })
    const fenced = startWork({ db, store: new Store(db), registry: { get: () => null } as unknown as SessionRegistry, environmentId: 'env_test', dataDir: dir, log: () => {}, remoteFence: { roots: () => [roots], denied: () => [join(roots, 'private')] } })
    const key: Caller = { kind: 'remote', caps: ['read'] }
    const reaches = fenced.ctx.reaches
    expect(reaches({ kind: 'local', caps: [] }, '/etc/passwd')).toBe(true)
    expect(reaches({ kind: 'model', caps: [], sessionId: 't1' }, '/etc/passwd')).toBe(true)
    expect(reaches(key, join(roots, 'w9.pdf'))).toBe(true)
    expect(reaches(key, '/etc/passwd')).toBe(false)
    expect(reaches(key, join(roots, 'private', 'w9.pdf'))).toBe(false)
    // out by a way round
    expect(reaches(key, join(roots, '..', 'test.db'))).toBe(false)
    // a symlink inside the roots that points out is out
    symlinkSync(tmpdir(), join(roots, 'out'))
    expect(reaches(key, join(roots, 'out', 'x.pdf'))).toBe(false)
    // the listener's own fence says the same of every path: a work.* request naming the file in a CanvasSource
    mkdirSync(join(roots, 'sub'))
    const paths = [join(roots, 'w9.pdf'), join(roots, 'missing', 'tail.pdf'), `${roots}-sibling/x.pdf`, join(roots, 'out', 'x.pdf'), join(roots, 'private', 'a.pdf'), join(roots, 'sub', '..', 'w9.pdf'), '~/x.pdf', 'relative.pdf', '/etc/passwd']
    for (const path of paths) {
      const request = { id: '1', method: 'work.canvas.open', params: { sessionId: 't1', kind: 'pdf', title: 'A', source: { at: 'file', host: 'env_test', path } } } as unknown as ClientRequest
      let listener = true
      try {
        fenceRequest(request, [roots], [], [join(roots, 'private')])
      } catch {
        listener = false
      }
      expect(reaches(key, path), path).toBe(listener)
    }
    fenced.close()
    // with no roots handed in (a test), a remote key reaches nothing
    expect(work.ctx.reaches(key, join(roots, 'w9.pdf'))).toBe(false)
    expect(work.ctx.reaches({ kind: 'local', caps: [] }, join(roots, 'w9.pdf'))).toBe(true)
  })
  it("answers for his own desktop's key as the listener fences its Work verbs: anything but a key, a sign-in, the app's data and a denied folder", () => {
    const roots = join(dir, 'job2')
    mkdirSync(join(roots, 'private'), { recursive: true })
    const secret = (real: string): boolean => real.startsWith(join(dir, 'data')) || real.endsWith('id_ed25519')
    const fenced = startWork({ db, store: new Store(db), registry: { get: () => null } as unknown as SessionRegistry, environmentId: 'env_test', dataDir: dir, log: () => {}, remoteFence: { roots: () => [roots], denied: () => [join(roots, 'private')], secret } })
    const reaches = fenced.ctx.reaches
    const desktop: Caller = { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'client', keyId: 'k' }
    const outside = join(tmpdir(), 'Budget.xlsx')
    expect(reaches(desktop, outside)).toBe(true)
    for (const path of [join(dir, 'data', 'app.db'), join(tmpdir(), '.ssh', 'id_ed25519'), join(roots, 'private', 'shot.png'), `${tmpdir()}/link/../x.pdf`, 'relative.pdf', 'C:\\Users\\tcuser\\x.pdf'])
      expect(reaches(desktop, path), path).toBe(false)
    // every other caller keeps the roots: a lesser key, an mcp key, a given computer's, a claim still pending, a call over the host link
    for (const by of [
      { kind: 'remote', caps: ['read', 'operate', 'approve'], audience: 'client' },
      { kind: 'remote', caps: ['read', 'operate', 'admin'], audience: 'mcp' },
      { kind: 'remote', caps: ['read', 'operate', 'admin', 'device'], audience: 'client' },
      { kind: 'remote', caps: ['admin', 'pending'], audience: 'client' },
      { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'client', peer: 'env_MacMacMacMacMacMacMacM' },
      { kind: 'remote', caps: ['admin'] }
    ] as Caller[])
      expect(reaches(by, outside), JSON.stringify(by)).toBe(false)
    fenced.close()
  })
})

describe('the members milestone 6 built', () => {
  it('answer: a thread this host does not hold has no scope and said nothing, and peer is called on a tool\'s own ctx', async () => {
    const { ctx } = work
    expect(ctx.scopeOf('s')).toBeNull()
    expect(ctx.threads.ownerSaid('s', 'send it to the whole team')).toBe(false)
    await expect(ctx.threads.start({ workspaceId: 'w', text: 't' })).rejects.toThrow('Work is off on this host')
    await expect(ctx.threads.resume('s', 'n')).rejects.toThrow('unknown thread: s')
    await expect(ctx.peer('env_mac').call('office', 'rangeWrite', {})).rejects.toThrow('Work is off on this host')
  })
})

describe('before a create', () => {
  const by = { kind: 'local' as const, caps: [] }
  it('a create that does not ask for Work passes untouched', () => {
    expect(() => work.admitSession({ provider: 'claude', model: 'm' } as never, by)).not.toThrow()
    expect(() => work.admitSession({ provider: 'claude', model: 'm', scope: 'code' } as never, by)).not.toThrow()
  })
  it('with the switch off, a create that asks for Work or carries a chip is refused, and so is a Work workspace', async () => {
    expect(() => work.admitSession({ provider: 'claude', model: 'm', scope: 'work' } as never, by)).toThrow('Work is off on this host')
    expect(() => work.admitSession({ provider: 'claude', model: 'm', about: { kind: 'task', label: 'T', ref: { at: 'lifeos', table: 'tasks', id: 'k' } } } as never, by)).toThrow('Work is off on this host')
    await expect(work.createWorkspace({ name: 'Purdue', sector: 'purdue' }, by)).rejects.toThrow('Work is off on this host')
  })
  it('with it on, a create that asks for Work is admitted (the row is stamped where it is made), and so is one with a chip, signed in to LifeOS or not (milestone 7 links it)', () => {
    work.settings.set({ enabled: true })
    expect(() => work.admitSession({ provider: 'claude', model: 'm', scope: 'work' } as never, by)).not.toThrow()
    expect(() => work.admitSession({ provider: 'claude', model: 'm', about: { kind: 'task', label: 'T', ref: { at: 'lifeos', table: 'tasks', id: 'k' } } } as never, by)).not.toThrow()
  })
})

describe('the router, as the stubs ship', () => {
  it('answers the switch and leaves every other method to the rest of the chain', async () => {
    expect(await work.handle(req('work.get'), LOCAL_PRINCIPAL)).toEqual({ handled: true, result: { enabled: false } })
    expect(await work.handle(req('session.list', {}), LOCAL_PRINCIPAL)).toEqual({ handled: false })
    expect(await work.handle(req('workspace.list'), LOCAL_PRINCIPAL)).toEqual({ handled: false })
  })
  it('refuses every pillar method while Work is off', async () => {
    for (const id of PILLAR_IDS) await expect(work.handle(req(`work.${id}.list`, {}), LOCAL_PRINCIPAL)).rejects.toThrow('Work is off on this host')
  })
  it('with Work on, a pillar method no module answers says "not built" and the milestone, for every pillar', async () => {
    expect(await work.handle(req('work.set', { enabled: true }), LOCAL_PRINCIPAL)).toEqual({ handled: true, result: { enabled: true } })
    for (const id of PILLAR_IDS) {
      // The canvas answers its own `work.canvas.list` (milestone 9), the outbox its `work.outbox.list` (milestone 10), routines theirs (milestone 32), house rules theirs (milestone 39), guests theirs (milestone 31), files theirs (milestone 54), the weekly review its own (milestone 63, clashes theirs (milestone 58), templates theirs (milestone 59), forms and Microsoft Forms theirs (milestones 36, 65), projects the list he reviews (1c7222337).
      if (id !== 'canvas' && id !== 'outbox' && id !== 'routines' && id !== 'rules' && id !== 'guests' && id !== 'files' && id !== 'review' && id !== 'clashes' && id !== 'templates' && id !== 'digest' && id !== 'forms' && id !== 'msforms' && id !== 'links' && id !== 'projects') await expect(work.handle(req(`work.${id}.list`, {}), LOCAL_PRINCIPAL)).rejects.toThrow(`not built: work.${id}.list (milestone ${PILLAR_MILESTONE[id]})`)
      const bridge = `app.work${id[0].toUpperCase()}${id.slice(1)}List`
      await expect(work.handle(req(bridge, { sessionId: 't1', token: work.tools.tokenFor('t1') }), LOCAL_PRINCIPAL)).rejects.toThrow(`not built: ${bridge} (milestone ${PILLAR_MILESTONE[id]})`)
      // a pillar's bridge method is a thread's own call: without that thread's token it is refused before any module is asked
      await expect(work.handle(req(bridge, { sessionId: 't1' }), LOCAL_PRINCIPAL)).rejects.toThrow("forbidden: not this thread's Work token")
    }
  })
  it('while Work is off a bridge that asks hears no tool, and a call or a cancel does nothing', async () => {
    const token = work.tools.tokenFor('t1')
    expect(await work.handle(req('app.workTools', { sessionId: 't1', token }), LOCAL_PRINCIPAL)).toEqual({ handled: true, result: { tools: [] } })
    await expect(work.handle(req('app.workCall', { sessionId: 't1', token, call: 1, tool: 'mail_search', args: {} }), LOCAL_PRINCIPAL)).rejects.toThrow('unknown tool: mail_search')
    expect(await work.handle(req('app.workCancel', { sessionId: 't1', token, call: 1 }), LOCAL_PRINCIPAL)).toEqual({ handled: true, result: null })
  })
  it('lists no tool to any thread, on or off, and refuses a bridge call that is not the thread\'s own', async () => {
    expect(work.tools.of({ id: 's', scope: undefined })).toBeNull()
    work.settings.set({ enabled: true })
    expect(work.tools.of({ id: 's', scope: undefined })).toBeNull()
    expect(work.tools.of({ id: 's', scope: 'code' })).toBeNull()
    await expect(work.handle(req('app.workTools', { sessionId: 's', token: 'guess' }), LOCAL_PRINCIPAL)).rejects.toThrow("forbidden: not this thread's Work token")
    await expect(work.handle(req('app.workTools', { sessionId: 's', token: work.tools.tokenFor('s') }), LOCAL_PRINCIPAL)).rejects.toThrow('unknown thread: s')
  })
  it("takes a proof's seed for a thread's Work token on an isolated instance only", () => {
    const seed = 'ab'.repeat(32)
    const want = createHmac('sha256', Buffer.from(seed, 'hex')).update('t1').digest('base64url')
    const startSeeded = (env: Record<string, string | undefined>) => {
      const was = { data: process.env.TEMP_CODE_USER_DATA, seed: process.env.TEMP_CODE_WORK_TOKEN_SEED }
      Object.assign(process.env, { TEMP_CODE_WORK_TOKEN_SEED: seed })
      if (env.TEMP_CODE_USER_DATA) process.env.TEMP_CODE_USER_DATA = env.TEMP_CODE_USER_DATA
      else delete process.env.TEMP_CODE_USER_DATA
      try {
        return startWork({ db, store: new Store(db), registry: { get: () => null } as unknown as SessionRegistry, environmentId: 'env_test', dataDir: dir, log: () => {} })
      } finally {
        for (const [key, value] of [['TEMP_CODE_USER_DATA', was.data], ['TEMP_CODE_WORK_TOKEN_SEED', was.seed]] as const) {
          if (value === undefined) delete process.env[key]
          else process.env[key] = value
        }
      }
    }
    const isolated = startSeeded({ TEMP_CODE_USER_DATA: dir })
    expect(isolated.tools.tokenFor('t1')).toBe(want)
    isolated.close()
    const installed = startSeeded({})
    expect(installed.tools.tokenFor('t1')).not.toBe(want)
    installed.close()
  })
})
