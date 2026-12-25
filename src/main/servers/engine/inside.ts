import type { ServerActor } from '@shared/contract-servers'
import type { ServersError } from '@shared/servers/words'
import type { ServiceCtx } from '../parts'
import type { Connections } from './connections'
import type { Runs } from './runs'
import type { Store } from './store'

/** What the engine's own handlers reach beyond what every part is given (parts.ts `ServiceCtx`). */
export interface Inside {
  store: Store
  connections: Connections
  runs: Runs
  /** his answer to an ask */
  decide(waitId: string, allow: boolean, by: ServerActor, thread?: boolean): void
  /** asks that touch these servers are answered no, for a reason of the service's own */
  dropWaits(serverIds: readonly string[], why: ServersError): void
  /** the parts take back what they put on a server, or on others for it, before it goes */
  leaving(serverId: string): Promise<void>
  /** the list is another computer's, sent here (`mirror`) */
  mirrored(): boolean
}

const all = new WeakMap<ServiceCtx, Inside>()
export const setInside = (svc: ServiceCtx, inside: Inside): void => void all.set(svc, inside)
export function insideOf(svc: ServiceCtx): Inside {
  const inside = all.get(svc)
  if (!inside) throw new Error("the engine's handlers run only in the engine")
  return inside
}
