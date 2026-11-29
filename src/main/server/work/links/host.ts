import type { WorkspaceMeta } from '@shared/domain'
import { hostLabel } from '../../../hostLabel'
import type { WorkPartDeps } from '../ctx'
import type { WorkCtx } from '../modules'

/**
 * What the links pillar needs of the host that `WorkCtx` does not carry:
 * the workspaces here and another host's name. `linksHostPart` is called
 * once from `buildWorkCtx`; a test hands the pillar its own `LinksHost`.
 */
export interface LinksHost {
  workspaces(): WorkspaceMeta[]
  /** a host as he names it: this one by its label, another by the name he saved it under */
  hostName(id: string): string
}

const hosts = new WeakMap<WorkCtx, LinksHost>()
export const linksHostOf = (ctx: WorkCtx): LinksHost | undefined => hosts.get(ctx)
export const setLinksHost = (ctx: WorkCtx, host: LinksHost): void => void hosts.set(ctx, host)

export function linksHostPart(ctx: WorkCtx, deps: WorkPartDeps): void {
  setLinksHost(ctx, {
    workspaces: () => deps.registry.listWorkspaces(),
    hostName: (id) => (id === deps.environmentId ? hostLabel() : (deps.peers?.get(id)?.env.name ?? deps.peerCalls?.info(id)?.name ?? id))
  })
}
