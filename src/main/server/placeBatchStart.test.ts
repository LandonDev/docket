import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { HostSettings } from '@shared/hostOrder'
import { appStartThread, placeBatchStart, setAppCrossHost, type StartThreadArgs } from './apptools'
import { setCrossHostAgents, setPeerCatalogs } from './orchestration'
import type { SessionRegistry } from './sessions'

// Placement by load at the start itself (docs/agents/several-computers.md "Placement by load"): which starts the app
// places, and what it leaves exactly as it was.

const MINI = `env_${'a'.repeat(22)}`
const WHY = 'Mac mini: The box is at 97% memory and 700 ms behind'

const master = { id: 'master-1', provider: 'claude', isMaster: true, projectId: 'p1', cwd: '/srv/agents/work/docket', permission: 'ask', title: 'Round eleven' } as unknown as SessionMeta
const member = { id: 'member-1', provider: 'claude', masterId: master.id, projectId: 'p1', cwd: '/srv/agents/work/docket', permission: 'ask', title: 'A build' } as unknown as SessionMeta
const loner = { id: 'loner-1', provider: 'claude', projectId: 'p1', cwd: '/srv/agents/work/docket', permission: 'ask' } as unknown as SessionMeta
/** A Work master, and a master a job's thread started (marked). */
const workMaster = { ...master, id: 'master-work', scope: 'work' } as unknown as SessionMeta
const markedMaster = { ...master, id: 'master-marked', linkFrom: { host: 'env_box', workspaceId: 'w', by: 'thread' } } as unknown as SessionMeta

function world(o: { settings?: HostSettings | null; linkId?: string | null; serves?: boolean; pick?: { host: string; why: string; here?: true } | null } = {}) {
  const rows = new Map<string, SessionMeta>([master, member, loner, workMaster, markedMaster].map((s) => [s.id, s]))
  const notices: { id: string; message: string }[] = []
  const created: Record<string, unknown>[] = []
  const reg = {
    get: (id: string) => rows.get(id) ?? null,
    getProject: (id: string) => (id === 'p1' ? { id: 'p1', name: 'docket', cwd: '/srv/agents/work/docket', linkId: o.linkId === undefined ? 'link-docket' : o.linkId } : null),
    getHostSettings: () => (o.settings === undefined ? null : o.settings),
    selfPin: () => null,
    append: (id: string, event: { message: string }) => notices.push({ id, message: event.message }),
    startWith: async (params: Record<string, unknown>) => {
      created.push(params)
      return { id: 'here-1', title: 'a thread' }
    }
  } as unknown as SessionRegistry
  const asked: { project: string | null; served: boolean }[] = []
  const started: Record<string, unknown>[] = []
  const far = {
    hostsOnline: () => [{ id: MINI, name: 'Mac mini', alias: 'mac' }],
    resolveHost: (_s: string, env?: string | null) => env ?? MINI,
    place: (_s: string, env?: string | null) => ({ host: env ?? MINI, why: null }),
    placeBalanced: vi.fn(async (start: { project: string | null; serves: (host: string) => boolean }) => {
      asked.push({ project: start.project, served: start.serves(MINI) })
      const pick = o.pick === undefined ? { host: MINI, why: WHY } : o.pick
      return pick && start.serves(pick.host) ? pick : null
    }),
    startThread: async (_caller: SessionMeta, host: string, args: Record<string, unknown>) => {
      started.push({ host, ...args })
      return { threadId: `${MINI}:t1`, title: String(args.title ?? 't'), host: MINI }
    }
  }
  setAppCrossHost(far as never)
  setCrossHostAgents(far as never)
  // The mini serves Claude's models, or (serves: false) nothing this start can run on.
  setPeerCatalogs({
    get: (id: string) =>
      id === MINI && o.serves !== false
        ? { claude: { id: 'claude', label: 'Claude', defaultModel: 'claude-fable-5-2', models: [{ id: 'claude-fable-5-2', label: 'Fable 5.2', reasoning: ['high', 'xhigh', 'max'], defaultReasoning: 'high' }] } }
        : id === MINI
          ? { codex: { id: 'codex', label: 'Codex', defaultModel: 'gpt-x', models: [{ id: 'gpt-x', label: 'GPT X', reasoning: ['high'] }] } }
          : null,
    probedRows: () => []
  } as never)
  return { reg, far, asked, started, notices, created }
}

const build: StartThreadArgs = { threadType: 'implementation', provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', title: 'Build the mover', firstMessage: 'go' }

afterEach(() => {
  setAppCrossHost(null)
  setCrossHostAgents(null)
  setPeerCatalogs(null)
})

describe('placeBatchStart', () => {
  it("a master's build that names no computer goes where placement by load says, with the project's link and the model checked there", async () => {
    const w = world()
    expect(await placeBatchStart(w.reg, master, build)).toEqual({ environmentId: MINI, placed: WHY })
    expect(w.asked).toEqual([{ project: 'link-docket', served: true }])
    // A thread of the batch that starts one is placed the same way.
    expect(await placeBatchStart(w.reg, member, build)).toEqual({ environmentId: MINI, placed: WHY })
  })

  it('this computer picked, or no pick: the start goes on as it always did', async () => {
    expect(await placeBatchStart(world({ pick: { host: 'env_self', why: 'The box: first in the order of computers', here: true } }).reg, master, build)).toBeNull()
    expect(await placeBatchStart(world({ pick: null }).reg, master, build)).toBeNull()
  })

  it('"Balance across my computers" off pins the start to its starter\'s computer, and nothing is asked', async () => {
    const w = world({ settings: { order: [], releaseMac: null, balance: false } })
    expect(await placeBatchStart(w.reg, master, build)).toBeNull()
    expect(w.far.placeBalanced).not.toHaveBeenCalled()
    // A set that says nothing of it (an older Docket's) is on.
    expect(await placeBatchStart(world({ settings: { order: [], releaseMac: null } }).reg, master, build)).not.toBeNull()
  })

  it('a start that names a computer or a need is obeyed, never placed by load', async () => {
    const w = world()
    for (const named of [{ environmentId: 'mac' }, { environmentId: MINI }, { needs: ['xcode'] }, { needs: ['screen'] }])
      expect(await placeBatchStart(w.reg, master, { ...build, ...named }), JSON.stringify(named)).toBeNull()
    expect(w.far.placeBalanced).not.toHaveBeenCalled()
  })

  it('a start whose work cannot live elsewhere stays: a plan file, seeds, a wait, a successor, another workspace, a plan or a report', async () => {
    const w = world()
    const stays: Partial<StartThreadArgs>[] = [
      { planPath: '.temp-code/plan-x.md' },
      { seedThreadIds: ['member-1'] },
      { after: 'member-1' },
      { master: true },
      { from: 'master-1', master: true },
      { workspaceId: 'ws-2' },
      { threadType: 'planning' },
      { threadType: 'research' },
      { threadType: 'chat' }
    ]
    for (const over of stays) expect(await placeBatchStart(w.reg, master, { ...build, ...over }), JSON.stringify(over)).toBeNull()
    expect(w.far.placeBalanced).not.toHaveBeenCalled()
  })

  it('only a batch of this computer is placed: never a thread outside a batch, a job\'s, a marked one, or one whose project is not linked', async () => {
    const w = world()
    expect(await placeBatchStart(w.reg, loner, build)).toBeNull()
    expect(await placeBatchStart(w.reg, workMaster, build)).toBeNull()
    expect(await placeBatchStart(w.reg, markedMaster, build)).toBeNull()
    expect(w.far.placeBalanced).not.toHaveBeenCalled()
    const unlinked = world({ linkId: null })
    expect(await placeBatchStart(unlinked.reg, master, build)).toBeNull()
    expect(unlinked.far.placeBalanced).not.toHaveBeenCalled()
  })

  it('a computer that does not serve the model is never the pick', async () => {
    const w = world({ serves: false })
    expect(await placeBatchStart(w.reg, master, build)).toBeNull()
    expect(w.asked).toEqual([{ project: 'link-docket', served: false }])
  })
})

describe('app_start_thread, placed by load', () => {
  it("the master's start runs on the computer picked and its answer says where and why", async () => {
    const w = world()
    const answer = await appStartThread(w.reg, master, build)
    expect(answer).toMatchObject({ threadId: `${MINI}:t1`, host: MINI, placed: WHY })
    expect(w.started[0]).toMatchObject({ host: MINI, threadType: 'implementation', model: 'claude-fable-5-2', projectId: 'p1', cwd: '/srv/agents/work/docket' })
    expect(w.created).toEqual([])
    // Its own answer said it: the master is not told twice.
    expect(w.notices).toEqual([])
  })

  it("a batch thread's start placed elsewhere is said to its master in one line", async () => {
    const w = world()
    await appStartThread(w.reg, member, build)
    expect(w.notices).toEqual([{ id: master.id, message: `Started "Build the mover" on ${WHY}.` }])
  })

  it('with Balance off the same start runs here', async () => {
    const w = world({ settings: { order: [], releaseMac: null, balance: false } })
    const answer = await appStartThread(w.reg, master, build)
    expect(answer).toMatchObject({ threadId: 'here-1' })
    expect(w.started).toEqual([])
  })
})
