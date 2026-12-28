import { createHash } from 'node:crypto'
import type { FarEntry } from '@shared/servers/service'
import type { FileSeen } from '@shared/servers/wire'
import { partOf } from '@shared/servers/service'
import { ServersError } from '@shared/servers/words'
import type { ServiceCtx } from '../parts'
import { removeAll, walk } from './change'
import { whyRefused } from './edit'
import { Far, join, parentOf, shellError } from './far'
import { Pace, PACE_MOST, widen } from './pace'
import { eachOf, Sftp } from './sftp'
import type { Side, Spot } from './side'
import { EMPTY, foldersLast, readTar, writeTar, type Entry, type Item } from './tar'

/** Channels an upload is spread over: a server lets each hold 2 MB at most. */
const UP_CHANNELS = 4
/** A file this small is read or written whole, many at once. */
const SMALL = 256 * 1024
const SMALL_AT_ONCE = 32

/** Said before a tar stream: a login that greets on every start has its say first. */
const GO = 'docket-go'
const TAR_ALL = `cd "$1" || exit 2; echo ${GO}; exec tar -cf - .`
const TAR_SOME = `cd "$1" || exit 2; echo ${GO}; exec tar --null --no-recursion -T - -cf -`
/**
 * Not the owner of the archive (`-o`), its rights as they are (`-p`). A copy that goes on writes into its part again: a
 * folder closed to its owner is opened, and every link goes first, so nothing is written through one an earlier stream
 * left. They all come again at the end.
 */
export const UNTAR = 'mkdir -p -m 700 -- "$1" && cd "$1" && find . -type d ! -perm -700 -exec chmod u+rwx {} + && find . -type l -exec rm -f {} + && exec tar -xopf -'
const HASHES = `cd "$1" || exit 2
if command -v sha256sum >/dev/null 2>&1; then exec xargs -0 sha256sum
elif command -v shasum >/dev/null 2>&1; then exec xargs -0 shasum -a 256
else exit 127; fi`
const HASH = `if command -v sha256sum >/dev/null 2>&1; then exec sha256sum < "$1"
elif command -v shasum >/dev/null 2>&1; then exec shasum -a 256 < "$1"
elif command -v openssl >/dev/null 2>&1; then exec openssl dgst -sha256 < "$1"
else exit 127; fi`

const times = (e: Entry): { atime: number; mtime: number } => ({ atime: e.modifiedAt / 1000, mtime: e.modifiedAt / 1000 })

/**
 * The sums of `./<name>` lines, which come in the order asked, less those that could not be read. GNU's writes a line end
 * in a name as `\n`, with a backslash before the whole line to say so; busybox's writes the name as it is, so a line is
 * read against the name it must have, and a name cannot pass for a line of its own.
 */
export function readSums(said: string, paths: readonly string[]): Map<string, string> {
  const all = new Map<string, string>()
  for (let at = 0, next = 0; at < said.length && next < paths.length; ) {
    const m = /^(\\?)([0-9a-f]{64}) [ *]\.\//.exec(said.slice(at, at + 70))
    const from = at + (m?.[0].length ?? 0)
    const end = said.indexOf('\n', from)
    const line = said.slice(from, end < 0 ? said.length : end)
    const written = m?.[1] ? line.replace(/\\([\\nr])/g, (_, c: string) => ({ n: '\n', r: '\r' })[c] ?? c) : null
    const is = (p: string): boolean => (written === null ? said.startsWith(`${p}\n`, from) : written === p)
    let found = m ? next : paths.length
    while (found < paths.length && !is(paths[found])) found++
    const name = paths[found]
    if (name !== undefined) {
      all.set(name, m![2])
      next = found + 1
    }
    at = from + (name !== undefined && written === null ? name.length : line.length) + 1
  }
  return all
}

/**
 * Joins the part into a folder that stands there. First a look at all of it, so nothing is moved when something cannot
 * be; then file by file, each in one step. Nothing goes through a link that stands in the way.
 */
const JOIN = `j() {
  for f in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    t=$2/\${f##*/}
    if [ -d "$f" ] && [ ! -L "$f" ]; then
      if [ -d "$t" ] && [ ! -L "$t" ]; then (j "$f" "$t") || return 1
      elif [ -e "$t" ] || [ -L "$t" ]; then echo "$t is no folder there" >&2; return 1
      elif [ "$go" ]; then mv -- "$f" "$t" || return 1; fi
    elif [ -d "$t" ] && [ ! -L "$t" ]; then echo "$t is a folder there" >&2; return 1
    elif [ "$go" ]; then mv -f -- "$f" "$t" || return 1; fi
  done
}
[ -d "$2" ] && [ ! -L "$2" ] || { echo "$2 is no folder there" >&2; exit 1; }
go=; j "$1" "$2" || exit 1
go=1; j "$1" "$2" || exit 1
rm -rf -- "$1"`

/** A server's end of a copy, over a connection of its own so no keystroke waits behind it. */
export class ServerSide implements Side {
  private readonly channels: (Promise<Sftp> | undefined)[] = []
  private rtt: number | null = null
  private over = false
  private readonly shares: (() => void)[] = []

  private constructor(
    private readonly far: Far,
    private readonly signal: AbortSignal,
    readonly tars: boolean
  ) {}

  static async open(svc: ServiceCtx, serverId: string, signal: AbortSignal): Promise<ServerSide> {
    const far = await Far.open(svc, serverId, signal)
    try {
      return new ServerSide(far, signal, !!(await far.shell())?.tar)
    } catch (err) {
      far.close()
      throw err
    }
  }

  get on(): string {
    return this.far.on
  }
  get serverId(): string {
    return this.far.server.id
  }
  get server(): Far {
    return this.far
  }
  windows = async (): Promise<boolean> => /^\/[A-Za-z]:/.test(await this.far.home())
  path = (said: string): Promise<string> => this.far.path(said)
  join = join
  partAt = (to: Spot): string => partOf(to.path, to.tag)

  /** Gives back all it has open, and what is still being opened as soon as it is. */
  close(): void {
    this.over = true
    for (const done of this.shares.splice(0)) done()
    this.far.close()
  }

  // ── bulk channels ───────────────────────────────────────────────────────

  /** Many files ask at once: the first opens it, and the rest wait for that very one. */
  private bulk(nth = 0): Promise<Sftp> {
    return (this.channels[nth] ??= this.far.conn.sftp({ bulk: true, nth }).then(
      ({ raw, done }) => {
        if (this.over) {
          done()
          throw new ServersError('ended')
        }
        this.shares.push(done)
        widen(raw, () => PACE_MOST + 1024 * 1024)
        return new Sftp(raw, this.on)
      },
      (err) => {
        this.channels[nth] = undefined
        throw err
      }
    ))
  }
  /** The round trip is taken on the shared session: a bulk one may have another copy's megabytes in front of the answer. */
  private async pace(): Promise<Pace> {
    if (this.rtt === null) {
      const from = performance.now()
      await this.far.sftp.real('.')
      this.rtt = performance.now() - from
    }
    return new Pace(this.rtt)
  }
  /** A small file is not worth a connection of its own; with one open already it goes there. */
  private lane(size: number): Promise<Sftp> {
    return size > SMALL || this.channels[0] ? this.bulk() : Promise.resolve(this.far.sftp)
  }

  // ── a source ────────────────────────────────────────────────────────────

  async look(path: string): Promise<FileSeen | null> {
    const { sftp } = this.far
    const s = await sftp.stat(path).catch((err: ServersError) => {
      if (err.code === 'no-file') return null
      throw err
    })
    return s && { kind: s.kind === 'link' ? 'other' : s.kind, size: s.size, modifiedAt: s.modifiedAt, mode: s.mode }
  }

  async *give(path: string, at: number, size: number): AsyncGenerator<Buffer> {
    const sftp = await this.lane(size - at)
    const pace = await this.pace()
    const handle = await sftp.open(path, 'r')
    const asked: { bytes: Promise<Buffer>; length: number }[] = []
    let flight = 0
    try {
      for (let next = at; ; ) {
        this.signal.throwIfAborted()
        while (next < size && (flight < pace.bytes || !asked.length)) {
          const length = Math.min(sftp.readMost, size - next)
          const bytes = sftp.read(handle, next, length, path)
          bytes.catch(() => {})
          asked.push({ bytes, length })
          next += length
          flight += length
        }
        const first = asked.shift()
        if (!first) return
        const bytes = await first.bytes
        flight -= first.length
        if (bytes.length < first.length) throw new ServersError('changed-since', { what: path, on: this.on })
        pace.came(bytes.length)
        yield bytes
      }
    } finally {
      void Promise.allSettled(asked.map((a) => a.bytes)).then(() => sftp.close(handle))
    }
  }

  async hash(path: string): Promise<string | null> {
    if (!(await this.far.shell())) return null
    const { code, out, err } = await this.far.sh(HASH, [path], { bulk: true, signal: this.signal })
    if (code === 127) return null
    const said = /([0-9a-f]{64})/.exec(out.toString('latin1'))?.[1]
    if (said) return said
    throw code === null ? new ServersError('dropped', { on: this.on }) : shellError(err, path, this.on)
  }

  async hashes(root: string, paths: readonly string[]): Promise<Map<string, string> | null> {
    if (!(await this.far.shell())) return null
    if (!paths.length) return new Map()
    const { code, out } = await this.far.sh(HASHES, [root], { bulk: true, input: paths.map((p) => `./${p}\0`).join(''), signal: this.signal })
    if (code === 127) return null
    if (code === null) throw new ServersError('dropped', { on: this.on })
    return readSums(out.toString('utf8'), paths)
  }

  async list(path: string): Promise<FarEntry[]> {
    const all: FarEntry[] = []
    for await (const e of walk(this.far, path, this.signal)) all.push({ path: e.at, kind: e.kind, size: e.kind === 'file' ? e.size : 0, modifiedAt: e.modifiedAt, mode: e.mode })
    return all
  }

  entries(path: string, only: readonly FarEntry[] | null, onLeft: (name: string, why: string) => void): AsyncIterable<Item> {
    return this.tars ? this.tarOut(path, only, onLeft) : this.oneByOne(path, only, onLeft)
  }

  private async *tarOut(path: string, only: readonly FarEntry[] | null, onLeft: (name: string, why: string) => void): AsyncGenerator<Item> {
    const ch = await this.far.start(only ? TAR_SOME : TAR_ALL, [path], { bulk: true, signal: this.signal })
    const pace = await this.pace()
    widen(ch.stdout, () => pace.bytes)
    let said = ''
    ch.stderr.on('data', (d: Buffer) => (said = (said + d.toString('utf8')).slice(-8000)))
    ch.stdin.on('error', () => {})
    ch.stdin.end(only ? only.map((e) => `./${e.path}\0`).join('') : '')
    let came = 0
    const bytes = async function* (): AsyncGenerator<Buffer> {
      let before: Buffer | null = Buffer.alloc(0)
      for await (const chunk of ch.stdout as AsyncIterable<Buffer>) {
        pace.came(chunk.length)
        if (!before) {
          came += chunk.length
          yield chunk
          continue
        }
        before = Buffer.concat([before, chunk])
        const at = before.indexOf(`${GO}\n`)
        if (at < 0) {
          if (before.length > 256 * 1024) break
          continue
        }
        const rest: Buffer = before.subarray(at + GO.length + 1)
        before = null
        if (rest.length) yield ((came += rest.length), rest)
      }
    }
    let ended = false
    let noList = false
    const why = async (): Promise<unknown> => {
      this.signal.throwIfAborted()
      const { code } = await ch.ended
      // its tar may have ended well while its last bytes were still on their way over a line that went
      if (!code) return new ServersError('dropped', { on: this.on })
      noList = !!only && !came
      return said ? this.tarError(said, path) : new ServersError('failed', { what: path, detail: 'its tar stopped' })
    }
    try {
      try {
        yield* readTar(bytes(), onLeft, why)
        ended = true
      } catch (err) {
        // a small tar that takes no list of names: the rest is read file by file
        if (noList) return yield* this.oneByOne(path, only, onLeft)
        throw err
      }
      const { code } = await ch.ended
      if (code === null) throw new ServersError('dropped', { on: this.on })
      // 1 is GNU's word for a file that changed as it was read, which a copy may meet; one it had to fill up is not whole
      if (/shrank|padding/i.test(said)) throw new ServersError('changed-since', { what: path, on: this.on })
      if (code !== 0 && !(code === 1 && !/Cannot|denied/i.test(said))) throw this.tarError(said, path)
    } finally {
      if (!ended) ch.close()
    }
  }
  private tarError(said: string, path: string): ServersError {
    const line = said.split('\n').find((l) => /denied|Cannot|No space|quota/i.test(l)) ?? said.split('\n')[0]
    const name = /tar: (?:\.\/)?(.*?): /.exec(line)?.[1]
    return shellError(line, name ? join(path, name) : path, this.on)
  }

  /** SFTP alone: small files read many at once, and handed on in order. */
  private async *oneByOne(path: string, only: readonly FarEntry[] | null, onLeft: (name: string, why: string) => void): AsyncGenerator<Item> {
    const list = only ?? (await this.list(path))
    const sftp = await this.bulk()
    const ahead = new Map<number, Promise<Buffer>>()
    let read = 0
    const small = async (e: FarEntry): Promise<Buffer> => {
      const handle = await sftp.open(join(path, e.path), 'r')
      try {
        const bytes = await sftp.read(handle, 0, e.size, e.path)
        if (bytes.length !== e.size) throw new ServersError('changed-since', { what: join(path, e.path), on: this.on })
        return bytes
      } finally {
        void sftp.close(handle)
      }
    }
    for (const [i, e] of list.entries()) {
      this.signal.throwIfAborted()
      for (; read < list.length && ahead.size < SMALL_AT_ONCE; read++) {
        const next = list[read]
        if (next.kind !== 'file' || next.size > SMALL) continue
        const bytes = small(next)
        bytes.catch(() => {})
        ahead.set(read, bytes)
      }
      const entry: Entry = { path: e.path, kind: e.kind === 'other' ? 'file' : e.kind, size: e.size, mode: e.mode, modifiedAt: e.modifiedAt }
      if (e.kind === 'other') onLeft(e.path, 'no file, folder or link')
      else if (e.kind === 'link') yield { entry: { ...entry, target: await sftp.readlink(join(path, e.path)) }, body: EMPTY }
      else if (e.kind === 'folder') yield { entry, body: EMPTY }
      else {
        const held = ahead.get(i)
        ahead.delete(i)
        yield { entry, body: held ? once(held) : this.give(join(path, e.path), 0, e.size) }
      }
    }
  }

  // ── a target ────────────────────────────────────────────────────────────

  async part(to: Spot): Promise<FileSeen | null> {
    const s = await this.far.sftp.look(this.partAt(to))
    return s && { kind: s.kind === 'link' ? 'other' : s.kind, size: s.size, modifiedAt: s.modifiedAt, mode: s.mode }
  }
  listPart(to: Spot): Promise<FarEntry[]> {
    return this.list(this.partAt(to))
  }
  async forget(to: Spot, paths: readonly string[]): Promise<void> {
    await eachOf(paths, 8, (p) => removeAll(this.far, join(this.partAt(to), p)))
  }

  async takeFile(to: Spot, at: number, bytes: AsyncIterable<Buffer>, o: { size: number; kept(upTo: number): void }): Promise<void> {
    const first = await this.lane(o.size - at)
    const pace = await this.pace()
    const path = this.partAt(to)
    const lanes: { sftp: Sftp; handle: Buffer }[] = [{ sftp: first, handle: await first.open(path, at ? 'r+' : 'w', at ? undefined : 0o600).catch(async (err) => Promise.reject(await whyRefused(this.far, err, parentOf(path), 0))) }]
    let growing: Promise<void> | null = null
    let whole = true
    // pieces under way, in order: what is written from the start without a gap is what a cut copy goes on from
    const going: { end: number; done: boolean }[] = []
    let flight = 0
    let failed: { err: unknown } | null = null
    let wake = (): void => {}
    let next = at
    let turn = 0
    const put = (piece: Buffer): void => {
      const lane = lanes[turn++ % lanes.length]
      const mark = { end: next + piece.length, done: false }
      going.push(mark)
      flight += piece.length
      lane.sftp.write(lane.handle, piece, next, to.path).then(
        () => {
          mark.done = true
          flight -= piece.length
          pace.came(piece.length)
          let upTo = -1
          while (going[0]?.done) upTo = going.shift()!.end
          if (upTo >= 0) o.kept(upTo)
          wake()
        },
        (err) => {
          failed ??= { err }
          flight -= piece.length
          wake()
        }
      )
      next += piece.length
    }
    const settle = async (most: number): Promise<void> => {
      while (flight > most && !failed) await new Promise<void>((r) => (wake = r))
      if (failed) throw await whyRefused(this.far, (failed as { err: unknown }).err, parentOf(path), o.size - at)
    }
    try {
      for await (const chunk of bytes) {
        this.signal.throwIfAborted()
        for (let i = 0; i < chunk.length; i += first.writeMost) {
          put(chunk.subarray(i, i + first.writeMost))
          await settle(pace.bytes)
        }
        // one channel holds no more than the server's own window; a long link wants several
        if (!growing && lanes.length < UP_CHANNELS && o.size - next > PACE_MOST && this.rtt! > 5 && first !== this.far.sftp)
          growing = this.bulk(lanes.length)
            .then(async (sftp) => void lanes.push({ sftp, handle: await sftp.open(path, 'r+') }))
            .catch(() => {})
            .finally(() => {
              if (lanes.length < UP_CHANNELS) growing = null
            })
      }
      await settle(0)
      await first.sync(lanes[0].handle)
      if ((await first.fstat(lanes[0].handle)).size !== o.size) throw new ServersError('changed-since', { what: path, on: this.on })
    } catch (err) {
      whole = false
      throw err
    } finally {
      await growing
      const closing = Promise.all(lanes.map((l) => l.sftp.close(l.handle)))
      if (whole) await closing
    }
  }

  async takeFolder(to: Spot, items: AsyncIterable<Item>): Promise<void> {
    if (!this.tars) return this.fileByFile(this.partAt(to), items)
    const ch = await this.far.start(UNTAR, [this.partAt(to)], { bulk: true, signal: this.signal })
    let said = ''
    let gone = false
    ch.stderr.on('data', (d: Buffer) => (said = (said + d.toString('utf8')).slice(0, 8000)))
    ch.stdout.resume()
    ch.stdin.on('error', () => {})
    let wake = (): void => {}
    ch.stdin.on('drain', () => wake())
    void ch.ended.then(() => ((gone = true), wake()))
    let whole = false
    const closed: Entry[] = []
    const noted = async function* (): AsyncGenerator<Item> {
      for await (const item of items) {
        if (item.entry.kind === 'folder' && (item.entry.mode & 0o700) !== 0o700) closed.push(item.entry)
        yield item
      }
    }
    try {
      for await (const chunk of writeTar(foldersLast(noted()))) {
        if (gone) break
        if (!ch.stdin.write(chunk)) await new Promise<void>((r) => ((wake = r), gone && r()))
        this.signal.throwIfAborted()
      }
      whole = true
    } finally {
      // a stream that broke is not ended: the far tar must not take it for a whole one
      if (!whole) ch.close()
    }
    ch.stdin.end()
    const { code } = await ch.ended
    this.signal.throwIfAborted()
    if (code === null) throw new ServersError('dropped', { on: this.on })
    if (code !== 0) throw this.tarError(said, to.path)
    // busybox's leaves a folder that stands as it is: one its owner may not write in is closed here, the deepest first
    for (const e of closed.sort((a, b) => b.path.split('/').length - a.path.split('/').length)) await this.far.sftp.setstat(`${this.partAt(to)}/${e.path}`, { mode: e.mode, ...times(e) })
  }

  private async fileByFile(root: string, items: AsyncIterable<Item>): Promise<void> {
    const sftp = await this.bulk()
    const made: { path: string; entry: Entry }[] = []
    const folder = (path: string): Promise<void> =>
      sftp.mkdir(path, 0o700).catch(async (err) => {
        if ((await sftp.look(path))?.kind !== 'folder') throw await whyRefused(this.far, err, parentOf(path), 0)
      })
    await folder(root)
    for (const e of await this.list(root)) if (e.kind === 'link') await sftp.unlink(join(root, e.path))
    const going = new Set<Promise<void>>()
    let failed: { err: unknown } | null = null
    const write = async (path: string, entry: Entry, bytes: Buffer): Promise<void> => {
      const handle = await sftp.open(path, 'w', 0o600)
      try {
        await eachOf(Array.from({ length: Math.ceil(bytes.length / sftp.writeMost) }, (_, i) => i * sftp.writeMost), 16, (at) => sftp.write(handle, bytes.subarray(at, at + sftp.writeMost), at, path))
        await sftp.fsetstat(handle, { mode: entry.mode, ...times(entry) })
      } finally {
        await sftp.close(handle)
      }
    }
    try {
      for await (const { entry, body } of items) {
        this.signal.throwIfAborted()
        if (failed) break
        const path = join(root, entry.path)
        if (entry.kind === 'folder') {
          await folder(path)
          made.push({ path, entry })
        } else if (entry.kind === 'file' && entry.size > SMALL) {
          await this.big(sftp, path, body, entry.size)
          await sftp.setstat(path, { mode: entry.mode, ...times(entry) })
        } else {
          // what a link or a second name points to must be there first
          if (entry.kind !== 'file') await Promise.all(going)
          const held: Buffer[] = []
          for await (const b of body) held.push(b)
          const one: Promise<void> = (
            entry.kind === 'link'
              ? sftp.unlink(path).catch(() => {}).then(() => sftp.symlink(entry.target!, path))
              : entry.kind === 'hard'
                ? this.again(sftp, join(root, entry.target!), path, entry)
                : write(path, entry, Buffer.concat(held))
          )
            .catch((err) => void (failed ??= { err }))
            .finally(() => going.delete(one))
          going.add(one)
          if (going.size >= SMALL_AT_ONCE) await Promise.race(going)
        }
      }
    } finally {
      // the session goes on without this copy: nothing may be written once its part is taken away
      await Promise.all(going)
    }
    if (failed) throw await whyRefused(this.far, (failed as { err: unknown }).err, root, 0)
    // last, and the deepest first: a folder may be closed to writing
    for (const f of made.reverse()) await sftp.setstat(f.path, { mode: f.entry.mode, ...times(f.entry) })
  }
  private async big(sftp: Sftp, path: string, body: AsyncIterable<Buffer>, size: number): Promise<void> {
    const pace = await this.pace()
    const handle = await sftp.open(path, 'w', 0o600)
    const pieces = async function* (): AsyncGenerator<{ at: number; bytes: Buffer }> {
      let at = 0
      for await (const chunk of body)
        for (let i = 0; i < chunk.length; i += sftp.writeMost) {
          const bytes = chunk.subarray(i, i + sftp.writeMost)
          yield { at, bytes }
          at += bytes.length
        }
      if (at !== size) throw new ServersError('dropped')
    }
    try {
      await eachOf(pieces(), Math.max(8, Math.ceil(PACE_MOST / 4 / sftp.writeMost)), async ({ at, bytes }) => {
        await sftp.write(handle, bytes, at, path)
        pace.came(bytes.length)
      })
    } finally {
      await sftp.close(handle)
    }
  }
  /** A second name for a file, where the server makes none: a copy of it. */
  private async again(sftp: Sftp, from: string, path: string, entry: Entry): Promise<void> {
    if (sftp.has('hardlink@openssh.com')) return new Promise((resolve, reject) => sftp.raw.ext_openssh_hardlink(from, path, (err) => (err ? reject(err) : resolve())))
    const { size } = await sftp.stat(from)
    await this.big(sftp, path, this.give(from, 0, size), size)
    await sftp.setstat(path, { mode: entry.mode })
  }

  async hashPart(to: Spot, size: number): Promise<string | null> {
    if (size > SMALL) return this.hash(this.partAt(to))
    // read back: sooner there than a command
    const count = createHash('sha256')
    for await (const b of this.give(this.partAt(to), 0, size)) count.update(b)
    return count.digest('hex')
  }
  hashParts(to: Spot, paths: readonly string[]): Promise<Map<string, string> | null> {
    return this.hashes(this.partAt(to), paths)
  }

  async place({ path: to, tag }: Spot, o: { kind: 'file' | 'folder'; over: boolean; mode: number; modifiedAt: number }): Promise<void> {
    const { sftp } = this.far
    const part = partOf(to, tag)
    const taken = async (err: ServersError): Promise<never> => {
      throw err.code === 'failed' && (await sftp.look(to)) ? new ServersError('exists', { what: to }) : err
    }
    const times = { atime: o.modifiedAt / 1000, mtime: o.modifiedAt / 1000 }
    if (o.kind === 'file') {
      const was = o.over ? await sftp.look(to) : null
      if (was && was.kind !== 'file' && was.kind !== 'link') throw new ServersError('exists', { what: to })
      // what stood there keeps its rights, and its owner where the login may give it
      if (was?.kind === 'file') await sftp.setstat(part, { uid: was.uid, gid: was.gid }).catch(() => {})
      await sftp.setstat(part, { mode: was?.kind === 'file' ? was.mode : o.mode, ...times })
      return was ? sftp.replace(part, to) : sftp.rename(part, to).catch(taken)
    }
    if (o.over && (await sftp.look(to))) {
      if (await this.far.shell()) return this.far.act(to, JOIN, [part, to], { signal: this.signal })
      return this.joinByHand(part, to)
    }
    // a folder closed to writing cannot be renamed on every server: its rights come after
    await sftp.rename(part, to).catch(taken)
    await sftp.setstat(to, { mode: o.mode, ...times })
  }
  private async joinByHand(part: string, to: string): Promise<void> {
    const { sftp } = this.far
    const list = await this.list(part)
    const there = new Map<string, string>()
    await eachOf(list, SMALL_AT_ONCE, async (e) => {
      const s = await sftp.look(join(to, e.path))
      if (s) there.set(e.path, s.kind)
      if (s && (s.kind === 'folder') !== (e.kind === 'folder')) throw new ServersError('exists', { what: join(to, e.path) })
    })
    for (const e of list) {
      if (e.kind === 'folder') {
        if (!there.has(e.path)) await sftp.mkdir(join(to, e.path), e.mode)
      } else await sftp.replace(join(part, e.path), join(to, e.path))
    }
    await removeAll(this.far, part)
  }

  async drop(to: Spot): Promise<void> {
    const part = this.partAt(to)
    const s = await this.far.sftp.look(part)
    if (!s) return
    if (s.kind === 'folder' && (await this.far.shell())) return this.far.act(part, 'find "$1" -type d ! -perm -700 -exec chmod u+rwx {} +; rm -rf -- "$1"', [part])
    await removeAll(this.far, part)
  }
}

async function* once(bytes: Promise<Buffer>): AsyncGenerator<Buffer> {
  const b = await bytes
  if (b.length) yield b
}
