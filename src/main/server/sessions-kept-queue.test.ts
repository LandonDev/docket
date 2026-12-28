import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StatementSync, type DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, UserTextBy } from '@shared/events'
import { coldPathFor, openDb, Store } from './db'
import { SendStoodDown, type DriverCtx, type DriverHandle, type SendOpts } from './drivers/types'
import { BootResumer } from './resumeAfterBoot'
import { MAYBE_UNREAD, SessionRegistry } from './sessions'

/**
 * A message in a thread's queue over a restart. The database is copied after every commit that moved a queue, an owed
 * start, the ledger, a row's status or a message's row, and each copy is a kill: a second registry opens it as the next
 * start would. What the harness had been handed by then is noted with it, so a message sent twice or by nobody shows.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
let sent: { id: string; text: string }[] = []
let bootFails = false
/** The harness answers and ends the turn by itself. */
let answers = true
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        if (bootFails) throw new Error('no harness')
        const id = ctx.session.id
        emits.set(id, ctx.emit)
        ctx.setNativeId('native-' + id)
        return {
          confirmsSteers: true,
          send: async (text: string, _files?: unknown, opts?: SendOpts) => {
            await Promise.resolve()
            if (opts?.still && !opts.still()) throw new SendStoodDown()
            sent.push({ id, text })
            ctx.emit({ type: 'status', status: 'running' })
            if (answers) setTimeout(() => settle(id, ctx.emit), 5)
          },
          interrupt: () => ctx.emit({ type: 'status', status: 'idle' }),
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))
const settle = (id: string, emit = emits.get(id)!): void => {
  emit({ type: 'assistant-text', text: 'done', delta: false } as AgentEvent)
  emit({ type: 'status', status: 'idle' })
}

const HIM: UserTextBy = { kind: 'owner' }
const wait = (ms = 25): Promise<void> => new Promise((r) => setTimeout(r, ms))
let root: string
let at: { db: DatabaseSync; store: Store; registry: SessionRegistry; path: string }
const shut: (() => Promise<void>)[] = []
function open(path: string): typeof at {
  const db = openDb(path)
  const store = new Store(db)
  const registry = new SessionRegistry(store)
  shut.push(async () => {
    await registry.close()
    db.close()
  })
  return { db, store, registry, path }
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-kept-queue-'))
  sent = []
  answers = false
  bootFails = false
  at = open(join(root, 'live.db'))
})
afterEach(async () => {
  for (const s of shut.splice(0)) await s()
  rmSync(root, { recursive: true, force: true })
})

/** What index.ts does at a boot, in its order. */
async function boot(path: string, ms = 60): Promise<typeof at> {
  answers = true
  const next = open(path)
  const resumed = next.registry.scheduler.holdForBoot(60_000)
  next.registry.resetStaleStatuses()
  next.registry.settleSteersAtBoot()
  const resumer = new BootResumer({ store: next.store, registry: next.registry, gapMs: 0, log: () => {} })
  // The scheduler looks before the resume runs: the host's admission wakes it (index.ts).
  await next.registry.scheduler.tick()
  await resumer.run().finally(resumed)
  await next.registry.sendKeptQueues?.(0)
  await wait(ms)
  return next
}

type Kill = { path: string; sent: string[] }
const files = (path: string): string[] => [path, `${path}-wal`, coldPathFor(path), `${coldPathFor(path)}-wal`]
const copy = (to: string): string => (files(at.path).forEach((f, i) => existsSync(f) && copyFileSync(f, files(to)[i]!)), to)
/** Every state a kill during `run` could leave. */
async function kills(run: () => Promise<void>): Promise<Kill[]> {
  const found: Kill[] = []
  const { db } = at
  const look = db.prepare(`SELECT (SELECT json_group_array(session_id || items) FROM saved_queues) || (SELECT json_group_array(session_id || state) FROM owed_starts) ||
    (SELECT json_group_array(session_id) FROM resume_after_boot) || (SELECT json_group_array(status) FROM sessions) || (SELECT count(*) FROM events WHERE payload LIKE '%user-text%') AS k`)
  let last = ''
  const run0 = StatementSync.prototype.run
  const exec0 = db.exec
  const note = (): void => {
    if (db.isTransaction) return
    const { k } = look.get() as { k: string }
    if (k === last) return
    last = k
    found.push({ path: copy(join(root, `kill-${found.length}.db`)), sent: sent.map((s) => s.text) })
  }
  const spy = vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args: unknown[]) {
    const out = Reflect.apply(run0, this, args) as ReturnType<typeof run0>
    note()
    return out
  } as typeof run0)
  db.exec = (sql: string) => {
    exec0.call(db, sql)
    if (sql === 'COMMIT') note()
  }
  try {
    note()
    await run()
  } finally {
    spy.mockRestore()
    db.exec = exec0
  }
  return found
}

const count = (texts: string[], words: string): number => texts.filter((t) => t.includes(words)).length
const texts = (): string[] => sent.map((s) => s.text)
const rowsOf = (store: Store, id: string, words: string): number => store.eventsAfter(id, 0).filter((r) => r.event.type === 'user-text' && r.event.text === words).length
const queueOf = (r: SessionRegistry, id: string): string[] => r.queueList(id).map((m) => m.text)
const doubted = (store: Store, id: string): boolean => store.eventsAfter(id, 0).some((r) => r.event.type === 'notice' && r.event.message === MAYBE_UNREAD)

async function working(words = 'build it'): Promise<string> {
  const s = await at.registry.create({ cwd: root, provider: 'claude' })
  await at.registry.send(s.id, words, { by: HIM })
  await wait()
  return s.id
}

/** Each kill, opened: every one of `words` reaches the harness once in all, with one row, or is said to be in doubt. */
async function onceEach(id: string, states: Kill[], words: string[], from = 0): Promise<{ inDoubt: number }> {
  let inDoubt = 0
  for (const [i, kill] of states.entries()) {
    if (i < from) continue
    sent = []
    const next = await boot(kill.path)
    const all = [...kill.sent, ...texts()]
    for (const w of words) {
      const n = count(all, w)
      if (n === 0 && doubted(next.store, id)) {
        inDoubt++
        expect(texts()[0]).toContain('may not have reached you')
      } else expect([i, w, n]).toEqual([i, w, 1])
      expect([i, w, rowsOf(next.store, id, w)]).toEqual([i, w, 1])
    }
    expect([i, queueOf(next.registry, id)]).toEqual([i, []])
    for (const s of shut.splice(1)) await s()
  }
  return { inDoubt }
}

describe('a queued message over a restart', () => {
  it('is saved before its sender is told, with its picks, files, order and writer, through edits, a delete and a reorder', async () => {
    const id = await working()
    const other: UserTextBy = { kind: 'thread', sessionId: 'other' }
    const file = { kind: 'file', name: 'a.txt', path: '/x/a.txt' } as never
    const add = (text: string, opts: object): string => {
      const r = at.registry.queueAdd(id, text, opts)
      expect((at.store.savedQueue(id) as { text: string }[]).map((m) => m.text)).toContain(text)
      return r.kind === 'queued' ? r.item.id : ''
    }
    const a = add('one', { by: HIM, attachments: [file], model: 'claude-opus-5-5', reasoning: 'high' })
    const b = add('two', { by: other, ask: true })
    const c = add('three', { by: HIM })
    const d = add('four', { by: HIM, forward: true })
    at.registry.queueUpdate(id, a, { text: 'one, edited' })
    at.registry.queueRemove(id, c)
    at.registry.queueReorder(id, [d, a, b])
    const list = at.registry.queueList(id)
    const next = open(copy(join(root, 'kill.db')))
    expect(next.registry.queueList(id)).toEqual(list)
    expect(list.map((m) => m.text)).toEqual(['four', 'one, edited', 'two'])
    expect([list[1]!.model, list[1]!.attachments, list[2]!.by, list[2]!.ask, list[0]!.forward]).toEqual(['claude-opus-5-5', [file], other, true, true])
  })

  it('behind a running turn: the turn is brought back first, then the words go in order', async () => {
    const id = await working()
    at.registry.queueAdd(id, 'WORD one', { by: HIM })
    at.registry.queueAdd(id, 'WORD two', { by: HIM })
    sent = []
    await boot(copy(join(root, 'kill.db')))
    expect(texts().map((t) => /<host-restarted>|WORD \w+/.exec(t)?.[0])).toEqual(['<host-restarted>', 'WORD one', 'WORD two'])
  })

  it('a planned update: the parked turn comes back first, then the word queued before and the one typed while it waited', async () => {
    const id = await working()
    at.registry.queueAdd(id, 'WORD one', { by: HIM })
    at.registry.closeTurns(true)
    await at.registry.parkForUpdate(id, [], Date.now())
    expect(await at.registry.send(id, 'WORD two', { by: HIM })).toBe('queued')
    at.registry.recordForResume()
    await at.registry.close()
    sent = []
    const next = await boot(copy(join(root, 'after.db')))
    await vi.waitFor(() => expect(count(texts(), 'WORD two')).toBe(1), 5_000)
    await wait()
    expect(texts().map((t) => /<host-restarted>|WORD \w+/.exec(t)?.[0])).toEqual(['<host-restarted>', 'WORD one', 'WORD two'])
    expect([rowsOf(next.store, id, 'WORD one'), rowsOf(next.store, id, 'WORD two'), queueOf(next.registry, id), doubted(next.store, id)]).toEqual([1, 1, [], false])
  })

  it('a kill anywhere from the settle to the end of its turn: never lost in silence, never sent twice', async () => {
    const id = await working()
    at.registry.queueAdd(id, 'WORD one', { by: HIM })
    at.registry.queueAdd(id, 'WORD two', { by: { kind: 'thread', sessionId: 'other' } })
    const states = await kills(async () => {
      settle(id)
      await wait()
      settle(id)
      await wait()
      settle(id)
      await wait()
    })
    expect(states.length).toBeGreaterThan(10)
    const { inDoubt } = await onceEach(id, states, ['WORD one', 'WORD two'])
    // One state for each: past the driver's last check, before the harness had it.
    expect(inDoubt).toBe(2)
  })

  it('a message another thread wrote, cut on its way: the writer reads of it with its next turn, and is not woken', async () => {
    const id = await working()
    const writer = (await at.registry.create({ cwd: root, provider: 'claude', title: 'the writer' })).id
    // An earlier steer nobody confirmed: the boot stamps it, after the message below.
    at.registry.queueAdd(id, 'an old steer', { steer: true, by: HIM })
    await wait()
    at.registry.queueAdd(id, 'WORD one', { by: { kind: 'thread', sessionId: writer } })
    const states = await kills(async () => {
      settle(id)
      await wait(40)
    })
    let told = 0
    for (const kill of states) {
      sent = []
      const next = await boot(kill.path)
      expect(sent.filter((s) => s.id === writer)).toEqual([])
      const lines = next.registry.heldNotices(writer).filter((t) => t.includes(id))
      expect(lines.length).toBe(doubted(next.store, id) ? 1 : 0)
      if (lines.length) {
        told++
        await next.registry.send(writer, 'and now?', { by: HIM })
        await wait()
        expect(sent.find((s) => s.id === writer)?.text).toContain(lines[0])
      }
      for (const s of shut.splice(1)) await s()
    }
    expect(told).toBeGreaterThan(0)
  })

  it('Send now into a running turn, a kill anywhere: once, and the turn it cut is still brought back', async () => {
    const id = await working()
    at.registry.queueAdd(id, 'WORD one', { by: HIM })
    const states = await kills(async () => {
      await at.registry.queueSteer(id, at.registry.queueList(id)[0]!.id)
      await wait()
    })
    for (const [i, kill] of states.entries()) {
      sent = []
      const next = await boot(kill.path)
      const unread = next.store.eventsAfter(id, 0).some((r) => r.event.type === 'steer' && r.event.state === 'failed')
      const n = count([...kill.sent, ...texts()], 'WORD one')
      expect([i, count(texts(), '<host-restarted>'), n === 1 || (n === 0 && (unread || doubted(next.store, id)))]).toEqual([i, 1, true])
    }
  })

  it('a thread at rest with words waiting sends them at the boot, one thread at a time and never past the running cap', async () => {
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const id = await working()
      at.registry.queueAdd(id, `WORD ${i}`, { by: HIM })
      ids.push(id)
    }
    // The kill came between the settle's status and the release.
    at.db.exec(`UPDATE sessions SET status = 'idle'; DELETE FROM resume_after_boot`)
    sent = []
    let cap = 2
    const next = open(copy(join(root, 'kill.db')))
    next.registry.admission = { cap: () => cap, memoryLow: () => false }
    next.registry.resetStaleStatuses()
    expect(texts()).toEqual([])
    const going = next.registry.sendKeptQueues(40)
    await wait(20)
    expect(texts().filter((t) => t.includes('WORD'))).toHaveLength(1)
    await going
    await wait()
    expect(texts().filter((t) => t.includes('WORD'))).toHaveLength(2)
    expect(next.store.getSession(ids.find((id) => !sent.some((s) => s.id === id))!)?.status).toBe('queued')
    cap = 3
    await next.registry.scheduler.tick()
    await vi.waitFor(() => expect([0, 1, 2].map((i) => count(texts(), `WORD ${i}`))).toEqual([1, 1, 1]))
  })

  it('his message typed before the kept words went goes behind them', async () => {
    const id = await working()
    at.registry.queueAdd(id, 'WORD one', { by: HIM })
    at.db.exec(`UPDATE sessions SET status = 'idle'; DELETE FROM resume_after_boot`)
    sent = []
    answers = true
    const next = open(copy(join(root, 'kill.db')))
    next.registry.resetStaleStatuses()
    await next.registry.send(id, 'WORD later', { by: HIM })
    await vi.waitFor(() => expect(texts()).toHaveLength(2))
    expect(texts().map((t) => /WORD \w+/.exec(t)?.[0])).toEqual(['WORD one', 'WORD later'])
  })

  it('wakes nothing: a paused thread waits for his Resume, a stopped, failed, refused or archived one for him, a deleted one keeps nothing', async () => {
    const paused = await working()
    await at.registry.pauseRun(paused)
    at.registry.queueAdd(paused, 'WORD paused', { by: HIM })
    const [stopped, failed, archived, deleted, stoodDown] = [await working(), await working(), await working(), await working(), await working()]
    for (const id of [stopped, failed, archived, deleted, stoodDown]) at.registry.queueAdd(id, `WORD ${id}`, { by: HIM })
    at.db.exec(`UPDATE sessions SET status = 'stopped' WHERE id = '${stopped}'; UPDATE sessions SET status = 'error' WHERE id = '${failed}'; UPDATE sessions SET status = 'idle', archived = 1 WHERE id = '${archived}'; UPDATE sessions SET status = 'idle' WHERE id = '${stoodDown}'; DELETE FROM resume_after_boot`)
    ;(at.registry as unknown as { recordStop(id: string): void }).recordStop(stoodDown)
    await at.registry.delete(deleted)
    expect(at.store.savedQueue(deleted)).toBeNull()
    // The harness refuses its start: the words go back with the reason on the row.
    const refused = (await at.registry.create({ cwd: root, provider: 'claude' })).id
    await at.registry.send(refused, 'go', { by: HIM })
    await wait()
    at.registry.queueAdd(refused, 'WORD refused', { by: HIM })
    const handOff = (at.registry as unknown as { handOff(id: string, item: unknown): { back(e?: unknown): void } }).handOff.bind(at.registry)
    const q = (at.registry as unknown as { queues: Map<string, unknown[]> }).queues
    const item = q.get(refused)!.shift()
    at.store.updateSession(refused, { status: 'idle' })
    at.store.clearResumeAfterBoot([refused])
    handOff(refused, item).back(new Error('refused'))
    sent = []
    const next = await boot(copy(join(root, 'kill.db')))
    expect(texts()).toEqual([])
    for (const id of [paused, stopped, failed, archived, stoodDown, refused]) expect(queueOf(next.registry, id)).toHaveLength(1)
    await next.registry.setArchived(archived, false)
    await next.registry.resumePausedRun(paused)
    await vi.waitFor(() => expect([count(texts(), 'WORD paused'), count(texts(), `WORD ${archived}`)]).toEqual([1, 1]))
  })

  it('an archived thread with kept words, brought back by his message, another thread\'s or his Send on a card: all go, once each and in order', async () => {
    const other: UserTextBy = { kind: 'thread', sessionId: 'other' }
    const report = { agentId: 'work', title: 'Work', status: 'notice', text: 'REPORT of the card' } as never
    type Door = (r: SessionRegistry, id: string) => unknown
    const send = (by: UserTextBy): Door => (r, id) => r.send(id, 'WORD later', { by })
    const card: Door = (r, id) => (r.revive(id), r.deliverAgentReport(id, report))
    const doors: Record<string, [Door, string[]]> = {
      'his message': [send(HIM), ['WORD one', 'WORD two', 'WORD later']],
      'his message, queued': [(r, id) => r.queueAdd(id, 'WORD later', { by: HIM }), ['WORD one', 'WORD two', 'WORD later']],
      "another thread's": [send(other), ['WORD one', 'WORD two', 'WORD later']],
      'his message behind a /compact': [send(HIM), ['/compact', 'WORD two', 'WORD later']],
      "another thread's behind a /compact": [send(other), ['/compact', 'WORD two', 'WORD later']],
      'a card': [card, ['REPORT', 'WORD one', 'WORD two']],
      'a card, his message before the result': [(r, id) => (r.revive(id), send(HIM)(r, id), r.deliverAgentReport(id, report)), ['WORD one', 'REPORT', 'WORD two', 'WORD later']]
    }
    for (const [name, [door, expected]] of Object.entries(doors)) {
      answers = false
      const id = await working()
      at.registry.queueAdd(id, name.includes('/compact') ? '/compact' : 'WORD one', { by: HIM })
      at.registry.queueAdd(id, 'WORD two', { by: other })
      at.db.exec(`UPDATE sessions SET status = 'idle', archived = 1 WHERE id = '${id}'; DELETE FROM resume_after_boot`)
      sent = []
      const next = await boot(copy(join(root, `kill-${id}.db`)))
      expect([name, texts(), next.store.getSession(id)?.archived]).toEqual([name, [], true])
      await door(next.registry, id)
      await wait(150)
      expect([name, texts().flatMap((t) => t.match(/WORD \w+|REPORT|^\/compact$/g) ?? [])]).toEqual([name, expected])
      expect([name, queueOf(next.registry, id), next.store.getSession(id)?.archived ?? false]).toEqual([name, [], false])
      for (const w of expected.filter((e) => e.startsWith('WORD'))) expect([name, w, rowsOf(next.store, id, w)]).toEqual([name, w, 1])
      await at.registry.delete(id)
      for (const s of shut.splice(1)) await s()
    }
  })

  it('a message true only at its moment is not kept; the words beside it are', async () => {
    const id = await working()
    at.registry.queueAdd(id, 'a nudge', { passing: true })
    at.registry.queueAdd(id, 'WORD one', { by: HIM })
    expect((at.store.savedQueue(id) as { text: string }[]).map((m) => m.text)).toEqual(['WORD one'])
    expect(queueOf(at.registry, id)).toEqual(['a nudge', 'WORD one'])
  })

  it('a report parked for the thread rides once with the kept words', async () => {
    const id = await working()
    at.registry.queueAdd(id, 'WORD one', { by: HIM })
    at.registry.deliverAgentReport(id, { agentId: 'child', title: 'child', status: 'idle', text: 'REPORT of the child' } as never)
    sent = []
    await boot(copy(join(root, 'kill.db')), 120)
    expect([count(texts(), 'WORD one'), count(texts(), 'REPORT of the child')]).toEqual([1, 1])
  })

  it('a /compact in the queue still compacts, alone and in its place, before the words behind it', async () => {
    for (const cut of [true, false]) {
      const id = await working()
      at.registry.queueAdd(id, '/compact', { by: HIM })
      at.registry.queueAdd(id, 'WORD after', { by: HIM })
      if (!cut) at.db.exec(`UPDATE sessions SET status = 'idle'; DELETE FROM resume_after_boot`)
      sent = []
      await boot(copy(join(root, `kill-${cut}.db`)), 120)
      const mine = sent.filter((s) => s.id === id).map((s) => /<host-restarted>|^\/compact$|WORD after/.exec(s.text)?.[0])
      expect(mine).toEqual([...(cut ? ['<host-restarted>'] : []), '/compact', 'WORD after'])
      await at.registry.delete(id)
      for (const s of shut.splice(1)) await s()
      answers = false
    }
  })
})
