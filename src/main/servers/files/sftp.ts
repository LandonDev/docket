import type { SFTPWrapper, Stats } from 'ssh2'
import { ServersError, type ServersErrorCode } from '@shared/servers/words'

/**
 * One SFTP channel as promises, with the server's refusals in Servers' own words (docs/agents/servers.md "5. Files
 * engine"). Paths here are whole ones the server understands; far.ts makes them.
 */

/** SFTP's own answers. Everything a server has no number for (a full disk, a folder not empty) is `4`. */
const CODES: Record<number, ServersErrorCode> = { 2: 'no-file', 3: 'no-permission', 6: 'dropped', 7: 'dropped' }
export const FAILED = 4
/** What a Windows server says of a folder this login may not open, and of a path that is no folder. */
const BAD_MESSAGE = 5
export const UNSUPPORTED = 8
export const codeOf = (err: unknown): number | null => (typeof (err as { code?: unknown } | null)?.code === 'number' ? (err as { code: number }).code : null)

export function farError(err: unknown, what: string, on: string): ServersError {
  if (err instanceof ServersError) return err
  const code = codeOf(err)
  if (code !== null && CODES[code]) return new ServersError(CODES[code], { what, on })
  const said = err instanceof Error ? err.message : String(err)
  // ssh2's words for a channel that went while it was asked
  if (/No response from server|Not connected|Channel closed|not writable/i.test(said)) return new ServersError('dropped', { on })
  return new ServersError('failed', { what, detail: said === 'Failure' ? 'the server refused it' : said })
}

const TYPE = 0o170000
export type FarKind = 'file' | 'folder' | 'link' | 'other'
export const kindOf = (mode: number): FarKind => (({ 0o100000: 'file', 0o040000: 'folder', 0o120000: 'link' }) as Record<number, FarKind>)[mode & TYPE] ?? 'other'

export interface Seen {
  kind: FarKind
  size: number
  /** ms; SFTP counts in seconds */
  modifiedAt: number
  mode: number
  uid: number
  gid: number
}
export interface NamedSeen extends Seen {
  name: string
  owner: string | null
  group: string | null
}
const seen = (s: Pick<Stats, 'mode' | 'size' | 'mtime' | 'uid' | 'gid'>): Seen => ({ kind: kindOf(s.mode ?? 0), size: s.size ?? 0, modifiedAt: (s.mtime ?? 0) * 1000, mode: (s.mode ?? 0) & 0o7777, uid: s.uid ?? 0, gid: s.gid ?? 0 })
/** `ls -l`'s line has the names; a server that writes another keeps its numbers. */
export const NAMES = /^[a-z?-][^\s]*\s+\d+\s+(\S+)\s+(\S+)\s+\d+\s/i

const LEAST = 4096
/** One name in a folder. A server that sends a path, or the way up, would have what follows done somewhere else. */
const oneName = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !/[/\0]/.test(name)

type Inner = SFTPWrapper & { _maxReadLen: number; _maxWriteLen: number; _extensions: Record<string, string> }

export class Sftp {
  constructor(
    readonly raw: SFTPWrapper,
    /** the server's name, for the words of an error */
    readonly on: string
  ) {}

  private ask<T>(what: string, fn: (cb: (err?: Error | null, out?: T) => void) => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      try {
        fn((err, out) => (err ? reject(farError(err, what, this.on)) : resolve(out as T)))
      } catch (err) {
        reject(farError(err, what, this.on))
      }
    })
  }
  /** the most one read or one write carries; an OpenSSH server says, another takes 32 KB. One that says a byte would have a file asked for in millions of pieces */
  get readMost(): number {
    return Math.max(LEAST, Math.min((this.raw as Inner)._maxReadLen || 32_000, 255 * 1024))
  }
  get writeMost(): number {
    return Math.max(LEAST, Math.min((this.raw as Inner)._maxWriteLen || 32_000, 255 * 1024))
  }
  has(extension: string): boolean {
    return !!(this.raw as Inner)._extensions?.[extension]
  }

  real = (path: string): Promise<string> => this.ask(path, (cb) => this.raw.realpath(path, cb))
  stat = async (path: string): Promise<Seen> => seen(await this.ask<Stats>(path, (cb) => this.raw.stat(path, cb)))
  lstat = async (path: string): Promise<Seen> => seen(await this.ask<Stats>(path, (cb) => this.raw.lstat(path, cb)))
  /** null when nothing stands there */
  look = (path: string): Promise<Seen | null> =>
    this.lstat(path).catch((err: ServersError) => {
      if (err.code === 'no-file') return null
      throw err
    })
  readlink = (path: string): Promise<string> => this.ask(path, (cb) => this.raw.readlink(path, cb))
  symlink = (target: string, at: string): Promise<void> => this.ask(at, (cb) => this.raw.symlink(target, at, cb))
  mkdir = (path: string, mode?: number): Promise<void> => this.ask(path, (cb) => (mode === undefined ? this.raw.mkdir(path, cb) : this.raw.mkdir(path, { mode } as never, cb)))
  rmdir = (path: string): Promise<void> => this.ask(path, (cb) => this.raw.rmdir(path, cb))
  unlink = (path: string): Promise<void> => this.ask(path, (cb) => this.raw.unlink(path, cb))
  /** refuses a name that is taken, on every server */
  rename = (from: string, to: string): Promise<void> => this.ask(from, (cb) => this.raw.rename(from, to, cb))
  setstat = (path: string, attrs: { mode?: number; uid?: number; gid?: number; atime?: number; mtime?: number }): Promise<void> => this.ask(path, (cb) => this.raw.setstat(path, attrs as never, cb))

  /** Puts `from` in the place of `to` in one step. A server without that gets the old one moved aside first, and back when it fails. */
  async replace(from: string, to: string): Promise<void> {
    if (this.has('posix-rename@openssh.com')) return this.ask(to, (cb) => this.raw.ext_openssh_rename(from, to, cb))
    const old = `${from}.old`
    if (!(await this.look(to))) return this.rename(from, to)
    await this.rename(to, old)
    try {
      await this.rename(from, to)
    } catch (err) {
      await this.rename(old, to).catch(() => {})
      throw err
    }
    await this.unlink(old).catch(() => {})
  }

  open = (path: string, flags: 'r' | 'r+' | 'w' | 'wx', mode?: number): Promise<Buffer> => this.ask(path, (cb) => (mode === undefined ? this.raw.open(path, flags, cb) : this.raw.open(path, flags, mode, cb)))
  /** never throws: what matters of a file was asked before */
  close = (handle: Buffer): Promise<void> => this.ask<void>('it', (cb) => this.raw.close(handle, cb)).catch(() => {})
  fstat = async (handle: Buffer): Promise<Seen> => seen(await this.ask<Stats>('it', (cb) => this.raw.fstat(handle, cb)))
  fsetstat = (handle: Buffer, attrs: { mode?: number; uid?: number; gid?: number; atime?: number; mtime?: number }): Promise<void> => this.ask('it', (cb) => this.raw.fsetstat(handle, attrs as never, cb))
  /** on the disk, not in its memory; a server that cannot say so says nothing */
  async sync(handle: Buffer): Promise<void> {
    if (this.has('fsync@openssh.com')) await this.ask<void>('it', (cb) => this.raw.ext_openssh_fsync(handle, cb as never)).catch(() => {})
  }

  /** As much of `length` as there is: a server may answer with less, and is asked for the rest. */
  async read(handle: Buffer, at: number, length: number, what = 'it'): Promise<Buffer> {
    const out = Buffer.allocUnsafeSlow(length)
    let got = 0
    while (got < length) {
      const n = await this.ask<number>(what, (cb) => this.raw.read(handle, out, got, Math.min(this.readMost, length - got), at + got, cb as never))
      if (!n) break
      got += n
    }
    return got === length ? out : out.subarray(0, got)
  }
  write(handle: Buffer, bytes: Uint8Array, at: number, what = 'it'): Promise<void> {
    if (!bytes.length) return Promise.resolve()
    const from = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return this.ask(what, (cb) => this.raw.write(handle, from, 0, from.length, at, cb as never))
  }

  /**
   * A folder's entries as they come. A server answers a hundred names at a time, each on its own round trip, so several
   * are asked for at once: 500 names cost three trips in place of seven.
   */
  async *folder(path: string): AsyncGenerator<NamedSeen[]> {
    const handle = await new Promise<Buffer>((resolve, reject) => this.raw.opendir(path, (err, h) => (err ? reject(err) : resolve(h)))).catch(async (err) => {
      if (codeOf(err) !== BAD_MESSAGE) throw farError(err, path, this.on)
      const there = await this.look(path).catch(() => null)
      throw new ServersError(there?.kind === 'folder' ? 'no-permission' : 'no-file', { what: path, on: this.on })
    })
    const asked: Promise<NamedSeen[] | null>[] = []
    let ahead = 2
    let over = false
    const next = (): Promise<NamedSeen[] | null> =>
      new Promise((resolve, reject) => {
        this.raw.readdir(handle as never, ((err: Error | undefined, list: { filename: string; longname: string; attrs: Stats }[]) => {
          if (err) return codeOf(err) === 1 ? resolve(null) : reject(farError(err, path, this.on))
          resolve(
            list.filter((e) => oneName(e.filename)).map((e) => {
              const names = NAMES.exec(e.longname ?? '')
              return { name: e.filename, ...seen(e.attrs), owner: (names?.[1] ?? String(e.attrs.uid ?? '')).slice(0, 100) || null, group: (names?.[2] ?? String(e.attrs.gid ?? '')).slice(0, 100) || null }
            })
          )
        }) as never)
      })
    try {
      while (!over) {
        while (asked.length < ahead) {
          const one = next()
          one.catch(() => {})
          asked.push(one)
        }
        const rows = await asked.shift()!
        if (!rows) over = true
        else {
          ahead = 8
          if (rows.length) yield rows
        }
      }
    } finally {
      await Promise.allSettled(asked)
      void this.close(handle)
    }
  }

  async space(path: string): Promise<{ freeBytes: number; totalBytes: number } | null> {
    if (!this.has('statvfs@openssh.com')) return null
    const s = await this.ask<{ f_frsize: number; f_blocks: number; f_bavail: number }>(path, (cb) => this.raw.ext_openssh_statvfs(path, cb as never))
    return { freeBytes: s.f_bavail * s.f_frsize, totalBytes: s.f_blocks * s.f_frsize }
  }
}

/** Runs `work` over a list, `most` at a time; the first that fails ends it once those under way have. */
export async function eachOf<T>(list: Iterable<T> | AsyncIterable<T>, most: number, work: (item: T) => Promise<void>): Promise<void> {
  const going = new Set<Promise<void>>()
  let failed: { err: unknown } | null = null
  try {
    for await (const item of list) {
      if (failed) break
      const one: Promise<void> = work(item)
        .catch((err) => void (failed ??= { err }))
        .finally(() => going.delete(one))
      going.add(one)
      if (going.size >= most) await Promise.race(going)
    }
  } finally {
    await Promise.all(going)
  }
  if (failed) throw (failed as { err: unknown }).err
}
