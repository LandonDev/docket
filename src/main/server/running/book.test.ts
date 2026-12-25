import { describe, expect, it } from 'vitest'
import type { BackgroundTask, EndedTask } from '@shared/events'
import type { HostLoad } from '@shared/hostLoad'
import type { RunningService } from '@shared/running'
import type { Look } from '../load/sampler'
import { RunningBook, thingsOf, type BookInput, type ThreadFacts } from './book'
import type { LoadProc } from './things'

const NOW = 1_800_000_000_000
const GIB = 1024 ** 3
const proc = (pid: number, ppid: number, args: string, rssKb = 1000, cpuMs = 0, since = NOW - 60_000): LoadProc => ({ pid, ppid, rssKb, cpuMs, start: pid, since, args, own: true })
const look = (procs: LoadProc[], clock: number, ok = true): Look => ({
  at: NOW,
  clock,
  procsClock: clock,
  procsOk: ok,
  cpu: { busy: 0, total: 0 },
  procs,
  group: null,
  limit: null,
  beside: null,
  memory: { total: 96 * GIB, used: 40 * GIB },
  load: 1
})
const answer = (used = 40 * GIB): HostLoad => ({
  at: NOW,
  platform: 'linux',
  machine: { cores: 12, load: 1, cpu: 4, memory: { total: 96 * GIB, used } },
  limit: null,
  docket: { cpu: null, memory: null },
  breakdown: true,
  parts: [],
  costs: [],
  threads: [],
  batches: []
})

const THREADS: Record<string, ThreadFacts & { root?: string }> = {
  master: { title: 'Work & Code', masterId: null, parentId: null, state: 'running' },
  build: { title: 'The running book', masterId: 'master', parentId: null, state: 'running' },
  sub: { title: 'Read the guard', masterId: null, parentId: 'build', state: 'running', root: 'build' },
  shop: { title: 'Lodge booking', masterId: null, parentId: null, state: 'idle' }
}

/** The box, small: the server, a warm app, an add-on server, the VM; three threads and a subagent. */
const BOX: LoadProc[] = [
  proc(1, 0, '/srv/docket/electron /srv/app --headless', 900_000),
  proc(5, 1, '/srv/agents/home/.local/bin/claude --output-format stream-json --verbose', 200_000),
  proc(6, 1, 'node /srv/addons/kobra-mcp/index.js --stdio', 50_000),
  proc(7, 1, 'qemu-system-x86_64 -name tc-win11-standing,process=tc -m 16G', 16_000_000),
  // build: its app with an MCP server and a search, a typecheck, a dev server, a proof window.
  proc(100, 1, '/x/claude --output-format stream-json --verbose', 300_000, 1000),
  proc(101, 100, 'npm exec convex@latest mcp start', 70_000),
  proc(102, 100, '/x/rg --files', 5_000),
  proc(110, 100, "/bin/bash -c source /x/snap.sh && eval 'bun run typecheck'", 3_000, 0, NOW - 3 * 60_000),
  proc(111, 110, 'bun run typecheck', 40_000, 0, NOW - 3 * 60_000),
  proc(112, 111, 'node /x/node_modules/.bin/tsc --noEmit -p tsconfig.node.json', 4_000_000, 10_000, NOW - 3 * 60_000),
  proc(120, 100, "/bin/bash -c 'bun run dev'", 3_000, 0, NOW - 42 * 60_000),
  proc(121, 120, 'node /x/node_modules/.bin/vite --port 5173', 300_000, 2_000, NOW - 42 * 60_000),
  proc(130, 100, '/bin/sh /usr/bin/xvfb-run -a electron .', 2_000),
  proc(131, 130, 'Xvfb :99 -screen 0 1600x1100x24', 80_000),
  proc(132, 130, 'node /x/scripts/one-docket-proof/sweep.mjs keep window-1', 40_000),
  proc(133, 130, '/x/node_modules/electron/dist/electron --no-sandbox .', 500_000),
  // sub: a Codex subagent with tests.
  proc(200, 1, '/x/codex app-server', 200_000),
  proc(210, 200, "/bin/bash -lc 'bunx vitest run src/x.test.ts'", 2_000),
  proc(211, 210, 'node /x/node_modules/vitest/vitest.mjs run src/x.test.ts', 1_500_000),
  // shop is at rest; a gradle build it left outlived its shell, with the thread's mark.
  proc(300, 1, 'java -Xmx8g -classpath /x/gradle-launcher.jar org.gradle.launcher.GradleMain build', 13_800_000)
]

const BUILD_TASK: BackgroundTask = { id: 'bt1', label: 'Start the dev server', kind: 'shell', startedAt: NOW - 42 * 60_000, callId: 'call-dev' }

const input = (over: Partial<BookInput> = {}, procs = BOX, prevCpu = new Map<number, number>()): BookInput => {
  const base = look(
    procs.map((p) => ({ ...p, cpuMs: prevCpu.get(p.pid) ?? p.cpuMs })),
    0
  )
  return {
    snapshot: { look: look(procs, 1000), base, harness: new Map([[100, 'build'], [200, 'sub']]), marked: new Map([[300, 'shop']]), answer: answer() },
    server: 1,
    thread: (id) => THREADS[id] ?? null,
    rootOf: (id) => THREADS[id]?.root ?? id,
    ports: [{ sessionId: 'build', port: 5173, pid: 121, what: 'Vite dev server', label: 'http://localhost:5173', callId: 'call-dev', callSure: true }],
    runs: [],
    listening: new Map([[121, 5173]]),
    tasks: (id) => ({ live: id === 'build' ? [BUILD_TASK] : [], ended: [] }),
    taskThreads: ['build'],
    sessions: [],
    callOf: (pid) => (pid === 120 ? 'call-dev' : null),
    writes: new Map([[112, 2 * GIB]]),
    ...over
  }
}

describe('the things of a host, from one look', () => {
  const { things, docket } = thingsOf(input({}, BOX, new Map([[112, 0], [121, 0], [100, 0]])))
  const of = (name: string) => things.find((t) => t.name === name)

  it('names each thing by what it is, with its thread', () => {
    expect(things.map((t) => [t.kind, t.name, t.threadId]).sort()).toEqual(
      [
        ['agent', 'Agent app', 'build'],
        ['agent', 'Agent app', 'sub'],
        ['command', 'Java build', 'shop'],
        ['command', 'Tests', 'sub'],
        ['command', 'Typecheck', 'build'],
        ['server', 'Vite dev server', 'build'],
        ['window', 'Proof window', 'build']
      ].sort()
    )
  })

  it('puts every process of a thread in exactly one thing', () => {
    const counted = things.reduce((n, t) => n + t.processes, 0)
    const threads = BOX.filter((p) => ![1, 5, 6, 7].includes(p.pid)).length
    expect(counted).toBe(threads)
  })

  it('sums cost, CPU between the looks and disk written', () => {
    const typecheck = of('Typecheck')!
    expect(typecheck.memory).toBe((3_000 + 40_000 + 4_000_000) * 1024)
    expect(typecheck.cpu).toBe(10)
    expect(typecheck.written).toBe(2 * GIB)
    expect(typecheck.detail).toEqual({ head: 'bun run typecheck' })
    expect(typecheck.since).toBe(NOW - 3 * 60_000)
  })

  it('joins a server with its ledger row and its task: port, the model’s words, the call', () => {
    const server = of('Vite dev server')!
    expect(server).toMatchObject({ detail: { port: 5173 }, said: 'Start the dev server', callId: 'call-dev', callSure: true, taskId: 'bt1', tail: true, stop: true })
  })

  it('folds MCP servers and searches into the agent app, which offers no Stop', () => {
    const agent = things.find((t) => t.kind === 'agent' && t.threadId === 'build')!
    expect(agent).toMatchObject({ detail: { what: 'Claude Code', helpers: 1 }, processes: 3, stop: false, stopNote: 'Stop the thread to end its agent app' })
  })

  it("says a subagent's root and a batch's master", () => {
    expect(of('Tests')).toMatchObject({ threadId: 'sub', rootId: 'build', masterId: 'master', batch: 'Work & Code', threadTitle: 'Read the guard' })
    expect(of('Java build')).toMatchObject({ threadId: 'shop', threadState: 'idle', memory: 13_800_000 * 1024 })
  })

  it("lists Docket's own parts as lines, the VM among them with no session", () => {
    expect(docket.map((l) => l.name).sort()).toEqual(['Add-on servers', 'Agent apps kept warm', 'Server', "Work's Windows VM"].sort())
  })

  it('gives the VM to the thread whose session holds it, and lists a browser page and a computer session', () => {
    const procs = BOX.map((p) => (p.pid === 7 ? { ...p, args: 'qemu-system-x86_64 -name tc-win11,process=tc' } : p))
    const sessions = [
      { threadId: 'shop', since: NOW - 60_000, app: null, computer: 'vm:windows' },
      { threadId: 'build', since: NOW - 60_000, app: null, computer: 'browser:p1' },
      { threadId: 'sub', since: NOW - 60_000, app: 'Xcode', computer: null }
    ]
    const made = thingsOf(input({ sessions }, procs))
    expect(made.things.find((t) => t.id === 'vm:windows')).toMatchObject({ kind: 'vm', name: 'Windows VM', threadId: 'shop', memory: 16_000_000 * 1024, see: 'video' })
    expect(made.things.find((t) => t.id === 'browser:p1')).toMatchObject({ kind: 'browser', name: 'Browser page', threadId: 'build' })
    expect(made.things.find((t) => t.id === 'computer:sub')).toMatchObject({ kind: 'computer', detail: { what: 'Xcode' }, see: 'computer' })
    expect(made.docket.map((l) => l.name)).not.toContain('Windows VM')
  })
})

describe('the book over time', () => {
  /** A book over a run of looks, each with its own clock; a read past the last reads the last again (the same look). */
  const book = (over: { snapshots: BookInput[]; tails?: Record<string, string>; facts?: { calls: number } }) => {
    let at = 0
    const looks = over.snapshots.map((input, i) => ({ ...input, snapshot: { ...input.snapshot, look: { ...input.snapshot.look, clock: 1000 + i } } }))
    return new RunningBook({
      snapshot: async () => looks[Math.min(at++, looks.length - 1)].snapshot,
      facts: async (snapshot) => {
        if (over.facts) over.facts.calls++
        const { snapshot: _, ...rest } = looks[snapshot.look.clock - 1000]
        return rest
      },
      host: () => ({ id: 'env_box', name: 'Box', platform: 'linux' }),
      tailOf: async (_thread, task) => over.tails?.[task] ?? null,
      ancestors: (id) => (THREADS[id]?.parentId ? [THREADS[id].parentId!] : []),
      now: () => NOW
    })
  }

  it("scopes a thread to its own things and its subagents', and sums them", async () => {
    const report = await book({ snapshots: [input()] }).read({ thread: 'build' })
    expect(new Set(report.things.map((t) => t.threadId))).toEqual(new Set(['build', 'sub']))
    expect(report.sum.threads).toBe(2)
    expect(report.sum.things).toBe(report.things.filter((t) => t.kind !== 'agent').length)
    expect(report.things.at(-1)?.kind).toBe('agent')
    expect(report.docket).toEqual([])
  })

  it("scopes a batch by its master, and the host to everything with Docket's lines", async () => {
    const b = book({ snapshots: [input()] })
    expect((await b.read({ batch: 'master' })).things.every((t) => t.masterId === 'master')).toBe(true)
    expect((await b.read()).docket.length).toBeGreaterThan(0)
  })

  it("says this user's services in a computer's scope alone; one he stopped says so until it goes", async () => {
    const lab: RunningService = { id: 'service:lab.service', kind: 'server', name: 'lab', detail: { slots: 9 }, state: 'running', since: NOW, cpu: 0, memory: GIB, processes: 1, tail: false, stop: true }
    const b = book({ snapshots: [input({ services: [lab] }), input({ services: [lab] }), input({ services: [lab] }), input()] })
    expect((await b.read({ thread: 'build' })).services).toBeUndefined()
    expect((await b.read()).services).toEqual([lab])
    expect(b.service(lab.id)).toEqual(lab)
    b.stoppingService(lab.id, true)
    expect((await b.read()).services).toEqual([{ ...lab, state: 'stopping', stop: false }])
    expect((await b.read()).services).toBeUndefined()
    expect(b.service(lab.id)).toBeNull()
  })

  it('shares one build between reads of one look, whatever their scope', async () => {
    const facts = { calls: 0 }
    const b = book({ snapshots: [input()], facts })
    const [host, thread] = await Promise.all([b.read(), b.read({ thread: 'build' })])
    expect(facts.calls).toBe(1)
    expect(host.things.length).toBeGreaterThan(thread.things.length)
  })

  it('keeps the guard’s word until the process goes, when a read comes between the SIGTERM and the exit', async () => {
    const gone = BOX.filter((p) => p.pid !== 300)
    const b = book({ snapshots: [input(), input(), input({}, gone)] })
    await b.read()
    b.guardEnded({ pid: 300, threadId: 'shop', why: 'orphan', args: 'java', at: NOW })
    // Still alive at this read: it handles SIGTERM.
    expect((await b.read()).things.filter((t) => t.state === 'ended')).toEqual([])
    const ended = (await b.read()).things.filter((t) => t.state === 'ended')
    expect(ended.map((t) => [t.name, t.ended?.how])).toEqual([['Java build', 'swept']])
  })

  it('gives two threads’ jobs under one parent two ids', () => {
    const shared = [proc(1, 0, '/srv/docket/electron /srv/app --headless'), proc(50, 1, 'bash /x/keeper.sh'), proc(51, 50, 'bun run build'), proc(52, 50, 'bun run test')]
    const base = input({}, shared)
    const made = thingsOf({ ...base, snapshot: { ...base.snapshot, harness: new Map(), marked: new Map([[51, 'build'], [52, 'shop']]) } })
    const ids = made.things.map((t) => t.id)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
  })

  it("names no holder for a port a thread's retry took after the end", async () => {
    const failed: EndedTask = { id: 'bt3', label: 'Start the dev server', kind: 'shell', startedAt: NOW - 11 * 60_000, endedAt: NOW - 10 * 60_000, outcome: 'failed' }
    // The dev server on 5173 began 5 minutes ago, after the failed start: the retry, not who took the port.
    const retried = BOX.map((p) => (p.pid === 120 || p.pid === 121 ? { ...p, since: NOW - 5 * 60_000 } : p))
    const snap = input({ tasks: (id) => ({ live: id === 'build' ? [BUILD_TASK] : [], ended: id === 'build' ? [failed] : [] }) }, retried)
    const report = await book({ snapshots: [snap], tails: { bt3: 'Error: listen EADDRINUSE: address already in use :::5173' } }).read({ thread: 'build' })
    expect(report.things.find((t) => t.state === 'ended')?.ended?.reason).toEqual({ kind: 'port-taken', port: 5173 })
  })

  it('keeps a thing the guard swept, with its reason, and lets one that went by itself leave quietly', async () => {
    const gone = BOX.filter((p) => p.pid !== 300 && ![110, 111, 112].includes(p.pid))
    const b = book({ snapshots: [input(), input({}, gone)] })
    await b.read()
    b.guardEnded({ pid: 300, threadId: 'shop', why: 'orphan', args: 'java', at: NOW })
    const report = await b.read()
    const ended = report.things.filter((t) => t.state === 'ended')
    expect(ended.map((t) => t.name)).toEqual(['Java build'])
    expect(ended[0]).toMatchObject({ ended: { how: 'swept', bad: true, reason: { kind: 'lost-parent' } }, stop: false })
  })

  it('says a failed task found its port taken, and by which thread', async () => {
    const failed: EndedTask = { id: 'bt2', label: 'Start the shop server', kind: 'shell', startedAt: NOW - 30_000, endedAt: NOW - 20_000, outcome: 'failed' }
    const snap = input({ tasks: (id) => ({ live: id === 'build' ? [BUILD_TASK] : [], ended: id === 'shop' ? [failed] : [] }), taskThreads: ['build', 'shop'] })
    const report = await book({ snapshots: [snap], tails: { bt2: 'Error: listen EADDRINUSE: address already in use :::5173' } }).read({ thread: 'shop' })
    const ended = report.things.find((t) => t.state === 'ended')!
    expect(ended).toMatchObject({
      name: 'Start the shop server',
      ended: { how: 'failed', bad: true, reason: { kind: 'port-taken', port: 5173, heldBy: { name: 'Vite dev server', threadId: 'build', threadTitle: 'The running book' } } }
    })
  })

  it('names the thing that holds a fifth of memory when memory is tight, and none below that', async () => {
    const light = input()
    light.snapshot = { ...light.snapshot, answer: answer(92 * GIB) }
    expect((await book({ snapshots: [light] }).read()).machine.tight).toEqual({ what: 'memory' })
    const snap = input({}, BOX.map((p) => (p.pid === 300 ? { ...p, rssKb: 22_000_000 } : p)))
    snap.snapshot = { ...snap.snapshot, answer: answer(92 * GIB) }
    const report = await book({ snapshots: [snap] }).read({ thread: 'build' })
    expect(report.machine.tight).toMatchObject({ what: 'memory', culprit: { name: 'Java build', threadTitle: 'Lodge booking' } })
  })

  it('keeps each thing’s worst', async () => {
    const lighter = BOX.map((p) => (p.pid === 112 ? { ...p, rssKb: 1_000 } : p))
    const b = book({ snapshots: [input(), input({}, lighter)] })
    await b.read()
    const second = await b.read()
    expect(second.things.find((t) => t.name === 'Typecheck')?.peak?.memory).toBe((3_000 + 40_000 + 4_000_000) * 1024)
  })
})
