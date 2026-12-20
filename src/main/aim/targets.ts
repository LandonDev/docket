import type { AimTarget, Capture } from '@shared/aim'
import { proposeTargets, sourceKey, type AimContext, type AimThread, type ProposedTarget } from '@shared/aimTarget'
import type { AppshotDestination } from '@shared/appshots'
import type { LaunchMirrorSnapshot } from '@shared/launchMirror'

/**
 * What the target rule reads on this computer (docs/agents/capture.md "Where
 * it goes"): his threads from the launch mirror (the summaries every window
 * already keeps here, for every computer, so the sheet opens no socket to
 * list them), the thread a Docket window last had in front, his Report to
 * master, and his last pick for the thing he marked.
 */

/** What a Docket window says it has in front (preload `appshots.front`). */
export interface Front {
  environmentId: string
  sessionId: string
  /** Settings › New threads › Report to Docket, as the window knows it */
  reportTo?: { environmentId: string; sessionId: string } | null
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** His threads, any computer: roots that are not archived. */
export function threadsOf(mirror: LaunchMirrorSnapshot): AimThread[] {
  const out: AimThread[] = []
  for (const host of mirror.hosts) {
    for (const s of host.sessions) {
      if (s.archived || text(s['parentId'])) continue
      const title = text(s['title'])
      if (!title) continue
      out.push({
        environmentId: host.environmentId,
        sessionId: s.id,
        title,
        type: text(s['threadType']),
        status: text(s['status']),
        workspaceId: text(s['workspaceId']),
        projectId: text(s['projectId']),
        master: s['isMaster'] === true,
        updatedAt: s.updatedAt
      })
    }
  }
  return out
}

/** The workspace a thread is in, with a project of it a new thread can start in: the thread's own project first. */
export function workspaceOf(mirror: LaunchMirrorSnapshot, thread: AimThread | undefined): AimContext['workspace'] {
  if (!thread?.workspaceId) return null
  // the thread's own computer first: its project is where a new thread beside it starts
  const hosts = [...mirror.hosts.filter((h) => h.environmentId === thread.environmentId), ...mirror.hosts.filter((h) => h.environmentId !== thread.environmentId)]
  for (const host of hosts) {
    const workspace = (host.workspaces as Record<string, unknown>[]).find((w) => w && w['id'] === thread.workspaceId)
    const name = text(workspace?.['name'])
    if (!name) continue
    const projects = (host.projects as Record<string, unknown>[]).filter((p) => p && p['workspaceId'] === thread.workspaceId && p['archived'] !== true)
    const project = projects.find((p) => p['id'] === thread.projectId) ?? projects[0]
    const projectId = text(project?.['id'])
    if (!projectId) continue
    return { id: thread.workspaceId, name, environmentId: host.environmentId, projectId }
  }
  return null
}

export interface TargetList {
  targets: ProposedTarget[]
  /** every thread, newest first, for the list's search */
  threads: AimThread[]
  /** each computer's name by its id */
  computers: Record<string, string>
  /** the saved computers as a socket is opened to one: the sheet opens the target's alone, at Send */
  environments: LaunchMirrorSnapshot['environments']
}

export function targetList(opts: {
  mirror: LaunchMirrorSnapshot
  front: Front | null
  reportTo: { environmentId: string; sessionId: string } | null
  destination: AppshotDestination
  /** his picks by source (`aim.json`) */
  picks: Readonly<Record<string, { environmentId: string; sessionId: string }>>
  capture: Pick<Capture, 'marks' | 'window'> | null
  thisComputer: string
  /** a given or managed computer, as the box's hello names it to his window: no thread of it is offered (`mayAct`'s `threads` row) */
  fenced?: ReadonlySet<string>
}): TargetList {
  const open = (environmentId: string): boolean => !opts.fenced?.has(environmentId)
  const threads = threadsOf(opts.mirror)
    .filter((t) => open(t.environmentId))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const focused = opts.front ? threads.find((t) => t.environmentId === opts.front!.environmentId && t.sessionId === opts.front!.sessionId) : undefined
  const key = opts.capture ? sourceKey(opts.capture) : null
  const targets = proposeTargets({
    threads,
    focused: opts.front,
    reportTo: opts.front?.reportTo ?? opts.reportTo,
    workspace: workspaceOf(opts.mirror, focused ?? threads[0]),
    remembered: key ? (opts.picks[key] ?? null) : null,
    destination: opts.destination
  })
  const environments = opts.mirror.environments.filter((e) => open(e.id))
  const computers: Record<string, string> = { local: opts.thisComputer }
  for (const env of environments) computers[env.id] = env.name
  return { targets: targets.filter((t) => t.kind === 'new-chat' || open(t.environmentId)), threads, computers, environments }
}

/** A Send goes only where the list handed to the sheet offered: one of its threads, its new thread, or a new chat. */
export function offered(list: TargetList | null, target: AimTarget): boolean {
  if (!list) return false
  if (target.kind === 'new-chat') return true
  if (target.kind === 'thread') return list.threads.some((t) => t.environmentId === target.environmentId && t.sessionId === target.sessionId)
  return list.targets.some((t) => t.kind === 'new-thread' && t.environmentId === target.environmentId && t.workspaceId === target.workspaceId && t.projectId === target.projectId)
}

/** His picks by source, newest kept: at most this many, each for this long. */
export const PICKS_MAX = 200
export const PICK_DAYS = 90

/** His last pick for one source, dated: a pick older than `PICK_DAYS` (or one from before picks were dated) leads nowhere. */
export interface TargetPick {
  environmentId: string
  sessionId: string
  at: number
}

export function livePicks(picks: unknown, now: number): Record<string, TargetPick> {
  const out: Record<string, TargetPick> = {}
  if (!picks || typeof picks !== 'object') return out
  for (const [key, v] of Object.entries(picks as Record<string, Partial<TargetPick>>)) {
    if (!v || typeof v.environmentId !== 'string' || typeof v.sessionId !== 'string' || typeof v.at !== 'number') continue
    if (now - v.at > PICK_DAYS * 86_400_000) continue
    out[key] = { environmentId: v.environmentId, sessionId: v.sessionId, at: v.at }
  }
  return out
}

export function withPick(picks: Readonly<Record<string, TargetPick>>, key: string, pick: TargetPick): Record<string, TargetPick> {
  const { [key]: _old, ...rest } = picks
  const entries = [...Object.entries(rest), [key, pick] as const]
  return Object.fromEntries(entries.slice(-PICKS_MAX))
}
