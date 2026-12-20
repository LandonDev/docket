import { groupThingId, inScope, type BookInput } from './book'
import { groupsOf, procKey, type LoadProc } from './things'
import type { RunningScope, RunningThing } from '@shared/running'

/**
 * His Stop on a thing (docs/agents/what-is-running.md "Stop"): `running.stop { thing, scope? }`.
 * The request names a thing's id and nothing else, never a name or a command line, so nothing is
 * stopped by pattern. The host finds the thing in its own book, takes a fresh look at the process
 * table, finds the thing's group again by the book's own id for it (never by reading into the id), and ends that
 * thing's processes alone:
 * - each process group whose every process is the thing's gets SIGTERM as a group (the guard's
 *   rule), any other process of the thing its own SIGTERM; on Windows the top's tree;
 * - five seconds later what is still there, by pid and start time, gets SIGKILL.
 * A pid whose start time moved is another process and is never signalled. The server, an agent
 * app, a thing of another thread than the scope's, a thing hosted by another part of Docket (a VM,
 * a browser page, a computer session) and an ended one are refused with why.
 */

export interface StopDeps {
  /** The book's last look at this thing; null when the book does not know it. */
  known(id: string): RunningThing | null
  /** The book marks a thing it was told to stop, so the next read says so. */
  stopping(id: string): void
  /** A fresh look at the process table (the load sampler's). */
  snapshot(): Promise<BookInput['snapshot']>
  server: number
  ancestors(id: string): readonly string[]
  platform: NodeJS.Platform
  /** process.kill; false when nothing was there. */
  kill(pid: number, signal: NodeJS.Signals): boolean
  /** The tree of a pid on Windows (procTree.ts killTree). */
  killTree(pid: number): boolean
  /** Waits, then the second pass runs; a test passes its own. */
  later(ms: number, run: () => void): void
}

export type StopAnswer = { stopped: true } | { stopped: false; why: string }

/** How long a thing has to end after SIGTERM before what is left is killed. */
export const STOP_GRACE_MS = 5_000

/** The processes of the thing with this id in a look; null when it has gone. The id is the book's own (`groupThingId`): nothing here reads into it. */
function membersOf(id: string, snapshot: BookInput['snapshot'], server: number): { members: LoadProc[]; all: readonly LoadProc[] } | null {
  const { look, harness, marked } = snapshot
  if (!look.procsOk) return null
  const group = groupsOf(look.procs, { server, harness, marked }).groups.find((g) => groupThingId(g) === id)
  if (!group) return null
  // Never the server or an agent app, whatever a group says: neither is ever a member, and this keeps it so.
  const members = group.members.filter((p) => p.pid !== server && !harness.has(p.pid))
  return members.length ? { members, all: look.procs } : null
}

/** SIGTERM by group where a group is wholly the thing's, else by process; the top's tree on Windows. */
function signal(members: readonly LoadProc[], all: readonly LoadProc[], deps: StopDeps, sig: NodeJS.Signals): void {
  if (deps.platform === 'win32') {
    const top = members[0]
    if (top) deps.killTree(top.pid)
    return
  }
  const mine = new Set(members.map((p) => p.pid))
  const left = new Set(mine)
  for (const pgid of new Set(members.flatMap((p) => (p.pgid === undefined ? [] : [p.pgid])))) {
    const group = all.filter((p) => p.pgid === pgid)
    if (pgid <= 1 || !group.length || !group.every((p) => mine.has(p.pid))) continue
    deps.kill(-pgid, sig)
    for (const p of group) left.delete(p.pid)
  }
  for (const pid of left) deps.kill(pid, sig)
}

export async function stopThing(deps: StopDeps, request: { thing: string; scope?: RunningScope }): Promise<StopAnswer> {
  const thing = deps.known(request.thing)
  if (!thing) return { stopped: false, why: 'It is no longer running' }
  if (request.scope && !inScope(thing, request.scope, deps.ancestors)) return { stopped: false, why: 'It is not this thread’s' }
  if (thing.state === 'ended') return { stopped: false, why: 'It has already ended' }
  if (!thing.stop || thing.kind === 'agent') return { stopped: false, why: thing.stopNote ?? 'It cannot be stopped from here' }
  const first = membersOf(thing.id, await deps.snapshot(), deps.server)
  // Gone between the book's look and this one: what he asked for is so.
  if (!first) return { stopped: true }
  deps.stopping(thing.id)
  signal(first.members, first.all, deps, 'SIGTERM')
  // taskkill /F already ended the tree on Windows: no second pass there.
  if (deps.platform === 'win32') return { stopped: true }
  const keys = new Set(first.members.map(procKey))
  deps.later(STOP_GRACE_MS, () => {
    void deps.snapshot().then(
      (snapshot) => {
        if (!snapshot.look.procsOk) return
        // By pid and start: a process that ended and whose pid came back is another, and is left alone.
        const still = snapshot.look.procs.filter((p) => keys.has(procKey(p)) && p.pid !== deps.server && !snapshot.harness.has(p.pid))
        if (still.length) signal(still, snapshot.look.procs, deps, 'SIGKILL')
      },
      () => undefined
    )
  })
  return { stopped: true }
}
