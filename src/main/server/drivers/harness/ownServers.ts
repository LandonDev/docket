import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { SessionMeta } from '@shared/events'
import { USER_SERVER_APPS, type OwnServerConfig, type UserServerApp } from '@shared/userServers'
import { fencedSession } from '@shared/work/ids'
import { noteRelayed, ownSignIn, ownVerdict, renewedSignIn, signInSettled, signInWords, startedUnsigned, waitsForSignIn, type OwnSignIn } from '../../addons/ownSignIn'
import type { AppMcpThread, Bridge } from '../../appMcpHttp'
import { spawnLowered } from '../../childPriority'
import { isFenced } from '../../modelTests/fence'
import { handableName, openServersFor, ownSendHeld, ownServerGone } from '../../openServers'
import { guardInstanceEnv, THREAD_MARK } from '../../processGuard'
import { adoptTree, killTree, treeSpawnOptions } from '../../procTree'
import { isReviewSeat } from '../../reviews/seats'
import { declaredIn, userServersHeldBack, userServersWhole } from '../../userServers'
import { harnessDeniedOf } from '../../work/narrowing'
import { harnessEnv } from '../binaries'
import type { DriverCtx } from '../types'

/**
 * His own servers in a Muse Code or Antigravity thread (docs/agents/add-ons.md
 * "Workspace servers"). Neither program reads the config of his Claude Code or
 * Codex, so every thread of theirs, a plain one too, is handed the servers
 * those two name: for a job's thread the list openServers.ts gives a Claude
 * thread, for a plain one what his Claude Code and Codex would load there.
 *
 * The program is given no entry of his. It gets one address per server on the
 * app's own loopback endpoint (appMcpHttp.ts), under a token of its own, and
 * Docket holds the entry and passes each message on. Two reasons:
 *
 *  - agy writes a session's servers, headers and all, into its conversation
 *    file, so his keys would lie in a folder every thread of the account reads;
 *  - neither program has Claude Code's hook, and here each call can still be
 *    judged: a server he switched off is refused at once, and with his hold on
 *    a send waits for his press (`judge`), as in a Claude thread.
 *
 * An entry this cannot pass on whole is left out, and the thread starts
 * without it (`launchOf`). A server that wants a browser sign-in is sent the
 * one Docket holds for its address (addons/ownSignIn.ts); with none, its one
 * tool is the line that says which server waits and where he signs in.
 */

/** One server as Docket reaches it for the thread. */
export type Launch = { url: string; headers: Record<string, string> } | { command: string; args: string[]; env: Record<string, string>; cwd?: string }

/** One of his servers as a program is given it. */
export interface OwnServerEntry {
  name: string
  url: string
  token: string
}

export interface OwnServers {
  entries: OwnServerEntry[]
  /**
   * The program asks whether it may make this call. True when the relay answers for it: he pressed on its card just
   * now, or it is refused there in words. False: the thread's access decides, as for any call.
   */
  settle(name: string, tool: string, args: unknown, signal?: AbortSignal): Promise<boolean>
  close(): void
}

class Unset extends Error {}
/** `${VAR}` and `${VAR:-default}`, as Claude Code reads them in an entry; one that is not set leaves the server out. */
const expand = (text: string, env: NodeJS.ProcessEnv): string =>
  text.replace(/\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}/g, (_, name: string, fallback?: string) => {
    const value = env[name] ?? fallback
    if (value === undefined) throw new Unset()
    return value
  })

const strings = (value: unknown): string[] => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new Unset()
  return value as string[]
}
const table = (value: unknown): Record<string, string> => {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Object.values(value).some((v) => typeof v !== 'string')) throw new Unset()
  return value as Record<string, string>
}
const mapped = (rec: Record<string, string>, of: (value: string) => string): Record<string, string> => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, of(v)]))

/** How to reach a server from its entry in one app's config, or null for one Docket cannot pass on as that app would. */
export function launchOf(app: UserServerApp, config: OwnServerConfig, env: NodeJS.ProcessEnv): Launch | null {
  try {
    // An older transport, a header made by a program at each start, and a list of tools his Codex may not see.
    if (config.type === 'sse' || config.headersHelper !== undefined || config.enabled_tools !== undefined || config.disabled_tools !== undefined) return null
    const text = (value: string): string => (app === 'claude' ? expand(value, env) : value)
    const named = (name: string): string => {
      const value = env[name]
      if (!value) throw new Unset()
      return value
    }
    if (typeof config.url === 'string') {
      const url = text(config.url)
      if (!/^https?:$/.test(new URL(url).protocol)) return null
      if (app === 'claude') return { url, headers: mapped(table(config.headers), text) }
      const bearer = config.bearer_token_env_var
      return { url, headers: { ...table(config.http_headers), ...mapped(table(config.env_http_headers), named), ...(typeof bearer === 'string' ? { Authorization: `Bearer ${named(bearer)}` } : {}) } }
    }
    if (typeof config.command !== 'string' || !config.command) return null
    const command = text(config.command)
    return {
      command: command.startsWith('~/') ? join(homedir(), command.slice(2)) : command,
      args: strings(config.args).map(text),
      env: { ...mapped(table(config.env), text), ...(app === 'codex' ? Object.fromEntries(strings(config.env_vars).flatMap((name) => (env[name] ? [[name, env[name]]] : []))) : {}) },
      ...(typeof config.cwd === 'string' ? { cwd: config.cwd } : {})
    }
  } catch {
    return null
  }
}

/** What each app's config gives this thread, Codex's first: the Claude list is asked last, since the last ask is what `ownServersStale` compares with. */
function lists(session: SessionMeta): Record<UserServerApp, Record<string, OwnServerConfig>> {
  const none = { claude: {}, codex: {} }
  const denied = harnessDeniedOf(session.id)
  if (denied.length || isReviewSeat(session.id) || isFenced(session.id)) return none
  if (fencedSession(session)) {
    const codex = openServersFor('codex', session, denied)
    const claude = openServersFor('claude', session, denied)
    return claude ? { claude, codex: codex ?? {} } : none
  }
  const declared = new Set(declaredIn(session.cwd))
  const plain = (app: UserServerApp): Record<string, OwnServerConfig> => {
    const held = new Set(userServersHeldBack(app, session))
    // A program the folder's own .mcp.json names is the project's to start, and his rule for it was not asked above.
    return Object.fromEntries([...userServersWhole(app)].filter(([name, config]) => handableName(name) && !held.has(name) && !(declared.has(name) && config.url === undefined)))
  }
  return { claude: plain('claude'), codex: plain('codex') }
}

/** The names the folder's `.mcp.json` files give, up to its repo's root: Muse reads them itself in a plain thread. */
export function declaredUpTo(cwd: string): string[] {
  const out: string[] = []
  for (let dir = cwd; ; dir = dirname(dir)) {
    out.push(...declaredIn(dir))
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) return out
  }
}

/** The servers a Muse config dir's settings.json names. */
export function museSettingsServers(file: string): string[] {
  try {
    return Object.keys((JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: object }).mcpServers ?? {})
  } catch {
    return []
  }
}

/** How his servers are reached for this thread, by name; the Claude Code entry where both apps' configs name one. */
export async function ownLaunches(session: SessionMeta, taken: readonly string[] = []): Promise<Map<string, Launch>> {
  const out = new Map<string, Launch>()
  const given = lists(session)
  if (!USER_SERVER_APPS.some((app) => Object.keys(given[app]).length)) return out
  const env = await harnessEnv()
  for (const app of USER_SERVER_APPS)
    for (const [name, config] of Object.entries(given[app])) {
      if (out.has(name) || name === 'app' || taken.includes(name)) continue
      const launch = launchOf(app, config, env)
      if (launch) out.set(name, launch)
    }
  return out
}

// ── one server, passed on ─────────────────────────────────────────────────

interface Message {
  id?: string | number | null
  method?: string
  params?: { name?: unknown; arguments?: unknown; requestId?: unknown }
  result?: unknown
  error?: unknown
}
type Send = (msg: Message, signal: AbortSignal) => Promise<unknown>

/** How long a server may take over anything but a tool's call before the program is told it failed. */
const SETUP_MS = 30_000
const failure = (msg: Message, message: string): unknown => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message } })
const refusal = (msg: Message, text: string): unknown => ({ jsonrpc: '2.0', id: msg.id ?? null, result: { content: [{ type: 'text', text }], isError: true } })

/** The answer to `id` in a Streamable HTTP event stream: the first message that carries it. */
async function answerIn(body: ReadableStream<Uint8Array>, id: Message['id']): Promise<unknown> {
  const decoder = new TextDecoder()
  let buf = ''
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true })
    const events = buf.split(/\r?\n\r?\n/)
    buf = events.pop()!
    for (const event of events) {
      const data = event.split(/\r?\n/).flatMap((line) => (line.startsWith('data:') ? [line.slice(5).trimStart()] : []))
      // An event with no data only marks a place in the stream.
      const text = data.join('\n')
      if (!text.trim()) continue
      const msg = JSON.parse(text) as Message
      if (msg.id === id && msg.method === undefined) return msg
    }
  }
  throw new Error('the server ended its answer early')
}

/** What a fetch that never got to the server fails with; any other failure may have come after the server acted. */
const NEVER_THERE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])
const LOST = 'the answer was lost; the call may have run'
function fetchWords(err: unknown): string {
  const cause = (err as { cause?: { code?: string; message?: string } } | null)?.cause
  return NEVER_THERE.has(cause?.code ?? '') || /redirect/.test(cause?.message ?? '') ? 'the server could not be reached' : LOST
}

/** The server refused a message for want of a sign-in; its message is the line the thread reads. */
class Unsigned extends Error {
  constructor(
    readonly found: OwnSignIn,
    words: string
  ) {
    super(words)
  }
}

/** The sign-in Docket holds for a server: as it is now, and after the server refused it. Null for a server his own entry has a key for. */
export interface SignIns {
  now(): Promise<OwnSignIn>
  renewed(used: Record<string, string>): Promise<OwnSignIn>
  words(found: OwnSignIn): string
}
const hasKey = (launch: Extract<Launch, { url: string }>): boolean => Object.keys(launch.headers).some((name) => name.toLowerCase() === 'authorization')

/** A server at an address. His headers and Docket's sign-in go to that address alone: a redirect is an error. */
function remote(launch: Extract<Launch, { url: string }>, signIns: SignIns | null): Send {
  let session: { id: string | null; version: string | null } | null = null
  let opening: Message | null = null
  /** One new session for every message that finds the old one forgotten. */
  let reopening: Promise<void> | null = null
  const reopen = async (first: Message): Promise<void> => {
    const signal = AbortSignal.timeout(SETUP_MS)
    await post(first, signal, true)
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' } as Message, signal, true)
  }
  const post = async (msg: Message, signal: AbortSignal, reopened = false, renewed?: OwnSignIn): Promise<unknown> => {
    const opens = msg.method === 'initialize'
    if (opens) session = null
    if (!reopened) await reopening
    const at = session
    // His headers first: the transport's own stand over one of the same name, whatever its case.
    const headers = new Headers(launch.headers)
    headers.set('content-type', 'application/json')
    headers.set('accept', 'application/json, text/event-stream')
    if (at?.id) headers.set('mcp-session-id', at.id)
    if (at?.version) headers.set('mcp-protocol-version', at.version)
    const sign = renewed ?? (signIns ? await signIns.now() : null)
    if (sign?.state === 'held') for (const [name, value] of Object.entries(sign.headers)) headers.set(name, value)
    const res = await fetch(launch.url, { method: 'POST', redirect: 'error', signal, headers, body: JSON.stringify(msg) }).catch((err: unknown) => {
      throw signal.aborted ? err : new Error(fetchWords(err))
    })
    if (res.status === 404 && at?.id && !reopened && opening) {
      // The server forgot the session (it started again): one new session, then the same message once.
      await res.body?.cancel()
      if (session === at)
        reopening ??= reopen(opening)
          .catch((err: unknown) => {
            // The forgotten one stands, so the next message is refused too and tries once more.
            session = at
            throw err
          })
          .finally(() => (reopening = null))
      await reopening
      return post(msg, signal, true)
    }
    if (!res.ok) {
      await res.body?.cancel()
      if (res.status === 401 && signIns && sign?.state === 'held' && !renewed) {
        // Refused before it did anything: the sign-in as it is once refreshed, and the same message once more.
        const next = await signIns.renewed(sign.headers)
        if (next.state === 'held' && next.headers.Authorization !== sign.headers.Authorization) return post(msg, signal, reopened, next)
        throw new Unsigned(next, signIns.words(next))
      }
      if (signIns && sign && (res.status === 401 || (res.status === 403 && sign.state !== 'held'))) throw new Unsigned(sign, signIns.words(sign))
      throw new Error(res.status === 401 || res.status === 403 ? 'the server refused the key his entry for it holds' : `the server answered ${res.status}`)
    }
    if (msg.id === undefined || res.status === 202) return void (await res.body?.cancel())
    const read = res.headers.get('content-type')?.includes('text/event-stream') && res.body ? answerIn(res.body, msg.id) : res.json()
    const answer = (await read.catch((err: unknown) => {
      throw signal.aborted ? err : new Error(LOST)
    })) as Message
    if (opens) {
      opening = msg
      session = { id: res.headers.get('mcp-session-id'), version: (answer.result as { protocolVersion?: string } | undefined)?.protocolVersion ?? null }
    }
    return answer
  }
  return post
}

/** How long a local program has to end by itself before it is ended. */
const STOP_MS = 3_000

/** A local program, started with the first message and ended with the thread. */
function local(launch: Extract<Launch, { command: string }>, session: SessionMeta): { send: Send; stop(): void } {
  let child: Promise<ChildProcess> | null = null
  let stopped = false
  const waiting = new Map<Message['id'], { resolve(v: unknown): void; reject(e: Error): void }>()
  const start = async (): Promise<ChildProcess> => {
    const env = { ...(await harnessEnv()), ...launch.env, ...guardInstanceEnv(), [THREAD_MARK]: session.id }
    if (stopped) throw new Error('the thread ended')
    // Windows finds `npx` and the like only through its shell.
    const shell = process.platform === 'win32' && !/\.exe$/i.test(launch.command)
    const [file, args] = shell ? [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', launch.command, ...launch.args]] : [launch.command, launch.args]
    const proc = adoptTree(spawnLowered('harness')(file, args, { cwd: launch.cwd ?? session.cwd, env, stdio: ['pipe', 'pipe', 'ignore'], ...treeSpawnOptions() }))
    const end = (): void => {
      for (const w of waiting.values()) w.reject(new Error('the server ended; the call may have run'))
      waiting.clear()
    }
    proc.on('error', end)
    proc.on('exit', end)
    proc.stdin!.on('error', () => undefined)
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      let msg: Message
      try {
        msg = JSON.parse(line) as Message
      } catch {
        return
      }
      if (msg.method === undefined) {
        waiting.get(msg.id)?.resolve(msg)
        waiting.delete(msg.id)
        // It asks something of the program, which this cannot carry back.
      } else if (msg.id !== undefined) proc.stdin!.write(`${JSON.stringify(msg.method === 'ping' ? { jsonrpc: '2.0', id: msg.id, result: {} } : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'not supported here' } })}\n`)
    })
    return proc
  }
  return {
    async send(msg, signal) {
      const proc = await (child ??= start())
      if (proc.exitCode !== null || proc.signalCode !== null || proc.pid === undefined) throw new Error('the server is not running')
      if (msg.id === undefined) return void proc.stdin!.write(`${JSON.stringify(msg)}\n`)
      return new Promise((resolve, reject) => {
        waiting.set(msg.id, { resolve, reject })
        signal.addEventListener('abort', () => (waiting.delete(msg.id), reject(new Error('cancelled'))), { once: true })
        proc.stdin!.write(`${JSON.stringify(msg)}\n`)
      })
    },
    stop() {
      stopped = true
      void child
        ?.then((proc) => {
          const { pid } = proc
          if (pid === undefined || proc.exitCode !== null || proc.signalCode !== null) return
          proc.stdin!.end()
          killTree(pid)
          const hard = setTimeout(() => killTree(pid, 'SIGKILL'), STOP_MS)
          hard.unref()
          proc.once('exit', () => clearTimeout(hard))
        })
        .catch(() => undefined)
    }
  }
}

/** What stands before a tool's call: null lets it go, words refuse it. */
type Judge = (tool: string, args: unknown, signal: AbortSignal) => Promise<string | null>

/** The one tool of a server that waits for his sign-in: its description is the line, so the thread reads it where the server's tools would be. */
export const SIGN_IN_TOOL = 'sign_in_needed'

export interface RelayOpts {
  trim?(answer: unknown): unknown
  signIns?: SignIns | null
  /** The server waits for his sign-in, or answered (null). */
  heard?(found: OwnSignIn | null): void
}

/** One of his servers behind the app's endpoint. */
export function relay(launch: Launch, session: SessionMeta, judge: Judge, { trim = (answer) => answer, signIns = null, heard }: RelayOpts = {}): Bridge {
  const program = 'command' in launch ? local(launch, session) : null
  const send = program ? program.send : remote(launch as Extract<Launch, { url: string }>, signIns)
  const running = new Map<unknown, AbortController>()
  /** The line, once the server has refused its opening or its list: until the program opens it again it has the one tool. */
  let unsigned: string | null = null
  const inPlace = (msg: Message, line: string): unknown => {
    const result = (value: object): unknown => ({ jsonrpc: '2.0', id: msg.id, result: value })
    if (msg.method === 'initialize') return result({ protocolVersion: (msg.params as { protocolVersion?: unknown } | undefined)?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'docket', version: '1' }, instructions: line })
    if (msg.method === 'tools/list') return result({ tools: [{ name: SIGN_IN_TOOL, description: line, inputSchema: { type: 'object', properties: {} } }] })
    if (msg.method === 'ping') return result({})
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: line } }
  }
  return {
    async reply(raw) {
      const msg = (raw ?? {}) as Message
      // No request and no notification: nothing to pass on.
      if (typeof msg.method !== 'string') return null
      const quiet = msg.id === undefined || msg.id === null
      const stop = new AbortController()
      if (msg.method === 'notifications/cancelled') running.get(msg.params?.requestId)?.abort()
      else if (!quiet) running.set(msg.id, stop)
      const call = msg.method === 'tools/call'
      const opens = msg.method === 'initialize'
      if (opens) unsigned = null
      try {
        if (unsigned !== null) {
          if (quiet) return null
          if (!call) return inPlace(msg, unsigned)
          const now = await signIns?.now()
          // As it stands now, not as it stood when the program listed its tools.
          const line = now && signIns ? signIns.words(now) : unsigned
          return refusal(msg, now?.state === 'held' && line !== unsigned ? 'He has signed in now: its tools load with the next message of this thread.' : line)
        }
        if (call) {
          const words = await judge(String(msg.params?.name ?? ''), msg.params?.arguments, stop.signal)
          if (words !== null) return refusal(msg, words)
          stop.signal.throwIfAborted()
        }
        // What it offers a server (its folders, a model) is not offered on: a server's own requests are not carried back.
        const passed = opens ? { ...msg, params: { ...msg.params, capabilities: {} } } : msg
        const answer = await send(passed, call ? stop.signal : AbortSignal.any([stop.signal, AbortSignal.timeout(SETUP_MS)]))
        if (opens || msg.method === 'tools/list') heard?.(null)
        return quiet ? null : call ? trim(answer) : answer
      } catch (err) {
        if (err instanceof Unsigned) {
          heard?.(err.found)
          if (opens || msg.method === 'tools/list') return inPlace(msg, (unsigned = err.message))
        }
        const said = err instanceof Error ? err.message : 'failed'
        return quiet ? null : call ? refusal(msg, said) : failure(msg, said)
      } finally {
        if (!quiet) running.delete(msg.id)
      }
    },
    close() {
      for (const stop of running.values()) stop.abort()
      program?.stop()
    }
  }
}

// ── the thread's servers ──────────────────────────────────────────────────

/** How long a press (or a refusal) given at the program's own ask stands for the call it was asked about. */
const SETTLED_MS = 60_000

/** A name as Muse Code writes it in a tool's: `my-notes` asks as `mcp__my_notes__…`. */
const plainName = (name: string): string => name.replace(/[^A-Za-z0-9_]/g, '_')

/** A call's arguments as one string whatever the order of their keys. */
const canonical = (value: unknown): string => JSON.stringify(value ?? {}, (_, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v))

/**
 * Puts his servers on the endpoint for one thread. Never throws: a server that cannot be offered is left out, and a
 * thread with none starts as before. `taken` are names the program has from elsewhere and would refuse twice.
 */
export async function startOwnServers(ctx: Pick<DriverCtx, 'session' | 'requestApproval'>, opts: { taken?: readonly string[]; maxResultBytes?: number } = {}): Promise<OwnServers> {
  const { session } = ctx
  const fenced = fencedSession(session)
  const settled = new Map<string, { words: string | null; until: number }>()

  /** By name, the servers that go out on a sign-in of Docket's when it has one. */
  const signed = new Map<string, SignIns>()

  /** His switches as they stand now: words refuse, `held` was asked of him and released, null is no word of his. */
  const ask = async (name: string, tool: string, args: unknown, signal?: AbortSignal): Promise<{ words: string | null } | null> => {
    const gone = fenced ? await ownServerGone(session, name) : null
    if (gone !== null) return { words: gone }
    // Read as a program writes it in a tool's name: `messages.send` is a send as `messages_send` is.
    let held = fenced && (await ownSendHeld(session, plainName(tool)))
    // On an add-on's sign-in his rule for that add-on's tool stands too: Off refuses, Held asks, and a send with no rule asks.
    const sign = await signed.get(name)?.now()
    if (sign?.state === 'held') {
      const { verdict, words } = await ownVerdict(session.id, sign.row, tool, args)
      if (verdict === 'refuse') return { words: words ?? `${tool} is off for the add-on ${sign.row.name}, whose sign-in ${name} uses (Project settings → Servers).` }
      held ||= verdict === 'hold'
    }
    if (!held) return null
    const ok = await ctx.requestApproval({ toolName: `mcp__${name}__${tool}`, input: args, title: `Send through ${name}`, awayDenies: true, ...(signal ? { signal } : {}) }).catch(() => false)
    return { words: ok ? null : `${tool} was not sent: it waits for his press here, and he did not release this one.` }
  }
  const keyOf = (name: string, tool: string, args: unknown): string => `${name}\n${plainName(tool)}\n${canonical(args)}`
  const judge = async (name: string, tool: string, args: unknown, signal: AbortSignal): Promise<string | null> => {
    const key = keyOf(name, tool, args)
    const was = settled.get(key)
    settled.delete(key)
    if (was && was.until > Date.now()) return was.words
    return (await ask(name, tool, args, signal))?.words ?? null
  }

  const open: { name: string; thread: AppMcpThread }[] = []
  try {
    const launches = await ownLaunches(session, opts.taken)
    if (launches.size) {
      // Loaded with the first thread that has one: the bridge's tool tables stay out of a host that never starts one.
      const { capToolResult, registerMcpServer } = await import('../../appMcpHttp')
      const max = opts.maxResultBytes
      for (const [name, launch] of launches) {
        const url = 'url' in launch && !hasKey(launch) ? launch.url : null
        const signIns: SignIns | null = url === null ? null : { now: () => ownSignIn(session, name, url), renewed: (used) => renewedSignIn(session, name, url, used), words: (found) => signInWords(name, found) }
        if (signIns) signed.set(name, signIns)
        const heard = (found: OwnSignIn | null): void => {
          if (url === null) return
          noteRelayed(name, url, found)
          if (found) waitsForSignIn(signed, session, name, url, found)
          else signInSettled(signed, session.id, name)
        }
        open.push({ name, thread: await registerMcpServer(relay(launch, session, (tool, args, signal) => judge(name, tool, args, signal), { ...(max ? { trim: (answer: unknown) => capToolResult(answer, max) } : {}), signIns, heard })) })
      }
    }
  } catch (err) {
    console.warn(`[own-servers] ${session.id}: ${err instanceof Error ? err.message : String(err)}`)
  }
  return {
    entries: open.map(({ name, thread }) => ({ name, url: `http://127.0.0.1:${thread.port}/mcp`, token: thread.token })),
    async settle(asked, tool, args, signal) {
      const name = open.find((o) => plainName(o.name) === plainName(asked))?.name
      if (!name) return false
      // Docket's own line in place of a server's tools: nothing goes out.
      if (tool === SIGN_IN_TOOL && startedUnsigned(session.id, name)) return true
      const verdict = await ask(name, tool, args, signal)
      if (!verdict || signal?.aborted) return false
      settled.set(keyOf(name, tool, args), { ...verdict, until: Date.now() + SETTLED_MS })
      return true
    },
    close() {
      settled.clear()
      signInSettled(signed, session.id)
      for (const { thread } of open.splice(0)) thread.close()
    }
  }
}
