import type { SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import type { SessionMeta } from '@shared/events'
import { serversWords } from '@shared/servers/words'

/**
 * The server tools of a thread (docs/agents/servers.md "10. Agent tools"), on Claude's `app` server and through the
 * bridge of every other harness. Both mounts are in place and list nothing until the tools are built, so no thread
 * pays for them.
 */

/** A tool as the bridge lists it. */
export interface ServerToolListing {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** Claude's, on the thread's `app` server. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serverTools(_session: SessionMeta): SdkMcpToolDefinition<any>[] {
  return []
}

/** Whether the bridge of this thread asks for the list (`TEMP_CODE_SERVERS`), fixed at its spawn. */
export const offersServerTools = (_session: SessionMeta): boolean => false

/** `app.serverTools` */
export const bridgeServerTools = (_session: SessionMeta): { tools: ServerToolListing[] } => ({ tools: [] })

/** `app.server`: one call of the thread its `appToken` proves. */
export async function callServerTool(_session: SessionMeta, _tool: string, _args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
  return { text: serversWords('not-set-up'), isError: true }
}
