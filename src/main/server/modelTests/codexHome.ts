import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { trialAttemptOf, trialWall } from './fence'

/**
 * A Codex model-test attempt's own CODEX_HOME (docs/agents/model-tests.md "The wall"), as Work threads have theirs:
 * written whole by the host at each spawn, with no config, MCP server, plugin, skill, hook or AGENTS.md of his.
 * Nothing of his ~/.codex is read to decide what loads: the home is all Codex sees. It signs in through the gateway
 * (in memory); only a host with no gateway (the in-process proof) copies his sign-in in.
 */

/** Codex's switches off in an attempt's home: no plugins, apps, hooks or tool suggestions of anyone's. */
export const TRIAL_CODEX_CONFIG = `# Docket's Codex home for one model-test attempt. Rewritten at each start; edits do not survive.
[features]
plugins = false
remote_plugin = false
apps = false
hooks = false
skill_mcp_dependency_install = false
tool_suggest = false
`

/** What an attempt's home may keep between its starts: Codex's own sessions and databases, which resume needs. */
const KEEP = new Set(['config.toml', 'auth.json', 'sessions', 'log', 'state_5.sqlite', 'state_5.sqlite-wal', 'state_5.sqlite-shm'])

export function ensureTrialCodexHome(home: string, signIn: string | null): { home: string; signInFile: boolean } {
  mkdirSync(home, { recursive: true })
  for (const name of readdirSync(home)) if (!KEEP.has(name) && !/\.sqlite(-wal|-shm)?$/.test(name)) rmSync(join(home, name), { recursive: true, force: true })
  rmSync(join(home, 'config.toml'), { recursive: true, force: true })
  writeFileSync(join(home, 'config.toml'), TRIAL_CODEX_CONFIG)
  rmSync(join(home, 'auth.json'), { force: true })
  if (signIn && existsSync(signIn)) copyFileSync(signIn, join(home, 'auth.json'))
  return { home, signInFile: !!signIn && existsSync(join(home, 'auth.json')) }
}

/** The home of this attempt (its helpers share it), under the trials root the outer wall hides from every other attempt. */
export function trialCodexHome(sessionId: string): { home: string; signInFile: boolean } {
  const host = trialWall()
  const attempt = trialAttemptOf(sessionId)
  if (!host?.bwrap || !attempt) throw new Error('refused: a model-test attempt runs only inside a sandbox, and this computer has none (no bubblewrap).')
  const person = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json')
  return ensureTrialCodexHome(join(host.trialsRoot, 'homes', attempt), host.signInVisible ? person : null)
}

/** The home goes with its run. */
export function dropTrialCodexHome(trialsRoot: string, attemptId: string): void {
  rmSync(join(trialsRoot, 'homes', attemptId), { recursive: true, force: true })
}
