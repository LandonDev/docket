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
 * Every server his Codex config.toml names, whatever its transport (a `url` one too), enabled or not: what a
 * model-test attempt turns off whole (modelTests/fence.ts). Sub-tables (`[mcp_servers.x.http_headers]`) are not
 * servers.
 */
export function codexServerNames(toml: string): string[] {
  const out = new Set<string>()
  let inside: string | null = null
  for (const line of toml.split(/\r?\n/)) {
    if (inside) {
      inside = stringAfter(line, inside)
      continue
    }
    inside = stringAfter(line, null)
    if (inside) continue
    const header = line.match(/^\s*\[([^\]]+)\]\s*(#.*)?$/)
    const server = header?.[1]!.trim().match(/^mcp_servers\.(?:"([^"\\]+)"|'([^']+)'|([A-Za-z0-9_-]+))$/)
    if (server) out.add(server[1] ?? server[2] ?? server[3]!)
  }
  return [...out]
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
