import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  claudeOwnServers,
  claudeUserServers,
  codexOwnServers,
  codexUserServers,
  defaultUserServerRule,
  heldBack,
  isAbsoluteCommand,
  isPathCommand,
  parseUserServerRules,
  startsIn,
  type OwnServerConfig,
  type UserServer,
  type UserServerApp,
  type UserServerEntry,
  type UserServerRule,
  type UserServers
} from '@shared/userServers'

/**
 * His own MCP servers on this computer (src/shared/userServers.ts): which
 * stdio servers his agent apps' config names, the rule he set for each, and
 * the names a thread's app is told not to start. The config files are his
 * and are only read: the Claude driver names the held servers in the
 * settings it passes (`deniedMcpServers`), the Codex driver turns each off in
 * the thread's own config. A thread inside the Work fence is handed his
 * servers whole (`whole`, openServers.ts), since its CLI reads none of
 * his config itself.
 */

/** The setting that holds the rules: JSON, a server's name to its rule. */
export const USER_SERVERS_SETTING = 'threads.userServers'

export interface UserServersDeps {
  /** The person's ~/.claude.json and ~/.codex/config.toml. */
  claudeJson: () => string
  codexToml: () => string
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
  headless: boolean
  /** This computer's code workspaces. */
  workspaces(): { id: string; name: string }[]
  /** The workspace a thread belongs to (skills/views.ts `workspaceOfThread`). */
  workspaceOf(session: ThreadPlace): string | null
  exists?: (path: string) => boolean
  /** Whether a bare command (`npx`) is on the PATH the agent apps get on this computer; true while that PATH is not known. Absent: every one is. */
  onPath?: (command: string) => boolean
  home?: string
}

export interface ThreadPlace {
  workspaceId: string | null
  projectId: string | null
  cwd: string
}

export class UserServerRules {
  /** Each config file as last read, kept until the file changes: a spawn reads no megabyte of JSON it has read before. */
  private readonly read = new Map<string, { stamp: string; entries: UserServerEntry[] }>()

  constructor(private readonly deps: UserServersDeps) {}

  private entries(app: UserServerApp): UserServerEntry[] {
    const path = app === 'claude' ? this.deps.claudeJson() : this.deps.codexToml()
    try {
      const stat = statSync(path)
      // The sync lands a file by rename and may keep its source's mtime: the inode and the change time tell a new file.
      const stamp = `${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}`
      const held = this.read.get(path)
      if (held?.stamp === stamp) return held.entries
      const text = readFileSync(path, 'utf8')
      const entries = app === 'claude' ? claudeUserServers(text) : codexUserServers(text)
      this.read.set(path, { stamp, entries })
      return entries
    } catch {
      return []
    }
  }

  /**
   * Whether a server's program is not on this computer. A path names a file; a relative one (`./bin/x`) is judged only
   * from a thread's folder. A bare name is looked up on the agent apps' PATH, but for an entry that sets a PATH of its
   * own or that could not be read whole: that one is tried.
   */
  private missing(app: UserServerApp, { name, command }: UserServerEntry, cwd?: string): boolean {
    if (!isPathCommand(command)) {
      const whole = this.whole(app).get(name)
      const env = whole && typeof whole.env === 'object' && whole.env ? Object.keys(whole.env) : []
      return !!whole && !env.some((key) => key.toUpperCase() === 'PATH') && this.deps.onPath?.(command) === false
    }
    const exists = this.deps.exists ?? existsSync
    if (command.startsWith('~/')) return !exists(join(this.deps.home ?? homedir(), command.slice(2)))
    if (isAbsoluteCommand(command)) return !exists(command)
    return cwd === undefined ? false : !exists(resolve(cwd, command))
  }

  private rules(): Map<string, UserServerRule> {
    return parseUserServerRules(this.deps.getSetting(USER_SERVERS_SETTING))
  }

  list(): UserServers {
    const rules = this.rules()
    const live = new Set(this.deps.workspaces().map((w) => w.id))
    const byName = new Map<string, UserServer>()
    for (const app of ['claude', 'codex'] as const) {
      for (const entry of this.entries(app)) {
        const row = byName.get(entry.name)
        if (row) {
          row.apps.push(app)
          // Held everywhere only when no app could start it: one app's path may exist where the other's does not.
          row.missing &&= this.missing(app, entry)
          continue
        }
        const rule = rules.get(entry.name) ?? defaultUserServerRule(this.deps.headless)
        byName.set(entry.name, {
          name: entry.name,
          apps: [app],
          missing: this.missing(app, entry),
          // A workspace since removed is no choice any more.
          rule: rule === 'all' ? rule : rule.filter((id) => live.has(id))
        })
      }
    }
    return { servers: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)), workspaces: this.deps.workspaces() }
  }

  set(name: string, rule: UserServerRule): UserServers {
    const rules = this.rules()
    rules.set(name, rule === 'all' ? rule : [...new Set(rule)])
    this.deps.setSetting(USER_SERVERS_SETTING, JSON.stringify(Object.fromEntries(rules)))
    return this.list()
  }

  /** Each config file's servers whole, kept until the file changes like `entries`. They hold his keys: only a thread's own CLI is handed one. */
  private readonly wholeRead = new Map<string, { stamp: string; servers: Map<string, OwnServerConfig> }>()

  /** His servers as one app's config holds them, whole: stdio and remote ones. */
  whole(app: UserServerApp): Map<string, OwnServerConfig> {
    const path = app === 'claude' ? this.deps.claudeJson() : this.deps.codexToml()
    try {
      const stat = statSync(path)
      const stamp = `${stat.ino}:${stat.ctimeMs}:${stat.mtimeMs}:${stat.size}`
      const held = this.wholeRead.get(path)
      if (held?.stamp === stamp) return held.servers
      const text = readFileSync(path, 'utf8')
      const servers = app === 'claude' ? claudeOwnServers(text) : codexOwnServers(text)
      this.wholeRead.set(path, { stamp, servers })
      return servers
    } catch {
      return new Map()
    }
  }

  /**
   * The stdio servers one app is not to start for a thread that counts as a thread of any of these workspaces (a
   * job's thread: its job, its own repo, the repos linked to the job): each whose file this computer lacks, and each
   * his rule starts in none of them. Its folder's .mcp.json speaks for nothing here: such a thread never reads it.
   */
  heldBackIn(app: UserServerApp, cwd: string, workspaceIds: readonly string[]): string[] {
    const rules = this.rules()
    const out: string[] = []
    for (const entry of this.entries(app)) {
      const rule = rules.get(entry.name) ?? defaultUserServerRule(this.deps.headless)
      if (this.missing(app, entry, cwd || undefined) || !(startsIn(rule, null) || workspaceIds.some((id) => startsIn(rule, id)))) out.push(entry.name)
    }
    return out.sort()
  }

  /** The stdio servers of one app whose program this computer does not have, by name: among those `heldBackIn` names, the ones no rule of his would start. */
  absentHere(app: UserServerApp, cwd: string): string[] {
    return this.entries(app).filter((entry) => this.missing(app, entry, cwd || undefined)).map((entry) => entry.name)
  }

  /** The servers one app is not to start for this thread, by name. */
  heldBack(app: UserServerApp, session: ThreadPlace): string[] {
    const entries = this.entries(app)
    if (!entries.length) return []
    return heldBack(entries, {
      rules: this.rules(),
      headless: this.deps.headless,
      workspaceId: this.deps.workspaceOf(session),
      missing: (entry) => this.missing(app, entry, session.cwd),
      // Claude names a server and a project's .mcp.json may name the same one; Codex is told by its own config's entry.
      declared: app === 'claude' ? declaredIn(session.cwd) : undefined
    })
  }
}

/** The servers a folder's own .mcp.json names: the project asked for them. */
export function declaredIn(cwd: string): string[] {
  try {
    const servers = (JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8')) as { mcpServers?: unknown }).mcpServers
    return servers && typeof servers === 'object' ? Object.keys(servers) : []
  } catch {
    return []
  }
}

let configured: UserServerRules | null = null

/** Set once at boot; null is a spawn as it was (tests, a host with no store). */
export function configureUserServers(next: UserServerRules | null): void {
  configured = next
}

/** The servers of his own config one app is not to start for this thread; none when nothing is configured. */
export function userServersHeldBack(app: UserServerApp, session: ThreadPlace): string[] {
  try {
    return configured?.heldBack(app, session) ?? []
  } catch {
    return []
  }
}

/** His servers as one app's config holds them, whole; none when nothing is configured. */
export function userServersWhole(app: UserServerApp): Map<string, OwnServerConfig> {
  return configured?.whole(app) ?? new Map()
}

/** The stdio servers one app is not to start for a thread of any of these workspaces; none when nothing is configured. */
export function userServersHeldBackIn(app: UserServerApp, cwd: string, workspaceIds: readonly string[]): string[] {
  try {
    return configured?.heldBackIn(app, cwd, workspaceIds) ?? []
  } catch {
    return []
  }
}

/** The stdio servers of one app whose program this computer does not have; none when nothing is configured. */
export function userServersAbsent(app: UserServerApp, cwd: string): string[] {
  try {
    return configured?.absentHere(app, cwd) ?? []
  } catch {
    return []
  }
}
