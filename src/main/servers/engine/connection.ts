import type { Duplex } from 'node:stream'
import type { BaseAgent, Client, ClientChannel, SFTPWrapper } from 'ssh2'
import type { ServerFacts } from '@shared/contract-servers'
import { ServersError } from '@shared/servers/words'
import type { FileSession, ServerChannel, ServerConnection } from '../parts'
import { askAtOnce } from './pty'
import { ping } from './ssh'

/**
 * One server's connection as every part uses it: sessions, SFTP and forwards as channels on one SSH connection, with a
 * keepalive of its own that measures the round trip. A server gives a connection only so many sessions (sshd's
 * `MaxSessions` is 10 as shipped): past that a further SSH connection is opened to the same server by itself, up to
 * `WIRES_MOST`, and closes when nothing is on it. They stand and fall together: one that drops ends them all.
 *
 * Bytes in bulk (a transfer) have one more connection of their own, since a keystroke on the same one would wait behind
 * megabytes. That one falls alone: the transfer goes on over the next, and no terminal ends.
 *
 * SFTP is one session a wire, shared by all that use it, for each open one takes a place a command could have. Whoever
 * uses it holds a share and gives it back; with no share out it closes in a few minutes, or at once when its place is
 * wanted. A large upload over a long line has a few more on the bulk wire, which close with their last share. So however
 * many copies there are, and whatever becomes of them, there are never more than these.
 *
 * A session with a lent key has one of its own too. A server that asks for the agent does not say for which session, so
 * on a shared connection a key lent to one would answer for all of them, and for as long as any lives.
 */

export const KEEPALIVE_MS = 15_000
export const KEEPALIVE_MISSES = 3
const WIRES_MOST = 4
const SPARE_WIRE_MS = 60_000
const BULK_AGAIN_MS = 5 * 60_000
/** How long an SFTP session stands with nobody using it: the next file is a round trip away meanwhile. */
const FILES_IDLE_MS = 3 * 60_000
/** How long a closed channel may still say how its command ended. */
const CLOSE_MS = 250
/** After a sleep the first answer is wanted sooner than three quiet keepalives. */
const AFTER_SLEEP_MS = 5_000
/** How often the clock is looked at: timers stand still while the computer sleeps, so a keepalive's own would find out late. */
const LOOK_MS = 2_000

/** What reads a command on the far side: which words change folder, and what quotes a path. */
export type FarShell = 'posix' | 'cmd' | 'powershell'
export interface FarFacts {
  facts: ServerFacts
  shell: FarShell
}

/** One of the sessions a server allows, and what has it. */
interface Place {
  kind: 'command' | 'terminal' | 'file session'
  since: number
}
interface Wire {
  client: Client
  places: Set<Place>
  /** the server refused a further session on it: not asked again until one ends */
  full: boolean
  /** what it is kept for; one that is not `shared` falls alone */
  for: 'shared' | 'bulk' | 'lent'
  /** keepalives with no answer, of one that falls alone */
  missed: number
  spare?: NodeJS.Timeout
}

/** An SFTP session and how many use it now. */
interface Files {
  opening: Promise<SFTPWrapper>
  shares: number
  /** once it is open */
  on?: { wire: Wire; raw: SFTPWrapper }
  idle?: NodeJS.Timeout
  /** closes it; done once its place is free */
  end(): Promise<void>
}

/** What ssh2 keeps of a channel and does not name in its types; the package is pinned. */
type InnerChannel = ClientChannel & { _exit: { code?: number | null; signal?: string }; outgoing: { id: number; state: string }; _client: { _protocol: { signal(id: number, name: string): void } } }

export interface ConnectionNeeds {
  serverId: string
  /** the server's name, for the words of an error */
  on: string
  /** signs in once more, for a further wire; `lent` answers for keys to the session on it */
  again(lent?: BaseAgent): Promise<Client>
  onLatency(ms: number): void
  keepaliveMs?: number
  filesIdleMs?: number
}

/** The server's own rule, not the far end's: SSH_OPEN_ADMINISTRATIVELY_PROHIBITED. */
const refusedForward = (err: Error): boolean => (err as { reason?: unknown }).reason === 1 || /administratively prohibited/i.test(err.message)
/** ssh2's word for a session the server would not open: too many, or none allowed. */
const refusedSession = (err: unknown): boolean => /Channel open failure/i.test((err as Error)?.message ?? '')

/** ssh2 leaves the session of a server that has no SFTP open and does not hand it over: it is closed here, and its place free, before the refusal is told. */
const openSftp = (client: Client): Promise<SFTPWrapper> =>
  new Promise((resolve, reject) => {
    const channels = (): Record<string, SFTPWrapper | undefined> => (client as unknown as { _chanMgr: { _channels: Record<string, SFTPWrapper> } })._chanMgr._channels
    const before = new Set(Object.keys(channels()))
    client.sftp((err, sftp) => {
      if (!err) return resolve(sftp)
      const left = channels()[id!]
      if (typeof left !== 'object') return reject(err)
      left.once('close', () => reject(err)).end()
      setTimeout(() => reject(err), CLOSE_MS * 4).unref()
    })
    const id = Object.keys(channels()).find((k) => !before.has(k))
  })
/** Nobody has a share of it, and it was asked nothing that it has not answered. */
const free = (f: Files): boolean => f.shares === 0 && !Object.keys((f.on?.raw as unknown as { _requests?: object } | undefined)?._requests ?? {}).length
const NO_ROOM = 'the server allows no more at once'

export class Connection implements ServerConnection {
  readonly serverId: string
  /** sessions and forwards open now, or being opened */
  private carried = 0
  lastUse = Date.now()
  /** what the server is, read once (facts.ts) */
  about: Promise<FarFacts> | null = null
  private readonly wires: Wire[]
  private growing: Promise<void> | null = null
  private growingBulk: Promise<Wire> | null = null
  /** the server gave no second connection: bulk goes over the shared one until this passes */
  private noBulkUntil = 0
  /** the SFTP sessions, by what they are for */
  private readonly files = new Map<string, Files>()
  private readonly listeners = new Set<(why: ServersError | null) => void>()
  private readonly endings = new Set<() => void>()
  private over: { why: ServersError | null } | null = null
  private readonly beat: NodeJS.Timeout
  private missed = 0

  constructor(
    client: Client,
    private readonly needs: ConnectionNeeds
  ) {
    this.serverId = needs.serverId
    this.wires = [this.take(client)]
    const every = needs.keepaliveMs ?? KEEPALIVE_MS
    let last = Date.now()
    let due = last + every
    this.beat = setInterval(() => {
      const now = Date.now()
      const slept = now - last > every
      last = now
      if (!slept && now < due) return
      due = now + every
      if (this.missed >= KEEPALIVE_MISSES) return this.drop()
      if (slept) {
        const late = setTimeout(() => this.drop(), AFTER_SLEEP_MS)
        void this.measure().finally(() => clearTimeout(late))
      } else void this.measure()
    }, Math.min(LOOK_MS, every / 2))
    this.beat.unref()
    void this.measure()
  }

  get ended(): boolean {
    return this.over !== null
  }
  /** Whether all of a command there is told of a signal: OpenSSH does so since 7.9, Dropbear tells its shell alone, and whoever else is not known to. */
  get takesSignals(): boolean {
    const software = (this.wires[0].client as unknown as { _remoteVer?: string })._remoteVer ?? ''
    const [, major, minor] = /^OpenSSH_(\d+)\.(\d+)/.exec(software) ?? []
    return Number(major) * 100 + Number(minor) >= 709
  }
  /** Whether anything runs on it now. An SFTP session stands a while for the next file, so it counts only while it is used. */
  get busy(): boolean {
    return this.carried > 0 || [...this.files.values()].some((f) => !free(f))
  }

  /** One round trip, told to whoever shows it; null when the connection ended first. */
  async measure(): Promise<number | null> {
    this.missed++
    for (const w of this.wires) {
      if (w.for === 'shared') continue
      if (w.missed >= KEEPALIVE_MISSES) w.client.destroy()
      else void (w.missed++, ping(w.client).then(() => (w.missed = 0), () => {}))
    }
    try {
      const all = await Promise.all(this.wires.filter((w) => w.for === 'shared').map((w) => ping(w.client)))
      this.missed = 0
      const ms = Math.max(0, Math.round(all[0]))
      if (!this.over) this.needs.onLatency(ms)
      return ms
    } catch {
      return null
    }
  }

  // ── what runs over it ───────────────────────────────────────────────────

  async exec(o: Parameters<ServerConnection['exec']>[0]): Promise<ServerChannel> {
    o.signal?.throwIfAborted()
    const open = (client: Client): Promise<ClientChannel> =>
      new Promise((resolve, reject) => {
        const back = (err: Error | undefined, ch: ClientChannel): void => (err ? reject(err) : resolve(ch))
        const pty = o.pty && { cols: o.pty.cols, rows: o.pty.rows, width: 0, height: 0, term: 'xterm-256color' }
        const more = { ...(o.env ? { env: o.env } : {}), ...(o.lend ? { agentForward: true } : {}) }
        if (o.command === undefined) client.shell(pty ?? false, more as never, back)
        else client.exec(o.command, { ...(pty ? { pty } : {}), ...more } as never, back)
      })
    const kind = o.pty || o.command === undefined ? 'terminal' : 'command'
    const { wire, place, channel } = await (o.lend ? this.lent(open, o.lend, kind) : this.counted(open, kind, o.bulk))
    const held = this.hold(wire, place, channel)
    if (o.signal?.aborted) {
      held.close()
      o.signal.throwIfAborted()
    }
    const stop = (): void => held.close()
    o.signal?.addEventListener('abort', stop, { once: true })
    void held.ended.then(() => o.signal?.removeEventListener('abort', stop))
    return held
  }

  /** A share of an SFTP session, opened by its first use: the shared wire's, or with `bulk` the `nth` of the bulk wire. */
  async sftp({ bulk = false, nth = 0 }: { bulk?: boolean; nth?: number } = {}): Promise<FileSession> {
    this.lastUse = Date.now()
    // a server that gives no connection for bytes in bulk has them on the shared wire, in the session that is there
    const key = bulk && (nth || this.files.has('bulk 0') || (await this.bulkWire())) ? `bulk ${nth}` : 'shared'
    let files = this.files.get(key)
    if (!files) this.files.set(key, (files = this.openFiles(key, bulk)))
    files.shares++
    clearTimeout(files.idle)
    const raw = await files.opening
    let out = true
    return {
      raw,
      done: () => {
        if (!out) return
        out = false
        this.lastUse = Date.now()
        if (--files.shares) return
        if (nth) return void files.end()
        files.idle = setTimeout(() => void files.end(), this.needs.filesIdleMs ?? FILES_IDLE_MS)
        files.idle.unref()
      }
    }
  }
  private openFiles(key: string, bulk: boolean): Files {
    const forget = (): void => {
      clearTimeout(files.idle)
      if (this.files.get(key) === files) this.files.delete(key)
    }
    let ending: Promise<void> | undefined
    const files: Files = {
      shares: 0,
      opening: this.session(openSftp, 'file session', bulk).then(
        ({ wire, place, channel }) => {
          files.on = { wire, raw: channel }
          channel.once('close', () => {
            forget()
            // nobody used it for as long as it stood, so its end is no use of the connection either
            const { lastUse } = this
            this.leave(wire, place)
            this.lastUse = lastUse
          })
          channel.on('error', () => void files.end())
          return channel
        },
        (err) => {
          forget()
          // refused at the door is no word of whether it has SFTP
          throw err instanceof ServersError && (err.code !== 'failed' || err.words.includes(NO_ROOM)) ? err : new ServersError('no-sftp', { on: this.needs.on })
        }
      ),
      end: () =>
        (ending ??= new Promise((resolve) => {
          forget()
          const { raw } = files.on!
          raw.once('close', () => resolve())
          raw.end()
          // one that never answers is not waited for
          setTimeout(resolve, CLOSE_MS * 4).unref()
        }))
    }
    return files
  }

  readyBulk(): void {
    void this.bulkWire().then((wire) => wire && !wire.places.size && this.spare(wire), () => {})
  }

  async dial(host: string, port: number, signal?: AbortSignal): Promise<Duplex> {
    signal?.throwIfAborted()
    if (this.over) throw this.why()
    this.lastUse = Date.now()
    const [wire] = this.wires
    this.carried++
    const channel = await new Promise<ClientChannel>((resolve, reject) =>
      wire.client.forwardOut('127.0.0.1', 0, host.replace(/^\[(.*)\]$/, '$1'), port, (err, ch) =>
        err ? reject(this.over ? this.why() : refusedForward(err) ? new ServersError('refused', {}, `${this.needs.on} lets no connection through this login (AllowTcpForwarding in its sshd_config).`) : new ServersError('unreachable', { on: `${host}:${port}`, detail: err.message.replace(/^\(SSH\) Channel open failure: /, '') })) : resolve(ch)
      )
    ).catch((err) => {
      this.carried--
      throw err
    })
    let on = true
    const gone = (): void => {
      if (!on) return
      on = false
      this.carried--
      this.lastUse = Date.now()
      this.endings.delete(drop)
    }
    const drop = (): void => {
      gone()
      channel.emit('close')
    }
    this.endings.add(drop)
    channel.once('close', gone).on('error', () => {})
    if (signal?.aborted) {
      gone()
      channel.destroy()
      signal.throwIfAborted()
    }
    return channel
  }

  onClose(fn: (why: ServersError | null) => void): () => void {
    if (this.over) {
      const { why } = this.over
      queueMicrotask(() => fn(why))
      return () => {}
    }
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** Ends it and all it carries. `why` null: somebody asked for it. */
  end(why: ServersError | null): void {
    if (this.over) return
    this.over = { why }
    clearInterval(this.beat)
    // whoever carries something on it hears why before its channels end
    for (const fn of [...this.listeners]) fn(why)
    this.listeners.clear()
    for (const fn of [...this.endings]) fn()
    this.endings.clear()
    for (const w of this.wires) {
      clearTimeout(w.spare)
      w.client.end()
      setTimeout(() => w.client.destroy(), 1_000).unref()
    }
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private why(): ServersError {
    return this.over?.why ?? new ServersError('ended')
  }
  private drop(): void {
    this.end(new ServersError('dropped', { on: this.needs.on }))
    for (const w of this.wires) w.client.destroy()
  }

  private take(client: Client, use: Wire['for'] = 'shared'): Wire {
    askAtOnce(client)
    const wire: Wire = { client, places: new Set(), full: false, for: use, missed: 0 }
    client.once('close', () => {
      const at = this.wires.indexOf(wire)
      if (at < 0) return
      if (use !== 'shared') this.wires.splice(at, 1)
      else this.drop()
    })
    return wire
  }

  /** A session that keeps the connection from closing for want of use, from before it is open. */
  private async counted<T>(open: (client: Client) => Promise<T>, kind: Place['kind'], bulk = false): Promise<{ wire: Wire; place: Place; channel: T }> {
    this.carried++
    try {
      return await this.session(open, kind, bulk)
    } catch (err) {
      this.carried--
      throw err
    }
  }

  /** An SFTP session nobody uses, on one of these wires. */
  private freeFiles(on: (w: Wire) => boolean): Files | undefined {
    return [...this.files.values()].find((f) => free(f) && f.on && on(f.on.wire))
  }

  /** Opens a session on the first wire that has room. When none has, an SFTP session nobody uses gives up its place, and then a further wire is made. */
  private async session<T>(open: (client: Client) => Promise<T>, kind: Place['kind'], bulk = false): Promise<{ wire: Wire; place: Place; channel: T }> {
    this.lastUse = Date.now()
    for (;;) {
      if (this.over) throw this.why()
      const wire = (bulk ? await this.bulkWire() : undefined) ?? this.wires.find((w) => !w.full && w.for === 'shared')
      if (!wire) {
        await (this.freeFiles((w) => w.for === 'shared')?.end() ?? this.grow())
        continue
      }
      const first = wire.places.size === 0
      const place: Place = { kind, since: Date.now() }
      wire.places.add(place)
      clearTimeout(wire.spare)
      try {
        return { wire, place, channel: await open(wire.client) }
      } catch (err) {
        this.leave(wire, place, false)
        if (this.over) throw this.why()
        // the line went while it was opened: ssh2 says that of a channel in the words of a refusal, before it says it closed
        if ((wire.client as unknown as { _sock?: { destroyed?: boolean; writable?: boolean } })._sock?.writable !== true || !this.wires.includes(wire)) throw new ServersError('dropped', { on: this.needs.on })
        // the first session of a wire refused is no matter of how many
        if (!refusedSession(err) || first) throw new ServersError('failed', { what: `A session on ${this.needs.on}`, detail: (err as Error).message.replace(/^\(SSH\) /, '') })
        wire.full = wire.places.size > 0
      }
    }
  }

  /** One session on a connection made for it, whose agent answers it and goes with it. */
  private async lent(open: (client: Client) => Promise<ClientChannel>, agent: BaseAgent, kind: Place['kind']): Promise<{ wire: Wire; place: Place; channel: ClientChannel }> {
    this.carried++
    const place: Place = { kind, since: Date.now() }
    this.lastUse = Date.now()
    let wire: Wire | null = null
    try {
      const client = await this.needs.again(agent)
      wire = this.take(client, 'lent')
      if (this.over) throw this.why()
      this.wires.push(wire)
      wire.places.add(place)
      return { wire, place, channel: await open(client) }
    } catch (err) {
      this.carried--
      if (wire?.places.size) this.leave(wire, place)
      else wire?.client.destroy()
      if (err instanceof ServersError) throw err
      const why = (err as Error).message.replace(/^\(SSH\) /, '')
      throw /agent forwarding/i.test(why) ? new ServersError('failed', {}, `${this.needs.on} takes no lent key: its SSH server does not allow agent forwarding. Link the two for good instead.`) : new ServersError('failed', { what: `A session on ${this.needs.on}`, detail: why })
    }
  }

  private leave(wire: Wire, place: Place, roomier = true): void {
    wire.places.delete(place)
    this.lastUse = Date.now()
    if (wire.for === 'lent') {
      const at = this.wires.indexOf(wire)
      if (at >= 0) this.wires.splice(at, 1)
      wire.client.end()
      setTimeout(() => wire.client.destroy(), 1_000).unref()
      return
    }
    if (roomier) wire.full = false
    if (wire.places.size > 0 || wire === this.wires[0] || this.over) return
    this.spare(wire)
  }
  /** Nothing uses it: it closes in a while. */
  private spare(wire: Wire): void {
    clearTimeout(wire.spare)
    wire.spare = setTimeout(() => {
      const at = this.wires.indexOf(wire)
      if (at >= 0) this.wires.splice(at, 1)
      wire.client.end()
    }, SPARE_WIRE_MS)
    wire.spare.unref()
  }

  /** The connection for bytes in bulk, made at its first use; undefined where the server gives none, or no more on it. */
  private async bulkWire(): Promise<Wire | undefined> {
    const have = this.wires.find((w) => w.for === 'bulk')
    if (have) return have.full ? undefined : have
    if (Date.now() < this.noBulkUntil) return undefined
    this.growingBulk ??= this.needs
      .again()
      .then((client) => {
        const wire = this.take(client, 'bulk')
        if (this.over) client.destroy()
        else this.wires.push(wire)
        return wire
      })
      .finally(() => (this.growingBulk = null))
    try {
      const wire = await this.growingBulk
      if (this.over) throw this.why()
      return wire
    } catch {
      if (this.over) throw this.why()
      this.noBulkUntil = Date.now() + BULK_AGAIN_MS
      return undefined
    }
  }

  private grow(): Promise<void> {
    return (this.growing ??= (async () => {
      const full = new ServersError('failed', { what: `A session on ${this.needs.on}`, detail: `${NO_ROOM}: ${this.holding()}` })
      if (this.wires.filter((w) => w.for === 'shared').length >= WIRES_MOST) throw full
      const client = await this.needs.again().catch(() => {
        throw full
      })
      if (this.over) {
        client.destroy()
        throw this.why()
      }
      this.wires.push(this.take(client))
    })().finally(() => (this.growing = null)))
  }

  /** What has the places of the shared wires: "36 commands and 4 terminals hold every place, the oldest for 5 h". */
  private holding(): string {
    const places = this.wires.filter((w) => w.for === 'shared').flatMap((w) => [...w.places])
    const count = new Map<string, number>()
    for (const p of places) count.set(p.kind, (count.get(p.kind) ?? 0) + 1)
    const said = [...count].sort(([, a], [, b]) => b - a).map(([kind, n]) => `${n} ${kind}${n > 1 ? 's' : ''}`)
    const minutes = Math.floor((Date.now() - Math.min(...places.map((p) => p.since))) / 60_000)
    const oldest = minutes < 1 ? '' : `, the oldest for ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`}`
    return `${said.join(', ').replace(/, ([^,]*)$/, ' and $1')} hold every place${oldest}`
  }

  private hold(wire: Wire, place: Place, opened: ClientChannel): ServerChannel {
    const channel = opened as InnerChannel
    const exitOf = (code: number | null | undefined, signal?: string): { code: number | null; signal: string | null } => ({ code: code ?? null, signal: signal ? String(signal).replace(/^SIG/, '') : null })
    // a command over at once is said to have ended in the packet that opened its channel, before anyone could listen
    let exit = exitOf(channel._exit.code, channel._exit.signal)
    let over = false
    let done: (e: typeof exit) => void
    const ended = new Promise<typeof exit>((resolve) => (done = resolve))
    const finish = (): void => {
      if (over) return
      over = true
      this.carried--
      this.endings.delete(finish)
      this.leave(wire, place)
      done(exit)
    }
    this.endings.add(finish)
    channel.on('exit', (code: number | null, signal?: string) => (exit = exitOf(code, signal)))
    channel.once('close', finish)
    channel.on('error', () => {})
    channel.stderr.on('error', () => {})
    return {
      stdin: channel,
      stdout: channel,
      stderr: channel.stderr,
      resize: (cols, rows) => {
        if (!over) channel.setWindow(rows, cols, 0, 0)
      },
      signal: (name) => {
        if (over || channel.outgoing.state === 'closing' || channel.outgoing.state === 'closed') return
        // ssh2's own `signal` says nothing once the input has ended, as a command's has from the start
        channel._client._protocol.signal(channel.outgoing.id, name)
      },
      ended,
      close: () => {
        if (over) return
        channel.close()
        // what is still unread keeps ssh2 from saying it closed: whoever ended it reads no more
        channel.resume()
        channel.stderr.resume()
        // sshd answers a close only once the command has gone, which one that takes no signal may not do for hours
        setTimeout(finish, CLOSE_MS).unref()
      }
    }
  }
}
