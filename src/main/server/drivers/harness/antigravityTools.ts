import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { bridgeMcpConfig } from '../../apptools'
import { spawnLowered } from '../../childPriority'
import type { AgyMcpServer } from './antigravityProtocol'

/**
 * The app's tools for one Antigravity thread. agy takes HTTP MCP servers
 * alone, so the thread gets the app bridge (scripts/app-mcp-bridge.mjs) in
 * its HTTP mode: its own process, the same tool list and token as a Codex or
 * Muse thread's, on a port of its own on 127.0.0.1. The token rides in the
 * entry's header, never in its URL; the bridge refuses a request without it
 * (`httpRefusal`) and the app judges every call again (`bridgeCallRefusal`).
 */
export interface AgyAppTools {
  /** The session's `mcpServers`, on `session/new` and every resume or load. */
  servers: AgyMcpServer[]
  /** Ends the bridge: the driver calls it when agy goes, and its stdin's end does it if the server dies. */
  close(): void
}

/** The `mcpServers` entry for a bridge listening on `port`. */
export function appToolsServer(port: number, token: string): AgyMcpServer {
  return { type: 'http', name: 'app', url: `http://127.0.0.1:${port}/mcp`, headers: [{ name: 'Authorization', value: `Bearer ${token}` }] }
}

type BridgeConfig = { command: string; args: string[]; env: Record<string, string> }

/**
 * Starts the thread's bridge and waits for its port. None when this server
 * has no bridge (its script was not found): the thread then runs without the
 * app's tools, as a Codex thread would. A bridge that fails to start fails the
 * thread's start in words.
 */
export async function startAppTools(sessionId: string, config = bridgeMcpConfig(sessionId, { computerImages: 'parts' }) as unknown as BridgeConfig | null, timeoutMs = 10_000): Promise<AgyAppTools | null> {
  if (!config) return null
  const token = config.env.TEMP_CODE_APP_TOKEN
  const child: ChildProcess = spawnLowered('harness')(config.command, config.args, {
    env: { PATH: process.env.PATH ?? '', ...config.env, TEMP_CODE_MCP_HTTP: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  })
  const close = (): void => {
    child.stdin?.end()
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
  // Its own words of failure; they carry no token (the bridge never prints it).
  createInterface({ input: child.stderr! }).on('line', (line) => console.error(`[agy-tools] ${sessionId}: ${line}`))
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no port in ${timeoutMs / 1000} s`)), timeoutMs)
    const done = (): void => clearTimeout(timer)
    child.once('error', (err) => (done(), reject(err)))
    child.once('exit', (code, signal) => (done(), reject(new Error(`it exited (${signal ?? code})`))))
    createInterface({ input: child.stdout! }).on('line', (line) => {
      const m = /^listening (\d+)$/.exec(line)
      if (m) (done(), resolve(Number(m[1])))
    })
  }).catch((err: Error) => {
    close()
    throw new Error(`the app's tools for Antigravity did not start: ${err.message}`)
  })
  return { servers: [appToolsServer(port, token)], close }
}
