import { HARNESS, INSTANCE, SHELL, VM, isMcpServer, isToolHelper } from '@shared/runningWords'

/**
 * Whose a computer's processes are, from one process table: the one grouping
 * the load roll-up (load/rollup.ts) sums into costs and the book (book.ts)
 * keeps apart as things (docs/agents/what-is-running.md "The record").
 *
 * A process is a thread's when an agent app (a harness) is above it in the
 * tree, or, with none above it, when its environment carries the thread's
 * mark (`marked`: a job that outlived its shell). A thread's processes fall
 * into groups: everything under one child of its agent app (one Bash call,
 * one server, one MCP server), or under one parentless process with its
 * mark. One of Docket's own processes that is no thread's is `loose`, with
 * the chain above it; a process that is not Docket's is `other`. Pure.
 */

export interface LoadProc {
  pid: number
  ppid: number
  /** Its process group, where the table says. */
  pgid?: number
  rssKb: number
  /** CPU time it has used since it began, in ms; null where the table does not say. */
  cpuMs: number | null
  /** When it began, where the table says (Linux, in ticks after boot): with the pid, its identity across looks. */
  start: number | null
  /** When it began, epoch ms, where the table says or it can be worked out. */
  since?: number
  args: string
  /** One of Docket's: in the server's cgroup, or under the server in the tree. */
  own: boolean
}

/** A process's identity across looks: its pid, and when it began where the table says, so a reused pid is a new process. */
export const procKey = (p: Pick<LoadProc, 'pid' | 'start'>): string => (p.start === null ? String(p.pid) : `${p.pid}@${p.start}`)

export interface GroupFacts {
  /** The server's own pid: a chain stops under it, so nothing is read off the server's own command line. */
  server: number
  /** Harness pid → its thread. */
  harness: ReadonlyMap<number, string>
  /** A process with no harness above it → the thread its environment names. */
  marked: ReadonlyMap<number, string>
}

/** A thread's processes under one child of its harness, or under one top with its mark. */
export interface ProcGroup {
  thread: string
  /** The process the group hangs from: the harness's child, or the highest of Docket's above a marked process. */
  top: LoadProc
  /** Under a live harness (its pid), or null for a group known by its mark alone. */
  harness: number | null
  members: LoadProc[]
}

/** Where one process stands. */
export type Placed =
  | { at: 'other'; proc: LoadProc }
  | { at: 'harness'; proc: LoadProc; thread: string }
  | { at: 'loose'; proc: LoadProc; chain: LoadProc[] }
  | { at: 'group'; proc: LoadProc; group: ProcGroup }

export interface Grouped {
  /** Every process in the table's order, with where it stands. */
  placed: Placed[]
  /** The groups, in the order their first process came. */
  groups: ProcGroup[]
}

export function groupsOf(procs: readonly LoadProc[], facts: GroupFacts): Grouped {
  const byPid = new Map(procs.map((p) => [p.pid, p]))
  const groups = new Map<string, ProcGroup>()
  const placed: Placed[] = []
  for (const p of procs) {
    if (!p.own) {
      placed.push({ at: 'other', proc: p })
      continue
    }
    if (facts.harness.has(p.pid)) {
      placed.push({ at: 'harness', proc: p, thread: facts.harness.get(p.pid)! })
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
      placed.push({ at: 'loose', proc: p, chain })
      continue
    }
    const key = `${thread}\0${top.pid}`
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { thread, top, harness, members: [] }))
    group.members.push(p)
    placed.push({ at: 'group', proc: p, group })
  }
  return { placed, groups: [...groups.values()] }
}

/** What a loose process of Docket's is: a machine the keeper runs, an agent app kept warm, an add-on's server, else Docket itself. */
export function looseKind(proc: LoadProc, chain: readonly LoadProc[]): { kind: 'vm'; vm: LoadProc } | { kind: 'harness' | 'helper' | 'docket' } {
  const vm = chain.find((c) => VM.test(c.args))
  if (vm) return { kind: 'vm', vm }
  if (HARNESS.test(proc.args)) return { kind: 'harness' }
  if (chain.some((c) => !SHELL.test(c.args) && isMcpServer(c.args))) return { kind: 'helper' }
  return { kind: 'docket' }
}

/**
 * What a group is, in the load list's kinds: a machine, an MCP server (started by the app itself, never through a
 * shell; a Bash call always is), a dev instance or browser, else a job.
 */
export function groupKind(group: ProcGroup): { kind: 'vm'; by: LoadProc } | { kind: 'helper' } | { kind: 'instance'; by: LoadProc } | { kind: 'job' } {
  const vm = group.members.find((p) => VM.test(p.args))
  if (vm) return { kind: 'vm', by: vm }
  if (isHelperGroup(group)) return { kind: 'helper' }
  const instance = group.members.find((p) => INSTANCE.test(p.args))
  if (instance) return { kind: 'instance', by: instance }
  return { kind: 'job' }
}

/** An MCP server of the thread's agent app. */
export const isHelperGroup = (group: ProcGroup): boolean => group.harness !== null && !SHELL.test(group.top.args) && isMcpServer(group.top.args)

/** A search the agent app's own tool runs straight under it (ripgrep under Grep): the app's cost, no thing. */
export const isToolGroup = (group: ProcGroup): boolean => group.harness !== null && group.members.length === 1 && isToolHelper(group.top.args)
