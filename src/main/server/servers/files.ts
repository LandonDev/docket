import { constants, realpathSync } from 'node:fs'
import { open, rename, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { ServersState, ServerTransfer } from '@shared/contract-servers'
import type { ServerStream, ServicePush } from '@shared/servers/service'
import { STREAM_ACK_EVERY, STREAM_WINDOW_BYTES } from '@shared/servers/wire'
import { ServersError, type ServersErrorCode } from '@shared/servers/words'
import { expandPath, realSpelling } from '../remote/fence'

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
export function copyOf(ask: Pick<FileAsk, 'file' | 'write'>, env: string, state: Pick<ServersState, 'transfers'>): ServerTransfer | null {
  const file = expandPath(ask.file)
  if (file.split(/[\\/]/).includes('..')) return null
  return (
    state.transfers.find((t) => {
      if (['done', 'failed', 'stopped', 'waiting'].includes(t.state)) return false
      return (ask.write ? [t.to] : t.from).some((p) => p.at === 'computer' && p.env === env && under(file, expandPath(p.file)))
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

/** Answers one ask on its stream, to its end or its plain error. Never throws. */
export async function pipeFile(ask: FileAsk, stream: ServerStream, judge: () => string): Promise<void> {
  let handle: FileHandle | null = null
  try {
    const real = judge()
    if (ask.write) await take(ask, real, stream, (h) => (handle = h))
    else await give(ask, real, stream, (h) => (handle = h))
  } catch (err) {
    stream.send({ type: 'end', end: asEnd(err, ask.file) })
  } finally {
    await (handle as FileHandle | null)?.close().catch(() => undefined)
    stream.close()
  }
}

async function give(ask: FileAsk, real: string, stream: ServerStream, hold: (h: FileHandle) => void): Promise<void> {
  const h = await open(real, constants.O_RDONLY | NOFOLLOW)
  hold(h)
  if (!(await h.stat()).isFile()) throw new ServersError('failed', { what: basename(real), detail: 'only a file can be copied from here' })
  let acked = ask.offset
  let at = ask.offset
  let gone = false
  let wake = (): void => {}
  stream.onClose(() => ((gone = true), wake()))
  stream.onFrame((f) => {
    if (f.type === 'ack') acked = Math.max(acked, f.upTo)
    else if (f.type === 'end') gone = true
    wake()
  })
  for (;;) {
    while (!gone && at - acked >= STREAM_WINDOW_BYTES) await new Promise<void>((r) => (wake = r))
    if (gone) return
    const { bytesRead, buffer } = await h.read(Buffer.allocUnsafe(256 * 1024), 0, 256 * 1024, at)
    if (!bytesRead) break
    stream.send({ type: 'data', offset: at, bytes: buffer.subarray(0, bytesRead) })
    at += bytesRead
  }
  stream.send({ type: 'end', end: { code: 0, error: null, words: null } })
  // the other end closes once it has it all
  while (!gone && acked < at) await new Promise<void>((r) => (wake = r))
}

/** Written beside the file and renamed into place at its end, so a copy cut short leaves a part to go on from and never half a file. */
async function take(ask: FileAsk, real: string, stream: ServerStream, hold: (h: FileHandle) => void): Promise<void> {
  if (!ask.replace && (await exists(real))) throw new ServersError('exists', { what: basename(real) })
  const part = join(dirname(real), `.${basename(real)}.docket-part`)
  const h = await open(part, constants.O_RDWR | constants.O_CREAT | NOFOLLOW, 0o600)
  hold(h)
  if ((await h.stat()).size < ask.offset) throw new ServersError('changed-since', { what: basename(real), on: 'this computer' })
  await h.truncate(ask.offset)
  let at = ask.offset
  let said = at
  await new Promise<void>((resolve, reject) => {
    let work = Promise.resolve()
    let over = false
    stream.onClose(() => void work.then(() => (over ? undefined : reject(new ServersError('dropped', { on: 'the server' })))))
    stream.onFrame((f) => {
      work = work
        .then(async () => {
          if (over) return
          if (f.type === 'data') {
            if (f.offset !== at) throw new ServersError('failed', { what: basename(real), detail: 'its pieces came out of order' })
            await h.write(f.bytes, 0, f.bytes.length, at)
            at += f.bytes.length
            if (at - said >= STREAM_ACK_EVERY) stream.send({ type: 'ack', upTo: (said = at) })
          } else if (f.type === 'end') {
            over = true
            // the far side gave up: the part stays for the next try
            if (f.end.error) return resolve()
            await h.sync()
            if (!ask.replace && (await exists(real))) throw new ServersError('exists', { what: basename(real) })
            await h.chmod(0o644 & ~process.umask()).catch(() => undefined)
            await h.close()
            await rename(part, real)
            stream.send({ type: 'ack', upTo: at })
            stream.send({ type: 'end', end: { code: 0, error: null, words: null } })
            resolve()
          }
        })
        .catch((err) => ((over = true), reject(err)))
    })
  })
}
const exists = async (path: string): Promise<boolean> => {
  try {
    await (await open(path, constants.O_RDONLY)).close()
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}
