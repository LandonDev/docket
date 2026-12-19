import { LOAD_ROWS, costWeight, type LoadBatch, type LoadCost, type LoadKind, type LoadPart, type LoadThread } from '@shared/hostLoad'
import { SHELL, instanceName, jobName, programOf, vmName } from '@shared/runningWords'
import { groupKind, groupsOf, looseKind, procKey, type GroupFacts, type LoadProc } from '../running/things'

/**
 * Whose a computer's processes are and what they cost, from one process
 * table (docs/agents/host-load.md "The roll-up"). Pure: the sampler
 * (sampler.ts) reads the table and the facts, this says what they add up to.
 *
 * A process is a thread's when a harness is above it in the tree (a Bash
 * call, an MCP server, a dev instance are all children of the agent app that
 * started them), or, with no harness above it, when its environment carries
 * the thread's mark (`marked`: a job that outlived its shell). Its kind is
 * read from the tree the same way: the harness itself, an MCP server (a
 * direct child of the harness that is no shell and names `mcp`), a virtual
 * machine, a dev instance or browser, else a job. One of Docket's own
 * processes that is no thread's is Docket itself, but an agent app kept warm
 * for the next thread, which is an agent app.
 *
 * A job is one Bash call: everything under one child of the harness. It is
 * named by what it runs ("Typecheck", "Tests"), read from its processes'
 * command lines, else by its heaviest program; a thread's calls of one name
 * are one cost.
 */

export { procKey, type LoadProc } from '../running/things'
export { headOf, isMcpServer, jobName, programOf, vmName } from '@shared/runningWords'

export interface RollFacts extends GroupFacts {
  /** Each process's CPU ms at the look before this one, by `procKey`, and the ms between the two tables; null when there is no fair base. */
  prev: { cpuMs: ReadonlyMap<string, number>; elapsedMs: number } | null
  thread(id: string): { title: string; masterId: string | null } | null
  /** The wholes a cost is weighed against. */
  wholes: { cores: number; memory: number }
}

export interface RollUp {
  /** Docket's processes by kind, and `other` when the table held programs that are not Docket's. */
  parts: LoadPart[]
  costs: LoadCost[]
  threads: LoadThread[]
  batches: LoadBatch[]
  /** Docket's processes together. */
  docket: { cpu: number | null; memory: number; processes: number }
}

/** The cores a process kept busy between two tables; null for one the table before did not hold (it may have begun since). */
export function cpuBetween(p: LoadProc, prev: RollFacts['prev']): number | null {
  if (!prev || p.cpuMs === null || prev.elapsedMs <= 0) return null
  const before = prev.cpuMs.get(procKey(p))
  return before === undefined || before > p.cpuMs ? null : (p.cpuMs - before) / prev.elapsedMs
}

interface Sum {
  cpu: number | null
  memory: number
  processes: number
}
const none = (): Sum => ({ cpu: null, memory: 0, processes: 0 })
const add = (sum: Sum, cpu: number | null, memory: number, processes = 1): void => {
  sum.memory += memory
  sum.processes += processes
  if (cpu !== null) sum.cpu = (sum.cpu ?? 0) + cpu
}
const round = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100)

export function rollUp(procs: readonly LoadProc[], facts: RollFacts): RollUp {
  const cpuOf = (p: LoadProc): number | null => cpuBetween(p, facts.prev)

  const parts = new Map<LoadKind, Sum>()
  const threads = new Map<string, Sum>()
  const others = new Map<string, Sum>()
  const docket = none()
  // Agent apps, MCP servers and Docket's own processes are one cost each, whoever's they are: much the same size in
  // every thread. A job, an instance and a machine are one thread's, named, and a thread's jobs of one name are one.
  const rows = new Map<string, { kind: LoadKind; name: string; thread: string | null; sum: Sum; threads: Set<string> }>()
  const sumOf = <K>(map: Map<K, Sum>, key: K): Sum => {
    const sum = map.get(key) ?? none()
    map.set(key, sum)
    return sum
  }
  const tally = (kind: LoadKind, name: string, thread: string | null, sum: Sum): void => {
    add(docket, sum.cpu, sum.memory, sum.processes)
    add(sumOf(parts, kind), sum.cpu, sum.memory, sum.processes)
    if (thread !== null) add(sumOf(threads, thread), sum.cpu, sum.memory, sum.processes)
    const shared = kind === 'harness' || kind === 'helper' || kind === 'docket'
    const key = shared ? kind : `${kind}\0${thread ?? ''}\0${name}`
    const row = rows.get(key) ?? { kind, name, thread: shared ? null : thread, sum: none(), threads: new Set<string>() }
    rows.set(key, row)
    add(row.sum, sum.cpu, sum.memory, sum.processes)
    if (thread !== null) row.threads.add(thread)
  }

  // One grouping for the load list and the book (running/things.ts).
  const { placed, groups } = groupsOf(procs, facts)
  for (const at of placed) {
    const p = at.proc
    const one: Sum = { cpu: cpuOf(p), memory: p.rssKb * 1024, processes: 1 }
    if (at.at === 'other') {
      // Not Docket's: one part, and a cost per program.
      add(sumOf(parts, 'other'), one.cpu, one.memory)
      add(sumOf(others, programOf(p.args)), one.cpu, one.memory)
    } else if (at.at === 'harness') tally('harness', 'Agent apps', at.thread, one)
    else if (at.at === 'loose') {
      // No thread's: a machine the keeper runs, an add-on's server, an agent app kept warm, else Docket itself.
      const loose = looseKind(p, at.chain)
      if (loose.kind === 'vm') tally('vm', vmName(loose.vm.args), null, one)
      else tally(loose.kind, loose.kind === 'harness' ? 'Agent apps' : loose.kind === 'helper' ? 'MCP servers' : 'Docket itself', null, one)
    }
  }
  for (const group of groups) {
    const { thread, members } = group
    const sum = none()
    for (const p of members) add(sum, cpuOf(p), p.rssKb * 1024)
    const kind = groupKind(group)
    if (kind.kind === 'vm') tally('vm', vmName(kind.by.args), thread, sum)
    else if (kind.kind === 'helper') tally('helper', 'MCP servers', thread, sum)
    else if (kind.kind === 'instance') tally('instance', instanceName(kind.by.args), thread, sum)
    // A job is named by what it runs, read off its heaviest processes first; else by its heaviest program that is no shell.
    else {
      const heaviest = [...members].sort((a, b) => b.rssKb - a.rssKb)
      // A shell's words are the model's command, any text at all: only what runs under it names the job.
      const programs = heaviest.filter((p) => !SHELL.test(p.args))
      tally('job', programs.map((p) => jobName(p.args)).find((n) => n !== null) ?? programOf((programs[0] ?? heaviest[0]).args), thread, sum)
    }
  }

  const meta = (id: string): { title: string; masterId: string | null } => facts.thread(id) ?? { title: 'A thread that has ended', masterId: null }
  const batchOf = (masterId: string | null): string | undefined => (masterId ? facts.thread(masterId)?.title : undefined)
  const worst = <T extends { cpu: number | null; memory: number }>(list: T[]): T[] =>
    list.sort((a, b) => costWeight(b, facts.wholes) - costWeight(a, facts.wholes)).slice(0, LOAD_ROWS)

  const costs: LoadCost[] = [...rows.values()].map((row) => {
    const whose = row.thread ? meta(row.thread) : null
    const batch = whose ? batchOf(whose.masterId) : undefined
    return {
      name: row.name,
      kind: row.kind,
      cpu: round(row.sum.cpu),
      memory: row.sum.memory,
      ...(row.thread && whose ? { threadId: row.thread, threadTitle: whose.title, ...(batch ? { batch } : {}) } : {}),
      ...(!row.thread && row.threads.size > 0 ? { threads: row.threads.size } : {})
    }
  })
  for (const [name, sum] of others) costs.push({ name, kind: 'other', cpu: round(sum.cpu), memory: sum.memory })

  // A master's own cost is its batch's too.
  const masters = new Set([...threads.keys()].map((id) => meta(id).masterId).filter((id): id is string => id !== null))
  const batches = new Map<string, Sum>()
  const threadRows: LoadThread[] = [...threads].map(([threadId, sum]) => {
    const { title, masterId } = meta(threadId)
    // A batch is said only where its master is this host's own: a master on another computer is opened there.
    const of = masterId ?? (masters.has(threadId) ? threadId : null)
    if (of && facts.thread(of)) add(sumOf(batches, of), sum.cpu, sum.memory)
    const batch = batchOf(masterId)
    return { threadId, title, ...(masterId ? { masterId } : {}), ...(batch ? { batch } : {}), cpu: round(sum.cpu), memory: sum.memory }
  })

  return {
    parts: [...parts].map(([kind, sum]) => ({ kind, cpu: round(sum.cpu), memory: sum.memory, processes: sum.processes })),
    costs: worst(costs),
    threads: worst(threadRows),
    // A batch's sum counted one for each thread added to it.
    batches: worst([...batches].map(([masterId, sum]) => ({ masterId, title: meta(masterId).title, threads: sum.processes, cpu: round(sum.cpu), memory: sum.memory }))),
    docket: { cpu: round(docket.cpu), memory: docket.memory, processes: docket.processes }
  }
}
