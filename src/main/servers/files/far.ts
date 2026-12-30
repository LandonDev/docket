import type { BaseAgent } from 'ssh2'
import type { Server } from '@shared/contract-servers'
import { ServersError } from '@shared/servers/words'
import { insideOf } from '../engine/inside'
import { posixWord } from '../engine/quote'
import type { FileSession, ServerChannel, ServerConnection, ServiceCtx } from '../parts'
import { Sftp } from './sftp'
import { badOnWindows, FOLDER_ROOM, windowsRoom } from './tar'

/**
 * One server's files (docs/agents/servers.md "5. Files engine"): its SFTP channel, its paths, and its own shell for
 * what SFTP cannot do or does slowly. No path ever stands bare in a command: `sh` hands each over as one quoted word.
 *
 * A Windows server is worked over SFTP alone, whose paths there are `/C:/Users/me`; both ways to write one are taken.
 */
export class Far {
  /** a login's home stays where it is while its connection lasts */
  private static readonly homes = new WeakMap<ServerConnection, Promise<string>>()

  readonly sftp: Sftp

  private constructor(
    readonly svc: ServiceCtx,
    readonly server: Server,
    readonly conn: ServerConnection,
    private readonly session: FileSession
  ) {
    this.sftp = new Sftp(session.raw, server.name)
  }

  /** The caller closes it, however its work ends; `use` does so by itself. */
  static async open(svc: ServiceCtx, serverId: string, signal?: AbortSignal): Promise<Far> {
    const conn = await svc.connect(serverId, signal)
    const server = svc.state().servers.find((s) => s.id === serverId)
    if (!server) throw new ServersError('not-found', { what: 'such server' })
    return new Far(svc, server, conn, await conn.sftp())
  }
  static async use<T>(svc: ServiceCtx, serverId: string, signal: AbortSignal, work: (far: Far) => Promise<T>): Promise<T> {
    const far = await Far.open(svc, serverId, signal)
    try {
      return await work(far)
    } finally {
      far.close()
    }
  }
  /** Gives its share of the SFTP session back. */
  close(): void {
    this.session.done()
  }

  get on(): string {
    return this.server.name
  }

  /** What it is, when it runs a shell of ours: null for Windows, and for a login that runs one command and no other. */
  async shell(): Promise<{ tar: boolean } | null> {
    const facts = this.svc.state().servers.find((s) => s.id === this.server.id)?.facts ?? (await insideOf(this.svc).connections.facts(this.conn as never)).facts
    return facts.os === null || facts.os === 'Windows' ? null : { tar: facts.tar }
  }

  home(): Promise<string> {
    const { homes } = Far
    let home = homes.get(this.conn)
    if (!home) {
      homes.set(this.conn, (home = this.sftp.real('.')))
      home.catch(() => homes.delete(this.conn))
    }
    return home
  }

  /** A path as this server's SFTP takes it: whole, `~` read, no slash at its end. */
  async path(said: string): Promise<string> {
    const home = await this.home()
    let p = said
    if (WINDOWS.test(home)) {
      p = p.replace(/\\/g, '/')
      if (/^[A-Za-z]:/.test(p)) p = `/${p}`
    }
    if (p === '~' || p.startsWith('~/')) p = `${home}${p.slice(1)}`
    else if (!p.startsWith('/')) p = `${home}/${p}`
    p = p.replace(/\/{2,}/g, '/').replace(/(\/\.)+(?=\/|$)/g, '')
    return p.replace(/\/+$/, '') || '/'
  }
  /** The entry itself, with every link in the folders above it followed and none at its end. */
  async entry(said: string): Promise<string> {
    const p = await this.path(said)
    const name = nameOf(p)
    if (p === '/' || name === '..') return this.sftp.real(p)
    return join(await this.sftp.real(parentOf(p)), name)
  }

  /** Refuses a new name that a Windows server would change without a word (`dot.` is made `dot`), or call missing. */
  async mayName(path: string, folder = false): Promise<string> {
    if (!WINDOWS.test(await this.home())) return path
    if (badOnWindows(nameOf(path))) throw new ServersError('failed', { what: nameOf(path), detail: 'Windows allows no such name' })
    if (nameOf(path).length > windowsRoom(parentOf(path)) - (folder ? FOLDER_ROOM : 0)) throw new ServersError('failed', { what: nameOf(path), detail: 'Windows takes no path that long' })
    return path
  }

  /** One script for the server's own `sh`; `args` are `$1`… in it, whatever they hold. */
  async sh(script: string, args: readonly string[] = [], o: { input?: string | Uint8Array; bulk?: boolean; lend?: BaseAgent | false; signal?: AbortSignal } = {}): Promise<{ code: number | null; out: Buffer; err: string }> {
    const ch = await this.start(script, args, o)
    const out: Buffer[] = []
    let size = 0
    let err = ''
    ch.stdout.on('data', (d: Buffer) => {
      size += d.length
      if (size <= SAID_MOST) out.push(d)
      else ch.close()
    })
    ch.stderr.on('data', (d: Buffer) => (err = (err + d.toString('utf8')).slice(0, 4000)))
    ch.stdin.on('error', () => {})
    ch.stdin.end(o.input ?? '')
    const { code } = await ch.ended
    o.signal?.throwIfAborted()
    return { code, out: Buffer.concat(out), err }
  }
  /** The same, its streams the caller's to use. */
  start(script: string, args: readonly string[] = [], o: { bulk?: boolean; lend?: BaseAgent | false; signal?: AbortSignal } = {}): Promise<ServerChannel> {
    return this.conn.exec({ command: shLine(script, args), bulk: o.bulk, lend: o.lend, signal: o.signal })
  }
  /** `sh` for an act that prints nothing: anything but success is an error in our words. */
  async act(what: string, script: string, args: readonly string[], o: Parameters<Far['sh']>[2] = {}): Promise<void> {
    const { code, err } = await this.sh(script, args, o)
    if (code !== 0) throw code === null && !err ? new ServersError('dropped', { on: this.on }) : shellError(err, what, this.on)
  }
}

const SAID_MOST = 64 * 1024 * 1024
const WINDOWS = /^\/[A-Za-z]:/

/** `COPYFILE_DISABLE`: a Mac's tar would add a file of its own beside each one. */
export const shLine = (script: string, args: readonly string[] = []): string =>
  ['sh', '-c', posixWord(`PATH=$PATH:/opt/homebrew/bin:/usr/local/bin; COPYFILE_DISABLE=1; LC_ALL=C; export PATH COPYFILE_DISABLE LC_ALL\n${script}`), 'sh', ...args.map(posixWord)].join(' ')

/** What a command of the server said when it failed, as Servers' own error. */
export function shellError(err: string, what: string, on: string): ServersError {
  const said = err.split(/\r?\n/).find((l) => l.trim()) ?? ''
  if (/Permission denied|Operation not permitted|Read-only file system/i.test(err)) return new ServersError('no-permission', { what, on })
  if (/No space left|Disk quota exceeded/i.test(err)) return new ServersError('disk-full', { on })
  if (/No such file or directory/i.test(err)) return new ServersError('no-file', { what })
  return new ServersError('failed', { what, detail: said || 'the server did not say why' })
}

export const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/'
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export const join = (folder: string, name: string): string => (folder.endsWith('/') ? folder + name : `${folder}/${name}`)
