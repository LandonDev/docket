import type { ClientRequest } from '@shared/contract'
import {
  emptyServersState,
  SERVERS_ANSWERS,
  SERVERS_ASKED,
  ServersRequestSchemas,
  type ServerActor,
  type ServersAnswer,
  type ServersMethod,
  type ServersParams,
  type ServersPush,
  type ServersRequest,
  type ServersServiceState,
  type ServersState,
  type ImportList,
  type ServerTerminal,
  type ServerWeb,
  type StreamOpenAnswer
} from '@shared/contract-servers'
import { FAR_CALL_MS, FAR_ROWS_MS, FarParamsSchema, farThread, threadPlace, type FarArgs, type FarKeys, type ServerOffer, type UpStream } from '@shared/servers/peer'
import { accessFor, accessOf, hopsOf, needsHisPress, touched } from '@shared/servers/rules'
import type { ServerStream, ServiceAnswer, ServicePush, ServiceStreamAsk, StreamGrant } from '@shared/servers/service'
import { applyServers } from '@shared/servers/state'
import { STREAM_TICKET_MS, type StreamKind } from '@shared/servers/wire'
import { useOf, type ServerUse } from '@shared/servers/used'
import { asServersError, serversWords, ServersError, serversErrorOf } from '@shared/servers/words'
import type { Press } from '../hisPress'
import { answerLost, PeerOfflineError } from '../remote/peerCalls'
import type { ServersClient } from './client'
import { askLine, endedLine, handedLine, outcomeLine, ServerAsks, signInAsk, type Ask } from './asks'
import { copyOf, pipeFile, realFile, type FileAsk, type FileBy } from './files'
import { agentView, joinList, joinLists, LISTS, placesHere, rowsFor, whereOf, type FarView, type Lists, type ListName } from './join'
import { ServiceLink, type ServiceRuntime } from './link'
import { importHosts, withHave } from './importing'
import { readOwnKeys, readSshConfig } from './sshConfig'
import { joinStreams, type ServerStreams } from './streams'
import { WebDoors, type WebPorts } from './web'

/**
 * `servers.*` on this host (docs/agents/servers.md "3. Host side"): the calls of a window, the phone and a thread's
 * tools, handed to the Servers service, which keeps everything and judges each one again. This host says who asked:
 * his press, which `hisPress` proved for every call of a socket, or a thread by its root's id. It keeps no row, and
 * writes none of a call's params anywhere.
 *
 * One computer is home. Its host joins the services of the others into the state it shows, sends each the rows it
 * serves, and passes a call to the service that holds what it names. On any other computer this same class answers
 * home (`serveFar`) and carries its own threads' calls there.
 */

/** Who is on the asking socket, as index.ts knows it. */
export interface ServersCaller {
  /** proves this call as his press, asked of every call (hisPress.ts) */
  press(): Press
  /** whether his key or window reaches past the managed folders here (ownerReads.ts `ownerReader`), for a file of this computer */
  wide?(): boolean
  /** the asking socket, for the pushes and streams that end with it */
  connection: object
  /** its streams' tickets are this desktop's own socket's, or a key's (remote/auth.ts `StreamHolder`) */
  holder: { keyId: string } | { local: string }
  /** whether it holds the key that computer registered its own link with: a window on it, by what this host knows */
  isAt?(env: string): boolean
  push(push: ServersPush): void
  alive(): boolean
}

/** The home of a computer that is not it: the link it holds there, null while that is down. */
export interface ServersHome {
  env: string
  name: string
  /** the address of this computer's link there, for a stream it sends up; null when none is saved */
  url: string | null
  request: ((method: 'peer.servers', params: unknown) => Promise<unknown>) | null
}

export interface ServersHostDeps {
  env: string
  build: string
  /** null: this host keeps no service (a test that names none) */
  runtime: ServiceRuntime | null
  /** the computer that is home, or null when this one is */
  home(): ServersHome | null
  /** home's side of the other computers */
  far: {
    /** one of his own computers: no other is sent a row or asked anything */
    mayServe(env: string): boolean
    online(env: string): boolean
    name(env: string): string
    call(env: string, args: FarArgs, deadlineMs: number): Promise<unknown>
  }
  threads: {
    /** the root of a thread of this computer; null for one that is not here */
    root(sessionId: string): string | null
    /** a thread that may use no server (threads.ts) */
    barred(sessionId: string): boolean
    /** the jobs whose things it has now, by workspace id: a server may be kept to some */
    jobs?(sessionId: string): string[]
    /** one line that starts its next turn */
    wake(sessionId: string, line: string): void
    /** he is told that an act waits; `ask` is its wait, where his phone may answer it from the notice */
    raise(sessionId: string, line: string, ask?: string): void
    /** these threads' rows moved */
    mark(sessionIds: string[]): void
    /** a thread used these servers: its row keeps them, and its pane shows them */
    used?(sessionId: string, uses: ServerUse[], nameOf: (id: string) => Promise<string>): void
  }
  /** the sockets of this host's streams, to a window and to another computer (streams.ts) */
  streams: Pick<ServerStreams, 'offer' | 'expect' | 'dial' | 'drop' | 'end'>
  /** the ports it opens on the computers linked to it; null: on this one alone */
  ports?: WebPorts | null
  /** throws a plain error for a real path this copy may not touch */
  judgeFile(real: string, by: FileBy, write: boolean): void
  log?(line: string): void
}

/** How long a window's first `servers.state` waits for a service that is starting. */
const FIRST_MS = 3_000
/**
 * How long after Docket's start, or after the service went, a thread that starts still waits to hear of it. One that
 * runs answers in milliseconds, and one that its keeper starts again in two seconds; the link tries again 3.85 s after
 * a loss, and next at 8.85 s. One still away by then may be away for hours, or was set up since and nobody asked it yet.
 */
const SOON_MS = 5_000
/** How long an open waits for the computer it is opened on to say its port. */
const SEAT_MS = 5_000
/** Holds the streams this computer gave its own window on that home's word (`near`). */
const nearOf = (home: string): string => `servers:near:${home}`
/** Lines for threads of a computer that is away, kept for its next link. */
const OWED_MAX = 200

interface Far extends FarView {
  /** the rows it was last sent, as sent */
  sent: string | null
  busy: Promise<void> | null
  again: boolean
}

type FileOf = Omit<FileAsk, 'push' | 'ask'>
const askOf = ({ push: _push, ask: _ask, ...of }: FileAsk): FileOf => of
/** What came with the links between servers (shared/servers/service.ts `links`). */
const LINKS: ReadonlySet<ServersMethod> = new Set(['servers.pairs.add', 'servers.pairs.test', 'servers.pairs.remove', 'servers.keys.uninstall'])

/** The service is told why; what a computer that is away cannot give is asked for again. */
function refuseFile(stream: ServerStream, err: unknown): void {
  const e = asServersError(err)
  const away = ['unreachable', 'timed-out', 'dropped', 'service-away', 'ended'].includes(e.code)
  stream.send({ type: 'end', end: { code: null, error: away ? 'service-away' : e.code, words: e.words } })
  stream.close()
}

export class ServersHost {
  private readonly link: ServiceLink
  private readonly far = new Map<string, Far>()
  private readonly watchers = new Map<object, ServersCaller>()
  private readonly asks: ServerAsks
  /** where its open web apps answer */
  readonly webs: WebDoors
  private readonly grants = new Map<string, { grant: StreamGrant; connection: object }>()
  /** streams another computer gave its own window for a socket here, while their tickets last */
  private readonly near = new Map<object, Set<{ env: string; stream: string }>>()
  private readonly owed = new Map<string, { sessionId: string; line: string }[]>()
  /** settled pushes home has yet to hear, on a computer that is not it */
  private unsaid: ServicePush[] = []
  /** what each computer was last told waits for its threads */
  private readonly asked = new Map<string, string>()
  /** his own computers that are linked now */
  private readonly up = new Set<string>()
  private lists: Lists
  /** the servers of threads' calls that are not answered yet: a sign-in one of them brings on is asked for in its thread */
  private readonly calling = new Set<{ serverId: string; sessionId: string }>()
  private rev = 0
  private inFlight = 0
  /** what home said this computer's threads are listed */
  private homeOffers: ServerOffer = 'none'
  private offered: ServerOffer = 'none'
  /** when this Docket first looked for its service, or when it last went, the later; null: it has not looked yet */
  private soughtAt: number | null = null
  private readonly offerFns = new Set<() => void>()
  private dirty = new Set<ListName | 'service'>()
  private flushing = false
  private shut = false

  constructor(private readonly deps: ServersHostDeps) {
    this.lists = joinLists(emptyServersState(ABSENT), this.far)
    this.asks = new ServerAsks({ raise: (id, line, ask) => deps.threads.raise(id, line, ask), mark: (ids) => deps.threads.mark(ids) })
    this.link = new ServiceLink(deps.runtime, { build: deps.build, env: deps.env }, {
      client: (c) => this.connected(c),
      lost: () => this.lost(),
      change: () => this.touch('service'),
      busy: () => this.inFlight > 0,
      log: (line) => this.log(line)
    })
    this.webs = new WebDoors({
      env: deps.env,
      state: () => (deps.home() ? { web: [], servers: [] } : this.lists),
      open: (webId) => this.openWeb(webId),
      nameOf: (env) => this.nameOf(env),
      ports: deps.ports ?? null,
      changed: () => this.touch('web'),
      log: (line) => this.log(line)
    })
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[servers] ${l}`)))(line)
  }

  /** At Docket's own start: a service that was here is found again, for what waits and what ended meanwhile. */
  start(): void {
    this.soughtAt = Date.now()
    if (this.link.known()) void this.link.need().catch(() => undefined)
  }

  // ── the state ───────────────────────────────────────────────────────────

  /** The service as this host finds it; on a computer that is not home, where home is. */
  service(): ServersServiceState {
    const home = this.deps.home()
    return home ? { ...ABSENT, why: `Servers is kept on ${home.name}.` } : this.link.service()
  }
  /** What its own service holds alone, for the doctor's line. */
  own(): Pick<ServersState, 'service' | 'live'> {
    return { service: this.link.service(), live: this.link.now()?.state().live ?? [] }
  }
  state(): ServersState {
    this.flush()
    return { rev: this.rev, service: this.service(), ...this.lists }
  }

  /** What one thread here is listed now (tools.ts): a server kept to other jobs is none of its own. */
  offersTo(sessionId: string): ServerOffer {
    const { root, barred, jobs } = this.deps.threads
    if (barred(sessionId)) return 'none'
    const all = this.offers()
    if (all !== 'all' || this.deps.home()) return all
    const by: ServerActor = { who: 'agent', sessionId, jobs: jobs?.(root(sessionId) ?? sessionId) ?? [] }
    return this.lists.servers.some((s) => accessFor(by, s, this.lists.groups) !== 'off') ? 'all' : 'none'
  }
  /** A thread's work wants him: one notice, as an act that waits rings. */
  raise(sessionId: string, line: string): void {
    this.deps.threads.raise(sessionId, line)
  }
  /** What the threads of this computer are listed, as far as it can say for all of them. */
  offers(): ServerOffer {
    if (this.deps.home()) return this.homeOffers
    if (!this.link.possible()) return 'none'
    const { servers, groups } = this.lists
    if (servers.some((s) => accessOf(s, groups) !== 'off')) return 'all'
    // an empty list may be begun by a thread; one that is all Off is shut to it
    return servers.length || (!this.link.now() && this.link.known()) ? 'none' : 'first'
  }
  /** Whether that is about to be learnt: a service that was here is being found again, and has had no time to answer. */
  offersSoon(): boolean {
    if (this.deps.home() || this.link.now()) return false
    // the boot resumes its threads before it looks (`start`); a unit's socket is gone while the unit starts again
    return this.soughtAt === null ? this.link.known() : Date.now() - this.soughtAt < SOON_MS && (this.link.known() || this.link.service().state === 'away')
  }
  /** Told where it may have changed, so a thread that runs is listed the tools as the first server comes. */
  onOffers(fn: () => void): () => void {
    this.offerFns.add(fn)
    return () => void this.offerFns.delete(fn)
  }
  private sayOffers(): void {
    for (const fn of [...this.offerFns]) fn()
  }
  private sayOffer(): boolean {
    const now = this.offers()
    const moved = now !== this.offered
    this.offered = now
    return moved
  }

  private touch(...names: (ListName | 'service')[]): void {
    for (const n of names) this.dirty.add(n)
    if (this.flushing || this.shut) return
    this.flushing = true
    // the pushes of one moment go out as one
    setImmediate(() => {
      this.flushing = false
      this.flush()
    })
  }

  private flush(): void {
    if (!this.dirty.size) return
    const names = this.dirty
    this.dirty = new Set()
    const own = this.link.now()?.state()
    const change: Partial<Omit<ServersState, 'rev'>> = {}
    // a computer that found a home since keeps no web app of its own open
    if (this.deps.home()) this.webs.sync()
    if (names.has('service')) change.service = this.service()
    if (!this.deps.home())
      for (const name of LISTS) {
        if (!names.has(name)) continue
        // with the service away what it last held stays in view, and `service` says it does not answer
        let next = own ? joinList(name, own, this.far) : this.lists[name]
        if (name === 'web') {
          this.lists = { ...this.lists, web: next as Lists['web'] }
          this.webs.sync()
          next = (next as Lists['web']).map((w) => ({ ...w, at: this.webs.seats(w) }))
        }
        // these two are looked at on another's change: they go out only when they moved
        if ((name === 'servers' || name === 'live') && JSON.stringify(next) === JSON.stringify(this.lists[name])) continue
        this.lists = { ...this.lists, [name]: next }
        ;(change as Record<string, unknown>)[name] = next
      }
    if (!Object.keys(change).length) return
    this.rev++
    for (const w of this.watchers.values()) if (w.alive()) w.push({ push: 'servers', rev: this.rev, change })
    const moved = this.sayOffer()
    // the jobs a server is kept to are its rows' too
    if (moved || change.servers || change.groups) this.sayOffers()
    if (change.waits || change.live || moved) this.tellAsks()
    if (change.servers) {
      this.syncFar()
      // a page's name here is made of its server's
      if (!change.web) this.webs.sync()
    }
    this.link.look()
  }

  // ── its own service ─────────────────────────────────────────────────────

  private connected(c: ServersClient): void {
    c.onPush((push) => this.heard(push, c))
    this.touch('service', ...LISTS)
    // a computer that is not home: its service started again, so home reads it whole
    this.sayHome({ push: 'again' })
  }
  private lost(): void {
    this.soughtAt = Date.now()
    this.grants.clear()
    this.touch('service')
    this.sayHome({ push: 'again' })
  }

  private heard(push: ServicePush, c: ServersClient): void {
    if (push.push === 'file') return void this.serveFile(push, c)
    if (this.deps.home()) {
      const kept = push.push === 'settled' || push.push === 'ended'
      if (kept) this.unsaid = [...this.unsaid, push].slice(-OWED_MAX)
      this.link.look()
      return void (kept ? this.sayUnsaid() : this.sayHome(push))
    }
    if (push.push === 'settled') return this.settled(push)
    if (push.push === 'ended') return this.tellThread(push.sessionId, endedLine(push, this.lists))
    const names = LISTS.filter((n) => push.change[n] !== undefined)
    if (names.includes('servers')) names.push('live')
    this.touch(...names)
  }

  private async ask<M extends ServersMethod>(method: M, params: ServersParams<M>, by: ServerActor, signal?: AbortSignal): Promise<ServiceAnswer<M>> {
    const c = await this.link.need()
    // a service of before the links would open the session and lend it nothing, without a word
    if ((LINKS.has(method) || (params as { lend?: unknown }).lend) && !c.welcome().features.includes('links')) throw new ServersError('service-old')
    this.inFlight++
    try {
      return await c.call({ method, params, by }, signal)
    } finally {
      // what this call closed was told while it was still on its way, when a service of other code may not be replaced yet
      if (!--this.inFlight) this.link.look()
    }
  }

  /** One call to the service of this computer, wherever it was asked: the files of this computer it names are judged first. */
  private async here<M extends ServersMethod>(method: M, params: ServersParams<M>, by: ServerActor, wide = true): Promise<ServiceAnswer<M>> {
    if (method === 'servers.transfers.start') {
      const p = params as ServersParams<'servers.transfers.start'>
      // another computer judges the path when it is asked for the file; here it is only said whose copy it is
      for (const x of [...p.from, p.to]) {
        if (x.at !== 'computer' || x.env === this.deps.env) continue
        const may = by.who === 'agent' ? (threadPlace(by.sessionId).env ?? this.homeEnv()) === x.env : wide
        if (!may) throw new ServersError('no-permission', { what: 'a file of another computer', on: this.nameOf(x.env) })
      }
      for (const { file, write } of placesHere(p, this.deps.env)) this.judge(realFile(file), by, wide, write)
    }
    return this.ask(method, params, by)
  }

  /** A thread of this computer is judged by its own reach here, one of another computer has none. */
  private judge(real: string, by: ServerActor, wide: boolean, write: boolean): void {
    if (by.who !== 'agent') return this.deps.judgeFile(real, { who: 'owner', wide }, write)
    const { env, id } = threadPlace(by.sessionId)
    const mine = this.deps.home() ? env === this.deps.env : env === null
    if (!mine) throw new ServersError('no-permission', { what: 'a file of another computer', on: 'this computer' })
    this.deps.judgeFile(real, { who: 'agent', sessionId: id }, write)
  }

  private serveFile(push: Extract<ServicePush, { push: 'file' }>, c: ServersClient): void {
    const env = push.env ?? this.deps.env
    void c
      .stream({ kind: 'file', ask: push.ask })
      .then((g) => c.joinStream(g))
      .then(async (stream) => {
        const copy = copyOf(push, env, c.state())
        try {
          if (!copy) throw new ServersError('no-permission', { what: 'a file no copy names', on: this.nameOf(env) })
          const ask = askOf(push)
          const home = this.deps.home()
          if (env === this.deps.env || !home) return await this.fileFor(env, ask, copy.by, stream)
          // another computer's, for a server reached from here: home knows the way
          if (!home.request) throw new ServersError('unreachable', { on: home.name, detail: 'its link is down' })
          const { up } = (await home.request('peer.servers', { op: 'file', ask })) as { up: UpStream }
          joinStreams(stream, await this.legHome(up, 'file'))
        } catch (err) {
          refuseFile(stream, err)
        }
      })
      .catch((err: unknown) => this.log(`a file was not given: ${asServersError(err).code}`))
  }
  /** A file of this computer, or at home of another one, on a stream: `by` began the copy. */
  private async fileFor(env: string, ask: FileOf, by: ServerActor, stream: ServerStream): Promise<void> {
    if (env === this.deps.env)
      // his own was judged by the device he asked from when it began
      return pipeFile({ push: 'file', ask: '', ...ask }, stream, {
        root: () => {
          const real = realFile(ask.file)
          this.judge(real, by, true, ask.write)
          return real
        },
        entry: (real) => this.judge(real, by, true, ask.write)
      })
    const leg = await this.farLeg(env, 'file', (up) => this.askFar(env, { op: 'file', ask, by, up }, FAR_ROWS_MS))
    joinStreams(stream, await leg.stream)
  }
  private homeEnv(): string {
    return this.deps.home()?.env ?? this.deps.env
  }
  private nameOf(env: string): string {
    const home = this.deps.home()
    return env === this.deps.env ? 'this computer' : home ? (env === home.env ? home.name : 'that computer') : this.deps.far.name(env)
  }

  // ── a window, the phone ─────────────────────────────────────────────────

  async call(method: ServersMethod, params: unknown, caller: ServersCaller): Promise<unknown> {
    const press = caller.press()
    if ('refused' in press) throw new Error(press.refused)
    const by: ServerActor = { who: 'owner', via: press.via }
    // a computer that is not home starts and ends its own service, and answers nothing else: a press does not travel on
    if (method === 'servers.service.restart') return this.link.restart()
    if (method === 'servers.state') return this.watch(params as ServersParams<'servers.state'>, caller)
    if (this.deps.home()) throw new ServersError('not-set-up', {}, this.service().why!)
    if (method === 'servers.terminal.attach') return this.attach(params as ServersParams<'servers.terminal.attach'>, by, caller)
    if (method === 'servers.import.read' || method === 'servers.import.take') {
      await this.link.need()
      return this.importing(method, params as ServersParams<'servers.import.take'>, by)
    }
    const had = method === 'servers.terminal.drive' ? this.driverOf((params as ServersParams<'servers.terminal.drive'>).terminalId) : null
    const answer = await this.route(method, params as never, by, caller.wide?.() ?? false)
    if ('waits' in answer) throw new ServersError('failed', { detail: 'his own act waits for him' })
    if (had === 'owner') this.handedBack(answer.done as ServerTerminal)
    return answer.done
  }

  private driverOf(terminalId: string): 'owner' | 'agent' | null {
    return this.state().terminals.find((t) => t.id === terminalId)?.driver?.who ?? null
  }
  /** He typed there and gave it back: the thread that has it now is told, since what is on its screen may have changed. */
  private handedBack(t: ServerTerminal): void {
    if (t.driver?.who === 'agent') this.tellThread(t.driver.sessionId, handedLine(t, this.lists))
  }

  private async watch(params: ServersParams<'servers.state'>, caller: ServersCaller): Promise<ServersState> {
    // before the wait: a push that comes meanwhile is one the answer holds already, by its count
    if (params?.watch) this.watchers.set(caller.connection, caller)
    if (!this.deps.home() && !this.link.now()) await Promise.race([this.link.need().catch(() => undefined), new Promise((r) => setTimeout(r, FIRST_MS).unref?.())])
    if (params?.watch && !caller.alive()) this.watchers.delete(caller.connection)
    return this.state()
  }

  private async attach(params: ServersParams<'servers.terminal.attach'>, by: ServerActor, caller: ServersCaller): Promise<StreamOpenAnswer> {
    await this.link.need()
    const env = whereOf('servers.terminal.attach', params, this.state(), this.far)
    if (env !== null) return this.attachFar(env, params, by, caller)
    const a = await this.ask('servers.terminal.attach', params, by)
    if (!('done' in a)) throw new ServersError('failed')
    return this.give(a.done, caller)
  }
  /** The service's own ticket stays here: a viewer gets this host's, bound to who asked. */
  private give(open: StreamOpenAnswer, { holder, connection }: Pick<ServersCaller, 'holder' | 'connection'>): StreamOpenAnswer {
    const { stream, ticket, kind } = open
    this.grants.set(stream, { grant: { stream, ticket, kind }, connection })
    return this.deps.streams.offer({ ...open, on: null }, holder, () => this.joinStream(stream), () => this.grants.delete(stream))
  }
  /**
   * One that another computer reaches: it dials here with the stream, and the window has it through this host. A window
   * on that very computer gets it there: his press was proved here all the same, and the ticket that computer makes for
   * it opens nothing but its own loopback socket, once. Which computer it is on this host knows by its key. Such a
   * stream ends with that computer's link here (`homeDown`), so a key he takes back ends it as it ends the others.
   */
  private async attachFar(env: string, params: ServersParams<'servers.terminal.attach'>, by: ServerActor, caller: ServersCaller): Promise<StreamOpenAnswer> {
    let answer!: StreamOpenAnswer
    const leg = await this.farLeg(env, 'terminal', async (up) => {
      const a = (await this.askFar(env, { op: 'call', call: { method: 'servers.terminal.attach', params, by }, up, ...(params.near === env && caller.isAt?.(env) ? { near: true } : {}) }, FAR_CALL_MS)) as ServiceAnswer<'servers.terminal.attach'>
      if (!('done' in a)) throw new ServersError('failed')
      answer = a.done
    })
    if (answer.near) {
      leg.drop()
      this.tickets(caller, { env, stream: answer.near.stream })
      return { ...answer, on: env }
    }
    return this.deps.streams.offer({ ...answer, on: env }, caller.holder, () => leg.stream, leg.drop)
  }

  /** A ticket another computer made goes with the socket that asked for it, as one of this host's does. */
  private tickets({ connection, alive }: ServersCaller, given: { env: string; stream: string }): void {
    if (!alive()) return this.dropNear([given])
    const all = this.near.get(connection) ?? new Set()
    this.near.set(connection, all.add(given))
    setTimeout(() => {
      all.delete(given)
      if (!all.size && this.near.get(connection) === all) this.near.delete(connection)
    }, STREAM_TICKET_MS).unref()
  }
  private dropNear(all: Iterable<{ env: string; stream: string }>): void {
    for (const { env, stream } of all) void this.askFar(env, { op: 'drop', streams: [stream] }, FAR_ROWS_MS).catch(() => undefined)
  }

  /**
   * A stream of any kind between this host, which is home, and another computer. `ask` is the call that has it dial in:
   * it carries `up`, and the other end takes it with `legHome(up, kind)`. `stream` settles when it has come.
   */
  async farLeg(env: string, kind: StreamKind, ask: (up: UpStream) => Promise<unknown>): Promise<{ stream: Promise<ServerStream>; drop(): void }> {
    const { up, stream, drop } = this.deps.streams.expect(env, kind)
    try {
      await ask(up)
    } catch (err) {
      drop()
      throw err
    }
    return { stream, drop }
  }
  /** The other computer's end of `farLeg`. */
  legHome(up: UpStream, kind: StreamKind): Promise<ServerStream> {
    const url = this.deps.home()?.url
    return url ? this.deps.streams.dial(url, up, kind) : Promise.reject(new ServersError('unreachable', { on: 'home', detail: 'it has no address here' }))
  }

  /** The service's end of a stream a viewer was given a ticket for, once; streams.ts asks when its socket is taken. */
  async joinStream(stream: string): Promise<ServerStream> {
    const held = this.grants.get(stream)
    this.grants.delete(stream)
    const c = this.link.now()
    if (!held || !c) throw new ServersError('ended')
    return c.joinStream(held.grant)
  }
  /** A stream this host opens for itself: one connection of a web app (web.ts). */
  async openStream(ask: ServiceStreamAsk): Promise<ServerStream> {
    const c = await this.link.need()
    return c.joinStream(await c.stream(ask))
  }

  /** One connection of a web app: through this computer's service, or the one its server is reached from. */
  private async openWeb(webId: string): Promise<ServerStream> {
    const row = this.lists.web.find((w) => w.id === webId)
    const env = this.lists.servers.find((s) => s.id === row?.serverId)?.reachFrom ?? null
    if (env === null) return this.openStream({ kind: 'tcp', webId })
    return (await this.farLeg(env, 'tcp', (up) => this.askFar(env, { op: 'web', webId, up }, FAR_ROWS_MS))).stream
  }
  /** The computer a web app opens on: where a thread runs, whatever it says; else the one he names, or home. */
  private seatFor(by: ServerActor, p: ServersParams<'servers.web.open'>): string {
    if (by.who === 'agent') return threadPlace(by.sessionId).env ?? this.deps.env
    const env = p.on ?? this.deps.env
    if (env !== this.deps.env && (!this.deps.far.mayServe(env) || !this.deps.ports?.takes(env))) throw new ServersError('unreachable', { on: this.nameOf(env), detail: 'it is not connected to Docket' })
    if (p.sessionId) {
      // the thread's own tools read what is open beside it
      const { env: where, id } = threadPlace(p.sessionId)
      const { servers, groups } = this.state()
      const s = servers.find((x) => x.id === p.serverId)
      const jobs = where === null ? (this.deps.threads.jobs?.(this.deps.threads.root(id) ?? id) ?? []) : (s?.jobs ?? [])
      if (s && accessFor({ who: 'agent', sessionId: p.sessionId, jobs }, s, groups) === 'off') throw new ServersError('refused', {}, `${s.name} is Off for that thread, so its pages do not open beside it.`)
    }
    return env
  }

  /** The socket closed: its pushes stop and the streams it never joined are gone. */
  dropConnection(connection: object): void {
    this.watchers.delete(connection)
    for (const [stream, held] of this.grants) if (held.connection === connection) this.grants.delete(stream)
    this.dropNear(this.near.get(connection) ?? [])
    this.near.delete(connection)
  }

  // ── a thread ────────────────────────────────────────────────────────────

  /** One call of a thread of this computer, as its root: what a tool asks (tools.ts). A `waits` is answered later, by a line that wakes it. */
  async agent<M extends ServersMethod>(sessionId: string, method: M, params: ServersParams<M>): Promise<ServiceAnswer<M>> {
    const root = this.deps.threads.root(sessionId)
    if (!root || this.deps.threads.barred(sessionId)) throw new ServersError('refused', {}, 'This thread may not use servers.')
    const answer = await this.asThread(root, method, params)
    const uses = useOf(method, params, 'done' in answer ? answer.done : null)
    if (uses.length) this.deps.threads.used?.(sessionId, uses, (id) => this.nameFor(root, id))
    return answer
  }
  private async asThread<M extends ServersMethod>(root: string, method: M, params: ServersParams<M>): Promise<ServiceAnswer<M>> {
    const home = this.deps.home()
    const jobs = this.deps.threads.jobs?.(root) ?? []
    if (!home) return this.asAgent({ who: 'agent', sessionId: root, jobs }, method, params)
    if (!home.request) throw new ServersError('unreachable', { on: home.name, detail: 'its link is down' })
    try {
      return (await home.request('peer.servers', { op: 'call', method, params, sessionId: root, jobs })) as ServiceAnswer<M>
    } catch (err) {
      throw farError(err, home.name)
    }
  }
  /** What a server is called, for the tab of a thread here: home says it. */
  async nameFor(sessionId: string, serverId: string): Promise<string> {
    const read = (servers: ServersState['servers']): string => servers.find((s) => s.id === serverId)?.name ?? 'Server'
    if (!this.deps.home()) return read(this.lists.servers)
    const answer = await this.asThread(sessionId, 'servers.state', {}).catch(() => null)
    return answer && 'done' in answer ? read(answer.done.servers) : 'Server'
  }

  private async asAgent<M extends ServersMethod>(by: Extract<ServerActor, { who: 'agent' }>, method: M, params: ServersParams<M>): Promise<ServiceAnswer<M>> {
    if (method === 'servers.state') {
      await this.link.need()
      return { done: agentView(this.state(), by) as ServersAnswer<M> }
    }
    // his own presses never leave this host as a thread's, but for those it may ask him for; the service judges them again
    if (method === 'servers.terminal.attach' || (needsHisPress(method, params, this.state()) && !SERVERS_ASKED.has(method))) throw new ServersError('his-press')
    // whose thread it is comes from who asked, never from what it says
    const rest = { ...params } as { sessionId?: string }
    delete rest.sessionId
    const calls = touched(method, rest, this.state()).map((serverId) => ({ serverId, sessionId: by.sessionId }))
    for (const c of calls) this.calling.add(c)
    try {
      return await this.route(method, rest as ServersParams<M>, by, false)
    } finally {
      for (const c of calls) this.calling.delete(c)
    }
  }

  private async route<M extends ServersMethod>(method: M, given: ServersParams<M>, by: ServerActor, wide: boolean): Promise<ServiceAnswer<M>> {
    await this.link.need()
    let params = this.named(method, given)
    if (method === 'servers.web.open') {
      const p = params as ServersParams<'servers.web.open'>
      const on = this.seatFor(by, p)
      params = { ...p, on } as ServersParams<M>
      const answer = await this.sent(method, params, by, wide)
      return 'done' in answer ? { done: (await this.webs.settled(answer.done as ServerWeb, on, SEAT_MS)) as ServersAnswer<M> } : answer
    }
    return this.sent(method, params, by, wide)
  }
  private async sent<M extends ServersMethod>(method: M, params: ServersParams<M>, by: ServerActor, wide: boolean): Promise<ServiceAnswer<M>> {
    const env = whereOf(method, params, this.state(), this.far)
    if (env === null) return this.here(method, params, by, wide)
    return (await this.askFar(env, { op: 'call', call: { method, params, by } }, FAR_CALL_MS)) as ServiceAnswer<M>
  }
  /** Home by its own id is home: the rows say null. */
  private named<M extends ServersMethod>(method: M, params: ServersParams<M>): ServersParams<M> {
    const p = params as { heldAt?: string | null; env?: string | null; patch?: { reachFrom?: string | null } }
    if ((method === 'servers.keys.make' || method === 'servers.keys.import') && p.heldAt === this.deps.env) return { ...p, heldAt: null } as ServersParams<M>
    if (method === 'servers.record' && p.env === this.deps.env) return { ...p, env: null } as ServersParams<M>
    if (method === 'servers.save' && p.patch?.reachFrom === this.deps.env) return { ...p, patch: { ...p.patch, reachFrom: null } } as ServersParams<M>
    return params
  }

  // ── his own ssh config ──────────────────────────────────────────────────

  /** The hosts of a computer's own ssh config (sshConfig.ts), and those he picked as servers reached from it (importing.ts). */
  private async importing(method: 'servers.import.read' | 'servers.import.take', p: ServersParams<'servers.import.take'>, by: ServerActor): Promise<unknown> {
    const env = p.env === this.deps.env ? null : p.env
    const there = <T>(args: FarArgs): Promise<T> =>
      this.askFar(env!, args, FAR_CALL_MS).catch((err: unknown) => {
        // an older Docket there does not know the question
        throw asServersError(err).code === 'bad-request' ? new ServersError('refused', {}, `Update Docket on ${this.nameOf(env!)} first.`) : err
      }) as Promise<T>
    const list = env === null ? await this.sshConfig() : await there<ImportList>({ op: 'sshConfig', by })
    const servers = (): ServersState['servers'] => this.link.now()?.state().servers ?? []
    const read = withHave(list, env, servers())
    if (method === 'servers.import.read') return read
    return importHosts(read, p.hosts, {
      env,
      keys: p.withKeys ? (files) => (env === null ? this.sshKeys(files, by) : there<FarKeys>({ op: 'sshKeys', files, by })) : null,
      save: async (patch) => {
        const a = await this.ask('servers.save', { patch }, by)
        if (!('done' in a)) throw new ServersError('failed')
        return a.done
      },
      // a computer it is reached from holds the row before it is told whom to trust there
      sent: () => (env === null ? Promise.resolve() : this.sendRows(env)),
      trust: async (serverId, known) => void (await this.route('servers.hostKey.accept', { serverId, ...known }, by, false)),
      servers
    })
  }
  private sshConfig(): Promise<ImportList> {
    // the box's service is a user of its own, whom his keys do not serve
    return readSshConfig(this.deps.runtime?.place.by !== 'unit')
  }
  /** Copies keys the config names into the service of this computer; one it holds already is that one. */
  private async sshKeys(files: string[], by: ServerActor): Promise<FarKeys> {
    const c = await this.link.need()
    const out: FarKeys = []
    for (const { file, text, fingerprint, words } of await readOwnKeys(files)) {
      const held = c.state().keys.find((k) => fingerprint && k.fingerprint === fingerprint)
      if (held || !text) out.push({ file, keyId: held?.id ?? null, words })
      else
        await this.ask('servers.keys.import', { name: file.split(/[/\\]/).at(-1)!.slice(0, 80), privateKey: text }, by).then(
          (a) => out.push({ file, keyId: 'done' in a ? a.done.id : null, words: null }),
          (err: unknown) => out.push({ file, keyId: null, words: asServersError(err).words })
        )
    }
    return out
  }

  // ── an act that waits, and how it ended ─────────────────────────────────

  private tellAsks(): void {
    const by = new Map<string, Ask[]>()
    for (const wait of this.lists.waits) {
      const { env, id } = threadPlace(wait.sessionId)
      const ask = { wait: { ...wait, sessionId: id }, line: askLine(wait, this.lists) }
      by.set(env ?? '', [...(by.get(env ?? '') ?? []), ask])
    }
    for (const live of this.lists.live)
      for (const sessionId of live.asks ? this.threadsOn(live.serverId) : []) {
        const { env, id } = threadPlace(sessionId)
        const ask = signInAsk(live, id, this.lists)
        if (ask) by.set(env ?? '', [...(by.get(env ?? '') ?? []), ask])
      }
    this.asks.set(by.get('') ?? [])
    by.delete('')
    // every one, though its list is empty: the first it hears since it started rings nothing there
    for (const env of this.up) this.tellFarAsks(env, by.get(env) ?? [])
  }
  /** The threads whose calls, commands, terminals or copies are on a server now, or on one reached through it. */
  private threadsOn(serverId: string): Set<string> {
    const { servers, runs, terminals, transfers } = this.lists
    const by = [...this.calling, ...runs.filter((r) => r.state === 'running'), ...terminals.filter((t) => t.sessionId), ...transfers.filter((t) => t.state === 'running').flatMap((t) => [...t.from, t.to].flatMap((x) => (x.at === 'server' && t.by.who === 'agent' ? [{ serverId: x.serverId, sessionId: t.by.sessionId }] : [])))]
    const on = (id: string): boolean => {
      const s = servers.find((x) => x.id === id)
      return id === serverId || (!!s && hopsOf(s, servers).includes(serverId))
    }
    return new Set(by.flatMap((x) => (x.sessionId && on(x.serverId) ? [x.sessionId] : [])))
  }
  private tellFarAsks(env: string, asks: Ask[]): void {
    const offers = this.offers()
    const body = JSON.stringify([offers, asks])
    if (this.asked.get(env) === body || !this.deps.far.online(env)) return
    this.asked.set(env, body)
    void this.askFar(env, { op: 'asks', offers, asks }, FAR_ROWS_MS).catch(() => void this.asked.delete(env))
  }
  /** Whether a root thread here has an act that waits for him (`SessionMeta.agentAsks`). */
  waitsFor(rootId: string): boolean {
    return this.asks.asks(rootId)
  }

  private settled(push: Extract<ServicePush, { push: 'settled' }>): void {
    this.tellThread(push.wait.sessionId, outcomeLine(push, this.lists))
  }
  /** One line that starts a thread's next turn, on whichever computer it runs. */
  private tellThread(sessionId: string, line: string): void {
    const { env, id } = threadPlace(sessionId)
    if (env === null) return this.deps.threads.wake(id, line)
    this.owed.set(env, [...(this.owed.get(env) ?? []), { sessionId: id, line }].slice(-OWED_MAX))
    void this.payOwed(env)
  }
  private async payOwed(env: string): Promise<void> {
    const list = this.owed.get(env) ?? []
    this.owed.delete(env)
    while (list.length) {
      try {
        await this.askFar(env, { op: 'tell', ...list[0] }, FAR_ROWS_MS)
        list.shift()
      } catch {
        this.owed.set(env, [...list, ...(this.owed.get(env) ?? [])].slice(-OWED_MAX))
        return
      }
    }
  }

  // ── home, with the other computers ──────────────────────────────────────

  private async askFar(env: string, args: FarArgs, ms: number): Promise<unknown> {
    const name = this.deps.far.name(env)
    if (!this.deps.far.mayServe(env)) throw new ServersError('unreachable', { on: name, detail: 'it is not one of your own computers' })
    if (!this.deps.far.online(env)) throw new ServersError('unreachable', { on: name, detail: 'it is not connected to Docket' })
    try {
      return await this.deps.far.call(env, args, ms)
    } catch (err) {
      throw farError(err, name)
    }
  }

  /** Every computer a server is reached from holds the rows it serves; one that serves none any more is told so once. */
  private syncFar(): void {
    if (this.deps.home() || !this.link.now()) return
    const envs = new Set([...this.lists.servers.flatMap((s) => s.reachFrom ?? []), ...this.far.keys()])
    for (const env of envs) void this.sendRows(env)
  }
  private sendRows(env: string, whole = false): Promise<void> {
    let view = this.far.get(env)
    if (!view) this.far.set(env, (view = { state: null, error: null, since: Date.now(), sent: null, busy: null, again: false }))
    if (whole) view.sent = null
    if (view.busy) {
      view.again = true
      return view.busy
    }
    const v = view
    v.busy = this.exchange(env, v).finally(() => {
      v.busy = null
      if (v.again) {
        v.again = false
        void this.sendRows(env)
      }
    })
    return v.busy
  }
  private async exchange(env: string, view: Far): Promise<void> {
    const own = this.link.now()?.state()
    if (!own) return
    const rows = rowsFor(env, own)
    const sent = JSON.stringify(rows)
    if (view.sent === sent && !view.error) return
    try {
      const state = (await this.askFar(env, { op: 'rows', rows }, FAR_ROWS_MS)) as ServersState
      if (!rows.servers.length) {
        this.far.delete(env)
        return this.touch(...LISTS)
      }
      Object.assign(view, { state, error: null, sent, since: Date.now() })
    } catch (err) {
      const e = asServersError(err)
      if (view.error?.words !== e.words) Object.assign(view, { error: { code: e.code, words: e.words }, since: Date.now() })
      view.sent = null
      // one that is not reached from any more owes nothing: its link's return is not waited for
      if (!rows.servers.length) this.far.delete(env)
    }
    this.touch(...LISTS)
  }

  /** That computer came or went: only a web app opened on it reads otherwise. */
  private seatMoved(env: string): void {
    if (this.lists.web.some((w) => w.on.includes(env))) this.touch('web')
  }
  /** A computer registered its link: what it serves, what waits and what ended for its threads. */
  farUp(env: string): void {
    if (this.deps.home() || !this.deps.far.mayServe(env)) return
    this.up.add(env)
    this.seatMoved(env)
    this.asked.delete(env)
    if (this.far.has(env)) void this.sendRows(env, true)
    if (this.link.now()) this.tellAsks()
    void this.payOwed(env)
  }
  farDown(env: string): void {
    this.up.delete(env)
    this.seatMoved(env)
    this.asked.delete(env)
    const view = this.far.get(env)
    if (!view) return
    const e = new ServersError('unreachable', { on: this.deps.far.name(env), detail: 'it is not connected to Docket' })
    Object.assign(view, { error: { code: e.code, words: e.words }, since: Date.now(), sent: null })
    this.touch('live')
  }

  /** `peer.servers` from a registered computer, `from` by its socket: its service's push, or a call of one of its threads. */
  async peer(from: string, params: Extract<ClientRequest, { method: 'peer.servers' }>['params']): Promise<unknown> {
    if (this.deps.home() || !this.deps.far.mayServe(from)) throw new ServersError('refused', {}, 'Servers is not kept here for that computer.')
    if (params.op === 'call') {
      const read = requestOf(params.method, params.params)
      return this.asAgent({ who: 'agent', sessionId: farThread(from, params.sessionId), jobs: params.jobs ?? [] }, read.method, read.params as never)
    }
    const view = this.far.get(from)
    if (params.op === 'file') {
      const env = params.ask.env ?? this.deps.env
      const copy = view?.state && copyOf(params.ask, env, view.state)
      if (!copy) throw new ServersError('no-permission', { what: 'a file no copy names', on: this.nameOf(env) })
      const { up, stream } = this.deps.streams.expect(from, 'file')
      void stream.then((s) => this.fileFor(env, params.ask, copy.by, s).catch((err) => refuseFile(s, err))).catch((err: unknown) => this.log(`a file was not given: ${asServersError(err).code}`))
      return { up }
    }
    const push = params.push as ServicePush | { push: 'again' }
    if (push.push === 'settled') this.settled(push)
    else if (push.push === 'ended') this.tellThread(push.sessionId, endedLine(push, this.lists))
    else if (push.push === 'again' && view) void this.sendRows(from, true)
    else if (push.push === 'servers' && view?.state) {
      const next = applyServers(view.state, push)
      if (!next) void this.sendRows(from, true)
      else {
        view.state = next
        this.adoptLogins(from, next, view)
        const names = LISTS.filter((n) => push.change[n] !== undefined && n !== 'groups')
        this.touch(...names)
      }
    }
    return null
  }

  /** A key installed or replaced there changed how a server is signed in to: home's row, the one that counts, takes it. */
  private adoptLogins(env: string, there: ServersState, view: Far): void {
    const sent = view.sent ? (JSON.parse(view.sent) as { servers: ServersState['servers'] }).servers : []
    for (const s of there.servers) {
      const was = sent.find((r) => r.id === s.id)
      const own = this.link.now()?.state().servers.find((r) => r.id === s.id)
      if (!was || !own || own.reachFrom !== env || same(s.auth, was.auth) || !same(own.auth, was.auth)) continue
      void this.ask('servers.save', { id: s.id, patch: { auth: s.auth } }, { who: 'service' }).catch((err: unknown) => this.log(`a login was not kept: ${asServersError(err).code}`))
    }
  }

  // ── a computer that is not home ─────────────────────────────────────────

  /** `servers.far`, on the link this computer opened to its home; no other host is answered. */
  async serveFar(from: string, params: unknown): Promise<unknown> {
    const home = this.deps.home()
    if (!home || home.env !== from) throw new ServersError('refused', {}, 'This computer answers its home alone.')
    const read = FarParamsSchema.safeParse(params)
    if (!read.success) throw new ServersError('bad-request', { detail: read.error.issues[0]?.message })
    const args = read.data.args
    switch (args.op) {
      case 'web': {
        // one that cannot be had is this call's own error
        const stream = await this.openStream({ kind: 'tcp', webId: args.webId })
        void this.legHome(args.up, 'tcp').then(
          (home) => joinStreams(stream, home),
          (err: unknown) => {
            stream.close()
            this.log(`a web app's connection did not reach home: ${asServersError(err).code}`)
          }
        )
        return null
      }
      case 'asks':
        this.asks.set(args.asks as Ask[])
        this.homeOffers = args.offers ?? 'none'
        if (this.sayOffer()) this.sayOffers()
        return null
      case 'drop':
        for (const stream of args.streams) this.deps.streams.drop(stream)
        return null
      case 'tell':
        this.deps.threads.wake(args.sessionId, args.line)
        return null
      case 'file':
        // home's word on whose copy it is; the path is judged here, as every one is
        void this.legHome(args.up, 'file')
          .then((s) => this.fileFor(this.deps.env, args.ask, args.by, s).catch((err) => refuseFile(s, err)))
          .catch((err: unknown) => this.log(`a file did not reach home: ${asServersError(err).code}`))
        return null
      case 'rows': {
        // a computer that serves nothing starts nothing for it
        if (!args.rows.servers.length && !this.link.now() && !this.link.known()) return emptyServersState(ABSENT)
        const c = await this.link.need()
        await c.mirror(args.rows)
        this.sayUnsaid()
        return c.state()
      }
      case 'state':
        return (await this.link.need()).state()
      case 'sshConfig':
      case 'sshKeys':
        // his press at home, and no thread's: a thread's own call never becomes one of these
        if (args.by.who !== 'owner') throw new ServersError('his-press')
        return args.op === 'sshConfig' ? this.sshConfig() : this.sshKeys(args.files, args.by)
      case 'call': {
        const { method, params: p, by } = args.call
        const asked = requestOf(method, p)
        if (asked.method === 'servers.service.restart') throw new ServersError('his-press')
        const answer = await this.here(asked.method, asked.params as never, by)
        if (asked.method !== 'servers.terminal.attach') return answer
        const terminal = answer as ServiceAnswer<'servers.terminal.attach'>
        if (!args.near || !('done' in terminal)) return this.sendTerminal(terminal, args.up)
        const { stream, ticket } = this.give(terminal.done, { holder: { local: nearOf(from) }, connection: this })
        return { done: { ...terminal.done, ticket: '', near: { stream, ticket } } }
      }
    }
  }

  /** A terminal of this computer's service goes up to home; its own ticket stays here. */
  private sendTerminal(answer: ServiceAnswer<'servers.terminal.attach'>, up: UpStream | undefined): ServiceAnswer<'servers.terminal.attach'> {
    if (!('done' in answer) || !up) throw new ServersError('bad-request', { detail: 'a terminal needs a place to be sent' })
    const c = this.link.now()
    const { stream, ticket, kind } = answer.done
    void this.legHome(up, kind)
      .then(async (home) => {
        try {
          if (!c) throw new ServersError('service-away')
          joinStreams(await c.joinStream({ stream, ticket, kind }), home)
        } catch (err) {
          home.close()
          throw err
        }
      })
      .catch((err: unknown) => this.log(`a terminal did not reach home: ${asServersError(err).code}`))
    return { done: { ...answer.done, ticket: '' } }
  }

  private sayHome(push: ServicePush | { push: 'again' }): void {
    const home = this.deps.home()
    // a home that is away reads the whole when it is back
    void home?.request?.('peer.servers', { op: 'said', push }).catch(() => undefined)
  }
  private sayUnsaid(): void {
    const request = this.deps.home()?.request
    if (!request) return
    for (const push of this.unsaid.splice(0)) void request('peer.servers', { op: 'said', push }).catch(() => (this.unsaid = [...this.unsaid, push].slice(-OWED_MAX)))
  }
  /**
   * The link to a host is gone: lost, closed by its far end, replaced here for another key or address, or taken off the
   * list. What this computer gave its window on that host's word goes with it, whichever host is home by now. Home gives `near` to the key that link was made with and to no other, and
   * closes the link as that key is taken back; so no straight stream outlives the key it was asked with.
   */
  homeDown(env: string): void {
    this.deps.streams.end(nearOf(env))
  }
  /** Its link to home is up again. */
  homeUp(): void {
    this.sayUnsaid()
  }

  /** Docket quits: called while it still can, before the closing that may not finish. */
  leaving(installs: boolean): void {
    this.link.leaving(installs)
  }
  /** The app is about to be replaced on this computer (update.ts). */
  endForInstall(): void {
    this.link.endForInstall()
  }

  close(): void {
    this.shut = true
    this.watchers.clear()
    this.webs.stop()
    this.link.close()
  }
}

const ABSENT: ServersServiceState = { state: 'absent', why: serversWords('not-set-up'), build: null, updateWaits: false, startedAt: null }
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** A call another computer passed on, read again as a request of the contract. */
function requestOf(method: string, params: unknown): { method: ServersMethod; params: unknown } {
  const schema = ServersRequestSchemas.find((s) => s.shape.method.value === method)
  if (!schema || !Object.hasOwn(SERVERS_ANSWERS, method)) throw new ServersError('bad-request', { detail: 'no such request' })
  const read = schema.shape.params.safeParse(params)
  if (!read.success) throw new ServersError('bad-request', { detail: read.error.issues[0]?.message })
  return { method: method as ServersMethod, params: read.data }
}

/** Another computer's error in Servers' own words: what its service said, else that the way there failed. */
function farError(err: unknown, name: string): ServersError {
  const text = err instanceof Error ? err.message : String(err)
  const own = serversErrorOf(text)
  if (own) return new ServersError(own.code, {}, own.words)
  if (/unknown method/i.test(text)) return new ServersError('unreachable', { on: name, detail: 'its Docket is older and knows nothing of Servers' })
  // out already when the link went, or no answer in time: what it did there is not known
  if (answerLost(err)) return new ServersError('dropped', {}, `The link to ${name} dropped before it answered. What this did there is not known.`)
  return new ServersError('unreachable', { on: name, detail: err instanceof PeerOfflineError ? 'it is not connected to Docket' : text })
}

export async function handleServers(req: ClientRequest, host: ServersHost, caller: () => ServersCaller): Promise<{ handled: false } | { handled: true; result: unknown }> {
  if (!req.method.startsWith('servers.')) return { handled: false }
  const { method, params } = req as ServersRequest
  return { handled: true, result: (await host.call(method, params, caller())) ?? null }
}
