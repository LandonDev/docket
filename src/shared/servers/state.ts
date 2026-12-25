import type { ServersPush, ServersState } from '../contract-servers'

/**
 * A copy of the service's state kept by its pushes: a window's, the phone's, the host's. Null means a push was missed
 * (the count jumped, or the service started again and counts from the start): ask `servers.state` again.
 */
export function applyServers(state: ServersState, push: Pick<ServersPush, 'rev' | 'change'>): ServersState | null {
  if (push.rev === state.rev) return state
  return push.rev === state.rev + 1 ? { ...state, ...push.change, rev: push.rev } : null
}
