import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { codexServerNames,
  claudeUserServers,
  codexUserServers,
  defaultUserServerRule,
  heldBack,
  isAbsoluteCommand,
  isPathCommand,
  parseUserServerRules,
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
 * the thread's own config. A Work thread never comes here: it loads no
 * server of his at all (drivers/claude.ts `fenceWorkOptions`).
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

  /** Whether a command names a file that is not there. A relative one (`./bin/x`) is judged only from a thread's folder. */
  private missing(command: string, cwd?: string): boolean {
    if (!isPathCommand(command)) return false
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
          row.missing &&= this.missing(entry.command)
          continue
        }
        const rule = rules.get(entry.name) ?? defaultUserServerRule(this.deps.headless)
        byName.set(entry.name, {
          name: entry.name,
          apps: [app],
          missing: this.missing(entry.command),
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

  /** The servers one app is not to start for this thread, by name. */
  heldBack(app: UserServerApp, session: ThreadPlace): string[] {
    const entries = this.entries(app)
    if (!entries.length) return []
    return heldBack(entries, {
      rules: this.rules(),
      headless: this.deps.headless,
      workspaceId: this.deps.workspaceOf(session),
      missing: (command) => this.missing(command, session.cwd),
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

/**
 * Every server his Codex config names, any transport, read from the file itself and not through his rules (which
 * list stdio servers alone and may not be configured): what a model-test attempt turns off whole.
 */
export function userServerNames(app: 'codex', home: string = process.env.CODEX_HOME || join(homedir(), '.codex')): string[] {
  void app
  try {
    return codexServerNames(readFileSync(join(home, 'config.toml'), 'utf8'))
  } catch {
    return []
  }
}
