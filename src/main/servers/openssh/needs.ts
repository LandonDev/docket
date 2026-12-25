import { mkdtempSync, rmSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from '@shared/contract-servers'
import type { ServersError } from '@shared/servers/words'
import { ownKeys, resolveHost, type SshHome } from './config'

/**
 * Which servers are signed in to by the system's OpenSSH though their row does not say so: ssh2 was tried first, could
 * not, and OpenSSH could. Kept, so the next sign-in goes there at once. A row that says `by: 'openssh'` needs none.
 */
export class OpensshNeeds {
  constructor(private readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS openssh_servers (server_id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT')
  }
  has(serverId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM openssh_servers WHERE server_id = ?').get(serverId)
  }
  add(serverId: string, at: number): void {
    this.db.prepare('INSERT OR REPLACE INTO openssh_servers (server_id, at) VALUES (?, ?)').run(serverId, at)
  }
  drop(serverId: string): void {
    this.db.prepare('DELETE FROM openssh_servers WHERE server_id = ?').run(serverId)
  }
}

/**
 * Whether OpenSSH may do what ssh2 just could not: speak a server's newer algorithms, or sign in with a key of this
 * computer that ssh2 does not read, where the row names no other way. `home` null: this process has no ssh setup.
 */
export async function mayNeedOpenssh(server: Server, err: ServersError, home: SshHome | null): Promise<boolean> {
  if (err.code === 'failed') return /no matching .*(algorithm|cipher|key|MAC|format)|Handshake failed/i.test(err.message)
  if ((err.code !== 'no-login' && err.code !== 'wrong-login') || server.auth.by !== 'password' || server.hasPassword || !home) return false
  const dir = mkdtempSync(join(tmpdir(), 'dkt-'))
  try {
    const own = ownKeys(await resolveHost(server.host, home, dir, ['-l', server.user, '-p', String(server.port)]), home)
    return own.files.length > 0 || own.certificate || own.device
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
