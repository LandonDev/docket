import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

/**
 * The upgrade of a server stream's own socket, `/server-stream/<stream>?ticket=…`, on the local server and on the
 * fixed-port listener (docs/agents/servers.md "4. Terminal stream"). Mounted on both; no stream exists yet, so each is
 * answered 404. The status is the refusal, null once the socket is taken, as `VideoSockets.upgrade` has it.
 */
export type ServerStreamRefusal = 400 | 401 | 403 | 404

export class ServerStreams {
  upgrade(_req: IncomingMessage, _socket: Duplex, _head: Buffer, _where: 'local' | 'remote'): ServerStreamRefusal | null {
    return 404
  }
  close(): void {}
}
