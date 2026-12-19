/**
 * A real thread's first model request, read off the record its own harness
 * keeps, as a table by part (docs/agents/prompt-overhead.md, "A real thread").
 *
 * scripts/measure-first-request.ts measures a bare thread on an isolated
 * instance: no skills, no add-ons, none of his servers, no batch. This reads
 * the thread a person really started. Claude Code writes each request's
 * system blocks and tools (`api-request-shape`) and messages
 * (`api-request-blob`) into its transcript; Codex writes every input item
 * into its rollout. Nothing here starts a thread or sends a request.
 */
import { PREAMBLE_HEADING, STANDING_HEADING, TASK_HEADING } from '../../src/shared/preamble'

export interface RealPart {
  group: string
  part: string
  bytes: number
}

export interface RealRequest {
  harness: 'claude' | 'codex'
  model: string | null
  /** Input tokens the first answer reported, cached or not; null when the record holds none. */
  input: number | null
  bytes: number
  parts: RealPart[]
}

const size = (v: unknown): number => (v === undefined || v === null ? 0 : Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v)))
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const textOf = (block: unknown): string => {
  const t = obj(block).text
  return typeof t === 'string' ? t : JSON.stringify(block ?? '')
}

function records(lines: Iterable<string>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    try {
      out.push(obj(JSON.parse(line)))
    } catch {
      // A line cut by a crash: skipped.
    }
  }
  return out
}

/** A text cut at each marker found, in the order found: what precedes the first is `lead`. A marker counts at a line's start alone. */
export function cutAt(text: string, marks: readonly { mark: string; part: string }[], lead: string): { part: string; text: string }[] {
  const found = marks
    .map((m) => ({ ...m, at: text.startsWith(m.mark) ? 0 : text.indexOf(`\n${m.mark}`) }))
    .filter((m) => m.at >= 0)
    .map((m) => ({ ...m, at: m.at === 0 ? 0 : m.at + 1 }))
    .sort((a, b) => a.at - b.at)
  const out: { part: string; text: string }[] = []
  if (!found.length || found[0].at > 0) out.push({ part: lead, text: text.slice(0, found[0]?.at ?? text.length) })
  found.forEach((m, i) => out.push({ part: m.part, text: text.slice(m.at, found[i + 1]?.at ?? text.length) }))
  return out.filter((p) => p.text.length)
}

/** The server a tool belongs to, by its wire name: `mcp__app__lifeos__add_task` is the add-on `lifeos` reached through `app`. */
export function serverOf(name: string): string {
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  if (!m) return "Claude Code's own"
  if (m[1] !== 'app') return m[1]
  const addon = /^([a-z0-9-]+)__/.exec(m[2])?.[1]
  return addon ? `app, add-on ${addon}` : 'app'
}

/** Where the app's own words start in Claude Code's system prompt: the first of these lines the prompt holds. */
const APP_APPEND_MARKS = ['You can orchestrate subagents across providers', '## Working notes (every thread keeps them)', '## Showing visuals', '## Computer use'] as const

const FIRST_MESSAGE_MARKS = [
  { mark: '<project-context>', part: 'Project context (the shared folder, reports, recent threads)' },
  { mark: '<batch-context>', part: 'Batch context' },
  { mark: '<thread-instructions>', part: "The thread type's instructions" },
  { mark: '<thread-notes>', part: 'Notes' },
  { mark: PREAMBLE_HEADING, part: 'Project rules' },
  { mark: STANDING_HEADING, part: "Standing rules (the master's)" },
  { mark: TASK_HEADING, part: 'The brief' }
] as const

/** The first message by block: a message with none of the host's marks is the brief alone. */
export function firstMessageParts(text: string): RealPart[] {
  return cutAt(text, FIRST_MESSAGE_MARKS, 'The brief').map((p) => ({ group: 'First message', part: p.part, bytes: size(p.text) }))
}

const SKILLS_LEAD = 'The following skills are available for use with the Skill tool'
const DEFERRED_LEAD = 'The following deferred tools are now available via ToolSearch'

/** Claude Code's mid-request system message: the deferred tool names by server, the skills listing, the MCP notices, and the rest. */
export function environmentParts(text: string): RealPart[] {
  const cuts = cutAt(
    text,
    [
      { mark: DEFERRED_LEAD, part: 'deferred' },
      { mark: 'The following MCP servers', part: 'mcp' },
      { mark: '# MCP Server Instructions', part: 'mcp' },
      { mark: SKILLS_LEAD, part: 'skills' },
      { mark: "Today's date is", part: 'env' }
    ],
    'env'
  )
  // `cutAt` keeps one cut per mark: the MCP notices repeat their lead, so the later ones ride in the cut before them.
  const parts: RealPart[] = []
  const sum = new Map<string, number>()
  for (const cut of cuts) {
    if (cut.part === 'deferred') {
      const byServer = new Map<string, { n: number; bytes: number }>()
      let named = 0
      for (const line of cut.text.split('\n')) {
        const name = /^([A-Za-z][\w-]*)(?::.*)?$/.exec(line.trim())?.[1]
        if (!name || line.startsWith(DEFERRED_LEAD)) continue
        const key = serverOf(name)
        const at = byServer.get(key) ?? { n: 0, bytes: 0 }
        byServer.set(key, { n: at.n + 1, bytes: at.bytes + size(line) + 1 })
        named += size(line) + 1
      }
      // The words around the names are the rest of the cut, so every byte of it is counted once.
      const lead = size(cut.text) - named
      if (lead > 0) parts.push({ group: 'Deferred tool names', part: 'How to load one', bytes: lead })
      for (const [server, v] of byServer) parts.push({ group: 'Deferred tool names', part: `${server} (${v.n})`, bytes: v.bytes })
    } else if (cut.part === 'skills') {
      const n = cut.text.split('\n').filter((l) => /^- [\w:.-]+: /.test(l)).length
      parts.push({ group: 'Skills listing', part: `${n} skills`, bytes: size(cut.text) })
    } else sum.set(cut.part, (sum.get(cut.part) ?? 0) + size(cut.text))
  }
  if (sum.get('mcp')) parts.push({ group: 'MCP servers', part: "Sign-in notices and the servers' own instructions", bytes: sum.get('mcp')! })
  if (sum.get('env')) parts.push({ group: 'Environment', part: 'Folder, platform, model, date', bytes: sum.get('env')! })
  return parts
}

/** A `<system-reminder>` block: each instruction file its own part, the memory index apart, the rest as context. */
export function reminderBlockParts(text: string): RealPart[] {
  const heading = /^Contents of (\S+?)(?: \([^)]*\))?:\s*$/gm
  const marks: { path: string; at: number }[] = []
  for (let m = heading.exec(text); m; m = heading.exec(text)) marks.push({ path: m[1], at: m.index })
  if (!marks.length) return [{ group: 'Context', part: 'Account, git status', bytes: size(text) }]
  const parts: RealPart[] = []
  let other = size(text.slice(0, marks[0].at))
  marks.forEach((mark, i) => {
    let chunk = text.slice(mark.at, marks[i + 1]?.at ?? text.length)
    const close = chunk.lastIndexOf('</system-reminder>')
    if (i === marks.length - 1 && close >= 0) {
      other += size(chunk.slice(close))
      chunk = chunk.slice(0, close)
    }
    if (/\/memory\/MEMORY\.md$/.test(mark.path)) parts.push({ group: 'Memory', part: 'The index (MEMORY.md)', bytes: size(chunk) })
    else if (/claude-config[^/]*\/[^/]+\/CLAUDE\.md$|\/\.claude[^/]*\/CLAUDE\.md$/.test(mark.path)) parts.push({ group: 'Instruction files', part: 'His own CLAUDE.md', bytes: size(chunk) })
    else if (/\/CLAUDE\.md$/.test(mark.path)) parts.push({ group: 'Instruction files', part: "The project's CLAUDE.md", bytes: size(chunk) })
    else parts.push({ group: 'Instruction files', part: mark.path, bytes: size(chunk) })
  })
  if (other) parts.push({ group: 'Instruction files', part: 'The words around them', bytes: other })
  return parts
}

/** A Claude Code transcript's first request. Null when the transcript holds no request shape (a CLI older than 2.1.33x). */
export function claudeReal(lines: Iterable<string>): RealRequest | null {
  let shape: Record<string, unknown> | null = null
  let tail: string[] | null = null
  const blobs: { hash: string; message: Record<string, unknown> }[] = []
  let model: string | null = null
  let input: number | null = null
  for (const r of records(lines)) {
    if (r.type === 'api-request-shape' && !shape) shape = obj(r.shape)
    else if (r.type === 'api-request-blob') blobs.push({ hash: String(r.hash ?? ''), message: obj(r.message) })
    else if (r.type === 'api-request' && !tail) {
      tail = list(r.tail).map(String)
      model = typeof obj(r.params).model === 'string' ? (obj(r.params).model as string) : null
    } else if (r.type === 'assistant') {
      const message = obj(r.message)
      const usage = obj(message.usage)
      if (!('input_tokens' in usage)) continue
      const n = (k: string): number => (typeof usage[k] === 'number' ? (usage[k] as number) : 0)
      input = n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens')
      model ??= typeof message.model === 'string' ? message.model : null
      break
    }
  }
  if (!shape) return null
  const parts: RealPart[] = []

  const system = list(shape.system).map(textOf).join('\n')
  const at = APP_APPEND_MARKS.map((m) => system.indexOf(m)).filter((i) => i >= 0).sort((a, b) => a - b)[0]
  parts.push({ group: 'System prompt', part: "Claude Code's own", bytes: size(at === undefined ? system : system.slice(0, at)) })
  if (at !== undefined) parts.push({ group: 'System prompt', part: "The app's part (spawning, notes, steer, away, routing)", bytes: size(system.slice(at)) })

  const servers = new Map<string, { n: number; bytes: number }>()
  for (const tool of list(shape.tools)) {
    const name = String(obj(tool).name ?? '')
    if (obj(tool).defer_loading) continue
    const key = serverOf(name)
    const s = servers.get(key) ?? { n: 0, bytes: 0 }
    servers.set(key, { n: s.n + 1, bytes: s.bytes + size(tool) })
  }
  for (const [server, v] of servers) parts.push({ group: 'Tool schemas', part: `${server} (${v.n})`, bytes: v.bytes })

  const mine = tail?.length ? blobs.filter((b) => tail!.includes(b.hash)) : blobs
  let firstUser = true
  for (const { message } of mine.length ? mine : blobs) {
    const content = message.content
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : list(content)
    for (const block of blocks) {
      const text = textOf(block)
      if (message.role === 'system') parts.push(...environmentParts(text))
      else if (text.startsWith('<system-reminder>') && /^Contents of /m.test(text)) parts.push(...reminderBlockParts(text))
      else if (text.startsWith('<system-reminder>')) parts.push({ group: 'Context', part: 'Account, git status', bytes: size(text) })
      else if (message.role === 'user' && firstUser) parts.push(...firstMessageParts(text))
      else parts.push({ group: 'Other messages', part: String(message.role ?? 'message'), bytes: size(text) })
    }
    if (message.role === 'user') firstUser = false
  }
  return { harness: 'claude', model, input, bytes: parts.reduce((n, p) => n + p.bytes, 0), parts: merged(parts) }
}

/** A Codex rollout's first request: every input item up to the first answer. */
export function codexReal(lines: Iterable<string>): RealRequest | null {
  const parts: RealPart[] = []
  let model: string | null = null
  let input: number | null = null
  let sawFirst = false
  for (const r of records(lines)) {
    const p = obj(r.payload)
    if (r.type === 'session_meta') {
      // base_instructions rides as the request's `instructions`; the developer message below repeats it in the rollout alone.
      parts.push({ group: 'System prompt', part: "Codex's own (base instructions)", bytes: size(obj(p.base_instructions).text ?? p.base_instructions) })
    } else if (r.type === 'turn_context') model ??= typeof p.model === 'string' ? p.model : null
    else if (r.type === 'event_msg' && p.type === 'token_count') {
      const last = obj(obj(p.info).last_token_usage)
      if (typeof last.input_tokens === 'number') {
        input = last.input_tokens
        break
      }
    } else if (r.type === 'response_item') {
      if (p.type === 'additional_tools') parts.push(...codexToolParts(p))
      else if (p.type === 'message' && (p.role === 'developer' || p.role === 'user')) {
        for (const block of list(p.content)) {
          const text = textOf(block)
          if (p.role === 'developer') parts.push(codexDeveloperPart(text))
          else if (text.startsWith('# AGENTS.md')) parts.push({ group: 'Instruction files', part: 'AGENTS.md', bytes: size(text) })
          else if (text.startsWith('<environment_context>')) parts.push({ group: 'Environment', part: 'Folder, shell, date', bytes: size(text) })
          else if (!sawFirst) {
            parts.push(...firstMessageParts(text))
            sawFirst = true
          } else parts.push({ group: 'Other messages', part: 'user', bytes: size(text) })
        }
      }
    }
  }
  if (!parts.length) return null
  // The rollout's first developer message is the base instructions again: counted once.
  const base = parts.find((x) => x.group === 'System prompt' && x.part.startsWith("Codex's own (base"))
  const twin = parts.findIndex((x) => x.part === "Codex's own (developer message)" && base && Math.abs(x.bytes - base.bytes) < 256)
  if (twin >= 0) parts.splice(twin, 1)
  return { harness: 'codex', model, input, bytes: parts.reduce((n, x) => n + x.bytes, 0), parts: merged(parts) }
}

function codexDeveloperPart(text: string): RealPart {
  if (text.startsWith('<skills_instructions>')) return { group: 'Skills listing', part: 'Skills by name and path', bytes: size(text) }
  if (text.startsWith('<tools>')) return { group: 'Deferred tool names', part: 'Namespaces found by search', bytes: size(text) }
  if (text.startsWith('<permissions')) return { group: 'System prompt', part: 'Permissions', bytes: size(text) }
  if (text.startsWith('<multi_agent')) return { group: 'System prompt', part: "Codex's own subagent words", bytes: size(text) }
  if (text.startsWith('You are Codex')) return { group: 'System prompt', part: "Codex's own (developer message)", bytes: size(text) }
  return { group: 'System prompt', part: "The app's part (developer instructions)", bytes: size(text) }
}

/** Codex's tools in code mode, by namespace (`functions`, `agents`, an MCP server's own). */
function codexToolParts(item: Record<string, unknown>): RealPart[] {
  const tools = list(item.tools)
  if (!tools.length) return [{ group: 'Tool schemas', part: 'Tools in code mode', bytes: size(item) }]
  return tools.map((tool) => {
    const t = obj(tool)
    const name = String(t.name ?? t.type ?? 'tool')
    const m = /^mcp__(.+?)(?:__|$)/.exec(name)
    return { group: 'Tool schemas', part: `${m ? m[1] : `Codex's own, ${name}`} (${list(t.tools).length || 1})`, bytes: size(tool) }
  })
}

/** Parts of the same group and name summed, in first-seen order. */
function merged(parts: RealPart[]): RealPart[] {
  const out = new Map<string, RealPart>()
  for (const p of parts) {
    const key = `${p.group}\u0000${p.part}`
    const at = out.get(key)
    if (at) at.bytes += p.bytes
    else out.set(key, { ...p })
  }
  return [...out.values()]
}

/** Either harness's record: a Codex rollout opens with `session_meta`. */
export function realFirstRequest(lines: string[]): RealRequest | null {
  const head = lines.find((l) => l.trim()) ?? ''
  return head.includes('"session_meta"') ? codexReal(lines) : claudeReal(lines)
}

export const GROUP_ORDER = ['System prompt', 'Tool schemas', 'Deferred tool names', 'Skills listing', 'MCP servers', 'Instruction files', 'Memory', 'First message', 'Context', 'Environment', 'Other messages'] as const

const k = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

/** One request's bytes by group. */
export function groupSums(r: RealRequest): Map<string, number> {
  const sums = new Map<string, number>()
  for (const p of r.parts) sums.set(p.group, (sums.get(p.group) ?? 0) + p.bytes)
  return sums
}

/** A part's tokens: its share of the bytes times the tokens the answer reported. */
export const tokensOf = (r: RealRequest, bytes: number): number | null => (r.input === null || !r.bytes ? null : Math.round((bytes / r.bytes) * r.input))

/** The table: each group's sum in bold, its parts under it. */
export function realMarkdown(label: string, r: RealRequest, window: number | null = null): string {
  const total = r.input === null ? 'input tokens not recorded' : `${k(r.input)} input tokens${window ? ` of a ${k(window)} window (${((r.input / window) * 100).toFixed(1)}%)` : ''}`
  const lines = [`### ${label}`, '', `${r.model ?? r.harness}: ${r.bytes.toLocaleString('en-US')} bytes of parts, ${total}.`, '', '| Part | Bytes | ≈ tokens | Share |', '|---|---:|---:|---:|']
  const row = (name: string, bytes: number): string => {
    const t = tokensOf(r, bytes)
    return `| ${name} | ${bytes.toLocaleString('en-US')} | ${t === null ? '' : k(t)} | ${((bytes / r.bytes) * 100).toFixed(1)}% |`
  }
  const sums = groupSums(r)
  const order = [...GROUP_ORDER.filter((g) => sums.has(g)), ...[...sums.keys()].filter((g) => !(GROUP_ORDER as readonly string[]).includes(g))]
  for (const group of order) {
    const mine = r.parts.filter((p) => p.group === group)
    lines.push(row(`**${group}**`, sums.get(group)!))
    if (mine.length > 1 || mine[0].part !== group) for (const p of mine) lines.push(row(`  ${p.part}`, p.bytes))
  }
  return `${lines.join('\n')}\n`
}

/** Several requests side by side, by group, in tokens: the table a before and an after are read from. */
export function compareMarkdown(rows: { label: string; request: RealRequest }[]): string {
  const groups = GROUP_ORDER.filter((g) => rows.some((r) => groupSums(r.request).has(g)))
  const lines = [`| Part | ${rows.map((r) => r.label).join(' | ')} |`, `|---|${rows.map(() => '---:').join('|')}|`]
  for (const g of groups) lines.push(`| ${g} | ${rows.map((r) => { const b = groupSums(r.request).get(g) ?? 0; const t = tokensOf(r.request, b); return t === null ? `${b.toLocaleString('en-US')} B` : k(t) }).join(' | ')} |`)
  lines.push(`| **Whole request** | ${rows.map((r) => (r.request.input === null ? `${r.request.bytes.toLocaleString('en-US')} B` : `**${k(r.request.input)}**`)).join(' | ')} |`)
  return `${lines.join('\n')}\n`
}

/** The groups of a request that pass their budget, and the whole request against its token budget: empty when it holds. */
export function overBudget(r: RealRequest, budget: Readonly<Record<string, number>>, tokens: number): string[] {
  const sums = groupSums(r)
  const over = Object.entries(budget)
    .filter(([group, max]) => (sums.get(group) ?? 0) > max)
    .map(([group, max]) => `${group}: ${(sums.get(group) ?? 0).toLocaleString('en-US')} bytes of ${max.toLocaleString('en-US')}`)
  if (r.input !== null && r.input > tokens) over.push(`the whole request: ${r.input.toLocaleString('en-US')} input tokens of ${tokens.toLocaleString('en-US')}`)
  return over
}
