import {
  emptyServersState,
  RUN_KEEP_BYTES,
  SERVERS_EDIT_MAX_BYTES,
  SERVERS_PIECE_BYTES,
  ServersRequestSchemas,
  type Server,
  type ServerActor,
  type ServerFile,
  type ServerGroup,
  type ServerHostKey,
  type ServerKey,
  type ServerPair,
  type ServerRun,
  type ServersAnswer,
  type ServersMethod,
  type ServersParams,
  type ServersState,
  type ServerWeb,
  type ServerTerminal,
  type ServerTransfer,
  type ServerWait,
  type TransferPlace
} from '../contract-servers'
import { accessFor, accessOf, afterMove, aliasFor, jobsOf, judge, movesServer, neededBy, passesAfter } from './rules'
import { SERVICE_FEATURES, SERVICE_PROTOCOL, SERVICE_PROTOCOL_MIN, type MirrorRows, type ServerStream, type ServersService, type ServiceAnswer, type ServiceCall, type ServicePush, type ServiceStreamAsk, type ServiceWelcome, type StreamGrant } from './service'
import { StreamPair } from './streamPair'
import { DATABASE_PORTS, webClosed, webOpened, webPut } from './web'
import type { StreamKind } from './wire'
import { ServersError, type ServersErrorCode } from './words'

/**
 * A Servers service with no SSH behind it, for tests of the host and of the screens (docs/agents/servers.md "The fake").
 * It keeps to the contract and judges every call by the same rules as the real one; its machines are a few files and a
 * shell of a dozen words in memory. Wire-safe, so a preview page runs it in the browser. Never imported by the app
 * itself (contract-servers' own tests hold that).
 *
 * Its levers stand for what a test cannot ask of a real machine on cue: `fail`, `offerHostKey`, `drop`, `hold`.
 */

const enc = new TextEncoder()
const dec = new TextDecoder()
export const toBase64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}
export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

interface FakeFile {
  kind: 'file' | 'folder'
  bytes: Uint8Array
  mode: number
  modifiedAt: number
  /** a link, and where it points */
  target?: string
  owner?: string
}
type Disk = Map<string, FakeFile>

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/'
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const HOME = '/home/fake'
export function realPath(path: string, from = HOME): string {
  const whole = path === '~' ? HOME : path.startsWith('~/') ? `${HOME}/${path.slice(2)}` : path.startsWith('/') ? path : `${from}/${path}`
  const out: string[] = []
  for (const part of whole.split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return `/${out.join('/')}`
}

interface FakeShell {
  codes: string
  seq: number
  typed: string
  folder: string
  viewers: Map<string, StreamPair>
}

export interface FakeOptions {
  now?: () => number
  /** the rows it starts with; see `sampleServers` */
  state?: Partial<Omit<ServersState, 'rev' | 'service'>>
  build?: string
  /** beyond what this build's service does (service.ts `codeFeature`) */
  features?: readonly string[]
  /** before each id it makes, so two fakes make no id alike, as two real services never do */
  ids?: string
  /** what `end` does: a process of its own exits */
  onEnd?: () => void
}

type Handlers = { [M in ServersMethod]: (params: ServersParams<M>, by: ServerActor) => ServersAnswer<M> | Promise<ServersAnswer<M>> }

export class FakeServers implements ServersService {
  private rows: ServersState
  private readonly now: () => number
  private count = 0
  private readonly listeners = new Set<(push: ServicePush) => void>()
  private readonly disks = new Map<string, Disk>()
  private readonly shells = new Map<string, FakeShell>()
  private readonly output = new Map<string, { text: string; dropped: number }>()
  private readonly tickets = new Map<string, { stream: string; make: () => ServerStream }>()
  private readonly waiting = new Map<string, { call: ServiceCall; run: () => Promise<unknown> }>()
  private readonly failing = new Map<string, ServersErrorCode>()
  private readonly fileAsks = new Map<string, (near: ServerStream) => void>()
  private readonly secretAsks = new Map<string, string>()
  private readonly readAsks = new Map<string, string>()
  /** reads he allowed, which run again for their thread */
  private readonly allowedReads = new Set<string>()
  private held: { release: Promise<void>; go: () => void } | null = null
  /** Who signed in with what, for a test to look at: never a secret's words, only that one was given. */
  readonly secrets = new Set<string>()
  readonly record: ServersAnswer<'servers.record'>['rows'] = []

  constructor(private readonly options: FakeOptions = {}) {
    this.now = options.now ?? Date.now
    this.rows = { ...emptyServersState({ state: 'ready', why: null, build: options.build ?? 'fake', updateWaits: false, startedAt: this.now() }), ...structuredClone(options.state ?? {}) }
    for (const t of this.rows.terminals) if (t.state === 'open') this.shell(t.id)
  }

  // ── levers ──────────────────────────────────────────────────────────────

  /** Every connection to this server fails so from now on; null heals it. */
  fail(serverId: string, code: ServersErrorCode | null): void {
    if (code) this.failing.set(serverId, code)
    else this.failing.delete(serverId)
  }
  /** The server shows another identity from now on. */
  offerHostKey(serverId: string, fingerprint: string): void {
    this.fail(serverId, 'host-key-changed')
    this.put({ hostKeys: this.rows.hostKeys.map((k) => (k.serverId === serverId ? { ...k, changed: { type: 'ssh-ed25519', fingerprint, at: this.now() } } : k)) })
  }
  /** The connection drops: its terminals and commands end, as they would. */
  drop(serverId: string): void {
    this.live(serverId, 'failed', 'dropped')
    for (const t of this.rows.terminals) if (t.serverId === serverId && t.state === 'open') this.endTerminal(t.id, null, 'The connection dropped.')
  }
  /** Calls wait until `release`, for a screen's loading face. */
  hold(): void {
    let go = (): void => {}
    const release = new Promise<void>((resolve) => (go = resolve))
    this.held = { release, go }
  }
  release(): void {
    this.held?.go()
    this.held = null
  }
  /** Puts a file on a server, its folders with it. */
  file(serverId: string, path: string, text: string | Uint8Array): void {
    const disk = this.disk(serverId)
    this.folder(disk, parentOf(path))
    disk.set(path, { kind: 'file', bytes: typeof text === 'string' ? enc.encode(text) : text, mode: 0o644, modifiedAt: this.now() })
  }
  readFile(serverId: string, path: string): string | null {
    const f = this.disk(serverId).get(path)
    return f?.kind === 'file' ? dec.decode(f.bytes) : null
  }

  // ── the service ─────────────────────────────────────────────────────────

  welcome(): ServiceWelcome {
    return { protocol: SERVICE_PROTOCOL, protocolMin: SERVICE_PROTOCOL_MIN, build: this.options.build ?? 'fake', features: [...SERVICE_FEATURES, ...(this.options.features ?? [])], startedAt: this.rows.service.startedAt ?? 0 }
  }
  state(): ServersState {
    return structuredClone(this.rows)
  }
  onPush(fn: (push: ServicePush) => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  async call<M extends ServersMethod>(call: ServiceCall<M>, signal?: AbortSignal): Promise<ServiceAnswer<M>> {
    const schema = ServersRequestSchemas.find((s) => s.shape.method.value === call.method)
    const read = schema?.shape.params.safeParse(call.params)
    if (!read?.success) throw new ServersError('bad-request', { detail: read?.error.issues[0]?.message })
    const asked = { ...call, params: read.data as ServersParams<M> }
    if (this.held) await this.held.release
    signal?.throwIfAborted()
    const judged = judge(asked, this.rows)
    if (judged.verdict === 'refuse') {
      this.note(asked, 'refused')
      throw judged.error
    }
    const again = asked.method === 'servers.files.read' ? readKey(asked) : null
    if (judged.verdict === 'run' || (again && this.allowedReads.has(again))) return { done: await this.run(asked) }
    // An agent's act on Ask: it stays until he decides, whatever becomes of the call.
    const wait: ServerWait = { id: this.id('wait'), act: judged.act, serverIds: judged.serverIds, exactly: judged.exactly, sessionId: (call.by as { sessionId: string }).sessionId, ...(asked.method === 'servers.secret.ask' ? { of: (asked.params as ServersParams<'servers.secret.ask'>).of } : {}), askedAt: this.now() }
    this.waiting.set(wait.id, { call: asked as ServiceCall, run: () => this.run(asked) })
    if (again) this.readAsks.set(wait.id, again)
    if (asked.method === 'servers.secret.ask') {
      const { of } = asked.params as ServersParams<'servers.secret.ask'>
      this.secretAsks.set(wait.id, `${of.at}:${of.id}`)
    }
    if (asked.method === 'servers.run') this.put({ runs: [...this.rows.runs, this.newRun(asked.params as ServersParams<'servers.run'>, call.by, wait.id)] })
    this.put({ waits: [...this.rows.waits, wait] })
    this.note(asked, 'asked')
    return { waits: wait }
  }

  async stream(ask: ServiceStreamAsk): Promise<StreamGrant> {
    if (ask.kind === 'tcp' && !this.rows.web.some((w) => w.id === ask.webId)) throw new ServersError('not-found', { what: 'such web app' })
    return this.grant(ask.kind, () => {
      const s = new StreamPair(ask.kind)
      const asked = ask.kind === 'file' ? this.fileAsks.get(ask.ask) : undefined
      if (ask.kind === 'file' && asked) {
        this.fileAsks.delete(ask.ask)
        asked(s.near)
        return s.far
      }
      // a web app that answers what it was sent, and a file end that takes all it is given
      s.near.onFrame((f) => {
        if (f.type !== 'data') return
        s.near.send({ type: 'ack', upTo: f.offset + f.bytes.length })
        if (ask.kind === 'tcp') s.near.send(f)
      })
      return s.far
    })
  }
  mirror(rows: MirrorRows): void {
    const own = (s: Server): Server => {
      const had = this.rows.servers.find((r) => r.id === s.id)
      return had && !movesServer(had, s) ? { ...s, hasPassword: had.hasPassword, facts: had.facts } : { ...s, hasPassword: false, facts: null }
    }
    const servers = structuredClone(rows.servers).map(own)
    const left = (id: string): boolean => servers.some((s) => s.id === id)
    this.put({ servers, groups: structuredClone(rows.groups), live: this.rows.live.filter((l) => left(l.serverId)), hostKeys: this.rows.hostKeys.filter((k) => left(k.serverId)) })
  }
  end(): void {
    this.options.onEnd?.()
  }
  /** The service asks for a file of a computer, as a transfer does; its stream's near end is this one. */
  askFile(push: { ask: string; file: string; write: boolean; offset: number; env?: string; replace?: boolean }): Promise<ServerStream> {
    return new Promise((resolve) => {
      this.fileAsks.set(push.ask, resolve)
      for (const fn of this.listeners) fn({ push: 'file', ...push })
    })
  }
  join(stream: string, ticket: string): ServerStream | null {
    const held = this.tickets.get(ticket)
    this.tickets.delete(ticket)
    return held?.stream === stream ? held.make() : null
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private id(kind: string): string {
    return `${kind}_${this.options.ids ?? ''}${++this.count}`
  }
  private grant(kind: StreamKind, make: (stream: string) => ServerStream): StreamGrant {
    const stream = this.id('stream')
    const ticket = this.id('ticket')
    this.tickets.set(ticket, { stream, make: () => make(stream) })
    return { stream, ticket, kind }
  }
  private put(change: Partial<Omit<ServersState, 'rev'>>): void {
    this.rows = { ...this.rows, ...change, rev: this.rows.rev + 1 }
    for (const fn of this.listeners) fn(structuredClone({ push: 'servers', rev: this.rows.rev, change }))
  }
  private note(call: { method: ServersMethod; params: unknown; by: ServerActor }, outcome: (typeof this.record)[number]['outcome']): void {
    const p = call.params as { serverId?: string; id?: string; command?: string }
    this.record.push({ seq: this.record.length + 1, at: this.now(), by: call.by, act: call.method, serverId: p.serverId ?? null, what: p.command ?? p.id ?? '', outcome })
  }
  private async run<M extends ServersMethod>(call: ServiceCall<M>): Promise<ServersAnswer<M>> {
    try {
      const done = await (this.handlers[call.method] as unknown as Handlers[M])(call.params, call.by)
      this.note(call, 'ok')
      return done
    } catch (err) {
      this.note(call, 'failed')
      throw err
    }
  }

  private server(id: string): Server {
    const server = this.rows.servers.find((s) => s.id === id)
    if (!server) throw new ServersError('not-found', { what: 'such server' })
    return server
  }
  private live(serverId: string, state: 'idle' | 'ready' | 'failed', code?: ServersErrorCode): void {
    const error = code ? { code, words: new ServersError(code, { on: this.server(serverId).name }).words } : null
    this.put({ live: [...this.rows.live.filter((l) => l.serverId !== serverId), { serverId, state, error, latencyMs: state === 'ready' ? 1 : null, since: this.now() }] })
  }
  /** Connects, as the first use of a server does: takes its host key once, and fails as `fail` says. */
  private connect(serverId: string): Server {
    const server = this.server(serverId)
    const code = this.failing.get(serverId) ?? (server.auth.by === 'password' && !server.hasPassword ? 'no-login' : null)
    if (code) {
      this.live(serverId, 'failed', code)
      throw new ServersError(code, { on: server.name })
    }
    if (!this.rows.hostKeys.some((k) => k.serverId === serverId))
      this.put({ hostKeys: [...this.rows.hostKeys, { serverId, trusted: { type: 'ssh-ed25519', fingerprint: `SHA256:fake-${serverId}`, at: this.now(), by: 'first' }, changed: null }] })
    if (!this.rows.live.some((l) => l.serverId === serverId && l.state === 'ready')) this.live(serverId, 'ready')
    return server
  }
  private change<T extends { id: string }>(list: 'servers' | 'groups' | 'keys' | 'pairs' | 'terminals' | 'runs' | 'transfers' | 'web', id: string, patch: Partial<T>): T {
    const rows = this.rows[list] as unknown as T[]
    const row = { ...rows.find((r) => r.id === id)!, ...patch }
    this.put({ [list]: rows.map((r) => (r.id === id ? row : r)) })
    return row
  }

  private setAt(of: { at: 'server' | 'group'; id: string }, patch: Pick<Partial<Server>, 'access' | 'jobs'>): null {
    if (of.at === 'server') this.server(of.id)
    this.change<Server>(of.at === 'server' ? 'servers' : 'groups', of.id, patch)
    this.put({ passes: passesAfter(of, this.rows) })
    return null
  }
  private folder(disk: Disk, path: string): void {
    if (path !== '/') this.folder(disk, parentOf(path))
    if (!disk.has(path)) disk.set(path, { kind: 'folder', bytes: new Uint8Array(), mode: 0o755, modifiedAt: this.now() })
  }
  private disk(serverId: string): Disk {
    let disk = this.disks.get(serverId)
    if (!disk) {
      this.disks.set(serverId, (disk = new Map()))
      this.folder(disk, HOME)
      this.folder(disk, '/etc')
      disk.set('/etc/hostname', { kind: 'file', bytes: enc.encode(`${serverId}\n`), mode: 0o644, modifiedAt: this.now() })
    }
    return disk
  }
  private at(serverId: string, path: string, kind?: 'file' | 'folder'): { disk: Disk; path: string; file: FakeFile } {
    const disk = this.disk(serverId)
    const real = realPath(path)
    const file = disk.get(real)
    if (!file || (kind && file.kind !== kind)) throw new ServersError('no-file', { what: real })
    return { disk, path: real, file }
  }
  private entry(serverId: string, path: string, f: FakeFile): ServerFile {
    return { name: nameOf(path) || '/', kind: f.target === undefined ? f.kind : 'link', leadsTo: f.target === undefined ? null : 'other', target: f.target ?? null, size: f.bytes.length, modifiedAt: f.modifiedAt, mode: f.mode, owner: f.owner ?? this.server(serverId).user, group: null }
  }
  private under(disk: Disk, path: string): string[] {
    return [...disk.keys()].filter((p) => p === path || p.startsWith(path === '/' ? '/' : `${path}/`))
  }
  private version = (f: FakeFile): string => `${f.bytes.length}-${f.modifiedAt}`

  /** A dozen words of a shell: enough for a test or a preview to look real. */
  private shellRun(serverId: string, command: string, folder: string): { text: string; code: number; folder: string } {
    const disk = this.disk(serverId)
    const [word, ...rest] = command.trim().split(/\s+/)
    const arg = rest.join(' ')
    const at = realPath(arg || '.', folder)
    const ok = (text: string, to = folder): { text: string; code: number; folder: string } => ({ text, code: 0, folder: to })
    switch (word) {
      case undefined:
      case '':
      case 'true':
        return ok('')
      case 'echo':
        return ok(`${arg.replace(/^(['"])(.*)\1$/, '$2')}\n`)
      case 'pwd':
        return ok(`${folder}\n`)
      case 'whoami':
        return ok(`${this.server(serverId).user}\n`)
      case 'hostname':
        return ok(`${this.server(serverId).name}\n`)
      case 'cd':
        return disk.get(at)?.kind === 'folder' ? ok('', at) : { text: `cd: ${arg}: No such file or directory\n`, code: 1, folder }
      case 'ls':
        return ok(this.under(disk, at).filter((p) => p !== at && parentOf(p) === at).map((p) => `${nameOf(p)}\n`).sort().join(''))
      case 'cat': {
        const f = disk.get(at)
        return f?.kind === 'file' ? ok(dec.decode(f.bytes)) : { text: `cat: ${arg}: No such file or directory\n`, code: 1, folder }
      }
      case 'exit':
        return { text: '', code: Number(arg) || 0, folder }
      default:
        return { text: `${word}: command not found\n`, code: 127, folder }
    }
  }

  private newRun(p: ServersParams<'servers.run'>, by: ServerActor, waitId: string | null): ServerRun {
    const row: ServerRun = {
      id: this.id('run'), serverId: p.serverId, command: p.command, folder: p.folder ?? null, ...(p.lend ? { lends: p.lend } : {}), sessionId: by.who === 'agent' ? by.sessionId : (p.sessionId ?? null),
      state: waitId ? 'waiting' : 'running', waitId, exit: null, signal: null, error: null, bytes: 0, by, startedAt: this.now(), endedAt: null
    }
    return row
  }

  private shell(terminalId: string, folder = HOME): FakeShell {
    let shell = this.shells.get(terminalId)
    if (!shell) {
      const t = this.rows.terminals.find((x) => x.id === terminalId)!
      this.shells.set(terminalId, (shell = { codes: '', seq: 0, typed: '', folder, viewers: new Map() }))
      this.change<ServerTerminal>('terminals', terminalId, { folder })
      this.print(terminalId, this.prompt(t.serverId, shell))
    }
    return shell
  }
  private prompt(serverId: string, shell: FakeShell): string {
    const s = this.server(serverId)
    return `\u001b[32m${s.user}@${s.name}\u001b[0m:${shell.folder.replace(HOME, '~')}$ `
  }
  /** Output as a server's shell sends it: `\n` is `\r\n`. Its viewers hear it with the stream's own count. */
  print(terminalId: string, text: string): void {
    const shell = this.shell(terminalId)
    const codes = text.replace(/\r?\n/g, '\r\n')
    const bytes = enc.encode(codes)
    const seq = shell.seq
    shell.codes = (shell.codes + codes).slice(-RUN_KEEP_BYTES)
    shell.seq += bytes.length
    for (const v of shell.viewers.values()) v.near.send({ type: 'output', seq, bytes })
  }
  private type(terminalId: string, text: string): void {
    const t = this.rows.terminals.find((x) => x.id === terminalId)!
    const shell = this.shell(terminalId)
    for (const ch of text.replace(/\r\n/g, '\r')) {
      if (ch === '\r' || ch === '\n') {
        const line = shell.typed
        shell.typed = ''
        this.print(terminalId, '\n')
        const ran = this.shellRun(t.serverId, line, shell.folder)
        if (shell.folder !== ran.folder) this.change<ServerTerminal>('terminals', terminalId, { folder: ran.folder })
        shell.folder = ran.folder
        this.print(terminalId, ran.text)
        if (/^exit\b/.test(line.trim())) return this.endTerminal(terminalId, ran.code, null)
        this.print(terminalId, this.prompt(t.serverId, shell))
      } else if (ch === '\u007f') {
        if (shell.typed) this.print(terminalId, '\b \b')
        shell.typed = shell.typed.slice(0, -1)
      } else if (ch === '\u0003') {
        shell.typed = ''
        this.print(terminalId, `^C\n${this.prompt(t.serverId, shell)}`)
      } else if (ch >= ' ') {
        shell.typed += ch
        this.print(terminalId, ch)
      }
    }
  }
  private endTerminal(id: string, code: number | null, why: string | null): void {
    const shell = this.shells.get(id)
    this.change<ServerTerminal>('terminals', id, { state: 'ended', driver: null, viewers: 0, ended: { code, signal: null, why, at: this.now() } })
    for (const v of shell?.viewers.values() ?? []) {
      v.near.send({ type: 'end', end: { code, error: why ? 'dropped' : null, words: why } })
      v.near.close()
    }
    shell?.viewers.clear()
  }
  private openTerminal(id: string): ServerTerminal {
    const t = this.rows.terminals.find((x) => x.id === id)
    if (!t) throw new ServersError('not-found', { what: 'such terminal' })
    if (t.state === 'ended') throw new ServersError('ended')
    return t
  }
  private tellDriver(t: ServerTerminal): void {
    for (const [stream, v] of this.shell(t.id).viewers) v.near.send({ type: 'driver', mine: t.driver?.who === 'owner' && t.driver.stream === stream, driver: t.driver })
  }
  private watch(terminalId: string, stream: string): ServerStream {
    const s = new StreamPair('terminal')
    const shell = this.shell(terminalId)
    const t = this.openTerminal(terminalId)
    shell.viewers.set(stream, s)
    s.near.send({ type: 'screen', seq: shell.seq, cols: t.cols, rows: t.rows, codes: shell.codes })
    this.tellDriver(this.change<ServerTerminal>('terminals', terminalId, { viewers: shell.viewers.size }))
    const mine = (): boolean => {
      const d = this.rows.terminals.find((x) => x.id === terminalId)?.driver
      return d?.who === 'owner' && d.stream === stream
    }
    s.near.onFrame((f) => {
      if (f.type === 'ping') s.near.send({ type: 'pong', nonce: f.nonce })
      else if (f.type === 'redraw') s.near.send({ type: 'screen', seq: shell.seq, cols: t.cols, rows: t.rows, codes: shell.codes })
      else if (!mine()) return
      else if (f.type === 'input') this.type(terminalId, dec.decode(f.bytes))
      else if (f.type === 'resize') {
        this.change<ServerTerminal>('terminals', terminalId, { cols: f.cols, rows: f.rows })
        for (const v of shell.viewers.values()) v.near.send({ type: 'size', cols: f.cols, rows: f.rows })
      }
    })
    s.near.onClose(() => {
      if (!shell.viewers.delete(stream) || this.rows.terminals.find((x) => x.id === terminalId)?.state !== 'open') return
      this.tellDriver(this.change<ServerTerminal>('terminals', terminalId, { viewers: shell.viewers.size, ...(mine() ? { driver: null } : {}) }))
    })
    return s.far
  }

  private newKey(p: { name: string; kind?: 'ed25519' | 'rsa'; heldAt?: string | null }, from: 'made' | 'imported', by: ServerActor, locked = false): ServerKey {
    const id = this.id('key')
    const key: ServerKey = {
      id, name: p.name, kind: p.kind ?? 'ed25519', fingerprint: `SHA256:fake-${id}`, publicKey: `ssh-ed25519 AAAAfake${id} ${p.name}`, heldAt: p.heldAt ?? null,
      from, locked, installs: [], createdBy: by, createdAt: this.now(), lastUsedAt: null
    }
    this.put({ keys: [...this.rows.keys, key] })
    return key
  }
  private key(id: string): ServerKey {
    const key = this.rows.keys.find((k) => k.id === id)
    if (!key) throw new ServersError('not-found', { what: 'such key' })
    return key
  }
  private placeFiles(place: TransferPlace): { name: string; files: [string, FakeFile][] } {
    // a computer's own files are not the service's to read; the fake says one small file stands there
    if (place.at === 'computer') return { name: nameOf(place.file), files: [['', { kind: 'file', bytes: enc.encode('from this computer\n'), mode: 0o644, modifiedAt: this.now() }]] }
    const { disk, path } = this.at(place.serverId, place.file)
    return { name: nameOf(path), files: this.under(disk, path).map((p) => [p.slice(path.length), disk.get(p)!]) }
  }
  private copy(t: ServerTransfer): ServerTransfer {
    const sources = t.from.map((f) => this.placeFiles(f))
    const to = t.to.at === 'server' ? this.at(t.to.serverId, t.to.file, 'folder') : null
    const clashes = to ? sources.map((s) => s.name).filter((n) => to.disk.has(`${to.path}/${n}`)) : []
    if (clashes.length && t.clash === 'ask') return this.change<ServerTransfer>('transfers', t.id, { state: 'clash', clashes })
    let files = 0
    let bytes = 0
    for (const s of sources) {
      const there = clashes.includes(s.name)
      if (there && t.clash === 'skip') continue
      const name = there && t.clash === 'both' ? `${s.name} 2` : s.name
      for (const [rest, f] of s.files) {
        to?.disk.set(`${to.path}/${name}${rest}`.replace(/\/{2,}/g, '/'), { ...f })
        if (f.kind === 'file') files++
        bytes += f.bytes.length
      }
    }
    return this.change<ServerTransfer>('transfers', t.id, { state: 'done', clashes: [], files, totalFiles: files, bytes, totalBytes: bytes, now: null, endedAt: this.now() })
  }

  private readonly handlers: Handlers = {
    'servers.state': () => this.state(),
    'servers.service.restart': () => this.rows.service,
    'servers.save': ({ id, patch }, by) => {
      if (id) {
        const before = this.server(id)
        const moved = movesServer(before, patch)
        if (moved) this.put({ hostKeys: this.rows.hostKeys.filter((k) => k.serverId !== id), live: this.rows.live.filter((l) => l.serverId !== id) })
        return this.change<Server>('servers', id, { ...patch, ...(moved ? afterMove(before, this.rows.groups) : {}), updatedAt: this.now() })
      }
      if (!patch.host || !patch.user) throw new ServersError('bad-request', { detail: 'a server needs an address and a login' })
      const server: Server = {
        id: this.id('server'), name: patch.name ?? patch.host, host: patch.host, port: patch.port ?? 22, user: patch.user, auth: patch.auth ?? { by: 'password' }, hasPassword: false,
        groupId: patch.groupId ?? null, access: null, reachFrom: patch.reachFrom ?? null, via: patch.via ?? null, startIn: patch.startIn ?? null, facts: null,
        position: patch.position ?? this.rows.servers.length, createdBy: by, createdAt: this.now(), updatedAt: this.now()
      }
      this.put({ servers: [...this.rows.servers, server] })
      return server
    },
    'servers.remove': ({ id }) => {
      const needed = neededBy(this.server(id), this.rows.servers)
      if (needed) throw needed
      for (const t of this.rows.terminals) if (t.serverId === id && t.state === 'open') this.endTerminal(t.id, null, 'The server was removed.')
      this.put({
        servers: this.rows.servers.filter((s) => s.id !== id),
        live: this.rows.live.filter((l) => l.serverId !== id),
        hostKeys: this.rows.hostKeys.filter((k) => k.serverId !== id),
        pairs: this.rows.pairs.filter((p) => p.fromId !== id && p.toId !== id),
        web: this.rows.web.filter((w) => w.serverId !== id)
      })
      return null
    },
    'servers.group.save': ({ id, name, position }) => {
      if (id && !this.rows.groups.some((g) => g.id === id)) throw new ServersError('not-found', { what: 'such group' })
      if (id) return this.change<ServerGroup>('groups', id, { ...(name ? { name } : {}), ...(position === undefined ? {} : { position }) })
      if (!name) throw new ServersError('bad-request', { detail: 'a group needs a name' })
      const group = { id: this.id('group'), name, access: null, position: position ?? this.rows.groups.length }
      this.put({ groups: [...this.rows.groups, group] })
      return group
    },
    'servers.group.remove': ({ id }) => {
      this.put({ groups: this.rows.groups.filter((g) => g.id !== id), servers: this.rows.servers.map((s) => (s.groupId === id ? { ...s, access: accessOf(s, this.rows.groups), jobs: jobsOf(s, this.rows.groups) as Server['jobs'], groupId: null } : s)) })
      return null
    },
    'servers.test': ({ id }) => {
      const hostKey = (): ServerHostKey | null => this.rows.hostKeys.find((k) => k.serverId === id) ?? null
      try {
        this.connect(id)
      } catch (err) {
        const e = err as ServersError
        if (e.code === 'not-found') throw err
        return { ok: false, error: { code: e.code, words: e.words }, latencyMs: null, hostKey: hostKey(), facts: null }
      }
      const facts = { os: 'Fake Linux', tar: true, tmux: true, readAt: this.now() }
      this.change<Server>('servers', id, { facts })
      return { ok: true, error: null, latencyMs: 1, hostKey: hostKey(), facts }
    },
    'servers.disconnect': ({ id }) => {
      this.server(id)
      for (const t of this.rows.terminals) if (t.serverId === id && t.state === 'open') this.endTerminal(t.id, null, 'You disconnected.')
      this.put({ web: webClosed(this.rows.web, (w) => w.serverId === id) })
      this.live(id, 'idle')
      return null
    },
    'servers.access.set': ({ of, access }) => this.setAt(of, { access }),
    'servers.jobs.set': ({ of, jobs }) => this.setAt(of, { jobs }),
    'servers.hostKey.accept': ({ serverId, fingerprint }) => {
      const row = this.rows.hostKeys.find((k) => k.serverId === serverId)
      if (row?.changed?.fingerprint !== fingerprint) throw new ServersError('changed-since', { what: 'Its identity', on: this.server(serverId).name })
      const next: ServerHostKey = { serverId, trusted: { ...row.changed, by: 'owner' }, changed: null }
      this.put({ hostKeys: this.rows.hostKeys.map((k) => (k.serverId === serverId ? next : k)) })
      if (this.failing.get(serverId) === 'host-key-changed') this.failing.delete(serverId)
      return next
    },
    'servers.secret.set': ({ of, secret }) => {
      const at = `${of.at}:${of.id}`
      if (secret === null) this.secrets.delete(at)
      else this.secrets.add(at)
      if (of.at === 'server') this.change<Server>('servers', of.id, { hasPassword: secret !== null })
      else this.change<ServerKey>('keys', of.id, { locked: secret === null })
      // the threads that asked him for it hear that it is there
      const asked = secret === null ? [] : this.rows.waits.filter((w) => w.act === 'secret' && this.secretAsks.get(w.id) === at)
      this.put({ waits: this.rows.waits.filter((w) => !asked.includes(w)) })
      for (const wait of asked) for (const fn of this.listeners) fn({ push: 'settled', wait, allowed: true, error: null, result: null })
      return null
    },
    'servers.secret.ask': () => null,
    'servers.keys.make': (p, by) => this.newKey(p, 'made', by),
    'servers.keys.import': (p, by) => {
      if (!/PRIVATE KEY/.test(p.privateKey)) throw new ServersError('bad-request', { detail: 'that is not a private key' })
      return this.newKey({ name: p.name, heldAt: p.heldAt }, 'imported', by, false)
    },
    'servers.keys.rename': ({ id, name }) => (this.key(id), this.change<ServerKey>('keys', id, { name })),
    'servers.keys.install': ({ id, serverId, use }) => {
      const key = this.key(id)
      if (key.heldAt !== this.server(serverId).reachFrom) throw new ServersError('key-elsewhere', { what: key.name, on: this.server(serverId).name })
      const server = this.connect(serverId)
      if (use) this.change<Server>('servers', serverId, { auth: { by: 'key', keyId: id } })
      return this.change<ServerKey>('keys', id, { installs: [...key.installs.filter((i) => i.serverId !== serverId), { serverId, user: server.user, at: this.now() }] })
    },
    'servers.keys.replace': ({ id, with: other }, by) => {
      const old = this.key(id)
      const made = other ? this.key(other) : this.newKey({ name: old.name, kind: old.kind === 'rsa' ? 'rsa' : 'ed25519', heldAt: old.heldAt }, 'made', by)
      const places = old.installs.map((i) => {
        try {
          this.connect(i.serverId)
          return { serverId: i.serverId, ok: true, error: null }
        } catch (err) {
          return { serverId: i.serverId, ok: false, error: (err as ServersError).words }
        }
      })
      const moved = new Set(places.filter((p) => p.ok).map((p) => p.serverId))
      const key = this.change<ServerKey>('keys', made.id, { installs: [...made.installs, ...old.installs.filter((i) => moved.has(i.serverId))] })
      const left = old.installs.filter((i) => !moved.has(i.serverId))
      this.put({
        keys: left.length ? this.rows.keys.map((k) => (k.id === id ? { ...k, name: `${k.name.replace(/ \(old\)$/, '')} (old)`, installs: left } : k)) : this.rows.keys.filter((k) => k.id !== id),
        servers: this.rows.servers.map((s) => (moved.has(s.id) && s.auth.by === 'key' && s.auth.keyId === id ? { ...s, auth: { by: 'key', keyId: made.id } } : s))
      })
      return { key, places }
    },
    'servers.keys.remove': ({ id }) => {
      this.key(id)
      const last = this.rows.servers.find((s) => s.auth.by === 'key' && s.auth.keyId === id && !s.hasPassword && !this.rows.keys.some((k) => k.id !== id && k.installs.some((i) => i.serverId === s.id)))
      if (last) throw new ServersError('no-login', {}, `This key is the only way in to ${last.name}. Give it another key or a password first.`)
      this.put({ keys: this.rows.keys.filter((k) => k.id !== id) })
      return null
    },
    'servers.keys.uninstall': ({ id, serverId }) => {
      const key = this.key(id)
      const server = this.connect(serverId)
      if (server.auth.by === 'key' && server.auth.keyId === id && !server.hasPassword && !this.rows.keys.some((k) => k.id !== id && k.installs.some((i) => i.serverId === serverId))) throw new ServersError('no-login', {}, `This key is the only way in to ${server.name}. Give it another key or a password first.`)
      if (server.auth.by === 'key' && server.auth.keyId === id) this.change<Server>('servers', serverId, { auth: { by: 'password' } })
      return this.change<ServerKey>('keys', id, { installs: key.installs.filter((i) => i.serverId !== serverId) })
    },
    'servers.pairs.add': ({ fromId, toId, alias, host, port, onlyFrom, command }, by) => {
      const from = this.connect(fromId)
      const to = this.connect(toId)
      if (from.id === to.id) throw new ServersError('bad-request', { detail: 'a server needs no link to itself' })
      const taken = this.rows.pairs.filter((p) => p.fromId === fromId).map((p) => p.alias)
      if (alias && taken.includes(alias)) throw new ServersError('exists', { what: alias, on: from.name })
      const pair: ServerPair = { id: this.id('pair'), fromId, toId, alias: alias ?? aliasFor(to.name, taken), host: host ?? to.host, port: port ?? to.port, onlyFrom: onlyFrom ? from.host : null, command: command ?? null, fingerprint: `SHA256:fake-pair-${fromId}`, state: 'ready', error: null, checkedAt: this.now(), createdBy: by, createdAt: this.now() }
      this.put({ pairs: [...this.rows.pairs, pair] })
      return pair
    },
    'servers.pairs.test': ({ id }) => {
      const pair = this.rows.pairs.find((p) => p.id === id)
      if (!pair) throw new ServersError('not-found', { what: 'such link' })
      const away = this.failing.get(pair.toId)
      return this.change<ServerPair>('pairs', id, away ? { state: 'failed', error: 'It could not sign in.' } : { state: 'ready', error: null, checkedAt: this.now() })
    },
    'servers.pairs.remove': ({ id, anyway }) => {
      const pair = this.rows.pairs.find((p) => p.id === id)
      const away = pair && [pair.toId, pair.fromId].find((s) => this.failing.has(s))
      if (away && !anyway) {
        const error = `${this.server(away).name} did not answer, so the key could not be taken off.`
        this.change<ServerPair>('pairs', id, { state: 'failed', error })
        throw new ServersError('failed', {}, error)
      }
      this.put({ pairs: this.rows.pairs.filter((p) => p.id !== id) })
      return null
    },
    'servers.terminal.open': (p, by) => {
      const server = this.connect(p.serverId)
      const sessionId = by.who === 'agent' ? by.sessionId : (p.sessionId ?? null)
      const t: ServerTerminal = {
        id: this.id('terminal'), serverId: p.serverId, title: p.title ?? server.name, sessionId, cols: p.cols, rows: p.rows,
        driver: by.who === 'agent' ? { who: 'agent', sessionId: by.sessionId } : null, viewers: 0, state: 'open', ended: null, tmux: !p.lend && (p.tmux ?? false), ...(p.lend ? { lends: p.lend } : {}), openedBy: by, openedAt: this.now()
      }
      this.put({ terminals: [...this.rows.terminals, t] })
      const at = p.folder ?? server.startIn
      this.shell(t.id, at ? realPath(at) : HOME)
      return this.rows.terminals.find((x) => x.id === t.id)!
    },
    'servers.terminal.attach': ({ terminalId, drive }) => {
      const t = this.openTerminal(terminalId)
      const mine = !!drive && (!t.driver || (t.driver.who === 'owner' && !this.shell(terminalId).viewers.has(t.driver.stream)))
      const g = this.grant('terminal', (stream) => this.watch(terminalId, stream))
      if (mine) this.change<ServerTerminal>('terminals', terminalId, { driver: { who: 'owner', stream: g.stream } })
      return { ...g, drive: mine, on: null }
    },
    'servers.terminal.drive': ({ terminalId, stream, take }, by) => {
      const t = this.openTerminal(terminalId)
      if (by.who === 'agent') throw new ServersError('his-press', { what: 'take over a terminal' })
      if (!this.shell(terminalId).viewers.has(stream)) throw new ServersError('not-found', { what: 'such viewer' })
      const back = t.openedBy.who === 'agent' ? ({ who: 'agent', sessionId: t.openedBy.sessionId } as const) : null
      const next = this.change<ServerTerminal>('terminals', terminalId, { driver: take ? { who: 'owner', stream } : back })
      this.tellDriver(next)
      return next
    },
    'servers.terminal.rename': ({ terminalId, title }) => (this.openTerminal(terminalId), this.change<ServerTerminal>('terminals', terminalId, { title })),
    'servers.terminal.text': ({ terminalId, lines }) => {
      const t = this.rows.terminals.find((x) => x.id === terminalId)
      if (!t) throw new ServersError('not-found', { what: 'such terminal' })
      const shell = this.shells.get(terminalId)
      // eslint-disable-next-line no-control-regex
      const all = (shell?.codes ?? '').replace(/\u001b\[[0-9;]*m/g, '').replace(/.\u0008 \u0008/g, '').split('\r\n')
      const text = all.slice(-(t.rows + (lines ?? 0)))
      return { text: text.join('\n'), cols: t.cols, rows: t.rows, cursor: { x: text.at(-1)?.length ?? 0, y: Math.min(all.length, t.rows) - 1 }, seq: shell?.seq ?? 0, driver: t.driver }
    },
    'servers.terminal.type': ({ terminalId, text }, by) => {
      const t = this.openTerminal(terminalId)
      const mine = by.who === 'agent' ? t.driver?.who === 'agent' && t.driver.sessionId === by.sessionId : t.driver?.who !== 'agent'
      if (t.driver && !mine) throw new ServersError('someone-drives')
      this.type(terminalId, text)
      return null
    },
    'servers.terminal.close': ({ terminalId }) => {
      const t = this.rows.terminals.find((x) => x.id === terminalId)
      if (t?.state === 'open') this.endTerminal(terminalId, null, null)
      this.put({ terminals: this.rows.terminals.filter((x) => x.id !== terminalId) })
      return null
    },
    'servers.run': (p, by) => {
      // a run that waited has its row already
      const row = this.rows.runs.find((r) => r.state === 'waiting' && r.waitId && !this.waiting.has(r.waitId) && r.command === p.command && r.serverId === p.serverId) ?? this.newRun(p, by, null)
      if (!this.rows.runs.includes(row)) this.put({ runs: [...this.rows.runs, row] })
      const server = this.connect(p.serverId)
      const ran = this.shellRun(p.serverId, p.command, realPath(p.folder ?? server.startIn ?? '~'))
      this.output.set(row.id, { text: ran.text, dropped: 0 })
      return this.change<ServerRun>('runs', row.id, { state: ran.code === 0 ? 'done' : 'failed', exit: ran.code, bytes: enc.encode(ran.text).length, endedAt: this.now() })
    },
    'servers.run.each': (p, by) => {
      const set = this.id('set')
      const runs = p.serverIds.map((serverId) => {
        const row = { ...this.newRun({ serverId, command: p.command }, by, null), set }
        this.put({ runs: [...this.rows.runs, row] })
        try {
          const server = this.connect(serverId)
          const ran = this.shellRun(serverId, p.command, realPath(p.folder ?? server.startIn ?? '~'))
          this.output.set(row.id, { text: ran.text, dropped: 0 })
          return this.change<ServerRun>('runs', row.id, { state: ran.code === 0 ? 'done' : 'failed', exit: ran.code, bytes: enc.encode(ran.text).length, endedAt: this.now() })
        } catch (err) {
          return this.change<ServerRun>('runs', row.id, { state: 'failed', error: (err as ServersError).words, endedAt: this.now() })
        }
      })
      return { set, runs }
    },
    'servers.run.output': ({ runId, after, tell }, by) => {
      const run = this.rows.runs.find((r) => r.id === runId)
      if (!run) throw new ServersError('not-found', { what: 'such command' })
      if (tell && by.who === 'agent' && !run.endedAt) return { text: '', next: after ?? 0, dropped: 0, run: this.change<ServerRun>('runs', runId, { tell: true }) }
      const bytes = enc.encode(this.output.get(runId)?.text ?? '')
      const from = Math.min(after ?? 0, bytes.length)
      const next = Math.min(bytes.length, from + SERVERS_PIECE_BYTES)
      return { text: dec.decode(bytes.subarray(from, next)), next, dropped: 0, run }
    },
    'servers.run.stop': ({ runId }) => {
      const run = this.rows.runs.find((r) => r.id === runId)
      if (!run) throw new ServersError('not-found', { what: 'such command' })
      return run.endedAt ? run : this.change<ServerRun>('runs', runId, { state: 'stopped', endedAt: this.now() })
    },
    'servers.pass.end': ({ id }) => {
      this.put({ passes: this.rows.passes.filter((p) => p.id !== id) })
      return null
    },
    'servers.waits.decide': async ({ waitId, allow, thread }, by) => {
      const wait = this.rows.waits.find((w) => w.id === waitId)
      const act = this.waiting.get(waitId)
      if (!wait || !act) throw new ServersError('not-found', { what: 'such request' })
      if (allow && wait.act === 'secret') throw new ServersError('bad-request', { detail: 'this one is answered by typing it' })
      this.waiting.delete(waitId)
      this.put({ waits: this.rows.waits.filter((w) => w.id !== waitId) })
      const shut = wait.serverIds.map((id) => this.rows.servers.find((s) => s.id === id)).find((s) => !s || accessFor(act.call.by, s, this.rows.groups) === 'off')
      let error: string | null = null
      let result: unknown = null
      if (!allow) error = new ServersError('refused', { on: this.rows.servers.find((s) => s.id === wait.serverIds[0])?.name }).message
      else if (shut !== undefined) error = new ServersError('agents-off', { on: shut?.name }).message
      else {
        try {
          if (thread && wait.act !== 'owner') this.put({ passes: [...this.rows.passes, ...wait.serverIds.map((serverId) => ({ id: this.id('pass'), sessionId: wait.sessionId, serverId, at: this.now() }))] })
          result = await act.run()
          if (thread) for (const w of this.rows.waits) if (w.sessionId === wait.sessionId && judge(this.waiting.get(w.id)!.call, this.rows).verdict === 'run') await this.handlers['servers.waits.decide']({ waitId: w.id, allow: true }, by)
        } catch (err) {
          error = (err as Error).message
        }
        const read = this.readAsks.get(waitId)
        if (read && !error) this.allowedReads.add(read)
        if (read) result = null
      }
      const run = this.rows.runs.find((r) => r.waitId === waitId && r.state === 'waiting')
      if (run) this.change<ServerRun>('runs', run.id, { state: allow ? 'failed' : 'refused', error, endedAt: this.now() })
      for (const fn of this.listeners) fn({ push: 'settled', wait, allowed: allow, error, result })
      return null
    },
    'servers.files.list': ({ serverId, folder }) => {
      this.connect(serverId)
      const { disk, path } = this.at(serverId, folder, 'folder')
      const files = this.under(disk, path)
        .filter((p) => p !== path && parentOf(p) === path)
        .map((p) => this.entry(serverId, p, disk.get(p)!))
      return { folder: path, files, more: false, next: null }
    },
    'servers.files.stat': ({ serverId, file }) => {
      this.connect(serverId)
      const { path, file: f } = this.at(serverId, file)
      return { file: path, entry: this.entry(serverId, path, f) }
    },
    'servers.files.find': ({ serverId, folder, name, limit }) => {
      this.connect(serverId)
      const { disk, path } = this.at(serverId, folder, 'folder')
      const all = this.under(disk, path).filter((p) => p !== path && nameOf(p).toLowerCase().includes(name.toLowerCase()))
      const most = limit ?? 200
      return { folder: path, files: all.slice(0, most).map((p) => ({ ...this.entry(serverId, p, disk.get(p)!), file: p })), more: all.length > most }
    },
    'servers.files.space': ({ serverId, folder }) => {
      this.connect(serverId)
      this.at(serverId, folder, 'folder')
      return { freeBytes: 30e9, totalBytes: 80e9 }
    },
    'servers.files.read': ({ serverId, file, offset, length }) => {
      this.connect(serverId)
      const f = this.at(serverId, file, 'file').file
      const from = offset ?? 0
      return { data: toBase64(f.bytes.subarray(from, from + (length ?? SERVERS_PIECE_BYTES))), offset: from, size: f.bytes.length, modifiedAt: f.modifiedAt, version: this.version(f) }
    },
    'servers.files.write': ({ serverId, file, data, base }) => {
      const server = this.connect(serverId)
      const disk = this.disk(serverId)
      const path = realPath(file)
      const there = disk.get(path)
      if (base === null && there) throw new ServersError('exists', { what: path })
      if (base !== null && (!there || this.version(there) !== base)) throw new ServersError('changed-since', { what: path, on: server.name })
      const bytes = fromBase64(data)
      if (bytes.length > SERVERS_EDIT_MAX_BYTES) throw new ServersError('too-large', { what: path })
      this.at(serverId, parentOf(path), 'folder')
      const next: FakeFile = { kind: 'file', bytes, mode: there?.mode ?? 0o644, modifiedAt: Math.max(this.now(), (there?.modifiedAt ?? 0) + 1) }
      disk.set(path, next)
      return { size: bytes.length, version: this.version(next) }
    },
    'servers.files.change': ({ serverId, change }) => {
      this.connect(serverId)
      const disk = this.disk(serverId)
      if (change.op === 'folder') this.folder(disk, realPath(change.at))
      else if (change.op === 'move') {
        const { path } = this.at(serverId, change.from)
        const to = realPath(change.to)
        if (disk.has(to)) throw new ServersError('exists', { what: to })
        for (const p of this.under(disk, path)) {
          disk.set(to + p.slice(path.length), disk.get(p)!)
          disk.delete(p)
        }
      } else if (change.op === 'link') {
        const at = realPath(change.at)
        if (disk.has(at)) throw new ServersError('exists', { what: at })
        disk.set(at, { kind: 'file', bytes: new Uint8Array(0), mode: 0o777, modifiedAt: this.now(), target: change.to })
      } else if (change.op === 'owner') {
        const { path } = this.at(serverId, change.at)
        for (const p of change.all ? this.under(disk, path) : [path]) disk.set(p, { ...disk.get(p)!, ...(change.owner ? { owner: change.owner } : {}) })
      } else if (change.op === 'mode') {
        const { path, file } = this.at(serverId, change.at)
        for (const p of change.all ? this.under(disk, path) : [path]) disk.set(p, { ...(p === path ? file : disk.get(p)!), mode: change.mode })
      } else
        for (const at of change.at) {
          const { path, file } = this.at(serverId, at)
          const all = this.under(disk, path)
          if (file.kind === 'folder' && all.length > 1 && !change.all) throw new ServersError('failed', { what: path, detail: 'the folder is not empty' })
          for (const p of all) disk.delete(p)
        }
      return null
    },
    'servers.transfers.start': (p, by) => {
      const ends = [...p.from, p.to].filter((x) => x.at === 'server')
      for (const x of ends) this.connect(x.serverId)
      const t: ServerTransfer = {
        id: this.id('transfer'), from: p.from, to: p.to, route: 'through', shape: 'tar', state: 'running', waitId: null, clash: p.clash ?? 'ask', clashes: [], bytes: 0, totalBytes: null,
        files: 0, totalFiles: null, now: null, bytesPerSecond: null, error: null, by, startedAt: this.now(), endedAt: null
      }
      this.put({ transfers: [...this.rows.transfers, t] })
      return this.copy(t)
    },
    'servers.transfers.act': ({ id, act, clash }) => {
      const t = this.rows.transfers.find((x) => x.id === id)
      if (!t) throw new ServersError('not-found', { what: 'such transfer' })
      if (act === 'clear') {
        this.put({ transfers: this.rows.transfers.filter((x) => x.id !== id) })
        return null
      }
      if (act === 'tell') return t.endedAt || t.state === 'clash' ? t : this.change<ServerTransfer>('transfers', id, { tell: true })
      if (act === 'answer') return this.copy(this.change<ServerTransfer>('transfers', id, { clash: clash ?? 'skip' }))
      if (act === 'resume') return t.state === 'paused' || t.state === 'failed' ? this.copy(this.change<ServerTransfer>('transfers', id, { state: 'running', error: null, endedAt: null })) : t
      return this.change<ServerTransfer>('transfers', id, act === 'stop' ? { state: 'stopped', endedAt: this.now() } : { state: 'paused' })
    },
    'servers.web.open': (p, by) => {
      this.connect(p.serverId)
      const web = webOpened(this.rows.web, p, by, { id: () => this.id('web'), now: this.now(), scheme: DATABASE_PORTS.has(p.port) ? null : 'http' })
      this.put({ web: webPut(this.rows.web, web) })
      return web
    },
    'servers.web.save': ({ id, name }) => {
      const was = this.rows.web.find((w) => w.id === id)
      if (!was) throw new ServersError('not-found', { what: 'such web app' })
      return this.change<ServerWeb>('web', id, { name, kept: true })
    },
    'servers.web.close': ({ id }) => {
      this.put({ web: webClosed(this.rows.web, (w) => w.id === id) })
      return null
    },
    'servers.web.remove': ({ id }) => {
      this.put({ web: this.rows.web.filter((w) => w.id !== id) })
      return null
    },
    'servers.web.ports': ({ serverId }) => {
      this.connect(serverId)
      return { ports: [
        { port: 3000, host: '127.0.0.1', name: 'Next.js dev server', page: true },
        { port: 5432, host: '127.0.0.1', name: 'PostgreSQL', page: false },
        { port: 9090, host: '127.0.0.1', name: 'Prometheus', page: true }
      ] }
    },
    'servers.signIn.answer': ({ serverId, ask, secret }) => {
      const row = this.rows.live.find((l) => l.serverId === serverId)
      if (row?.asks?.id !== ask) throw new ServersError('not-found', { what: 'such question' })
      const { asks: _asks, ...rest } = row
      const said = secret === null ? new ServersError('not-answered', { on: this.rows.servers.find((s) => s.id === serverId)?.name }) : null
      this.put({ live: this.rows.live.map((l) => (l === row ? { ...rest, state: said ? 'failed' : 'ready', error: said && { code: said.code, words: said.words } } : l)) })
      return null
    },
    'servers.import.read': () => ({ own: true, lines: [{ file: '~/.ssh/config', line: 4, text: 'RemoteCommand tmux attach', why: 'Terminals open a shell instead', hosts: ['old-box'] }], hosts: [{ configHost: 'old-box', host: '10.0.0.9', port: 22, user: 'root', via: null, keyFiles: ['~/.ssh/id_ed25519'], needsOpenssh: false, have: null }] }),
    'servers.import.take': ({ hosts }, by) => ({ servers: hosts.map((h) => this.handlers['servers.save']({ patch: { name: h, host: h, user: 'root' } }, by) as Server) }),
    'servers.record': ({ serverId, sessionId, find, before, limit }) => {
      const rows = this.record.filter((r) => (!serverId || r.serverId === serverId) && (!sessionId || (r.by.who === 'agent' && r.by.sessionId === sessionId)) && (!find || r.what.toLowerCase().includes(find.toLowerCase())) && (before === undefined || r.seq < before)).reverse()
      return { rows: rows.slice(0, limit ?? 100), more: rows.length > (limit ?? 100) }
    }
  }
}

const readKey = (call: { params: unknown; by: ServerActor }): string => {
  const { serverId, file } = call.params as ServersParams<'servers.files.read'>
  return `${call.by.who === 'agent' ? call.by.sessionId : ''} ${serverId} ${file}`
}

/** Two groups, four servers in each kind of state, a key and a wait: what a preview or a screen's test starts from. */
export function sampleServers(at = 1_798_000_000_000): Partial<Omit<ServersState, 'rev' | 'service'>> {
  const by: ServerActor = { who: 'owner', via: 'window' }
  const server = (id: string, name: string, host: string, patch: Partial<Server> = {}): Server => ({
    id, name, host, port: 22, user: 'root', auth: { by: 'key', keyId: 'key_a' }, hasPassword: false, groupId: 'group_a', access: null, reachFrom: null, via: null, startIn: null,
    facts: { os: 'Ubuntu 24.04', tar: true, tmux: true, readAt: at }, position: 0, createdBy: by, createdAt: at, updatedAt: at, ...patch
  })
  return {
    groups: [
      { id: 'group_a', name: 'Production', access: null, position: 0 },
      { id: 'group_b', name: 'Testing', access: 'free', position: 1 }
    ],
    servers: [
      server('server_a', 'web-1', '203.0.113.10'),
      server('server_b', 'db-1', '203.0.113.11', { position: 1, access: 'off', via: 'server_a' }),
      server('server_c', 'staging', '198.51.100.7', { groupId: 'group_b', user: 'deploy' }),
      server('server_d', 'nas', '192.168.1.20', { groupId: null, auth: { by: 'password' }, hasPassword: true, facts: null })
    ],
    live: [{ serverId: 'server_a', state: 'ready', error: null, latencyMs: 24, since: at }],
    keys: [
      {
        id: 'key_a', name: 'Docket', kind: 'ed25519', fingerprint: 'SHA256:3m1f0sJ6mJ8oGmKQm9kQ1b2x7yq0Yk5T2v4cJ8fZr1E', publicKey: 'ssh-ed25519 AAAAC3fake Docket', heldAt: null, from: 'made', locked: false,
        installs: ['server_a', 'server_b', 'server_c'].map((serverId) => ({ serverId, user: 'root', at })), createdBy: by, createdAt: at, lastUsedAt: at
      }
    ],
    hostKeys: ['server_a', 'server_b', 'server_c'].map((serverId) => ({ serverId, trusted: { type: 'ssh-ed25519', fingerprint: `SHA256:sample-${serverId}`, at, by: 'first' as const }, changed: null }))
  }
}
