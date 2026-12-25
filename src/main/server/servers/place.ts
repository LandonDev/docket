import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'

/**
 * Where this computer's Servers service lives (docs/agents/servers.md "The process"): root's unit on the box, else a
 * background process of Docket's own in this instance's data folder. An isolated copy has its own data folder, so it
 * never reaches the installed app's service.
 */
export type ServicePlace =
  /** root installed it and systemd keeps it: Docket can only find it */
  | { by: 'unit'; socket: string; dir: string }
  /** Docket starts it, the first time it is needed */
  | { by: 'docket'; socket: string; dir: string }

export const UNIT_SOCKET = '/run/docket-servers/service.sock'
export const UNIT_DIR = '/var/lib/docket-servers'
/** A Unix socket's path fits in 104 bytes on a Mac and 108 on Linux, its end included. */
export const SOCKET_PATH_MAX = 100

export function servicePlace(o: { platform: NodeJS.Platform; headless: boolean; hisData: boolean; userData: string; tmp?: string }): ServicePlace {
  if (o.platform === 'linux' && o.headless && o.hisData) return { by: 'unit', socket: UNIT_SOCKET, dir: UNIT_DIR }
  const dir = (o.platform === 'win32' ? win32 : posix).join(o.userData, 'servers')
  // the pipe and the short path carry the folder's hash, so two instances never meet
  const mark = createHash('sha256').update(o.platform === 'win32' ? dir.toLowerCase() : dir).digest('hex').slice(0, 16)
  if (o.platform === 'win32') return { by: 'docket', dir, socket: `\\\\.\\pipe\\docket-servers-${mark}` }
  const socket = posix.join(dir, 'service.sock')
  return { by: 'docket', dir, socket: Buffer.byteLength(socket) <= SOCKET_PATH_MAX ? socket : join(o.tmp ?? tmpdir(), `docket-servers-${mark}.sock`) }
}
