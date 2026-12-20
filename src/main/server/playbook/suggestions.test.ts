import { afterEach, beforeEach, expect, it } from 'vitest'
import { type Principal } from '@shared/capabilities'
import { ClientRequestSchema } from '@shared/contract'
import { batchShare, masterPlaybookBlock, pageBase, PLAYBOOK_LINES_MAX } from '@shared/playbook/page'
import { BATCH_SHARE, MASTER_SHARE, utf8Bytes } from '@shared/playbook/share'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { Ledger } from './ledger'
import { PlaybookSuggestions, type SuggestionRequest } from './suggestions'
import { DAY } from './suggest'

const ws = 'local'
const list = { method: 'playbook.suggestions.list', id: 'request', params: { workspaceId: ws } } as const
const accept = (id: string): SuggestionRequest => ({ ...list, method: 'playbook.suggestions.accept', params: { workspaceId: ws, id } })
const dismiss = (id: string): SuggestionRequest => ({ ...list, method: 'playbook.suggestions.dismiss', params: { workspaceId: ws, id } })
const window: Principal = { kind: 'local', ownWindow: true }
const key: Principal = { kind: 'remote', keyId: 'client', name: 'home', audience: 'client', caps: ['admin'] }
const here = { desktop: true, peer: false }
const sync = { forwardSuggestion: async () => null }
const words = 'Show a picture before you ship.'
const more = 'Report the slowest checks first.'
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
let service: PlaybookSuggestions
let now: number
const call = (req: SuggestionRequest) => service.handle(req, window, here, sync)
function write(master: string, seq: number, text: string, at: number) {
  db.prepare('INSERT INTO events VALUES (?,?,?,?)').run(
    master,
    seq,
    at,
    JSON.stringify({ type: 'user-text', by: { kind: 'key', keyId: 'k', owner: true }, text })
  )
}
beforeEach(() => {
  now = 100 * DAY
  db = openDb(':memory:')
  registry = new SessionRegistry(new Store(db))
  service = new PlaybookSuggestions(
    db,
    registry,
    (id) => (id === ws ? 'code:one' : undefined),
    () => now
  )
  const ledger = new Ledger(db, { environmentId: 'box', keyOf: () => 'code:one' })
  for (const master of ['a', 'b', 'c']) {
    for (const id of [master, master + '1']) {
      db.prepare(
        `INSERT INTO sessions (id,master_id,is_master,workspace_id,provider,model,reasoning,agent_type,title,cwd,status,created_at,updated_at)
        VALUES (?,?,?,'local','claude','example','high','chat','example','/tmp','idle',?,?)`
      ).run(id, id === master ? null : master, Number(id === master), now - DAY, now)
    }
    ledger.record({
      session_id: master + '1',
      started_at: now - DAY,
      ended_at: now,
      closed: 1,
      end: 'landed',
      type: 'implementation',
      harness: 'claude',
      family: 'opus',
      tier: 'high/opus-5-5'
    })
    write(master, 1, words, now - 60)
    write(master, 2, more, now - 40)
  }
})
afterEach(() => db.close())

it('admits only the window and his approving client, or an own link, before reading or writing any evidence', async () => {
  const [{ id }] = (await call(list)).suggestions
  for (const req of [list, accept(id), dismiss(id)]) {
    for (const principal of [
      { kind: 'local' },
      { kind: 'local', thread: 't', ownWindow: true },
      { ...key, audience: 'mcp' },
      { ...key, caps: ['pending', 'admin'] },
      { ...key, caps: ['read'] }
    ] as Principal[]) {
      await expect(service.handle(req, principal, here, sync)).rejects.toThrow(/forbidden/)
    }
    await expect(service.handle(req, window, { desktop: false, peer: false }, sync)).rejects.toThrow(/forbidden/)
    await expect(service.handle(req, { ...key, caps: ['device', 'approve'] }, { desktop: false, peer: true }, sync)).rejects.toThrow(
      /forbidden/
    )
  }
  expect((await service.handle(list, key, here, sync)).suggestions).toHaveLength(2)
  expect(
    (await service.handle(list, { ...key, caps: ['device', 'own', 'approve'] }, { desktop: false, peer: true }, sync)).suggestions
  ).toHaveLength(2)
  expect(registry.getPlaybook(ws)).toBeNull()
})

it('cannot submit a line, fake evidence or a stale id, and changes no prompt until accepted', async () => {
  const [{ id }] = (await call(list)).suggestions
  const req = accept(id)
  expect(ClientRequestSchema.safeParse(req).success).toBe(true)
  for (const patch of [{ text: 'fake' }, { workspaceId: '' }, { evidence: {} }, { peer: true }, { id: 'invented' }]) {
    expect(ClientRequestSchema.safeParse({ ...req, params: { ...req.params, ...patch } }).success).toBe(false)
  }
  write('a', 3, more, now)
  const next = (await call(list)).suggestions[0]
  expect(next.id).toBe(id)
  expect(next.evidence.count).toBe(4)
  expect(masterPlaybookBlock(null, registry.getPlaybook(ws))).toBe('')
  await call(req)
  expect(registry.getPlaybook(ws)?.lines).toMatchObject([{ text: more, reach: 'master' }])
  expect(pageBase(null, registry.getPlaybook(ws)).his).toEqual([])
  expect(masterPlaybookBlock(null, registry.getPlaybook(ws))).toContain(more)
  await expect(call(accept(next.id))).rejects.toThrow(/changed/)
})

it('keeps separate decisions across reopen and older page writes, until a full set of new matches', async () => {
  const [a, b] = (await call(list)).suggestions
  await Promise.all([call(dismiss(a.id)), call(dismiss(b.id))])
  expect(registry.getPlaybook(ws)).toBeNull()
  registry.setPlaybook(ws, { tests: 'suite', lines: [] })
  service = new PlaybookSuggestions(
    db,
    registry,
    () => 'code:one',
    () => now
  )
  expect((await call(list)).suggestions).toEqual([])
  expect(JSON.stringify(db.prepare('SELECT * FROM playbook_suggestions').all())).not.toContain(words)
  write('b', 3, a.text, ++now)
  expect((await call(list)).suggestions).toEqual([])
  write('b', 4, a.text, ++now)
  write('c', 3, a.text, ++now)
  expect((await call(list)).suggestions).toMatchObject([{ text: a.text, evidence: { count: 3 } }])
})

it('appends two simultaneous presses without replacing a page edit and keeps both prompt budgets', async () => {
  const [a, b] = (await call(list)).suggestions
  const lines = Array.from({ length: 10 }, (_, i) => ({ id: String(i), text: '字'.repeat(150) + i, reach: 'batch' as const, addedAt: 1 }))
  registry.setPlaybook(ws, { tests: 'suite', lines })
  await Promise.all([
    call(accept(a.id)),
    call({ ...list, method: 'playbook.suggestions.accept', params: { workspaceId: ws, id: b.id, reach: 'batch' } })
  ])
  const page = registry.getPlaybook(ws)
  expect(page?.tests).toBe('suite')
  expect(page?.lines).toHaveLength(12)
  expect(pageBase(null, page).his).toContain(b.text)
  expect(utf8Bytes(masterPlaybookBlock(null, page))).toBeLessThanOrEqual(MASTER_SHARE)
  expect(utf8Bytes(batchShare(pageBase(null, page).his!).join('\n'))).toBeLessThanOrEqual(BATCH_SHARE)
})

it('leaves a refused suggestion open when the page is full', async () => {
  const [{ id }] = (await call(list)).suggestions
  registry.setPlaybook(ws, {
    lines: Array.from({ length: PLAYBOOK_LINES_MAX }, (_, i) => ({ id: String(i), text: 'Line ' + i, reach: 'master', addedAt: 1 }))
  })
  await expect(call(accept(id))).rejects.toThrow(/already/)
  expect((await call(list)).suggestions[0].id).toBe(id)
})

it('rejects a preview that no longer meets its threshold', async () => {
  const [{ id }] = (await call(list)).suggestions
  db.prepare("DELETE FROM events WHERE session_id='a'").run()
  await expect(call(accept(id))).rejects.toThrow(/changed/)
  expect(registry.getPlaybook(ws)).toBeNull()
})

it('rolls the mark and page back together if the registry fails after writing', async () => {
  const [{ id }] = (await call(list)).suggestions
  const set = registry.setPlaybook.bind(registry)
  registry.setPlaybook = (workspaceId, page) => {
    set(workspaceId, page)
    expect(registry.getPlaybook(ws)?.lines).toHaveLength(1)
    throw new Error('failed after save')
  }
  await expect(call(accept(id))).rejects.toThrow('failed after save')
  expect(registry.getPlaybook(ws)).toBeNull()
  expect(db.prepare('SELECT * FROM playbook_suggestions').all()).toEqual([])
  expect((await call(list)).suggestions[0].id).toBe(id)
})
