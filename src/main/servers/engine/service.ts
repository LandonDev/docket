import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { emptyServersState, ServersRequestSchemas, type ServerActor, type Server, type ServersParams, type ServerRun, type ServersAnswer, type ServersMethod, type ServersState, type ServerWait } from '@shared/contract-servers'
import { exactly, judge, movesServer, outdatesAsks, touched } from '@shared/servers/rules'
import { SERVICE_FEATURES, SERVICE_PROTOCOL, SERVICE_PROTOCOL_MIN, type MirrorRows, type ServerStream, type ServersService, type ServiceAnswer, type ServiceCall, type ServicePush, type ServiceStreamAsk, type ServiceWelcome, type StreamGrant } from '@shared/servers/service'
import { STREAM_TICKET_MS, type StreamKind } from '@shared/servers/wire'
import { asServersError, ServersError } from '@shared/servers/words'
import { handlerFor, HOST_METHODS, PARTS, type SecretStore, type ServicePart, type ServiceCtx } from '../parts'
import { Connections, type ConnectionsNeeds } from './connections'
import { insideOf, setInside } from './inside'
import { forgetMachine, withoutServer } from './lists'
import { Runs } from './runs'
import { Store } from './store'

/**
 * The Servers service itself (docs/agents/servers.md "1. Service engine"): it reads a call, judges it by its own rows,
 * keeps an ask for one that must wait, runs the part's handler, and writes down what was done. `openDoor` puts it on a
 * socket; the process around it is run.ts.
 */

/** Looks and small steps the record leaves out: it says what was done, not what was seen. */
const NOT_NOTED: ReadonlySet<ServersMethod> = new Set([
  'servers.state',
  'servers.record',
  'servers.test',
  'servers.run.output',
  'servers.terminal.attach',
  'servers.signIn.answer',
  'servers.terminal.drive',
  'servers.terminal.text',
  'servers.files.list',
  'servers.files.stat',
  'servers.files.find',
  'servers.files.space',
  'servers.pairs.test',
  'servers.web.ports',
  // written with what he decided on (`decide`)
  'servers.waits.decide'
])
/** An act allowed is told once it is over; a command that runs on is told as running after this long. */
const SETTLE_MS = 10_000
/** The read he allowed runs again for its thread this long: how a thread gets the words, and the rest of a long file. */
export const READ_AGAIN_MS = 10 * 60_000
/** Changes this close together go to the windows as one: a command on 50 servers is some 150 of them, each a whole list. */
const JOIN_MS = 30
/** Asks one thread may leave standing. */
export const WAITS_MOST = 50

const SCHEMAS = new Map(ServersRequestSchemas.map((s) => [s.shape.method.value as string, s.shape.params]))

export interface EngineOptions {
  /** its own folder, 0700 */
  dir: string
  build: string
  /** what this copy of it says beyond its build: which code it is (`codeFeature`) */
  features?: readonly string[]
  /** made over the service's own database, once it is open (keys/secretStore.ts) */
  secrets(at: { db: DatabaseSync; dir: string }): SecretStore
  /** Docket asked it to end */
  onEnd?(): void
  now?: () => number
  log?: (line: string) => void
  /** the parts it runs; a test names its own */
  parts?: readonly ServicePart[]
  limits?: Pick<ConnectionsNeeds, 'idleMs' | 'filesIdleMs' | 'openMost' | 'keepaliveMs' | 'tripsMs' | 'askMs' | 'apart'> & { graceMs?: number }
}

export class ServersEngine implements ServersService {
  readonly startedAt: number
  private rows: ServersState
  private readonly store: Store
  private readonly parts: readonly ServicePart[]
  private readonly svc: ServiceCtx
  private readonly connections: Connections
  private readonly runs: Runs
  private readonly now: () => number
  private readonly log: (line: string) => void
  private readonly listeners = new Set<(push: ServicePush) => void>()
  private readonly tickets = new Map<string, { stream: string; until: number; open: (stream: string) => ServerStream }>()
  private readonly ending = new AbortController()
  private readonly stops: (() => void | Promise<void>)[] = []
  private isMirror: boolean
  /** reads he allowed, by thread, server and file, until when */
  private readonly allowedReads = new Map<string, number>()
  /** what was said before anyone listened: the commands an older service left running, told as the first listener comes */
  private early: ServicePush[] | null = []
  /** what changed since the last push of rows; `rows.rev` is that push's already */
  private untold: Partial<Omit<ServersState, 'rev'>> | null = null
  private telling: NodeJS.Timeout | undefined
  private toldAt = 0

  constructor(private readonly o: EngineOptions) {
    this.now = o.now ?? Date.now
    this.log = o.log ?? (() => {})
    this.parts = o.parts ?? PARTS
    this.startedAt = this.now()
    this.store = new Store(o.dir)
    this.rows = { ...emptyServersState({ state: 'ready', why: null, build: o.build, updateWaits: false, startedAt: this.startedAt }), ...this.store.load() }
    this.isMirror = this.store.fact<boolean>('mirror') ?? false
    this.svc = {
      now: this.now,
      id: (kind) => `${kind}_${randomBytes(9).toString('hex')}`,
      db: this.store.db,
      dir: o.dir,
      state: () => this.rows,
      change: (patch) => this.change(patch),
      push: (push) => this.tell(push),
      note: (row) => this.store.note({ at: this.now(), ...row }),
      secrets: o.secrets({ db: this.store.db, dir: o.dir }),
      connect: (serverId, signal) => this.connections.connect(serverId, signal),
      reconnect: (serverId, signal) => this.connections.reconnect(serverId, signal),
      straight: async (fromId, toId, by) => (await this.parts.find((p) => p.straight)?.straight?.(fromId, toId, by, this.svc)) ?? null,
      grant: (kind, open) => this.grant(kind, open)
    }
    this.connections = new Connections({ svc: this.svc, mirrored: () => this.isMirror, ...o.limits })
    this.runs = new Runs(this.svc, this.store, this.connections, (waitId, why) => this.settle(waitId, false, why), o.limits?.graceMs)
    setInside(this.svc, {
      store: this.store,
      connections: this.connections,
      runs: this.runs,
      decide: (waitId, allow, by, thread) => this.decide(waitId, allow, by, thread),
      dropWaits: (serverIds, why) => {
        for (const key of this.allowedReads.keys()) if (serverIds.some((id) => key.includes(`\0${id}\0`))) this.allowedReads.delete(key)
        for (const w of this.rows.waits) if (w.serverIds.some((id) => serverIds.includes(id))) this.settle(w.id, false, why)
      },
      leaving: async (serverId) => void (await Promise.allSettled(this.parts.map((p) => p.leaving?.(serverId, this.svc)))),
      mirrored: () => this.isMirror
    })
    this.runs.recover()
    for (const part of this.parts) {
      const stop = part.start?.(this.svc)
      if (stop) this.stops.push(stop)
    }
    // a part that keeps its own rows may still hold those of a server removed since
    const here = new Set(this.rows.servers.map((s) => s.id))
    if (this.rows.terminals.some((t) => !here.has(t.serverId))) this.change({ terminals: this.rows.terminals.filter((t) => here.has(t.serverId)) })
  }

  // ── the service as its callers see it ───────────────────────────────────

  welcome(): ServiceWelcome {
    return { protocol: SERVICE_PROTOCOL, protocolMin: SERVICE_PROTOCOL_MIN, build: this.o.build, features: [...SERVICE_FEATURES, ...(this.o.features ?? [])], startedAt: this.startedAt }
  }
  state(): ServersState {
    this.flush()
    return this.rows
  }
  onPush(fn: (push: ServicePush) => void): () => void {
    this.listeners.add(fn)
    for (const push of this.early?.splice(0) ?? []) fn(push)
    this.early = null
    return () => void this.listeners.delete(fn)
  }

  async call<M extends ServersMethod>(call: ServiceCall<M>, signal?: AbortSignal): Promise<ServiceAnswer<M>> {
    const read = SCHEMAS.get(call.method)?.safeParse(call.params)
    // the reason names the field, never what stood in it
    if (!read?.success || HOST_METHODS.includes(call.method)) throw new ServersError('bad-request', { detail: read?.error?.issues[0]?.message })
    const asked = { ...call, params: read.data } as ServiceCall
    const judged = judge(asked, this.rows)
    if (judged.verdict === 'refuse') {
      this.note(asked, 'refused')
      throw judged.error
    }
    // whoever asked has the rows as his answer finds them, and an answer of all the rows has nothing left to come
    this.flush()
    try {
      if (judged.verdict === 'run' || this.mayReadAgain(asked)) return { done: (await this.run(asked, signal)) as ServersAnswer<M> }
      return { waits: this.ask(asked, judged) }
    } finally {
      this.flush()
    }
  }

  async stream(ask: ServiceStreamAsk): Promise<StreamGrant> {
    for (const part of this.parts) {
      const open = part.stream?.(ask, this.svc)
      if (open) return this.grant(ask.kind, open)
    }
    throw new ServersError('not-found', { what: ask.kind === 'tcp' ? 'such web app' : 'such file' })
  }

  join(stream: string, ticket: string): ServerStream | null {
    const held = this.tickets.get(ticket)
    this.tickets.delete(ticket)
    if (held?.stream !== stream || held.until < Date.now()) return null
    try {
      return held.open(stream)
    } catch (err) {
      this.log(`a stream did not open: ${asServersError(err).message}`)
      return null
    }
  }

  mirror({ servers, groups }: MirrorRows): void {
    if (!this.isMirror) {
      // this computer kept a list of its own until it had a home: it is put aside, with its passwords, not lost
      this.store.setFact('own-list', { servers: this.rows.servers, groups: this.rows.groups })
      for (const s of this.rows.servers) this.connections.close(s.id, 'gone')
      this.change({ servers: [], groups: [], waits: [], passes: [] })
      this.store.setFact('mirror', (this.isMirror = true))
    }
    const next = new Map(servers.map((s) => [s.id, s]))
    for (const was of this.rows.servers) {
      const now = next.get(was.id)
      if (now && !movesServer(was, now)) {
        if (outdatesAsks(was, now)) insideOf(this.svc).dropWaits([was.id], new ServersError('failed', { what: 'That request', detail: `${was.name} was set up anew before it was allowed` }))
        continue
      }
      forgetMachine(this.svc, was, new ServersError('failed', { what: 'That request', detail: `${was.name} was ${now ? 'pointed at another machine' : 'removed'} before it was allowed` }), now ? 'idle' : 'gone')
      if (now) this.change({ servers: this.rows.servers.map((s) => (s.id === was.id ? { ...s, facts: null, hasPassword: false } : s)) })
      else {
        this.store.dropOutput(this.rows.runs.filter((r) => r.serverId === was.id).map((r) => r.id))
        this.change(withoutServer(this.rows, was.id))
      }
    }
    // what this computer alone knows of a server stays its own
    const mine = (s: Server): Server => {
      const was = this.rows.servers.find((x) => x.id === s.id)
      return { ...s, hasPassword: was?.hasPassword ?? false, facts: was?.facts ?? null }
    }
    // set anew at home: a thread he allowed there before asks again
    const same = (id: string): boolean => {
      const [was, now] = [this.rows.servers.find((s) => s.id === id), next.get(id)]
      return !!was && !!now && was.access === now.access && JSON.stringify(was.jobs ?? null) === JSON.stringify(now.jobs ?? null)
    }
    this.change({ servers: servers.map(mine), groups, passes: this.rows.passes.filter((p) => same(p.serverId)) })
    this.flush()
  }

  /** Docket asked it to go: the door has answered already. systemd, or Docket, starts the next one. */
  end(): void {
    this.o.onEnd?.()
  }
  /** Whether ending it now would end something of his: what a service nobody uses any more is asked before it goes. */
  get inUse(): boolean {
    return this.runs.count > 0 || this.rows.terminals.some((t) => t.state === 'open' && !t.tmux) || this.rows.transfers.some((t) => t.state === 'running' || t.state === 'queued')
  }
  /** Connections open now, for the doctor's line. */
  get connected(): number {
    return this.connections.open
  }

  async stop(): Promise<void> {
    if (this.ending.signal.aborted) return
    await this.runs.end()
    this.ending.abort(new ServersError('service-away'))
    for (const stop of this.stops) {
      try {
        await stop()
      } catch (err) {
        this.log(`a part did not stop: ${asServersError(err).message}`)
      }
    }
    this.connections.closeAll()
    this.flush()
    this.listeners.clear()
    this.store.close()
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private async run(call: ServiceCall, signal?: AbortSignal, waitId?: string): Promise<unknown> {
    const ended = this.ending.signal
    // a thread that ends its own command or copy is not woken to hear of it
    if (call.by.who === 'agent') this.untell(call)
    try {
      const handler = handlerFor(call.method) as (params: unknown, call: unknown, svc: ServiceCtx) => unknown
      // what it was about may be gone with it, and is named as it was
      const { rows } = this
      const done = await handler(call.params, { by: call.by, signal: signal ? AbortSignal.any([signal, ended]) : ended, ...(waitId ? { waitId } : {}) }, this.svc)
      this.note(call, 'ok', rows)
      // what failed for want of this key or password may be asked again now
      if (call.method === 'servers.secret.set' || call.method.startsWith('servers.keys.')) this.connections.forgive()
      if (call.method === 'servers.secret.set') this.typed(call.params as ServersParams<'servers.secret.set'>)
      return done
    } catch (err) {
      this.note(call, 'failed')
      throw err
    }
  }

  /** An agent's act on Ask: kept until he decides, whatever becomes of the call or of this process. */
  private ask(call: ServiceCall, judged: { act: ServerWait['act']; serverIds: string[]; exactly: string }): ServerWait {
    const { sessionId } = call.by as { sessionId: string }
    const mine = this.rows.waits.filter((w) => w.sessionId === sessionId)
    // asked again while it stands: the same ask, not a second card
    const params = JSON.stringify(call.params)
    const same = mine.find((w) => w.act === judged.act && w.exactly === judged.exactly && JSON.stringify(this.store.callOf(w.id)?.params) === params)
    if (same) return same
    if (mine.length >= WAITS_MOST) throw new ServersError('failed', { what: 'Asking', detail: `${WAITS_MOST} requests of this thread wait for the owner already` })
    const wait: ServerWait = { id: this.svc.id('wait'), act: judged.act, serverIds: judged.serverIds, exactly: judged.exactly, sessionId, ...(call.method === 'servers.secret.ask' ? { of: (call as ServiceCall<'servers.secret.ask'>).params.of } : {}), askedAt: this.now() }
    this.store.keepCall(wait.id, call)
    if (call.method === 'servers.run') this.runs.row((call as ServiceCall<'servers.run'>).params, call.by, wait.id)
    this.change({ waits: [...this.rows.waits, wait] })
    this.note(call, 'asked')
    return wait
  }

  private decide(waitId: string, allow: boolean, by: ServerActor, thread = false): void {
    const wait = this.rows.waits.find((w) => w.id === waitId)
    const call = wait && this.store.callOf(waitId)
    if (!call) throw new ServersError('not-found', { what: 'such request' })
    // a yes is no password: he types it, and that answers the ask (`typed`)
    if (allow && wait.act === 'secret') throw new ServersError('bad-request', { detail: 'this one is answered by typing it' })
    this.store.note({ at: this.now(), by, act: call.method, serverId: wait.serverIds[0] ?? null, what: whatOf(call, this.rows), outcome: allow ? 'allowed' : 'refused' })
    const on = this.rows.servers.find((s) => s.id === wait.serverIds[0])?.name
    if (!allow) return this.settle(waitId, true, new ServersError('refused', { on }))
    // judged again: the server may be Off since, or the terminal another's
    const judged = judge(call, this.rows)
    if (judged.verdict === 'refuse') return this.settle(waitId, true, judged.error, true)
    this.take(waitId)
    // a yes to one of his own acts is for that act alone
    if (thread && wait.act !== 'owner') this.pass(wait, by)
    void this.run(call, undefined, waitId)
      .then(async (done) => (call.method === 'servers.run' ? this.runs.settled((done as ServerRun).id, SETTLE_MS) : done))
      .then(
        (result) => {
          if (call.method === 'servers.files.read') this.allowedReads.set(readKey(call), this.now() + READ_AGAIN_MS)
          // a command that runs on is told again when it ends
          const run = call.method === 'servers.run' ? (result as ServerRun) : call.method === 'servers.run.each' ? (result as ServersAnswer<'servers.run.each'>).runs[0] : null
          if (run) this.runs.tell(run.id)
          // the thread asks again for a file's words: they go to nobody who did not
          this.tell({ push: 'settled', wait, allowed: true, error: null, result: call.method === 'servers.files.read' ? null : (result ?? null) })
        },
        (err) => {
          const error = asServersError(err)
          this.failWaiting(waitId, 'failed', error)
          this.tell({ push: 'settled', wait, allowed: true, error: error.message, result: null })
        }
      )
  }

  /** His Allow for this thread: it may act on these servers from now on, and what it asked for there meanwhile runs too. */
  private pass(wait: ServerWait, by: ServerActor): void {
    const had = this.rows.passes
    const fresh = wait.serverIds.filter((id) => !had.some((p) => p.sessionId === wait.sessionId && p.serverId === id)).map((serverId) => ({ id: this.svc.id('pass'), sessionId: wait.sessionId, serverId, at: this.now() }))
    if (fresh.length) this.change({ passes: [...had, ...fresh] })
    for (const other of this.rows.waits) {
      const call = other.sessionId === wait.sessionId ? this.store.callOf(other.id) : null
      if (call && judge(call, this.rows).verdict === 'run') this.decide(other.id, true, by)
    }
  }

  private mayReadAgain(call: ServiceCall): boolean {
    return call.method === 'servers.files.read' && (this.allowedReads.get(readKey(call)) ?? 0) > this.now()
  }
  /** He typed a password or a passphrase: the threads that asked for it hear so. */
  private typed({ of, secret }: ServersParams<'servers.secret.set'>): void {
    if (secret === null) return
    for (const wait of this.rows.waits.filter((w) => w.act === 'secret')) {
      const asked = this.store.callOf(wait.id)?.params as ServersParams<'servers.secret.ask'> | undefined
      if (asked?.of.at !== of.at || asked.of.id !== of.id) continue
      this.take(wait.id)
      this.tell({ push: 'settled', wait, allowed: true, error: null, result: null })
    }
  }

  /** Answers an ask with no: his, or the service's own (`decided` false) when what it was about is gone. */
  private settle(waitId: string, decided: boolean, error: ServersError, allowed = false): void {
    const wait = this.rows.waits.find((w) => w.id === waitId)
    if (!wait) return
    this.take(waitId)
    this.failWaiting(waitId, decided && !allowed ? 'refused' : 'failed', error)
    this.tell({ push: 'settled', wait, allowed, error: error.message, result: null })
  }
  private take(waitId: string): void {
    this.store.dropCall(waitId)
    this.change({ waits: this.rows.waits.filter((w) => w.id !== waitId) })
  }
  private failWaiting(waitId: string, state: 'refused' | 'failed', error: ServersError): void {
    if (this.rows.runs.some((r) => r.waitId === waitId && r.state === 'waiting'))
      this.change({ runs: this.rows.runs.map((r) => (r.waitId === waitId && r.state === 'waiting' ? { ...r, state, error: error.words.slice(0, 500), endedAt: this.now() } : r)) })
  }

  private change(patch: Partial<Omit<ServersState, 'rev' | 'service'>>): void {
    // kept first: what a window is told is what a restart finds
    this.store.save(this.rows, patch)
    const { runs, transfers } = this.rows
    this.put(patch)
    if (patch.runs) this.runsOver(runs)
    if (patch.transfers)
      for (const t of patch.transfers) {
        if (!t.tell || t.by.who !== 'agent' || !COPY_STOPS.has(t.state) || transfers.find((x) => x.id === t.id)?.state === t.state) continue
        this.tell({ push: 'ended', sessionId: t.by.sessionId, runs: [], transfer: t })
      }
    for (const part of this.parts) part.changed?.(this.svc, patch)
  }
  /** Threads that stopped waiting for a command hear that it ended; for one on several servers once, with the last of them. */
  private runsOver(before: readonly ServerRun[]): void {
    const now = new Set(this.rows.runs.map((r) => r.id))
    const over = new Map(this.rows.runs.map((r) => [r.id, r.endedAt !== null]))
    // one whose server was removed went with it
    const gone = before.filter((r) => r.endedAt === null && !now.has(r.id)).map((r): ServerRun => ({ ...r, state: 'failed', error: 'Its server was removed.', endedAt: this.now() }))
    const told = new Set<string>()
    for (const was of before) {
      if (!was.tell || !was.sessionId || was.endedAt !== null || (over.get(was.id) ?? true) === false || (was.set && told.has(was.set))) continue
      const r = this.rows.runs.find((x) => x.id === was.id) ?? gone.find((x) => x.id === was.id)!
      if (!r.tell) continue
      const all = r.set ? [...this.rows.runs, ...gone].filter((x) => x.set === r.set) : [r]
      if (all.some((x) => x.endedAt === null)) continue
      if (r.set) told.add(r.set)
      this.tell({ push: 'ended', sessionId: was.sessionId, runs: all.map((x) => ({ ...x, command: x.command.slice(0, 500) })), transfer: null })
    }
  }
  private untell(call: ServiceCall): void {
    const p = call.params as { runId?: string; id?: string; act?: string }
    if (call.method === 'servers.run.stop' && this.rows.runs.some((r) => r.id === p.runId && r.tell)) this.change({ runs: this.rows.runs.map((r) => (r.id === p.runId ? { ...r, tell: false } : r)) })
    const ends = call.method === 'servers.transfers.act' && ['pause', 'stop', 'clear'].includes(p.act!)
    if (ends && this.rows.transfers.some((t) => t.id === p.id && t.tell)) this.change({ transfers: this.rows.transfers.map((t) => (t.id === p.id ? { ...t, tell: false } : t)) })
  }
  private put(change: Partial<Omit<ServersState, 'rev'>>): void {
    this.rows = { ...this.rows, ...change, rev: this.rows.rev + (this.untold ? 0 : 1) }
    this.untold = { ...this.untold, ...change }
    this.telling ??= setTimeout(() => this.flush(), Math.max(0, this.toldAt + JOIN_MS - Date.now()))
  }
  private flush(): void {
    clearTimeout(this.telling)
    this.telling = undefined
    if (!this.untold) return
    const change = this.untold
    this.untold = null
    this.toldAt = Date.now()
    this.tell({ push: 'servers', rev: this.rows.rev, change })
  }
  private tell(push: ServicePush): void {
    // the rows it speaks of go first
    if (push.push !== 'servers') this.flush()
    if (push.push === 'ended') this.early?.push(push)
    for (const fn of [...this.listeners]) fn(push)
  }

  private grant(kind: StreamKind, open: (stream: string) => ServerStream): StreamGrant {
    const at = Date.now()
    for (const [ticket, held] of this.tickets) if (held.until < at) this.tickets.delete(ticket)
    const stream = this.svc.id('stream')
    const ticket = randomBytes(32).toString('base64url')
    this.tickets.set(ticket, { stream, until: at + STREAM_TICKET_MS, open })
    return { stream, ticket, kind }
  }

  private note(call: ServiceCall, outcome: 'ok' | 'failed' | 'refused' | 'asked', rows = this.rows): void {
    if (call.by.who === 'service' || (outcome !== 'refused' && NOT_NOTED.has(call.method))) return
    // a row it made has its name now, and one it took away had it then
    const serverIds = touched(call.method, call.params, rows)
    const named = REMOVES.has(call.method) ? rows : this.rows
    this.store.note({ at: this.now(), by: call.by, act: call.method, serverId: serverIds[0] ?? null, what: whatOf(call, named), outcome })
  }
}

/** What these were about is gone once they are done. */
const REMOVES: ReadonlySet<ServersMethod> = new Set(['servers.remove', 'servers.group.remove', 'servers.keys.remove', 'servers.pairs.remove', 'servers.terminal.close', 'servers.web.close'])
/** Where a copy stops until someone acts: ended, or at a name that is taken. */
const COPY_STOPS: ReadonlySet<string> = new Set(['done', 'failed', 'stopped', 'clash'])
/** One thread's read of one file. */
const readKey = ({ by, params }: ServiceCall): string => {
  const { serverId, file } = params as ServersParams<'servers.files.read'>
  return `${by.who === 'agent' ? by.sessionId : ''}\0${serverId}\0${file}`
}

/** What a line of the record says of a call: the act itself, or the name of the row it was about. Never a secret. */
export function whatOf(call: ServiceCall, state: ServersState): string {
  const p = call.params as { id?: string; serverId?: string; patch?: Record<string, unknown>; name?: string; text?: string; of?: { at: string; id: string }; access?: string | null; jobs?: string[] | null; title?: string; runId?: string; terminalId?: string; lend?: string[] }
  const nameOf = (id: string | undefined): string => [...state.servers, ...state.groups, ...state.keys].find((r) => r.id === id)?.name ?? id ?? ''
  switch (call.method) {
    case 'servers.secret.set':
    case 'servers.secret.ask':
      return `${p.of?.at === 'key' ? 'passphrase' : 'password'} of ${nameOf(p.of?.id)}`
    case 'servers.keys.import':
    case 'servers.keys.make':
      return p.name ?? ''
    case 'servers.access.set':
      return `${nameOf(p.of?.id)}: ${p.access ?? 'as its group'}`
    case 'servers.jobs.set':
      return `${nameOf(p.of?.id)}: ${p.jobs ? `${p.jobs.length} jobs` : 'every thread'}`
    case 'servers.save':
      return `${p.id ? nameOf(p.id) : ''} ${Object.entries(p.patch ?? {}).map(([k, v]) => `${k} ${typeof v === 'string' || typeof v === 'number' ? v : JSON.stringify(v)}`).join(', ')}`.trim()
    case 'servers.remove':
    case 'servers.group.remove':
    case 'servers.keys.remove':
    case 'servers.hostKey.accept':
      return nameOf(p.id ?? p.serverId)
    // the file's name, never its words
    case 'servers.files.write':
      return exactly(call.method, call.params, state).split('\n')[0]
    case 'servers.terminal.type':
      // his own typing may be a password at a prompt; a thread's is what it did
      return call.by.who === 'agent' ? (p.text ?? '') : `${p.text?.length ?? 0} characters`
    case 'servers.terminal.open':
      return `${p.title ?? 'a terminal'}${p.lend ? ` that may sign in to ${p.lend.map(nameOf).join(', ')}` : ''}`
    case 'servers.terminal.rename':
      return p.title ?? 'a terminal'
    case 'servers.web.save':
    case 'servers.web.close':
    case 'servers.web.remove': {
      const web = state.web.find((w) => w.id === p.id)
      return web ? (web.name ?? `port ${web.port}`) : 'a web app'
    }
    case 'servers.terminal.close':
      return state.terminals.find((t) => t.id === p.terminalId)?.title ?? 'a terminal'
    case 'servers.run.stop':
      return state.runs.find((r) => r.id === p.runId)?.command ?? ''
    default: {
      const said = exactly(call.method, call.params, state)
      return said === call.method ? nameOf(p.id ?? p.serverId) : said
    }
  }
}

