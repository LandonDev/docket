import { describe, expect, it } from 'vitest'
import type { HostLoad } from '@shared/hostLoad'
import type { RunningThing } from '@shared/running'
import type { Look } from '../load/sampler'
import type { BookInput } from './book'
import { stopThing, STOP_GRACE_MS, type StopDeps } from './stop'
import type { LoadProc } from './things'

const proc = (pid: number, ppid: number, pgid: number, args: string, start = pid): LoadProc => ({ pid, ppid, pgid, rssKb: 1000, cpuMs: 0, start, args, own: true })
const look = (procs: LoadProc[], ok = true): Look => ({
  at: 0,
  clock: 0,
  procsClock: 0,
  procsOk: ok,
  cpu: { busy: 0, total: 0 },
  procs,
  group: null,
  limit: null,
  beside: null,
  memory: { total: 1, used: 0 },
  load: 0
})
const snapshot = (procs: LoadProc[]): BookInput['snapshot'] => ({
  look: look(procs),
  base: look(procs),
  // Agent app 100 is the build thread's; its pgid is shared by its first shell, which never left it.
  harness: new Map([[100, 'build']]),
  marked: new Map(),
  answer: {} as HostLoad
})

/** The server (1), the build thread's agent app (100, group 100), a dev server in its own group (120, 121), a
 *  command still in the agent app's group (110), and another thread's agent app (200) with its tests (210). */
const TABLE: LoadProc[] = [
  proc(1, 0, 1, 'electron --headless'),
  proc(100, 1, 100, 'claude'),
  proc(110, 100, 100, 'bash -c sleep 100'),
  proc(120, 100, 120, "bash -c 'bun run dev'"),
  proc(121, 120, 120, 'node vite --port 5173'),
  proc(200, 1, 200, 'codex app-server'),
  proc(210, 200, 210, 'bunx vitest run')
]

const thing = (id: string, over: Partial<RunningThing> = {}): RunningThing => ({
  id,
  kind: 'server',
  name: 'Vite dev server',
  detail: {},
  threadId: 'build',
  rootId: 'build',
  threadTitle: 'Build',
  threadState: 'running',
  state: 'running',
  since: 0,
  cpu: 0,
  memory: 0,
  processes: 2,
  tail: false,
  stop: true,
  ...over
})

function deps(known: RunningThing[], tables: LoadProc[][], platform: NodeJS.Platform = 'linux') {
  const signals: [number, NodeJS.Signals][] = []
  const trees: number[] = []
  const stopping: string[] = []
  let later: (() => void) | null = null
  let at = 0
  const d: StopDeps = {
    known: (id) => known.find((t) => t.id === id) ?? null,
    stopping: (id) => void stopping.push(id),
    snapshot: async () => snapshot(tables[Math.min(at++, tables.length - 1)]),
    server: 1,
    ancestors: (id) => (id === 'sub' ? ['build'] : []),
    platform,
    kill: (pid, signal) => (signals.push([pid, signal]), true),
    killTree: (pid) => (trees.push(pid), true),
    later: (ms, run) => {
      expect(ms).toBe(STOP_GRACE_MS)
      later = run
    }
  }
  return { d, signals, trees, stopping, runLater: async () => (later?.(), await new Promise((r) => setTimeout(r, 0))) }
}

describe('running.stop', () => {
  it('ends a thing whose process group is its own as a group, then kills what is left after the grace', async () => {
    const t = deps([thing('p:120@120/build')], [TABLE, TABLE])
    expect(await stopThing(t.d, { thing: 'p:120@120/build', scope: { thread: 'build' } })).toEqual({ stopped: true })
    expect(t.signals).toEqual([[-120, 'SIGTERM']])
    expect(t.stopping).toEqual(['p:120@120/build'])
    await t.runLater()
    expect(t.signals.slice(1)).toEqual([[-120, 'SIGKILL']])
  })

  it('never signals the agent app’s group: a command still in it is ended by its own pid', async () => {
    const t = deps([thing('p:110@110/build', { kind: 'command', name: 'Wait' })], [TABLE])
    expect(await stopThing(t.d, { thing: 'p:110@110/build' })).toEqual({ stopped: true })
    expect(t.signals).toEqual([[110, 'SIGTERM']])
  })

  it('a pid that came back as another process after the grace is left alone', async () => {
    const reborn = TABLE.map((p) => (p.pid === 121 ? { ...p, start: 9999 } : p.pid === 120 ? null : p)).filter((p): p is LoadProc => p !== null)
    const t = deps([thing('p:120@120/build')], [TABLE, reborn])
    await stopThing(t.d, { thing: 'p:120@120/build' })
    await t.runLater()
    expect(t.signals).toEqual([[-120, 'SIGTERM']])
  })

  it('a thing of another thread is refused in a thread’s scope, and a subagent’s is its parent’s', async () => {
    const theirs = thing('p:210@210/shop', { threadId: 'shop', rootId: 'shop' })
    const t = deps([theirs, thing('p:120@120/build', { threadId: 'sub' })], [TABLE])
    expect(await stopThing(t.d, { thing: 'p:210@210/shop', scope: { thread: 'build' } })).toEqual({ stopped: false, why: 'It is not this thread’s' })
    expect(t.signals).toEqual([])
    expect(await stopThing(t.d, { thing: 'p:120@120/build', scope: { thread: 'build' } })).toEqual({ stopped: true })
  })

  it('refuses an agent app, a hosted thing, an ended thing and an id the book does not hold, signalling nothing', async () => {
    const t = deps(
      [
        thing('agent:100@100', { kind: 'agent', stop: false, stopNote: 'Stop the thread to end its agent app' }),
        thing('vm:windows', { kind: 'vm', stop: false, stopNote: 'The VM rests by itself when no thread holds it' }),
        thing('p:120@120/build', { state: 'ended', stop: false })
      ],
      [TABLE]
    )
    expect(await stopThing(t.d, { thing: 'agent:100@100' })).toEqual({ stopped: false, why: 'Stop the thread to end its agent app' })
    expect(await stopThing(t.d, { thing: 'vm:windows' })).toEqual({ stopped: false, why: 'The VM rests by itself when no thread holds it' })
    expect(await stopThing(t.d, { thing: 'p:120@120/build' })).toEqual({ stopped: false, why: 'It has already ended' })
    expect(await stopThing(t.d, { thing: 'p:1@1' })).toEqual({ stopped: false, why: 'It is no longer running' })
    expect(t.signals).toEqual([])
  })

  it('a thing whose top went between the looks is already stopped, with nothing signalled', async () => {
    const t = deps([thing('p:120@120/build')], [TABLE.filter((p) => p.pid !== 120 && p.pid !== 121)])
    expect(await stopThing(t.d, { thing: 'p:120@120/build' })).toEqual({ stopped: true })
    expect(t.signals).toEqual([])
  })

  it('an id is matched whole, as the book made it: the same top under another thread’s name signals nothing', async () => {
    const t = deps([thing('p:120@120/other')], [TABLE])
    expect(await stopThing(t.d, { thing: 'p:120@120/other' })).toEqual({ stopped: true })
    expect(t.signals).toEqual([])
    expect(t.stopping).toEqual([])
  })

  it('on Windows the top’s tree is ended at once, with no second pass', async () => {
    const t = deps([thing('p:120@120/build')], [TABLE], 'win32')
    expect(await stopThing(t.d, { thing: 'p:120@120/build' })).toEqual({ stopped: true })
    expect(t.trees).toEqual([120])
    expect(t.signals).toEqual([])
    await t.runLater()
    expect(t.signals).toEqual([])
  })
})
