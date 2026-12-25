import type { ClientRequest } from '@shared/contract'
import { emptyServersState, SERVERS_HIS_PRESS, type ServersMethod, type ServersPush, type ServersState } from '@shared/contract-servers'
import { serversWords, ServersError } from '@shared/servers/words'
import type { Press } from '../hisPress'

/**
 * `servers.*` on this host (docs/agents/servers.md "3. Host side"): the calls of a window, the phone and a thread's
 * tools, handed to the Servers service, which keeps everything and judges each one again. This host says who asked,
 * and nothing it says can be a press unless `hisPress` proved it.
 *
 * The seam is mounted and nothing is behind it yet: no service is set up, so the state says so and every other call is
 * refused in the same words.
 */

/** Who is on the asking socket, as index.ts knows it. */
export interface ServersCaller {
  /** proves this call as his press, asked only for a method that needs one (hisPress.ts) */
  press(): Press
  /** the asking socket, for the pushes and streams that end with it */
  connection: object
  /** its streams' tickets are this desktop's own socket's, or a key's (remote/auth.ts `StreamHolder`) */
  holder: { keyId: string } | { local: string }
  push(push: ServersPush): void
  alive(): boolean
}

export class ServersHost {
  state(): ServersState {
    return emptyServersState({ state: 'absent', why: serversWords('not-set-up'), build: null, updateWaits: false, startedAt: null })
  }

  async call(method: ServersMethod, _params: unknown, caller: ServersCaller): Promise<unknown> {
    if (method === 'servers.state') return this.state()
    if (SERVERS_HIS_PRESS.has(method)) {
      const press = caller.press()
      if ('refused' in press) throw new Error(press.refused)
    }
    throw new ServersError('not-set-up')
  }

  /** The socket closed: its pushes stop and its streams end. */
  dropConnection(_connection: object): void {}

  close(): void {}
}

export async function handleServers(req: ClientRequest, host: ServersHost, caller: () => ServersCaller): Promise<{ handled: false } | { handled: true; result: unknown }> {
  if (!req.method.startsWith('servers.')) return { handled: false }
  const { method, params } = req as { method: ServersMethod; params: unknown }
  return { handled: true, result: (await host.call(method, params, caller())) ?? null }
}
