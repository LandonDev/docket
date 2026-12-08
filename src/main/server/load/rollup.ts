import { LOAD_ROWS, costWeight, type LoadBatch, type LoadCost, type LoadKind, type LoadPart, type LoadThread } from '@shared/hostLoad'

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

export interface LoadProc {
  pid: number
  ppid: number
  rssKb: number
  /** CPU time it has used since it began, in ms; null where the table does not say. */
  cpuMs: number | null
  /** When it began, where the table says (Linux, in ticks after boot): with the pid, its identity across looks. */
  start: number | null
  args: string
  /** One of Docket's: in the server's cgroup, or under the server in the tree. */
  own: boolean
}

export interface RollFacts {
  /** The server's own pid: a chain stops under it, so nothing is read off the server's own command line. */
  server: number
  /** Harness pid → its thread. */
  harness: ReadonlyMap<number, string>
  /** A process with no harness above it → the thread its environment names. */
  marked: ReadonlyMap<number, string>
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

/** A process's identity across looks: its pid, and when it began where the table says, so a reused pid is a new process. */
export const procKey = (p: Pick<LoadProc, 'pid' | 'start'>): string => (p.start === null ? String(p.pid) : `${p.pid}@${p.start}`)

const SHELL = /^(?:\S*\/)?(?:ba|z|da|k|fi)?sh(?:\s|$)/
const VM = /(?:^|[\\/])qemu-system-[\w.-]+(?:\.exe)?(?:\s|$)/
const INSTANCE = /(?:^|[\\/])(?:electron|chrome|chromium|chrome-headless-shell|headless_shell|Xvfb)(?:\.exe)?(?:\s|$)/i
/** An agent app's own process by its command line: one kept warm has no thread yet. */
const HARNESS = /(?:^|[\\/])claude(?:\.exe)?(?:\s.*)?\s--output-format\s+stream-json|(?:^|[\\/])codex(?:\.exe)?(?:\s.*)?\sapp-server(?:\s|$)|(?:^|[\\/])muse(?:\.exe)?(?:\s.*)?\sserve(?:\s|$)/
/** Programs that run a script or a package named after them: what they run is the next words, not the program. */
const RUNNERS = new Set(['node', 'bun', 'bunx', 'npx', 'npm', 'pnpm', 'yarn', 'deno', 'python', 'python3', 'uv', 'uvx', 'java'])

/** A command line's words, the first whole even when it is a quoted path with spaces. */
function wordsOf(args: string): string[] {
  const text = args.trimStart()
  if (text.startsWith('"')) {
    const end = text.indexOf('"', 1)
    if (end > 0) return [text.slice(1, end), ...text.slice(end + 1).trim().split(/\s+/).filter(Boolean)]
  }
  return text.split(/\s+/).filter(Boolean)
}

const fileOf = (path: string): string => path.split(/[\\/]/).pop() ?? path

/**
 * What a command line runs, in its own words: the program, and for a runner (node, npx, java…) the next two words
 * that are no flag, which name the script or package. Never the rest, so a file it reads (`tail typecheck.log`) or a
 * folder it works in names nothing.
 */
export function headOf(args: string): string[] {
  const [first = '', ...rest] = wordsOf(args)
  const program = fileOf(first).replace(/\.exe$/i, '')
  if (!RUNNERS.has(program.toLowerCase())) return [program]
  return [program, ...rest.filter((word) => !word.startsWith('-')).slice(0, 2)]
}

/** An MCP server, by what it runs: a program or package named for MCP, or a command whose own word is `mcp` (`convex mcp start`). */
export function isMcpServer(args: string): boolean {
  if (headOf(args).some((word) => /mcp|modelcontextprotocol/i.test(word))) return true
  return wordsOf(args).slice(0, 4).some((word) => word === 'mcp')
}

/** What a process is doing, by its command line; the first that matches names its job. */
const JOBS: [string, RegExp][] = [
  ['Tests', /\bvitest\b|tinypool|\bjest\b|\bbun test\b|\bswift(?:pm)?-test|\bxctest\b/],
  ['Typecheck', /(?:^|[\s/])tsc(?:\s|$)|scripts\/typecheck\.ts|\btypecheck\b/],
  ['Gate', /scripts\/gate\.ts|\brun gate\b/],
  ['Proof', /scripts\/e2e-|\bjourneys\b|docket-walk|\bplaywright\b/],
  ['Previews', /ui[-:]preview/],
  ['Build', /electron-vite build|electron-builder|\bvite build\b|\besbuild\b|\bxcodebuild\b|\bswift-build\b|\bswift-frontend\b|\bcargo\b|\brustc\b/],
  ['Java build', /\bgradle\w*\b|\bmaven\b|(?:^|[\s/])mvn(?:\s|$)|\bjavac\b/],
  ['Java', /(?:^|\/)java(?:\s|$)/],
  ['LibreOffice', /\bsoffice\b/]
]

/** A job's name from what one of its processes runs, or null. */
export function jobName(args: string): string | null {
  const head = headOf(args).join(' ')
  for (const [name, re] of JOBS) if (re.test(head)) return name
  return null
}

/** The program a command line runs, as its file's name: "/usr/bin/java -jar x" is "java". */
export function programOf(args: string): string {
  return fileOf(wordsOf(args)[0] ?? '') || 'unknown'
}

/** A virtual machine's name: the rig's Windows machines by what they are for, any other by kind alone (its own name may say anything). */
export function vmName(args: string): string {
  const name = /\s-name\s+(?:guest=)?([^,\s]+)/.exec(args)?.[1] ?? ''
  if (!/^tc-win/.test(name)) return 'Virtual machine'
  return /standing/.test(name) ? "Work's Windows VM" : 'Windows VM'
}

const instanceName = (args: string): string => (/(?:^|[\\/])electron(?:\.exe)?(?:\s|$)/i.test(args) ? 'Dev instance' : /(?:^|\/)Xvfb(?:\s|$)/.test(args) ? 'Xvfb' : 'Browser')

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
  const byPid = new Map(procs.map((p) => [p.pid, p]))
  /**
   * The cores a process kept busy between the two tables. One the table before did not hold is not known: it may
   * have begun since or been missed, and its lifetime CPU says nothing of the span. The next look knows it.
   */
  const cpuOf = (p: LoadProc): number | null => {
    if (!facts.prev || p.cpuMs === null || facts.prev.elapsedMs <= 0) return null
    const before = facts.prev.cpuMs.get(procKey(p))
    return before === undefined || before > p.cpuMs ? null : (p.cpuMs - before) / facts.prev.elapsedMs
  }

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

  /** A thread's processes under one child of its harness (one Bash call, one server), or under one top with its mark. */
  const groups = new Map<string, { thread: string; top: LoadProc; started: boolean; members: LoadProc[]; sum: Sum }>()
  for (const p of procs) {
    const one: Sum = { cpu: cpuOf(p), memory: p.rssKb * 1024, processes: 1 }
    if (!p.own) {
      // Not Docket's: one part, and a cost per program.
      add(sumOf(parts, 'other'), one.cpu, one.memory)
      add(sumOf(others, programOf(p.args)), one.cpu, one.memory)
      continue
    }
    if (facts.harness.has(p.pid)) {
      tally('harness', 'Agent apps', facts.harness.get(p.pid)!, one)
      continue
    }
    // The chain from the process up to, and not including, the harness or the server above it.
    const chain: LoadProc[] = [p]
    let harness: number | null = null
    for (let at = byPid.get(p.ppid), hops = 0; at && at.own && at.pid !== facts.server && hops < 64; at = byPid.get(at.ppid), hops++) {
      if (facts.harness.has(at.pid)) {
        harness = at.pid
        break
      }
      chain.push(at)
    }
    const top = chain[chain.length - 1]
    const thread = harness !== null ? facts.harness.get(harness)! : (chain.map((c) => facts.marked.get(c.pid)).find((id) => id !== undefined) ?? null)
    if (thread === null) {
      // No thread's: a machine the keeper runs, an add-on's server, an agent app kept warm, else Docket itself.
      const vm = chain.find((c) => VM.test(c.args))
      if (vm) tally('vm', vmName(vm.args), null, one)
      else if (HARNESS.test(p.args)) tally('harness', 'Agent apps', null, one)
      else if (chain.some((c) => !SHELL.test(c.args) && isMcpServer(c.args))) tally('helper', 'MCP servers', null, one)
      else tally('docket', 'Docket itself', null, one)
      continue
    }
    const key = `${thread}\0${top.pid}`
    const group = groups.get(key) ?? { thread, top, started: harness !== null, members: [], sum: none() }
    groups.set(key, group)
    group.members.push(p)
    add(group.sum, one.cpu, one.memory)
  }
  for (const { thread, top, started, members, sum } of groups.values()) {
    const heaviest = [...members].sort((a, b) => b.rssKb - a.rssKb)
    const vm = members.find((p) => VM.test(p.args))
    const instance = members.find((p) => INSTANCE.test(p.args))
    if (vm) tally('vm', vmName(vm.args), thread, sum)
    // An MCP server is started by the app itself, never through a shell; a Bash call always is.
    else if (started && !SHELL.test(top.args) && isMcpServer(top.args)) tally('helper', 'MCP servers', thread, sum)
    else if (instance) tally('instance', instanceName(instance.args), thread, sum)
    // A job is named by what it runs, read off its heaviest processes first; else by its heaviest program that is no shell.
    else {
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
