import { open, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Attachment, LimitWindow, PermissionPolicy } from '@shared/events'
import { AGY_NO_CAPACITY, AGY_PROTOCOL_UNKNOWN, AGY_REQUEST_REFUSED, AGY_SIGNED_OUT } from './antigravityWords'
import { JsonRpcError } from './jsonRpc'
import { extractToolPreview } from './preview'
import type { HarnessEvent, PlanItem } from './types'

/**
 * The pure half of the Antigravity driver: what Docket says to `agy acp` and
 * what it makes of the answers (drivers/antigravity.ts is the driver,
 * antigravityEngine.ts the wire). Written from the handshake of agy 1.5.26
 * recorded signed out (fixtures/antigravity/1.5.26) and from T3 Code's
 * adapter at 29426f3, which has run agy signed in; every shape no signed-out
 * run can show is marked "unproven" in docs/agents/antigravity.md.
 */

// ── the handshake ───────────────────────────────────────────────────

/** The ACP protocol versions a pinned agy answered `initialize` with; one fixture folder each. */
export const AGY_PROTOCOLS: readonly number[] = [1]

/** agy runs its own shell and writes files itself: advertising writes swaps its diff edits for whole-file client writes (T3). */
export const AGY_CLIENT_CAPABILITIES = { fs: { readTextFile: false, writeTextFile: false }, terminal: false } as const

/** Who we are, in truth: never another editor's name, whatever models that would unlock. */
export function initializeParams(appVersion: string): Record<string, unknown> {
  return {
    protocolVersion: AGY_PROTOCOLS[AGY_PROTOCOLS.length - 1],
    clientCapabilities: AGY_CLIENT_CAPABILITIES,
    clientInfo: { name: 'docket', title: 'Docket', version: appVersion }
  }
}

export interface AgyHandshake {
  protocol: number
  /** `agentInfo.version` ("1.5.26"); null when agy named none. */
  agentVersion: string | null
  resume: boolean
  load: boolean
  image: boolean
  embeddedContext: boolean
  /** `mcpCapabilities.http`: the only MCP transport 1.5.26 advertises. */
  httpMcp: boolean
  /** `_meta.antigravity.systemPrompt.append`: the session may carry an appended system prompt. */
  systemPromptAppend: boolean
  authMethods: string[]
}

export { AGY_NO_CAPACITY, AGY_PROTOCOL_UNKNOWN, AGY_REQUEST_REFUSED, AGY_SIGNED_OUT, modelRefusal } from './antigravityWords'

/** What `initialize` answered, or a plain refusal of a protocol we have never seen. */
export function readHandshake(result: unknown): AgyHandshake {
  const rec = asRecord(result) ?? {}
  const protocol = typeof rec.protocolVersion === 'number' ? rec.protocolVersion : NaN
  const caps = asRecord(rec.agentCapabilities) ?? {}
  const agentVersion = stringOf(asRecord(rec.agentInfo)?.version) ?? null
  if (!AGY_PROTOCOLS.includes(protocol)) {
    throw new Error(
      `This agy${agentVersion ? ` (${agentVersion})` : ''} ${AGY_PROTOCOL_UNKNOWN}: it answered protocol ${Number.isNaN(protocol) ? 'none' : protocol}, and Docket knows ${AGY_PROTOCOLS.join(', ')}. Update Docket, or install an agy it was proven with.`
    )
  }
  // 1.5.26 sends each capability block in camelCase and in snake_case; the camelCase one is ACP's.
  const session = asRecord(caps.sessionCapabilities) ?? asRecord(caps.session_capabilities) ?? {}
  const prompt = asRecord(caps.promptCapabilities) ?? asRecord(caps.prompt_capabilities) ?? {}
  const mcp = asRecord(caps.mcpCapabilities) ?? asRecord(caps.mcp_capabilities) ?? {}
  const ext = asRecord(asRecord(caps._meta)?.antigravity)
  return {
    protocol,
    agentVersion,
    resume: session.resume != null,
    load: caps.loadSession === true || caps.load_session === true || session.load != null,
    image: prompt.image === true,
    embeddedContext: prompt.embeddedContext === true,
    httpMcp: mcp.http === true,
    systemPromptAppend: asRecord(ext?.systemPrompt)?.append === true,
    authMethods: (Array.isArray(rec.authMethods) ? rec.authMethods : []).flatMap((m) => stringOf(asRecord(m)?.id) ?? [])
  }
}

/** The sign-in a personal Google account uses; agy's other three (Enterprise, an API key, Vertex) are a later lane. */
export const AGY_AUTH_METHOD = 'oauth-personal'

// ── signed out ──────────────────────────────────────────────────────

/**
 * agy's own ways of saying "signed out": `-32000` on every session call; and
 * on `authenticate`, `-32603` "No browser is available here…" where it sees
 * no display (always, for our children: antigravityEngine.ts sets
 * `SSH_CONNECTION`) or "Couldn't sign in: couldn't open a web browser…".
 */
export function isSignedOut(error: unknown): boolean {
  if (!(error instanceof JsonRpcError)) return false
  if (error.code === -32000) return true
  return error.code === -32603 && /^(?:No browser is available here|Couldn't sign in)/.test(error.message)
}

/** A stdout line that is agy offering a Google sign-in link in place of a frame. Never shown, never followed. */
export function isSignInLink(line: string): boolean {
  return /https:\/\/accounts\.google\.com\/o\/oauth2\//.test(line) || /^Open (?:the following|this) link/i.test(line)
}

/** `-32002`: agy refuses a session id it has no record of, or one another app made (its changelog, 1.5.x). */
export function isSessionLost(error: unknown): boolean {
  if (!(error instanceof JsonRpcError)) return false
  return error.code === -32002 || /session[^.]{0,40}not found|no such session|unknown session/i.test(error.message)
}

// ── the session ─────────────────────────────────────────────────────

/** One MCP server handed to a session. agy 1.5.26 takes HTTP alone. */
export interface AgyMcpServer {
  type: 'http'
  name: string
  url: string
  headers: Array<{ name: string; value: string }>
}

export interface AgySessionInput {
  cwd: string
  /** The session's MCP servers, on `session/new` and on every resume or load alike. */
  mcpServers: readonly AgyMcpServer[]
  /** Appended to agy's own system prompt; sent only where the handshake advertises it. */
  systemPromptAppend?: string | null
}

/** The fields `session/new`, `session/resume` and `session/load` share. */
export function sessionParams(input: AgySessionInput, handshake: AgyHandshake, sessionId?: string): Record<string, unknown> {
  const append = input.systemPromptAppend?.trim()
  return {
    ...(sessionId ? { sessionId } : {}),
    cwd: input.cwd,
    // A server agy did not say it can reach would fail the whole session over one entry.
    mcpServers: handshake.httpMcp ? [...input.mcpServers] : [],
    ...(append && handshake.systemPromptAppend ? { _meta: { antigravity: { systemPrompt: { append } } } } : {})
  }
}

export interface AgyConfigChoice {
  value: string
  name: string
}

export interface AgyConfigOption {
  id: string
  category: string | null
  current: string | null
  choices: AgyConfigChoice[]
}

/** A session's `configOptions` (from `session/new`, a resume, a `set_config_option` answer or a `config_option_update`), selects only. */
export function configOptionsOf(raw: unknown): AgyConfigOption[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    const rec = asRecord(item)
    const id = stringOf(rec?.id)
    if (!rec || !id || (rec.type !== undefined && rec.type !== 'select')) return []
    const flat = (Array.isArray(rec.options) ? rec.options : []).flatMap((entry) => {
      const e = asRecord(entry)
      return Array.isArray(e?.options) ? e.options : [entry]
    })
    const choices = flat.flatMap((entry) => {
      const value = stringOf(asRecord(entry)?.value)
      return value ? [{ value, name: stringOf(asRecord(entry)?.name) ?? value }] : []
    })
    return [{ id, category: stringOf(rec.category) ?? null, current: stringOf(rec.currentValue) ?? null, choices }]
  })
}

/** The model picker of a session: the option with id `model`. */
export const modelOption = (options: readonly AgyConfigOption[]): AgyConfigOption | undefined => options.find((o) => o.id === 'model')
/** The thinking level of the session's current model (agy 1.4+ reports it as its own option, per model). */
export const thoughtOption = (options: readonly AgyConfigOption[]): AgyConfigOption | undefined => options.find((o) => o.category === 'thought_level')

// ── the prompt ──────────────────────────────────────────────────────

export type AgyBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; mimeType: string; text: string } }
  | { type: 'resource_link'; uri: string; name: string; mimeType?: string; size?: number }

export const AGY_MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const AGY_MAX_TEXT_BYTES = 1024 * 1024
/** Everything sent inline in one message, images and text together. */
export const AGY_MAX_INLINE_BYTES = 50 * 1024 * 1024

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp' }
const AGY_IMAGES = new Set(Object.values(IMAGE_MIME))
const TEXT_MIME = new Set(['application/json', 'application/ld+json', 'application/javascript', 'application/typescript', 'application/xml', 'application/yaml', 'application/x-yaml', 'application/x-sh'])
const TEXT_EXT = new Set(
  '.txt .md .mdx .json .jsonl .yaml .yml .toml .xml .csv .tsv .js .jsx .mjs .cjs .ts .tsx .html .css .scss .less .py .rs .go .java .kt .swift .c .h .cc .cpp .hpp .cs .rb .php .sh .bash .zsh .sql .graphql .svelte .vue .log .diff .patch .ini .conf'.split(
    ' '
  )
)

/**
 * A message as ACP content blocks. An image agy takes (png, jpeg, webp, bmp,
 * up to 10 MiB) goes inline; a text file up to 1 MiB that decodes as UTF-8
 * goes as an embedded resource; a PDF goes as a link that names its type,
 * which is what T3 Code's adapter really sends (agy opens it with its own
 * reader); everything else, and whatever is too large or cannot be read, is a
 * `resource_link` agy may open with its own tools. Nothing fails a send.
 */
export async function promptBlocks(text: string, attachments: readonly Attachment[], caps: Pick<AgyHandshake, 'image' | 'embeddedContext'>): Promise<AgyBlock[]> {
  const blocks: AgyBlock[] = []
  if (text.trim()) blocks.push({ type: 'text', text })
  let inline = 0
  for (const a of attachments) {
    const ext = extname(a.path).toLowerCase()
    const mime = (a.mime ?? IMAGE_MIME[ext] ?? '').split(';', 1)[0].trim().toLowerCase()
    const uri = pathToFileURL(a.path).href
    const size = await stat(a.path).then(
      (s) => (s.isFile() ? s.size : null),
      () => null
    )
    const link = (): AgyBlock => ({ type: 'resource_link', uri, name: a.name, ...(mime ? { mimeType: mime } : {}), ...(size === null ? {} : { size }) })
    const image = a.kind === 'image' && AGY_IMAGES.has(mime) && caps.image
    const textFile = a.kind === 'file' && caps.embeddedContext && (mime.startsWith('text/') || TEXT_MIME.has(mime) || TEXT_EXT.has(ext))
    const limit = image ? AGY_MAX_IMAGE_BYTES : textFile ? AGY_MAX_TEXT_BYTES : 0
    if (size === null || size > limit || inline + size > AGY_MAX_INLINE_BYTES) {
      blocks.push(link())
      continue
    }
    const bytes = await readUpTo(a.path, limit + 1)
    if (!bytes || bytes.length > limit) {
      blocks.push(link())
      continue
    }
    if (image) {
      inline += bytes.length
      blocks.push({ type: 'image', data: bytes.toString('base64'), mimeType: mime })
      continue
    }
    const decoded = decodeText(bytes)
    if (decoded === null) {
      blocks.push(link())
      continue
    }
    inline += bytes.length
    blocks.push({ type: 'resource', resource: { uri, mimeType: mime || 'text/plain', text: decoded } })
  }
  return blocks
}

async function readUpTo(path: string, max: number): Promise<Buffer | null> {
  try {
    const file = await open(path, 'r')
    try {
      const buf = Buffer.alloc(max)
      const { bytesRead } = await file.read(buf, 0, max, 0)
      return buf.subarray(0, bytesRead)
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/** UTF-8 text, or null for anything else (binary and other encodings stay a link). */
function decodeText(bytes: Buffer): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\0') ? null : text
  } catch {
    return null
  }
}

// ── session/update → harness events ─────────────────────────────────

/** What a session's updates have said so far that a later one, or the driver, reads back. */
export interface AgyUpdateState {
  /** `update_steps` calls: agy reports its checklist as tool calls, never as ACP `plan` updates. */
  planCalls: Set<string>
  /** Tool calls announced and not yet ended. */
  openTools: Set<string>
  /** Slash commands the session advertises (`/compact`). */
  commands: Set<string>
  options: AgyConfigOption[]
  /** The last context reading, for a compaction's before and after. */
  contextTokens: number | null
  /** The checklist as last sent: agy repeats the steps on a call's closing
   *  frame (live, 1.5.26), and a repeat makes no second task-list row. */
  lastPlan: string | null
}

export const newUpdateState = (): AgyUpdateState => ({ planCalls: new Set(), openTools: new Set(), commands: new Set(), options: [], contextTokens: null, lastPlan: null })

const TOOL_TEXT_LIMIT = 8_000
const ENDED = new Set(['completed', 'failed', 'cancelled', 'canceled'])

export interface AgyUpdate {
  events: HarnessEvent[]
  /** A `usage_update`: agy ends each model reply with one. */
  replyEnded: boolean
}

/** One `session/update` notification as harness events. A session id other than `sessionId` (a subagent's) is dropped. */
export function eventsOfUpdate(params: unknown, state: AgyUpdateState, sessionId?: string): AgyUpdate {
  const rec = asRecord(params)
  const update = asRecord(rec?.update)
  const none: AgyUpdate = { events: [], replyEnded: false }
  if (!rec || !update) return none
  if (sessionId && typeof rec.sessionId === 'string' && rec.sessionId !== sessionId) return none
  const kind = String(update.sessionUpdate ?? '')
  switch (kind) {
    case 'agent_message_chunk': {
      const text = contentText(update.content)
      return { events: text ? [{ type: 'message.delta', text }] : [], replyEnded: false }
    }
    case 'agent_thought_chunk': {
      const text = contentText(update.content)
      return { events: text ? [{ type: 'reasoning.delta', text }] : [], replyEnded: false }
    }
    case 'tool_call':
    case 'tool_call_update':
      return { events: toolEvents(kind, update, state), replyEnded: false }
    case 'plan':
      return { events: planEvents(update.entries, state), replyEnded: false }
    case 'usage_update': {
      const used = numberOf(update.used)
      const size = numberOf(update.size)
      if (used !== undefined) state.contextTokens = used
      return { events: used === undefined ? [] : [{ type: 'context', used, ...(size ? { window: size } : {}) }], replyEnded: true }
    }
    case 'available_commands_update': {
      state.commands = new Set((Array.isArray(update.availableCommands) ? update.availableCommands : []).flatMap((c) => stringOf(asRecord(c)?.name) ?? []))
      return none
    }
    case 'config_option_update':
      state.options = configOptionsOf(update.configOptions)
      return none
    default:
      // user_message_chunk (a load's replay), current_mode_update, session_info_update: nothing a row shows.
      return none
  }
}

/**
 * A call of one of agy's own subagents. Their calls, and their asks, reach the
 * thread on the thread's own session id, each call id led by the subagent's
 * conversation id (`<uuid>:call_…`, live, 1.5.26); the thread's own are bare
 * (`call_…`). A subagent's call is no row of the thread's.
 */
export const isSubagentCall = (callId: string | undefined): boolean => !!callId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:/i.test(callId)

function toolEvents(kind: string, update: Record<string, unknown>, state: AgyUpdateState): HarnessEvent[] {
  const callId = stringOf(update.toolCallId)
  if (!callId || isSubagentCall(callId)) return []
  const status = stringOf(update.status)
  const ended = !!status && ENDED.has(status)
  if (ended) state.openTools.delete(callId)
  else state.openTools.add(callId)
  const title = stringOf(update.title)
  if (title && /^Run(?:ning)? update_steps\??$/.test(title)) state.planCalls.add(callId)
  if (state.planCalls.has(callId)) {
    if (ended) state.planCalls.delete(callId)
    return planEvents(stepsOf(update.rawInput), state)
  }
  const input = toolInput(update.rawInput)
  const command = stringOf(input?.command)
  const toolKind = stringOf(update.kind) ?? (command ? 'execute' : undefined)
  if (toolKind === 'read' && isSchemaRead(input)) return []
  const face = { ...update, ...(input ? { rawInput: input } : {}), ...(toolKind ? { kind: toolKind } : {}) }
  const preview = extractToolPreview(face, face)
  const shown = command ?? title
  const out = toolOutput(update, toolKind)
  const failed = status === 'completed' && out.exitCode !== undefined && out.exitCode !== 0
  const detail = out.text ?? (ended ? writeWords(input, update.content) : undefined)
  return [
    {
      type: kind === 'tool_call' ? 'tool.started' : 'tool.updated',
      callId,
      // A first frame always carries a title on the wire; an update may name none and keeps the row's.
      title: (kind === 'tool_call' ? (shown ?? 'Tool') : shown) as string,
      ...(toolKind ? { kind: toolKind } : {}),
      ...(status ? { status: failed ? 'failed' : status } : {}),
      ...(detail ? { detail } : {}),
      ...(preview ? { preview } : {}),
      ...(input ? { input } : {})
    }
  ]
}

/**
 * agy reads an app tool's schema from its profile before the tool's first call
 * (`<profile>/antigravity-acp/mcp/<server>/<tool>.json`, live, 1.5.26): plumbing
 * of the lazy loader, no row of the thread's. Matched on the path, never a loose substring.
 */
export const isSchemaRead = (input: Record<string, unknown> | undefined): boolean => {
  const path = stringOf(input?.file_path)
  return !!path && /(?:^|\/)antigravity-acp\/mcp\/(?:[^/]+\/)*[^/]+\.json$/.test(path)
}

/**
 * agy's `rawInput` under the keys every row, Undo and the working line read
 * (Claude's), agy's own kept beside them:
 *
 * - a shell call's `CommandLine`, `Cwd` and one-line `toolSummary` as `command`, `cwd`, `description`;
 * - `Path` (or `TargetFile`) as `file_path`; a read's `StartLine`/`EndLine` as `offset`/`limit`;
 * - an edit by its shape (live, 1.5.26): `{Target, Replacement}` as Edit's
 *   `old_string`/`new_string`, `{Edits: [{Target, Replacement}]}` as MultiEdit's
 *   `edits`, `{Content}` as Write's `content`, and `{Content, Append: true}` as an
 *   Edit that adds at the end, never a whole-file rewrite (`agyToolName` names each);
 * - an MCP call through agy's lazy loader, `{ServerName, ToolName, Arguments}`, with
 *   its arguments lifted beside the two names, so a row reads them as it reads any MCP call's.
 */
function toolInput(raw: unknown): Record<string, unknown> | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  if (agyMcpName(rec)) return { ...asRecord(rec.Arguments), ServerName: rec.ServerName, ToolName: rec.ToolName }
  const command = stringOf(rec.command) ?? stringOf(rec.CommandLine) ?? stringOf(rec.commandLine) ?? stringOf(rec.command_line)
  const cwd = stringOf(rec.cwd) ?? stringOf(rec.Cwd) ?? stringOf(rec.WorkingDirectory) ?? stringOf(rec.workingDir) ?? stringOf(rec.working_dir)
  const description = stringOf(rec.description) ?? stringOf(rec.toolSummary)
  const path = stringOf(rec.file_path) ?? stringOf(rec.Path) ?? stringOf(rec.TargetFile)
  return {
    ...rec,
    ...(command ? { command } : {}),
    ...(cwd ? { cwd } : {}),
    ...(description ? { description } : {}),
    ...(path ? { file_path: path } : {}),
    ...readRange(rec),
    ...editOf(rec)
  }
}

/** A read's 1-based `StartLine`/`EndLine` (both ends kept) as Read's `offset`/`limit`. */
function readRange(rec: Record<string, unknown>): Record<string, number> {
  const start = numberOf(rec.StartLine)
  const end = numberOf(rec.EndLine)
  if (start === undefined) return {}
  return { offset: start, ...(end !== undefined && end >= start ? { limit: end - start + 1 } : {}) }
}

function editOf(rec: Record<string, unknown>): Record<string, unknown> {
  if (typeof rec.Target === 'string' && typeof rec.Replacement === 'string') return { old_string: rec.Target, new_string: rec.Replacement }
  if (Array.isArray(rec.Edits))
    return {
      edits: rec.Edits.flatMap((e) => {
        const r = asRecord(e)
        return r && typeof r.Target === 'string' && typeof r.Replacement === 'string' ? [{ ...r, old_string: r.Target, new_string: r.Replacement }] : []
      })
    }
  if (typeof rec.Content === 'string') return rec.Append === true ? { old_string: '', new_string: rec.Content } : { content: rec.Content }
  return {}
}

/**
 * A whole-file write's result in Claude's words, which the row reads for its
 * verb: agy's closing diff has no `oldText` for a file that was not there
 * (Created), and one for a file it wrote over (Edited). agy itself says nothing.
 */
function writeWords(input: Record<string, unknown> | undefined, content: unknown): string | undefined {
  const path = stringOf(input?.file_path)
  if (!path || typeof input?.content !== 'string' || !Array.isArray(content)) return undefined
  const diff = content.map(asRecord).find((c) => c?.type === 'diff')
  if (!diff) return undefined
  return typeof diff.oldText === 'string' ? `The file ${path} has been overwritten.` : `File created successfully at: ${path}`
}

// agy's header on a command's output: "Duration: 1m14s", "Command exited with code N.", "Command output:" (live, 1.5.26).
const COMMAND_HEADER = /^(?:Duration: [^\n]*\n+)?(?:Command exited with code (-?\d+)\.\n+)?(?:Command output:\n)?/

/**
 * What a call printed: the shell's output, else the text of its content
 * blocks; CRLF as LF and agy's command header cut, its exit code kept
 * (`rawOutput.exit_code`, else the header's). A read keeps the file's head,
 * where it starts; anything else its tail, where a command ends.
 */
function toolOutput(update: Record<string, unknown>, kind: string | undefined): { text?: string; exitCode?: number } {
  const out = asRecord(update.rawOutput)
  const combined =
    stringOf(out?.output) ?? stringOf(out?.combinedOutput) ?? stringOf(out?.combined_output) ?? (typeof update.rawOutput === 'string' ? update.rawOutput : undefined)
  const raw = (combined ?? (Array.isArray(update.content) ? update.content.map((c) => (asRecord(c)?.type === 'content' ? contentText(asRecord(c)?.content) : '')).filter(Boolean).join('\n') : '')).replace(/\r\n/g, '\n')
  const header = kind === 'execute' ? COMMAND_HEADER.exec(raw) : null
  const said = header?.[1] === undefined ? undefined : Number(header[1])
  const exitCode = numberOf(out?.exit_code) ?? numberOf(out?.exitCode) ?? said
  const trimmed = (header ? raw.slice(header[0].length) : raw).trim()
  const code = exitCode === undefined ? {} : { exitCode }
  if (!trimmed) return code
  if (trimmed.length <= TOOL_TEXT_LIMIT) return { ...code, text: trimmed }
  return { ...code, text: kind === 'read' ? `${trimmed.slice(0, TOOL_TEXT_LIMIT)}\n…` : `…\n${trimmed.slice(-TOOL_TEXT_LIMIT)}` }
}

function stepsOf(rawInput: unknown): unknown[] | undefined {
  const steps = asRecord(rawInput)?.steps
  if (!Array.isArray(steps)) return undefined
  return steps.map((s) => ({ content: asRecord(s)?.title, status: asRecord(s)?.status === 'done' ? 'completed' : asRecord(s)?.status }))
}

/** The checklist as one plan event, or nothing when it says what the last one said. */
function planEvents(entries: unknown, state: AgyUpdateState): HarnessEvent[] {
  const text = planText(entries)
  if (!text || text === state.lastPlan) return []
  state.lastPlan = text
  const items = planItems(entries)
  return [{ type: 'plan', text, ...(items.length ? { items } : {}) }]
}

/**
 * The same entries as structured steps on the todo fold's ladder, so the
 * translator can hand agy's checklist to the board as an `update_plan`
 * call. agy says `done` for a finished step; a cancelled one is no longer
 * open work, so it counts as completed rather than holding the percent
 * down for good (the list shows it ticked).
 */
function planItems(entries: unknown): PlanItem[] {
  if (!Array.isArray(entries)) return []
  return entries.flatMap((item) => {
    const rec = asRecord(item)
    const name = stringOf(rec?.content)?.trim()
    if (!name) return []
    const raw = String(rec?.status ?? 'pending')
    const status: PlanItem['status'] = raw === 'completed' || raw === 'done' || raw === 'cancelled' ? 'completed' : raw === 'in_progress' ? 'in_progress' : 'pending'
    return [{ name, status }]
  })
}

function planText(entries: unknown): string {
  if (!Array.isArray(entries)) return ''
  return entries
    .flatMap((item) => {
      const rec = asRecord(item)
      const content = stringOf(rec?.content)?.trim()
      if (!content) return []
      const status = String(rec?.status ?? 'pending')
      const mark = status === 'completed' ? '[x]' : status === 'in_progress' ? '[…]' : status === 'cancelled' ? '[-]' : '[ ]'
      return [`${mark} ${content}`]
    })
    .join('\n')
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(contentText).join('')
  const rec = asRecord(content)
  return rec && rec.type !== 'image' && typeof rec.text === 'string' ? rec.text : ''
}

/**
 * A tool's name for its row, from the little agy says. ACP gives a kind and a
 * title, never a name: a shell call is `execute`, the rest read "Run <tool>"
 * or "Running <tool>", an MCP call "Run mcp_<server>_<tool>" (1.5.8+) or,
 * through agy's lazy loader, "MCP Tool <tool>". A call whose input names its
 * server and tool (agy 1.5.26's lazy loader, under kind `execute`) is
 * `mcp__<server>__<tool>`, as every other harness names one. An edit is named
 * by its shape (MultiEdit, Write, else Edit). Undefined leaves the kind's own
 * name (Bash, Read, Edit…).
 */
export function agyToolName(tool: { title?: string; kind?: string; input?: unknown }): string | undefined {
  const mcp = agyMcpName(tool.input)
  if (mcp) return mcp
  if (tool.kind === 'edit') return editName(tool.input)
  if (tool.kind && tool.kind !== 'other') return undefined
  const title = tool.title?.trim() ?? ''
  return /^Run(?:ning)? ([A-Za-z0-9_.-]+)\??$/.exec(title)?.[1] ?? /^MCP Tool ([A-Za-z0-9_.-]+)\??$/.exec(title)?.[1]
}

/** An edit's name by its shape (`toolInput`): MultiEdit for a list of edits, Write for a whole file, else the kind's Edit. */
function editName(input: unknown): string | undefined {
  const rec = asRecord(input)
  if (Array.isArray(rec?.edits)) return 'MultiEdit'
  return typeof rec?.content === 'string' ? 'Write' : undefined
}

/** The app bridge's tools the app itself renders from (the board's task
 *  list, the inline pages): named bare, as codex.ts names them
 *  (APP_FACED_TOOLS), so the todo fold and the transcript read agy's calls
 *  as every other harness's. */
const APP_FACED_TOOLS = new Set(['update_plan', 'html_preview', 'html_render'])

/** `mcp__<server>__<tool>` for an input that names both (`ServerName`, `ToolName`); an app-faced tool bare; else undefined. */
function agyMcpName(input: unknown): string | undefined {
  const rec = asRecord(input)
  const server = stringOf(rec?.ServerName)
  const tool = stringOf(rec?.ToolName)
  if (!server || !tool) return undefined
  return server === 'app' && APP_FACED_TOOLS.has(tool) ? tool : `mcp__${server}__${tool}`
}

// ── session/request_permission ──────────────────────────────────────

export interface AgyOption {
  optionId: string
  name: string
  /** `allow_once`, `allow_always`, `reject_once`, `reject_always`; anything else is a question's choice. */
  kind: string
}

export interface AgyPermission {
  callId?: string
  /** agy's own words for the ask ("Run rm -rf build?"); absent, the card's line is made from the tool and its input. */
  title?: string
  kind?: string
  input: Record<string, unknown>
  options: AgyOption[]
  /** agy's own questions come through the permission method: their choices are answers, not approvals. */
  question: boolean
  /** An ask of one of agy's own subagents (`isSubagentCall`): refused with no card and no row. */
  subagent: boolean
}

export function permissionOf(params: unknown): AgyPermission {
  const rec = asRecord(params) ?? {}
  const tool = asRecord(rec.toolCall) ?? {}
  const callId = stringOf(tool.toolCallId)
  const input = toolInput(tool.rawInput) ?? {}
  const command = stringOf(input.command)
  const options = (Array.isArray(rec.options) ? rec.options : []).flatMap((item) => {
    const o = asRecord(item)
    const optionId = stringOf(o?.optionId)
    return optionId ? [{ optionId, name: stringOf(o?.name) ?? optionId, kind: stringOf(o?.kind) ?? '' }] : []
  })
  const kind = stringOf(tool.kind) ?? (command ? 'execute' : undefined)
  // A command's or an edit's title is the command itself or "File notes.txt": the card builds its own line ("Run git status…?").
  const title = kind === 'execute' || kind === 'edit' ? undefined : stringOf(tool.title)
  return {
    ...(callId ? { callId } : {}),
    ...(title ? { title } : {}),
    kind,
    input,
    options,
    question: !!callId && callId.startsWith('interaction_'),
    subagent: isSubagentCall(callId)
  }
}

/** The answer to send for an Allow or a Deny: the once option, else the always one; null when agy offered neither (answered `cancelled`). */
export function optionFor(allow: boolean, options: readonly AgyOption[]): string | null {
  const kinds = allow ? ['allow_once', 'allow_always'] : ['reject_once', 'reject_always']
  for (const kind of kinds) {
    const found = options.find((o) => o.kind === kind)
    if (found) return found.optionId
  }
  return null
}

export const selected = (optionId: string): Record<string, unknown> => ({ outcome: { outcome: 'selected', optionId } })
export const CANCELLED = { outcome: { outcome: 'cancelled' } } as const

/**
 * Whether the thread's access answers this ask with no card. agy refuses the
 * `auto_edit` and `yolo` modes, so its sessions stay in `default`, where it
 * asks before it acts, and the answer is ours. `edits` allows what touches
 * files and asks for a command, a fetch and anything unnamed; `safe` asks for
 * all of it; `auto` (Full access) is the registry's to decide, as Away is
 * (`requestApproval`, @shared/away `decideAsk`), so it is not answered here.
 */
export function editsAllow(policy: PermissionPolicy, kind: string | undefined): boolean {
  if (policy !== 'edits') return false
  return ['edit', 'read', 'search', 'delete', 'move', 'think'].includes((kind ?? '').toLowerCase())
}

// ── a turn's end ────────────────────────────────────────────────────

export type AgyTurnFailure =
  | { kind: 'limit'; window: LimitWindow; resetsAt: number | null; message: string }
  | { kind: 'signed-out'; message: string }
  | { kind: 'capacity'; message: string }
  | { kind: 'refused'; message: string }
  | { kind: 'error'; message: string }

// The Go harness's rendering of a Google API error: "Error 429, Message: …, Status: RESOURCE_EXHAUSTED".
const API_ERROR = /Error (\d{3}), Message: ((?:(?!, Status: |Error \d{3}, Message: ).)+), Status: ([A-Z_]+|\d{3}[^,\n]*)/s
// agy 1.5 with a Google account: "RESOURCE_EXHAUSTED (code 429): message".
const STATUS_ERROR = /(?<![A-Z_])([A-Z_]+) \(code (\d{3})\): ([^\n\r]+)/
// A control byte or a replacement character: where agy's words end in its protobuf step.
const NOT_TEXT = /[\u0000-\u0008\u000b-\u001f\ufffd]/
// Gemini's refusal of a request larger than its window, also a 400 INVALID_ARGUMENT.
const TOO_MANY_TOKENS = /exceeds the maximum number of tokens/i
const QUOTA_EXHAUSTED = /\breason"?\s*:\s*"?QUOTA_EXHAUSTED\b/
const RESET_TIMESTAMP = /\bquotaResetTimeStamp"?\s*:\s*"?([^\s\]",}]+)/
const DURATION = '(?:\\d+(?:\\.\\d+)?\\s*(?:days?|ms|d|h|m|s)\\s*)+'
const RESET_DELAY = new RegExp(`\\b(?:quotaResetDelay|retryDelay)"?\\s*:\\s*"?(${DURATION})`)
const RESETS_IN = new RegExp(`\\bResets? in (${DURATION})`, 'i')
const DURATION_PART = /(\d+(?:\.\d+)?)\s*(days?|ms|d|h|m|s)/g
const UNIT_MS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, day: 86_400_000, days: 86_400_000 }
const FIVE_HOUR = /5[- ]hour (?:usage )?limit|rolling 5[- ]hour/i
const WEEKLY = /weekly (?:usage )?limit|week(?:ly)? quota/i
const USAGE_LIMIT = /usage limit reached|quota (?:exhausted|exceeded)/i
const CAPACITY = /\b503\b|\bUNAVAILABLE\b|no capacity|overloaded|capacity (?:is )?(?:unavailable|exhausted)/i
const AUTH = /\b401\b|UNAUTHENTICATED|Authentication required/i

/** When the limit lifts, from agy's words: a timestamp, a Go duration ("4h12m3s"), or "Resets in 2 days". */
export function resetOf(text: string, now: number): number | null {
  const stamp = RESET_TIMESTAMP.exec(text)?.[1]
  const at = stamp ? Date.parse(stamp) : NaN
  if (Number.isFinite(at)) return at
  const delay = RESET_DELAY.exec(text)?.[1] ?? RESETS_IN.exec(text)?.[1]
  if (!delay) return null
  let ms = 0
  for (const [, amount, unit] of delay.matchAll(DURATION_PART)) ms += Number(amount) * (UNIT_MS[unit] ?? 0)
  return ms > 0 ? Math.round(now + ms) : null
}

/** Which window ran out: by name when agy names it, else by how far off the reset is (past a day is the weekly one). */
export function limitWindowOf(text: string, resetsAt: number | null, now: number): LimitWindow {
  if (WEEKLY.test(text)) return 'weekly'
  if (FIVE_HOUR.test(text)) return '5h'
  return resetsAt !== null && resetsAt - now > 24 * 3_600_000 ? 'weekly' : '5h'
}

/**
 * Why a turn that ended did not finish, or null when it did. `stopReason` is
 * the `session/prompt` answer's; `errorText` is what agy itself wrote about
 * the turn: the error step of its own session log (antigravityOutcome.ts) or
 * the refusal's words. agy types only one failure on the wire, a spent quota
 * (`refusal`); every other upstream error reaches ACP as a chat message and
 * `end_turn`, which is why the log is read at all.
 */
export function turnFailure(stopReason: string | undefined, errorText: string | null, now: number): AgyTurnFailure | null {
  if (errorText === null && stopReason !== 'refusal') return null
  const text = errorText ?? ''
  const api = API_ERROR.exec(text)
  const status = api ? null : STATUS_ERROR.exec(text)
  const http = api?.[1] ?? status?.[2]
  // No API error inside: the words are agy's own (a JSON-RPC refusal, a chat line), first line only.
  // agy's step log is protobuf: the words end at the first byte that is not text ("…argument.\u001a\ufffd\u0001HTTP 400").
  const words = redact((api?.[2] ?? status?.[3] ?? text.split('\n', 1)[0]).split(NOT_TEXT, 1)[0].trim()).slice(0, 400)
  const name = api?.[3] ?? status?.[1] ?? ''
  if (stopReason === 'refusal' || QUOTA_EXHAUSTED.test(text) || FIVE_HOUR.test(text) || WEEKLY.test(text) || (http === '429' && USAGE_LIMIT.test(text))) {
    const resetsAt = resetOf(text, now)
    const window = limitWindowOf(text, resetsAt, now)
    return { kind: 'limit', window, resetsAt, message: words || (window === 'weekly' ? 'Antigravity: weekly usage limit reached' : 'Antigravity: 5-hour usage limit reached') }
  }
  if (http === '401' || name === 'UNAUTHENTICATED' || (!http && AUTH.test(text))) return { kind: 'signed-out', message: `${AGY_SIGNED_OUT}: ${words || 'Authentication required'}` }
  if (http === '503' || name === 'UNAVAILABLE' || (!http && CAPACITY.test(text))) return { kind: 'capacity', message: `${AGY_NO_CAPACITY} (503)${words ? `: ${words}` : ''}` }
  // A 429 that names no spent quota is Google's per-minute limiter: it lifts by itself.
  if (http === '429' || name === 'RESOURCE_EXHAUSTED') return { kind: 'limit', window: 'transient', resetsAt: resetOf(text, now), message: `Antigravity rate limit (429)${words ? `: ${words}` : ''}` }
  // A 400 Google gave the reply mid-stream (docs/agents/antigravity.md "A refused request"): the driver goes on in a fresh
  // session. A window too small is a 400 too, and keeps its own card (Compact and retry).
  if ((http === '400' || name === 'INVALID_ARGUMENT') && !TOO_MANY_TOKENS.test(text)) return { kind: 'refused', message: `${AGY_REQUEST_REFUSED} (400)${words ? `: ${words}` : ''}` }
  return { kind: 'error', message: words ? `Antigravity: ${words}${http ? ` (${http})` : ''}` : 'Antigravity stopped this turn on an error' }
}

/** The tokens a `session/prompt` answer counts for its prompt: agy's input leaves out cached reads, and its output already holds the thinking. */
export function promptUsage(result: unknown): { inputTokens: number; outputTokens: number } | null {
  const usage = asRecord(asRecord(result)?.usage)
  if (!usage) return null
  const input = numberOf(usage.inputTokens)
  const output = numberOf(usage.outputTokens)
  if (input === undefined && output === undefined) return null
  return { inputTokens: (input ?? 0) + (numberOf(usage.cachedReadTokens) ?? 0), outputTokens: output ?? 0 }
}

/**
 * agy's own words before they reach a row or a log. Nothing agy says to us
 * should hold a credential, and nothing we keep may: anything shaped like a
 * Google token or a sign-in link's secret parts is cut out all the same.
 */
export function redact(text: string): string {
  return text
    .replace(/\bya29\.[\w.-]+/g, '[redacted]')
    .replace(/\b1\/\/[\w-]{20,}/g, '[redacted]')
    .replace(/\b(access_token|refresh_token|id_token|client_secret|code|state|code_challenge)=[^&\s"']+/gi, '$1=[redacted]')
}

// ── small readers ───────────────────────────────────────────────────

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
