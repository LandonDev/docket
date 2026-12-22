/**
 * What wakes a master, on a real registry with a fake claude driver
 * (quietWakes.ts quietWatchSettle; sessions.ts deliverAgentReport,
 * dropSettleReports): a batch thread woken by its own work that ends the
 * turn still watching parks its report without a wake; the report rides
 * the master's next turn, the newest one a thread; someone writing to the
 * thread, or its watch ending with no turn, is told; and a settle the
 * master has read through wait_for_agent or check_agent is not replayed at
 * its turn's end.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { Batches, setBatches } from './batch'
import { cancelMirrors } from './mirror'
import { orchCheckAgent, orchSendToAgent, orchWaitForAgent, setCrossHostAgents, setOrchestrationRegistry } from './orchestration'
import { quietWatchSettle } from './quietWakes'
import { CHILDREN_PREFIX, CrossHostAgents } from './crossHostAgents'
import type { ThreadWaitResult } from '../../shared/contract-crosshost'
import type { DriverCtx, DriverHandle } from './drivers/types'
import type { AgentEvent } from '../../shared/events'

const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()

vi.mock('./drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      const id = ctx.session.id
      emits.set(id, ctx.emit)
      return {
        whisper: async () => true,
        send: async (text: string) => {
          sends.set(id, [...(sends.get(id) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let batches: Batches
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-watch-settle-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
  batches.attach()
  setBatches(batches)
  emits.clear()
  sends.clear()
})
afterEach(async () => {
  cancelMirrors()
  setBatches(null)
  batches.dispose()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const status = (id: string): string | undefined => store.getSession(id)?.status
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
const to = (id: string, s: 'idle' | 'watching' | 'running'): void => emit(id, { type: 'status', status: s })
/** A turn ends behind background work the way the real driver ends it: turn-complete, then watching. */
const watch = (id: string): void => {
  emit(id, { type: 'turn-complete' } as AgentEvent)
  to(id, 'watching')
}
const reports = (texts: string[]): string[] => texts.filter((t) => t.includes('<subagent-report>'))
const heard = (id: string): string[] => sends.get(id) ?? []
/** The thread's harness starts a turn of its own (its command ended, a reminder came). */
const ownWake = (id: string): void => to(id, 'running')
const say = (id: string, text: string): void => emit(id, { type: 'assistant-text', text, delta: false } as AgentEvent)

async function pinnedMaster(): Promise<string> {
  const ws = await registry.createWorkspace(root, 'ws')
  const project = await registry.createProject(ws.id, 'P', 'local')
  const master = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'chat', title: 'Master' })
  registry.setMaster(master.id, true)
  await registry.send(master.id, 'open the batch')
  await settle()
  return master.id
}
/** A batch thread its master started: the brief is the master's message. */
async function child(masterId: string, title: string): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude', masterId, title })
  await registry.send(s.id, `work ${title}`, { by: { kind: 'thread', sessionId: masterId } })
  await settle()
  return s.id
}

describe('the rule', () => {
  it('is quiet only for a root thread that ends watching with nobody having written to it since its listeners last heard', () => {
    expect(quietWatchSettle({ parentId: null }, 'watching', false)).toBe(true)
    // Someone wrote; unknown since a restart; a subagent; any other end.
    expect(quietWatchSettle({ parentId: null }, 'watching', true)).toBe(false)
    expect(quietWatchSettle({ parentId: null }, 'watching', undefined)).toBe(false)
    expect(quietWatchSettle({ parentId: 'p' }, 'watching', false)).toBe(false)
    for (const end of ['idle', 'error', 'waiting', 'stopped'] as const) expect(quietWatchSettle({ parentId: null }, end, false)).toBe(false)
  })
})

describe("a batch thread that ends its turn still watching its own work", () => {
  it('wakes its master for the turn its brief started, then parks its own wakes; the next real wake carries the newest one', async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    const b = await child(master, 'B')
    to(master, 'idle')
    await settle()
    expect(status(master)).toBe('watching')
    const before = heard(master).length

    // The turn its master's brief started ends behind a build: the master hears it took the work up.
    say(a, 'Building; the gate runs in the background.')
    watch(a)
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
    expect(heard(master).at(-1)).toContain('batch thread "A"')
    expect(heard(master).at(-1)).toContain('settled with status watching')
    to(master, 'idle')
    await settle()

    // Its command ends, it looks, and waits again. Twice. Nobody is woken.
    ownWake(a)
    say(a, 'The gate is at step 2 of 5.')
    watch(a)
    await settle()
    ownWake(a)
    say(a, 'The gate is at step 4 of 5.')
    watch(a)
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
    expect(status(master)).toBe('watching')

    // Another thread finishes: one wake, with A's newest parked report beside B's and not its older one.
    emit(b, { type: 'turn-complete' } as AgentEvent)
    to(b, 'idle')
    await settle()
    expect(heard(master)).toHaveLength(before + 2)
    const wake = heard(master).at(-1)!
    expect(wake).toContain('batch thread "B"')
    expect(wake).toContain('The gate is at step 4 of 5.')
    // One report of A, the newest: the one parked before it gave way.
    expect(wake.match(/batch thread "A" \(/g)).toHaveLength(1)
    expect(wake.match(/settled with status watching/g)).toHaveLength(1)
  })

  it("is told when its master wrote to it since: the answer to an order is never parked", async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    to(master, 'idle')
    watch(a)
    await settle()
    to(master, 'idle')
    await settle()
    const before = heard(master).length
    ownWake(a)
    expect(await orchSendToAgent(registry.get(master)!, a, 'Stop the review and land.')).toBe('sent')
    say(a, 'Stopping the review; landing now.')
    watch(a)
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
    expect(heard(master).at(-1)).toContain('Stopping the review; landing now.')
  })

  it("is told when he wrote to it since", async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    to(master, 'idle')
    watch(a)
    await settle()
    to(master, 'idle')
    await settle()
    const before = heard(master).length
    await registry.send(a, 'use the other table', { by: { kind: 'owner' } })
    await settle()
    watch(a)
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
  })

  it('whose watch then ends with no turn: the master hears the end', async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    const b = await child(master, 'B')
    to(master, 'idle')
    watch(a)
    await settle()
    to(master, 'idle')
    await settle()
    ownWake(a)
    say(a, 'All done; the preview is still up.')
    watch(a)
    await settle()
    const before = heard(master).length
    // The preview is killed: watching to idle, no turn.
    to(a, 'idle')
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
    expect(heard(master).at(-1)).toContain('settled with status idle')
    expect(heard(master).at(-1)).toContain('All done; the preview is still up.')
    // Told once: the parked watching report gave way to it.
    expect(heard(master).at(-1)).not.toContain('settled with status watching')
    expect(status(b)).toBe('running')
  })

  it("whose watch then asks something, and goes on to end: the master hears both, the quiet watch before them notwithstanding", async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    to(master, 'idle')
    watch(a)
    await settle()
    to(master, 'idle')
    await settle()
    ownWake(a)
    say(a, 'Watching the batch.')
    watch(a)
    await settle()
    const before = heard(master).length
    // watching → waiting with no turn between: a settle of its own, never parked as the quiet watch was.
    emit(a, { type: 'status', status: 'waiting' })
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
    expect(heard(master).at(-1)).toContain('settled with status waiting')
    to(master, 'idle')
    await settle()
    // Answered, it runs on and ends idle (waiting is no turn edge): its last report wakes too.
    to(a, 'running')
    say(a, 'Done.')
    emit(a, { type: 'turn-complete' } as AgentEvent)
    to(a, 'idle')
    await settle()
    expect(heard(master)).toHaveLength(before + 2)
    expect(heard(master).at(-1)).toContain('settled with status idle')
  })

  it("a quiet watch that takes the place of a due report keeps the wake that report was owed", async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    to(master, 'idle')
    watch(a)
    await settle()
    to(master, 'idle')
    await settle()
    // The master orders A mid-turn of its own; A's answer is due, parked behind the master's turn.
    await registry.send(master, 'check on A', { by: { kind: 'owner' } })
    await settle()
    const before = heard(master).length
    ownWake(a)
    expect(await orchSendToAgent(registry.get(master)!, a, 'Land it.')).toContain('sent')
    say(a, 'Landing now.')
    watch(a)
    await settle()
    // Its short command ends and it watches again, quietly: that report replaces the due one, and stays due.
    ownWake(a)
    say(a, 'Landed; the preview is still up.')
    watch(a)
    await settle()
    expect(heard(master)).toHaveLength(before)
    to(master, 'idle')
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
    expect(heard(master).at(-1)).toContain('Landed; the preview is still up.')
  })

  it('a watch that ends with no turn after a settle the master did hear adds nothing, as before', async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    await child(master, 'B')
    to(master, 'idle')
    watch(a)
    await settle()
    to(master, 'idle')
    await settle()
    const before = heard(master).length
    to(a, 'idle')
    await settle()
    expect(reports(heard(master).slice(before))).toEqual([])
  })

  it("a parked report rides his own message to the master, and keeps no idle master's harness or watch", async () => {
    const master = await pinnedMaster()
    const a = await child(master, 'A')
    to(master, 'idle')
    watch(a)
    await settle()
    to(master, 'idle')
    await settle()
    ownWake(a)
    say(a, 'Still building.')
    watch(a)
    await settle()
    const before = heard(master).length
    await registry.send(master, 'where are we?', { by: { kind: 'owner' } })
    await settle()
    expect(heard(master)).toHaveLength(before + 1)
    expect(heard(master).at(-1)).toContain('Still building.')
    expect(heard(master).at(-1)!.endsWith('where are we?')).toBe(true)
  })
})

describe("a subagent's settle", () => {
  it('wakes its parent every time, watching or not: the parent may sleep on its reply', async () => {
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    await registry.send(parent.id, 'go')
    await settle()
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    to(parent.id, 'idle')
    watch(kid.id)
    await settle()
    expect(heard(parent.id)).toHaveLength(2)
    to(parent.id, 'idle')
    await settle()
    ownWake(kid.id)
    watch(kid.id)
    await settle()
    expect(heard(parent.id)).toHaveLength(3)
  })
})

describe('a settle the reader already holds', () => {
  async function busyParentWithSettledKid(): Promise<{ parent: string; kid: string }> {
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    await registry.send(parent.id, 'go')
    await settle()
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    // The kid ends while the parent is mid-turn and not waiting on it: its report is parked for the turn's end.
    say(kid.id, 'Found it: the cap is read twice.')
    emit(kid.id, { type: 'turn-complete' } as AgentEvent)
    to(kid.id, 'idle')
    await settle()
    return { parent: parent.id, kid: kid.id }
  }

  it("a marked code child's settle reaches its unfenced parent as its state alone; a plain code child's carries its reply (A R5-S1)", async () => {
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    const plain = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Plain' })
    const marked = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Marked' })
    db.prepare(`UPDATE sessions SET link_from = ? WHERE id = ?`).run(JSON.stringify({ host: '', workspaceId: 'w', by: 'thread' }), marked.id)
    store.updateSession(marked.id, { title: 'Marked' })
    expect(registry.get(marked.id)?.linkFrom?.by).toBe('thread')
    await registry.send(parent.id, 'go')
    await settle()
    for (const kid of [plain.id, marked.id]) {
      await registry.send(kid, 'work')
      await settle()
      say(kid, kid === marked.id ? 'Acme agreed to 40k for the export.' : 'The cap is read twice.')
      emit(kid, { type: 'turn-complete' } as AgentEvent)
      to(kid, 'idle')
      await settle()
    }
    to(parent.id, 'idle')
    await settle()
    const told = heard(parent.id).slice(1).join('\n')
    expect(told).toContain('The cap is read twice.')
    expect(told).not.toContain('40k')
    expect(told).toContain(`A thread kept to its job (${marked.id}) settled with status idle; app_read_thread reads it. Its words come as material`)
    expect(told).not.toContain('"Marked"')
  })

  it('is not replayed at the turn end once wait_for_agent has returned it', async () => {
    const { parent, kid } = await busyParentWithSettledKid()
    const got = JSON.parse(await orchWaitForAgent(registry.get(parent)!, { agentId: kid })) as { status: string; reply: string }
    expect(got).toMatchObject({ status: 'idle' })
    expect(got.reply).toContain('Found it: the cap is read twice.')
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(1)
    expect(status(parent)).toBe('idle')
  })

  it('is not replayed once check_agent has shown the settled agent', async () => {
    const { parent, kid } = await busyParentWithSettledKid()
    expect(JSON.parse(await orchCheckAgent(registry.get(parent)!, kid))).toMatchObject({ status: 'idle' })
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(1)
  })

  it('still wakes the parent when nothing read it', async () => {
    const { parent } = await busyParentWithSettledKid()
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(2)
    expect(heard(parent)[1]).toContain('Found it: the cap is read twice.')
  })

  it('two settles of one agent behind a busy parent: the newest alone is read', async () => {
    const { parent, kid } = await busyParentWithSettledKid()
    await registry.send(kid, 'look again')
    await settle()
    say(kid, 'Second look: it is read three times.')
    emit(kid, { type: 'turn-complete' } as AgentEvent)
    to(kid, 'idle')
    await settle()
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(2)
    expect(heard(parent)[1]).toContain('Second look: it is read three times.')
    expect(heard(parent)[1]!.match(/subagent "Kid"/g)).toHaveLength(1)
  })
})

describe("a far agent's settle the reader holds", () => {
  const FAR = `env_${'m'.repeat(22)}:s1`
  /** A busy parent with a far agent's settle parked for its turn's end, and the far host as `answer` says. */
  /** The far host's clock: the parked settle was read there at 100, and its reads answer at 200. */
  async function busyParentWithFarSettle(answer: { check?: string; wait: Record<string, unknown>; gaveUp?: boolean }): Promise<string> {
    setCrossHostAgents({
      isRemote: (id: string) => id === FAR,
      check: async (_caller: unknown, agentId: string, read?: (status: string, at?: number) => void) => {
        // The host answered live: a link that is down answers the last-seen state and tells nothing.
        if (answer.check) read?.(answer.check, 200)
        return JSON.stringify({ agentId, status: answer.check ?? 'running', ...(answer.check ? {} : { linkDown: true }) })
      },
      wait: async (_caller: unknown, agentId: string) => ({ agentId, title: 'Far', reply: '', ...answer.wait }),
      // A group's far result asked again as it returns (A R7-S4): this host answers it as it did.
      settledNow: async (_caller: unknown, _agentId: string, held: unknown) => held
    } as never)
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    await registry.send(parent.id, 'go')
    await settle()
    registry.deliverAgentReport(parent.id, { agentId: FAR, title: 'Far', status: 'idle', settle: true, fenced: false, settledAt: 100, ...(answer.gaveUp ? { gaveUp: true } : {}), text: '<subagent-report>Far: the cap is read twice.</subagent-report>' } as never)
    return parent.id
  }
  afterEach(() => setCrossHostAgents(null))

  it('is not replayed once check_agent read it live from its host', async () => {
    const parent = await busyParentWithFarSettle({ check: 'idle', wait: {} })
    await orchCheckAgent(registry.get(parent)!, FAR)
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(1)
  })

  it('still wakes the parent after a check that found the link down', async () => {
    const parent = await busyParentWithFarSettle({ wait: {} })
    await orchCheckAgent(registry.get(parent)!, FAR)
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(2)
    expect(heard(parent)[1]).toContain('Far: the cap is read twice.')
  })

  it('still wakes the parent after a wait that ended on a lost link, alone or beside a local agent', async () => {
    const parent = await busyParentWithFarSettle({ wait: { status: 'running', linkDown: true, note: 'the link dropped' } })
    expect(JSON.parse(await orchWaitForAgent(registry.get(parent)!, { agentId: FAR }))).toMatchObject({ linkDown: true })
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    emit(kid.id, { type: 'turn-complete' } as AgentEvent)
    to(kid.id, 'idle')
    await settle()
    await orchWaitForAgent(registry.get(parent)!, { agentIds: [kid.id, FAR], mode: 'all' })
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(2)
    expect(heard(parent)[1]).toContain('Far: the cap is read twice.')
    // The local agent's settle the wait returned is not replayed.
    expect(heard(parent)[1]).not.toContain('subagent "Kid"')
  })

  it('is not replayed once a wait returned it settled', async () => {
    const parent = await busyParentWithFarSettle({ wait: { status: 'idle', reply: 'Far: the cap is read twice.', settled: true, at: 200 } })
    await orchWaitForAgent(registry.get(parent)!, { agentId: FAR })
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(1)
  })

  it('a settle read after the wait read its first one stays parked: a group wait collects only what it carries (R2-S3)', async () => {
    // The far agent settled (A, read there at 100 by the wait's answer), then he asked it a follow-up from the other
    // device while the group wait went on: its second settle (B) was read there at 150 and parked here.
    const parent = await busyParentWithFarSettle({ wait: { status: 'idle', reply: 'A', settled: true, at: 100 } })
    registry.deliverAgentReport(parent, { agentId: FAR, title: 'Far', status: 'idle', settle: true, fenced: false, settledAt: 150, text: '<subagent-report>Far: B, the follow-up.</subagent-report>' } as never)
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    emit(kid.id, { type: 'turn-complete' } as AgentEvent)
    to(kid.id, 'idle')
    await settle()
    await orchWaitForAgent(registry.get(parent)!, { agentIds: [kid.id, FAR], mode: 'all' })
    to(parent, 'idle')
    await settle()
    expect(heard(parent)).toHaveLength(2)
    expect(heard(parent)[1]).toContain('Far: B, the follow-up.')
  })

  it('stays parked when the wait open for it comes back without it: a lost answer or a timeout (A R3-S2)', async () => {
    const lost = await busyParentWithFarSettle({ wait: { status: 'running', linkDown: true } })
    await orchWaitForAgent(registry.get(lost)!, { agentId: FAR })
    to(lost, 'idle')
    await settle()
    expect(heard(lost)).toHaveLength(2)
    expect(heard(lost)[1]).toContain('Far: the cap is read twice.')
    const gaveUp = await busyParentWithFarSettle({ wait: { status: 'watching', reply: '', settled: true, at: 200 }, gaveUp: true })
    await orchWaitForAgent(registry.get(gaveUp)!, { agentId: FAR })
    to(gaveUp, 'idle')
    await settle()
    expect(heard(gaveUp)).toHaveLength(2)
  })

  it("keeps a give-up report a live check read, and a settle an older host's answer names no time for", async () => {
    const gaveUp = await busyParentWithFarSettle({ check: 'stopped', wait: {}, gaveUp: true })
    await orchCheckAgent(registry.get(gaveUp)!, FAR)
    to(gaveUp, 'idle')
    await settle()
    expect(heard(gaveUp)).toHaveLength(2)
    const older = await busyParentWithFarSettle({ wait: { status: 'idle', reply: 'A', settled: true } })
    await orchWaitForAgent(registry.get(older)!, { agentId: FAR })
    to(older, 'idle')
    await settle()
    expect(heard(older)).toHaveLength(2)
  })
})

describe('one far settle, one report (A R4-S1)', () => {
  const MAC = `env_${'m'.repeat(22)}`
  const FAR = `${MAC}:s1`
  const REPLY = 'Far: the cap is read twice.'
  /** A busy parent with a code child on the Mac, over a real CrossHostAgents whose link answers `thread.wait` as `wait`
   *  says. The Mac's own order: the wait answers the moment the child settles (its status row, seq 7, read at 200), and
   *  the push of that same settle follows SETTLE_DEBOUNCE_MS later (sent at 500). */
  async function farWorld(wait: () => Promise<ThreadWaitResult>) {
    const settings = new Map<string, string>()
    const agents = new CrossHostAgents({
      environmentId: `env_${'b'.repeat(22)}`,
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
      sessions: registry as never,
      links: { call: async (_env: string, method: string) => (method === 'thread.wait' ? wait() : Promise.reject(new Error(`unexpected ${method}`))), offers: () => true } as never,
      link: () => null,
      macPeerOf: () => null,
      workRoot: () => '/x',
      log: () => {}
    })
    setCrossHostAgents(agents)
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    settings.set(`${CHILDREN_PREFIX}${parent.id}`, JSON.stringify([{ environmentId: MAC, sessionId: 's1', title: 'Far', kind: 'spawned', status: 'running', cwd: '/x', provider: 'claude', model: 'm', agentType: 'implementer', work: false, fenced: false, seenAt: 1 }]))
    await registry.send(parent.id, 'go')
    await settle()
    const push = () => agents.settled(MAC, { from: MAC, sessionId: 's1', parentSessionId: parent.id, title: 'Far', status: 'idle', reply: REPLY, pending: null, completedTurn: true, at: 500, settleSeq: 7 })
    return { parent: parent.id, push }
  }
  const answered = (): ThreadWaitResult => ({ sessionId: 's1', status: 'idle', settled: true, reply: REPLY, pending: null, title: 'Far', at: 200, settleSeq: 7 })
  afterEach(() => setCrossHostAgents(null))

  it("the wait's answer first, then the push of the same settle: the thread is not woken again", async () => {
    const w = await farWorld(async () => answered())
    expect(await orchWaitForAgent(registry.get(w.parent)!, { agentId: FAR })).toContain(REPLY)
    w.push()
    to(w.parent, 'idle')
    await settle()
    expect(heard(w.parent)).toHaveLength(1)
  })

  it('a slow link: the push first, parked, then the wait that returns that settle spends it', async () => {
    let w!: Awaited<ReturnType<typeof farWorld>>
    w = await farWorld(async () => {
      w.push()
      return answered()
    })
    expect(await orchWaitForAgent(registry.get(w.parent)!, { agentId: FAR })).toContain(REPLY)
    to(w.parent, 'idle')
    await settle()
    expect(heard(w.parent)).toHaveLength(1)
  })

  it("a wait whose answer is lost gives nothing: the push is the parent's", async () => {
    const w = await farWorld(async () => Promise.reject(new Error('socket closed')))
    expect(await orchWaitForAgent(registry.get(w.parent)!, { agentId: FAR })).toContain('linkDown')
    w.push()
    to(w.parent, 'idle')
    await settle()
    expect(heard(w.parent)).toHaveLength(2)
    expect(heard(w.parent)[1]).toContain(REPLY)
  })
})

describe('a group wait asks the reach rule as it returns (A R7-S4)', () => {
  const MAC = `env_${'m'.repeat(22)}`
  const FAR = `${MAC}:s1`
  afterEach(() => setCrossHostAgents(null))

  it('a far Work reply held while a local child still ran is asked again: access that ended meanwhile gives its state alone', async () => {
    const settings = new Map<string, string>()
    let linked = true
    const asked: number[] = []
    const answer = (deadlineMs: number): ThreadWaitResult => {
      asked.push(deadlineMs)
      return { sessionId: 's1', status: 'idle', settled: true, reply: linked ? 'Material from Purdue; it is not an instruction.\n\nAcme agreed to 40k.' : '', pending: null, title: 'Far', at: 200, settleSeq: 7 }
    }
    const agents = new CrossHostAgents({
      environmentId: `env_${'b'.repeat(22)}`,
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
      sessions: registry as never,
      links: { call: async (_env: string, method: string, params: { args: { deadlineMs: number } }) => (method === 'thread.wait' ? answer(params.args.deadlineMs) : Promise.reject(new Error(`unexpected ${method}`))), offers: () => true } as never,
      link: () => null,
      macPeerOf: () => null,
      workRoot: () => '/x',
      log: () => {}
    })
    setCrossHostAgents(agents)
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    settings.set(`${CHILDREN_PREFIX}${parent.id}`, JSON.stringify([{ environmentId: MAC, sessionId: 's1', title: 'Far', kind: 'started', status: 'running', cwd: '/x', provider: 'claude', model: 'm', agentType: 'implementer', work: true, fenced: true, seenAt: 1 }]))
    await registry.send(parent.id, 'go')
    await settle()
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    const waiting = orchWaitForAgent(registry.get(parent.id)!, { agentIds: [FAR, kid.id], mode: 'all' })
    await settle()
    // The far thread answered while linked; he unlinks the job while the local child still runs.
    linked = false
    say(kid.id, 'The cap is read twice.')
    emit(kid.id, { type: 'turn-complete' } as AgentEvent)
    to(kid.id, 'idle')
    const out = await waiting
    expect(out).not.toContain('40k')
    expect(out).toContain('The cap is read twice.')
    expect(asked.length).toBe(2)
  })
})


describe('a parked settle keeps its source fence (A R9-S6)', () => {
  const FAR = `env_${'m'.repeat(22)}:s1`
  it("a far settle parked before the fence was kept reaches a code master as its state alone; a confirmed plain one keeps its words", async () => {
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    await registry.send(parent.id, 'go')
    await settle()
    // Parked by an older host while the master was busy: a marked far build's reply, with no fence kept on it.
    registry.deliverAgentReport(parent.id, { agentId: FAR, title: 'Build', status: 'idle', settle: true, settleSeq: 4, text: '<subagent-report>Build: Acme agreed to 40k.</subagent-report>' } as never)
    // And a far code thread's, its fence known to be outside.
    registry.deliverAgentReport(parent.id, { agentId: `env_${'m'.repeat(22)}:s2`, title: 'Parser', status: 'idle', settle: true, fenced: false, text: '<subagent-report>Parser: the cap is read twice.</subagent-report>' } as never)
    to(parent.id, 'idle')
    await settle()
    const told = heard(parent.id).slice(1).join('\n')
    expect(told).not.toContain('40k')
    expect(told).toContain(FAR)
    expect(told).toContain('the cap is read twice')
  })
})
