import { randomBytes } from 'node:crypto'
import type { FarEntry, ServerStream, ServicePush, ServiceStreamAsk } from '@shared/servers/service'
import { STREAM_WINDOW_BYTES, type FileSeen, type StreamEnd, type StreamFrame } from '@shared/servers/wire'
import { ServersError, SERVERS_ERROR_CODES, type ServersErrorCode } from '@shared/servers/words'
import type { ServiceCtx } from '../parts'
import type { Placing, Side, Spot } from './side'
import { EMPTY, readTar, writeTar, type Item } from './tar'

/**
 * A copy's end on a computer that runs Docket (docs/agents/servers.md "The private protocol"): this service may not
 * open its files, so it asks that Docket, which judges each path by its own fence and pipes the bytes on a stream.
 */

type FileAsk = Omit<Extract<ServicePush, { push: 'file' }>, 'push' | 'ask'>
/** A Docket that restarts is back within seconds; one that is not there does not answer. */
const ANSWER_MS = 15_000

/** The service's end of one `file` stream: what the host sends as bytes to read, and bytes to send it. */
export class HostStream {
  private toHost: ((f: StreamFrame) => void) | null = null
  private readonly unsent: StreamFrame[] = []
  private readonly came: { offset: number; bytes: Uint8Array }[] = []
  private readonly closers = new Set<() => void>()
  private wake: (() => void)[] = []
  private finished: StreamEnd | null = null
  private gone = false
  private sent = 0
  private acked = 0

  constructor(from = 0) {
    this.sent = this.acked = from
  }

  /** What the door joins to the host's socket. */
  readonly far: ServerStream = {
    kind: 'file',
    send: (f) => {
      if (f.type === 'data') this.came.push({ offset: f.offset, bytes: f.bytes })
      else if (f.type === 'ack') this.acked = Math.max(this.acked, f.upTo)
      else if (f.type === 'end') this.finished = f.end
      this.stir()
      return true
    },
    onFrame: (fn) => {
      this.toHost = fn
      for (const f of this.unsent.splice(0)) fn(f)
    },
    onDrain: () => {},
    onClose: (fn) => void this.closers.add(fn),
    close: () => {
      this.gone = true
      this.stir()
    }
  }

  private stir(): void {
    for (const fn of this.wake.splice(0)) fn()
  }
  private turn(): Promise<void> {
    return new Promise((r) => void this.wake.push(r))
  }
  private tell(f: StreamFrame): void {
    if (this.toHost) this.toHost(f)
    else this.unsent.push(f)
  }
  /** What it ended with, when that was an error; a stream that only closed lost its Docket. */
  private wrong(): ServersError | null {
    const e = this.finished
    if (e?.error) return new ServersError((SERVERS_ERROR_CODES as readonly string[]).includes(e.error) ? (e.error as ServersErrorCode) : 'failed', {}, e.words ?? undefined)
    return !e && this.gone ? new ServersError('service-away', {}, AWAY) : null
  }

  async *bytes(): AsyncGenerator<Buffer> {
    for (;;) {
      const next = this.came.shift()
      if (next) {
        yield Buffer.from(next.bytes.buffer, next.bytes.byteOffset, next.bytes.byteLength)
        this.tell({ type: 'ack', upTo: next.offset + next.bytes.length })
        continue
      }
      const wrong = this.wrong()
      if (wrong) throw wrong
      if (this.finished) return
      await this.turn()
    }
  }
  /** Waits while the host is behind. `kept`: how much of it the host has written. */
  async write(bytes: Uint8Array, kept?: (upTo: number) => void): Promise<void> {
    this.tell({ type: 'data', offset: this.sent, bytes })
    this.sent += bytes.length
    while (this.sent - this.acked >= STREAM_WINDOW_BYTES && !this.finished && !this.gone) await this.turn()
    const wrong = this.wrong() ?? (this.finished ? new ServersError('failed', { what: 'The copy', detail: 'the computer stopped taking it' }) : null)
    if (wrong) throw wrong
    kept?.(this.acked)
  }
  /** All of it went: the host puts it in place, and says when it has. */
  async done(hash: string | null, as: { mode: number; modifiedAt: number }): Promise<StreamEnd> {
    this.tell({ type: 'end', end: { code: 0, error: null, words: null, hash, found: { kind: 'file', size: this.sent, ...as } } })
    return this.ended()
  }
  /** Nothing more goes this way; the other way goes on. */
  last(): void {
    this.tell({ type: 'end', end: { code: 0, error: null, words: null } })
  }
  async ended(): Promise<StreamEnd> {
    while (!this.finished && !this.gone) await this.turn()
    const wrong = this.wrong()
    if (wrong) throw wrong
    return this.finished!
  }
  close(why?: ServersError): void {
    if (why && !this.finished) this.tell({ type: 'end', end: { code: null, error: why.code, words: null } })
    this.gone = true
    this.stir()
    for (const fn of this.closers) fn()
    this.closers.clear()
  }
}
const AWAY = 'Docket on that computer is not answering. The copy goes on when it does.'

/** The asks out to the host, each answered by a stream it opens. */
export class HostAsks {
  private readonly asked = new Map<string, () => HostStream>()

  async open(svc: ServiceCtx, ask: FileAsk, signal: AbortSignal): Promise<HostStream> {
    const id = `file_${randomBytes(9).toString('hex')}`
    return new Promise<HostStream>((resolve, reject) => {
      const over = (): void => {
        clearTimeout(late)
        signal.removeEventListener('abort', stop)
        this.asked.delete(id)
      }
      const stop = (): void => {
        over()
        reject(signal.reason)
      }
      const late = setTimeout(() => {
        over()
        reject(new ServersError('service-away', {}, AWAY))
      }, ANSWER_MS)
      signal.addEventListener('abort', stop, { once: true })
      this.asked.set(id, () => {
        over()
        const stream = new HostStream(ask.what ? 0 : ask.offset)
        resolve(stream)
        return stream
      })
      svc.push({ push: 'file', ask: id, ...ask })
    })
  }
  /** The host's stream for an ask of ours, or null for one nobody waits for. */
  take(ask: ServiceStreamAsk): ((stream: string) => ServerStream) | null {
    if (ask.kind !== 'file' || !this.asked.has(ask.ask)) return null
    return () => {
      const make = this.asked.get(ask.ask)
      if (!make) throw new ServersError('ended')
      return make().far
    }
  }
}

const hashesOf = (rows: readonly FarEntry[]): Map<string, string> => new Map(rows.flatMap((e) => (e.hash ? [[e.path, e.hash]] : [])))
const NOTHING: AsyncIterable<Item> = { async *[Symbol.asyncIterator]() {} }
const isWindows = (path: string): boolean => /^[A-Za-z]:|^\\\\/.test(path)

export class ComputerSide implements Side {
  readonly serverId = null
  readonly on = 'that computer'
  readonly tars = true
  private readonly open = new Set<HostStream>()
  /** the streams that write now, by where: `place` ends one, and the host puts the part in its place */
  private readonly writing = new Map<string, HostStream>()

  constructor(
    private readonly svc: ServiceCtx,
    private readonly asks: HostAsks,
    readonly env: string,
    private readonly root: string,
    private readonly signal: AbortSignal
  ) {}

  windows = async (): Promise<boolean> => isWindows(this.root)
  path = async (said: string): Promise<string> => (/^([A-Za-z]:)?[\\/]+$/.test(said) ? said : said.replace(isWindows(said) ? /[\\/]+$/ : /\/+$/, ''))
  join = (folder: string, name: string): string => {
    const sep = isWindows(folder) ? '\\' : '/'
    return folder.endsWith('/') || folder.endsWith(sep) ? folder + name : folder + sep + name
  }

  private async ask(o: Omit<FileAsk, 'env'>): Promise<HostStream> {
    const stream = await this.asks.open(this.svc, { ...o, env: this.env }, this.signal)
    this.open.add(stream)
    return stream
  }
  private over(stream: HostStream): void {
    this.open.delete(stream)
    stream.close()
  }
  private async seen(o: { file: string; write: boolean; part?: string; hash?: boolean }): Promise<{ found: FileSeen | null; hash: string | null }> {
    const s = await this.ask({ ...o, offset: 0, what: 'look' })
    try {
      const end = await s.ended()
      return { found: end.found ?? null, hash: end.hash ?? null }
    } catch (err) {
      if ((err as ServersError).code === 'no-file') return { found: null, hash: null }
      throw err
    } finally {
      this.over(s)
    }
  }
  private async rows(o: { file: string; write: boolean; part?: string; hash?: boolean }): Promise<FarEntry[]> {
    const s = await this.ask({ ...o, offset: 0, what: 'list' })
    try {
      const all: Buffer[] = []
      for await (const b of s.bytes()) all.push(b)
      return Buffer.concat(all).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FarEntry)
    } finally {
      this.over(s)
    }
  }

  look = async (path: string): Promise<FileSeen | null> => (await this.seen({ file: path, write: false })).found
  hash = async (path: string): Promise<string | null> => (await this.seen({ file: path, write: false, hash: true })).hash
  list = (path: string): Promise<FarEntry[]> => this.rows({ file: path, write: false })
  hashes = async (path: string): Promise<Map<string, string>> => hashesOf(await this.rows({ file: path, write: false, hash: true }))

  async *give(path: string, at: number, size: number): AsyncGenerator<Buffer> {
    const s = await this.ask({ file: path, write: false, offset: at })
    let left = size - at
    try {
      for await (const b of s.bytes()) {
        // one that grows is copied as long as it was
        const piece = b.length > left ? b.subarray(0, left) : b
        left -= piece.length
        if (piece.length) yield piece
        if (left <= 0) return
      }
      if (left > 0) throw new ServersError('changed-since', { what: path, on: this.on })
    } finally {
      this.over(s)
    }
  }

  async *entries(path: string, only: readonly FarEntry[] | null, onLeft: (name: string, why: string) => void): AsyncGenerator<Item> {
    const s = await this.ask({ file: path, write: false, offset: 0, what: 'tar', ...(only ? { only: true } : {}) })
    try {
      if (only) {
        const names = Buffer.from(only.map((e) => `${e.path}\0`).join(''))
        for (let at = 0; at < names.length; at += 256 * 1024) await s.write(names.subarray(at, at + 256 * 1024))
        s.last()
      }
      yield* readTar(s.bytes(), onLeft)
    } finally {
      this.over(s)
    }
  }

  part = async (to: Spot): Promise<FileSeen | null> => (await this.seen({ file: to.path, write: true, part: to.tag })).found
  listPart = (to: Spot): Promise<FarEntry[]> => this.rows({ file: to.path, write: true, part: to.tag })
  hashParts = async (to: Spot): Promise<Map<string, string>> => hashesOf(await this.rows({ file: to.path, write: true, part: to.tag, hash: true }))
  /** it takes nothing out piece by piece: the part goes whole */
  forget = (to: Spot): Promise<void> => this.drop(to)

  async takeFile(to: Spot, at: number, bytes: AsyncIterable<Buffer>, o: { over: boolean; kept(upTo: number): void }): Promise<void> {
    const stream = await this.ask({ file: to.path, write: true, offset: at, part: to.tag, replace: o.over })
    this.writing.set(to.path, stream)
    for await (const b of bytes) await stream.write(b, o.kept)
  }
  async takeFolder(to: Spot, items: AsyncIterable<Item>, o: { over: boolean }): Promise<void> {
    const stream = await this.ask({ file: to.path, write: true, offset: 0, part: to.tag, what: 'tar', replace: o.over })
    this.writing.set(to.path, stream)
    for await (const b of writeTar(items)) await stream.write(b)
  }
  /** the host checks its part against the hash `place` gives it */
  hashPart = async (): Promise<null> => null

  stop(to: Spot): void {
    const stream = this.writing.get(to.path)
    this.writing.delete(to.path)
    if (!stream) return
    this.open.delete(stream)
    stream.close(new ServersError('ended'))
  }
  async place(to: Spot, o: Placing): Promise<void> {
    // a part that was whole already has nothing on its way: nothing more is sent, and that puts it in place
    if (!this.writing.has(to.path)) await (o.kind === 'folder' ? this.takeFolder(to, NOTHING, o) : this.takeFile(to, o.size, EMPTY, { over: o.over, kept: () => {} }))
    const stream = this.writing.get(to.path)
    if (!stream) throw new ServersError('ended')
    this.writing.delete(to.path)
    try {
      await stream.done(o.hash, { mode: o.mode, modifiedAt: o.modifiedAt })
    } finally {
      this.over(stream)
    }
  }
  async drop(to: Spot): Promise<void> {
    this.stop(to)
    const s = await this.ask({ file: to.path, write: true, offset: 0, part: to.tag, what: 'drop' })
    await s.ended().finally(() => this.over(s))
  }
  close(why = new ServersError('ended')): void {
    this.writing.clear()
    // told why, so the part stays for the next try
    for (const s of this.open) s.close(why)
    this.open.clear()
  }
}
