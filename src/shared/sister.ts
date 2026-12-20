import type { ProviderId } from './catalog'

/**
 * The sister of a master thread (docs/agents/sister.md): a second session that answers and files pages to his Resources. Every name and list
 * that says what she may reach lives here, and each is an allow-list: a tool a later harness adds, a bridge method a
 * later build adds and a provider a later driver adds are refused until named here.
 */

/** Her one MCP server, run by the host in process (src/main/server/sister/tools.ts). */
export const SISTER_SERVER = 'sister'

/**
 * Her tools, each run by the host for her. In her request from her first turn. All read, but `file_page`, her one act:
 * a page of her words filed into her master's Resources (docs/agents/sister.md "Her one act").
 */
export const SISTER_TOOLS = ['batch_now', 'log', 'thread_read', 'find', 'cannot_know', 'file_page'] as const
export type SisterTool = (typeof SISTER_TOOLS)[number]

/**
 * Her tools that load on use (their descriptions reach her request only once she searches for one): the seat of
 * slice S3's reads (files, git, reviews, pictures, usage, other masters). Empty until that slice names them; a name
 * here is allowed by `sisterToolRefusal` and listed by her server as deferred.
 */
export const SISTER_TOOLS_ON_USE: readonly string[] = []

/** The harness's own tools she keeps: finding a tool that loads on use, and nothing else. No shell, no file tool, no web, no agent. */
export const SISTER_BUILTINS: readonly string[] = ['ToolSearch']

/** The providers a sister may run on: those whose harness the host can keep from its shell. */
export const SISTER_PROVIDERS: readonly ProviderId[] = ['claude']

/** The app bridge methods her token may call. None: on Claude Code her server is in process and she has no bridge. */
export const SISTER_BRIDGE_METHODS: readonly string[] = []

export const sisterToolName = (tool: string): string => `mcp__${SISTER_SERVER}__${tool}`

/** Why the sister may not call this tool of her harness, or null. Asked at every call, in every permission mode. */
export function sisterToolRefusal(toolName: string): string | null {
  const refused = `${toolName} is not available: this thread answers from its own read tools and files pages into his Resources, nothing else.`
  if (typeof toolName !== 'string' || !toolName) return 'This call is not available: this thread answers and files pages into his Resources, nothing else.'
  if (!toolName.startsWith('mcp__')) return SISTER_BUILTINS.includes(toolName) ? null : refused
  const prefix = `mcp__${SISTER_SERVER}__`
  if (!toolName.startsWith(prefix)) return refused
  const tool = toolName.slice(prefix.length)
  return (SISTER_TOOLS as readonly string[]).includes(tool) || SISTER_TOOLS_ON_USE.includes(tool) ? null : refused
}

/** Why the sister may not make this app or Mac bridge call, or null. */
export const sisterMethodRefusal = (method: string): string | null => (SISTER_BRIDGE_METHODS.includes(method) ? null : `forbidden: ${method} is not available to a sister`)

/** Why a sister cannot run on this provider, in his words, or null. */
export function sisterProviderRefusal(provider: string): string | null {
  return (SISTER_PROVIDERS as readonly string[]).includes(provider) ? null : 'The sister runs on Claude models only for now: the others cannot be kept from their shell. Pick a Claude model for her.'
}

/** The host's doors that take a thread's id and change something: each refuses a sister's. */
export const SISTER_REFUSED = 'refused: a sister answers and files pages into his Resources, nothing else. She is not a thread of any batch and takes no order.'

/** One thing she read, or the one page she filed (`resource`), as the host recorded it: never from her own words. */
export interface SisterSource {
  kind: 'board' | 'log' | 'thread' | 'notes' | 'search' | 'file' | 'resource'
  /** What a press opens: a thread's id (`<host>:<id>` on another computer), the master's id for the board and the log, a path for a file, a resource's id. */
  id: string
  /** The words the window shows. A thread's title is a thread's words: drawn as text, never as markup. */
  name: string
  /** When the thing last changed, epoch ms, as the host knew it at the read; null when it keeps no such time. */
  changedAt: number | null
  /** A thread's type, for its glyph; absent on every other kind. */
  type?: string | null
}

const SOURCES_OPEN = '<sources>'
const SOURCES_CLOSE = '</sources>'
/** At most this many sources ride one tool answer. */
export const SISTER_SOURCES_MAX = 40

/**
 * A tool answer as she reads it: the host's line of what it read, then the body. The line is the answer's first,
 * written by the host, so nothing a thread wrote (the body) can stand in its place: `sourcesOf` reads the first line alone.
 */
export function withSources(sources: readonly SisterSource[], body: string): string {
  return `${SOURCES_OPEN}${JSON.stringify(sources.slice(0, SISTER_SOURCES_MAX))}${SOURCES_CLOSE}\n${body}`
}

const KINDS: readonly string[] = ['board', 'log', 'thread', 'notes', 'search', 'file', 'resource']

/** The sources the host wrote on a tool answer's first line; none when the answer has no such line. */
export function sourcesOf(output: string): SisterSource[] {
  if (!output.startsWith(SOURCES_OPEN)) return []
  const end = output.indexOf('\n')
  const line = end < 0 ? output : output.slice(0, end)
  if (!line.endsWith(SOURCES_CLOSE)) return []
  try {
    const parsed: unknown = JSON.parse(line.slice(SOURCES_OPEN.length, line.length - SOURCES_CLOSE.length))
    if (!Array.isArray(parsed)) return []
    const out: SisterSource[] = []
    for (const row of parsed.slice(0, SISTER_SOURCES_MAX)) {
      const r = row as Partial<SisterSource> | null
      if (!r || typeof r.id !== 'string' || typeof r.name !== 'string' || typeof r.kind !== 'string' || !KINDS.includes(r.kind)) continue
      out.push({ kind: r.kind, id: r.id, name: r.name, changedAt: typeof r.changedAt === 'number' ? r.changedAt : null, ...(typeof r.type === 'string' ? { type: r.type } : {}) })
    }
    return out
  } catch {
    return []
  }
}

/** The setting that keeps his pick of her model, per master, on the master's computer. */
export const sisterPickKey = (masterId: string): string => `sister:${masterId}`

/** Her model: the master's (following it when it changes), or one he named with its options: effort, the 1M
 *  window, fast mode. An effort left out is the master's; a window or speed left out is 200k and standard. */
export type SisterPick = { same: true } | { same: false; model: string; reasoning?: string; context1m?: boolean; fast?: boolean }

export const SISTER_PICK_SAME: SisterPick = { same: true }

export function parseSisterPick(raw: string | null | undefined): SisterPick {
  if (!raw) return SISTER_PICK_SAME
  try {
    const v = JSON.parse(raw) as Partial<{ same: boolean; model: string; reasoning: string; context1m: boolean; fast: boolean }> | null
    if (v && v.same === false && typeof v.model === 'string' && v.model)
      return {
        same: false,
        model: v.model,
        ...(typeof v.reasoning === 'string' && v.reasoning ? { reasoning: v.reasoning } : {}),
        ...(typeof v.context1m === 'boolean' ? { context1m: v.context1m } : {}),
        ...(typeof v.fast === 'boolean' ? { fast: v.fast } : {})
      }
  } catch {
    // An unreadable pick is no pick.
  }
  return SISTER_PICK_SAME
}

/** Sectors whose masters have no sister until he says (plan call 4: Purdue, as a withheld mail chat). */
export const SISTER_WITHHELD_SECTORS: readonly string[] = ['purdue']

/** The title her row carries. No list shows it. */
export const SISTER_TITLE = 'Sister'

/** The longest question she takes, in characters. */
export const SISTER_QUESTION_MAX = 8000
