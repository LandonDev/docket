import { createHash } from 'node:crypto'
import type { IncomingHttpHeaders, Server } from 'node:http'
import { WebSocket } from 'ws'
import { bridgeFor, httpRefusal, serveMcp } from '../../../scripts/app-mcp-bridge.mjs'
import { bridgeMcpConfig, onAppBridgeEnd } from './apptools'

/**
 * The app's tools over HTTP for every Antigravity, Codex and Muse thread, in
 * this process (docs/agents/app-bridge.md "In process"). It is the bridge script's
 * own code (scripts/app-mcp-bridge.mjs): one `bridgeFor` per thread, built
 * from the environment bridgeMcpConfig would hand a bridge child, and one
 * `serveMcp` endpoint on 127.0.0.1 for them all. A request's Bearer token
 * names its thread; httpRefusal then judges it as a child's endpoint would
 * (no Origin, a loopback Host, the token compared in constant time), and the
 * app judges every call again (bridgeCallRefusal). Calls reach the app over
 * one loopback WebSocket to its own port, each carrying its thread's session
 * and token. The endpoint opens with the first thread and closes with the
 * last, or when the app's bridge is set again or taken away.
 */

type Bridge = { reply(msg: unknown): Promise<unknown>; close(): void }
interface Thread {
  token: string
  bridge: Bridge
}
type Pending = { resolve(v: unknown): void; reject(e: Error): void; timer?: NodeJS.Timeout; ws: WebSocket }

/** The registered threads, by the SHA-256 of their token: a lookup that says nothing of the token itself. */
const threads = new Map<string, Thread>()
let serving: Promise<{ server: Server; port: number }> | null = null
let socket: Promise<WebSocket> | null = null
let socketPort = 0
let nextId = 1
const pending = new Map<string, Pending>()

const digest = (token: string): string => createHash('sha256').update(token).digest('hex')

/** The thread a request's Bearer token names, judged by httpRefusal as its own endpoint would. */
function route(headers: IncomingHttpHeaders, port: number): { refused: { status: number; message: string } } | { answer: Bridge['reply'] } {
  const auth = String(headers.authorization ?? '')
  const thread = auth.startsWith('Bearer ') ? threads.get(digest(auth.slice(7))) : undefined
  const refused = httpRefusal(headers, port, thread?.token ?? '') as { status: number; message: string } | null
  return refused || !thread ? { refused: refused ?? { status: 401, message: "needs the thread's own app token" } } : { answer: thread.bridge.reply }
}

function connect(port: number): Promise<WebSocket> {
  if (socket && socketPort === port) return socket
  closeSocket()
  socketPort = port
  const opened = new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`)
    ws.once('open', () => resolve(ws))
    ws.on('error', () => reject(new Error('app server unreachable')))
    ws.on('close', () => {
      if (socket === opened) socket = null
      // Only this socket's calls: a successor opened meanwhile keeps its own.
      failPending('app server connection closed', ws)
    })
    ws.on('message', (data) => {
      let frame: { id?: string; push?: unknown; ok?: boolean; result?: unknown; error?: string }
      try {
        frame = JSON.parse(String(data))
      } catch {
        return
      }
      if (frame.push || frame.id === undefined) return
      const p = pending.get(frame.id)
      if (!p) return
      settle(frame.id)
      if (frame.ok) p.resolve(frame.result)
      else p.reject(new Error(frame.error ?? 'app server error'))
    })
  })
  opened.catch(() => {
    if (socket === opened) socket = null
  })
  socket = opened
  return opened
}

function settle(id: string): void {
  clearTimeout(pending.get(id)?.timer)
  pending.delete(id)
}

function failPending(why: string, ws?: WebSocket): void {
  for (const [id, p] of [...pending]) {
    if (ws && p.ws !== ws) continue
    settle(id)
    p.reject(new Error(why))
  }
}

function closeSocket(): void {
  const was = socket
  socket = null
  void was?.then((ws) => ws.close()).catch(() => {})
  failPending('app server connection closed')
}

/** One app.* request on the shared socket; `timeoutMs` 0 waits for as long as the app takes. */
function sender(port: number) {
  return async (method: string, params: unknown, timeoutMs = 120_000): Promise<unknown> => {
    const ws = await connect(port)
    const id = `mcp-http-${nextId++}`
    return new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) return reject(new Error('app server connection closed'))
      const p: Pending = { resolve, reject, ws }
      if (timeoutMs > 0) {
        p.timer = setTimeout(() => {
          if (pending.has(id)) (settle(id), reject(new Error('app server timeout')))
        }, timeoutMs)
      }
      pending.set(id, p)
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
}

function serve(): Promise<{ server: Server; port: number }> {
  if (serving) return serving
  const started = new Promise<{ server: Server; port: number }>((resolve, reject) => {
    const server = serveMcp(route) as Server
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port }))
  })
  started.catch(() => {
    if (serving === started) serving = null
  })
  serving = started
  return started
}

/** Closes the endpoint and the socket: no thread is left to serve. */
function stop(): void {
  const was = serving
  serving = null
  void was?.then(({ server }) => (server.close(), server.closeAllConnections())).catch(() => {})
  closeSocket()
}

/** Every thread goes, its calls cancelled, and the endpoint with them: the app's bridge was set again or taken away. */
export function disposeAppMcpHttp(): void {
  for (const thread of threads.values()) thread.bridge.close()
  threads.clear()
  stop()
}
onAppBridgeEnd(disposeAppMcpHttp)

export interface AppMcpThread {
  port: number
  token: string
  /** Withdraws the thread: its calls still running are cancelled, and its token is refused from then on. */
  close(): void
}

/**
 * Registers a thread with the endpoint, opening it if it is the first. Null
 * when this server has no app bridge: the thread runs without the app's tools.
 * A thread registered again replaces its earlier bridge.
 */
export async function registerAppMcpThread(sessionId: string, config = bridgeMcpConfig(sessionId, { computerImages: 'parts' }) as { env: Record<string, string> } | null): Promise<AppMcpThread | null> {
  if (!config) return null
  const { env } = config
  const token = env.TEMP_CODE_APP_TOKEN
  const key = digest(token)
  threads.get(key)?.bridge.close()
  const thread: Thread = { token, bridge: bridgeFor(env, sender(Number(env.TEMP_CODE_PORT))) as Bridge }
  threads.set(key, thread)
  const { port } = await serve().catch((err: Error) => {
    if (threads.get(key) === thread) threads.delete(key)
    throw err
  })
  // The bridge was set again, or the token registered again, while the endpoint bound: this registration is gone.
  if (threads.get(key) !== thread || !serving) {
    thread.bridge.close()
    throw new Error('the app bridge changed while the endpoint opened')
  }
  let closed = false
  return {
    port,
    token,
    close() {
      if (closed) return
      closed = true
      thread.bridge.close()
      if (threads.get(key) !== thread) return
      threads.delete(key)
      if (threads.size === 0) stop()
    }
  }
}

/**
 * A Codex or Muse thread's app tools on the endpoint, in place of the bridge
 * child its stdio entry would start. Null where the entry names no thread, where
 * TEMP_CODE_APP_TOOLS_STDIO=1 asks for the child, or where the endpoint cannot
 * open: the caller then starts the child as before.
 */
export async function appToolsOverHttp(sessionId: string, entry: Record<string, unknown> | null): Promise<{ url: string; token: string; close(): void } | null> {
  const env = entry?.env as Record<string, string> | undefined
  if (!env?.TEMP_CODE_APP_TOKEN || process.env.TEMP_CODE_APP_TOOLS_STDIO === '1') return null
  try {
    const thread = await registerAppMcpThread(sessionId, { env })
    return thread && { url: `http://127.0.0.1:${thread.port}/mcp`, token: thread.token, close: thread.close }
  } catch (err) {
    console.warn(`[app-tools] ${sessionId}: the HTTP endpoint did not open (${err instanceof Error ? err.message : String(err)}); a bridge child serves the thread`)
    return null
  }
}

/** For tests and doctor lines: how many threads the endpoint serves, and how many calls wait on the app. */
export function appMcpHttpState(): { threads: number; serving: boolean; pending: number } {
  return { threads: threads.size, serving: serving !== null, pending: pending.size }
}
