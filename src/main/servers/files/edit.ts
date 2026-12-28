import { createHash, randomBytes } from 'node:crypto'
import { SERVERS_EDIT_MAX_BYTES, SERVERS_PIECE_BYTES, type FilePiece, type FileWritten } from '@shared/contract-servers'
import { partOf } from '@shared/servers/service'
import { ServersError } from '@shared/servers/words'
import type { PartHandlers, ServiceCtx } from '../parts'
import { spaceOf } from './browse'
import { Far, parentOf } from './far'
import { eachOf, type Seen } from './sftp'

/**
 * A file opened and saved in place (docs/agents/servers.md "5. Files engine"). It is written whole beside the old one
 * and swapped in, so a cut line or a full disk leaves the old file as it was. Its version is a hash of what was read:
 * SFTP tells time in whole seconds, so two changes in one second would look alike.
 */

const KEEP_MS = 60_000
/** The files being read piece by piece, held so that every piece is of one version. */
const KEPT_MOST = 4 * SERVERS_EDIT_MAX_BYTES

const versionOf = (bytes: Uint8Array): string => `h:${createHash('sha256').update(bytes).digest('hex').slice(0, 48)}`
const looseVersion = (s: Seen): string => `s:${s.size}-${s.modifiedAt}`

interface Held {
  bytes: Buffer
  version: string
  modifiedAt: number
  until: number
}

export class Opened {
  private readonly held = new Map<string, Held>()

  get(key: string): Held | null {
    const h = this.held.get(key)
    if (!h || h.until < Date.now()) return null
    h.until = Date.now() + KEEP_MS
    return h
  }
  put(key: string, h: Omit<Held, 'until'>): void {
    this.held.delete(key)
    this.held.set(key, { ...h, until: Date.now() + KEEP_MS })
    let all = 0
    for (const [k, v] of [...this.held].reverse()) {
      all += v.bytes.length
      if (v.until < Date.now() || all > KEPT_MOST) this.held.delete(k)
    }
  }
  drop(key: string): void {
    this.held.delete(key)
  }
  clear(): void {
    this.held.clear()
  }
}

/** A whole file up to the editor's size. One that says it is empty is read to its end all the same: `/proc` says so of all. */
async function readWhole(far: Far, path: string): Promise<{ bytes: Buffer; seen: Seen } | 'too-large'> {
  const { sftp } = far
  // opened before it is looked at, a pipe would hold the server until somebody writes to it
  const what = await sftp.stat(path)
  if (what.kind !== 'file') throw new ServersError('failed', { what: path, detail: what.kind === 'folder' ? 'it is a folder' : 'it is no file' })
  if (what.size > SERVERS_EDIT_MAX_BYTES) return 'too-large'
  const handle = await sftp.open(path, 'r')
  try {
    const seen = await sftp.fstat(handle)
    if (seen.size > SERVERS_EDIT_MAX_BYTES) return 'too-large'
    const asked: Promise<Buffer>[] = []
    // one more than it says: a file that grew is read to its end
    for (let at = 0; at <= seen.size; at += sftp.readMost) asked.push(sftp.read(handle, at, sftp.readMost, path))
    const got = await Promise.all(asked)
    let size = 0
    const whole: Buffer[] = []
    for (const [i, piece] of got.entries()) {
      whole.push(piece)
      size += piece.length
      if (piece.length < sftp.readMost && got.slice(i + 1).some((p) => p.length)) throw new ServersError('changed-since', { what: path, on: far.on })
    }
    while (whole.at(-1)?.length === sftp.readMost && size <= SERVERS_EDIT_MAX_BYTES) {
      const more = await sftp.read(handle, size, sftp.readMost, path)
      whole.push(more)
      size += more.length
    }
    return size > SERVERS_EDIT_MAX_BYTES ? 'too-large' : { bytes: Buffer.concat(whole, size), seen }
  } finally {
    void sftp.close(handle)
  }
}

async function readPiece(far: Far, path: string, offset: number, length: number): Promise<FilePiece> {
  const what = await far.sftp.stat(path)
  if (what.kind !== 'file') throw new ServersError('failed', { what: path, detail: 'it is no file' })
  const handle = await far.sftp.open(path, 'r')
  try {
    const bytes = await far.sftp.read(handle, offset, length, path)
    return { data: bytes.toString('base64'), offset, size: what.size, modifiedAt: what.modifiedAt, version: looseVersion(what) }
  } finally {
    void far.sftp.close(handle)
  }
}

/** Every byte written and, where the server can, on its disk. */
async function writeAll(far: Far, handle: Buffer, bytes: Buffer, path: string): Promise<void> {
  const { sftp } = far
  const starts = Array.from({ length: Math.ceil(bytes.length / sftp.writeMost) }, (_, i) => i * sftp.writeMost)
  await eachOf(starts, 32, (at) => sftp.write(handle, bytes.subarray(at, at + sftp.writeMost), at, path))
  await sftp.sync(handle)
}

/** A plain refusal while bytes are written is a full disk when there is no room: SFTP has no number for it. */
export async function whyRefused(far: Far, err: unknown, folder: string, bytes: number): Promise<unknown> {
  if (!(err instanceof ServersError) || err.code !== 'failed') return err
  const { freeBytes } = await spaceOf(far, folder).catch(() => ({ freeBytes: null }))
  return freeBytes !== null && freeBytes < Math.max(bytes, 1024 * 1024) ? new ServersError('disk-full', { on: far.on }) : err
}

/**
 * Written over the file itself, where a new one beside it could not take its place: the login may not add to the
 * folder, or could not give the new file its owner. The whole of it is on the server before the first byte is
 * changed, and a copy of the old goes back if the last step fails.
 */
const IN_PLACE = `umask 077
d=$(mktemp -d) || exit 1
trap 'rm -rf "$d"' EXIT
cat > "$d/new" || exit 1
[ "$(wc -c < "$d/new")" -eq "$2" ] || { echo 'it did not arrive whole' >&2; exit 1; }
cat "$1" > "$d/old" || exit 1
cat "$d/new" > "$1" && exit 0
cat "$d/old" > "$1"
exit 1`

async function swapIn(far: Far, path: string, bytes: Buffer, was: Seen | null): Promise<void> {
  const { sftp } = far
  const beside = partOf(path, randomBytes(6).toString('hex'))
  const inPlace = async (why: ServersError): Promise<void> => {
    if (!was || !(await far.shell())) throw why
    await far.act(path, IN_PLACE, [path, String(bytes.length)], { input: bytes })
  }
  let handle: Buffer
  try {
    handle = await sftp.open(beside, 'wx', was ? 0o600 : undefined)
  } catch (err) {
    const e = err as ServersError
    if (e.code !== 'no-permission') throw await whyRefused(far, new ServersError(e.code, { ...e.facts, what: path }), parentOf(path), bytes.length)
    return inPlace(new ServersError('no-permission', { what: was ? path : parentOf(path), on: far.on }))
  }
  let placed = false
  let open = true
  const close = async (): Promise<void> => {
    if (open) await sftp.close(handle)
    open = false
  }
  try {
    await writeAll(far, handle, bytes, path)
    if (was) {
      const now = await sftp.fstat(handle)
      if (now.uid !== was.uid || now.gid !== was.gid) {
        await sftp.fsetstat(handle, { uid: was.uid, gid: was.gid }).catch(() => {})
        const then = await sftp.fstat(handle)
        if (then.uid !== was.uid || then.gid !== was.gid) {
          await close()
          await sftp.unlink(beside)
          placed = true
          return await inPlace(new ServersError('no-permission', { what: path, on: far.on }))
        }
      }
      // after the owner: a change of owner takes some of the mode away
      await sftp.fsetstat(handle, { mode: was.mode })
    }
    await close()
    if (!was) return void ((placed = true), await sftp.rename(beside, path).catch(async (err) => {
      await sftp.unlink(beside).catch(() => {})
      throw (await sftp.look(path)) ? new ServersError('exists', { what: path }) : err
    }))
    const last = await sftp.look(path)
    if (!last || last.kind !== 'file' || last.size !== was.size || last.modifiedAt !== was.modifiedAt) throw new ServersError('changed-since', { what: path, on: far.on })
    await sftp.replace(beside, path)
    placed = true
  } catch (err) {
    throw await whyRefused(far, err, parentOf(path), bytes.length)
  } finally {
    await close()
    if (!placed) await sftp.unlink(beside).catch(() => {})
  }
}

export const editHandlers = (openedOf: (svc: ServiceCtx) => Opened): PartHandlers => ({
  'servers.files.read': async ({ serverId, file, offset, length, now }, { signal }, svc): Promise<FilePiece> => {
    return Far.use(svc, serverId, signal, async (far) => {
      const path = await far.path(file)
      const key = `${serverId}\0${path}`
      const from = offset ?? 0
      const most = length ?? SERVERS_PIECE_BYTES
      if (now) return readPiece(far, path, from, most)
      // the first piece reads it anew; the rest are of that same reading
      let held = from > 0 ? openedOf(svc).get(key) : null
      if (!held) {
        const whole = await readWhole(far, path)
        if (whole === 'too-large') {
          if (offset === undefined) throw new ServersError('too-large', { what: path })
          return readPiece(far, path, from, most)
        }
        held = { bytes: whole.bytes, version: versionOf(whole.bytes), modifiedAt: whole.seen.modifiedAt, until: 0 }
        if (from + most < whole.bytes.length) openedOf(svc).put(key, held)
      }
      return { data: held.bytes.subarray(from, from + most).toString('base64'), offset: from, size: held.bytes.length, modifiedAt: held.modifiedAt, version: held.version }
    })
  },

  'servers.files.write': async ({ serverId, file, data, base }, { signal }, svc): Promise<FileWritten> => {
    const bytes = Buffer.from(data, 'base64')
    return Far.use(svc, serverId, signal, async (far) => {
      let path = await far.entry(file)
      if (bytes.length > SERVERS_EDIT_MAX_BYTES) throw new ServersError('too-large', { what: path })
      const there = await far.sftp.look(path)
      if (base === null) {
        if (there) throw new ServersError('exists', { what: path })
        await far.mayName(path)
        await swapIn(far, path, bytes, null)
        return { size: bytes.length, version: versionOf(bytes) }
      }
      if (!there) throw new ServersError('changed-since', { what: path, on: far.on })
      // a link stays one: what it leads to is what he opened
      if (there.kind === 'link') path = await far.sftp.real(path)
      const now = await readWhole(far, path)
      const version = now === 'too-large' ? looseVersion(await far.sftp.stat(path)) : base.startsWith('s:') ? looseVersion(now.seen) : versionOf(now.bytes)
      if (version !== base) throw new ServersError('changed-since', { what: path, on: far.on })
      signal.throwIfAborted()
      if (now === 'too-large' || !now.bytes.equals(bytes)) await swapIn(far, path, bytes, now === 'too-large' ? await far.sftp.stat(path) : now.seen)
      openedOf(svc).drop(`${serverId}\0${path}`)
      return { size: bytes.length, version: versionOf(bytes) }
    })
  }
})
