import type { AimTarget, Capture } from './aim'
import type { AppshotDestination } from './appshots'
import { actingKind, mayAct, type HostKinds } from './computerKind'

/**
 * Where a capture goes (docs/agents/capture.md "Where it goes"): a pure rule
 * that answers an ordered list, the first its default. The sheet shows the
 * default before every Send and one press opens the rest, so the rule only
 * orders a list: it never sends. This is v1; "the thread that made the thing"
 * (a rendered page, a dev server's port, a window a thread started) joins at
 * the head in later slices, through `made`.
 */

/** A thread as the rule needs it: the launch mirror's summary, cut down. */
export interface AimThread {
  environmentId: string
  sessionId: string
  title: string
  /** its thread type, for its glyph */
  type?: string | null
  /** what it is doing: running, paused, idle… */
  status?: string | null
  workspaceId: string | null
  projectId: string | null
  /** a master thread (it runs a batch) */
  master: boolean
  updatedAt: number
}

export interface AimContext {
  /** his threads, any computer: never a subagent, never an archived one */
  threads: readonly AimThread[]
  /** the thread that made the marked thing, when a later slice can say */
  made?: { environmentId: string; sessionId: string } | null
  /** the thread on screen in the Docket window last in front */
  focused?: { environmentId: string; sessionId: string } | null
  /** Settings › New threads › Report to Docket */
  reportTo?: { environmentId: string; sessionId: string } | null
  /** the workspace last in front, with a project a new thread can start in */
  workspace?: { id: string; name: string; environmentId: string; projectId: string } | null
  /** his last pick for this source */
  remembered?: { environmentId: string; sessionId: string } | null
  /** Settings › Appshots › Add the window to */
  destination: AppshotDestination
}

export type TargetWhy = 'last' | 'made' | 'open' | 'master' | 'recent'
export type ProposedTarget = AimTarget & { why?: TargetWhy }

/** How many recent threads the list offers under the leads. */
export const RECENT_TARGETS = 3

export const sameTarget = (a: AimTarget, b: AimTarget): boolean =>
  a.kind === b.kind &&
  (a.kind === 'thread' && b.kind === 'thread'
    ? a.environmentId === b.environmentId && a.sessionId === b.sessionId
    : a.kind === 'new-thread' && b.kind === 'new-thread'
      ? a.workspaceId === b.workspaceId
      : true)

export function proposeTargets(context: AimContext): ProposedTarget[] {
  const find = (ref: { environmentId: string; sessionId: string } | null | undefined): AimThread | undefined =>
    ref ? context.threads.find((t) => t.environmentId === ref.environmentId && t.sessionId === ref.sessionId) : undefined
  const out: ProposedTarget[] = []
  const add = (target: ProposedTarget): void => {
    if (!out.some((t) => sameTarget(t, target))) out.push(target)
  }
  const thread = (t: AimThread | undefined, why: TargetWhy): void => {
    if (t) add({ kind: 'thread', environmentId: t.environmentId, sessionId: t.sessionId, title: t.title, ...(t.type ? { type: t.type } : {}), ...(t.status ? { status: t.status } : {}), why })
  }
  const newest = [...context.threads].sort((a, b) => b.updatedAt - a.updatedAt)
  const newThread: ProposedTarget | null = context.workspace
    ? { kind: 'new-thread', environmentId: context.workspace.environmentId, workspaceId: context.workspace.id, workspace: context.workspace.name, projectId: context.workspace.projectId }
    : null

  // His setting leads only where it says something other than this rule.
  if (context.destination === 'new-chat') add({ kind: 'new-chat' })
  if (context.destination === 'last-chat') thread(newest[0], 'recent')

  thread(find(context.remembered), 'last')
  thread(find(context.made), 'made')
  thread(find(context.focused), 'open')
  thread(find(context.reportTo), 'master')
  // The workspace in front: its most recently active master, then its recent threads.
  const here = context.workspace ? newest.filter((t) => t.workspaceId === context.workspace!.id) : newest
  thread(here.find((t) => t.master), 'master')
  let recents = 0
  for (const t of here) {
    if (recents >= RECENT_TARGETS) break
    const before = out.length
    thread(t, 'recent')
    if (out.length > before) recents += 1
  }
  if (newThread) add(newThread)
  add({ kind: 'new-chat' })
  return out
}

/**
 * What a pick is remembered under: the app he marked, else the page's origin, so the next capture of the same thing
 * leads with the same thread. A capture across several apps has no one source and remembers nothing.
 */
export function sourceKey(capture: Pick<Capture, 'marks' | 'window'>): string | null {
  if (capture.window) return capture.window.bundle ?? capture.window.app ?? null
  const keys = new Set(
    capture.marks.map((m) => {
      if (m.source.url) {
        try {
          return new URL(m.source.url).origin
        } catch {
          // not an address: the app stands
        }
      }
      return m.source.bundle ?? m.source.app ?? ''
    })
  )
  const [only] = [...keys]
  return keys.size === 1 && only ? only : null
}

/** The computers no capture goes to: a given or managed one (an old full key counts as given), whose threads his
 *  window may not read (`mayAct`'s `threads` row). The window names them to main from the box's hello. */
export function fencedComputers(kinds: HostKinds): string[] {
  return Object.entries(kinds)
    .filter(([, k]) => !mayAct('own', actingKind(k.kind), 'threads'))
    .map(([id]) => id)
}
