import type { WorkspaceMeta } from '@shared/domain'
import type { WorkToolResult } from '@shared/work'
import type { LinkJob } from './reach'
import { hostLabel } from '../../../hostLabel'
import type { WorkPartDeps } from '../ctx'
import type { WorkCtx } from '../modules'
import { mountLinkedTasks } from './task'

/**
 * What the links pillar needs of the host that `WorkCtx` does not carry:
 * the workspaces here and another host's name. `linksHostPart` is called
 * once from `buildWorkCtx`; a test hands the pillar its own `LinksHost`.
 */
export interface LinksHost {
  workspaces(): WorkspaceMeta[]
  /** a host as he names it: this one by its label, another by the name he saved it under */
  hostName(id: string): string
  /** another computer is a worker, was one once, or has not said what it is */
  worker(id: string): boolean
}

/** Runs one of a job's read tools here for a linked code thread of another host (work.links.call); set by the mount (ctx.ts). */
export type LinkRunner = (job: LinkJob, tool: string, args: Record<string, unknown>, sessionId: string, signal: AbortSignal) => Promise<WorkToolResult>
const runners = new WeakMap<WorkCtx, LinkRunner>()
export const linkRunnerOf = (ctx: WorkCtx): LinkRunner | undefined => runners.get(ctx)
export const setLinkRunner = (ctx: WorkCtx, run: LinkRunner): void => void runners.set(ctx, run)

/** The computers that ever said they are workers, by id. */
export const WORKERS_KEY = 'work.links.workers'

const hosts = new WeakMap<WorkCtx, LinksHost>()
export const linksHostOf = (ctx: WorkCtx): LinksHost | undefined => hosts.get(ctx)
export const setLinksHost = (ctx: WorkCtx, host: LinksHost): void => void hosts.set(ctx, host)

export function linksHostPart(ctx: WorkCtx, deps: WorkPartDeps): void {
  mountLinkedTasks({ registry: deps.registry, store: deps.store, ctx })
  // Kept here from its first word of it: what a worker says of itself later never takes it back.
  const kept = (): string[] => JSON.parse(deps.store.getSetting(WORKERS_KEY) ?? '[]') as string[]
  const said = (id: string) => deps.peers?.get(id)?.build ?? deps.peerCalls?.info(id)?.build
  const worker = (id: string): boolean => {
    const known = kept()
    if (known.includes(id)) return true
    const build = said(id)
    if (build?.worker) deps.store.setSetting(WORKERS_KEY, JSON.stringify([...known, id]))
    return !build || !!build.worker
  }
  deps.peerCalls?.onRegister((id) => void worker(id))
  setLinksHost(ctx, {
    worker,
    workspaces: () => deps.registry.listWorkspaces(),
    hostName: (id) => (id === deps.environmentId ? hostLabel() : (deps.peers?.get(id)?.env.name ?? deps.peerCalls?.info(id)?.name ?? id))
  })
}
