import { TERMINAL_SCROLLBACK, type ServerActor, type ServersParams, type ServerTerminal, type StreamOpenAnswer, type TerminalDriver, type TerminalText } from '@shared/contract-servers'
import { joined, Turns } from '@shared/servers/turns'
import { STREAM_TICKET_MS, type StreamEnd } from '@shared/servers/wire'
import { ServersError } from '@shared/servers/words'
import { insideOf } from '../engine/inside'
import { lendTo } from '../pairs/lend'
import type { ServerChannel, ServerConnection, ServiceCtx } from '../parts'
import { KeptScreen } from './screen'
import { endTmux, startCommand } from './shell'
import { Viewer } from './viewer'

/** The SSH channel waits while the kept screen has this much to take in, and goes on at the second. */
const PAUSE_AT = 128 * 1024
const RESUME_AT = 32 * 1024
/** A window whose link dropped keeps the keyboard this long, so an agent does not type into the gap. */
export const DRIVER_GRACE_MS = 10_000
/** What is typed while a tmux session is joined again waits this long for it, as a window's own keys do (serverStream.ts). */
const TYPED_MS = 5_000
const TYPED_MOST = 64 * 1024
/** Open at once, on every server together. */
export const TERMINALS_MAX = 200
/** A shell's folder is told this often at most. */
const MOVED_MS = 250
/** Of one thread, so none can leave him without one. */
export const TERMINALS_THREAD_MAX = 20
/** Ended ones kept to be read, until he closes them. */
const ENDED_KEPT = 50
/** After a shell's end: what it still had to say, and why its connection closed. */
const LAST_WORDS_MS = 2_000

interface Live {
  screen: KeptScreen
  /** null while a tmux terminal has no connection */
  channel: ServerChannel | null
  joining: Promise<void> | null
  /** a session is being joined again and has said nothing: until it does, the far terminal would show what is typed, and take Ctrl+C */
  mute: boolean
  /** what he typed while there was no channel, or a mute one */
  typed: { at: number; bytes: Uint8Array }[]
  viewers: Map<string, Viewer>
  /** windows that hold a ticket and have not come yet */
  coming: Map<string, NodeJS.Timeout>
  /** counts down to the keyboard's release, after its window went */
  grace: NodeJS.Timeout | null
  /** a tmux session's connection is being asked for, again and again, while someone looks at it */
  again: AbortController | null
}

/** One that waits for the screen to take more is never heard to close, and holds all it had, until it is let run dry. */
const hangUp = (channel: ServerChannel): void => {
  channel.close()
  channel.stdout.resume()
}
const notHere = (): ServersError => new ServersError('not-found', { what: 'such terminal' })

/**
 * Every terminal of this service (docs/agents/servers.md "4. Terminal stream"): a shell on the server's one
 * connection, its screen kept here, any number of windows on it, and one driver. A row outlives its windows, and a
 * window that comes back is shown the same screen.
 */
export class Terminals {
  private readonly live = new Map<string, Live>()
  private readonly turns = new Turns()
  /** where shells say they stand, while it is told no more often than `MOVED_MS` */
  private readonly moving = new Map<string, string>()
  /** the words of those that ended */
  private readonly last = new Map<string, TerminalText>()
  private stopped = false

  constructor(private readonly svc: ServiceCtx) {
    svc.db.exec('CREATE TABLE IF NOT EXISTS terminals (id TEXT PRIMARY KEY, row TEXT NOT NULL) STRICT')
    const rows = (svc.db.prepare('SELECT row FROM terminals ORDER BY rowid').all() as { row: string }[]).map((r) => JSON.parse(r.row) as ServerTerminal)
    if (!rows.length) return
    // a shell ends with the service that held it; one inside tmux goes on without it
    const now = rows.map((t): ServerTerminal => ({
      ...t,
      driver: t.openedBy.who === 'agent' ? { who: 'agent', sessionId: t.openedBy.sessionId } : null,
      viewers: 0,
      ...(t.state === 'open' && !t.tmux ? { state: 'ended' as const, driver: null, ended: { code: null, signal: null, why: 'Servers restarted.', at: svc.now() } } : {})
    }))
    svc.change({ terminals: now })
    for (const t of now) this.save(t)
  }

  async open(p: ServersParams<'servers.terminal.open'>, by: ServerActor, signal: AbortSignal): Promise<ServerTerminal> {
    const server = this.svc.state().servers.find((s) => s.id === p.serverId)
    if (!server) throw new ServersError('not-found', { what: 'such server' })
    if (this.svc.state().terminals.filter((t) => t.state === 'open').length >= TERMINALS_MAX) throw new ServersError('failed', { what: 'Opening a terminal', detail: `${TERMINALS_MAX} are open; close some first` })
    if (by.who === 'agent' && this.svc.state().terminals.filter((t) => t.state === 'open' && t.sessionId === by.sessionId).length >= TERMINALS_THREAD_MAX) throw new ServersError('failed', { what: 'Opening a terminal', detail: `${TERMINALS_THREAD_MAX} of this thread are open; close some first` })
    const row: ServerTerminal = {
      id: this.svc.id('terminal'),
      serverId: server.id,
      title: p.title ?? server.name,
      sessionId: by.who === 'agent' ? by.sessionId : (p.sessionId ?? null),
      cols: p.cols,
      rows: p.rows,
      driver: by.who === 'agent' ? { who: 'agent', sessionId: by.sessionId } : null,
      viewers: 0,
      state: 'open',
      ended: null,
      tmux: false,
      ...(p.lend ? { lends: p.lend } : {}),
      openedBy: by,
      openedAt: this.svc.now()
    }
    const conn = await this.svc.connect(server.id, signal)
    const folder = p.folder ?? server.startIn
    // a first connection is still reading what the server is: Windows takes no folder, and tmux may have come or gone since
    const known = this.svc.state().servers.find((s) => s.id === server.id)?.facts ?? null
    const facts = p.tmux || (folder && !known) ? await insideOf(this.svc).connections.facts(conn as never).then((f) => f.facts, () => known) : known
    // a session of tmux outlives its connection, and a lent key may not
    row.tmux = !!p.tmux && !p.lend && facts?.tmux === true
    // without the call's signal: the shell outlives the call that opened it
    const lent = p.lend ? await lendTo(this.svc, server.id, p.lend, by, signal) : null
    const channel = await conn.exec({ command: startCommand({ ...server, facts }, row, false, folder), pty: { cols: row.cols, rows: row.rows }, lend: lent?.agent }).catch((err) => (lent?.done(), Promise.reject(err)))
    if (lent) void channel.ended.then(lent.done)
    if (this.stopped || signal.aborted) {
      channel.close()
      throw new ServersError('service-away')
    }
    const live = this.make(row)
    this.svc.change({ terminals: [...this.svc.state().terminals, row] })
    this.save(row)
    this.hold(row.id, live, channel, conn)
    return row
  }

  attach(id: string, drive: boolean): StreamOpenAnswer {
    const t = this.openRow(id)
    const live = this.liveOf(t)
    const grant = this.svc.grant('terminal', (stream) => this.watch(id, live, stream))
    const mine = drive && this.free(live, t.driver)
    if (mine) {
      this.stopGrace(live)
      // one that never comes holds nothing
      const timer = setTimeout(() => {
        live.coming.delete(grant.stream)
        this.letGo(id, live, grant.stream)
      }, STREAM_TICKET_MS + 1_000)
      timer.unref()
      live.coming.set(grant.stream, timer)
      this.drives(id, live, { who: 'owner', stream: grant.stream })
    }
    if (!live.channel) this.rejoin(id, live)
    return { ...grant, drive: mine, on: null }
  }

  drive(id: string, stream: string, take: boolean, by: ServerActor): ServerTerminal {
    const t = this.openRow(id)
    const live = this.liveOf(t)
    if (by.who === 'agent') throw new ServersError('his-press', { what: 'take over a terminal' })
    if (!live.viewers.has(stream)) throw new ServersError('not-found', { what: 'such viewer' })
    // Hand back is the driver's to press: another window's late one takes the keyboard from nobody
    if (!take && !(t.driver?.who === 'owner' && t.driver.stream === stream)) return t
    this.stopGrace(live)
    const back: TerminalDriver | null = t.openedBy.who === 'agent' ? { who: 'agent', sessionId: t.openedBy.sessionId } : null
    return this.drives(id, live, take ? { who: 'owner', stream } : back)
  }

  rename(id: string, title: string): ServerTerminal {
    this.openRow(id)
    const t = this.put(id, { title })!
    this.save(t)
    return t
  }

  async text(id: string, lines: number): Promise<TerminalText> {
    const t = this.row(id)
    if (!t) throw notHere()
    const live = this.live.get(id)
    if (!live) {
      const last = this.last.get(id)
      if (!last) return { text: '', cols: t.cols, rows: t.rows, cursor: { x: 0, y: 0 }, seq: 0, driver: null }
      return { ...last, text: last.text.split('\n').slice(-(t.rows + lines)).join('\n') }
    }
    // what the server already sent is part of the answer
    await live.screen.settled()
    return { ...live.screen.text(lines), seq: live.screen.seq, driver: this.row(id)?.driver ?? null }
  }

  async type(id: string, text: string, by: ServerActor): Promise<null> {
    const t = this.openRow(id)
    if (t.driver && (by.who === 'agent' ? !(t.driver.who === 'agent' && t.driver.sessionId === by.sessionId) : t.driver.who === 'agent')) throw new ServersError('someone-drives')
    const live = this.liveOf(t)
    if (!live.channel) {
      await this.join(id, live, this.svc.connect(t.serverId))
      // he may have taken it over while it was joined
      return this.type(id, text, by)
    }
    this.typed(live, Buffer.from(text))
    return null
  }

  close(id: string): null {
    const t = this.row(id)
    const live = this.live.get(id)
    if (t?.state === 'open' && live) {
      const { channel } = live
      this.end(id, live, { code: null, error: null, words: null })
      // a session of tmux goes on when its window closes: closing the terminal ends it
      if (t.tmux) void this.endTmux(t).finally(() => channel && hangUp(channel))
      else if (channel) hangUp(channel)
    } else if (t?.state === 'open' && t.tmux) void this.endTmux(t)
    this.last.delete(id)
    this.svc.db.prepare('DELETE FROM terminals WHERE id = ?').run(id)
    this.svc.change({ terminals: this.svc.state().terminals.filter((x) => x.id !== id) })
    return null
  }

  stop(): void {
    this.stopped = true
    for (const [id, live] of this.live) {
      this.drop(id, live)
      for (const v of live.viewers.values()) v.finish({ code: null, error: 'service-away', words: null })
      if (live.channel) hangUp(live.channel)
    }
  }

  // ── inside ────────────────────────────────────────────────────────────

  private row(id: string): ServerTerminal | undefined {
    return this.svc.state().terminals.find((t) => t.id === id)
  }
  private openRow(id: string): ServerTerminal {
    const t = this.row(id)
    if (!t) throw notHere()
    if (t.state === 'ended') throw new ServersError('ended')
    return t
  }
  /** Null when its row went with its server, a moment before its connection ends. */
  private put(id: string, patch: Partial<ServerTerminal>): ServerTerminal | null {
    let now: ServerTerminal | null = null
    const terminals = this.svc.state().terminals.map((t) => (t.id === id ? (now = { ...t, ...patch }) : t))
    if (now) this.svc.change({ terminals })
    return now
  }
  private save(t: ServerTerminal): void {
    this.svc.db.prepare('INSERT INTO terminals (id, row) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET row = excluded.row').run(t.id, JSON.stringify(t))
  }

  private make(t: ServerTerminal, from = 0): Live {
    const live: Live = {
      channel: null, joining: null, mute: false, typed: [], viewers: new Map(), coming: new Map(), grace: null, again: null,
      screen: new KeptScreen({
        cols: t.cols,
        rows: t.rows,
        from,
        turns: this.turns,
        answer: (data) => void live.channel?.stdin.write(data),
        taken: (waiting) => {
          if (waiting < RESUME_AT) live.channel?.stdout.resume()
        },
        moved: (folder) => {
          // every window hears of it, and a server may say a new one a thousand times a second
          const wait = this.moving.get(t.id)
          this.moving.set(t.id, folder)
          if (wait !== undefined) return
          const say = (): void => {
            const to = this.moving.get(t.id)
            const now = this.row(t.id)
            if (to === undefined || this.stopped || this.live.get(t.id) !== live || !now || now.folder === to) return void this.moving.delete(t.id)
            this.put(t.id, { folder: to })
            setTimeout(say, MOVED_MS).unref()
          }
          say()
        }
      })
    }
    this.live.set(t.id, live)
    return live
  }
  /** One of before a restart, inside tmux, has nothing here until someone looks. */
  private liveOf(t: ServerTerminal): Live {
    // its count goes on past any it had, so a window that saw it before takes the new screen for a new one
    return this.live.get(t.id) ?? this.make(t, this.svc.now() * 1_000)
  }

  /** From here the shell's bytes go to the screen and to every window on it, at once and in order. */
  private hold(id: string, live: Live, channel: ServerChannel, conn: ServerConnection): void {
    live.channel = channel
    let why: ServersError | null | undefined
    const off = conn.onClose((w) => (why = w))
    const came: Uint8Array[] = []
    let size = 0
    const pass = (): void => {
      const bytes = joined(came.splice(0), size)
      size = 0
      if (live.channel !== channel) return
      live.screen.take(bytes)
      for (const v of live.viewers.values()) v.output(bytes)
    }
    // a shell that prints fast sends hundreds of tiny pieces in one read of the socket: they go on as one, at its end
    const heard = (chunk: Buffer | string): void => {
      if (live.channel !== channel) return
      if (live.mute) {
        live.mute = false
        for (const { at, bytes } of live.typed.splice(0)) if (Date.now() - at < TYPED_MS) channel.stdin.write(bytes)
      }
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += bytes.length
      if (came.push(bytes) === 1) queueMicrotask(pass)
      if (live.screen.waiting + size > PAUSE_AT) channel.stdout.pause()
    }
    channel.stdout.on('data', heard)
    channel.stderr.on('data', heard)
    const quiet = new Promise<void>((resolve) => void channel.stdout.once('end', resolve).once('close', resolve))
    void channel.ended
      .catch(() => ({ code: null, signal: null }))
      .then(async ({ code, signal }) => {
        // its last words come before its end, and a dropped connection's reason with it
        const within = (ms: number, what: Promise<void>): Promise<unknown> => Promise.race([what, new Promise((r) => setTimeout(r, ms).unref())])
        await within(code === null && !signal ? 50 : LAST_WORDS_MS, quiet)
        await within(LAST_WORDS_MS, live.screen.settled())
        off()
        if (live.channel !== channel) return
        live.channel = null
        const dropped = code === null && !signal
        const t = this.row(id)
        if (dropped && t?.tmux && !this.stopped) return this.rejoin(id, live)
        this.end(id, live, { code, error: dropped ? (why?.code ?? 'dropped') : null, words: dropped ? (why?.words ?? 'The connection dropped.') : null }, signal)
      })
  }

  /** A tmux session, on its server's connection again. It draws its whole screen when it is joined. */
  private join(id: string, live: Live, conn: Promise<ServerConnection>): Promise<void> {
    return (live.joining ??= (async () => {
      const on = await conn
      const t = this.openRow(id)
      const server = this.svc.state().servers.find((s) => s.id === t.serverId)
      if (!server) throw new ServersError('not-found', { what: 'such server' })
      const channel = await on.exec({ command: startCommand(server, t, true), pty: { cols: t.cols, rows: t.rows } })
      if (this.live.get(id) !== live || this.stopped) return hangUp(channel)
      live.mute = true
      this.hold(id, live, channel, on)
    })().finally(() => (live.joining = null)))
  }
  /** While someone looks at it, until its server answers or only he can mend it. */
  private rejoin(id: string, live: Live): void {
    const t = this.row(id)
    if (!t || live.again || live.joining || this.live.get(id) !== live || (!live.viewers.size && !live.coming.size)) return
    const again = (live.again = new AbortController())
    void this.join(id, live, (this.svc.reconnect ?? this.svc.connect).call(this.svc, t.serverId, again.signal))
      .catch(() => {})
      .finally(() => (live.again = null))
  }
  private async endTmux(t: ServerTerminal): Promise<void> {
    try {
      const channel = await (await this.svc.connect(t.serverId)).exec({ command: endTmux(t.id) })
      channel.stdout.resume()
      channel.stderr.resume()
      await channel.ended
    } catch {
      // the server is away: its session stays there
    }
  }

  private watch(id: string, live: Live, stream: string): Viewer['end'] {
    clearTimeout(live.coming.get(stream))
    live.coming.delete(stream)
    const viewer: Viewer = new Viewer(live.screen, {
      frame: (f) => {
        const d = this.row(id)?.driver
        if (d?.who !== 'owner' || d.stream !== stream) return
        if (f.type === 'input') this.typed(live, f.bytes)
        else if (f.type === 'resize') this.resize(id, live, f.cols, f.rows)
      },
      gone: () => {
        if (!live.viewers.delete(stream) || this.live.get(id) !== live) return
        this.put(id, { viewers: live.viewers.size })
        if (!live.viewers.size) live.again?.abort()
        const d = this.row(id)?.driver
        if (d?.who !== 'owner' || d.stream !== stream) return
        this.stopGrace(live)
        live.grace = setTimeout(() => this.letGo(id, live, stream), DRIVER_GRACE_MS)
        live.grace.unref()
      }
    })
    const t = this.row(id)
    if (this.live.get(id) !== live || t?.state !== 'open') {
      // it ended between the ticket and the socket
      viewer.finish({ code: t?.ended?.code ?? null, error: null, words: t?.ended?.why ?? null })
      return viewer.end
    }
    live.viewers.set(stream, viewer)
    viewer.show()
    viewer.driver(this.put(id, { viewers: live.viewers.size })?.driver ?? null, stream)
    return viewer.end
  }

  private typed(live: Live, bytes: Uint8Array): void {
    if (live.channel && !live.mute) return void live.channel.stdin.write(bytes)
    live.typed = live.typed.filter((t) => Date.now() - t.at < TYPED_MS)
    if (live.typed.reduce((n, t) => n + t.bytes.length, bytes.length) <= TYPED_MOST) live.typed.push({ at: Date.now(), bytes: bytes.slice() })
  }

  private resize(id: string, live: Live, cols: number, rows: number): void {
    const t = this.row(id)
    if (!t || (t.cols === cols && t.rows === rows) || cols < 2 || cols > 1000 || rows < 1 || rows > 500) return
    live.screen.resize(cols, rows)
    for (const v of live.viewers.values()) v.size(cols, rows)
    live.channel?.resize(cols, rows)
    this.put(id, { cols, rows })
  }

  /** Whether the keyboard may be given to a window that only asks for it: nobody's, or that of a window that went. */
  /** One he asked for that has not come yet holds nothing against his next: its road may not have opened. */
  private free(live: Live, d: TerminalDriver | null): boolean {
    return !d || (d.who === 'owner' && !live.viewers.has(d.stream))
  }
  private stopGrace(live: Live): void {
    if (live.grace) clearTimeout(live.grace)
    live.grace = null
  }
  private letGo(id: string, live: Live, stream: string): void {
    const d = this.live.get(id) === live ? this.row(id)?.driver : null
    if (d?.who === 'owner' && d.stream === stream && !live.viewers.has(stream)) this.drives(id, live, null)
  }
  private drives(id: string, live: Live, driver: TerminalDriver | null): ServerTerminal {
    const t = this.put(id, { driver })
    if (!t) throw notHere()
    for (const [stream, v] of live.viewers) v.driver(driver, stream)
    return t
  }

  private drop(id: string, live: Live): void {
    this.live.delete(id)
    this.stopGrace(live)
    live.again?.abort()
    for (const timer of live.coming.values()) clearTimeout(timer)
    live.screen.dispose()
  }
  private end(id: string, live: Live, end: StreamEnd, signal: string | null = null): void {
    if (this.live.get(id) !== live) return
    this.last.set(id, { ...live.screen.text(TERMINAL_SCROLLBACK), seq: live.screen.seq, driver: null })
    this.drop(id, live)
    live.channel = null
    for (const v of live.viewers.values()) v.finish(end)
    live.viewers.clear()
    // its server may be gone from the list, and it with it
    if (!this.row(id)) return this.forget(id)
    this.save(this.put(id, { state: 'ended', driver: null, viewers: 0, ended: { code: end.code, signal, why: end.words, at: this.svc.now() } })!)
    const ended = this.svc.state().terminals.filter((t) => t.state === 'ended')
    if (ended.length > ENDED_KEPT) this.close(ended.sort((a, b) => a.ended!.at - b.ended!.at)[0].id)
  }
  private forget(id: string): void {
    this.last.delete(id)
    this.svc.db.prepare('DELETE FROM terminals WHERE id = ?').run(id)
  }
}
