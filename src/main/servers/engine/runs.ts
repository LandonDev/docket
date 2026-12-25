import { RUN_KEEP_BYTES, RUNS_KEPT, SERVERS_AT_ONCE, SERVERS_PIECE_BYTES, type RunOutput, type RunsStarted, type ServerRun, type ServersParams } from '@shared/contract-servers'
import { asServersError, ServersError } from '@shared/servers/words'
import { lendTo } from '../pairs/lend'
import type { PartCall, ServiceCtx } from '../parts'
import type { Connections } from './connections'
import { inFolder, oneLineForCmd } from './quote'
import type { Piece, Store } from './store'

/**
 * Commands (docs/agents/servers.md "The engine"): each on a channel of its own with no terminal, its two outputs kept
 * apart in the order they came, the last `RUN_KEEP_BYTES` of it. One that floods is read at the speed it comes and
 * grows nothing. Whoever watches asks `servers.run.output` with a wait, which answers as soon as there is more.
 */

/** A command asked to end gets this long before it is killed, and as long again before its channel is closed on it. */
export const GRACE_MS = 2_000
/** Rows are pushed whole to every window: a command that prints is told of this often. */
const ROW_EVERY_MS = 500
/** An answer waits this long for the rest of a burst. */
const BURST_MS = 15
const PIECE_MOST = 64 * 1024

/** The last bytes of a command's output, in pieces of one stream each. */
export class Output {
  private pieces: { at: number; err: boolean; buf: Buffer; used: number }[] = []
  /** where what is kept begins, and where the next byte goes */
  start = 0
  end = 0

  constructor(private readonly keep = RUN_KEEP_BYTES) {}

  add(err: boolean, data: Buffer): void {
    for (let from = 0; from < data.length; ) {
      let last = this.pieces[this.pieces.length - 1]
      if (!last || last.err !== err || last.used === PIECE_MOST) this.pieces.push((last = { at: this.end, err, buf: Buffer.allocUnsafe(Math.min(PIECE_MOST, Math.max(512, data.length - from))), used: 0 }))
      if (last.used === last.buf.length) {
        const wider = Buffer.allocUnsafe(Math.min(PIECE_MOST, last.buf.length * 2))
        last.buf.copy(wider, 0, 0, last.used)
        last.buf = wider
      }
      const n = data.copy(last.buf, last.used, from)
      last.used += n
      this.end += n
      from += n
    }
    while (this.pieces.length > 1 && this.end - this.start - this.pieces[0].used >= this.keep) this.start += this.pieces.shift()!.used
  }

  all(): Piece[] {
    return this.pieces.map((p) => ({ at: p.at, err: p.err, bytes: p.buf.subarray(0, p.used) }))
  }
}

/** How many bytes at the end begin a character the rest of which has not come. */
function cutCharacter(bytes: Uint8Array): number {
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const b = bytes[bytes.length - back]
    if ((b & 0xc0) === 0x80) continue
    const needs = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1
    return needs > back ? back : 0
  }
  return 0
}

/** One answer from `after`: whole characters, at most a piece, of both streams or of one. */
export function readOutput(pieces: readonly Piece[], after: number, done: boolean, only?: 'out' | 'err'): { text: string; next: number; dropped: number } {
  const first = pieces[0]?.at ?? 0
  const last = pieces[pieces.length - 1]
  const end = last ? last.at + last.bytes.length : 0
  const from = Math.max(Math.min(after, end), first)
  let next = Math.min(end, from + SERVERS_PIECE_BYTES)
  const cut = (to: number): Uint8Array[] => pieces.flatMap((p) => (p.at + p.bytes.length <= from || p.at >= to || (only && p.err !== (only === 'err')) ? [] : [p.bytes.subarray(Math.max(0, from - p.at), to - p.at)]))
  if (!done || next < end) next -= cutCharacter(Buffer.concat(cut(next).slice(-1)))
  return { text: Buffer.concat(cut(next)).toString('utf8'), next: Math.max(next, from), dropped: Math.max(0, from - after) }
}

/** A command that was to end, and gave no sign that it did: a server that passes no signal on, a program of another user (sudo), one that went off by itself. */
export const MAY_RUN = 'The server did not say it ended, so it may still run there.'

/**
 * On a server that passes no signals on, the command's own shell says which process it is before the command begins, and
 * Stop ends that process and its group with a second command. `$PPID` of a small `sh`, since every login shell can
 * start one and not each has a word for itself.
 */
const PID_LINE = /docket-pid:(\d+)\n/
const PID_MOST = 16 * 1024
export const namesItself = (command: string): string => `sh -c 'echo docket-pid:$PPID >&2'\n${command}`
/** Dropbear gives a command no group of its own: there the shell's children go first, while it can still be told whose they are. */
export const endThere = (pid: number, signal: 'TERM' | 'KILL'): string => `sh -c 'kill -s ${signal} -- -${pid} 2>/dev/null || { pkill -${signal} -P ${pid}; kill -s ${signal} ${pid}; } 2>/dev/null'`

/** Takes that line out of what the command says; what the login's own setup said before it stays. */
export class PidLine {
  pid: number | null = null
  private held: Buffer | null = Buffer.alloc(0)
  constructor(private readonly found: (pid: number) => void) {}
  take(data: Buffer): Buffer {
    if (!this.held) return data
    this.held = Buffer.concat([this.held, data])
    const at = PID_LINE.exec(this.held.toString('latin1'))
    if (!at) return this.held.length > PID_MOST ? this.rest() : Buffer.alloc(0)
    const said = this.rest()
    this.pid = Number(at[1])
    this.found(this.pid)
    return Buffer.concat([said.subarray(0, at.index), said.subarray(at.index + at[0].length)])
  }
  /** What it still holds, of a server that named nothing. */
  rest(): Buffer {
    const all = this.held ?? Buffer.alloc(0)
    this.held = null
    return all
  }
}

interface Going {
  output: Output
  stop: AbortController
  /** why it was ended from here: he or the thread stopped it, or its time ran out */
  cut: 'stopped' | 'late' | null
  /** it was told to end, killed, and never said to have ended: its channel was closed on it, or the line went */
  left?: boolean
  end?(): void
  heard: Set<() => void>
  over: Promise<void>
  toldAt: number
  tell: NodeJS.Timeout | null
}

const seconds = (ms: number): string => (ms % 60_000 === 0 ? `${ms / 60_000} minute${ms === 60_000 ? '' : 's'}` : `${Math.round(ms / 1000)} second${Math.round(ms / 1000) === 1 ? '' : 's'}`)

const UNHEARD = 'The server did not say that it ended, so it may still run there.'

/** One command of a set that waits for its turn. */
interface Queued {
  row: ServerRun
  timeoutMs?: number
}

export class Runs {
  private readonly going = new Map<string, Going>()
  /** the commands of each set that have not begun, in order */
  private readonly queues = new Map<string, Queued[]>()

  constructor(
    private readonly svc: ServiceCtx,
    private readonly store: Store,
    private readonly connections: Connections,
    /** takes an ask of a command that was stopped before he answered off his list */
    private readonly withdraw: (waitId: string, why: ServersError) => void,
    private readonly graceMs = GRACE_MS
  ) {}

  get count(): number {
    return this.going.size
  }

  /** What was running when the last service ended is no longer watched by anyone. */
  recover(): void {
    const runs = this.svc.state().runs
    const queued = (r: ServerRun): boolean => r.state === 'waiting' && r.waitId === null
    if (runs.some((r) => r.state === 'running' || queued(r)))
      this.svc.change({
        runs: runs.map((r) =>
          r.state === 'running' || queued(r) ? { ...r, state: 'failed' as const, error: queued(r) ? 'Servers was restarted before this ran.' : 'Servers was restarted while this ran, so how it ended is not known.', endedAt: this.svc.now() } : r
        )
      })
  }

  row(p: ServersParams<'servers.run'>, by: PartCall['by'], waitId: string | null, set?: string): ServerRun {
    const row: ServerRun = {
      id: this.svc.id('run'),
      ...(set ? { set } : {}),
      serverId: p.serverId,
      command: p.command,
      folder: p.folder ?? null,
      ...(p.lend ? { lends: p.lend } : {}),
      sessionId: by.who === 'agent' ? by.sessionId : (p.sessionId ?? null),
      state: waitId || set ? 'waiting' : 'running',
      waitId,
      exit: null,
      signal: null,
      error: null,
      bytes: 0,
      by,
      startedAt: this.svc.now(),
      endedAt: null
    }
    const runs = [...this.svc.state().runs, row]
    // the oldest ended ones go; one that runs or waits stays whatever its age
    let spare = runs.length - RUNS_KEPT
    const gone = new Set(runs.filter((r) => r.endedAt !== null && spare-- > 0).map((r) => r.id))
    this.svc.change({ runs: runs.filter((r) => !gone.has(r.id)) })
    this.store.dropOutput([...gone])
    return row
  }

  /** Begins it and answers at once: the row says the rest. */
  start(p: ServersParams<'servers.run'>, call: PartCall): ServerRun {
    const waited = call.waitId ? this.svc.state().runs.find((r) => r.waitId === call.waitId) : undefined
    return this.begin(waited ? this.set(waited.id, { state: 'running', startedAt: this.svc.now() }) : this.row(p, call.by, null), p.timeoutMs)
  }

  /** One command on several servers, a few at a time: each has its row, and the rest wait for a place. */
  each(p: ServersParams<'servers.run.each'>, call: PartCall): RunsStarted {
    const ids = [...new Set(p.serverIds)]
    for (const id of ids) if (!this.svc.state().servers.some((s) => s.id === id)) throw new ServersError('not-found', { what: 'such server' })
    const set = this.svc.id('set')
    const rows = ids.map((serverId) => this.row({ serverId, command: p.command, ...(p.folder ? { folder: p.folder } : {}) }, call.by, null, set))
    this.queues.set(set, rows.map((row) => ({ row, timeoutMs: p.timeoutMs })))
    for (let i = 0; i < Math.min(p.atOnce ?? SERVERS_AT_ONCE, rows.length); i++) this.next(set)
    return { set, runs: rows.map((r) => this.get(r.id)) }
  }
  private next(set: string): void {
    const queue = this.queues.get(set)
    const first = queue?.shift()
    if (!queue?.length) this.queues.delete(set)
    if (!first || this.ended) return
    // its server may have been removed since, and its row with it
    if (!this.svc.state().runs.some((r) => r.id === first.row.id)) return this.next(set)
    this.begin(this.set(first.row.id, { state: 'running', startedAt: this.svc.now() }), first.timeoutMs)
  }

  /** Its thread stops waiting, and is woken when it ends (`tell`), with the rest of its set. */
  tell(runId: string): ServerRun {
    const run = this.get(runId)
    const runs = this.svc.state().runs
    const mine = (r: ServerRun): boolean => (run.set ? r.set === run.set : r.id === run.id)
    if (run.sessionId && runs.some((r) => mine(r) && r.endedAt === null)) this.svc.change({ runs: runs.map((r) => (mine(r) ? { ...r, tell: true } : r)) })
    return this.get(runId)
  }

  private begin(row: ServerRun, timeoutMs?: number): ServerRun {
    const going: Going = { output: new Output(), stop: new AbortController(), cut: null, heard: new Set(), over: Promise.resolve(), toldAt: 0, tell: null }
    this.going.set(row.id, going)
    going.over = this.carry(row, going, timeoutMs)
    if (row.set) void going.over.finally(() => this.next(row.set!))
    return row
  }

  /** Until it ended, or `ms` passed. */
  async settled(runId: string, ms: number): Promise<ServerRun> {
    const over = this.going.get(runId)?.over
    if (over) await Promise.race([over, new Promise((r) => setTimeout(r, ms).unref())])
    return this.get(runId)
  }

  async output(p: ServersParams<'servers.run.output'>, signal: AbortSignal): Promise<RunOutput> {
    const run = this.get(p.runId)
    const after = p.after ?? 0
    const going = this.going.get(run.id)
    if (going && p.waitMs && going.output.end <= after) await this.more(going, p.waitMs, signal)
    // read again: it may have ended, and its output gone to the database, while this waited
    const now = this.going.get(run.id)
    const read = readOutput(now ? now.output.all() : this.store.output(run.id), after, !now, p.only)
    return { ...read, run: this.get(run.id) }
  }

  stop(runId: string): ServerRun {
    const run = this.get(runId)
    if (run.state === 'waiting') {
      if (run.waitId) this.withdraw(run.waitId, new ServersError('failed', { what: 'That command', detail: 'it was stopped before it ran' }))
      const queue = run.set ? this.queues.get(run.set) : undefined
      queue?.splice(queue.findIndex((q) => q.row.id === runId) >>> 0, 1)
      return this.set(runId, { state: 'stopped', error: null, endedAt: this.svc.now() })
    }
    this.cut(runId, 'stopped')
    return this.get(runId)
  }

  /** Stops all, for a service that ends. Their outputs are kept. */
  async end(): Promise<void> {
    const all = [...this.going.values()].map((g) => g.over)
    for (const id of this.going.keys()) this.cut(id, 'stopped')
    await Promise.race([Promise.all(all), new Promise((r) => setTimeout(r, this.graceMs * 2 + 2_000).unref())])
    this.ended = true
  }
  /** the database is closed: nothing is written any more */
  private ended = false

  // ── inside ──────────────────────────────────────────────────────────────

  private get(id: string): ServerRun {
    const run = this.svc.state().runs.find((r) => r.id === id)
    if (!run) throw new ServersError('not-found', { what: 'such command' })
    return run
  }
  private set(id: string, patch: Partial<ServerRun>): ServerRun {
    const runs = this.svc.state().runs
    const row = { ...runs.find((r) => r.id === id)!, ...patch }
    this.svc.change({ runs: runs.map((r) => (r.id === id ? row : r)) })
    return row
  }

  private cut(runId: string, why: 'stopped' | 'late'): void {
    const going = this.going.get(runId)
    if (!going || going.cut) return
    going.cut = why
    if (going.end) going.end()
    else going.stop.abort(new ServersError('ended'))
  }

  private more(going: Going, ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(late)
        going.heard.delete(heard)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const heard = (): void => void setTimeout(done, BURST_MS)
      const late = setTimeout(done, ms)
      going.heard.add(heard)
      signal.addEventListener('abort', done, { once: true })
      void going.over.then(done)
    })
  }

  private heard(runId: string, going: Going): void {
    for (const fn of [...going.heard]) (going.heard.delete(fn), fn())
    if (going.tell) return
    const wait = Math.max(0, going.toldAt + ROW_EVERY_MS - Date.now())
    going.tell = setTimeout(() => {
      going.tell = null
      going.toldAt = Date.now()
      if (this.going.has(runId)) this.set(runId, { bytes: going.output.end })
    }, wait)
  }

  private async carry(row: ServerRun, going: Going, timeoutMs?: number): Promise<void> {
    const { svc } = this
    const limit = timeoutMs ? setTimeout(() => this.cut(row.id, 'late'), timeoutMs) : null
    let patch: Partial<ServerRun>
    // no signal reached it, as through Windows' ssh or an old sshd: our end is closed, and it may go on there
    let unheard = false
    try {
      const conn = await this.connections.whole(row.serverId, going.stop.signal)
      let dropped: ServersError | null = null
      const off = conn.onClose((why) => (dropped = why ?? new ServersError('failed', { what: 'The command', detail: 'it was disconnected while it ran' })))
      try {
        const folder = row.folder ?? svc.state().servers.find((s) => s.id === row.serverId)?.startIn ?? null
        const far = folder || !conn.takesSignals || /[\r\n]/.test(row.command) ? await this.connections.facts(conn) : null
        const own = far ? inFolder(far.shell, folder, oneLineForCmd(far.shell, row.command)) : row.command
        let told: 'TERM' | 'KILL' | null = null
        const line = !conn.takesSignals && far!.shell === 'posix' && far!.facts.os !== null ? new PidLine(() => told && tell(told)) : null
        const command = line ? namesItself(own) : own
        const lent = row.lends ? await lendTo(svc, row.serverId, row.lends, row.by, going.stop.signal) : null
        const ch = await conn.exec({ command, signal: going.stop.signal, lend: lent?.agent }).catch((err) => (lent?.done(), Promise.reject(err)))
        // with the command, and not with what it left running
        if (lent) void ch.ended.then(lent.done)
        // it asks nobody anything: a program that reads its input finds the end of it
        ch.stdin.end()
        ch.stdout.on('data', (d: Buffer) => (going.output.add(false, d), this.heard(row.id, going)))
        const complain = (d: Buffer): void => void (d.length && (going.output.add(true, d), this.heard(row.id, going)))
        ch.stderr.on('data', (d: Buffer) => complain(line ? line.take(d) : d))
        const tell = (signal: 'TERM' | 'KILL'): void => {
          told = signal
          if (!line?.pid) return ch.signal(signal)
          void conn.exec({ command: endThere(line.pid, signal) }).then((c) => (c.stdin.end(), c.stdout.resume(), c.stderr.resume()), () => ch.signal(signal))
        }
        const later: NodeJS.Timeout[] = []
        going.end = () => {
          tell('TERM')
          later.push(setTimeout(() => tell('KILL'), this.graceMs), setTimeout(() => ((going.left = true), ch.close()), this.graceMs * 2))
        }
        if (going.cut) going.end()
        const end = await ch.ended
        for (const t of later) clearTimeout(t)
        if (line) complain(line.rest())
        const gone = dropped as ServersError | null
        if (gone && going.cut) going.left = true
        patch = {
          state: end.code === 0 ? 'done' : 'failed',
          exit: end.code,
          signal: end.signal?.slice(0, 20) ?? null,
          error: gone?.words ?? (end.code === null && !end.signal && !going.cut ? 'It ended, and the server did not say how.' : null)
        }
      } finally {
        off()
      }
    } catch (err) {
      patch = { state: 'failed', error: asServersError(err).words }
    }
    if (limit) clearTimeout(limit)
    if (going.cut === 'stopped') patch = { ...patch, state: 'stopped', error: going.left ? MAY_RUN : null }
    if (going.cut === 'late') patch = { ...patch, state: 'failed', error: `It was stopped after ${seconds(timeoutMs!)}, its time limit.${going.left ? ` ${MAY_RUN}` : ''}` }
    if (going.tell) clearTimeout(going.tell)
    if (this.ended) return
    try {
      this.store.keepOutput(row.id, going.output.all())
      this.store.trimOutput(svc.state().runs.filter((r) => r.id !== row.id).map((r) => r.id))
    } catch (err) {
      patch.error ??= `Its output could not be kept: ${(err as Error).message}`.slice(0, 500)
    }
    this.going.delete(row.id)
    // the server, and its commands with it, may have been removed while this ran
    if (!svc.state().runs.some((r) => r.id === row.id)) return this.store.dropOutput([row.id])
    this.set(row.id, { ...patch, bytes: going.output.end, endedAt: svc.now() })
    if (patch.state === 'failed') svc.note({ by: row.by, act: 'servers.run', serverId: row.serverId, what: row.command, outcome: 'failed', why: patch.error ?? (patch.signal ? `Ended by ${patch.signal}` : `Exit ${patch.exit}`) })
  }
}
