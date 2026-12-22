import { z } from 'zod'

// His own MCP servers (docs/box.md "His own MCP servers: which threads start
// one"): the stdio servers his agent apps' config names, `mcpServers` of
// ~/.claude.json and `[mcp_servers.<name>]` of ~/.codex/config.toml. Each
// thread that loads one starts a copy of its own (three processes for an
// `npx` server), so a computer says which workspaces' threads start it. An
// http server costs no process and is never held back. Settings → Threads
// on each computer's page reads and sets the rule; the host's side is
// src/main/server/userServers.ts.

/** The agent apps whose config can name a stdio server a thread starts. Muse's servers are http. */
export const USER_SERVER_APPS = ['claude', 'codex'] as const
export type UserServerApp = (typeof USER_SERVER_APPS)[number]

/** Where a server starts: every workspace's threads, or those of the workspaces named (none named: nowhere). */
export const UserServerRuleSchema = z.union([z.literal('all'), z.array(z.string().min(1).max(200)).max(500)])
export type UserServerRule = z.infer<typeof UserServerRuleSchema>

export const UserServerSchema = z.object({
  name: z.string(),
  /** The agent apps whose config names it. Its command line never crosses: an argument can hold a key. */
  apps: z.array(z.enum(USER_SERVER_APPS)),
  /** Its command names a file this computer does not have: no thread here starts it, whatever the rule. */
  missing: z.boolean(),
  rule: UserServerRuleSchema
})
export type UserServer = z.infer<typeof UserServerSchema>

export const UserServersSchema = z.object({
  servers: z.array(UserServerSchema),
  /** This computer's code workspaces, for the rule's choices. */
  workspaces: z.array(z.object({ id: z.string(), name: z.string() }))
})
export type UserServers = z.infer<typeof UserServersSchema>

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const UserServerRequestSchemas = [
  /** → UserServers. */
  request('userServers.get', z.object({}).optional()),
  /** → UserServers. */
  request('userServers.set', z.object({ name: z.string().min(1).max(200), rule: UserServerRuleSchema }))
] as const

/** A stdio server as one app's config names it: its name and the program it runs. */
export interface UserServerEntry {
  name: string
  command: string
}

/** What stands until he sets a rule: a computer with a desk starts every server, as before; a headless host starts none. */
export const defaultUserServerRule = (headless: boolean): UserServerRule => (headless ? [] : 'all')

/** Whether a thread of this workspace starts a server under its rule. A thread of no workspace starts only what every workspace does. */
export const startsIn = (rule: UserServerRule, workspaceId: string | null): boolean => rule === 'all' || (workspaceId !== null && rule.includes(workspaceId))

/** The stored rules, read from the setting's JSON, by server name; anything else is no rules. A map, so a server named `constructor` finds no rule it was not given. */
export function parseUserServerRules(raw: string | null): Map<string, UserServerRule> {
  if (!raw) return new Map()
  try {
    const parsed = z.record(z.string(), UserServerRuleSchema).safeParse(JSON.parse(raw))
    return parsed.success ? new Map(Object.entries(parsed.data)) : new Map()
  } catch {
    return new Map()
  }
}

/** A command that names one file (`/Applications/…/node_repl`, `~/bin/x`, `./bin/x`, `C:\\…`), as against a name the PATH resolves (`npx`). */
export const isPathCommand = (command: string): boolean => /^~\/|[\\/]/.test(command)

/** A path command that stands on its own, wherever the thread runs; `./bin/x` is judged from the thread's folder. */
export const isAbsoluteCommand = (command: string): boolean => /^(\/|~\/|[A-Za-z]:[\\/]|\\\\)/.test(command)

/** The stdio servers of `mcpServers` in a ~/.claude.json. An entry with a `url`, or any `type` but stdio, is not one. */
export function claudeUserServers(json: string): UserServerEntry[] {
  let servers: unknown
  try {
    servers = (JSON.parse(json) as { mcpServers?: unknown }).mcpServers
  } catch {
    return []
  }
  if (!servers || typeof servers !== 'object') return []
  const out: UserServerEntry[] = []
  for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
    const entry = value as { type?: unknown; command?: unknown } | null
    if (!entry || typeof entry.command !== 'string' || !entry.command) continue
    if (entry.type !== undefined && entry.type !== 'stdio') continue
    out.push({ name, command: entry.command })
  }
  return out
}

const TOML_STRING = /^(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/
const tomlString = (text: string): string | null => {
  const m = text.trim().match(TOML_STRING)
  if (!m) return null
  return m[2] ?? m[1].replace(/\\(["\\])/g, '$1')
}

/**
 * The multi-line string (`"""` or `'''`) a line leaves open, given the one it starts inside: marks count only in the
 * line's code, never in a comment or a one-line quoted value (`# Use """ for a long prompt` opens nothing).
 */
function stringAfter(line: string, inside: string | null): string | null {
  let i = 0
  while (i < line.length) {
    if (inside) {
      const end = line.indexOf(inside, i)
      if (end < 0) return inside
      i = end + 3
      inside = null
      continue
    }
    const c = line[i]
    if (c === '#') return null
    const mark = line.startsWith('"""', i) ? '"""' : line.startsWith("'''", i) ? "'''" : null
    if (mark) {
      inside = mark
      i += 3
      continue
    }
    if (c === '"' || c === "'") {
      // A one-line value, to its closing quote; a basic string's escapes skipped.
      let j = i + 1
      while (j < line.length && line[j] !== c) j += c === '"' && line[j] === '\\' ? 2 : 1
      i = j + 1
      continue
    }
    i++
  }
  return inside
}

/**
 * The stdio servers of a ~/.codex/config.toml: each `[mcp_servers.<name>]`
 * table with a `command`, but one the file itself turns off (`enabled =
 * false`). Read by line, tables only, with the lines of a multi-line string
 * skipped (a header written inside one is text). It is a reading, not a
 * parser: a server written another way (an inline table, dotted keys, an
 * escape in its quoted name) is not found or is misnamed, and codex itself
 * settles both, since it refuses a config that turns off a server it does
 * not have and the driver then lets that one name go
 * (drivers/codex.ts `refusedServer`).
 */
export function codexUserServers(toml: string): UserServerEntry[] {
  const out: UserServerEntry[] = []
  let open: (UserServerEntry & { enabled: boolean }) | null = null
  /** The mark of the multi-line string the reading is inside, if any. */
  let inside: string | null = null
  const close = (): void => {
    if (open && open.command && open.enabled) out.push({ name: open.name, command: open.command })
    open = null
  }
  for (const line of toml.split(/\r?\n/)) {
    if (inside) {
      inside = stringAfter(line, inside)
      continue
    }
    inside = stringAfter(line, null)
    const header = inside ? null : line.match(/^\s*\[\[?([^\]]+)\]\]?\s*(#.*)?$/)
    if (header) {
      close()
      const server = header[1].trim().match(/^mcp_servers\.(?:"([^"\\]+)"|'([^']+)'|([A-Za-z0-9_-]+))$/)
      if (server) open = { name: server[1] ?? server[2] ?? server[3], command: '', enabled: true }
      continue
    }
    if (!open) continue
    const pair = line.match(/^\s*(command|enabled)\s*=\s*(.*)$/)
    if (!pair) continue
    if (pair[1] === 'command') open.command = tomlString(pair[2]) ?? ''
    else open.enabled = !/^false\b/.test(pair[2].trim())
  }
  close()
  return out
}

/**
 * The servers a thread's app is not to start: of the stdio servers its config
 * names, each whose command file this computer lacks, and each whose rule
 * leaves this thread's workspace out. `declared` are the servers the thread's
 * own folder names (.mcp.json): the project asked for those and its entry is
 * the one the app runs, so neither the rule nor his own entry's missing file
 * holds one back.
 */
export function heldBack(
  entries: readonly UserServerEntry[],
  facts: {
    rules: ReadonlyMap<string, UserServerRule>
    headless: boolean
    workspaceId: string | null
    missing: (command: string) => boolean
    declared?: readonly string[]
  }
): string[] {
  const out = new Set<string>()
  for (const entry of entries) {
    if (facts.declared?.includes(entry.name)) continue
    if (facts.missing(entry.command) || !startsIn(facts.rules.get(entry.name) ?? defaultUserServerRule(facts.headless), facts.workspaceId)) out.add(entry.name)
  }
  return [...out].sort()
}

// ── his servers, whole ────────────────────────────────────────────────────
// What a thread inside the Work fence is handed to mount one of his servers
// (main openServers.ts): the entry as his app's config holds it. An
// entry holds his keys: it goes to the thread's own CLI and nowhere else,
// never to a log, a row, a window or a model.

/** One server as its app's config names it: a stdio program or an address, with whatever else the app reads of it. */
export type OwnServerConfig = Record<string, unknown>

/** Every server of `mcpServers` in a ~/.claude.json a CLI can mount from the entry alone: stdio, http and sse. */
export function claudeOwnServers(json: string): Map<string, OwnServerConfig> {
  const out = new Map<string, OwnServerConfig>()
  let servers: unknown
  try {
    servers = (JSON.parse(json) as { mcpServers?: unknown }).mcpServers
  } catch {
    return out
  }
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return out
  for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const entry = value as { type?: unknown; command?: unknown; url?: unknown }
    const stdio = typeof entry.command === 'string' && !!entry.command && (entry.type === undefined || entry.type === 'stdio')
    const remote = typeof entry.url === 'string' && !!entry.url && (entry.type === 'http' || entry.type === 'sse')
    if (stdio || remote) out.set(name, value as OwnServerConfig)
  }
  return out
}

/** Thrown inside the reading of one value: the server that holds it is left out, never guessed at. */
class Unread extends Error {}

/** One TOML value of the kinds a server's table holds: a string, a number, a boolean, an array, an inline table. */
function tomlValue(text: string): unknown {
  let i = 0
  const space = (): void => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++
      if (text[i] !== '#') return
      while (i < text.length && text[i] !== '\n') i++
    }
  }
  const key = (): string => {
    space()
    if (text[i] === '"' || text[i] === "'") return String(value())
    const m = text.slice(i).match(/^[A-Za-z0-9_-]+/)
    if (!m) throw new Unread()
    i += m[0].length
    return m[0]
  }
  const value = (): unknown => {
    space()
    const c = text[i]
    if (text.startsWith('"""', i) || text.startsWith("'''", i)) throw new Unread()
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      if (j >= text.length) throw new Unread()
      const raw = text.slice(i, j + 1)
      i = j + 1
      try {
        // A basic string's escapes are JSON's, but for \U and \e, which no key or path of his uses.
        return JSON.parse(raw.replace(/\t/g, '\\t')) as string
      } catch {
        throw new Unread()
      }
    }
    if (c === "'") {
      const end = text.indexOf("'", i + 1)
      if (end < 0) throw new Unread()
      const out = text.slice(i + 1, end)
      i = end + 1
      return out
    }
    if (c === '[') {
      i++
      const out: unknown[] = []
      for (;;) {
        space()
        if (text[i] === ']') break
        out.push(value())
        space()
        if (text[i] === ',') i++
        else if (text[i] !== ']') throw new Unread()
      }
      i++
      return out
    }
    if (c === '{') {
      i++
      const out: Record<string, unknown> = {}
      for (;;) {
        space()
        if (text[i] === '}') break
        const k = key()
        if (k === '__proto__') throw new Unread()
        space()
        if (text[i++] !== '=') throw new Unread()
        out[k] = value()
        space()
        if (text[i] === ',') i++
        else if (text[i] !== '}') throw new Unread()
      }
      i++
      return out
    }
    const word = text.slice(i).match(/^[A-Za-z0-9_+.:-]+/)
    if (!word) throw new Unread()
    i += word[0].length
    if (word[0] === 'true') return true
    if (word[0] === 'false') return false
    const n = Number(word[0].replace(/_/g, ''))
    if (!Number.isFinite(n)) throw new Unread()
    return n
  }
  const out = value()
  space()
  if (i < text.length) throw new Unread()
  return out
}

/** A table's own entry by a key of his file: never a member of Object.prototype, and `__proto__` is no key at all. */
function own(table: Record<string, unknown>, key: string): unknown {
  if (key === '__proto__') throw new Unread()
  return Object.hasOwn(table, key) ? table[key] : undefined
}

/** The sub-table a dotted path names under `table`, made on the way; a path through a value that is no table is not read. */
function tableAt(table: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  for (const k of keys) {
    const next = own(table, k)
    if (next === undefined) table = table[k] = {}
    else if (next && typeof next === 'object' && !Array.isArray(next)) table = next as Record<string, unknown>
    else throw new Unread()
  }
  return table
}

/** Whether a value's text still has an array or inline table open (quotes skipped): its next line belongs to it. */
function tomlOpen(text: string): boolean {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '#') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '"' || c === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== c) j += c === '"' && text[j] === '\\' ? 2 : 1
      i = j
    } else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') depth--
  }
  return depth > 0
}

/**
 * Every server of a ~/.codex/config.toml, whole: each `[mcp_servers.<name>]` table with its sub-tables
 * (`.env`, `.http_headers`, `.tools.<tool>`), as the object a thread's own config takes. One the file turns off
 * (`enabled = false`) is not his to start, and one any line of which this reading cannot take (a multi-line string,
 * a date) is left out whole: a server half read is never mounted.
 */
export function codexOwnServers(toml: string): Map<string, OwnServerConfig> {
  const servers = new Map<string, OwnServerConfig>()
  const unread = new Set<string>()
  let at: { name: string; table: Record<string, unknown> } | null = null
  let inside: string | null = null
  const lines = toml.split(/\r?\n/)
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]
    if (inside) {
      inside = stringAfter(line, inside)
      continue
    }
    inside = stringAfter(line, null)
    if (inside) {
      if (at) unread.add(at.name)
      continue
    }
    const header = line.match(/^\s*\[\[?([^\]]+)\]\]?\s*(#.*)?$/)
    if (header) {
      at = null
      const path = header[1].trim().match(/^mcp_servers\.(?:"([^"\\]+)"|'([^']+)'|([A-Za-z0-9_-]+))((?:\.(?:"[^"\\]+"|'[^']+'|[A-Za-z0-9_-]+))*)$/)
      if (!path) continue
      const name = path[1] ?? path[2] ?? path[3]
      if (line.trim().startsWith('[[')) {
        unread.add(name)
        continue
      }
      let table = servers.get(name)
      if (!table) servers.set(name, (table = {}))
      try {
        table = tableAt(table, (path[4].match(/"[^"\\]+"|'[^']+'|[A-Za-z0-9_-]+/g) ?? []).map((part) => (/^["']/.test(part) ? part.slice(1, -1) : part)))
      } catch {
        unread.add(name)
      }
      at = { name, table }
      continue
    }
    if (!at || /^\s*(#.*)?$/.test(line)) continue
    const pair = line.match(/^\s*((?:"[^"\\]+"|'[^']+'|[A-Za-z0-9_-]+)(?:\s*\.\s*(?:"[^"\\]+"|'[^']+'|[A-Za-z0-9_-]+))*)\s*=\s*(.*)$/)
    if (!pair) {
      unread.add(at.name)
      continue
    }
    let text = pair[2]
    while (tomlOpen(text) && n + 1 < lines.length) text += `\n${lines[++n]}`
    try {
      const keys = (pair[1].match(/"[^"\\]+"|'[^']+'|[A-Za-z0-9_-]+/g) ?? []).map((k) => (/^["']/.test(k) ? k.slice(1, -1) : k))
      const last = keys[keys.length - 1]
      if (last === '__proto__') throw new Unread()
      tableAt(at.table, keys.slice(0, -1))[last] = tomlValue(text)
    } catch {
      unread.add(at.name)
    }
  }
  for (const [name, table] of servers) {
    const runs = (typeof own(table, 'command') === 'string' && !!table.command) || (typeof own(table, 'url') === 'string' && !!table.url)
    if (unread.has(name) || !runs || own(table, 'enabled') === false) servers.delete(name)
  }
  return servers
}

/** Every string a server's entry holds, at any depth: where a key or an address would be. */
export function ownServerStrings(config: unknown, out: string[] = []): string[] {
  if (typeof config === 'string') out.push(config)
  else if (Array.isArray(config)) for (const v of config) ownServerStrings(v, out)
  else if (config && typeof config === 'object') for (const v of Object.values(config)) ownServerStrings(v, out)
  return out
}
