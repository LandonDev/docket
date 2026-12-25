import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { masterEditRefusal } from '../batch'
import { configEditRefusal, inPlainFolder } from '../plainFolder'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Attachment, LimitWindow, PermissionPolicy, SessionMeta, SessionStatus } from '@shared/events'
import { limitField } from '../limitText'
import { clampReasoning, isMetaModel, isModeRung, largeWindowOf, type ProviderId, type Reasoning } from '@shared/catalog'
import type { DriverCtx, DriverHandle, HarnessDriver, SendOpts } from './types'
import { SendStoodDown, SteerUncertain } from './types'
import { harnessEnv, resolveBinary } from './binaries'
import { adoptTree, stopTurnTrees } from '../procTree'
import { WarmPool, type WarmSpec } from './warm'
import { expandSlashRefs } from '../slash'
import { recordDriverNote } from '../stalls'
import { toolDisplay } from './display'
import { bridgeMcpConfig } from '../apptools'
import { httpAppTools } from './harness/httpAppTools'
import { researchWriteRoots } from '../orchestration'
import { routedEndpointFor, type RoutedEndpoint } from '../endpoint'
import { CODEX_NO_ACCOUNT, CODEX_REFRESH_METHOD, CodexSignInError, codexInitParams, codexRoutedArgs, codexSignInFile, ensureCodexSignIn } from './codexSignIn'
import { gateway } from '../gateway'
import { observeCodexSnapshot } from '../gatewayObserve'
import { codexOwnAccount, serviceTierFor } from './codexTiers'
import { findEnv } from '../findIndex'
import { THREAD_MARK } from '../processGuard'
import { noteWarmAdopted } from '../userTextBy'
import { spawnLowered } from '../childPriority'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { fencedSession } from '@shared/work/ids'
import { harnessRoot } from '../skills/claudeRoots'
import { plainJobStandingRule, WORK_STANDING_RULE } from '../work/preamble'
import { notesWordsOf } from './threadNotes'
import { plainJobNameOf } from '../work/oneKind'
import { harnessDeniedOf } from '../work/narrowing'
import { REPORT_REVIEW_TOOL_NAME } from '../reviews/brief'
import { isReviewSeat, REVIEW_SEAT_NO_DOOR } from '../reviews/seats'
import { codexSkillRoot, codexSkillScope, disableHomeSkillsArgs, homeSkillFiles, trackCodexSkills } from '../skills/codexSkills'
import { userServersHeldBack } from '../userServers'
import { noteOwnServers, openServersFor, ownRulesAtStart } from '../openServers'
import { harnessEnvFor, isFenced, trialNetwork } from '../modelTests/fence'
import { trialLaunch } from '../modelTests/wall'
import { trialCodexHome } from '../modelTests/codexHome'
import { COMPUTER_PICTURES_TEXT, MAX_IMAGE_PARTS, parseShotLine } from '@shared/computer/tools'
import { addonCallOf } from '@shared/addonNames'

/**
 * Codex driver — `codex app-server`, protocol v2 (verified live against
 * codex-cli 0.146.1; see scripts/probe-codex.ts and the CLI's own
 * `generate-json-schema`):
 *
 *   initialize {clientInfo} → thread/start|thread/resume → turn/start
 *   {threadId, input:[{type:'text',text}], effort}
 *
 * Streaming arrives as notifications:
 *   item/started + item/completed (item.type: agentMessage | reasoning |
 *   commandExecution | fileChange | mcpToolCall | webSearch | ...),
 *   item/agentMessage/delta, item/reasoning/textDelta|summaryTextDelta,
 *   thread/tokenUsage/updated, turn/started, turn/completed.
 *
 * Approvals come as server→client JSON-RPC REQUESTS
 * (item/commandExecution/requestApproval, item/fileChange/requestApproval)
 * answered with {decision: 'accept'|'decline'}.
 */

const APPROVAL_POLICY: Record<PermissionPolicy, string> = {
  safe: 'untrusted',
  edits: 'on-request',
  auto: 'never'
}

// The sandbox is where codex's real capabilities live: workspace-write
// alone blocks ALL network, which silently kills MCP servers, plugins
// (Linear), and web access however the user's own codex is configured.
const SANDBOX: Record<PermissionPolicy, string> = {
  safe: 'read-only',
  edits: 'workspace-write',
  auto: 'danger-full-access'
}

// Our reasoning enum matches codex's effort ladder 1:1 (model/list,
// codex-cli 0.147.0) — sol/terra go all the way to ultra.
const EFFORT: Record<Reasoning, string> = {
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
  ultra: 'ultra',
  persistent: 'persistent'
}

/**
 * The effort a turn is sent at. `persistent` (a turn that may work a day, sleep and wake itself:
 * docs/agents/provider-traffic.md "Persistent mode") goes only to a model whose row lists it. Codex checks no
 * effort against the model (0.177.1 took `persistent` on GPT-6.2 Sol and an effort named `bogus`, and the server
 * failed each mid-turn), so the app does: on any other model the turn goes at that model's own default.
 */
export function codexEffort(session: Pick<SessionMeta, 'provider' | 'model' | 'reasoning'>): string {
  return EFFORT[isModeRung(session.reasoning) ? clampReasoning(session.provider, session.model, session.reasoning) : session.reasoning]
}

/** Every file a patch touches, gone and moved ones too. */
const changedPaths = (changes: unknown): string[] =>
  (Array.isArray(changes) ? (changes as { path?: unknown; kind?: { move_path?: unknown } }[]) : []).flatMap((c) => [c?.path, c?.kind?.move_path]).filter((p): p is string => typeof p === 'string')

export type CodexComputerImages = 'parts' | 'steer' | 'view' | 'none'

/** The live picture proof may override the measured default in isolated runs. */
export function codexComputerImages(): CodexComputerImages {
  const mode = process.env.TEMP_CODE_CODEX_COMPUTER_IMAGES
  if ((process.env.NODE_ENV === 'test' || process.env.TEMP_CODE_E2E_STATUS === '1') &&
      (mode === 'parts' || mode === 'steer' || mode === 'view')) return mode
  // Box proof, codex-cli 0.163.0: both single and fixture-plus-code cases passed.
  return 'parts'
}

/**
 * `TEMP_CODE_CODEX_PLUGINS=off` starts app-server with the person's Codex plugins off. The computer bench's gate
 * sets it: their computer-use plugin's `cua_repl` acts on the screen, and the bench measures our tools in the
 * background tiers alone (docs/computer-protocol.md §21.2).
 */
export function codexPluginArgs(env: NodeJS.ProcessEnv = process.env): string[] {
  return codexPluginsOff(env) ? ['-c', 'features.plugins=false'] : []
}

/** The same switch, for a thread's own `features`: thread/start's config is read over the person's config.toml again. */
export const codexPluginsOff = (env: NodeJS.ProcessEnv = process.env): boolean => env.TEMP_CODE_CODEX_PLUGINS === 'off'

// ── the Work fence (docs/agents/work.md "The fence") ─────────────────────
// A Work thread loads no MCP server but the app's own bridge and, where its
// job has them, his own servers as Docket hands them to the thread's config
// (openServers.ts): its home still holds none of his. Codex reads
// servers and other tools from: the home's config.toml; plugins installed
// in the home; plugins and apps of the signed-in ChatGPT account
// (`codex_apps`, hundreds of tools); a project's `.codex/config.toml` and
// `.codex/hooks.json`, in the cwd and every folder up to the git root, which
// an agent can write; and hooks, which run commands. Each is cut here, and
// work/fence.proof.test.ts plants one in every source and runs the real CLI.
//
//  - its own CODEX_HOME (`codexWorkHome`), holding the app's config.toml and
//    a link to the person's auth.json and nothing else of theirs. Rewritten
//    before every thread/start and thread/resume: `thread/start` itself
//    writes a `trusted` entry for the folder into the home's config.toml
//    under a writable sandbox, and a file entry beats the thread's own.
//  - plugins, apps and hooks off, in the file, on the argv and in the
//    thread's config.
//  - the cwd named untrusted in the thread's config, and no climb to a
//    parent's `.codex`: a project's config, hooks and exec policies are not
//    read from an untrusted folder.
//
// What this cannot cut: a system config under /etc/codex, which only root
// writes and which outranks the home. A Work thread is refused on a host
// that has one. And the home is a file the agent's own shell can write: a
// process it left running can change it again between the rewrite and
// codex's read. So the driver also checks what codex did: a Work thread
// whose app-server names any MCP server but `app` and the ones Docket handed
// it is stopped before a turn.
//
// Codex is offered for Work threads (work/scope.ts WORK_PROVIDERS) since the
// stdio bridge answers only as its own thread (docs/agents/app-bridge.md).

/** The feature switches a Work thread runs with, each off. */
export const CODEX_WORK_OFF = ['plugins', 'remote_plugin', 'apps', 'hooks', 'skill_mcp_dependency_install', 'tool_suggest'] as const
const workFeatures = (): Record<string, false> => Object.fromEntries(CODEX_WORK_OFF.map((f) => [f, false as const]))
/** The Work home's whole config.toml. */
export const CODEX_WORK_CONFIG = `# Docket's Codex home for jobs' threads. Rewritten before every thread starts; edits do not survive.\n[features]\n${CODEX_WORK_OFF.map((f) => `${f} = false`).join('\n')}\n`
/** The system config files a home cannot outrank. */
export const CODEX_SYSTEM_CONFIG = ['/etc/codex/config.toml', '/etc/codex/managed_config.toml', '/etc/codex/requirements.toml'] as const
/**
 * Entries of a Work home removed at every start: a tool source, its cache or
 * its credentials, and the files codex reads standing instructions from
 * (only an agent's shell would have written one here).
 */
const WORK_HOME_DROP = ['hooks.json', 'plugins', '.tmp', 'cache', '.credentials.json', 'mcp-oauth-locks', 'packages', 'AGENTS.md', 'AGENTS.override.md', 'prompts', 'rules', 'agents']

let workHomeOverride: string | null = null
/** A test's own Work home. */
export function setCodexWorkHome(dir: string | null): void {
  workHomeOverride = dir
}
/** Where a Work thread's Codex home lives: `<userData>/harness/codex-work-home`; null on a host with no data dir configured. */
export function codexWorkHome(): string | null {
  const root = harnessRoot()
  return workHomeOverride ?? (root ? join(root, 'codex-work-home') : null)
}
/** A review seat's own Codex home, under the harness root, its folders 0700: no other thread's Codex reads its logs. */
export function reviewSeatCodexHome(seatId: string, root: string | null = harnessRoot()): string {
  if (!root) throw new Error("this host has no data folder for a reviewer's Codex home")
  if (!/^[A-Za-z0-9_-]+$/.test(seatId)) throw new Error('a seat id names its folder')
  const seats = join(root, 'review-seats')
  mkdirSync(seats, { recursive: true, mode: 0o700 })
  chmodSync(seats, 0o700)
  const home = join(seats, seatId, 'codex')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  chmodSync(join(seats, seatId), 0o700)
  chmodSync(home, 0o700)
  return home
}

/** The person's own Codex home, whose sign-in a Work home links. */
const personCodexHome = (): string => process.env.CODEX_HOME || join(homedir(), '.codex')
/** Whether his own Codex config sets `developer_instructions` at its top level (before any table): a start that sends its own would replace his. */
export function hisDeveloperInstructions(home = personCodexHome()): boolean {
  try {
    const text = readFileSync(join(home, 'config.toml'), 'utf8')
    const top = text.split(/^\s*\[/m)[0] ?? ''
    return /^\s*developer_instructions\s*=/m.test(top)
  } catch {
    return false
  }
}

/** The most of his AGENTS.md a job's thread is handed: Codex's own cap on a project's instruction files (`project_doc_max_bytes`). */
export const CODEX_AGENTS_MAX = 32 * 1024
/**
 * His own standing words for Codex (`AGENTS.override.md`, else `AGENTS.md`, of his Codex home), for a job's thread:
 * its Work home holds neither file (an agent's shell could write one there), so Docket reads his and hands the text
 * over in the thread's developer instructions. Null when he has none, it is empty or it does not read; cut at
 * `CODEX_AGENTS_MAX`.
 */
export function personCodexAgents(personHome: string = personCodexHome()): string | null {
  for (const name of ['AGENTS.override.md', 'AGENTS.md']) {
    try {
      const text = readFileSync(join(personHome, name), 'utf8').trim()
      if (text) return text.length > CODEX_AGENTS_MAX ? text.slice(0, CODEX_AGENTS_MAX) : text
    } catch {
      // not there
    }
  }
  return null
}

/** A thread's developer instructions inside the fence: the standing rule first, then his own standing words where the thread is a job's (not narrowed, no seat). */
export const codexWorkInstructions = (agents: string | null): string => (agents ? `${WORK_STANDING_RULE}\n\nThe owner's own standing instructions for Codex (his AGENTS.md):\n\n${agents}` : WORK_STANDING_RULE)

/**
 * The Work home, made or put back as the app keeps it: its config.toml
 * rewritten whole, every tool source an agent may have written removed, and
 * `auth.json` a link to the person's (one file, so one refresh token). The
 * thread's own rollouts and databases stay, so it resumes from here.
 */
export function ensureCodexWorkHome(dir: string, personHome: string = personCodexHome()): string {
  mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dir)) {
    if (WORK_HOME_DROP.includes(name) || (name.endsWith('.config.toml') && name !== 'config.toml')) rmSync(join(dir, name), { recursive: true, force: true })
  }
  // Codex keeps its own skills under skills/.system; anything else there was written by hand.
  try {
    for (const name of readdirSync(join(dir, 'skills'))) if (name !== '.system') rmSync(join(dir, 'skills', name), { recursive: true, force: true })
  } catch {
    // no skills folder yet
  }
  // Written in place of whatever is there: a link here would send the write somewhere else.
  rmSync(join(dir, 'config.toml'), { recursive: true, force: true })
  writeFileSync(join(dir, 'config.toml'), CODEX_WORK_CONFIG)
  const auth = join(dir, 'auth.json')
  const target = join(personHome, 'auth.json')
  let linked: string | null = null
  try {
    linked = readlinkSync(auth)
  } catch {
    // not a link, or not there
  }
  // A copy an agent made, a link elsewhere, or a link to a sign-in that is gone: none stays.
  if (linked !== target || !existsSync(target)) {
    rmSync(auth, { force: true })
    if (existsSync(target)) symlinkSync(target, auth)
  }
  return dir
}

/**
 * A thread's `mcp_servers`: the app's bridge, and each of his own servers this thread is not to start, off. Only a
 * server his config.toml names may be turned off: codex refuses a config whose server has no transport.
 */
export function codexServerConfig<B>(bridge: B | null | undefined, held: readonly string[]): Record<string, B | { enabled: false }> {
  return { ...Object.fromEntries(held.map((name) => [name, { enabled: false as const }])), ...(bridge ? { app: bridge } : {}) }
}

/**
 * The held server a refused thread config names ("failed to load configuration: invalid transport in
 * `mcp_servers.x`"), or null when the refusal is about anything else.
 */
export function refusedServer(err: unknown, held: readonly string[]): string | null {
  const text = err instanceof Error ? err.message : String(err)
  for (const m of text.matchAll(/mcp_servers\.(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))/g)) {
    const name = m[1] ?? m[2] ?? m[3]
    if (held.includes(name)) return name
  }
  return null
}

/** What follows the binary for a Work thread: the same switches as the file, so they hold if the file changes between the spawn and the thread's start. */
export const codexWorkArgs = (): string[] => CODEX_WORK_OFF.flatMap((f) => ['-c', `features.${f}=false`])

/** A Work thread's part of the thread config: the cwd untrusted under both of its names, no parent's `.codex`, the switches off. */
export function codexWorkThreadConfig(cwd: string): { project_root_markers: string[]; projects: Record<string, { trust_level: 'untrusted' }>; features: Record<string, false> } {
  let real = cwd
  try {
    real = realpathSync(cwd)
  } catch {
    // a folder that is not there yet has one name
  }
  return {
    project_root_markers: [],
    projects: Object.fromEntries([...new Set([cwd, real])].map((dir) => [dir, { trust_level: 'untrusted' as const }])),
    features: workFeatures()
  }
}

/**
 * A thread a pillar narrowed (`WorkModule.harnessDenied`, a mail chat): Codex
 * has no list of built-ins to deny, so the thread starts in the read-only
 * sandbox, which has no network, with no escalation to ask for, no shell tool
 * when `Bash` is denied and no web search when the web is. Null for any other
 * thread, whose params stay what they were.
 */
export function codexNarrowing(denied: readonly string[]): { sandbox: 'read-only'; approvalPolicy: 'never'; features: Record<string, false>; webSearch: 'disabled' | null } | null {
  if (!denied.length) return null
  return {
    sandbox: 'read-only',
    approvalPolicy: 'never',
    features: denied.includes('Bash') ? { shell_tool: false } : {},
    webSearch: denied.includes('WebSearch') || denied.includes('WebFetch') ? 'disabled' : null
  }
}

/** A review seat's thread params (reviews/engine.ts): read-only, never asking, no web. */
export const REVIEW_SEAT_NARROWING = { sandbox: 'read-only', approvalPolicy: 'never', features: {}, webSearch: 'disabled' } as const satisfies NonNullable<ReturnType<typeof codexNarrowing>>

/**
 * A review seat's app server, its one tool approved by name. Under `never`, Codex refuses outright a tool whose
 * approval mode would ask, and `auto` asks for any tool that is not marked read-only. `report_review` writes the
 * review and is not one, so without this the seat's report never leaves Codex. Any other tool keeps `auto`.
 */
export function reviewSeatServer<B extends object>(bridge: B): B & { tools: Record<string, { approval_mode: 'approve' }> } {
  return { ...bridge, tools: { [REPORT_REVIEW_TOOL_NAME]: { approval_mode: 'approve' } } }
}

/** Why a Work thread cannot run on Codex here, or null: a system config no home outranks, or no place for the Work home. */
export function codexWorkRefusal(exists: (path: string) => boolean = existsSync): string | null {
  const system = CODEX_SYSTEM_CONFIG.find((path) => exists(path))
  if (system) return `this host has a system Codex config (${system}) that a job's thread cannot be kept from; Codex is not offered in jobs here`
  if (!codexWorkHome()) return 'this host has no data folder for a job thread\'s Codex home'
  return null
}

/** Backoff before each boot retry; a test shortens it. */
export const bootOptions = { backoffMs: [1500, 4000] }

let bootFailureLog: string | null = null

/** Where a boot that died with its stderr tail is kept; set once at boot. */
export function setCodexBootFailureLog(logDir: string | null): void {
  bootFailureLog = logDir ? join(logDir, 'codex-boot-failures.log') : null
}

function logBootFailure(entry: { session: string; cwd: string; account: string | null; attempt: number; err: AppServerExit }): void {
  const file = bootFailureLog
  if (!file) return
  const head = `${new Date().toISOString()} session=${entry.session} attempt=${entry.attempt} exit=${entry.err.code} cwd=${entry.cwd} account=${entry.account ?? '-'}`
  const body = entry.err.tail.map((l) => `  ${l}`).join('\n')
  void mkdir(join(file, '..'), { recursive: true })
    .then(() => appendFile(file, `${head}\n${body}\n`))
    .catch(() => {})
}

/** Lines from app-server's stderr that say nothing about why it died. */

const STDERR_NOISE = /rmcp::|rmcp_|^\s*$/

/** The process ended while requests were pending: the exit code and what it said on stderr. */
export class AppServerExit extends Error {
  constructor(
    public code: number | null,
    public tail: string[]
  ) {
    super(`codex app-server exited (${code})${tail.length ? `: ${tail.join(' | ')}` : ''}`)
  }
}

export class AppServerTimeout extends Error {
  constructor(public readonly method: string, public readonly timeoutMs: number) {
    super(`codex app-server ${method} timed out after ${timeoutMs} ms`)
    this.name = 'AppServerTimeout'
  }
}

interface RpcFrame {
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { message?: string }
}

const STDERR_LINES = 40
const STDERR_BYTES = 4096
/** Codex's own retry notice (`error` with willRetry); older builds only say so in the message. */
const RECONNECTING = /^Reconnecting\.{3}\s*\d+\/\d+/

export class AppServerConn {
  private proc: ChildProcessWithoutNullStreams
  private nextId = 1
  /** The last lines app-server wrote to stderr, bounded by count and bytes. */
  private stderrTail: string[] = []
  private stderrBytes = 0
  private pending = new Map<
    number | string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >()

  private onNotify: (method: string, params: Record<string, unknown>) => void
  private onRequest: (id: number | string, method: string, params: Record<string, unknown>) => void
  private onExit: (code: number | null) => void

  constructor(
    binPath: string,
    env: NodeJS.ProcessEnv,
    cwd: string,
    onNotify: (method: string, params: Record<string, unknown>) => void,
    onRequest: (id: number | string, method: string, params: Record<string, unknown>) => void,
    onExit: (code: number | null) => void,
    /** What follows the binary: the home skills' disables, then `app-server` (the warm key's args). */
    args: string[] = ['app-server']
  ) {
    this.onNotify = onNotify
    this.onRequest = onRequest
    this.onExit = onExit
    // Lowered like a claude thread's Bash calls (bashMarks.ts NICE_PRELUDE): the
    // app-server runs the thread's shell commands itself, with no hook to wrap
    // them, so the process is started at nice 10 (idle I/O too where ionice
    // exists) and every build it runs inherits that. nice and ionice exec
    // into codex, so the pid the host tracks is the app-server's own.
    // On Windows the app-server and whatever it runs share a Job Object (procTree.ts), ended when it exits.
    // Below the server (childPriority.ts), like every harness.
    this.proc = adoptTree(spawnLowered('harness')(binPath, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }))
    // stderr is read even when nobody wants it: an unread pipe stalls a
    // chatty child, and its tail is the only account of a boot that died.
    createInterface({ input: this.proc.stderr }).on('line', (line) => {
      const trimmed = line.trim()
      if (STDERR_NOISE.test(trimmed)) return
      this.stderrTail.push(trimmed)
      this.stderrBytes += trimmed.length
      while (this.stderrTail.length > STDERR_LINES || (this.stderrBytes > STDERR_BYTES && this.stderrTail.length > 1)) {
        this.stderrBytes -= this.stderrTail.shift()!.length
      }
    })
    createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let msg: RpcFrame
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      if (msg.id !== undefined && msg.method) {
        // server→client request (approvals)
        this.onRequest(msg.id, msg.method, msg.params ?? {})
      } else if (msg.id !== undefined) {
        const p = this.pending.get(msg.id)
        if (p) {
          this.pending.delete(msg.id)
          clearTimeout(p.timer)
          if (msg.error) p.reject(new Error(msg.error.message ?? 'app-server error'))
          else p.resolve(msg.result)
        }
      } else if (msg.method) {
        this.onNotify(msg.method, msg.params ?? {})
      }
    })
    this.proc.on('exit', (code) => this.settle(code))
    this.proc.on('error', () => this.settle(-1))
  }

  /** A warm app-server (codexWarm) was spawned with placeholder handlers; the thread that adopts it attaches its own. */
  attach(
    onNotify: (method: string, params: Record<string, unknown>) => void,
    onRequest: (id: number | string, method: string, params: Record<string, unknown>) => void,
    onExit: (code: number | null) => void
  ): void {
    this.onNotify = onNotify
    this.onRequest = onRequest
    this.onExit = onExit
  }

  /** The app-server's pid while it is up. */
  get pid(): number | null {
    return this.settled ? null : (this.proc.pid ?? null)
  }

  /** Whether the process is still up. */
  get alive(): boolean {
    return !this.settled
  }

  private settled = false

  /** The app-server process has exited (or never started). */
  get exited(): boolean {
    return this.settled
  }

  private settle(code: number | null): void {
    if (this.settled) return
    this.settled = true
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(new AppServerExit(code, this.stderrTail))
    }
    this.pending.clear()
    this.onExit(code)
  }

  request(method: string, params?: unknown, { timeoutMs = method === 'turn/start' ? 60_000 : 30_000 }: { timeoutMs?: number } = {}): Promise<unknown> {
    if (this.settled) return Promise.reject(new AppServerExit(null, this.stderrTail))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new AppServerTimeout(method, timeoutMs))
      }, timeoutMs)
      timer.unref?.()
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(error)
      }
    })
  }

  notify(method: string, params?: unknown): void {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }

  respond(id: number | string, result: unknown): void {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
  }

  respondError(id: number | string, code: number, message: string): void {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n')
  }

  kill(): void {
    this.proc.kill()
  }
}

const CODEX_CLIENT_INFO = { name: 'temp-code', title: 'temp-code', version: '0.1.0' }

/**
 * The warm app-server (drivers/warm.ts): spawned and initialized before a
 * thread needs it; everything per thread (cwd, model, the base URL that
 * carries the account scope, the MCP bridge) arrives with `thread/start`,
 * so any fresh thread of the same binary, env and cwd adopts it whole.
 */
export const codexWarm = new WarmPool<AppServerConn>({
  driver: 'codex',
  enabled: () => process.env.TEMP_CODE_WARM_HARNESS !== '0',
  // The guard's thread mark is per thread: a warm app-server carries its own warm id until a thread adopts it.
  rebind: [THREAD_MARK],
  spawn: async (id, spec, onExit) => {
    const conn = new AppServerConn(spec.command, { ...spec.env, [THREAD_MARK]: `warm:${id}` }, spec.cwd ?? process.cwd(), () => {}, () => {}, () => onExit(), spec.args)
    try {
      await conn.request('initialize', { clientInfo: CODEX_CLIENT_INFO })
    } catch (e) {
      conn.kill()
      throw e
    }
    return conn
  },
  kill: (conn) => conn.kill()
})

type Item = Record<string, unknown> & { type?: string; id?: string }

/** A web step's input by its action (0.177.1 `WebSearchAction`): a search's query, an opened page's url, a find's
 *  pattern in its page. The renderer says each ("Searched the web for …", "Opened …", "Found '…' in …"). */
export function webSearchInput(item: Item): Record<string, unknown> {
  const action = (item.action ?? null) as { type?: string; url?: string | null; pattern?: string | null; query?: string | null; queries?: string[] | null } | null
  if (action?.type === 'openPage' && action.url) return { url: action.url }
  if (action?.type === 'findInPage' && action.url) return { url: action.url, ...(action.pattern ? { pattern: action.pattern } : {}) }
  const query = action?.type === 'search' && action.query ? action.query : item.query
  return { query, ...(action?.type === 'search' && action.queries?.length ? { queries: action.queries } : {}) }
}

/** A generated picture's input: what the model asked for, as the image backend rewrote it, and where it was saved. */
function imageGenerationInput(item: Item): Record<string, unknown> {
  return {
    ...(typeof item.revisedPrompt === 'string' && item.revisedPrompt ? { prompt: item.revisedPrompt } : {}),
    ...(typeof item.savedPath === 'string' ? { path: item.savedPath } : {})
  }
}

/** The item types the driver draws, or carries elsewhere (a plan item's steps come as `turn/plan/updated`; collab
 *  calls never come, multi_agent is off). Any other type is written to the driver notes once per thread. */
export const CODEX_MAPPED_ITEMS = new Set([
  'userMessage', 'agentMessage', 'reasoning', 'imageView', 'contextCompaction', 'commandExecution', 'fileChange',
  'mcpToolCall', 'webSearch', 'sleep', 'imageGeneration', 'plan', 'collabAgentToolCall'
])

/** A goal's states short of done that the thread says (`ThreadGoalStatus`, 0.177.1). */
type GoalHeld = 'blocked' | 'usageLimited' | 'budgetLimited'
const GOAL_HELD = new Set<string>(['blocked', 'usageLimited', 'budgetLimited'])

/** The humanized face of an addon call — exactly what the Codex app
 *  shows: appContext's appName + actionName when the plugin provides
 *  them, else the plugin/server name and a de-snaked tool name. */
function mcpDisplay(item: Item): { app?: string; action?: string } {
  const ctx = (item.appContext ?? {}) as { appName?: string | null; actionName?: string | null }
  const plugin = typeof item.pluginId === 'string' ? item.pluginId.split('@')[0] : undefined
  const tool = String(item.tool ?? '')
  // codex_apps tools arrive as "linear.save_document" — first segment is
  // the app, the rest is the action.
  const dotted = tool.includes('.') ? tool.split('.') : null
  const app = ctx.appName ?? plugin ?? dotted?.[0] ?? String(item.server ?? '')
  const rawAction = ctx.actionName ?? (dotted ? dotted.slice(1).join('.') : tool)
  const action = rawAction.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
  return { app: app || undefined, action: action || undefined }
}

// The bridge's page tools take the renderer's own faces ("Previewed page",
// "Showed page"), not the generic "app / Html preview" connector face.
const APP_FACED_TOOLS = new Set(['update_plan', 'html_preview', 'html_render'])
const bridgeDisplay = (item: Item) =>
  item.server === 'app' && APP_FACED_TOOLS.has(String(item.tool)) ? undefined : (addonDisplay(item) ?? mcpDisplay(item))

/** The bridge's addon_call reads as the add-on it reached: "LifeOS  List tasks". */
const addonDisplay = (item: Item) => {
  const name = `${item.server}.${item.tool}`
  return addonCallOf(name, item.arguments) ? toolDisplay(name, item.arguments) : undefined
}

/** Bridged app tools keep their MCP "server.tool" name except the task
 *  list: the bridge's update_plan stands in for the native tool Codex no
 *  longer has, and the todo model matches it by bare name. */
function mcpName(item: Item): string {
  if (item.server === 'app' && item.tool === 'update_plan') return 'update_plan'
  return `${item.server}.${item.tool}`
}

/**
 * An MCP result with its image parts reduced to `[image]`, as the Claude
 * driver stores them: the model saw the bytes (html_preview's screenshot);
 * the transcript only needs to say one was there.
 */
export function withoutImageBytes(result: unknown): unknown {
  if (typeof result !== 'object' || result === null) return result
  const { content } = result as { content?: unknown }
  if (!Array.isArray(content)) return result
  return {
    ...(result as Record<string, unknown>),
    content: content.map((part) =>
      typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'image'
        ? { type: 'text', text: '[image]' }
        : part
    )
  }
}

/** A connector tool result saying "reauthenticate" carries the ids that
 *  name its fix: chatgpt.com/apps/<slug>/<connector_id>, the same page
 *  the Codex app opens. */
function connectorReauth(item: Item): { app: string; url: string } | undefined {
  const result = item.result as
    | { _meta?: { _codex_apps?: { connector_auth_failure?: Record<string, unknown> } } }
    | null
    | undefined
  const fail = result?._meta?._codex_apps?.connector_auth_failure
  if (!fail || fail.is_auth_failure !== true) return undefined
  const app = mcpDisplay(item).app ?? String(fail.connector_name ?? 'connector')
  const url =
    typeof fail.install_url === 'string'
      ? fail.install_url
      : `https://chatgpt.com/apps/${app.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/${String(fail.connector_id ?? '')}`
  return fail.connector_id || typeof fail.install_url === 'string' ? { app, url } : undefined
}

/**
 * The Meta Model API through Codex: a `model_providers.meta` block whose
 * base is the thread's scoped https port (codex keeps only the origin of an
 * https base, so the port is the scope) plus `/v1`, speaking the Responses
 * wire, with the key read from `TEMP_CODE_META_KEY` (a placeholder the
 * gateway replaces with the thread's key); the native window and reasoning
 * summaries as dev.meta.ai/docs/coding-agents prescribes. An OpenAI thread
 * keeps `chatgpt_base_url` and no provider block.
 */
export const META_CONTEXT_WINDOW = 1_048_576
/** How long, and how often, the first turn waits for `model/list` to name the thread's model, from the thread's start. */
export const MODEL_LIST_WAIT = { everyMs: 250, capMs: 10_000 }
/** The most the first turn waits for the MCP servers to settle, from the handle's start. */
export const MCP_GATE_MS = 20_000
/** The most it waits for the rest once the app's own server is up: Codex offers a later server's tools from its next request on, so one that never answers holds no first word. */
export const MCP_REST_MS = 1_000
/** A server's runtime state in `mcpServerStatus/list` that will not change before the first turn: one not started
 *  (a lazy server) included. Any other state, or none, is not known to be settled. */
const MCP_SETTLED = new Set(['connected', 'failed', 'cancelled', 'disabled', 'authenticationRequired', 'notStarted'])

/** Whether a `mcpServerStatus/list` answer says every server of the thread is known and settled (one whole page, each
 *  in a settled state), and the servers it names, for the Work fence. Anything else is not settled. */
export function mcpSettledOf(result: unknown): { settled: boolean; names: string[] } {
  const r = result as { data?: unknown; nextCursor?: unknown } | null
  const data = r?.data
  if (!Array.isArray(data)) return { settled: false, names: [] }
  const servers = data as { name?: unknown; runtimeStatus?: unknown }[]
  const names = servers.map((s) => String(s?.name ?? '')).filter(Boolean)
  return { settled: !r?.nextCursor && servers.every((s) => typeof s?.runtimeStatus === 'string' && MCP_SETTLED.has(s.runtimeStatus)), names }
}
/** The window Codex assumes for a model it has no metadata for: 272,000 × 0.95. */
export const FALLBACK_CONTEXT_WINDOW = 258_400

/**
 * The `model_context_window` a thread asks Codex for: its row's large window when the thread started with it on
 * (`context1m`, stamped at its start and kept through every resume). None otherwise, and none on a CLI below the
 * row (`largeWindowOf` reads only rows it runs): Codex keeps the model's own window.
 */
export function largeWindowConfig(session: { model: string; context1m?: boolean }): { model_context_window: number } | null {
  const window = session.context1m ? largeWindowOf('codex', session.model) : null
  return window ? { model_context_window: window } : null
}

/** The model ids a `model/list` answer names, or null when it names none (no list at all says nothing). */
export function listedModelIds(result: unknown): string[] | null {
  const data = (result as { data?: unknown } | null)?.data
  if (!Array.isArray(data) || data.length === 0) return null
  return (data as Record<string, unknown>[]).map((m) => (typeof m.model === 'string' ? m.model : typeof m.id === 'string' ? m.id : '')).filter(Boolean)
}

/** What a model takes as input by its `model/list` row (`inputModalities`: text, image, audio); null when no row names it. */
export function modelInputsOf(result: unknown, model: string): string[] | null {
  const data = (result as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return null
  const row = (data as Record<string, unknown>[]).find((m) => m.model === model || m.id === model)
  return row && Array.isArray(row.inputModalities) ? row.inputModalities.filter((x): x is string => typeof x === 'string') : null
}

/**
 * The window Codex gives a model by its own catalog cache (`models_cache.json` in the home: `context_window` times
 * `effective_context_window_percent`), or null when the cache does not list it. A listed 272k model reports 258,400,
 * the same figure as the fallback, and is no fallback.
 */
export function listedContextWindow(home: string, model: string): number | null {
  try {
    const cache = JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8')) as { models?: Record<string, unknown>[] }
    const row = cache.models?.find((m) => m.slug === model)
    const window = typeof row?.context_window === 'number' ? row.context_window : null
    if (window === null) return null
    const percent = typeof row?.effective_context_window_percent === 'number' ? row.effective_context_window_percent : 95
    return Math.round((window * percent) / 100)
  } catch {
    return null
  }
}

/** The files Codex sends as `localImage`: what the model reads as a picture. Anything else rides as a path. */
const VISION_EXT = /\.(png|jpe?g|gif|webp)$/i
const VISION_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp'])
/** The sound files Codex takes as `localAudio` ("unsupported audio format; use wav, mp3, m4a, webm, or ogg"). */
const AUDIO_EXT = /\.(wav|mp3|m4a|webm|ogg)$/i

/**
 * How each attachment reaches the model: a picture as `localImage`, a sound as `localAudio` when the model lists
 * audio input, everything else as a path line in the text. Codex checks neither against the model, so the driver does.
 */
export function codexInputs(attachments: readonly Attachment[], inputs: readonly string[] | null): { native: Record<string, unknown>[]; paths: string[] } {
  const native: Record<string, unknown>[] = []
  const paths: string[] = []
  const audio = inputs?.includes('audio') ?? false
  for (const a of attachments) {
    const mime = a.mime?.toLowerCase()
    if (a.kind === 'image' && (mime ? VISION_MIME.has(mime) : VISION_EXT.test(a.path))) native.push({ type: 'localImage', path: a.path })
    else if (audio && (a.kind === 'audio' || mime?.startsWith('audio/')) && AUDIO_EXT.test(a.path)) native.push({ type: 'localAudio', path: a.path })
    else paths.push(a.path)
  }
  return { native, paths }
}

/** One rate-limit bucket of a Codex snapshot (`RateLimitSnapshot`, 0.177.1). */
type CodexBucket = {
  limitId?: string | null
  limitName?: string | null
  normalModelSlug?: string | null
  primary?: { usedPercent?: number; windowDurationMins?: number | null; resetsAt?: number | null } | null
  secondary?: { usedPercent?: number; windowDurationMins?: number | null; resetsAt?: number | null } | null
}

/**
 * The buckets a snapshot carries, each with its `limitId`: an update's one (`{rateLimits}`), or a read's whole map
 * (`rateLimitsByLimitId`, else its single `rateLimits`). The account's own bucket (`codex`, or none named) comes last,
 * so a reader that files every bucket on the account's bars ends on the account's.
 */
export function codexBuckets(snapshot: unknown): CodexBucket[] {
  const s = (snapshot ?? {}) as { rateLimits?: CodexBucket | null; rateLimitsByLimitId?: Record<string, CodexBucket | null> | null }
  const all = s.rateLimitsByLimitId && typeof s.rateLimitsByLimitId === 'object'
    ? Object.entries(s.rateLimitsByLimitId).flatMap(([id, b]) => (b ? [{ ...b, limitId: b.limitId ?? id }] : []))
    : s.rateLimits ? [s.rateLimits] : []
  const own = (b: CodexBucket): boolean => !b.limitId || b.limitId === 'codex'
  return [...all.filter((b) => !own(b)), ...all.filter(own)]
}

/**
 * Whether Codex's own usage read (`account/rateLimits/read`) describes the account a thread is routed to. A
 * thread's route reaches its sampling calls alone; the read goes out under the sign-in the process holds. Where
 * Docket gave the process its sign-in (`routed`), that is the thread's route. Where the computer has its own, it
 * is that account, whatever the thread was routed to: on 2026-12-18 the box's Codex was signed in to an account
 * whose week was spent, and every thread's boot filed that week, with its reset, on the other account the thread
 * was routed to. Routing then saw no room there for a minute at a time, and threads stopped on a limit no
 * provider had named. A thread with no route (`thread` null) spends from that very sign-in, so its read is filed,
 * under the pin, as ever. An own sign-in not yet known (`own` null) files nothing: the gateway's own poll reads
 * each account by name.
 */
export function ownReadIsOf(thread: string | null, routed: boolean, own: string | null): boolean {
  if (routed || !thread) return true
  return !!own && thread.toLowerCase() === own.toLowerCase()
}

/** A window's length in minutes as a limit's name: a week's is `weekly`, five hours' `5h`. */
const windowOfMinutes = (mins: number | null | undefined): LimitWindow | null =>
  !mins ? null : mins >= 7 * 24 * 60 ? 'weekly' : mins <= 24 * 60 ? '5h' : null

/** Codex's typed error reasons said in plain words; a usage stop is worked out from the snapshot instead. */
const ERROR_WORDS: Record<string, string> = {
  apiKeySpendLimitExceeded: 'The API key reached its spend limit.',
  projectSpendLimitExceeded: 'The OpenAI project reached its spend limit.',
  organizationSpendLimitExceeded: 'The OpenAI organization reached its spend limit.',
  bioPolicy: 'OpenAI stopped this turn under its biology safety policy.'
}
const SPEND_LIMITS = new Set(['apiKeySpendLimitExceeded', 'projectSpendLimitExceeded', 'organizationSpendLimitExceeded'])

/**
 * A Codex error as its row says it: the typed reason (`codexErrorInfo`) read first, then the newest snapshot of each
 * bucket for which window is spent and when it lifts, the message's text only when neither says. A usage stop on the
 * model's own bucket names the model; on the account's, its window by length (10,080 minutes is the week).
 */
export function codexErrorOf(
  error: { message: string; codexErrorInfo?: unknown },
  buckets: ReadonlyMap<string, CodexBucket>,
  model: string
): { message: string; limit?: { window: LimitWindow; resetsAt?: number } } {
  const info = typeof error.codexErrorInfo === 'string' ? error.codexErrorInfo : null
  if (info && SPEND_LIMITS.has(info)) return { message: ERROR_WORDS[info], limit: { window: 'credits' } }
  if (info === 'bioPolicy') return { message: ERROR_WORDS[info] }
  if (info === 'usageLimitExceeded') {
    const spent = (b: CodexBucket | undefined) => [b?.primary, b?.secondary].find((w) => w && (w.usedPercent ?? 0) >= 100)
    const reset = (w: { resetsAt?: number | null } | undefined) => (typeof w?.resetsAt === 'number' ? { resetsAt: w.resetsAt < 1e12 ? w.resetsAt * 1000 : w.resetsAt } : {})
    const own = [...buckets.values()].find((b) => b.normalModelSlug === model && spent(b))
    if (own) return { message: error.message, limit: { window: { model: own.limitName ?? model }, ...reset(spent(own) ?? undefined) } }
    const account = buckets.get('codex')
    const w = spent(account)
    const window = windowOfMinutes(w?.windowDurationMins)
    if (w && window) return { message: error.message, limit: { window, ...reset(w) } }
  }
  return { message: error.message, ...limitField('codex', error.message) }
}

export function metaCodexConfig(session: { provider: ProviderId; model: string }, endpoint: string | null): Record<string, unknown> {
  if (!isMetaModel(session.provider, session.model)) return endpoint ? { chatgpt_base_url: endpoint } : {}
  return {
    model_provider: 'meta',
    model_providers: {
      meta: {
        name: 'Meta Model API',
        base_url: `${endpoint ?? 'https://api.meta.ai'}/v1`,
        wire_api: 'responses',
        env_key: 'TEMP_CODE_META_KEY'
      }
    },
    model_context_window: META_CONTEXT_WINDOW,
    model_supports_reasoning_summaries: true,
    model_reasoning_summary: 'auto'
  }
}

/** The placeholder the provider block's `env_key` names; the gateway swaps the real key in. */
export function metaCodexEnv(session: { provider: ProviderId; model: string }): Record<string, string> {
  return isMetaModel(session.provider, session.model) ? { TEMP_CODE_META_KEY: 'routed' } : {}
}

export const codexDriver: HarnessDriver = {
  id: 'codex',
  liveTune: true,

  async start(ctx: DriverCtx): Promise<DriverHandle> {
    const { session, emit } = ctx
    // The account this process spends from once its base URL is resolved;
    // its rate-limit snapshots describe that account (the pin when unscoped).
    let account: string | null = null

    const binPath = await resolveBinary('codex')
    if (!binPath) throw new Error('codex CLI not found — install it and log in (`codex login`)')
    // The thread's mark for the host's process guard (processGuard.ts): every
    // shell the app-server runs inherits it, so its orphans are the thread's.
    // A Work thread runs under its own home (the fence above), or not at all.
    // A marked code thread runs inside the same fence (fencedSession, docs/agents/workspace-links.md).
    const work = fencedSession(session)
    // A review seat (reviews/engine.ts) runs under the same clean home as a Work thread: none of his config or servers.
    const seat = isReviewSeat(session.id)
    const workRefusal = work || seat ? codexWorkRefusal() : null
    if (workRefusal) throw new Error(workRefusal)
    // A seat's home is its own (0700): Codex keeps a thread's params, its app header among them, in the home's session logs.
    const workHome = seat ? reviewSeatCodexHome(session.id) : work ? codexWorkHome()! : null
    // A fenced model-test attempt runs inside its own fence (modelTests/fence.ts): no credential in its env, no plugin,
    // app or hook of his, none of his servers, never a warm process. One with the fence off is a thread like any other.
    const trial = isFenced(session.id)
    // A model-test attempt runs under a Codex home of its own (modelTests/codexHome.ts): no config, server, plugin,
    // skill or AGENTS.md of his, signed in through the gateway; nothing of his ~/.codex is read to decide what loads.
    const trialHome = trial ? trialCodexHome(session.id) : null
    // His own servers a job's thread is handed (openServers.ts), from his config.toml into the thread's own config:
    // none for a narrowed thread, a fenced job, a reviewer or a model-test attempt, and never under the bridge's name.
    const own: Record<string, Record<string, unknown>> =
      work && !seat && !trial ? Object.fromEntries(Object.entries(openServersFor('codex', session, harnessDeniedOf(session.id)) ?? {}).filter(([name]) => name !== 'app')) : {}
    /** The names in fact handed over: one codex refused at the start leaves this, so its later appearance is a stranger's. */
    const handedNames = new Set(Object.keys(own))
    /** Whether an MCP server Codex names is one this Work thread was handed. */
    const handed = (name: string): boolean => name === 'app' || handedNames.has(name)
    const env: NodeJS.ProcessEnv = { ...harnessEnvFor(session.id, await harnessEnv()), [THREAD_MARK]: session.id, ...metaCodexEnv(session), ...(workHome ? { CODEX_HOME: workHome } : {}), ...(trialHome ? { CODEX_HOME: trialHome.home } : {}) }
    // A whole-disk find by name is answered from the host's index (findIndex.ts), never in a review seat or a fence.
    if (!seat && !trial) Object.assign(env, findEnv(env))
    // Another variable would move the thread's databases out of the Work home, back beside the person's.
    if (workHome || trialHome) delete env.CODEX_SQLITE_HOME
    // No sign-in file on this computer: the process is pointed at the gateway and signed in in memory (codexSignIn.ts).
    // A Meta row brings its own provider block and key.
    const routedSignIn = !isMetaModel(session.provider, session.model) && (trialHome ? !trialHome.signInFile : !codexSignInFile())

    const computerImages = codexComputerImages()
    let pictureSeq = 0
    const pictureCalls = new Set<string>()
    /** The files of each patch on its way: the ask for one names only the call. */
    const patchFiles = new Map<string, string[]>()
    /** Codex asks at full access here, so an edit can be refused (plainFolder.ts); see thread/start. */
    let askedHere = false
    let currentTurnId: string | null = null
    /** A turn/start the app-server has not yet named with turn/started, and his interrupt owed to that turn alone. */
    let startPending = false
    let interruptOwed = false
    /** His Stop, with no send of his since: a turn Codex then starts by itself is ended at once, never said as running. */
    let stoppedByHim = false
    /** A turn Codex started by itself after his Stop and was told to end: its end is no turn of the thread's. */
    let mutedTurn: string | null = null
    /** A compaction asked (thread/compact/start): its turn is the app's, not one Codex started by itself. */
    let compactPending = false
    /** Background exec sessions the model left running between turns, by process id (a command it polls later). */
    const execSessions = new Set<string>()
    /** Item types and notices this driver does not map, each written once to the driver notes (stalls.log). */
    const noted = new Set<string>()
    const noteOnce = (line: string): void => {
      if (noted.has(line)) return
      noted.add(line)
      recordDriverNote(`[codex] ${session.id}: ${line}`)
    }
    const noteUnmapped = (what: string): void => noteOnce(`unmapped ${what}`)
    /** The newest snapshot of each rate-limit bucket by its limitId (the account's own is `codex`), for a stop's window. */
    const buckets = new Map<string, CodexBucket>()
    /** A usage snapshot, a bucket at a time with its limitId, filed under the account that answered the thread's
     *  newest request (a failover moves it off the spawn's). */
    const observeSnapshot = (snapshot: unknown): void => {
      const at = ctx.accountOf?.() ?? account
      for (const bucket of codexBuckets(snapshot)) {
        buckets.set(bucket.limitId ?? 'codex', bucket)
        observeCodexSnapshot({ rateLimits: bucket }, at)
      }
    }
    const stopOf = (error: { message: string; codexErrorInfo?: unknown }) => codexErrorOf(error, buckets, session.model)
    /** When the running turn started: a Stop on Windows ends what the app-server started since (procTree.stopTurnTrees). */
    let turnStartedAt = 0
    /** Steers sent and not yet echoed, id → how the model gets it: into the
     *  running turn (turn/steer) or as a turn of its own (turn/start). The
     *  `userMessage` item carrying the id as its clientId is the read. */
    const steers = new Map<string, 'in-turn' | 'next-turn'>()

    /** Whether this turn's codex retries were logged already. */

    let retryLogged = false
    // MCP servers (plugins included) take seconds to mount their tools;
    // a turn that starts first snapshots an empty registry. The first
    // send waits for startup to settle (bounded), so /linear-style
    // plugins are callable from message one.
    const mcpStarting = new Set<string>()
    const mcpStartedAt = new Map<string, number>()
    const mcpServers = new Map<string, number>()
    let mcpGateEndedAt: number | undefined
    let mcpGateTimedOut = false
    /** A Work thread's app-server named an MCP server that is not the app's: no message is sent to it again. */
    let fenceBroken: string | null = null
    let mcpSettled: (() => void) | null = null
    let mcpGrace: ReturnType<typeof setTimeout> | null = null
    /** A Work thread's app-server mounted a server that is not the app's: it goes before a turn can list its tools. */
    const breakFence = (name: string): void => {
      if (fenceBroken) return
      fenceBroken = name
      emit({ type: 'error', message: `Work fence: Codex started an MCP server that is not this app's ("${name}"). The thread's harness was stopped; nothing ran with it.` })
      setStatus('error')
      conn.kill()
      mcpSettled?.()
      mcpSettled = null
    }
    // Codex runs a turn on fallback metadata (a 258,400 window, every tool
    // inline) for a model its `model/list` does not name yet: one Mac
    // thread's first request was 309k tokens and compacted after every
    // request (docs/agents/prompt-overhead.md). The first send also waits
    // for the list to name the thread's model, asked every 250 ms for 10 s.
    // The list is asked once the thread is up on its account (after thread/start or resume), not at the first send,
    // and that one wait is the connection's: every later send of this handle reuses it. Each ask carries the time
    // left, so a list that never answers cannot hold the turn past the bound.
    let modelListed: boolean | null = null
    /** The thread's model's inputs by model/list (`audio` lets a sound go as localAudio); null until it is named. */
    let modelInputs: string[] | null = null
    let fallbackLogged = false
    let modelGate: Promise<void> | null = null
    const waitForModel = async (): Promise<void> => {
      const deadline = Date.now() + MODEL_LIST_WAIT.capMs
      for (;;) {
        let ids: string[] | null
        let listed: unknown = null
        try {
          listed = await conn.request('model/list', {}, { timeoutMs: Math.max(1, deadline - Date.now()) })
          ids = listedModelIds(listed)
        } catch (err) {
          // An ask that ran out the time left is the bound reached; any other failure says nothing, as no list.
          if (!(err instanceof AppServerTimeout)) return
          ids = []
        }
        if (ids === null) return
        if (ids.includes(session.model)) {
          modelListed = true
          modelInputs = modelInputsOf(listed, session.model)
          return
        }
        if (Date.now() >= deadline || disposed || conn.exited) {
          modelListed = false
          recordDriverNote(`[codex] ${session.id}: ${session.model} not in model/list after ${MODEL_LIST_WAIT.capMs / 1000}s: first turn may run on fallback metadata`)
          return
        }
        await new Promise((r) => setTimeout(r, MODEL_LIST_WAIT.everyMs))
      }
    }
    /** A compaction in flight: the context it held before, for the done event's preTokens. */
    let compactionFrom: number | null = null
    let compactionPending = false
    const mcpBailAt = performance.now() + MCP_GATE_MS
    let firstTurnGate: Promise<void> | null = new Promise((resolve) => {
      const bail = setTimeout(() => {
        mcpGateEndedAt ??= performance.now()
        mcpGateTimedOut = true
        resolve()
      }, MCP_GATE_MS)
      mcpSettled = () => {
        mcpGateEndedAt ??= performance.now()
        clearTimeout(bail)
        if (mcpGrace) clearTimeout(mcpGrace)
        resolve()
      }
    })
    let planUpdateSeq = 0
    // Mirrors the harness's current goal (thread goals, probed live on
    // codex-cli 0.147.0 — scripts/probe-goal-codex.ts) so notifications can
    // be classified set-vs-updated and no-change updates dropped. Seeded
    // from the folded log: codex re-announces the goal on thread resume,
    // and an unseeded mirror would log that echo as a fresh set.
    let lastGoal: { condition: string; status: string } | null = session.goal
      ? { condition: session.goal.condition, status: 'active' }
      : null
    let lastUsageEmit = 0
    let lastUsage: { inputTokens?: number; outputTokens?: number } = {}
    let contextTokens = 0
    let contextWindow = 0
    const wantedWindow = largeWindowConfig(session)
    let shortWindowLogged = false
    let disposed = false
    const setStatus = (status: SessionStatus): void => emit({ type: 'status', status })
    /** The row as it is now: effort and speed are read at each turn (codexDriver.liveTune). */
    const tuneNow = (): SessionMeta => ctx.meta?.() ?? session
    // A Meta row lists no speed tiers, so no service_tier ever reaches Meta.
    const tierOf = (tune: { fast?: boolean; ultrafast?: boolean }): string | null =>
      isMetaModel(session.provider, session.model) ? null : serviceTierFor(tune, session.model)
    /** The service tier the thread holds: its start's, then the last turn/start's. */
    let tierSent: string | null = null

    const itemStarted = (item: Item): void => {
      switch (item.type) {
        case 'userMessage': {
          const how = typeof item.clientId === 'string' ? steers.get(item.clientId) : undefined
          if (how) {
            steers.delete(item.clientId as string)
            emit({ type: 'steer', steerId: item.clientId as string, state: 'received', how })
          }
          break
        }
        // GPT reasoning often has no visible summary; announcing the item
        // with an empty streaming delta shows a live "Thinking" shimmer that
        // the renderer drops once the item completes still empty.
        case 'reasoning':
          emit({ type: 'thinking', text: '', delta: true, msgId: String(item.id), blockIndex: 0 })
          break
        case 'imageView':
          emit({ type: 'tool-call', callId: String(item.id), name: 'view_image', input: { path: item.path } })
          break
        case 'contextCompaction':
          compactionFrom = contextTokens || null
          compactionPending = false
          emit({ type: 'compaction', phase: 'start', trigger: 'auto' })
          break
        case 'commandExecution':
          emit({
            type: 'tool-call',
            callId: String(item.id),
            name: 'shell',
            input: { command: item.command, cwd: item.cwd },
            display: toolDisplay('Bash', { command: item.command })
          })
          break
        case 'fileChange':
          patchFiles.set(String(item.id), changedPaths(item.changes))
          emit({
            type: 'tool-call',
            callId: String(item.id),
            name: 'apply_patch',
            input: item.changes
          })
          break
        case 'mcpToolCall':
          emit({
            type: 'tool-call',
            callId: String(item.id),
            name: mcpName(item),
            input: item.arguments,
            display: bridgeDisplay(item)
          })
          break
        case 'webSearch':
          emit({ type: 'tool-call', callId: String(item.id), name: 'web_search', input: webSearchInput(item) })
          break
        // The model's own wait (the `clock.sleep` tool): the thread waits by design, said with its length.
        case 'sleep':
          emit({ type: 'phase', phase: 'sleeping', ...(typeof item.durationMs === 'number' ? { sleepMs: item.durationMs } : {}) })
          break
        case 'imageGeneration':
          emit({ type: 'tool-call', callId: String(item.id), name: 'image_generation', input: imageGenerationInput(item) })
          break
      }
    }

    const itemCompleted = (item: Item): void => {
      switch (item.type) {
        case 'agentMessage':
          emit({
            type: 'assistant-text',
            text: String(item.text ?? ''),
            delta: false,
            msgId: String(item.id),
            blockIndex: 0
          })
          break
        case 'reasoning': {
          // Always emit the final — an empty one settles the streaming block
          // started above so the renderer can retire it.
          // The summary's parts as they streamed: a blank line between each (summaryPartAdded below).
          const text =
            typeof item.text === 'string'
              ? item.text
              : Array.isArray(item.summary)
                ? item.summary.join('\n\n')
                : ''
          emit({ type: 'thinking', text, delta: false, msgId: String(item.id), blockIndex: 0 })
          break
        }
        case 'imageView':
          emit({ type: 'tool-result', callId: String(item.id), output: '[image]', isError: false })
          break
        case 'contextCompaction':
          // Done once the next token reading says what the window holds now (postTokens).
          compactionPending = true
          break
        case 'commandExecution':
          emit({
            type: 'tool-result',
            callId: String(item.id),
            output: String(item.aggregatedOutput ?? ''),
            isError: item.exitCode !== 0 && item.exitCode !== null && item.exitCode !== undefined
          })
          // A call that returned with its process still up (no exit code) left an exec session the model polls later
          // (`write_stdin`); a later call on the same process that ends with a code closes it.
          if (typeof item.processId === 'string' && item.processId) {
            if (item.exitCode === null || item.exitCode === undefined) execSessions.add(item.processId)
            else execSessions.delete(item.processId)
          }
          break
        case 'fileChange':
          patchFiles.delete(String(item.id))
          emit({
            type: 'tool-result',
            callId: String(item.id),
            output: JSON.stringify(item.changes ?? item.status, null, 2),
            isError: item.status === 'failed'
          })
          break
        case 'mcpToolCall':
          // The final item carries the settled appContext — refresh the
          // call's face before the result lands (same callId replaces).
          emit({
            type: 'tool-call',
            callId: String(item.id),
            name: mcpName(item),
            input: item.arguments,
            display: bridgeDisplay(item)
          })
          emit({
            type: 'tool-result',
            callId: String(item.id),
            reauth: connectorReauth(item),
            output: JSON.stringify(withoutImageBytes(item.result ?? null), null, 2),
            isError: item.status === 'failed'
          })
          if (computerImages === 'steer' && currentTurnId && item.server === 'app' &&
              String(item.tool).startsWith('computer_') && !pictureCalls.has(String(item.id))) {
            pictureCalls.add(String(item.id))
            const content = (item.result as { content?: { type?: string; text?: string }[] } | null)?.content
            const paths = (content ?? []).filter((p) => p.type === 'text')
              .flatMap((p) => (p.text ?? '').split('\n'))
              .map(parseShotLine).filter((s) => s !== null).slice(0, MAX_IMAGE_PARTS).map((s) => s.path)
            if (paths.length) void conn.request('turn/steer', {
              threadId, expectedTurnId: currentTurnId,
              input: [{ type: 'text', text: COMPUTER_PICTURES_TEXT }, ...paths.map((path) => ({ type: 'localImage', path }))],
              clientUserMessageId: `tcimg_${++pictureSeq}`
            }).catch(() => {})
          }
          break
        case 'webSearch':
          // The final item carries the settled action (an open page's url, a find's pattern).
          emit({ type: 'tool-call', callId: String(item.id), name: 'web_search', input: webSearchInput(item) })
          emit({
            type: 'tool-result',
            callId: String(item.id),
            output: JSON.stringify(item.results ?? [], null, 2),
            isError: false
          })
          break
        case 'sleep':
          emit({ type: 'phase', phase: null })
          break
        case 'imageGeneration': {
          const failure = item.failure as { message?: unknown } | string | null | undefined
          const failed = failure != null || item.status === 'failed'
          emit({ type: 'tool-call', callId: String(item.id), name: 'image_generation', input: imageGenerationInput(item) })
          emit({
            type: 'tool-result',
            callId: String(item.id),
            output: failed
              ? (typeof failure === 'string' ? failure : typeof failure?.message === 'string' ? failure.message : 'image generation failed')
              : typeof item.savedPath === 'string' ? item.savedPath : '[image]',
            isError: failed
          })
          break
        }
      }
    }

    const goalUpdated = (params: Record<string, unknown>): void => {
      const goal = params.goal as { objective?: string; status?: string } | undefined
      if (!goal || typeof goal.objective !== 'string') return
      const status = String(goal.status ?? 'active')
      // turnId is non-null exactly when the model set/updated the goal
      // itself (its create_goal/update_goal tools, mid-turn).
      const byModel = params.turnId != null || undefined
      if (status === 'complete') {
        // Met transitions a live goal; 'complete' with none known is the
        // resume echo of a goal that already ended — the log has its met.
        if (!lastGoal) return
        emit({ type: 'goal', phase: 'met', condition: goal.objective, byModel })
        lastGoal = null
        return
      }
      // ThreadGoal also carries usage counters and pacing states (paused,
      // blocked, …); only an objective change is a row. The mirror still
      // tracks status so 'complete' above stays a real transition.
      const changed = goal.objective !== lastGoal?.condition
      if (changed)
        emit({ type: 'goal', phase: lastGoal ? 'updated' : 'set', condition: goal.objective, byModel })
      // A goal held short of done (blocked, out of usage, out of budget) is said once as it moves there.
      else if (GOAL_HELD.has(status) && status !== lastGoal?.status)
        emit({ type: 'goal', phase: 'updated', condition: goal.objective, held: status as GoalHeld, byModel })
      lastGoal = { condition: goal.objective, status }
    }

    let retrying = false
    const onNotify = (method: string, params: Record<string, unknown>): void => {
      ctx.mark?.('first-message')
      // Anything after a retry notice but the next one: the retry is over.
      if (retrying && method !== 'error') {
        retrying = false
        emit({ type: 'phase', phase: null })
      }
      switch (method) {
        case 'thread/goal/updated':
          goalUpdated(params)
          break
        case 'thread/goal/cleared':
          if (lastGoal) emit({ type: 'goal', phase: 'cleared', condition: lastGoal.condition })
          lastGoal = null
          break
        case 'mcpServer/startupStatus/updated': {
          const name = String(params.name ?? '')
          // The Work fence, checked on what codex did, not on what it was told: a Work thread mounts the app's bridge
          // and the servers Docket handed it. A server of any other name means its home was changed between the app's
          // rewrite and codex's read of it. The process goes before a turn can list that server's tools.
          if (work && name && !handed(name)) {
            breakFence(name)
            break
          }
          if (params.status === 'starting') {
            mcpStarting.add(name)
            if (firstTurnGate && name && !mcpStartedAt.has(name)) mcpStartedAt.set(name, performance.now())
          } else {
            mcpStarting.delete(name)
            const at = firstTurnGate ? mcpStartedAt.get(name) : undefined
            if (at !== undefined && !mcpServers.has(name)) mcpServers.set(name, performance.now() - at)
          }
          if (name === 'app' && params.status !== 'starting' && mcpSettled) {
            setTimeout(() => {
              mcpSettled?.()
              mcpSettled = null
            }, MCP_REST_MS).unref()
          }
          // Every server reached a terminal state — release the gate.
          if (mcpStarting.size === 0 && mcpSettled && !mcpGrace) {
            // Grace beat: statuses arrive one by one at boot; releasing on
            // the first terminal event would race servers not yet announced.
            // The app-server's settled list (below) ends it sooner where it answers.
            mcpGrace = setTimeout(() => {
              mcpSettled?.()
              mcpSettled = null
            }, 500)
          }
          break
        }
        case 'turn/started': {
          // A turn no send of the app's started (a goal's next step, a persistent run going on by itself): Codex's own.
          const own = !startPending && !currentTurnId && !compactPending
          compactPending = false
          pictureCalls.clear()
          currentTurnId = String((params.turn as Item)?.id ?? '')
          turnStartedAt = Date.now()
          ctx.mark?.('init')
          startPending = false
          // His Pause or Stop came after the start went out and before this id: the interrupt is this turn's.
          if (interruptOwed) {
            interruptOwed = false
            void conn.request('turn/interrupt', { threadId, turnId: currentTurnId }).catch(() => setStatus('idle'))
          } else if (own && stoppedByHim) {
            // After his Stop nothing goes on by itself: the turn ends at once and its end is no turn of the thread's.
            mutedTurn = currentTurnId
            void conn.request('turn/interrupt', { threadId, turnId: currentTurnId }).catch(() => undefined)
          } else if (own) {
            // Running, so the idle sweep never puts the harness down under it and the row says it works.
            setStatus('running')
          }
          break
        }
        case 'item/started':
        case 'item/completed': {
          ctx.mark?.('first-content')
          const item = (params.item ?? {}) as Item
          if (!CODEX_MAPPED_ITEMS.has(String(item.type))) noteUnmapped(`item ${String(item.type)}`)
          // A message the model sends while it works on (persistent mode's `send_message_to_user_async`) is an
          // agentMessage with `delivery: "async"`, its text whole at its start and no deltas (the live turn of
          // 2026-12-11, fixtures/codex/turn-astra-persistent-0177.jsonl): an assistant row like any other. Another
          // delivery, or questions on a message, has not been seen and is written down.
          else if (item.type === 'agentMessage' && ((item.delivery != null && item.delivery !== 'async') || (Array.isArray(item.questions) && item.questions.length)))
            noteUnmapped(`agentMessage delivery=${String(item.delivery)} questions=${Array.isArray(item.questions) ? item.questions.length : 0}`)
          if (method === 'item/started') itemStarted(item)
          else itemCompleted(item)
          break
        }
        case 'item/agentMessage/delta':
          ctx.mark?.('first-content')
          emit({
            type: 'assistant-text',
            text: String(params.delta ?? ''),
            delta: true,
            msgId: String(params.itemId),
            blockIndex: 0
          })
          break
        case 'item/commandExecution/outputDelta':
          // A running command's output as it prints: no transcript row, the host keeps the end of it for a reader (runOutput.ts).
          if (typeof params.itemId === 'string' && typeof params.delta === 'string' && params.delta) ctx.observeRun?.({ callId: params.itemId, output: params.delta })
          break
        // The summary streams; the raw reasoning (`textDelta`) is not drawn, as the final item carries the summary
        // alone and a streamed raw text would be replaced by it.
        case 'item/reasoning/summaryTextDelta':
          emit({
            type: 'thinking',
            text: String(params.delta ?? ''),
            delta: true,
            msgId: String(params.itemId),
            blockIndex: 0
          })
          break
        case 'item/reasoning/summaryPartAdded':
          // A new part after the first: a blank line, as the final item joins them.
          if (typeof params.summaryIndex === 'number' && params.summaryIndex > 0)
            emit({ type: 'thinking', text: '\n\n', delta: true, msgId: String(params.itemId), blockIndex: 0 })
          break
        case 'item/fileChange/patchUpdated': {
          // A growing patch streams per update (M23) — ride the existing
          // partial tool-call path so cards render files as they appear.
          const item = (params.item ?? params) as Item
          if (item?.id !== undefined) {
            emit({
              type: 'tool-call',
              callId: String(item.id),
              name: 'apply_patch',
              input: item.changes ?? (params.changes as unknown),
              partial: true
            })
          }
          break
        }
        case 'turn/plan/updated': {
          // Codex's native task list (update_plan) arrives as its own
          // notification, not an item — surface it as an update_plan
          // tool call so the todo model and the implementation board see
          // it. Statuses normalize (inProgress → in_progress).
          const plan = (params.plan as { step?: string; status?: string }[] | undefined) ?? []
          const callId = `plan-${String(params.turnId ?? 'turn')}-${planUpdateSeq++}`
          emit({
            type: 'tool-call',
            callId,
            name: 'update_plan',
            input: {
              plan: plan.map((p) => ({
                step: p.step,
                status: p.status === 'inProgress' ? 'in_progress' : p.status
              }))
            }
          })
          emit({ type: 'tool-result', callId, output: 'task list updated', isError: false })
          break
        }
        case 'thread/tokenUsage/updated': {
          const tu = params.tokenUsage as
            | {
                total?: Record<string, number>
                last?: Record<string, number>
                modelContextWindow?: number
              }
            | undefined
          if (tu?.total)
            lastUsage = { inputTokens: tu.total.inputTokens, outputTokens: tu.total.outputTokens }
          // A listed model whose turn still runs on the fallback window: said once per handle.
          // A model whose own listing gives it this very window (a 272k model's 258,400) is on its own metadata.
          if (tu?.modelContextWindow === FALLBACK_CONTEXT_WINDOW && modelListed === true && !fallbackLogged) {
            fallbackLogged = true
            if (listedContextWindow(workHome ?? personCodexHome(), session.model) !== FALLBACK_CONTEXT_WINDOW)
              recordDriverNote(`[codex] ${session.id}: first turn on fallback model metadata (window ${FALLBACK_CONTEXT_WINDOW})`)
          }
          // A thread that asked for the large window and runs on less: said once per handle.
          if (wantedWindow && tu?.modelContextWindow && tu.modelContextWindow < wantedWindow.model_context_window * 0.9 && !shortWindowLogged) {
            shortWindowLogged = true
            recordDriverNote(`[codex] ${session.id}: asked for a ${wantedWindow.model_context_window} window, Codex reports ${tu.modelContextWindow}`)
          }
          // The first reading after a compaction is what it left.
          if (compactionPending && tu?.last?.totalTokens !== undefined) {
            compactionPending = false
            emit({ type: 'compaction', phase: 'done', trigger: 'auto', ...(compactionFrom !== null ? { preTokens: compactionFrom } : {}), postTokens: tu.last.totalTokens })
            compactionFrom = null
          }
          // The last turn's total ≈ what the context currently holds.
          if (tu?.last?.totalTokens !== undefined && tu.last.totalTokens !== contextTokens) {
            contextTokens = tu.last.totalTokens
            if (tu?.modelContextWindow) contextWindow = tu.modelContextWindow
            // Live meter: forwarded as it moves so every thread's ring is
            // current mid-turn, not just after a settle.
            if (contextTokens > 0)
              emit({
                type: 'context',
                tokens: contextTokens,
                ...(contextWindow ? { window: contextWindow } : {})
              })
          } else if (tu?.modelContextWindow) contextWindow = tu.modelContextWindow
          // Cumulative snapshots for per-task token deltas (M25) —
          // throttled so the log doesn't grow with every chunk.
          if (tu?.total && Date.now() - lastUsageEmit > 5_000) {
            lastUsageEmit = Date.now()
            emit({
              type: 'usage',
              inputTokens: tu.total.inputTokens,
              outputTokens: tu.total.outputTokens
            })
          }
          break
        }
        case 'turn/completed': {
          pictureCalls.clear()
          const endedId = String((params.turn as Item | undefined)?.id ?? '')
          currentTurnId = null
          retryLogged = false
          if (mutedTurn !== null && endedId === mutedTurn) {
            mutedTurn = null
            break
          }
          // A compaction the turn ended on before a token reading: done, its size unknown.
          if (compactionPending) {
            compactionPending = false
            emit({ type: 'compaction', phase: 'done', trigger: 'auto', ...(compactionFrom !== null ? { preTokens: compactionFrom } : {}) })
            compactionFrom = null
          }
          const turn = params.turn as { status?: string; error?: { message?: string; codexErrorInfo?: unknown } | null }
          if (turn?.error?.message) emit({ type: 'error', ...stopOf({ message: turn.error.message, codexErrorInfo: turn.error.codexErrorInfo }) })
          emit({ type: 'turn-complete', ...lastUsage })
          setStatus('idle')
          break
        }
        case 'error': {
          // The app-server's `error` payload is either {message} or {error: {message}}.
          const nested = (params.error as { message?: unknown; additionalDetails?: unknown; codexErrorInfo?: unknown } | undefined)
          const message = String(params.message ?? nested?.message ?? 'codex error')
          if (!params.message && !nested?.message) console.log(`[codex] error notification: ${JSON.stringify(params).slice(0, 500)}`)
          // A retry codex runs itself ("Reconnecting... 2/5", willRetry) is
          // not an outcome: it either recovers or ends the turn with the
          // real error. One log line per turn, no row.
          if (params.willRetry === true || RECONNECTING.test(message)) {
            if (!retryLogged) console.log(`[codex] ${session.id}: ${message}${nested?.additionalDetails ? ` (${String(nested.additionalDetails)})` : ''}; retrying`)
            retryLogged = true
            // The strip says so ("Reconnecting · retry 2 of 5") until the next item lands.
            const m = /(\d+)\s*\/\s*(\d+)/.exec(message)
            retrying = true
            emit({ type: 'phase', phase: 'retrying', detail: message.slice(0, 200), ...(m ? { retry: { attempt: Number(m[1]), delayMs: 0, reason: `of ${m[2]}` } } : {}) })
            break
          }
          emit({ type: 'error', ...stopOf({ message, codexErrorInfo: nested?.codexErrorInfo }) })
          break
        }
        case 'account/rateLimits/updated':
          observeSnapshot(params)
          break
        // The provider moved the turn to another model (a safety reroute): said, since the row still names his pick.
        case 'model/rerouted':
          if (typeof params.toModel === 'string') emit({ type: 'notice', kind: 'harness', message: `Moved to ${params.toModel}` })
          break
        // Codex's own warnings: one driver note each (stalls.log), no transcript row.
        case 'warning':
        case 'guardianWarning':
        case 'configWarning':
        case 'deprecationNotice': {
          const text = String(params.message ?? params.summary ?? '').trim()
          if (text) noteOnce(`${method}: ${text.slice(0, 300)}`)
          break
        }
      }
    }

    const pendingApprovals = new Map<string, (allow: boolean) => void>()
    const pendingQuestions = new Map<string, (answers: string[][] | null) => void>()

    const onRequest = (
      id: number | string,
      method: string,
      params: Record<string, unknown>
    ): void => {
      // The model stopped to ask questions (shape probed from codex-cli
      // 0.147: ToolRequestUserInputQuestion {id?, header, question, isOther,
      // options[{label, description}]}, answered per question with
      // {answers: string[]}).
      if (method === 'item/tool/requestUserInput') {
        const raw = Array.isArray(params.questions)
          ? (params.questions as Record<string, unknown>[])
          : []
        const questions = raw.flatMap((q) => {
          const text = typeof q.question === 'string' ? q.question : ''
          if (!text) return []
          return [
            {
              question: text,
              header: typeof q.header === 'string' ? q.header : undefined,
              multiSelect: q.multiSelect === true,
              allowFreeform: q.isOther !== false,
              options: (Array.isArray(q.options) ? (q.options as Record<string, unknown>[]) : [])
                .filter((o) => typeof o.label === 'string')
                .map((o) => ({
                  label: o.label as string,
                  description: typeof o.description === 'string' ? o.description : undefined
                }))
            }
          ]
        })
        const requestId = `codex-${id}`
        emit({
          type: 'question-request',
          requestId,
          questions,
          callId: params.itemId ? String(params.itemId) : undefined
        })
        emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
        pendingQuestions.set(requestId, (answers) => {
          pendingQuestions.delete(requestId)
          emit({ type: 'question-resolved', requestId, answers })
          emit({ type: 'status', status: 'running' })
          conn.respond(id, {
            answers: Object.fromEntries(
              raw.map((q, i) => [String(q.id ?? i), { answers: answers?.[i] ?? [] }])
            )
          })
        })
        return
      }
      // MCP-server trust prompt (fires on first tool use per server; params
      // carry only serverName/threadId). Our own app bridge is pre-trusted —
      // it IS the app's toolset, and its one write (app_start_thread) is
      // instruction-gated, visible, and permission-inherited. Other servers
      // follow the session policy: auto accepts, safe/edits ask the user.
      if (method === 'mcpServer/elicitation/request') {
        const serverName = String(params.serverName ?? '')
        if (serverName === 'app' || session.permission === 'auto') {
          conn.respond(id, { action: 'accept' })
          return
        }
        const requestId = `codex-${id}`
        emit({
          type: 'approval-request',
          requestId,
          toolName: `MCP server "${serverName}"`,
          input: params
        })
        emit({ type: 'status', status: 'waiting' })
        pendingApprovals.set(requestId, (allow) => {
          pendingApprovals.delete(requestId)
          emit({ type: 'approval-resolved', requestId, allow })
          emit({ type: 'status', status: 'running' })
          // The decline wire carries no text, so a denial reason cannot be sent.
          conn.respond(id, { action: allow ? 'accept' : 'decline' })
        })
        return
      }
      // A 401 handed to the in-memory sign-in: the gateway already replayed it under every account it could.
      if (method === CODEX_REFRESH_METHOD) {
        conn.respondError(id, -32000, 'Docket routes this computer through its gateway; no fresh token here')
        return
      }
      const legacy = method === 'execCommandApproval' || method === 'applyPatchApproval'
      const isApproval = legacy || method.endsWith('/requestApproval')
      if (!isApproval) {
        // Fail-closed on anything we don't understand — visibly, so an
        // unknown request never masquerades as a user decision.
        emit({ type: 'error', message: `declined unhandled harness request: ${method}` })
        conn.respond(id, { decision: 'decline' })
        return
      }
      const requestId = `codex-${id}`
      const toolName = method.includes('ommandExec')
        ? 'shell'
        : method.includes('ileChange') || method === 'applyPatchApproval'
          ? 'apply_patch'
          : method
      const files = toolName === 'apply_patch' ? (patchFiles.get(String(params.itemId ?? params.callId ?? '')) ?? Object.keys((params.fileChanges ?? {}) as object)) : []
      const configRefused = configEditRefusal(session.id, files)
      if (configRefused) {
        conn.respond(id, { decision: legacy ? 'denied' : 'decline' })
        // The wire carries no reason: the running turn is told why, as a host line is (`whisper`).
        if (currentTurnId) void conn.request('turn/steer', { threadId, expectedTurnId: currentTurnId, input: [{ type: 'text', text: configRefused }] }).catch(() => {})
        return
      }
      // A master's native edit while a thread of its batch is live is refused here, as Claude's edit tools are
      // (masterEditRefusal): never a card he could allow. The wire carries no reason; the row says it.
      const editRefused = toolName === 'apply_patch' ? masterEditRefusal(session) : null
      if (editRefused) {
        emit({ type: 'notice', kind: 'batch', message: editRefused })
        conn.respond(id, { decision: legacy ? 'denied' : 'decline' })
        return
      }
      // Asked only so the edit above could be refused: at full access the rest goes through, as it does elsewhere.
      if (askedHere) {
        conn.respond(id, { decision: legacy ? 'approved' : 'accept' })
        return
      }
      emit({
        type: 'approval-request',
        requestId,
        toolName,
        input: params,
        callId: params.itemId ? String(params.itemId) : undefined
      })
      emit({ type: 'status', status: 'waiting' })
      pendingApprovals.set(requestId, (allow) => {
        pendingApprovals.delete(requestId)
        emit({ type: 'approval-resolved', requestId, allow })
        emit({ type: 'status', status: 'running' })
        // The decline/denied wire carries no text, so a denial reason cannot be sent.
        conn.respond(id, {
          decision: legacy ? (allow ? 'approved' : 'denied') : allow ? 'accept' : 'decline'
        })
      })
    }

    let threadId = session.nativeId
    // Boot: spawn → initialize → thread/start|resume. An app-server that
    // dies in here (codex's own log database held by its prune for
    // minutes, say) is booted again a couple of times; an exit after the
    // thread is up is a crash and is reported, never retried.
    let conn!: AppServerConn
    /** The thread on the app's HTTP endpoint, from the latest boot; withdrawn at dispose. */
    let appTools = null as { url: string; token: string; close(): void } | null
    // The skills store (skills/codexSkills.ts): the person's home skills are
    // disabled for this process by path, and the store's folder for the
    // thread's scope is its extra root, set before the thread starts.
    const skillScope = codexSkillScope(session)
    const disabledHome = skillScope ? homeSkillFiles() : []
    const disabledSet = new Set(disabledHome)
    /** The extra root the app-server holds, and the one its scope names now. */
    let heldRoot: string | null = null
    let wantedRoot: string | null = null
    const setSkillRoot = async (root: string): Promise<void> => {
      try {
        await conn.request('skills/extraRoots/set', { extraRoots: [root] })
        heldRoot = root
      } catch (err) {
        console.warn(`[codex] ${session.id}: skills/extraRoots/set refused (${err instanceof Error ? err.message : String(err)}); ${heldRoot ? 'the old root stays' : 'no store skills'}`)
      }
    }
    if (workHome) ensureCodexWorkHome(workHome)
    const spec: WarmSpec = { command: binPath, args: [...(work || trial ? codexWorkArgs() : codexPluginArgs()), ...disableHomeSkillsArgs(disabledHome), 'app-server'], cwd: session.cwd, env: env as Record<string, string | undefined> }
    const boot = async (attempt: number): Promise<void> => {
      let booted = false
      const onExit = (code: number | null): void => {
        if (disposed || !booted) return
        // Its tools leave the endpoint; a boot again registers them anew.
        appTools?.close()
        appTools = null
        emit({ type: 'error', message: `codex app-server exited unexpectedly (${code})` })
        setStatus('error')
      }
      // The warm app-server of this binary, env and cwd (codexWarm), already
      // initialized, when one waits; else a cold spawn that becomes the
      // shape to keep warm. A retry after a boot death always spawns cold.
      // A Work thread spawns cold: a process kept warm since an earlier start read the Work home before this one put it back.
      // A routed sign-in needs the thread's own port on the argv, so it never adopts a warm process.
      let routed: RoutedEndpoint | null = null
      if (routedSignIn) {
        routed = await routedEndpointFor('codex', { thread: session.id, route: ctx.route ?? null, model: session.model })
        if (!routed.url) throw new CodexSignInError(CODEX_NO_ACCOUNT)
      }
      const warm = attempt === 1 && !work && !trial && !routedSignIn && process.env.TEMP_CODE_WARM_HARNESS !== '0' ? codexWarm.adopt(spec) : null
      if (warm?.proc.alive) {
        conn = warm.proc
        conn.attach(onNotify, onRequest, onExit)
        console.log(`[codex] ${session.id}: adopted the warm app-server ${warm.id}`)
        // Its shells keep the warm mark: tc-local's sends from them are this thread's (userTextBy.ts).
        noteWarmAdopted(warm.id, session.id)
      } else {
        if (warm) warm.proc.kill()
        const args = routed?.url ? [...codexRoutedArgs(routed.url), ...spec.args] : spec.args
        // A model-test attempt's app-server starts inside the outer wall (modelTests/wall.ts).
        const launch = trial ? trialLaunch({ sessionId: session.id, cwd: session.cwd, harness: 'codex', command: binPath, args, env, config: trialHome!.home }) : null
        conn = new AppServerConn(launch?.command ?? binPath, env, session.cwd, onNotify, onRequest, onExit, launch?.args ?? args)
      }
      // The send's span says whether the app-server was adopted warm or spawned cold.
      ctx.mark?.('handle', warm?.proc.alive ? 'warm' : 'cold')
      try {
        if (!warm?.proc.alive) {
          await conn.request('initialize', codexInitParams(CODEX_CLIENT_INFO, routedSignIn))
        }
        if (routedSignIn && (await ensureCodexSignIn(conn)) === 'routed') console.log(`[codex] ${session.id}: no sign-in here; signed in through the gateway`)
        // Per process, warm ones too: the store's folder of this moment, before the thread starts.
        heldRoot = null
        wantedRoot = skillScope ? codexSkillRoot(skillScope.workspaceId) : null
        if (wantedRoot) await setSkillRoot(wantedRoot)
        // App tools (docs/PLAN-2.md M10): app_list_threads / app_read_thread / app_start_thread and the rest, forwarded
        // to the app's WS server so codex threads can operate the app like claude. Served by the app's own HTTP
        // endpoint (appMcpHttp.ts), else by the stdio bridge child codex starts.
        const stdioEntry = bridgeMcpConfig(session.id, { computerImages: computerImages === 'parts' ? 'parts' : 'none' })
        appTools?.close()
        appTools = await httpAppTools(session.id, stdioEntry)
        // A review seat's token goes over the app-server's own pipe in this thread's params, never into a bridge
        // child's environment, which any process of this user can read (docs/agents/reviews.md "Safety").
        if (seat && !appTools) throw new Error(REVIEW_SEAT_NO_DOOR)
        const bridge = appTools
          ? { url: appTools.url, http_headers: { Authorization: `Bearer ${appTools.token}` }, tool_timeout_sec: stdioEntry?.tool_timeout_sec }
          : stdioEntry
        const bridgeEntry = seat && bridge ? reviewSeatServer(bridge) : bridge
        // Provider traffic goes through Aliax's shim or our own gateway, which
        // swap in this thread's account's token.
        const endpointNow = routed ?? (await routedEndpointFor('codex', { thread: session.id, route: ctx.route ?? null, model: session.model }))
        const endpoint = endpointNow.url
        account = endpointNow.account
        const writeRoots = researchWriteRoots(session)
        // The speed the row says now; the thread holds it from here (`tierSent`).
        const serviceTier = tierOf(tuneNow())
        tierSent = serviceTier
        // The Work home again, right before the thread starts: a warm process was spawned earlier, and codex reads config.toml at thread/start.
        if (workHome) ensureCodexWorkHome(workHome)
        const workConfig = work ? codexWorkThreadConfig(session.cwd) : null
        // Not where his own config.toml sets `developer_instructions`: the start's parameter would take its place,
        // and a plain thread loses nothing it had. Its first message still says whose word counts.
        const plainJob = work || hisDeveloperInstructions() ? null : plainJobNameOf(session.id)
        // Read at every start, warm process or cold: thread params are this thread's own.
        // A review seat reads: the read-only sandbox, which has no network, no escalation, no web search.
        const narrow = seat ? REVIEW_SEAT_NARROWING : work ? codexNarrowing(harnessDeniedOf(session.id)) : null
        // His own servers this thread is not to start (userServers.ts), turned off in the thread's config, which is
        // read over his config.toml. A fenced thread's home holds none of his.
        const held = work || seat || trial ? [] : userServersHeldBack('codex', session)
        const rule = work
          ? codexWorkInstructions(narrow || trial || session.agentType === 'reviewer' || ownRulesAtStart(session) ? null : personCodexAgents())
          : plainJob && !seat && !trial ? plainJobStandingRule(plainJob) : null
        const standing = [rule, work || !hisDeveloperInstructions() ? notesWordsOf(session) : null].filter((part): part is string => !!part).join('\n\n')
        // At full access Codex asks before nothing, so an edit of his instruction files in a folder the thread shares
        // could not be refused (plainFolder.ts). There it asks, and `onRequest` answers every ask itself: no card opens.
        askedHere = session.permission === 'auto' && !trial && !narrow && inPlainFolder(session.id)
        const threadParams = {
          cwd: session.cwd,
          model: session.model,
          // A model-test attempt's commands run in Codex's own sandbox, whatever its access: writes in its folder, no
          // network unless his task allows it, never asking (modelTests/wall.ts, the inner wall).
          approvalPolicy: trial ? 'never' : (narrow?.approvalPolicy ?? (askedHere ? 'untrusted' : APPROVAL_POLICY[session.permission])),
          sandbox: trial ? 'workspace-write' : (narrow?.sandbox ?? SANDBOX[session.permission]),
          // A Work thread's standing rule, where a compaction does not reach (work/preamble.ts).
          // A job's thread has his own AGENTS.md text with it (`personCodexAgents`); a narrowed thread the rule alone.
          // His own plain thread in a repo that has a job's things holds its own, shorter rule (`plainJobStandingRule`).
          // Beside either, the notes of the thread's job and that job's repos (threadNotes.ts).
          ...(standing ? { developerInstructions: standing } : {}),
          config: {
            // The structured-question tool (request_user_input) is
            // feature-gated off by default — without it the model dumps
            // "reply 1A/2B" menus as plain text instead of asking in the UI.
            features: {
              default_mode_request_user_input: true,
              // Codex's native multi-agent tools are literally named
              // spawn_agent/wait_agent/list_agents, serve ONLY OpenAI
              // models, and shadow the app's cross-provider spawn toolset
              // by bare name — models call them and conclude "only OpenAI
              // workers exist". Off, so spawn_agent always means the app's.
              multi_agent: false,
              multi_agent_v2: false,
              ...(codexPluginsOff() ? { plugins: false } : {}),
              ...(workConfig?.features ?? {}),
              ...(trial ? workFeatures() : {}),
              ...(narrow?.features ?? {})
            },
            ...(narrow?.webSearch ? { web_search: narrow.webSearch } : {}),
            // The Work fence: this folder untrusted, no parent's project config.
            ...(workConfig ? { project_root_markers: workConfig.project_root_markers, projects: workConfig.projects } : {}),
            // Fast = OpenAI's priority service tier, Ultrafast = its
            // `ultrafast` tier, each sent only when on and listed by the
            // CLI's model/list for this model; otherwise the user's own
            // codex config chooses.
            ...(serviceTier ? { service_tier: serviceTier } : {}),
            ...(bridgeEntry || held.length || Object.keys(own).length ? { mcp_servers: { ...own, ...codexServerConfig(bridgeEntry, held) } as Record<string, unknown> } : {}),
            // A research tree in a worktree project writes its report and
            // angle files at the workspace root, outside this cwd.
            ...(writeRoots.length || trial ? { sandbox_workspace_write: { ...(writeRoots.length ? { writable_roots: writeRoots } : {}), ...(trial ? { network_access: trialNetwork(session.id) } : {}) } } : {}),
            ...(trial && !trialNetwork(session.id) ? { web_search: 'disabled' } : {}),
            ...metaCodexConfig(session, endpoint),
            // The large window he turned on for this thread, billed at twice the rate past the normal one.
            ...largeWindowConfig(session)
          }
        }
        const startFresh = async (params: typeof threadParams): Promise<void> => {
          const res = (await conn.request('thread/start', params)) as {
            thread?: { id?: string }
          }
          if (res.thread?.id) {
            threadId = res.thread.id
            ctx.setNativeId(threadId)
          }
        }
        const start = async (params: typeof threadParams): Promise<void> => {
          if (!threadId) return startFresh(params)
          try {
            await conn.request('thread/resume', { threadId, ...params })
          } catch (err) {
            // A thread that never ran a turn has no rollout file on disk, so
            // it can't be resumed by a new app-server process. Nothing is
            // lost — start fresh.
            if (String(err).includes('no rollout')) await startFresh(params)
            else throw err
          }
        }
        // A server turned off here that codex does not find in his config.toml (the file changed since it was read, or
        // the reading misnamed one) fails the whole config, and the refusal names it: that one name is let go and the
        // rest stay held. Any other refusal is the thread's own and is thrown.
        // One of his own servers codex refuses as handed (a table this reading took wrongly) is let go the same way:
        // the thread starts without it, and nothing of its entry is logged.
        let off = held
        let mine = own
        // Every start hands over the whole list again: a server let go at an earlier boot is offered anew.
        handedNames.clear()
        for (const name of Object.keys(own)) handedNames.add(name)
        for (;;) {
          try {
            await start(off === held && mine === own ? threadParams : { ...threadParams, config: { ...threadParams.config, mcp_servers: { ...mine, ...codexServerConfig(bridgeEntry, off) } as Record<string, unknown> } })
            break
          } catch (err) {
            const gone = refusedServer(err, [...off, ...Object.keys(mine)])
            if (gone === null) throw err
            if (Object.hasOwn(mine, gone)) {
              console.warn(`[codex] ${session.id}: codex refused his MCP server "${gone}" as handed; starting without it`)
              mine = Object.fromEntries(Object.entries(mine).filter(([name]) => name !== gone))
              handedNames.delete(gone)
              continue
            }
            console.warn(`[codex] ${session.id}: config.toml has no MCP server "${gone}" to turn off; starting without naming it`)
            off = off.filter((name) => name !== gone)
          }
        }
        booted = true
      } catch (err) {
        conn.kill()
        if (err instanceof AppServerExit) logBootFailure({ session: session.id, cwd: session.cwd, account, attempt, err })
        throw err
      }
    }
    for (let attempt = 1; ; attempt++) {
      mcpStartedAt.clear()
      mcpServers.clear()
      try {
        await boot(attempt)
        if (attempt > 1) console.log(`[codex] ${session.id}: app-server boot succeeded on attempt ${attempt}`)
        break
      } catch (err) {
        const backoff = bootOptions.backoffMs[attempt - 1]
        if (!(err instanceof AppServerExit || err instanceof AppServerTimeout) || backoff === undefined) {
          disposed = true // expected exit, don't also report it as a crash
          appTools?.close()
          throw err instanceof CodexSignInError ? err : new Error(`codex app-server handshake failed: ${err instanceof Error ? err.message : String(err)}`)
        }
        console.log(`[codex] ${session.id}: app-server boot attempt ${attempt} died (${(err as Error).message}); retrying in ${backoff}ms`)
        await new Promise((r) => setTimeout(r, backoff))
      }
    }
    // The first turn's gates start now, with the thread up on its account: the model list, and the app-server's own
    // word that every first MCP server is known and settled (`mcpServerStatus/list` on the thread answers once each
    // has; an older app-server without it leaves the statuses and their grace). Both stay within their bounds.
    modelGate = waitForModel()
    conn
      .request('mcpServerStatus/list', { threadId, detail: 'toolsAndAuthOnly' }, { timeoutMs: Math.max(1, mcpBailAt - performance.now()) })
      .then(
        (res) => {
          const { settled, names } = mcpSettledOf(res)
          const stranger = work ? names.find((n) => !handed(n)) : undefined
          // What each of his own servers said of itself, by name, for the Servers page's one line (openServers.ts).
          noteOwnServers('codex', ((res as { data?: unknown } | null)?.data as { name?: unknown; runtimeStatus?: unknown }[] | undefined)?.map((s) => ({ name: s?.name, status: s?.runtimeStatus === 'authenticationRequired' ? 'needs-auth' : s?.runtimeStatus })), work)
          if (stranger) breakFence(stranger)
          else if (settled) mcpSettled?.()
          if (stranger || settled) mcpSettled = null
        },
        () => {}
      )
    // A move of the scope reaches the live app-server at once (a symlinked root would not refresh).
    const untrackSkills = skillScope
      ? trackCodexSkills({
          workspaceId: skillScope.workspaceId,
          held: () => (conn.exited ? null : heldRoot),
          moved: (root) => {
            wantedRoot = root
            if (!disposed && !conn.exited) void setSkillRoot(root)
          }
        })
      : () => {}
    // A move during the boot reached no tracked handle: the scope's root of now, set before the next turn.
    if (skillScope) wantedRoot = codexSkillRoot(skillScope.workspaceId)
    // The first usage numbers for the footer; updates arrive as notifications. This read is Codex's own: it goes
    // out under the sign-in the process holds, so it is filed only where that is the thread's account (`ownReadIsOf`).
    conn.request('account/rateLimits/read', {}).then((snapshot) => {
      if (ownReadIsOf(ctx.accountOf?.() ?? account, routedSignIn, codexOwnAccount())) observeSnapshot(snapshot)
    }, () => {})

    // Rehydrate the persisted goal (goals live in ~/.codex/goals_1.sqlite
    // and survive resume). Emit only when the log disagrees — a resume of
    // an unchanged goal must not add a duplicate row.
    try {
      const res = (await conn.request('thread/goal/get', { threadId })) as {
        goal?: { objective?: string; status?: string } | null
      }
      const g = res?.goal
      if (g && typeof g.objective === 'string' && g.status !== 'complete') {
        if (session.goal?.condition !== g.objective)
          emit({
            type: 'goal',
            phase: session.goal ? 'updated' : 'set',
            condition: g.objective
          })
        lastGoal = { condition: g.objective, status: String(g.status ?? 'active') }
      } else if (session.goal) {
        emit({ type: 'goal', phase: 'cleared', condition: session.goal.condition })
        lastGoal = null
      }
    } catch {
      // goal RPCs need ChatGPT auth; without it the thread still works
    }

    return {
      confirmsSteers: true,
      // A host line into the running turn alone: turn/steer with no client
      // id (no person's steer to stamp). A refusal (the turn just ended, an
      // older binary) or no turn answers false and the registry holds the
      // line; never turn/start, which would make it a turn of its own.
      async whisper(text: string): Promise<boolean> {
        if (disposed || conn.exited || !currentTurnId) return false
        try {
          await conn.request('turn/steer', { threadId, expectedTurnId: currentTurnId, input: [{ type: 'text', text }] })
          return true
        } catch {
          return false
        }
      },
      async send(text: string, attachments: Attachment[] = [], opts?: SendOpts): Promise<void> {
        // A dead app-server (a turn/start deadline killed it, a crash, a
        // dispose) must not swallow the message: the registry drops the
        // handle and boots a fresh one on this word.
        // A fence that broke stays broken for this handle: the message is refused, never sent to a harness that mounted a stranger's server.
        // Asked again right before the turn goes out: the first-turn wait can end on the fence breaking (breakFence).
        const refuse = (): void => {
          if (fenceBroken) throw new Error(`Work fence: Codex started an MCP server that is not this app's ("${fenceBroken}"); this thread's harness was stopped`)
          if (disposed || conn.exited) throw new Error('harness gone: the codex app-server has exited')
        }
        refuse()
        // A host send (`still`) says running only once it hands its turn off: until then the row is as it was.
        const host = opts?.still !== undefined
        stoppedByHim = false
        if (!host) setStatus('running')
        // The first send waits for the MCP servers: said as the CLI's
        // initializing, and its time noted on the span's `delivered`.
        let gateMs: number | null = null
        if (firstTurnGate) {
          const gateFrom = Date.now()
          const mcpWaitFrom = performance.now()
          emit({ type: 'phase', phase: 'initializing' })
          await Promise.all([firstTurnGate, modelGate ?? waitForModel()])
          firstTurnGate = null
          gateMs = Date.now() - gateFrom
          ctx.mcpTiming?.({
            ms: Math.max(0, (mcpGateEndedAt ?? performance.now()) - mcpWaitFrom),
            source: mcpGateTimedOut ? 'codex-timeout' : 'codex-gate',
            servers: new Map(mcpServers)
          })
          mcpStartedAt.clear()
          mcpServers.clear()
          emit({ type: 'phase', phase: null })
        }
        // Pictures and, for a model that lists audio, sounds are native input items; other files ride as path
        // references in the text.
        const { native, paths: refs } = codexInputs(attachments, modelInputs)
        const expanded = opts?.literal ? text : await expandSlashRefs('codex', session.cwd, text)
        const full = refs.length
          ? `${expanded}\n\n${refs.map((p) => `Attached file: ${p}`).join('\n')}`
          : expanded
        const input: Record<string, unknown>[] = [{ type: 'text', text: full }, ...native]
        const steerId = opts?.steerId
        // A host send (`still`: a continue, a report drain) and a send that carries what counts as told only once it is
        // taken (`receipt`: held lines, reports, a master's news) wait for the app-server to take the turn: a start it
        // refuses is no delivery, so the caller keeps its reports parked and its news unread. Any other send returns at
        // once, and a refusal is said as the turn's error.
        const start = (awaited = false): Promise<void> => {
          if (steerId) steers.set(steerId, 'next-turn')
          startPending = true
          // Whether the request reached a live app-server: a lost reply after it is no verdict on what it got.
          const dispatched = !conn.exited
          // Effort and speed as the row says them now: a pick mid-thread rides the next turn and boots nothing.
          const tune = tuneNow()
          const tier = tierOf(tune)
          const tierMoved = tier !== tierSent
          tierSent = tier
          const started = conn.request('turn/start', {
            threadId,
            input,
            effort: codexEffort({ provider: session.provider, model: session.model, reasoning: tune.reasoning }),
            // Sent only when it moved from what the thread holds: null puts the standard tier back.
            ...(tierMoved ? { serviceTier: tier } : {}),
            ...(steerId ? { clientUserMessageId: steerId } : {})
          })
          const refused = (err: unknown): void => {
            // No turn comes of a refused start: nothing is owed an interrupt.
            startPending = false
            interruptOwed = false
            if (err instanceof AppServerTimeout) {
              disposed = true
              conn.kill()
            }
          }
          if (awaited)
            return started.then(
              () => undefined,
              (err: unknown) => {
                refused(err)
                setStatus('idle')
                // A board order whose start may have been taken is never handed over again (SendOpts.order).
                if (opts?.order && (err instanceof AppServerTimeout || (err instanceof AppServerExit && dispatched))) throw new SteerUncertain(err.message)
                throw err instanceof Error ? err : new Error(String(err))
              }
            )
          started.catch((err: unknown) => {
            refused(err)
            emit({ type: 'error', message: err instanceof Error ? err.message : String(err) })
            setStatus('idle')
          })
          return Promise.resolve()
        }
        // A re-set that failed at the move is sent again before the next turn.
        if (!currentTurnId && wantedRoot && wantedRoot !== heldRoot) await setSkillRoot(wantedRoot)
        refuse()
        // A host send asks once more at the point of handing off: his Stop during the first-turn gate or the expansion
        // wins, nothing starts, and the running the send set is put back.
        if (opts?.still && !opts.still()) throw new SendStoodDown()
        if (host) setStatus('running')
        if (gateMs !== null) ctx.mark?.('delivered', `mcp=${gateMs}`)
        // A person's steer into the running turn: turn/steer appends it to
        // exactly that turn, and refuses when it has ended ("no active turn
        // to steer") or the binary lacks the method; it then starts the next
        // turn. The id is noted first: the echo can beat the answer.
        // The send returns once the app-server has said which: the registry
        // answers a question card over a steer only when the steer is in the
        // turn the card holds (sessions.ts pointOpenCards).
        if (steerId && currentTurnId) {
          steers.set(steerId, 'in-turn')
          // Whether the request reached a live app-server: an exit after it is no verdict on what the process got.
          const dispatched = !conn.exited
          try {
            await conn.request('turn/steer', { threadId, expectedTurnId: currentTurnId, input, clientUserMessageId: steerId })
          } catch (err) {
            // A board order whose reply was lost may be in the turn: it is never handed over again, and its echo, if it
            // comes, still says it was received (the id stays noted).
            if (opts?.order && (err instanceof AppServerTimeout || (err instanceof AppServerExit && dispatched))) throw new SteerUncertain(err.message)
            // An app-server that died under the steer took nothing: the registry hears it and sends again (harness gone).
            refuse()
            opts?.notInTurn?.()
            // A host send's turn of its own is a second dispatch: its release asks again first (his Stop or Pause while
            // the steer was out ends it here, with no turn started).
            if (opts?.still && !opts.still()) throw new SendStoodDown()
            // Its turn of its own is a turn in flight from this dispatch: the row says running, so Stop is offered.
            setStatus('running')
            if (opts?.receipt) await start(true)
            else void start()
          }
          return
        }
        // A steer with no turn to enter is a turn of its own.
        if (steerId) opts?.notInTurn?.()
        // A board order waits for its start too: a lost reply is then uncertain, never a send taken as done.
        await start(opts?.still !== undefined || !!opts?.receipt || !!opts?.order)
      },
      interrupt(): void {
        stoppedByHim = true
        if (currentTurnId) {
          // A dead app-server rejects instantly — stop still settles the
          // session instead of silently doing nothing.
          void conn
            .request('turn/interrupt', { threadId, turnId: currentTurnId })
            .catch(() => setStatus('idle'))
          // Windows: the app-server leaves its command's tree running; end it (nothing elsewhere).
          void stopTurnTrees(conn.pid, turnStartedAt).catch(() => undefined)
        } else if (startPending) {
          // A turn/start is out and its turn not yet named: that turn is interrupted when its id arrives.
          interruptOwed = true
        } else {
          // No turn in flight to interrupt — the status is stale (a crashed
          // turn, a lost turn/completed). Stop still settles the session.
          setStatus('idle')
        }
      },
      approve(requestId: string, allow: boolean, _reason?: string): boolean {
        const finish = pendingApprovals.get(requestId)
        finish?.(allow)
        return !!finish
      },
      answer(requestId: string, answers: string[][] | null): boolean {
        const finish = pendingQuestions.get(requestId)
        finish?.(answers)
        return !!finish
      },
      async setGoal(condition: string): Promise<void> {
        // Codex reuses a completed goal's row on set and keeps its
        // 'complete' status — the new goal would be born dead. Clear the
        // stale row first; with no live goal the cleared notification is
        // dropped by its lastGoal guard.
        if (!lastGoal) await conn.request('thread/goal/clear', { threadId }).catch(() => {})
        // Confirmation arrives as a thread/goal/updated notification.
        await conn.request('thread/goal/set', { threadId, objective: condition })
      },
      async clearGoal(): Promise<void> {
        await conn.request('thread/goal/clear', { threadId })
      },
      async compact(opts?: Pick<SendOpts, 'still'>): Promise<void> {
        // A queued /compact the host starts reads its last check here, right before the request: his Pause or Stop
        // since wins, nothing is asked and nothing says running.
        if (opts?.still && !opts.still()) throw new SendStoodDown()
        // Compaction runs as a turn (turn/started … turn/completed), so
        // the completion settles the status; a refused request settles it
        // here, or the row would spin with nothing running.
        setStatus('running')
        stoppedByHim = false
        compactPending = true
        try {
          await conn.request('thread/compact/start', { threadId })
        } catch (err) {
          compactPending = false
          setStatus('idle')
          throw err
        }
      },
      async contextUsage(): Promise<unknown> {
        if (!contextTokens) return null
        return {
          categories: [{ name: 'Conversation', tokens: contextTokens, color: '#7c86ff' }],
          totalTokens: contextTokens,
          maxTokens: contextWindow,
          percentage: contextWindow ? (contextTokens / contextWindow) * 100 : 0,
          model: session.model
        }
      },
      alive(): boolean {
        return !conn.exited
      },
      quiet: () => !currentTurnId && execSessions.size === 0,
      holdsHarness: () => execSessions.size > 0,
      pid(): number | null {
        return conn.pid
      },
      needsReboot(): string | null {
        // A skill added to a home folder since the spawn would load: this process's disables are fixed in its argv.
        if (!skillScope) return null
        return homeSkillFiles().some((f) => !disabledSet.has(f)) ? 'home skills changed' : null
      },
      async dispose(): Promise<void> {
        // A command the model left running to poll later goes with the process: the thread is told, once.
        if (!disposed && execSessions.size && !conn.exited)
          emit({ type: 'notice', kind: 'harness', message: execSessions.size === 1 ? 'Background command stopped' : `${execSessions.size} background commands stopped` })
        execSessions.clear()
        disposed = true
        untrackSkills()
        conn.kill()
        appTools?.close()
        // The thread's own https port (endpoint.ts) outlives reboots of its child, not the session.
        await gateway()?.releaseScoped(session.id)
      }
    }
  }
}
