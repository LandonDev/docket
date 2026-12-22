import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, Attachment, EventRow, SessionMeta, UserTextBy } from '@shared/events'
import { SISTER_REFUSED } from '@shared/sister'
import { appListThreads, appReadThread, bridgeCallRefusal, setAppToolsRegistry } from '../apptools'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle, SendOpts } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { SessionRegistry } from '../sessions'
import { Sisters } from './open'

/**
 * A sister on a real registry and store, with a fake driver (docs/agents/sister.md): she is in no list, no search,
 * no listener but her own and no thread's read; no host text reaches her turn; her finish wakes nobody; she cannot
 * be pinned, adopted or ordered; she holds no running slot; and she follows her master.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
const started = new Map<string, SessionMeta>()

vi.mock('../drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      const id = ctx.session.id
      emits.set(id, ctx.emit)
      started.set(id, ctx.session)
      return {
        confirmsSteers: true,
        send: async (text: string, _attachments?: Attachment[], _opts?: SendOpts) => {
          sends.set(id, [...(sends.get(id) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        whisper: async () => true,
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse') } }
})

const OWNER: UserTextBy = { kind: 'owner' }
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let sisters: Sisters
let detach: () => void

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-sister-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  setAppToolsRegistry(registry)
  registry.sisterReady = () => true
  registry.sisterLead = async () => ({ text: '<batch-now>\nthe batch\n</batch-now>', heard: () => {} })
  sisters = new Sisters({ registry: registry as never, store })
  detach = sisters.attach()
  emits.clear()
  sends.clear()
  started.clear()
})
afterEach(async () => {
  detach()
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function masterThread(): Promise<SessionMeta> {
  const path = join(root, 'repo')
  mkdirSync(path, { recursive: true })
  const ws = await registry.createWorkspace(path, 'Repo')
  const m = await registry.create({ threadType: 'chat', workspaceId: ws.id, provider: 'claude', model: 'claude-opus-5-5', title: 'Ship it', master: true })
  return registry.get(m.id)!
}
async function masterThread2(): Promise<SessionMeta> {
  const m = await registry.create({ threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: 'Another', master: true })
  return registry.get(m.id)!
}
async function ask(master: SessionMeta, text = 'Where is the build at?'): Promise<string> {
  // She takes one question at a time: the one before is over first.
  const was = store.sisterFor(master.id)
  if (was && emits.get(was)) {
    emits.get(was)!({ type: 'status', status: 'idle' })
    await settle()
  }
  await sisters.open(master.id, text, OWNER)
  await settle()
  return store.sisterFor(master.id)!
}

describe('the sister is hidden', () => {
  it('is made at the first question, once, tied to her master and in no list', async () => {
    const master = await masterThread()
    expect(store.sisterFor(master.id)).toBeNull()
    const id = await ask(master)
    await ask(master, 'And the review?')
    expect(store.sistersOf(master.id)).toEqual([id])
    expect(registry.sisterOf(id)).toBe(master.id)
    expect(registry.list().map((s) => s.id)).not.toContain(id)
    expect(registry.list({ archived: undefined }).map((s) => s.id)).not.toContain(id)
    expect(registry.list({ sisters: true }).map((s) => s.id)).toContain(id)
    expect(store.sessionsOfWorkspace(master.workspaceId!).map((s) => s.id)).not.toContain(id)
    expect((await appListThreads(registry, master, true)).map((t) => t.threadId)).not.toContain(id)
  })

  it('reaches no meta or row listener but her own', async () => {
    const master = await masterThread()
    const metas: string[] = []
    const rows: string[] = []
    const hers: string[] = []
    registry.onMeta((m) => metas.push(m.id))
    registry.onEvent((r) => rows.push(r.sessionId))
    registry.onSisterEvent((r: EventRow) => hers.push(r.sessionId))
    const id = await ask(master)
    emits.get(id)!({ type: 'assistant-text', text: 'It is on review.', delta: false })
    emits.get(id)!({ type: 'turn-complete' } as AgentEvent)
    emits.get(id)!({ type: 'status', status: 'idle' })
    await settle()
    expect(metas).not.toContain(id)
    expect(rows).not.toContain(id)
    expect(hers).toContain(id)
  })

  it('is found by no search and read by no thread', async () => {
    const master = await masterThread()
    const id = await ask(master, 'zebracrossing question')
    emits.get(id)!({ type: 'assistant-text', text: 'zebracrossing answer', delta: false })
    await settle()
    const hits = await store.searchEvents({ query: 'zebracrossing' })
    expect(hits.hits.map((h) => h.sessionId)).not.toContain(id)
    expect(await appReadThread(registry, id, master)).toBeNull()
    expect(await appReadThread(registry, id)).toBeNull()
  })

  it('an answer from the lead alone names no source, and a second question waits while she answers', async () => {
    const master = await masterThread()
    const id = await ask(master)
    await expect(sisters.open(master.id, 'And this?', OWNER)).rejects.toThrow(/answering/)
    expect(sends.get(id)).toHaveLength(1)
    emits.get(id)!({ type: 'assistant-text', text: 'It is on review.', delta: false })
    emits.get(id)!({ type: 'turn-complete' } as AgentEvent)
    emits.get(id)!({ type: 'status', status: 'idle' })
    await settle()
    expect(sisters.view(master.id).exchanges.at(-1)!.sources).toEqual([])
  })

  it('holds no running slot', async () => {
    const master = await masterThread()
    const id = await ask(master)
    expect(registry.liveIds().has(id)).toBe(false)
  })

  it('makes no bridge call', async () => {
    const master = await masterThread()
    const id = await ask(master)
    for (const method of ['app.startThread', 'app.updateNotes', 'app.postStatus', 'app.readThread', 'mac.run', 'mac.writeFile'])
      expect(bridgeCallRefusal(method, { sessionId: id, appToken: 'x' }, null, () => [])).toMatch(/not available to a sister/)
  })
})

describe('the sister is quiet', () => {
  it('hears his question and her lead alone: no house rules, no batch block, no held host lines', async () => {
    const master = await masterThread()
    const id = await ask(master, 'What landed overnight?')
    const sent = sends.get(id)!
    expect(sent).toHaveLength(1)
    expect(sent[0]).toBe('<batch-now>\nthe batch\n</batch-now>\n\nWhat landed overnight?')
    // A host line meant for a thread (a notes reminder, a rules change) is dropped, never held for her next turn.
    registry.whisper(id, 'NOTES REMINDER')
    emits.get(id)!({ type: 'status', status: 'idle' })
    await settle()
    await sisters.open(master.id, 'And now?', OWNER)
    await settle()
    expect(sends.get(id)!.at(-1)).not.toContain('NOTES REMINDER')
    expect(await registry.whisperLive(id, 'x')).toBe(false)
  })

  it('is never resumed by the host', async () => {
    const master = await masterThread()
    const id = await ask(master)
    expect(await registry.resumeStopped(id)).toBe(false)
    expect(registry.recordForResume()).not.toContain(id)
  })

  it('her finish wakes nobody: the master hears no row', async () => {
    const master = await masterThread()
    const before = registry.eventsAfter(master.id, 0).length
    const id = await ask(master)
    emits.get(id)!({ type: 'assistant-text', text: 'Done.', delta: false })
    emits.get(id)!({ type: 'turn-complete' } as AgentEvent)
    emits.get(id)!({ type: 'status', status: 'idle' })
    await settle(60)
    expect(registry.eventsAfter(master.id, 0).length).toBe(before)
    expect(sends.get(master.id)).toBeUndefined()
  })
})

describe('the sister takes no order', () => {
  it('cannot be pinned, adopted, or made a master of a batch', async () => {
    const master = await masterThread()
    const id = await ask(master)
    expect(() => registry.setMaster(id, true)).toThrow(SISTER_REFUSED)
    expect(() => registry.setBatchMembership(id, master.id)).toThrow(SISTER_REFUSED)
    const other = await registry.create({ threadType: 'chat', provider: 'claude', title: 'Other' })
    expect(() => registry.setBatchMembership(other.id, id)).toThrow(SISTER_REFUSED)
  })

  it('refuses a provider that cannot be kept from its shell', async () => {
    const master = await masterThread()
    const id = await ask(master)
    emits.get(id)!({ type: 'status', status: 'idle' })
    await settle()
    await registry.restart(id).catch(() => {})
    started.delete(id)
    // Asked for codex, the send is refused in his words before anything is stored or started.
    await expect(registry.send(id, 'again', { by: OWNER, provider: 'codex', model: 'gpt-6.3-astra' })).rejects.toThrow(/Claude models only/)
    // A row moved to codex by any other path boots nothing: the last check before a process.
    store.updateSession(id, { provider: 'codex', model: 'gpt-6.3-astra' })
    await registry.send(id, 'again', { by: OWNER }).catch(() => {})
    await settle()
    expect(started.get(id)).toBeUndefined()
  })
})

describe('the sister follows her master', () => {
  it('is archived with her master and restored with it', async () => {
    const master = await masterThread()
    const id = await ask(master)
    emits.get(id)!({ type: 'status', status: 'idle' })
    await registry.setArchived(master.id, true)
    await settle(60)
    expect(store.getSession(id)?.archived).toBe(true)
    await registry.setArchived(master.id, false)
    await settle(60)
    expect(store.getSession(id)?.archived).toBe(false)
  })

  it('is deleted with her master', async () => {
    const master = await masterThread()
    const id = await ask(master)
    emits.get(id)!({ type: 'status', status: 'idle' })
    await registry.delete(master.id)
    await settle(60)
    expect(store.rowExists(id)).toBe(false)
  })

  it('Undo of Start over brings her answers back, unless a newer sister took her place', async () => {
    const master = await masterThread()
    const first = await ask(master)
    emits.get(first)!({ type: 'status', status: 'idle' })
    await sisters.startOver(master.id)
    expect(sisters.view(master.id).exists).toBe(false)
    await sisters.restore(master.id)
    expect(store.sisterFor(master.id)).toBe(first)
    expect(sisters.view(master.id).exchanges).toHaveLength(1)
    await expect(sisters.restore(master.id)).rejects.toThrow(/newer answers/)
    const other = await masterThread2()
    await expect(sisters.restore(other.id)).rejects.toThrow(/nothing to bring back/)
  })

  it('Start over archives her; the next question makes a new one', async () => {
    const master = await masterThread()
    const first = await ask(master)
    emits.get(first)!({ type: 'status', status: 'idle' })
    await sisters.startOver(master.id)
    const second = await ask(master, 'Fresh question')
    expect(second).not.toBe(first)
    expect(store.getSession(first)?.archived).toBe(true)
  })
})

describe('her model and who may have her', () => {
  it('runs on the master\'s model, following it, until he picks another', async () => {
    const master = await masterThread()
    expect(sisters.runsOn(registry.get(master.id)!)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' })
    store.updateSession(master.id, { model: 'claude-fable-5-2' })
    expect(sisters.runsOn(registry.get(master.id)!)).toMatchObject({ model: 'claude-fable-5-2' })
    sisters.setPick(master.id, { same: false, model: 'claude-opus-5-5', reasoning: 'high' })
    expect(sisters.runsOn(registry.get(master.id)!)).toMatchObject({ model: 'claude-opus-5-5', reasoning: 'high' })
    expect(() => sisters.setPick(master.id, { same: false, model: 'gpt-6.3-astra' })).toThrow(/Claude models only/)
  })

  it('a master on a harness she cannot use gets her on a Claude model', async () => {
    const master = await masterThread()
    store.updateSession(master.id, { provider: 'codex', model: 'gpt-6.3-astra' })
    expect(sisters.runsOn(registry.get(master.id)!).provider).toBe('claude')
  })

  it('only a master has one, and a withheld sector has none', async () => {
    const plain = await registry.create({ threadType: 'chat', provider: 'claude', title: 'Plain' })
    await expect(sisters.open(plain.id, 'hi', OWNER)).rejects.toThrow(/Only a master/)
    const master = await masterThread()
    const fenced = new Sisters({ registry: registry as never, store, withheld: () => 'No sister on this job: its sector is withheld.' })
    await expect(fenced.open(master.id, 'hi', OWNER)).rejects.toThrow(/withheld/)
    expect(store.sisterFor(master.id)).toBeNull()
    const id = await ask(master)
    await expect(sisters.open(id, 'a sister of a sister', OWNER)).rejects.toThrow()
  })
})
