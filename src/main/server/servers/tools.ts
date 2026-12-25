import { z } from 'zod'
import type { SessionMeta } from '@shared/events'
import type { ServerOffer } from '@shared/servers/peer'
import { asServersError } from '@shared/servers/words'
import type { McpServerLike } from '../addons/exposure'
import type { ServersHost } from './host'
import { ServerToolCalls, type ToolAnswer } from './toolCalls'
import { isServerTool, SERVER_DESCRIPTIONS, SERVER_SHAPES, SERVER_TOOL_NAMES, serversCame, serversLine, SERVERS_LATER, type ServerToolArgs, type ServerToolName } from './toolShapes'

/**
 * The server tools of a thread (docs/agents/servers.md "10. Agent tools"), on Claude's `app` server and through the
 * bridge of every other harness: one table of names, words and shapes (toolShapes.ts), one body for each (toolCalls.ts).
 * A thread that may use no server is listed none of them.
 */

/** A tool as the bridge lists it. */
export interface ServerToolListing {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}
export interface ServerTools {
  host: Pick<ServersHost, 'agent' | 'offersTo' | 'offersSoon' | 'onOffers' | 'raise'>
  /** this computer */
  env: string
}

let at: (ServerTools & { calls: ServerToolCalls }) | null = null
/** Set once, as the host starts (index.ts). */
export function setServerTools(next: ServerTools | null): void {
  begun.clear()
  at = next && { ...next, calls: new ServerToolCalls({ env: next.env, agent: (id, method, params) => next.host.agent(id, method, params), raise: (id, line) => next.host.raise(id, line) }) }
}

/** How each thread's harness began: `listed`, with the server tools; `owed`, their line (`serversLine`) still to be read; `put`, told that they come later. */
const begun = new Map<string, { listed: boolean; owed: boolean; put?: true }>()
const began = (id: string, listed: boolean, had: boolean): void => void begun.set(id, { listed, owed: !had || !!begun.get(id)?.owed })

/**
 * Asked as each turn of a thread starts, and as a message steers one: servers opened to it since its harness began (the
 * first was added, or one went from Off to Ask). `restart`: a harness other than Claude Code reads its list once, so
 * this turn needs a fresh one, unless `busy`, when that would end the thread's own work. `line`: what it is told, once.
 */
export function serversCameTo(session: Row & Pick<SessionMeta, 'provider'>, busy: boolean): { restart: boolean; line: string } | null {
  const was = begun.get(session.id)
  if (!was || (was.listed && !was.owed) || offerFor(session) !== 'all') return null
  if (!was.listed && busy) {
    if (was.put) return null
    was.put = true
    return { restart: false, line: SERVERS_LATER }
  }
  was.owed = false
  delete was.put
  return { restart: !was.listed, line: serversCame(session.provider === 'claude') }
}

type Row = Pick<SessionMeta, 'id'> & Partial<Pick<SessionMeta, 'agentType'>>
/** A reviewer reads code: it works on no server. */
const offerFor = (session: Row): ServerOffer => (at && session.agentType !== 'reviewer' ? at.host.offersTo(session.id) : 'none')

/** With no server yet a thread that has tool search is listed the one tool that adds the first; no other pays a word for it. */
const LISTED: Record<ServerOffer, readonly ServerToolName[]> = { none: [], first: ['server_setup'], all: SERVER_TOOL_NAMES }

const SEARCH_HINT = 'server ssh sftp: his external machines, run commands, files, terminals, deploy, logs'
const READS: ReadonlySet<ServerToolName> = new Set(['server_list', 'server_run_read'])

/**
 * Claude's, on the thread's running `app` server and behind its tool search: they come as the first server does and go
 * when agents are shut out of every one. The answer ends that.
 */
export function followServerTools(session: Row & { cwd: string }, instance: McpServerLike, cwdOf: () => string = () => session.cwd): () => void {
  if (!at) return () => {}
  began(session.id, true, offerFor(session) === 'all')
  const listed = new Map<ServerToolName, { remove(): void }>()
  const sync = (): void => {
    const want = LISTED[offerFor(session)]
    for (const [name, handle] of [...listed]) {
      if (want.includes(name)) continue
      listed.delete(name)
      try {
        handle.remove()
      } catch {
        // the server closed
      }
    }
    for (const name of want) {
      if (listed.has(name)) continue
      const handle = instance.registerTool(
        name,
        {
          description: SERVER_DESCRIPTIONS[name],
          inputSchema: z.object(SERVER_SHAPES[name] as z.ZodRawShape),
          annotations: { readOnlyHint: READS.has(name) },
          _meta: { 'anthropic/alwaysLoad': false, 'anthropic/searchHint': SEARCH_HINT }
        },
        async (args) => {
          const { text, isError } = await callServerTool({ ...session, cwd: cwdOf() }, name, args)
          return { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) }
        }
      )
      listed.set(name, handle)
    }
  }
  sync()
  return at.host.onOffers(sync)
}

/** Whether the bridge of this thread asks for the list (`TEMP_CODE_SERVERS`), fixed as its harness starts, which this is asked for. */
export function offersServerTools(session: Row): boolean {
  const has = offerFor(session) === 'all'
  const asks = has || (!!at?.host.offersSoon() && session.agentType !== 'reviewer')
  began(session.id, asks, has)
  return asks
}

/** What a thread that is listed the tools reads with its other mechanics; '' for every other. */
export const serversLineFor = (session: Row, search: boolean): string => (offerFor(session) === 'all' ? serversLine(search) : '')

/** Left out of the bridge's list, where every thread pays for it on each request: the call itself holds a text to its length (`callServerTool`). */
const spare = (key: string, value: unknown): unknown => (key === 'maxLength' || key === '$schema' || (key === 'maximum' && value === Number.MAX_SAFE_INTEGER) ? undefined : value)
/** The list as the bridge has it, which its harness reads once. */
export const serverToolList = (): ServerToolListing[] =>
  SERVER_TOOL_NAMES.map((name) => ({
    name,
    description: SERVER_DESCRIPTIONS[name],
    inputSchema: JSON.parse(JSON.stringify(z.toJSONSchema(z.object(SERVER_SHAPES[name] as z.ZodRawShape), { io: 'input' }), spare)) as Record<string, unknown>
  }))

/** The most one start waits, whatever `offersSoon` goes on saying: Docket that never comes to look, a service that comes and goes. */
const LIST_MS = 5_000
/** `app.serverTools`: a service that is being found again is waited for a moment, where what it offers is not known without it. */
export async function bridgeServerTools(session: Row): Promise<{ tools: ServerToolListing[] }> {
  for (const until = Date.now() + LIST_MS; offerFor(session) !== 'all' && at?.host.offersSoon() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 100))
  const tools = offerFor(session) === 'all' ? serverToolList() : []
  const was = begun.get(session.id)
  if (was) was.listed = tools.length > 0
  return { tools }
}

/** One call of a thread: Claude's, or `app.server` for the thread its `appToken` proves. */
export async function callServerTool(session: Row & { cwd: string }, name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
  const refuse = (text: string): ToolAnswer => ({ text: `refused: ${text}`, isError: true })
  if (!at || session.agentType === 'reviewer') return refuse('this thread may not use servers.')
  if (!isServerTool(name)) return refuse(`no tool ${name}`)
  const shape = SERVER_SHAPES[name] as z.ZodRawShape
  const read = z.strictObject(shape).safeParse(args ?? {})
  if (!read.success) {
    const extra = read.error.issues.flatMap((i) => (i.code === 'unrecognized_keys' && !i.path.length ? i.keys : []))
    return refuse(extra.length ? `${name} has no argument ${extra.join(', ')}. It takes ${Object.keys(shape).join(', ')}.` : read.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '))
  }
  try {
    return await at.calls.call({ id: session.id, cwd: session.cwd }, name, read.data as ServerToolArgs<typeof name>)
  } catch (err) {
    // a fault of ours: its words may hold what was sent
    const known = asServersError(err)
    console.error(`[servers] ${name}: ${known.code}`)
    return { text: known.words, isError: true }
  }
}
