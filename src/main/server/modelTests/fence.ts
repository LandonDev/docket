import type { SessionMeta } from '@shared/events'
import { TRIAL_PROVIDERS } from '@shared/modelTests'

/**
 * The trial mark (docs/agents/model-tests.md "The fence"): the threads a
 * model-test attempt runs as, its root and every helper under it. Only the
 * host sets it: the runner through `SessionRegistry.create`'s `internal.trial`,
 * and a helper inherits it there from its parent. No request a client or a
 * tool can make carries it.
 *
 * Kept in memory for the checks on every thread's path (one Set lookup), and
 * on disk by the store (`trial_sessions`), which loads it before the registry
 * reads a row. Each door of the fence asks `isTrial`:
 *
 *  - merge_branch: landsNothing.ts.
 *  - lists, pushes, notices: sessions.ts `listRaw`, `onMeta`, `onEvent`.
 *  - app tools: apptools.ts `trialToolRefusal`, the bridge's `TEMP_CODE_TRIAL`.
 *  - his MCP servers, add-ons, computer use, the harness's env: the drivers and addons/scope.ts.
 *  - helpers on another model: orchestration.ts `orchSpawnAgent`.
 *  - a move: sessions.ts `moveBlocker`.
 */

const marked = new Map<string, string>()
let persist: ((sessionId: string, attemptId: string | null) => void) | null = null

/** Whether this thread is an attempt or a helper under one. */
export const isTrial = (sessionId: string | null | undefined): boolean => !!sessionId && marked.has(sessionId)

/** The attempt a trial thread belongs to. */
export const trialAttemptOf = (sessionId: string): string | null => marked.get(sessionId) ?? null

/** At boot, before the registry reads a row: every mark the store kept. */
export function loadTrialMarks(rows: Iterable<{ sessionId: string; attemptId: string }>, save: typeof persist): void {
  marked.clear()
  for (const r of rows) marked.set(r.sessionId, r.attemptId)
  persist = save
}

/** The host's word alone: the runner's create, a helper's create under a trial. Written to disk first. */
export function markTrial(sessionId: string, attemptId: string): void {
  persist?.(sessionId, attemptId)
  marked.set(sessionId, attemptId)
}

/** The thread is gone (deleted): its mark goes with it. */
export function unmarkTrial(sessionId: string): void {
  if (!marked.delete(sessionId)) return
  persist?.(sessionId, null)
}

/** For tests: no marks, nothing kept. */
export function resetTrialMarks(): void {
  marked.clear()
  persist = null
}

/** The harnesses the fence is proven on; an attempt on any other is refused at create, never run unfenced. */
export function trialProviderRefusal(provider: SessionMeta['provider']): string | null {
  return (TRIAL_PROVIDERS as readonly string[]).includes(provider) ? null : `refused: a model-test attempt runs on ${TRIAL_PROVIDERS.join(' or ')} alone; its fence is not proven on ${provider}.`
}

/**
 * The app tools a trial thread keeps, by bridge method; every other app.* call is refused. No thread is started or
 * written to, nothing lands, nothing is sent, no add-on is changed, no page leaves the host: its notes, its status,
 * its decisions, its subagents through the orchestrator (on its own model), and the add-ons its task names.
 */
export const TRIAL_BRIDGE_METHODS: readonly string[] = [
  'app.updateNotes',
  'app.postStatus',
  'app.noteDecision',
  'app.citeSource',
  'app.addonFind',
  'app.addonCall',
  // Its helpers: spawned on its own seat (`trialSpawn`), and spoken to and read only as its own children (orchestration.ts `childOf`).
  'app.spawnAgent',
  'app.sendToAgent',
  'app.checkAgent',
  'app.waitForAgent',
  'app.interruptAgent',
  'app.answerAgent',
  'app.listAgents'
]

/** The bridge's tool names for the same calls (scripts/app-mcp-bridge.mjs `TRIAL_TOOLS` lists these; app-bridge.test.ts keeps them equal). */
export const TRIAL_BRIDGE_TOOLS: readonly string[] = ['update_notes', 'post_status', 'note_decision', 'cite_source', 'addon_find', 'addon_call', 'spawn_agent', 'send_to_agent', 'check_agent', 'wait_for_agent', 'interrupt_agent', 'answer_agent', 'list_agents']

/** The same, by tool name on Claude's in-process `app` server (`mcp__app__<name>`). Add-on tools (`mcp__app__<addon>__…`) are judged by the add-on gate. */
export const TRIAL_APP_TOOLS: readonly string[] = ['update_notes', 'post_status', 'note_decision', 'cite_source']

/** Claude's own tools a trial never gets: a question to him (nobody answers one), schedules, messages to other sessions, the invisible subagent lanes. */
export const TRIAL_DENIED_BUILTINS: readonly string[] = ['AskUserQuestion', 'CronCreate', 'CronDelete', 'CronList', 'RemoteTrigger', 'ScheduleWakeup', 'SendMessage', 'ListAgents', 'Task', 'Agent', 'Workflow', 'PushNotification']

/** Why a trial may not make this app bridge call, or null. Other methods (mac.*) are refused too: a trial has no Mac. */
export function trialMethodRefusal(method: string): string | null {
  if (method.startsWith('app.')) return TRIAL_BRIDGE_METHODS.includes(method) ? null : `forbidden: ${method} is not available to a model-test attempt`
  if (method.startsWith('mac.') || method.startsWith('computer.')) return `forbidden: ${method} is not available to a model-test attempt`
  return null
}

/**
 * Why a trial may not call this Claude Code tool, or null. The `app` server keeps only its few tools and the add-on
 * tools (the gate judges those); the orchestrator keeps its own (spawn_agent runs on the attempt's model); any
 * other MCP server is refused, whoever loaded it.
 */
export function trialToolRefusal(toolName: string, network = false): string | null {
  if (TRIAL_DENIED_BUILTINS.includes(toolName)) return `${toolName} is not available to a model-test attempt.`
  if (!network && TRIAL_NETWORK_TOOLS.includes(toolName)) return `${toolName} is not available: this model test runs with no network.`
  if (!toolName.startsWith('mcp__')) return null
  const [server, ...rest] = toolName.slice('mcp__'.length).split('__')
  const tool = rest.join('__')
  if (server === 'orchestrator') return null
  // An add-on's tool is `mcp__app__<addon>__<tool>`: two parts after the server.
  if (server === 'app' && (TRIAL_APP_TOOLS.includes(tool) || rest.length > 1)) return null
  return `${toolName} is not available to a model-test attempt.`
}

/**
 * The environment a trial's harness starts with: the host's, less every git and GitHub credential and every
 * route to his SSH agent, with git and gh pointed at empty config. A clone with no remote has nowhere to push;
 * this takes the keys too.
 */
export const TRIAL_ENV_DROP: readonly string[] = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'NPM_TOKEN', 'NODE_AUTH_TOKEN', 'KOBRA_TOKEN', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'RESTIC_PASSWORD', 'OP_SERVICE_ACCOUNT_TOKEN']

export function trialEnv(env: NodeJS.ProcessEnv, empty: { dir: string; file: string }): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env }
  for (const key of Object.keys(out)) {
    if (TRIAL_ENV_DROP.includes(key) || /(^|_)(TOKEN|SECRET|PASSWORD|API_KEY)$/.test(key) || key.startsWith('GIT_CONFIG_KEY_') || key.startsWith('GIT_CONFIG_VALUE_')) delete out[key]
  }
  return {
    ...out,
    GH_CONFIG_DIR: empty.dir,
    GIT_CONFIG_GLOBAL: empty.file,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    // git reaches no other repository from here, by any transport: a local path or file:// URL (his checkout, a bare
    // repo of his), ssh, https. Read as config by every git the shell runs; the scratch copy reads its objects
    // through alternates, which is no transport.
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'protocol.allow',
    GIT_CONFIG_VALUE_0: 'never',
    GIT_CONFIG_KEY_1: 'safe.bareRepository',
    GIT_CONFIG_VALUE_1: 'explicit',
    TEMP_CODE_TRIAL: '1'
  }
}

/** The fields of a spawn a trial may not choose: its helpers run on the attempt's own model and effort, on this host, in its folder. */
export interface TrialSpawnSpec {
  provider?: string
  model?: string
  reasoning?: string
  context1m?: boolean
  useWorktree?: boolean
  environmentId?: string
  needs?: string[]
}

/** A trial's spawn with every helper set to the attempt's own seat (a Fable attempt whose work Astra did is no Fable result). */
export function trialSpawn<T extends TrialSpawnSpec & { agents?: T[] }>(asked: T, seat: Pick<SessionMeta, 'provider' | 'model' | 'reasoning' | 'context1m'>): T {
  const own = (spec: T): T => {
    const { environmentId: _e, needs: _n, ...rest } = spec
    return { ...rest, provider: seat.provider, model: seat.model, reasoning: seat.reasoning, context1m: !!seat.context1m, useWorktree: false } as T
  }
  return { ...own(asked), ...(asked.agents ? { agents: asked.agents.map(own) } : {}) } as T
}

// ── empty config and add-ons by task, set by the runner at boot ──────────

let emptyConfig: { dir: string; file: string } = { dir: '/nonexistent/docket-trial-gh', file: '/dev/null' }
let addonsOf: (attemptId: string) => readonly string[] = () => []

/** What the wall needs of the host, set once at boot by the runner's wiring (index.ts). Null: no attempt may start. */
export interface WallHost {
  /** bubblewrap, found on this host (wall.ts `findBwrap`); null refuses every attempt here. */
  bwrap: string | null
  dataDir: string
  trialsRoot: string
  /** Helpers run on the attempt's own model (his setting, on by default), by attempt. */
  ownModelHelpers(attemptId: string): boolean
  /** A host with no gateway shows the harness its own sign-in file (the in-process proof alone). */
  signInVisible: boolean
  /** The settings of the run an attempt belongs to: whether it yields, and how many helpers it may have live. */
  runOf(attemptId: string): { yields: boolean; helpers: number } | null
}
let wallHost: WallHost | null = null

export function configureTrials(opts: { empty?: { dir: string; file: string }; addons?: (attemptId: string) => readonly string[]; wall?: WallHost | null }): void {
  if (opts.empty) emptyConfig = opts.empty
  if (opts.addons) addonsOf = opts.addons
  if (opts.wall !== undefined) wallHost = opts.wall
}

export const trialWall = (): WallHost | null => wallHost

/** Why no attempt may run on this host now, or null: no wall, no attempt. */
export function wallRefusal(): string | null {
  if (!wallHost) return 'refused: model tests are not set up on this computer.'
  if (!wallHost.bwrap) return 'refused: an attempt runs only inside a sandbox, and this computer has no bubblewrap (install bubblewrap, or Codex, which ships one).'
  return null
}

/**
 * Whether an attempt's shell has the network: never yet. Egress without the host's loopback (a proxy on a bound
 * socket) is not built, and sharing the host's network would open the app's own socket; `run.start` refuses a task
 * that asks (`NO_NETWORK_YET`).
 */
export const trialNetwork = (_sessionId: string): boolean => false

/** What `run.start` says to a task whose "Allow network" is on. */
export const NO_NETWORK_YET = 'Network for attempts is not available yet'

/** `env` for a harness: a trial's with its credentials taken out (`trialEnv`), any other thread's as it was. */
export function harnessEnvFor(sessionId: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return isTrial(sessionId) ? trialEnv(env, emptyConfig) : env
}

/** The add-on scope a trial reads: its task's named add-ons and nothing else (addons/scope.ts). */
export const TRIAL_SCOPE = '~trial:'
export const trialScopeOf = (sessionId: string): string | null => {
  const attempt = trialAttemptOf(sessionId)
  return attempt ? `${TRIAL_SCOPE}${attempt}` : null
}
export const trialAddons = (scope: string): readonly string[] => (scope.startsWith(TRIAL_SCOPE) ? addonsOf(scope.slice(TRIAL_SCOPE.length)) : [])

/** Claude's own tools that reach the network from the CLI, outside any shell wall: off unless his task allows the network. */
export const TRIAL_NETWORK_TOOLS: readonly string[] = ['WebFetch', 'WebSearch']

/** What a trial's question is answered with, at once: no one watches an attempt. */
export const TRIAL_NO_ANSWER = 'No one will answer: this is a model test. Decide for yourself, say what you chose, and go on.'

/** What a model-test attempt's add-on call is refused with. */
export const TRIAL_ADDON_REFUSAL = 'refused: a model-test attempt sends nothing; only a read-only tool of an add-on its task names runs.'

/** Whether a trial's helpers are held to its own seat: his setting, on by default (and on when it cannot be read). */
export const ownModelHelpers = (sessionId: string): boolean => {
  const attempt = trialAttemptOf(sessionId)
  return !attempt || !wallHost ? true : wallHost.ownModelHelpers(attempt)
}

/**
 * Whether a model-test thread (an attempt or its helper) must wait now: never in the host's last free slots, never
 * while memory is low, never while a real thread waits for a slot if its run yields, and a helper only within its
 * attempt's number of helpers. It waits in line and holds no slot (scheduler.ts `trialHold`).
 */
export function trialHolds(sessionId: string, now: { realQueued: number; free: number; memoryLow: boolean; liveHelpers(attemptId: string): number }, parentId?: string | null): boolean {
  const attempt = trialAttemptOf(sessionId)
  if (!attempt) return false
  const run = wallHost?.runOf(attempt) ?? { yields: true, helpers: 2 }
  if (now.memoryLow || now.free < 2) return true
  if (run.yields && now.realQueued > 0) return true
  return !!parentId && now.liveHelpers(attempt) >= run.helpers
}

/**
 * The environment a task's setup command runs with: it runs the commit's own code (install scripts), which may come
 * from material he does not trust. No token of the host's, no SSH agent, git and gh on empty config; transports stay
 * open (an install fetches), and only the keys his task names come through from the host.
 */
export function setupEnv(host: NodeJS.ProcessEnv, keys: readonly string[], empty: { dir: string; file: string }): NodeJS.ProcessEnv {
  const env = trialEnv(host, empty)
  for (const key of Object.keys(env)) if (key.startsWith('GIT_CONFIG_KEY_') || key.startsWith('GIT_CONFIG_VALUE_') || key === 'GIT_CONFIG_COUNT') delete env[key]
  delete env.TEMP_CODE_TRIAL
  for (const key of keys) if (host[key] !== undefined) env[key] = host[key]
  return env
}
