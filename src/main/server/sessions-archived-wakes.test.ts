import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { openDb, Store } from './db'
import { orchSendToAgent, orchWaitForAgent, setOrchestrationRegistry } from './orchestration'
import { BootResumer } from './resumeAfterBoot'
import { KEPT_WHILE_ARCHIVED, LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'
import { movedClock } from './testClock'

/** One controlled driver: every start hands back its emit, every send is recorded. */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string }[] = []
/** A harness boot waits on this. */
const boot: { gate: Promise<void> } = { gate: Promise.resolve() }
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { session: { id: string }; emit: (event: AgentEvent) => void }) => {
        await boot.gate
        emits.set(ctx.session.id, ctx.emit)
        return {
          send: async (text: string) => void sends.push({ id: ctx.session.id, text }),
          interrupt: () => {},
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))
const sleep = movedClock()
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let now: number
let room: boolean
/** When the gateway says the cap lifts. */
let lifts: number | null

const gateway = (): AccountRouter => ({
  routeFor: (meta, pin) => ({ route: { account: pin?.name ?? 'a@x.com', pin: pin !== null }, current: meta.account ?? 'a@x.com' }),
  failover: async () => null,
  hasRoom: () => room,
  roomElsewhere: () => room,
  capLiftsAt: () => lifts,
  opensAt: () => (room ? null : now + 3_600_000)
})
function open(): void {
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.limitClock = () => now
  registry.limits = gateway()
  setOrchestrationRegistry(registry)
}
/** The host goes down and comes back: what it owes is resumed as at a real boot. */
async function restart(): Promise<void> {
  await registry.close()
  db.close()
  emits.clear()
  sends.length = 0
  open()
  await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
  registry.startLimitResumer(1e9)
  await settle()
  await registry.resumer.tick()
  await settle()
}

beforeEach(async () => {
  emits.clear()
  sends.length = 0
  boot.gate = Promise.resolve()
  room = false
  lifts = null
  now = Date.now()
  root = await mkdtemp(join(tmpdir(), 'tc-archived-wakes-'))
  open()
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const LIMIT: AgentEvent = { type: 'error', message: "You've hit your limit", limit: { window: '5h' } }
const report = { agentId: 'x', title: 'X', status: 'done', text: 'the report' }
const say = (id: string, ...events: AgentEvent[]) => events.forEach((event) => emits.get(id)!(event))
const status = (status: 'running' | 'idle' | 'error'): AgentEvent => ({ type: 'status', status })

async function thread(params: Partial<Parameters<SessionRegistry['create']>[0]> = {}): Promise<string> {
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', ...params })
  await registry.send(session.id, 'hello')
  say(session.id, status('running'))
  return session.id
}
async function rested(): Promise<string> {
  const id = await thread()
  say(id, status('idle'))
  await sleep(20)
  return id
}
async function limited(id: string): Promise<void> {
  say(id, status('running'), LIMIT, status('idle'))
  await settle()
}
/** Archived, with what came before forgotten: what is sent from here on is the app's own. */
async function shelve(id: string): Promise<void> {
  await registry.setArchived(id, true)
  sends.length = 0
}
const sent = (id: string) => sends.filter((s) => s.id === id).map((s) => s.text)
const parked = () => store.listParkedReports().map((p) => p.sessionId)

describe('the app never continues an archived thread by itself', () => {
  it('a report starts no turn: it is on disk, a restart keeps it, and it goes in once he writes there again', async () => {
    const id = await rested()
    await shelve(id)
    registry.deliverAgentReport(id, report)
    await settle()
    expect(sent(id)).toEqual([])
    expect(parked()).toEqual([id])
    await restart()
    expect(sent(id)).toEqual([])
    expect(parked()).toEqual([id])
    // His own message is taken as ever: it brings the thread back, and the report follows it.
    await registry.send(id, 'go on', { by: { kind: 'owner' } })
    expect(registry.get(id)?.archived).toBeFalsy()
    say(id, status('running'), status('idle'))
    await settle()
    expect(sent(id)[0]).toContain('go on')
    expect(sent(id).join('\n')).toContain('the report')
    expect(parked()).toEqual([])
  })

  it('a usage cap that lifts wakes nothing archived meanwhile', async () => {
    const id = await rested()
    lifts = Date.now() + 3_000
    await limited(id)
    registry.deliverAgentReport(id, report)
    await shelve(id)
    await sleep(5_000)
    expect(sent(id)).toEqual([])
    expect(parked()).toEqual([id])
  })

  it('archived while the harness for a report boots: the report stays kept', async () => {
    const id = await rested()
    await registry.setArchived(id, true)
    await registry.setArchived(id, false)
    sends.length = 0
    let go = (): void => {}
    boot.gate = new Promise((resolve) => (go = resolve))
    registry.deliverAgentReport(id, report)
    await sleep(20)
    const archiving = registry.setArchived(id, true)
    go()
    await archiving
    await settle()
    expect(sent(id)).toEqual([])
    expect(parked()).toEqual([id])
  })

  it.each([true, false])('a usage limit with the resume setting %s: none when room returns, none after a restart', async (resume) => {
    registry.setLimitSettings({ resume })
    const id = await rested()
    const open = await rested()
    await limited(id)
    await limited(open)
    await shelve(id)
    room = true
    now += 3_700_000
    await registry.resumer.tick()
    await settle()
    expect(sent(id)).toEqual([])
    expect(sent(open)).toHaveLength(resume ? 1 : 0)
    await restart()
    expect(sent(id)).toEqual([])
  })

  it('a host restart in the middle of its turn', async () => {
    const id = await thread()
    const open = await thread()
    // The archived bit beside a turn the restart cut, as a death in the middle of the archive leaves it.
    store.updateSession(id, { archived: true })
    await restart()
    expect(sent(id)).toEqual([])
    expect(sent(open)).toHaveLength(1)
  })

  it('his Stop, and a start still owed', async () => {
    const stopped = await thread()
    await registry.interrupt(stopped)
    say(stopped, status('idle'))
    await shelve(stopped)
    const owed = await rested()
    registry.queueResume(owed, now)
    store.updateSession(owed, { archived: true })
    await restart()
    expect(sent(stopped)).toEqual([])
    expect(sent(owed)).toEqual([])
    expect(await registry.startQueued(owed)).toBe(false)
  })
})

describe('an archived thread and the threads around it', () => {
  it('a parent that waits on a subagent hears it end when the subagent is archived, with a report still parked for it', async () => {
    const parent = await thread()
    const kid = await thread({ parentId: parent })
    registry.deliverAgentReport(kid, report)
    const waiting = orchWaitForAgent(registry.get(parent)!, { agentId: kid })
    await sleep(20)
    await shelve(kid)
    expect(JSON.parse(await waiting)).toMatchObject({ agentId: kid, status: 'idle' })
    // A wait that starts now is answered at once too, and the subagent stays at rest.
    expect(JSON.parse(await orchWaitForAgent(registry.get(parent)!, { agentId: kid }))).toMatchObject({ agentId: kid, status: 'idle' })
    await settle()
    expect(sent(kid)).toEqual([])
  })

  it("another thread's message into it works as ever: it comes back, runs, and its parent hears the end", async () => {
    const parent = await rested()
    const kid = await thread({ parentId: parent })
    say(kid, status('idle'))
    await settle()
    say(parent, status('idle'))
    await shelve(kid)
    expect(await orchSendToAgent(registry.get(parent)!, kid, 'one thing more')).toBe('sent')
    expect(registry.get(kid)?.archived).toBeFalsy()
    expect(sent(kid).at(-1)).toContain('one thing more')
    say(kid, status('running'), status('idle'))
    await settle()
    expect(sent(parent).join('\n')).toContain('settled with status idle')
  })
})

describe('his press on what an archived thread left in the Outbox', () => {
  /** As the Outbox does it: the thread back in his list at the press, the result handed over once the act is done. */
  const press = (id: string, failed?: (err: unknown) => void): void => {
    registry.revive(id)
    registry.deliverAgentReport(id, report, { failed })
  }

  it('brings it back as his own message does, and it runs with what came back and with what waited there', async () => {
    const id = await rested()
    await shelve(id)
    registry.deliverAgentReport(id, { ...report, agentId: 'y', text: 'an older line' })
    await settle()
    expect(sent(id)).toEqual([])
    press(id)
    await settle()
    expect(registry.get(id)?.archived).toBeFalsy()
    expect(sent(id)).toHaveLength(1)
    expect(sent(id)[0]).toContain('the report')
    expect(sent(id)[0]).toContain('an older line')
    expect(parked()).toEqual([])
  })

  it('a second press while the first one wakes it starts no second turn', async () => {
    const id = await rested()
    await shelve(id)
    let open = (): void => {}
    boot.gate = new Promise((r) => (open = r))
    press(id)
    expect(registry.revive(id)).toBeNull()
    await sleep(20)
    open()
    await settle()
    expect(sent(id)).toHaveLength(1)
  })

  it('its folder is gone: the thread is in his list and says why, the press hears it, and the result is kept', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tc-archived-gone-'))
    const id = await thread({ cwd: dir })
    say(id, status('idle'))
    await sleep(20)
    await shelve(id)
    await rm(dir, { recursive: true, force: true })
    const failed = vi.fn()
    press(id, failed)
    await settle()
    expect(sent(id)).toEqual([])
    expect(failed.mock.calls.map(([err]) => (err as Error).message)).toEqual([`this thread's folder no longer exists: ${dir}`])
    expect(registry.get(id)).toMatchObject({ archived: false, status: 'error' })
    expect(parked()).toEqual([id])
  })

  it('archived again before the result comes: it stays archived, the result on disk', async () => {
    const id = await rested()
    await shelve(id)
    registry.revive(id)
    await registry.setArchived(id, true)
    const failed = vi.fn()
    registry.deliverAgentReport(id, report, { failed })
    await settle()
    expect(sent(id)).toEqual([])
    expect(registry.get(id)?.archived).toBe(true)
    expect(parked()).toEqual([id])
    expect(failed).not.toHaveBeenCalled()
  })
})

describe('Restore', () => {
  it('with no message: what waited stays on disk and goes in with his next one', async () => {
    const id = await rested()
    await shelve(id)
    registry.deliverAgentReport(id, report)
    await registry.setArchived(id, false)
    await settle()
    expect(sent(id)).toEqual([])
    expect(parked()).toEqual([id])
    await registry.send(id, 'where were we', { by: { kind: 'owner' } })
    say(id, status('running'), status('idle'))
    await settle()
    expect(sent(id).join('\n')).toContain('the report')
    expect(parked()).toEqual([])
  })

  /** The rows that say something was kept, and what each thread shows of itself. */
  const said = (id: string) => store.lastEvents(id, 50).filter((r) => r.event.type === 'notice' && r.event.message === KEPT_WHILE_ARCHIVED).length

  it('says so in the thread when a line waits there, a host restart between included, and starts nothing', async () => {
    const id = await rested()
    await shelve(id)
    registry.deliverAgentReport(id, report)
    await settle()
    expect(said(id)).toBe(0)
    await restart()
    await registry.setArchived(id, false)
    await settle()
    expect(said(id)).toBe(1)
    expect(sent(id)).toEqual([])
    expect(parked()).toEqual([id])
  })

  it('says nothing when nothing waits, a master of its own included, nor for a line that never shows as a row', async () => {
    const id = await rested()
    const master = await rested()
    store.updateSession(master, { isMaster: true })
    const quiet = await rested()
    for (const t of [id, master, quiet]) await shelve(t)
    registry.deliverAgentReport(quiet, { ...report, quiet: true })
    for (const t of [id, master, quiet]) await registry.setArchived(t, false)
    await settle()
    for (const t of [id, master, quiet]) {
      expect(registry.get(t)?.archived).toBeFalsy()
      expect(said(t)).toBe(0)
    }
  })

  it('says it once for two Restores with nothing between, however many lines came, and again once something else was written', async () => {
    const id = await rested()
    await shelve(id)
    registry.deliverAgentReport(id, report)
    await registry.setArchived(id, false)
    await shelve(id)
    registry.deliverAgentReport(id, { ...report, agentId: 'y', text: 'a second line' })
    await registry.setArchived(id, false)
    // A Restore of a thread that is not archived is none.
    await registry.setArchived(id, false)
    await settle()
    expect(said(id)).toBe(1)
    await registry.send(id, 'go on', { by: { kind: 'owner' } })
    say(id, status('running'), status('idle'))
    await settle()
    await shelve(id)
    registry.deliverAgentReport(id, report)
    await registry.setArchived(id, false)
    expect(said(id)).toBe(2)
  })

  it('his message and his press bring it back without the line: the turn they start reads what waited', async () => {
    const [wrote, pressed] = [await rested(), await rested()]
    for (const id of [wrote, pressed]) {
      await shelve(id)
      registry.deliverAgentReport(id, report)
    }
    await registry.send(wrote, 'go on', { by: { kind: 'owner' } })
    registry.revive(pressed)
    registry.deliverAgentReport(pressed, { ...report, agentId: 'y', text: 'the result' })
    say(wrote, status('running'), status('idle'))
    await settle()
    for (const id of [wrote, pressed]) {
      expect(registry.get(id)?.archived).toBeFalsy()
      expect(said(id)).toBe(0)
      expect(sent(id).join('\n')).toContain('the report')
    }
  })

  it('a failed last turn can still be continued after the line', async () => {
    const id = await rested()
    say(id, status('running'), { type: 'error', message: 'the connection broke' }, status('error'))
    await settle()
    expect(registry.get(id)?.canContinue).toBe(true)
    await shelve(id)
    registry.deliverAgentReport(id, report)
    await registry.setArchived(id, false)
    expect(said(id)).toBe(1)
    expect(registry.get(id)).toMatchObject({ canContinue: true, treeCanContinue: true })
  })
})
