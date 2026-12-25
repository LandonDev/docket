import { createHash } from 'node:crypto'
import { constants, realpathSync } from 'node:fs'
import { link, lstat, open, rename, unlink, type FileHandle } from 'node:fs/promises'
import { basename } from 'node:path'
import type { ServersState, ServerTransfer } from '@shared/contract-servers'
import { partOf, type ServerStream, type ServicePush } from '@shared/servers/service'
import type { FileSeen } from '@shared/servers/wire'
import { ServersError, type ServersErrorCode } from '@shared/servers/words'
import { expandPath, realSpelling } from '../remote/fence'
import { dropPart, exists, giveFolder, hashFile, listTo, rightsOf, takeFolder } from './folders'
import { Receiver, Sender, WELL } from './pipes'

/**
 * The service's `file` push (docs/agents/servers.md "The private protocol"): it runs as another user or knows nothing
 * of this computer's fence, so it asks its host for a file. The host judges the path by its real spelling, opens that
 * and nothing a link leads to since, and pipes it with at most a stream's window in memory.
 */
export type FileAsk = Extract<ServicePush, { push: 'file' }>

/** Who a copy is for: him (`wide: false`: from a device held to the managed folders), or one thread. */
export type FileBy = { who: 'owner'; wide: boolean } | { who: 'agent'; sessionId: string }

/** A path as it is on the disk, whole: a file to come is its folder's real path and its name. */
export function realFile(file: string): string {
  const path = expandPath(file)
  try {
    return realpathSync(path)
  } catch {
    return realSpelling(path)
  }
}

const under = (file: string, root: string): boolean => {
  const f = file.replace(/\\/g, '/')
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '')
  return f === r || f.startsWith(`${r}/`)
}

/** The copy a file was asked for: one that has not ended and names it here. A service that names none is refused. */
export function copyOf(ask: Pick<FileAsk, 'file' | 'write' | 'what'>, env: string, state: Pick<ServersState, 'transfers'>): ServerTransfer | null {
  const file = expandPath(ask.file)
  if (file.split(/[\\/]/).includes('..')) return null
  return (
    state.transfers.find((t) => {
      // one that failed or was stopped still takes its part away
      if (['done', 'waiting'].includes(t.state) || (['failed', 'stopped'].includes(t.state) && ask.what !== 'drop')) return false
      // where it goes is looked at too, for a name that is taken
      return (ask.write ? [t.to] : ask.what === 'look' ? [...t.from, t.to] : t.from).some((p) => p.at === 'computer' && p.env === env && under(file, expandPath(p.file)))
    }) ?? null
  )
}

const CODES: Record<string, ServersErrorCode> = { ENOENT: 'no-file', ENOTDIR: 'no-file', EACCES: 'no-permission', EPERM: 'no-permission', EEXIST: 'exists', ENOSPC: 'disk-full', EDQUOT: 'disk-full' }
const asEnd = (err: unknown, file: string): { code: null; error: string; words: string } => {
  const code = CODES[(err as NodeJS.ErrnoException)?.code ?? '']
  const e = err instanceof ServersError ? err : code ? new ServersError(code, { what: basename(file), on: 'this computer' }) : new ServersError('failed', { what: basename(file) })
  return { code: null, error: e.code, words: e.words }
}

const NOFOLLOW = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW
/** A part whose copy names it nothing else (a service from before parts were tagged). */
const partAt = (real: string, ask: Pick<FileAsk, 'part'>): string => partOf(real, ask.part ?? basename(real))

/** What a host lets a copy touch: a throw is the refusal, in its words. */
export interface FileJudge {
  /** the real path of the thing asked for */
  root(): string
  /** a path under it, before it is read or written; the root itself was judged */
  entry(real: string): void
}

/** Answers one ask on its stream, to its end or its plain error. Never throws. */
export async function pipeFile(ask: FileAsk, stream: ServerStream, judge: FileJudge): Promise<void> {
  let handle: FileHandle | null = null
  const hold = (h: FileHandle): void => void (handle = h)
  try {
    const real = judge.root()
    if (ask.what === 'look') await look(ask, real, stream)
    else if (ask.what === 'drop') {
      await dropPart(partAt(real, ask))
      stream.send(WELL)
    } else if (ask.what === 'list') await listTo(ask.write ? partAt(real, ask) : real, stream, { hash: !!ask.hash, judge })
    else if (ask.what === 'tar') await (ask.write ? takeFolder(real, partAt(real, ask), stream, { replace: !!ask.replace, judge }) : giveFolder(real, stream, { only: !!ask.only, judge }))
    else if (ask.write) await take(ask, real, stream, hold)
    else await give(ask, real, stream, hold)
  } catch (err) {
    stream.send({ type: 'end', end: asEnd(err, ask.file) })
  } finally {
    await (handle as FileHandle | null)?.close().catch(() => undefined)
    stream.close()
  }
}

async function look(ask: FileAsk, real: string, stream: ServerStream): Promise<void> {
  const at = ask.write ? partAt(real, ask) : real
  const s = await lstat(at)
  const found: FileSeen = { kind: s.isFile() ? 'file' : s.isDirectory() ? 'folder' : 'other', size: s.size, modifiedAt: Math.floor(s.mtimeMs), mode: rightsOf(s.isDirectory(), s.mode) }
  stream.send({ type: 'end', end: { code: 0, error: null, words: null, found, hash: ask.hash && s.isFile() ? await hashFile(at) : null } })
}

async function give(ask: FileAsk, real: string, stream: ServerStream, hold: (h: FileHandle) => void): Promise<void> {
  // a pipe or a device would hold its reader
  if (!(await lstat(real)).isFile()) throw new ServersError('failed', { what: basename(real), detail: 'it is no file' })
  const h = await open(real, constants.O_RDONLY | NOFOLLOW)
  hold(h)
  const out = new Sender(stream, ask.offset)
  for (let at = ask.offset; ; ) {
    const { bytesRead, buffer } = await h.read(Buffer.allocUnsafe(256 * 1024), 0, 256 * 1024, at)
    if (!bytesRead) break
    if (!(await out.send(buffer.subarray(0, bytesRead)))) return
    at += bytesRead
  }
  await out.end()
}

/** Written beside the file and renamed into place at its end, so a copy cut short leaves a part to go on from and never half a file. */
async function take(ask: FileAsk, real: string, stream: ServerStream, hold: (h: FileHandle) => void): Promise<void> {
  if (!ask.replace && (await exists(real))) throw new ServersError('exists', { what: basename(real) })
  const part = partAt(real, ask)
  const h = await open(part, constants.O_RDWR | constants.O_CREAT | NOFOLLOW, 0o600)
  hold(h)
  const had = await h.stat()
  if (!had.isFile() || had.size < ask.offset) throw new ServersError('changed-since', { what: basename(real), on: 'this computer' })
  await h.truncate(ask.offset)
  const count = createHash('sha256')
  const from = new Receiver(stream, ask.offset)
  let at = ask.offset
  for await (const bytes of from.bytes()) {
    if (!ask.offset) count.update(bytes)
    await h.write(bytes, 0, bytes.length, at)
    at += bytes.length
  }
  await h.sync()
  const { hash, found } = from.last!
  if (hash && hash !== (ask.offset ? await hashFile(part) : count.digest('hex'))) throw new ServersError('changed-since', { what: basename(real), on: 'this computer' })
  const was = await lstat(real).catch(() => null)
  if (was && !ask.replace) throw new ServersError('exists', { what: basename(real) })
  if (was?.isDirectory()) throw new ServersError('exists', { what: basename(real) })
  // what stood there keeps its rights
  await h.chmod(was?.isFile() ? was.mode & 0o777 : found ? found.mode & 0o777 : 0o644 & ~process.umask()).catch(() => undefined)
  if (found) await h.utimes(found.modifiedAt / 1000, found.modifiedAt / 1000).catch(() => undefined)
  await h.close()
  if (ask.replace) await rename(part, real)
  // another file of the same copy may have come to this name since it was looked at, `readme` to `README` on a disk that
  // takes them for one, and a rename would write over it: a second name for the part is refused then
  else
    await link(part, real).then(
      () => unlink(part),
      (err: NodeJS.ErrnoException) => {
        if (err.code === 'EEXIST') throw err
        return rename(part, real)
      }
    )
  stream.send(WELL)
}
