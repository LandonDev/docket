import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { emptyServersState, ServersRequestSchemas, type ServerActor, type Server, type ServerRun, type ServersAnswer, type ServersMethod, type ServersState, type ServerWait } from '@shared/contract-servers'
import { exactly, judge, movesServer, touched } from '@shared/servers/rules'
import { SERVICE_FEATURES, SERVICE_PROTOCOL, SERVICE_PROTOCOL_MIN, type MirrorRows, type ServerStream, type ServersService, type ServiceAnswer, type ServiceCall, type ServicePush, type ServiceStreamAsk, type ServiceWelcome, type StreamGrant } from '@shared/servers/service'
import { STREAM_TICKET_MS, type StreamKind } from '@shared/servers/wire'
import { asServersError, ServersError } from '@shared/servers/words'
import { handlerFor, HOST_METHODS, PARTS, type SecretStore, type ServicePart, type ServiceCtx } from '../parts'
import { Connections, type ConnectionsNeeds } from './connections'
import { setInside } from './inside'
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
  'servers.terminal.drive',
  'servers.terminal.text',
  'servers.files.list',
  'servers.files.stat',
  'servers.files.find',
  'servers.files.space',
  // written with what he decided on (`decide`)
  'servers.waits.decide'
])
/** An act allowed is told once it is over; a command that runs on is told as running after this long. */
const SETTLE_MS = 10_000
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
  limits?: Pick<ConnectionsNeeds, 'idleMs' | 'openMost' | 'keepaliveMs'> & { graceMs?: number }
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
      straight: async (fromId, toId) => (await this.parts.find((p) => p.straight)?.straight?.(fromId, toId, this.svc)) ?? null,
      grant: (kind, open) => this.grant(kind, open)
    }
    this.connections = new Connections({ svc: this.svc, parts: this.parts, mirrored: () => this.isMirror, ...o.limits })
    this.runs = new Runs(this.svc, this.store, this.connections, (waitId, why) => this.settle(waitId, false, why), o.limits?.graceMs)
    setInside(this.svc, {
      store: this.store,
      connections: this.connections,
      runs: this.runs,
      decide: (waitId, allow, by, thread) => this.decide(waitId, allow, by, thread),
      dropWaits: (serverIds, why) => {
        for (const w of this.rows.waits) if (w.serverIds.some((id) => serverIds.includes(id))) this.settle(w.id, false, why)
      },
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
    return this.rows
  }
  onPush(fn: (push: ServicePush) => void): () => void {
    this.listeners.add(fn)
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
    if (judged.verdict === 'run') return { done: (await this.run(asked, signal)) as ServersAnswer<M> }
    return { waits: this.ask(asked, judged) }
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
      if (now && !movesServer(was, now)) continue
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
    this.listeners.clear()
    this.store.close()
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private async run(call: ServiceCall, signal?: AbortSignal, waitId?: string): Promise<unknown> {
    const ended = this.ending.signal
    try {
      const handler = handlerFor(call.method) as (params: unknown, call: unknown, svc: ServiceCtx) => unknown
      const done = await handler(call.params, { by: call.by, signal: signal ? AbortSignal.any([signal, ended]) : ended, ...(waitId ? { waitId } : {}) }, this.svc)
      this.note(call, 'ok')
      // what failed for want of this key or password may be asked again now
      if (call.method === 'servers.secret.set' || call.method.startsWith('servers.keys.')) this.connections.forgive()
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
    const wait: ServerWait = { id: this.svc.id('wait'), act: judged.act, serverIds: judged.serverIds, exactly: judged.exactly, sessionId, askedAt: this.now() }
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
    this.store.note({ at: this.now(), by, act: call.method, serverId: wait.serverIds[0] ?? null, what: wait.exactly, outcome: allow ? 'allowed' : 'refused' })
    const on = this.rows.servers.find((s) => s.id === wait.serverIds[0])?.name
    if (!allow) return this.settle(waitId, true, new ServersError('refused', { on }))
    // judged again: the server may be Off since, or the terminal another's
    const judged = judge(call, this.rows)
    if (judged.verdict === 'refuse') return this.settle(waitId, true, judged.error, true)
    this.take(waitId)
    if (thread) this.pass(wait, by)
    void this.run(call, undefined, waitId)
      .then(async (done) => (call.method === 'servers.run' ? this.runs.settled((done as ServerRun).id, SETTLE_MS) : done))
      .then(
        (result) => this.tell({ push: 'settled', wait, allowed: true, error: null, result: result ?? null }),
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
    this.put(patch)
  }
  private put(change: Partial<Omit<ServersState, 'rev'>>): void {
    this.rows = { ...this.rows, ...change, rev: this.rows.rev + 1 }
    this.tell({ push: 'servers', rev: this.rows.rev, change })
  }
  private tell(push: ServicePush): void {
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

  private note(call: ServiceCall, outcome: 'ok' | 'failed' | 'refused' | 'asked'): void {
    if (call.by.who === 'service' || (outcome !== 'refused' && NOT_NOTED.has(call.method))) return
    const serverIds = touched(call.method, call.params, this.rows)
    this.store.note({ at: this.now(), by: call.by, act: call.method, serverId: serverIds[0] ?? null, what: whatOf(call, this.rows), outcome })
  }
}

/** What a line of the record says of a call: the act itself, or the name of the row it was about. Never a secret. */
export function whatOf(call: ServiceCall, state: ServersState): string {
  const p = call.params as { id?: string; serverId?: string; patch?: Record<string, unknown>; name?: string; text?: string; of?: { at: string; id: string }; access?: string | null; jobs?: string[] | null; title?: string; runId?: string; terminalId?: string }
  const nameOf = (id: string | undefined): string => [...state.servers, ...state.groups, ...state.keys].find((r) => r.id === id)?.name ?? id ?? ''
  switch (call.method) {
    case 'servers.secret.set':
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
    case 'servers.terminal.type':
      // his own typing may be a password at a prompt; a thread's is what it did
      return call.by.who === 'agent' ? (p.text ?? '') : `${p.text?.length ?? 0} characters`
    case 'servers.terminal.open':
    case 'servers.terminal.rename':
      return p.title ?? 'a terminal'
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

