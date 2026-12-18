import type { ChildProcess } from 'node:child_process'
import { spawnLowered } from '../childPriority'
import { adoptTree } from '../procTree'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import type { RouteScope } from 'aliax-core'
import { gateway } from '../gateway'
import { ROUTED_OAUTH, claudeGenerationOfRoot } from '../skills/claudeRoots'
import { WarmPool, type WarmSpec } from './warm'

/**
 * The warm Claude process (drivers/warm.ts, "Warm harness" in docs/box.md).
 *
 * The Agent SDK fixes a CLI's model, cwd, tools, permission mode, MCP
 * server names and settings in its argv at spawn, but sends the system
 * prompt, hooks and in-process MCP servers later, over stdin, in its
 * `initialize` control request; and it accepts a process someone else
 * spawned (`spawnClaudeCodeProcess`). So a CLI spawned from the argv of
 * the last thread can sit with its MCP servers attached and no session,
 * and the next thread of the same argv adopts it: the SDK initializes it
 * with that thread's prompt and servers as if it had just spawned.
 *
 * The one per-thread thing in a spawn is the gateway base URL that names
 * the thread's account scope. A warm process gets `~w=<id>` instead and the
 * gateway rewrites that id into the adopting thread's scope (rebindWarmPath).
 */

/** The env key a thread's scope rides in; rebound at adoption, left out of the shape. */
export const CLAUDE_REBIND = ['ANTHROPIC_BASE_URL']

const STDERR_LINES = 40

/**
 * The env keys that decide where a routed CLI sends its requests and under
 * which sign-in. The CLI applies every settings file's `env` over its process
 * env, and a thread's config dir links the person's own settings.json
 * (skills/claudeRoots.ts): Aliax once wrote `ANTHROPIC_BASE_URL` there for a
 * terminal `claude`, which sent every thread to the gateway unscoped. Flag
 * settings (`--settings`) rank above the user, project and local files, so
 * a routed spawn repeats these keys there with its own env's values, a key
 * its env lacks as '' (unset, for the CLI).
 */
export const CLAUDE_ROUTE_ENV = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_UNIX_SOCKET',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_GATEWAY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD'
] as const
/**
 * The route's secrets. The flag rides in argv, which `ps` shows anyone on the computer, so one is pinned only as
 * Docket's own placeholder (claude.ts: `ROUTED_OAUTH`, a Meta row's 'routed'), which the gateway replaces with the
 * thread's account; any other value, a real token in Docket's own env, is pinned as '' and never written.
 */
const CLAUDE_ROUTE_SECRETS: ReadonlySet<string> = new Set(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'])
const ROUTE_PLACEHOLDERS: ReadonlySet<string> = new Set([ROUTED_OAUTH, 'routed'])
/** A Meta row's model pins (metaClaudeEnv), repeated only when the env carries them: an Anthropic thread keeps the person's. */
const CLAUDE_META_ENV = ['ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL'] as const

/**
 * `args` with the route of `env` pinned in the `--settings` JSON (added when
 * there is none): the keys above (a secret only as a placeholder), and `apiKeyHelper` off, which the CLI
 * would ask for a key ahead of the thread's sign-in. A spawn with no
 * `ANTHROPIC_BASE_URL` is no routed thread and keeps the person's settings.
 * Applied at the spawn itself, after the pool keyed the spec: a warm process
 * pins its own `~w=` address, and every thread of a shape still shares it.
 */
export function pinClaudeRoute(args: string[], env: Record<string, string | undefined>): string[] {
  if (!env.ANTHROPIC_BASE_URL) return args
  const pinned: Record<string, string> = {}
  for (const key of CLAUDE_ROUTE_ENV) {
    const value = env[key] ?? ''
    pinned[key] = CLAUDE_ROUTE_SECRETS.has(key) && !ROUTE_PLACEHOLDERS.has(value) ? '' : value
  }
  for (const key of CLAUDE_META_ENV) if (env[key] !== undefined) pinned[key] = env[key]
  const out = [...args]
  const at = out.findIndex((a) => a === '--settings' || a.startsWith('--settings='))
  const inline = at >= 0 && out[at] !== '--settings'
  const settings = at < 0 ? {} : (JSON.parse(inline ? out[at].slice('--settings='.length) : out[at + 1]) as Record<string, unknown>)
  const json = JSON.stringify({ ...settings, apiKeyHelper: '', env: { ...(settings.env as Record<string, string> | undefined), ...pinned } })
  if (at < 0) out.push('--settings', json)
  else if (inline) out[at] = `--settings=${json}`
  else out[at + 1] = json
  return out
}

/**
 * Spawn the CLI the way the SDK's own transport would (piped stdio, the
 * abort signal when the SDK gave one) and keep a stderr tail: the SDK reads
 * stderr only for processes it spawned itself, and the tail is the only
 * account of a CLI that died at boot.
 */
export function spawnClaude(spec: WarmSpec, signal: AbortSignal | undefined, label: string): ChildProcess {
  // On Windows the CLI and its tools share a Job Object (procTree.ts), ended when it exits.
  // Below the server (childPriority.ts); the spec, which the pool matches on, stays plain.
  const proc = adoptTree(
    spawnLowered('harness')(spec.command, pinClaudeRoute(spec.args, spec.env), {
      cwd: spec.cwd,
      env: spec.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(signal ? { signal } : {}),
      windowsHide: true
    })
  )
  const tail: string[] = []
  if (proc.stderr) {
    createInterface({ input: proc.stderr }).on('line', (line) => {
      if (!line.trim()) return
      tail.push(line)
      if (tail.length > STDERR_LINES) tail.shift()
    })
  }
  proc.once('exit', (code, sig) => {
    // 143 is the CLI's own exit on SIGTERM (the pool's kill, a retire, the SDK's abort).
    if (code === 0 || code === 143 || sig === 'SIGTERM' || signal?.aborted) return
    console.warn(`[claude] ${label}: CLI exited ${code ?? sig}${tail.length ? `: ${tail.slice(-5).join(' | ')}` : ''}`)
  })
  proc.on('error', () => {
    // The SDK listens for 'error' on the process it was handed; this keeps an unhandled one from throwing here.
  })
  return proc
}

/** The skills generation each warm process was spawned under (its CLAUDE_CONFIG_DIR's scope then): an adopted one behind it reloads at its first send. */
const warmGenerations = new WeakMap<ChildProcess, string | null>()

const killClaude = (proc: ChildProcess): void => {
  if (!proc.killed && proc.exitCode === null) proc.kill('SIGTERM')
}

export const claudeWarm = new WarmPool<ChildProcess>({
  driver: 'claude',
  rebind: CLAUDE_REBIND,
  enabled: () => process.env.TEMP_CODE_WARM_HARNESS !== '0' && gateway()?.url('claude') != null,
  spawn: async (id, spec, onExit) => {
    const url = gateway()?.warmClaudeUrl(id)
    if (!url) throw new Error('the gateway is not running')
    const proc = spawnClaude({ ...spec, env: claudeWarm.envFor(spec, { ANTHROPIC_BASE_URL: url }) }, undefined, `warm ${id}`)
    warmGenerations.set(proc, claudeGenerationOfRoot(spec.env.CLAUDE_CONFIG_DIR))
    proc.once('exit', () => {
      gateway()?.releaseWarm(id)
      onExit()
    })
    return proc
  },
  kill: killClaude
})

/**
 * The adopted process as the SDK gets it, its stdin held until the gateway
 * has rebound the warm id (the gateway may run in another process): the
 * CLI's first request follows its first message, so nothing it sends goes
 * out under the wrong scope.
 */
export function holdStdin(proc: ChildProcess, until: Promise<void>): ChildProcess {
  const stdin = proc.stdin
  if (!stdin) return proc
  const held = new PassThrough()
  void until.then(() => held.pipe(stdin))
  // The SDK watches its stdin for EPIPE when the CLI dies; the real pipe's errors reach it here.
  stdin.on('error', (e) => held.destroy(e))
  return new Proxy(proc, {
    get(target, prop) {
      if (prop === 'stdin') return held
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

export interface ClaudeSpawnChoice {
  /** The thread this spawn is for. */
  thread: string
  /** The scope its requests spend under (null: unscoped). */
  scope: RouteScope | null
  /** Whether a warm process may be adopted or kept for this thread: a fresh thread (no resume) whose traffic our own gateway routes. */
  warmable: boolean
}

/**
 * What `spawnClaudeCodeProcess` hands the SDK: the warm process when one of
 * this spec's shape is waiting (rebound to the thread's scope), else a cold
 * spawn, which for a warmable thread also becomes the shape to keep warm.
 * `skillsGeneration` is the skills generation the process loaded (the
 * driver reloads its skills at a send when the scope has moved past it).
 */
export function spawnOrAdoptClaude(
  spec: WarmSpec,
  signal: AbortSignal | undefined,
  choice: ClaudeSpawnChoice
): { proc: ChildProcess; warmId: string | null; skillsGeneration: string | null } {
  if (choice.warmable) {
    const warm = claudeWarm.adopt(spec)
    if (warm) {
      const rebound = gateway()?.adoptWarm(warm.id, choice.scope) ?? Promise.resolve()
      // A local spawn dies with the SDK's abort signal; the adopted one does the same.
      if (signal) signal.addEventListener('abort', () => killClaude(warm.proc), { once: true })
      console.log(`[claude] ${choice.thread}: adopted the warm process ${warm.id}`)
      return { proc: holdStdin(warm.proc, rebound), warmId: warm.id, skillsGeneration: warmGenerations.get(warm.proc) ?? null }
    }
    // adopt() logged the miss and made this the shape to keep warm.
  } else {
    claudeWarm.miss(spec)
  }
  return { proc: spawnClaude(spec, signal, choice.thread), warmId: null, skillsGeneration: claudeGenerationOfRoot(spec.env.CLAUDE_CONFIG_DIR) }
}
