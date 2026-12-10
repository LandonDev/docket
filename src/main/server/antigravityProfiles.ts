import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { linkEntry, linkTargetOf } from './skills/links'
import { museAccountDirName } from '@shared/museSettings'
import { AGY_NO_UPDATE } from './drivers/binaries'

/**
 * Where an Antigravity thread's `agy acp` keeps its state: one folder per
 * Google account under the app's data, handed to the child as both
 * `GEMINI_HOME` and `--gemini-dir`:
 *
 *   <root>/<account>/                    the profile (0700)
 *   <root>/<account>/config/             agy's settings, MCP config, projects
 *   <root>/<account>/config/skills       a link to the store's skills for agy
 *   <root>/<account>/config/hooks.json   Docket's: agy's own subagent tools refused
 *   <root>/<account>/antigravity-acp/    `--app-data-dir`: brain, conversations,
 *                                        logs, cache and, once signed in, agy's
 *                                        own token file
 *
 * Docket makes the folder and deletes it at removal; it never opens a file
 * agy writes in it. agy itself talks to Google, signs in and keeps the token
 * (docs/agents/antigravity.md). File token storage is forced, so two accounts
 * on one computer never share the OS keychain's single entry.
 */
export interface AntigravityProfileDeps {
  /** `<userData>/antigravity-accounts`. */
  root: string
}

export const ANTIGRAVITY_ACCOUNTS = 'antigravity-accounts'
/** agy's `--app-data-dir` for every Docket thread, as T3 Code names it. */
export const AGY_APP_DATA = 'antigravity-acp'
/** Where `agy usage` reads, whatever `--app-data-dir` the threads use: `$HOME/.gemini/antigravity-cli`. */
const AGY_USAGE_APP_DATA = 'antigravity-cli'
const USAGE_HOME = 'usage-home'

/**
 * agy 1.5.x keeps every profile's sign-in in one OS keyring entry unless it
 * believes it runs over SSH, and 1.5.26's strings hold no
 * `AGY_ACP_FORCE_FILE_STORAGE`. T3 Code sets this fake `SSH_CONNECTION` for
 * that reason; Docket sets it on macOS only, the one host with a keyring in
 * the way (Linux with no D-Bus already uses a file). G8 proves whether 1.5.26
 * still needs it once a Google account is signed in, and removes it if not.
 */
export const MAC_FAKE_SSH_CONNECTION = '127.0.0.1 0 127.0.0.1 0'

/** Inherited settings that would point agy at another login, key, project or gateway. */
const SCRUBBED = /^(?:GEMINI_|GOOGLE_|AGY_)/

let deps: AntigravityProfileDeps | null = null

export function configureAntigravityProfiles(next: AntigravityProfileDeps | null): void {
  deps = next
}

function rootOrThrow(): string {
  if (!deps) throw new Error('antigravity profiles are not configured')
  return deps.root
}

/** The store's scope pointer agy's skills link names (skills/pointers.ts, the global scope); null with no store. */
let skillsPointer: string | null = null
/** The pointer for a thread's own scope, for a Work thread's config dir (antigravityWork.ts). */
let scopedPointer: ((session: { workspaceId: string | null; projectId: string | null; cwd: string }) => string | null) | null = null

export function configureAntigravitySkills(pointer: string | null, forSession: typeof scopedPointer = null): void {
  skillsPointer = pointer
  scopedPointer = forSession
}

/** The store's pointer for a thread's scope; null with no store. */
export const agySkillsFor = (session: { workspaceId: string | null; projectId: string | null; cwd: string }): string | null => scopedPointer?.(session) ?? null

/** `<userData>/antigravity-work`: Work threads' fenced dirs (antigravityWork.ts), beside the accounts' profiles. */
export const antigravityWorkBase = (): string => join(dirname(rootOrThrow()), 'antigravity-work')

/** An account's profile folder, made 0700 (its root too) when missing, its skills linked. */
export function profileDir(account: string): string {
  const root = rootOrThrow()
  const dir = join(root, museAccountDirName(account))
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(root, 0o700)
  chmodSync(dir, 0o700)
  linkSkills(dir)
  writeAgyHooks(join(dir, 'config'))
  return dir
}

/**
 * agy's own subagent tools. Their agents run inside agy, out of the fleet
 * panel, and their calls reach the thread on its own session id (live,
 * 1.5.26). agy has no setting that turns them off and asks no permission
 * for them, so a PreToolUse hook refuses each, and agy hands the model the
 * reason. Subagents start with the app's spawn_agent, as on every provider.
 */
export const AGY_SUBAGENT_TOOLS: readonly string[] = ['invoke_subagent', 'define_subagent', 'send_message', 'manage_subagents']

/** What the model reads when agy refuses one of them. A plain word list: it rides a shell line, so no quote or shell sign. */
export const AGY_SUBAGENT_REFUSAL =
  'Docket turns off invoke_subagent, define_subagent, send_message and manage_subagents. Start a subagent with spawn_agent, a tool of the MCP server named app, where this thread has it; else do the work in this thread.'

/**
 * agy's own question tool. It prints its options as text and ends the turn with no permission request (live, 1.5.26), so
 * no card opens and nobody but the model reads them: a hook refuses it as it does the subagent tools, and the model asks
 * through the bridge's ask_user_question (docs/agents/antigravity.md "Questions").
 */
export const AGY_ASK_TOOLS: readonly string[] = ['ask_question']

/** What the model reads when agy refuses its ask_question. A plain word list, as AGY_SUBAGENT_REFUSAL. */
export const AGY_ASK_REFUSAL =
  'Docket turns off ask_question: its options never reach the user. Ask with ask_user_question, a tool of the MCP server named app, where this thread has it; else ask in plain words and end your turn.'

/** `hooks.json` for a config dir: Docket's hooks, each a command that prints agy's deny decision (sh -c on Unix, cmd /c on Windows). */
export function agyHooksJson(platform: NodeJS.Platform = process.platform): string {
  const deny = (tools: readonly string[], reason: string): { PreToolUse: unknown[] } => {
    const decision = JSON.stringify({ decision: 'deny', reason })
    const command = platform === 'win32' ? `echo ${decision}` : `printf '%s\\n' '${decision}'`
    return { PreToolUse: [{ matcher: tools.join('|'), hooks: [{ type: 'command', command, timeout: 10 }] }] }
  }
  const hooks = { 'docket-subagents': deny(AGY_SUBAGENT_TOOLS, AGY_SUBAGENT_REFUSAL), 'docket-ask': deny(AGY_ASK_TOOLS, AGY_ASK_REFUSAL) }
  return `${JSON.stringify(hooks, null, 2)}\n`
}

/** Docket's `hooks.json` in an agy config dir, written when it says anything else. The file is Docket's whole. */
export function writeAgyHooks(config: string): void {
  mkdirSync(config, { recursive: true, mode: 0o700 })
  const file = join(config, 'hooks.json')
  const want = agyHooksJson()
  let have: string | null = null
  try {
    have = readFileSync(file, 'utf8')
  } catch {
    // none yet
  }
  if (have !== want) writeFileSync(file, want, { mode: 0o600 })
}

/**
 * `<profile>/config/skills`, where agy reads its global skills, as a link to
 * the store's skills for agy (on Windows a junction). One profile serves an
 * account's threads in every workspace, so it is the global scope's view. A
 * real folder there is left alone.
 */
function linkSkills(dir: string): void {
  if (skillsPointer === null) return
  const config = join(dir, 'config')
  mkdirSync(config, { recursive: true, mode: 0o700 })
  const link = join(config, 'skills')
  const target = join(skillsPointer, 'skills')
  const st = lstatSync(link, { throwIfNoEntry: false })
  if (st && !st.isSymbolicLink()) return
  if (st && linkTargetOf(readlinkSync(link)) === linkTargetOf(target)) return
  rmSync(link, { force: true })
  linkEntry(target, link)
}

/** The accounts that have a profile folder on this computer, by name. A thread no account is routed to runs in the first (drivers/antigravity.ts `antigravityProfile`). */
export function profileSlots(): string[] {
  try {
    return readdirSync(rootOrThrow(), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

/** Deletes an account's profile folder and all agy kept in it. Sign-out first is G5's (ACP `logout`). */
export function removeProfile(account: string): void {
  rmSync(join(rootOrThrow(), museAccountDirName(account)), { recursive: true, force: true })
}

/**
 * The child's environment: `base` with every inherited `GEMINI_*`, `GOOGLE_*`
 * and `AGY_*` dropped, then the profile, no self-update, and file token
 * storage (both names: 1.5.26 reads the first, T3 sets the second).
 */
export function agyEnv(dir: string, base: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) if (!SCRUBBED.test(key)) env[key] = value
  Object.assign(env, AGY_NO_UPDATE, {
    GEMINI_HOME: dir,
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
    AGY_ACP_FORCE_FILE_STORAGE: '1'
  })
  if (platform === 'darwin') env.SSH_CONNECTION = base.SSH_CONNECTION || MAC_FAKE_SSH_CONNECTION
  return env
}

/** `agy acp`'s arguments for a profile. */
export function agyAcpArgs(dir: string): string[] {
  return ['acp', '--gemini-dir', dir, '--app-data-dir', AGY_APP_DATA]
}

/**
 * How to run `agy usage --json` for a profile. `agy usage` takes no
 * `--gemini-dir` and ignores `GEMINI_HOME`: it reads `$HOME/.gemini/antigravity-cli`.
 * So it runs with a private `HOME`, `<profile>/usage-home`, whose `.gemini` links
 * to the profile, and the profile's `antigravity-cli` links to `antigravity-acp`:
 * agy finds its own folder through two links Docket made, and Docket never
 * copies or opens the token (T3 Code copies it). Whether agy reads its sign-in
 * through the links is proven only signed in (G9). Never pass this `HOME` to a
 * thread: its tools would see a strange home.
 */
export function agyUsageRun(dir: string, base: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): { args: string[]; env: NodeJS.ProcessEnv } {
  const home = join(dir, USAGE_HOME)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  linkOnce(dir, join(home, '.gemini'))
  linkOnce(join(dir, AGY_APP_DATA), join(dir, AGY_USAGE_APP_DATA))
  return { args: ['usage', '--json'], env: { ...agyEnv(dir, base, platform), HOME: home, USERPROFILE: home } }
}

function linkOnce(target: string, at: string): void {
  try {
    if (lstatSync(at).isSymbolicLink()) return
    rmSync(at, { recursive: true, force: true })
  } catch {
    // nothing there yet
  }
  symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir')
}
