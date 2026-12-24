import { bridgeMcpConfig, lateToolAnswer } from '../../apptools'
import type { AgyMcpServer } from './antigravityProtocol'

/**
 * The app's tools for one Antigravity thread. agy takes HTTP MCP servers
 * alone, so the thread is registered with the app's own loopback endpoint
 * (appMcpHttp.ts): the bridge script's code, run in this process, with the
 * same tool list and token as a Codex or Muse thread's bridge, and no process
 * of its own. The token rides in the entry's header, never in its URL; the
 * endpoint refuses a request without it (`httpRefusal`) and the app judges
 * every call again (`bridgeCallRefusal`).
 */
export interface AgyAppTools {
  /** The session's `mcpServers`, on `session/new` and every resume or load. */
  servers: AgyMcpServer[]
  /** Withdraws the thread from the endpoint: the driver calls it when agy goes. */
  close(): void
}

/** The most text an app tool's answer gives agy, under agy's own 46,080-byte cut of a file read: a thread digest or a
 *  long list once filled Gemini's turns with one call's text (docs/agents/antigravity.md "A refused request"). */
export const AGY_TOOL_RESULT_MAX = 40 * 1024

/** One server on the app's endpoint as a session's `mcpServers` names it, its token in a header. */
export const mcpEntry = (name: string, url: string, token: string): AgyMcpServer => ({ type: 'http', name, url, headers: [{ name: 'Authorization', value: `Bearer ${token}` }] })

/** The app's own entry, for the endpoint listening on `port`. */
export const appToolsServer = (port: number, token: string): AgyMcpServer => mcpEntry('app', `http://127.0.0.1:${port}/mcp`, token)

/**
 * Registers the thread's tools. None when this server has no bridge: the
 * thread then runs without the app's tools, as a Codex thread would. An
 * endpoint that cannot open fails the thread's start in words. agy ends a call
 * at its own limit, so a long one answers before that and its outcome comes as
 * a report (callHold.ts).
 */
export async function startAppTools(sessionId: string, config = bridgeMcpConfig(sessionId, { computerImages: 'parts' }) as { env: Record<string, string> } | null): Promise<AgyAppTools | null> {
  if (!config) return null
  // Loaded with the first Antigravity thread: the bridge's tool tables stay out of a host that never starts one.
  const { registerAppMcpThread } = await import('../../appMcpHttp')
  const thread = await registerAppMcpThread(sessionId, config, { maxResultBytes: AGY_TOOL_RESULT_MAX, late: (answer) => lateToolAnswer(sessionId, answer) }).catch((err: Error) => {
    throw new Error(`the app's tools for Antigravity did not start: ${err.message}`)
  })
  return thread && { servers: [appToolsServer(thread.port, thread.token)], close: thread.close }
}
