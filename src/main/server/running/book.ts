import type { BackgroundTask, EndedTask } from '@shared/events'
import { listenerWords } from '@shared/devServerWords'
import { endReason } from '@shared/endWords'
import { memoryWhole, tightFacts } from '@shared/hostLoad'
import {
  CULPRIT_SHARE,
  ENDED_KEEP_MS,
  RUNNING_LINES,
  type RunningDetail,
  type RunningKind,
  type RunningLine,
  type RunningReason,
  type RunningReport,
  type RunningScope,
  type RunningThing
} from '@shared/running'
import { agentWords, groupWords, programOf, vmName, windowName } from '@shared/runningWords'
import type { LoadSnapshot } from '../load/sampler'
import { cpuBetween } from '../load/rollup'
import { groupKind, groupsOf, isHelperGroup, isToolGroup, looseKind, procKey, type LoadProc, type ProcGroup } from './things'

/**
 * The book: one record of the things on this host (docs/agents/what-is-running.md).
 * Every reader asks it, and it reads no machine of its own: it takes the look
 * the load sampler took (load/sampler.ts `snapshot`) and keeps the groups of
 * processes apart as things, each joined with what the host already knows of
 * it: the ledger's ports, the Dev Server button's runs, the agent apps'
 * background tasks, computer sessions. `thingsOf` is pure; `RunningBook`
 * keeps what lasts between reads (each thing's worst, the ended ones).
 */

export interface ThreadFacts {
  title: string
  masterId: string | null
  parentId: string | null
  /** "running", "idle", "watching", …; "archived" for an archived one. */
  state: string
}

/** A ledger port row of this host. */
export interface PortRow {
  sessionId: string
  port: number
  pid: number | null
  what: string | null
  label: string
  callId: string | null
  callSure: boolean
}

/** A Dev Server button's run that is running. */
export interface RunRow {
  id: string
  sessionId: string | null
  pid: number | null
  name: string
  what: string | null
  ports: number[]
}

/** A thread's computer-use session (computer/sessions.ts), as the book reads it. */
export interface SessionRow {
  threadId: string
  since: number
  app: string | null
  /** `browser:<pane>`, `vm:windows`; null for a window on this computer. */
  computer: string | null
}

export interface BookInput {
  snapshot: Pick<LoadSnapshot, 'look' | 'base' | 'harness' | 'marked' | 'answer'>
  server: number
  thread(id: string): ThreadFacts | null
  rootOf(id: string): string
  ports: readonly PortRow[]
  runs: readonly RunRow[]
  /** pid → the port it listens on, from the last listener scan. */
  listening: ReadonlyMap<number, number>
  /** Each thread's live background tasks and those that ended a short while ago. */
  tasks(threadId: string): { live: readonly BackgroundTask[]; ended: readonly EndedTask[] }
  /** Threads that have background tasks (live or ended), to find ended ones of. */
  taskThreads: readonly string[]
  sessions: readonly SessionRow[]
  /** The call a process's environment names (TEMP_CODE_CALL), where it was read. */
  callOf(pid: number): string | null
  /** Bytes each process has written to disk, where the host reads it. */
  writes: ReadonlyMap<number, number>
}

type Whose = Pick<RunningThing, 'threadId' | 'rootId' | 'masterId' | 'threadTitle' | 'threadState' | 'batch'>

/** A task begun this near a group's first process is that group's start, as a guess. */
export const CALL_TIE_MS = 2_000

const sinceOf = (p: LoadProc, at: number): number => p.since ?? at

/** Sums over processes. */
function cost(members: readonly LoadProc[], prev: Parameters<typeof cpuBetween>[1], writes: ReadonlyMap<number, number>): { cpu: number | null; memory: number; written?: number } {
  let cpu: number | null = null
  let memory = 0
  let written: number | undefined
  for (const p of members) {
    const c = cpuBetween(p, prev)
    if (c !== null) cpu = (cpu ?? 0) + c
    memory += p.rssKb * 1024
    const w = writes.get(p.pid)
    if (w !== undefined) written = (written ?? 0) + w
  }
  return { cpu: cpu === null ? null : Math.round(cpu * 100) / 100, memory, ...(written === undefined ? {} : { written }) }
}

const BROWSER = /(?:^|[\\/])(?:chrome|chromium|chrome-headless-shell|headless_shell)(?:\.exe)?(?:\s|$)/i
const WINDOW = /(?:^|[\\/])(?:electron|Xvfb)(?:\.exe)?(?:\s|$)/i

/** Each thing of the look, running, with its facts; and what is no thread's, as lines. Pure. */
export function thingsOf(input: BookInput): { things: RunningThing[]; docket: RunningLine[]; others: RunningLine[] } {
  const { look, base, harness, marked } = input.snapshot
  const tableMs = look.procsClock - base.procsClock
  const prev =
    look.procsOk && base.procsOk && tableMs > 0
      ? { cpuMs: new Map(base.procs.flatMap((p) => (p.cpuMs === null ? [] : [[procKey(p), p.cpuMs] as const]))), elapsedMs: tableMs }
      : null
  const at = look.at
  const { placed, groups } = groupsOf(look.procs, { server: input.server, harness, marked })
  const portByPid = new Map(input.ports.flatMap((r) => (r.pid ? [[r.pid, r] as const] : [])))
  const runByPid = new Map(input.runs.flatMap((r) => (r.pid ? [[r.pid, r] as const] : [])))
  const sessionByComputer = new Map(input.sessions.flatMap((s) => (s.computer ? [[s.computer, s] as const] : [])))

  const whose = (threadId: string): Whose => whoseOf(input, threadId)

  // A group's task: by the call its processes are marked with, else a task of its thread begun as it began (a guess).
  const taskOf = (group: ProcGroup): { task: BackgroundTask; sure: boolean } | null => {
    const live = input.tasks(group.thread).live
    const call = input.callOf(group.top.pid)
    const marked = call ? live.find((t) => t.callId === call) : undefined
    if (marked) return { task: marked, sure: true }
    const began = group.top.since
    if (began === undefined) return null
    const near = live.filter((t) => Math.abs(t.startedAt - began) <= CALL_TIE_MS)
    return near.length === 1 ? { task: near[0], sure: false } : null
  }

  const things: RunningThing[] = []
  const agents = new Map<number, { proc: LoadProc; members: LoadProc[]; helpers: number }>()
  for (const p of placed) if (p.at === 'harness') agents.set(p.proc.pid, { proc: p.proc, members: [p.proc], helpers: 0 })

  for (const group of groups) {
    // An agent app's MCP servers and its own searches are the agent app's cost, said in its detail.
    if (group.harness !== null && (isHelperGroup(group) || isToolGroup(group))) {
      const agent = agents.get(group.harness)
      if (agent) {
        agent.members.push(...group.members)
        if (isHelperGroup(group)) agent.helpers++
        continue
      }
    }
    const members = group.members
    const topDown = [...members].sort((a, b) => (a.pid === group.top.pid ? -1 : b.pid === group.top.pid ? 1 : sinceOf(a, at) - sinceOf(b, at) || a.pid - b.pid))
    const heaviest = [...members].sort((a, b) => b.rssKb - a.rssKb)
    const args = topDown.map((p) => p.args)
    const tie = taskOf(group)
    const ledger = members.map((p) => portByPid.get(p.pid)).find((r) => r !== undefined)
    const run = members.map((p) => runByPid.get(p.pid)).find((r) => r !== undefined)
    const listener = members.map((p) => input.listening.get(p.pid)).find((port) => port !== undefined)
    const port = ledger?.port ?? run?.ports[0] ?? listener
    const words = groupWords(heaviest.map((p) => p.args), args)
    const kindOf = groupKind(group)
    let kind: RunningKind = 'command'
    let name: string
    const detail: RunningDetail = words.head ? { head: words.head } : {}
    if (kindOf.kind === 'vm') {
      kind = 'vm'
      name = vmName(kindOf.by.args)
    } else if (port !== undefined) {
      kind = 'server'
      detail.port = port
      const listens = members.find((p) => input.listening.get(p.pid) === port)
      name = ledger?.what ?? run?.what ?? listenerWords(listens?.args ?? null, ledger?.label ?? args.join(' '))
    } else if (members.some((p) => BROWSER.test(p.args))) {
      kind = 'browser'
      name = 'Browser'
    } else if (members.some((p) => WINDOW.test(p.args))) {
      kind = 'window'
      name = windowName(args)
    } else name = words.name ?? tie?.task.label ?? (words.head || programOf(heaviest[0].args))
    const said = tie?.task.label && tie.task.label !== name ? tie.task.label : undefined
    const callId = tie?.task.callId ?? ledger?.callId ?? input.callOf(group.top.pid) ?? undefined
    const callSure = tie ? tie.sure : ledger ? ledger.callSure : callId !== undefined
    things.push({
      id: `p:${procKey(group.top)}`,
      kind,
      name,
      ...(said ? { said } : {}),
      detail,
      ...whose(group.thread),
      state: 'running',
      since: Math.min(...members.map((p) => sinceOf(p, at))),
      ...cost(members, prev, input.writes),
      processes: members.length,
      ...(callId ? { callId, callSure } : {}),
      ...(tie ? { taskId: tie.task.id } : {}),
      tail: tie !== null || run !== undefined || ledger !== undefined,
      stop: true
    })
  }

  for (const { proc, members, helpers } of agents.values()) {
    const threadId = harness.get(proc.pid)!
    things.push({
      id: `agent:${procKey(proc)}`,
      kind: 'agent',
      name: 'Agent app',
      detail: { what: agentWords(proc.args), ...(helpers ? { helpers } : {}) },
      ...whose(threadId),
      state: 'running',
      since: sinceOf(proc, at),
      ...cost(members, prev, input.writes),
      processes: members.length,
      tail: false,
      stop: false,
      stopNote: 'Stop the thread to end its agent app'
    })
  }

  // What is no thread's: Docket's own parts, a machine a computer session holds, other programs.
  const docket = new Map<string, LoadProc[]>()
  const others = new Map<string, LoadProc[]>()
  const vms = new Map<string, LoadProc[]>()
  const push = (map: Map<string, LoadProc[]>, key: string, p: LoadProc): void => {
    const list = map.get(key)
    if (list) list.push(p)
    else map.set(key, [p])
  }
  for (const p of placed) {
    if (p.at === 'other') push(others, programOf(p.proc.args), p.proc)
    else if (p.at === 'loose') {
      const loose = looseKind(p.proc, p.chain)
      if (loose.kind === 'vm') push(vms, vmName(loose.vm.args), p.proc)
      else push(docket, p.proc.pid === input.server ? 'Server' : loose.kind === 'harness' ? 'Agent apps kept warm' : loose.kind === 'helper' ? 'Add-on servers' : "Docket's helpers", p.proc)
    }
  }
  // The Windows VM the keeper runs is the thing of the thread whose session holds it; else a line of Docket's.
  const vmSession = sessionByComputer.get('vm:windows')
  for (const [vm, members] of vms) {
    if (vmSession && vm === 'Windows VM') {
      things.push(hosted(vmSession, 'vm', vm, {}, members, prev, input, whose))
      sessionByComputer.delete('vm:windows')
    } else for (const p of members) push(docket, vm, p)
  }
  for (const session of input.sessions) {
    if (session.computer === 'vm:windows') continue
    if (session.computer?.startsWith('browser:')) things.push(hosted(session, 'browser', 'Browser page', { pages: 1 }, [], prev, input, whose))
    else things.push(hosted(session, 'computer', 'Computer use', session.app ? { what: session.app } : {}, [], prev, input, whose))
  }

  const lines = (map: Map<string, LoadProc[]>): RunningLine[] =>
    [...map]
      .map(([name, members]) => {
        const { cpu, memory } = cost(members, prev, new Map())
        return { name, cpu, memory, processes: members.length }
      })
      .sort((a, b) => b.memory - a.memory)
      .slice(0, RUNNING_LINES)
  const group = look.group
  const docketLines = lines(docket)
  // Under a memory limit the unit counts files kept for it and the kernel's part, which no process shows.
  if (look.limit?.memory && group) {
    if (group.file) docketLines.push({ name: 'File cache', cpu: null, memory: group.file, processes: 0 })
    if (group.kernel) docketLines.push({ name: 'Kernel memory', cpu: null, memory: group.kernel, processes: 0 })
  }
  return { things, docket: docketLines, others: lines(others) }
}

/** A thing a session names: the VM it holds, a page of the box's browser, a computer it drives. */
function hosted(
  session: SessionRow,
  kind: RunningKind,
  name: string,
  detail: RunningDetail,
  members: readonly LoadProc[],
  prev: Parameters<typeof cpuBetween>[1],
  input: BookInput,
  whose: (threadId: string) => Whose
): RunningThing {
  const id = session.computer ?? `computer:${session.threadId}`
  return {
    id,
    kind,
    name,
    detail,
    ...whose(session.threadId),
    state: 'running',
    since: session.since,
    ...(members.length ? cost(members, prev, input.writes) : { cpu: null, memory: 0 }),
    processes: members.length,
    tail: false,
    see: kind === 'computer' ? 'computer' : 'video',
    stop: true
  }
}

/** The things a scope holds. */
export function inScope(thing: Pick<RunningThing, 'threadId' | 'rootId' | 'masterId'>, scope: RunningScope, ancestors: (id: string) => readonly string[]): boolean {
  if ('host' in scope) return true
  if ('batch' in scope) return thing.masterId === scope.batch || thing.rootId === scope.batch
  return thing.threadId === scope.thread || ancestors(thing.threadId).includes(scope.thread)
}

/** Running things heaviest first, each agent app after its thread's other things; then ended ones, newest first. */
export function ordered(things: readonly RunningThing[], wholes: { cores: number; memory: number }): RunningThing[] {
  const weight = (t: RunningThing): number => Math.max(wholes.memory > 0 ? t.memory / wholes.memory : 0, wholes.cores > 0 && t.cpu !== null ? t.cpu / wholes.cores : 0)
  const running = things.filter((t) => t.state !== 'ended').sort((a, b) => Number(a.kind === 'agent') - Number(b.kind === 'agent') || weight(b) - weight(a))
  const ended = things.filter((t) => t.state === 'ended').sort((a, b) => (b.ended?.at ?? 0) - (a.ended?.at ?? 0))
  return [...running, ...ended]
}

export interface BookDeps {
  snapshot(): Promise<BookInput['snapshot']>
  /** The rest of a read's input, asked once the look is in hand. */
  facts(snapshot: BookInput['snapshot']): Promise<Omit<BookInput, 'snapshot'>>
  /** This computer, as a report names it: its name can change while the server runs. */
  host(): RunningReport['host']
  /** The tail of a task's output, for why it ended; null where there is none. */
  tailOf(threadId: string, taskId: string): Promise<string | null>
  /** The thread ids above a thread (its parent, its parent's …), for a thread's scope. */
  ancestors(id: string): readonly string[]
  now?: () => number
}

interface Kept {
  peak: { cpu: number | null; memory: number }
}

/** What the guard ended, by the process it ended (processGuard.ts): an ended thing's reason. */
export interface GuardEnd {
  pid: number
  threadId: string
  why: 'orphan' | 'cap'
  args: string
  at: number
}

export class RunningBook {
  private readonly kept = new Map<string, Kept>()
  /** Things that ended badly, kept ENDED_KEEP_MS, by id. */
  private readonly ended = new Map<string, RunningThing>()
  /** What each running thing was at the last read, to say a swept one's name. */
  private last = new Map<string, RunningThing>()
  /** The guard's ends since the last read, by pid. */
  private readonly guardEnds = new Map<number, GuardEnd>()
  /** Ended tasks already looked at, by thread and task, so a tail is read once. */
  private readonly seenEnds = new Set<string>()

  constructor(private readonly deps: BookDeps) {}

  /** The guard ended a process: the thing it was of ends with the guard's reason. */
  guardEnded(end: GuardEnd): void {
    this.guardEnds.set(end.pid, end)
  }

  async read(scope: RunningScope = { host: true }): Promise<RunningReport> {
    const now = (this.deps.now ?? Date.now)()
    const snapshot = await this.deps.snapshot()
    const input = { snapshot, ...(await this.deps.facts(snapshot)) }
    // A table that failed says nothing of processes: only hosted things are listed then.
    const tableOk = snapshot.look.procsOk
    const made = thingsOf(tableOk ? input : { ...input, snapshot: { ...snapshot, look: { ...snapshot.look, procs: [] } } })
    const { things } = made
    const docket = tableOk ? made.docket : []
    const others = tableOk ? made.others : []
    const live = new Map(things.map((t) => [t.id, t]))

    for (const thing of things) {
      const kept = this.kept.get(thing.id) ?? { peak: { cpu: thing.cpu, memory: thing.memory } }
      const cpu = kept.peak.cpu === null ? thing.cpu : thing.cpu === null ? kept.peak.cpu : Math.max(kept.peak.cpu, thing.cpu)
      kept.peak = { cpu, memory: Math.max(kept.peak.memory, thing.memory) }
      this.kept.set(thing.id, kept)
      thing.peak = kept.peak
    }
    // A thing the guard ended since the last read leaves with its reason; any other that went leaves quietly.
    for (const [id, was] of this.last) {
      if (live.has(id) || !tableOk) continue
      const pid = Number(/^p:(\d+)/.exec(id)?.[1])
      const end = this.guardEnds.get(pid)
      if (end) this.end(was, end.at, end.why === 'cap' ? 'capped' : 'swept', { kind: end.why === 'cap' ? 'memory-cap' : 'lost-parent' })
    }
    this.guardEnds.clear()
    for (const id of this.kept.keys()) if (!live.has(id)) this.kept.delete(id)
    await this.failedTasks(input, things, now)
    // A thread that starts a thing of the same name again, or 30 minutes, clears an ended one.
    for (const [id, thing] of this.ended) {
      const again = things.some((t) => t.threadId === thing.threadId && t.name === thing.name)
      if (again || now - (thing.ended?.at ?? 0) > ENDED_KEEP_MS) this.ended.delete(id)
    }
    this.last = live

    const all = [...things, ...this.ended.values()].filter((t) => inScope(t, scope, this.deps.ancestors))
    const { answer } = snapshot
    const whole = memoryWhole(answer)
    const running = all.filter((t) => t.state !== 'ended')
    const tight = tightFacts(answer)[0]
    const heaviest = [...things].filter((t) => t.kind !== 'agent').sort((a, b) => b.memory - a.memory)[0]
    const culprit = tight?.what === 'memory' && heaviest && heaviest.memory >= CULPRIT_SHARE * whole.total ? heaviest : null
    const sumCpu = running.reduce<number | null>((sum, t) => (t.cpu === null ? sum : (sum ?? 0) + t.cpu), null)
    const hostScope = 'host' in scope
    return {
      at: answer.at,
      host: this.deps.host(),
      complete: snapshot.look.procsOk,
      things: ordered(all, { cores: answer.machine.cores, memory: whole.total }),
      machine: {
        cores: answer.machine.cores,
        cpu: answer.machine.cpu,
        memUsed: whole.used,
        memTotal: whole.total,
        ...(tight
          ? {
              tight: {
                what: tight.what,
                ...(culprit ? { culprit: { thing: culprit.id, name: culprit.name, threadId: culprit.threadId, threadTitle: culprit.threadTitle, memory: culprit.memory } } : {})
              }
            }
          : {})
      },
      sum: {
        cpu: sumCpu === null ? null : Math.round(sumCpu * 100) / 100,
        memory: running.reduce((sum, t) => sum + t.memory, 0),
        things: running.filter((t) => t.kind !== 'agent').length,
        threads: new Set(running.map((t) => t.threadId)).size
      },
      docket: hostScope ? docket : [],
      others: hostScope ? others : []
    }
  }

  private end(was: RunningThing, at: number, how: NonNullable<RunningThing['ended']>['how'], reason?: RunningReason): void {
    this.ended.set(was.id, {
      ...was,
      state: 'ended',
      ended: { at, how, bad: how === 'failed' || how === 'swept' || how === 'capped', ...(reason ? { reason } : {}) },
      cpu: null,
      stop: false,
      tail: was.tail
    })
  }

  /** A task the agent app says failed keeps a row, with why when its output says: a taken port names who holds it now. */
  private async failedTasks(input: BookInput, things: readonly RunningThing[], now: number): Promise<void> {
    for (const threadId of input.taskThreads) {
      for (const task of input.tasks(threadId).ended) {
        const key = `${threadId}\0${task.id}`
        if (task.outcome !== 'failed' || this.seenEnds.has(key) || now - task.endedAt > ENDED_KEEP_MS) continue
        this.seenEnds.add(key)
        const was = [...this.last.values()].find((t) => t.threadId === threadId && t.taskId === task.id)
        const tail = await this.deps.tailOf(threadId, task.id).catch(() => null)
        let reason = tail ? endReason(tail.slice(-4096)) : null
        if (reason?.kind === 'port-taken' && reason.port !== undefined) {
          const holder = things.find((t) => t.state === 'running' && t.detail.port === reason!.port)
          if (holder) reason = { ...reason, heldBy: { name: holder.name, threadId: holder.threadId, threadTitle: holder.threadTitle } }
        }
        const thing: RunningThing = was ?? {
          id: `task:${threadId}:${task.id}`,
          kind: 'command',
          name: task.label,
          detail: {},
          ...whoseOf(input, threadId),
          state: 'running',
          since: task.startedAt,
          cpu: null,
          memory: 0,
          processes: 0,
          ...(task.callId ? { callId: task.callId, callSure: true } : {}),
          taskId: task.id,
          tail: true,
          stop: false
        }
        this.end(thing, task.endedAt, 'failed', reason ?? undefined)
      }
    }
    // Forget a looked-at end once it is past keeping.
    if (this.seenEnds.size > 2_000) this.seenEnds.clear()
  }
}

/** Whose a thing is: its thread, that thread's top-level thread and the top-level's master. */
function whoseOf(input: Pick<BookInput, 'thread' | 'rootOf'>, threadId: string): Whose {
  const facts = input.thread(threadId)
  const rootId = facts ? input.rootOf(threadId) : threadId
  const masterId = input.thread(rootId)?.masterId ?? undefined
  const batch = masterId ? input.thread(masterId)?.title : undefined
  return { threadId, rootId, ...(masterId ? { masterId } : {}), threadTitle: facts?.title ?? 'A thread that has ended', threadState: facts?.state ?? 'gone', ...(batch ? { batch } : {}) }
}
