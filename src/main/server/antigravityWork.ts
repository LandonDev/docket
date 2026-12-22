import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync, type FSWatcher, watch } from 'node:fs'
import { join } from 'node:path'
import { AGY_APP_DATA, agyHooksJson } from './antigravityProfiles'
import { linkEntry } from './skills/links'
import { cleanCommand } from './childPriority'

/**
 * The Antigravity fence for Work threads (docs/agents/work-scope.md
 * "Antigravity"). agy 1.5.26 has no switch that shuts its MCP sources: it
 * reads servers, hooks and plugins from its config dir
 * (`<gemini-dir>/config`: `mcp_config.json`, `hooks.json`, `plugins/`,
 * `plugins.json`), from `.agents`, `.agent`, `_agents` and `_agent` in the
 * cwd, in every added directory and up to their repo roots, and it mounts
 * built-in plugins from its app-data dir, on unless `config.json` says
 * `"enabled": false` by the plugin's folder name. It watches its config and
 * loads a plant written mid-session. So a Work thread's agy runs with:
 *
 *   <userData>/antigravity-work/<thread>/gemini/       `--gemini-dir`, `GEMINI_HOME`
 *     config/config.json        every built-in plugin off by name
 *     config/mcp_config.json    no server
 *     config/hooks.json         Docket's one hook: agy's own subagent tools refused
 *     config/skills             a link to the store's skills for the thread's scope
 *     antigravity-acp           a link to the account's app-data dir: its
 *                               conversations and agy's own sign-in, never opened
 *   <userData>/antigravity-work/<thread>/root/          the cwd: empty, a git repo
 *                               of its own so agy's walk stops there; the
 *                               Work folder is never an added directory
 *
 * all removed and made again before every start. The app's server is the
 * session's own `mcpServers` entry. `agyWorkBreach` is the check of all of
 * it the driver runs after the session opens and whenever a watched dir
 * changes (`watchAgyWork`); a breach stops the thread.
 */

export const AGY_WORK = 'antigravity-work'
/** Built-in plugins agy 1.5.26 ships (its app-data `builtin/plugins`), turned off even before agy has unpacked them. */
export const AGY_BUILTIN_PLUGINS: readonly string[] = ['swarm']
/** The folders agy reads customizations from in a workspace. */
export const AGY_CUSTOMIZATION_DIRS: readonly string[] = ['.agents', '.agent', '_agents', '_agent']
/** What agy and the fence keep in the Work config dir. Anything else (plugins, plugins.json, skills.json, rules) is a breach, as is a hooks.json that is not Docket's own. */
const CONFIG_KEEP = new Set(['config.json', 'mcp_config.json', 'hooks.json', '.migrated', 'projects', 'skills'])

export interface AgyWorkDirs {
  /** `--gemini-dir` and `GEMINI_HOME`. */
  geminiDir: string
  /** The cwd. */
  root: string
  /** The account's app-data dir the link points at. */
  appData: string
}

/** `<base>/<thread>`; `base` is `<userData>/antigravity-work`. */
const threadDir = (base: string, threadId: string): string => {
  if (!/^[\w-]+$/.test(threadId)) throw new Error(`not a thread id: ${threadId}`)
  return join(base, threadId)
}

/** The built-in plugins of an account's app-data dir, by folder name, and the known ones. Names only; nothing in them is read. */
export function agyBuiltinPlugins(appData: string): string[] {
  let found: string[] = []
  try {
    found = readdirSync(join(appData, 'builtin', 'plugins'), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    // not unpacked yet
  }
  return [...new Set([...AGY_BUILTIN_PLUGINS, ...found])].sort()
}

/**
 * Puts a Work thread's dirs back, as above. `profile` is the account's
 * profile (antigravityProfiles.ts `profileDir`), `skills` the store's
 * pointer for the thread's scope (null: no skills). Runs before every start.
 */
export function agyWorkDirs(base: string, threadId: string, profile: string, skills: string | null): AgyWorkDirs {
  const dir = threadDir(base, threadId)
  // rmSync never follows a link: whatever an agent planted here goes, and nothing it points at.
  rmSync(dir, { recursive: true, force: true })
  const geminiDir = join(dir, 'gemini')
  const config = join(geminiDir, 'config')
  const root = join(dir, 'root')
  const appData = join(profile, AGY_APP_DATA)
  for (const d of [config, root, appData]) mkdirSync(d, { recursive: true, mode: 0o700 })
  symlinkSync(appData, join(geminiDir, AGY_APP_DATA), process.platform === 'win32' ? 'junction' : 'dir')
  const plugins = Object.fromEntries(agyBuiltinPlugins(appData).map((name) => [name, { enabled: false }]))
  // `wx`: a file planted since the sweep fails the start.
  writeFileSync(join(config, 'config.json'), JSON.stringify({ plugins }, null, 2), { flag: 'wx', mode: 0o600 })
  writeFileSync(join(config, 'mcp_config.json'), JSON.stringify({ mcpServers: {} }), { flag: 'wx', mode: 0o600 })
  // Docket's one hook: agy's own subagent tools refused (antigravityProfiles.ts `agyHooksJson`).
  writeFileSync(join(config, 'hooks.json'), agyHooksJson(), { flag: 'wx', mode: 0o600 })
  if (skills) linkEntry(join(skills, 'skills'), join(config, 'skills'))
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH }
  const init = cleanCommand('git', ['init', '-q', '--template=', root])
  execFileSync(init.file, init.args, { env, stdio: 'ignore' })
  return { geminiDir, root, appData }
}

const readJson = (file: string): unknown => {
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '').trim()
  return text ? JSON.parse(text) : {}
}

/** Why a Work thread's dirs no longer hold the fence, in words for the row; null when they do. Fails closed: what cannot be read is a breach. */
export function agyWorkBreach(dirs: AgyWorkDirs): string | null {
  try {
    const link = join(dirs.geminiDir, AGY_APP_DATA)
    if (!lstatSync(link).isSymbolicLink() || readlinkSync(link) !== dirs.appData) return `${AGY_APP_DATA} is no longer the account's`
    const config = join(dirs.geminiDir, 'config')
    const stray = readdirSync(config).find((name) => !CONFIG_KEEP.has(name))
    if (stray) return `${stray} appeared in its config`
    if (readFileSync(join(config, 'hooks.json'), 'utf8') !== agyHooksJson()) return 'hooks.json is no longer Docket\'s'
    const servers = Object.keys((readJson(join(config, 'mcp_config.json')) as { mcpServers?: object }).mcpServers ?? {})
    if (servers.length) return `mcp_config.json names ${servers.join(', ')}`
    const plugins = (readJson(join(config, 'config.json')) as { plugins?: Record<string, { enabled?: boolean }> }).plugins ?? {}
    const on = [...new Set([...agyBuiltinPlugins(dirs.appData), ...Object.keys(plugins)])].filter((name) => plugins[name]?.enabled !== false)
    if (on.length) return `the plugin ${on.join(', ')} is on`
    const rootEntries = readdirSync(dirs.root)
    const custom = rootEntries.find((name) => AGY_CUSTOMIZATION_DIRS.includes(name))
    if (custom) return `${custom} appeared in its root`
    if (!rootEntries.includes('.git')) return 'its root is no longer a repo of its own'
    return null
  } catch (err) {
    return `its dirs could not be read (${err instanceof Error ? err.message : String(err)})`
  }
}

/**
 * Calls `onBreach` once with the words, the moment a watched dir changes into
 * a breach: the Work config dir, the root, and the account's built-in
 * plugins. A watch that cannot be set up is a breach too.
 */
export function watchAgyWork(dirs: AgyWorkDirs, onBreach: (words: string) => void): () => void {
  const watchers: FSWatcher[] = []
  let timer: NodeJS.Timeout | null = null
  let done = false
  const stop = (): void => {
    done = true
    if (timer) clearTimeout(timer)
    for (const w of watchers) w.close()
  }
  const check = (): void => {
    timer = null
    if (done) return
    const words = agyWorkBreach(dirs)
    if (!words) return
    stop()
    onBreach(words)
  }
  const soon = (): void => {
    if (done || timer) return
    timer = setTimeout(check, 50)
  }
  // agy unpacks its built-ins before the session opens, and the check after it reads them; one added later shows here.
  const builtins = join(dirs.appData, 'builtin', 'plugins')
  try {
    watchers.push(watch(join(dirs.geminiDir, 'config'), { recursive: true }, soon))
    watchers.push(watch(dirs.root, soon))
    if (lstatSync(builtins, { throwIfNoEntry: false })?.isDirectory()) watchers.push(watch(builtins, soon))
  } catch (err) {
    stop()
    onBreach(`its dirs could not be watched (${err instanceof Error ? err.message : String(err)})`)
    return stop
  }
  for (const w of watchers) w.on('error', () => soon())
  return stop
}
