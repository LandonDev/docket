import type { ComputerSessionRow } from '@shared/contract-computer'
import type { DevRun } from '@shared/contract-devservers'
import type { ThreadResource } from '@shared/contract-resources'
import type { BackgroundWork } from '@shared/events'
import type { RunningReport, RunningScope, RunningService, RunningStopAnswer } from '@shared/running'
import { smallFiles } from '../load/host'
import type { HostLoadSampler } from '../load/sampler'
import { bootTimeMs, readProcWrites } from '../procScan'
import { killTree } from '../procTree'
import { execFileOffBudget } from '../spawnBudget'
import { managerEnv, serviceReader, stopService } from './services'
import { stopThing, type StopDeps } from './stop'
import { RunningBook, type BookInput, type ThreadFacts } from './book'
import { linuxMarks } from './marks'
import { groupsOf, procKey } from './things'

/**
 * This computer's book over the live server (docs/agents/what-is-running.md):
 * the load sampler's look, the registry's threads and tasks, the ledger's
 * ports, the Dev Server runs, the listener scan the port sweep shares, and
 * the computer sessions. On Linux it reads two more small files per process
 * of a thread, once each: the call a group's top carries (`environ`, kept
 * by process) and what each wrote (`io`, every read). Nothing else.
 */

export interface RunningHostDeps {
  platform: NodeJS.Platform
  server: number
  host(): RunningReport['host']
  sampler: Pick<HostLoadSampler, 'snapshot'>
  /** A thread's row as the registry has it; null for one this host does not know. */
  thread(id: string): { title: string; masterId?: string | null; parentId?: string | null; status: string; archived: boolean; background?: BackgroundWork | null } | null
  rootOf(id: string): string
  /** Threads whose background work the registry holds now. */
  liveThreads(): Iterable<string>
  ports(): readonly ThreadResource[]
  runs(): readonly DevRun[]
  /** The last listener scan, at most this old (threadPorts.ts `SharedScanner`). */
  listeners(): Promise<readonly { port: number; pid: number }[]>
  sessions(): readonly ComputerSessionRow[]
  tailOf(threadId: string, taskId: string): Promise<string | null>
}

/** The thread ids above a thread: its parent, its parent's, … */
const ancestorsOf =
  (deps: Pick<RunningHostDeps, 'thread'>) =>
  (id: string): string[] => {
    const out: string[] = []
    for (let at = deps.thread(id)?.parentId ?? null, hops = 0; at && hops < 16; at = deps.thread(at)?.parentId ?? null, hops++) out.push(at)
    return out
  }

/** This user's services as this computer has them; null off Linux. */
function hostServices(platform: NodeJS.Platform): (() => Promise<RunningService[]>) | null {
  const uid = process.getuid?.()
  if (platform !== 'linux' || uid === undefined) return null
  return serviceReader({
    ...smallFiles,
    bootMs: () => bootTimeMs(),
    clock: () => performance.now(),
    uid
  })
}

/** His Stop over this computer's book (running/stop.ts, services.ts): signals through `process.kill`, a tree on Windows, a service by `systemctl`. */
export function runningStop(book: RunningBook, deps: Pick<RunningHostDeps, 'platform' | 'server' | 'sampler' | 'thread'>): (request: { thing: string; scope?: RunningScope }) => Promise<RunningStopAnswer> {
  const stop: StopDeps = {
    known: (id) => book.known(id),
    stopping: (id) => book.stopping(id),
    snapshot: () => deps.sampler.snapshot(),
    server: deps.server,
    ancestors: ancestorsOf(deps),
    platform: deps.platform,
    kill: (pid, signal) => {
      try {
        process.kill(pid, signal)
        return true
      } catch {
        return false
      }
    },
    killTree: (pid) => killTree(pid, 'SIGKILL'),
    later: (ms, run) => void setTimeout(run, ms).unref?.()
  }
  const services = hostServices(deps.platform)
  return (request) =>
    services && book.service(request.thing)
      ? stopService(
          {
            known: (id) => book.service(id),
            read: services,
            stopping: (id, on) => book.stoppingService(id, on),
            systemctl: (args) => execFileOffBudget('systemctl', ['--user', ...args], { env: managerEnv(process.env, process.getuid!()), timeout: 10_000 })
          },
          request
        )
      : stopThing(stop, request)
}

/** How long a group's call mark is kept: while its top process lives (a key by pid and start). */
const CALLS_MAX = 5_000

export function runningBook(deps: RunningHostDeps): RunningBook {
  const linux = deps.platform === 'linux'
  const services = hostServices(deps.platform)
  const calls = new Map<string, string | null>()
  const facts = (id: string): ThreadFacts | null => {
    const row = deps.thread(id)
    // A thread with no title is "Untitled", as its row says: an id is never a name.
    return row ? { title: row.title.trim() || 'Untitled', masterId: row.masterId ?? null, parentId: row.parentId ?? null, state: row.archived ? 'archived' : row.status } : null
  }
  const ancestors = ancestorsOf(deps)
  return new RunningBook({
    host: deps.host,
    snapshot: () => deps.sampler.snapshot(),
    tailOf: deps.tailOf,
    ancestors,
    facts: async (snapshot): Promise<Omit<BookInput, 'snapshot'>> => {
      const { look, harness, marked } = snapshot
      const { groups } = look.procsOk ? groupsOf(look.procs, { server: deps.server, harness, marked }) : { groups: [] }
      // The call each group's top carries, read once per process (Linux: its environ; elsewhere no read).
      const tops = new Map<number, string>()
      if (linux) {
        const live = new Set<string>()
        for (const { top } of groups) {
          const key = procKey(top)
          live.add(key)
          if (!calls.has(key)) calls.set(key, (await linuxMarks(top.pid)).callId)
          const call = calls.get(key)
          if (call) tops.set(top.pid, call)
        }
        for (const key of [...calls.keys()]) if (!live.has(key) || calls.size > CALLS_MAX) calls.delete(key)
      }
      const pids = [...groups.flatMap((g) => g.members.map((p) => p.pid)), ...harness.keys()]
      const writes = linux ? await readProcWrites(pids) : new Map<number, number>()
      const listening = new Map((await deps.listeners().catch(() => [])).map((l) => [l.pid, l.port] as const))
      const threads = [...deps.liveThreads()]
      return {
        server: deps.server,
        thread: facts,
        rootOf: deps.rootOf,
        ports: deps
          .ports()
          .filter((r) => r.kind === 'port' && r.removedAt === null)
          .map((r) => ({ sessionId: r.sessionId, port: Number(r.identifier), pid: r.pid ?? null, what: r.what ?? null, label: r.label, callId: r.callId ?? null, callSure: r.callSure === true })),
        runs: deps.runs().map((r) => ({ id: r.id, sessionId: r.sessionId ?? null, pid: r.pid, name: r.name, what: r.what ?? null, ports: r.ports.map((p) => p.port) })),
        listening,
        tasks: (id) => {
          const work = deps.thread(id)?.background
          return { live: work?.tasks ?? [], ended: work?.ended ?? [] }
        },
        taskThreads: threads.filter((id) => (deps.thread(id)?.background?.ended?.length ?? 0) > 0),
        sessions: deps
          .sessions()
          .filter((s) => !s.idle && s.driver !== 'owner')
          .map((s) => ({ threadId: s.threadId, since: s.since, app: s.apps[0]?.name ?? null, computer: s.computer ?? null })),
        callOf: (pid) => tops.get(pid) ?? null,
        writes,
        services: (await services?.()) ?? []
      }
    }
  })
}
