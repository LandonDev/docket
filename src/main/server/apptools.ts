import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { BoardEditInput, ResourceCall, ResourceInput } from '@shared/contract-resources-made'
import { LinkedTaskSchema, type LinkedTask, type LinkedTaskReceipt, type WorkspaceLink } from '@shared/contract-work-links'
import { sisterMethodRefusal } from '@shared/sister'
import { raiseStart } from '@shared/playbook/floor'
import type { TaskBinding } from './work/links/task'
import { CALL_HOLD_MS, type LateAnswer } from './callHold'
import { isFenced, TRIAL_APP_TOOLS, trialMethodRefusal } from './modelTests/fence'
import { maskGuestAddresses } from '@shared/work/guestChip'
import { z, type ZodType } from 'zod'
import { BatchStepSpecSchema, STATUS_MAX_CHARS } from '@shared/contract-batch'
import { modeRefusal } from '@shared/rules'
import { NOTE_DECISION_DESCRIPTION, NOTE_DECISION_MAX_CHARS, NOTE_DECISION_PARAMS, NOTE_DECISION_TOOL_NAME } from '@shared/away'
import { PLAN_THREADS_DESCRIPTION, PLAN_THREADS_TOOL } from '@shared/contract-eta'
import { LooseNoteAsksSchema, NOTE_ASKS_DESCRIPTION, NOTE_ASKS_PARAMS, NOTE_ASKS_TOOL_NAME } from '@shared/contract-askList'
import { askTools } from './askList'
import { PLAYBOOK_PARAMS, PLAYBOOK_TOOL_DESCRIPTION, PLAYBOOK_TOOL_NAME } from '@shared/playbook/tool'
import { PLAN_THREADS_SHAPE, type PlanThreadsArgs } from '@shared/contract-runplan'
import { isRunPlanCall, runPlans } from './runPlan'
import type { StartOutcome } from './runPlan/runner'
import type { PlanThread } from '@shared/runPlan'
import { etas } from './eta/host'
import { unpacked } from './appRoot'
import type { McpSdkServerConfigWithInstance, Options } from '@anthropic-ai/claude-agent-sdk'
import { createSdkMcpServer, tool } from './claudeSdk'
import {
  CATALOG,
  resolveModel,
  supportsContext1m,
  REASONING_LEVELS,
  type ProviderId,
  type Reasoning
} from '@shared/catalog'
import type { SessionMeta } from '@shared/events'
import { namedRows } from './projectLinks'
import { opensRepo, reposOpenTo } from '@shared/openedRepos'
import { ROLE_LABEL, RULE_ROLES, fillFromRecipe, pickWords, roleOfStart, type RolePick, type RuleRole } from '@shared/standingRules'
import { WORK_TOOL_SERVER, workToolId } from '@shared/work/tools'
import { ProposalArgs } from '@shared/linkProposal'
import { canPropose, proposalWords, refusesProposal, resolveProposal } from './linkProposal'
import { codeToolsHidden, FENCED_TITLE, fencedSession, protectedBatchThread, sessionScopeOf, workspaceKindOf } from '@shared/work/ids'
import { balanceOn } from '@shared/hostOrder'
import { isTrial } from './modelTests/fence'
import { placedNotice, plainWords } from './placement'
import { TAKEN_OUT_WORDS } from './crossHostAgents'
import { ThreadTypeSchema, type ProjectMeta, type ThreadType, type WorkspaceMeta } from '@shared/domain'
import type { WorkToolMount } from './work/ctx'
import { claudeInputOf } from './work/toolInput'
import {
  HTML_PREVIEW_TOOL_DESCRIPTION,
  HTML_PREVIEW_TOOL_NAME,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MAX_TITLE_LENGTH,
  HTML_RENDER_MIN_HEIGHT,
  HTML_RENDER_SHOWN_MESSAGE,
  HTML_RENDER_TOOL_DESCRIPTION,
  HTML_RENDER_TOOL_NAME,
  HTML_TOOL_PARAMS,
  PAGE_GUIDE_TOOL_DESCRIPTION,
  PAGE_GUIDE_TOOL_NAME,
  type HtmlRenderAppearance,
  type HtmlRenderReference
} from '@shared/htmlRender'
import { CITE_CLAIM_MAX, CITE_TOOL_DESCRIPTION, CITE_TOOL_NAME, CITE_TOOL_PARAMS } from '@shared/research'
import { NOTES_MAX_CHARS, type DoctorReport } from '@shared/contract'
import {
  SKILL_VIEWS,
  SKILL_LIST_DESCRIPTION,
  SKILL_LIST_TOOL,
  SKILL_MAX_FILES,
  SKILL_REMOVE_DESCRIPTION,
  SKILL_REMOVE_PARAMS,
  SKILL_REMOVE_TOOL,
  SKILL_WRITE_DESCRIPTION,
  SKILL_WRITE_PARAMS,
  SKILL_WRITE_TOOL
} from '@shared/skills'
import {
  canonicalSection,
  emptyNotes,
  NOTE_SECTIONS,
  NOTES_STREAK_STOP,
  sectionBody,
  stateLine,
  STATUS_SECTION,
  UPDATE_NOTES_DESCRIPTION,
  UPDATE_NOTES_PARAMS,
  UPDATE_NOTES_TOOL_NAME,
  POST_STATUS_DESCRIPTION,
  POST_STATUS_PARAMS,
  POST_STATUS_TOOL_NAME,
  statusText,
  withStatus
} from '@shared/notes'
import {
  MERGE_BRANCH_PARAMS,
  MERGE_BRANCH_TOOL_DESCRIPTION,
  MERGE_BRANCH_TOOL_NAME,
  REPORT_FINDINGS_PARAMS,
  REPORT_FINDINGS_TOOL_DESCRIPTION,
  REPORT_FINDINGS_TOOL_NAME,
  REVIEW_FINDINGS_MAX,
  REVIEW_FINDING_PARAMS
} from '@shared/review'
import {
  ADOPT_THREAD_PARAMS,
  ADOPT_THREAD_TOOL_DESCRIPTION,
  ADOPT_THREAD_TOOL_NAME,
  ARCHIVE_THREADS_PARAMS,
  MOVE_THREAD_PARAMS,
  MOVE_THREAD_TOOL_DESCRIPTION,
  MOVE_THREAD_TOOL_NAME,
  ARCHIVE_THREADS_TOOL_DESCRIPTION,
  ARCHIVE_THREADS_TOOL_NAME,
  RESTART_ELSEWHERE_PARAMS,
  RESTART_ELSEWHERE_TOOL_DESCRIPTION,
  RESTART_ELSEWHERE_TOOL_NAME,
  NEEDS_YOU_PARAMS,
  NEEDS_YOU_TOOL_DESCRIPTION,
  NEEDS_YOU_TOOL_NAME,
  BATCH_GATE_PARAMS,
  BATCH_GATE_TOOL_DESCRIPTION,
  BATCH_GATE_TOOL_NAME,
  BATCH_RULES_PARAMS,
  BATCH_RULES_TOOL_DESCRIPTION,
  BATCH_RULES_TOOL_NAME,
  DEPLOY_WATCH_TOOL_DESCRIPTION,
  DEPLOY_WATCH_TOOL_NAME
} from '@shared/gate'
import { START_AGAIN_RULE_MAX, START_AGAIN_RULE_MIN } from '@shared/startAgain'
import { batches } from './batch'
import {
  ADDON_ADD_DESCRIPTION,
  ADDON_ADD_PARAMS,
  ADDON_ADD_TOOL,
  ADDON_EDIT_DESCRIPTION,
  ADDON_EDIT_PARAMS,
  ADDON_EDIT_TOOL,
  ADDON_KEY_DESCRIPTION,
  ADDON_KEY_PARAMS,
  ADDON_KEY_TOOL,
  ADDON_LIST_DESCRIPTION,
  ADDON_LIST_TOOL,
  ADDON_RECIPE_DESCRIPTION,
  ADDON_RECIPE_PARAMS,
  ADDON_RECIPE_TOOL,
  ADDON_REMOVE_DESCRIPTION,
  ADDON_REMOVE_PARAMS,
  ADDON_REMOVE_TOOL,
  ADDON_SIGN_IN_DESCRIPTION,
  ADDON_SIGN_IN_PARAMS,
  ADDON_SIGN_IN_TOOL
} from '@shared/addons'
import { addonRecipe } from '@shared/addonRecipes'
import type {
  AddonAddArgsSchema,
  AddonEditArgsSchema,
  AddonKeyArgsSchema,
  AddonRemoveArgsSchema,
  AddonSignInToolArgsSchema
} from '@shared/contract-addons'
import { deferredTool, type McpServerLike } from './addons/exposure'
import { mergeReviews } from './mergeReview'
import { reviews } from './reviews/engine'
import { isReviewSeat } from './reviews/seats'
import { ReportReviewSchema } from '@shared/contract-reviews'
import { REPORT_REVIEW_DESCRIPTION, REPORT_REVIEW_PARAMS, REPORT_REVIEW_TOOL, REVIEW_READ_DESCRIPTION, REVIEW_READ_PARAMS, REVIEW_READ_TOOL, REVIEW_REQUEST_DESCRIPTION, REVIEW_REQUEST_PARAMS, REVIEW_REQUEST_TOOL } from '@shared/reviewTools'
import { buildAnswer, looks } from './looks'
import { BUILD_LOOK_PARAMS, BUILD_LOOK_TOOL_DESCRIPTION, BUILD_LOOK_TOOL_NAME, LOOK_BUILD_NOTES_MAX, LOOK_HTML_MAX, PIN_LOOK_PARAMS, PIN_LOOK_TOOL_DESCRIPTION, PIN_LOOK_TOOL_NAME } from '@shared/looks'
import { fencedPageReach, MAX_PAGE_SOURCE_CHARS, preview as previewHtml, publish as publishHtml, type HtmlPreview } from './htmlRender'
import { attachmentDirsOf } from './attachmentDir'
import { FREE_PAGE_GUIDE, pageGuide } from '@shared/pageKit/guide'
import { AROUND_ROWS, INLINE_DIGEST_MAX_CHARS, mirrorRelPath, threadDigest, threadDigestAround } from './mirror'
import { materialLineOf, splitRefId } from '@shared/forward'
import type { SessionRegistry } from './sessions'
import { MacThreadTokens, macToolsHooks, toolUseIdOf } from './macTools'
import { COMPUTER_APP_TOOLS, computerHooks, computerTools, eagerComputer, type ComputerHost } from './computer/mcp'
import { browserHooks } from './browser/hooks'
import { BROWSER_TOOL_NAMES, browserTools } from './browser/tools'
import { followServerTools, offersServerTools } from './servers/tools'
import { SERVER_TOOL_NAMES } from './servers/toolShapes'
import { browserRouteOf } from './browser/bridgeTools'
import { computerBridgeHooks } from './computer/bridge'
import { provenanceOf, renderComputerMechanics, wordsFor } from './computer/prompts'
import { localComputerPlatform } from '@shared/computer/descriptions'
import { skillList, skillRemove, skillWrite, type SkillToolDeps } from './skills/tools'
import type { CrossHostAgents } from './crossHostAgents'
import type { ProjectPlans } from './projectPlan'
import { successorPlan, successorRefusal, successorStarterRefusal } from './masterSuccessor'
import {
  confirmFarDesktop,
  latestTurnRows,
  turnTail,
  turnText,
  taskChip,
  batchMembershipFrom,
  batchMembershipOf,
  farCatalogView,
  farSpawnHost,
  chatPinsItself,
  hostCatalogView,
  NEEDS_PARAM_DESCRIPTION,
  placeStart,
  pinnedHere,
  hostParamDescription,
  hostServing,
  isMasterSession,
  playbookFor,
  wholeMaster,
  toolLine,
  // Work's scope rule (work/scope.ts), by way of orchestration.ts: this file loads nothing under work/ but the loader and the input helper (work/load.test.ts).
  codeSideIs,
  jobHereOf,
  linkedWorkspaceName,
  LOST_JOB,
  mayUseFarDesktop,
  notItsProjectWords,
  notLinkedWords,
  notWorkTypeWords,
  ONE_KIND_WITHHELD,
  otherJobWords,
  OUTSIDE_FENCE,
  readRefusal,
  readsNow,
  type ScopeFacts,
  shareJob,
  hostOf,
  linksOf,
  marked,
  needsJobPlacement,
  providerIds,
  sameJob,
  scopeFactsOf,
  sideOf,
  withinFence,
  WORK_THREAD_TYPES,
  workHomeOf,
  workPlanRefusal,
  workHomeOfSession,
  workspaceOfSession,
  workspacesLinked,
  WorkRefused,
  harnessDeniedOf,
  narrowedMethodRefusal,
  type Reach
} from './orchestration'
import { ANY_HOST_ALIAS, MAC_HOST_ALIAS, CROSS_HOST_EVENTS_MAX, encodeAgentId, decodeAgentId, FLEET_LIST_MAX, type FleetAnswer, type FleetMissed, type FleetThreadRow, type ThreadEventsResult } from '@shared/contract-crosshost'
import { fittedList, hitsOf, liveFirst, titlesFirst } from './fleet/find'
import { keptLines, type FleetThreads } from './fleet/threads'

/**
 * App tools (docs/PLAN-2.md M10): every thread is a first-class citizen of
 * the app. list/read siblings on demand, and start new threads — a planning
 * thread whose plan is approved kicks off the implementation itself; a chat
 * that crystallized starts a planning thread seeded from itself. Attached
 * to every claude session (codex/cursor reach the same registry functions
 * through the app.* WS methods + stdio bridge).
 *
 * No delete, no archive, no rules editing — destructive and policy surfaces
 * stay human. app_start_thread's guardrail is social: instruction-gated
 * (only on user ask/agreement), loudly visible in the UI, and the new
 * thread inherits the caller's permission — never more than the user granted.
 */

let registry: SessionRegistry | null = null
// Threads on other hosts (crossHostAgents.ts): app_start_thread with environmentId goes there.
let crossHost: CrossHostAgents | null = null
export function setAppCrossHost(c: CrossHostAgents | null): void {
  crossHost = c
}
// His other computers' threads, through the box (fleet/threads.ts, lane N2).
let fleet: Pick<FleetThreads, 'ask' | 'searchHere' | 'proposalRows' | 'ownsComputer'> | null = null
export function setAppFleet(f: Pick<FleetThreads, 'ask' | 'searchHere' | 'proposalRows' | 'ownsComputer'> | null): void {
  fleet = f
}
export function setAppToolsRegistry(r: SessionRegistry): void {
  registry = r
}

// The add-on registry on the claude path (addons/): each thread's app server
// carries the add-on tools it may see, live (exposure.ts), and the three
// management tools ask the handlers in addons/tools.ts. index.ts sets this once
// the add-on host runs; until then a thread gets no add-on tools.
export interface AppAddons {
  exposure: { attach(session: SessionMeta, instance: McpServerLike): () => void }
  /** The three management tools' answers (addons/tools.ts), for the caller's live meta. */
  list(caller: SessionMeta): string
  add(caller: SessionMeta, args: z.infer<typeof AddonAddArgsSchema>): Promise<string>
  remove(caller: SessionMeta, args: z.infer<typeof AddonRemoveArgsSchema>): Promise<string>
  signIn(caller: SessionMeta, args: z.infer<typeof AddonSignInToolArgsSchema>): Promise<string>
  key(caller: SessionMeta, args: z.infer<typeof AddonKeyArgsSchema>): Promise<string>
  edit(caller: SessionMeta, args: z.infer<typeof AddonEditArgsSchema>): Promise<string>
  /** Whether the thread's scope holds an enabled add-on: the bridge lists addon_find and addon_call only then. */
  hasAddons(sessionId: string): boolean
}
let addons: AppAddons | null = null
export function setAppAddons(next: AppAddons | null): void {
  addons = next
}
// Work's tools (docs/agents/work.md): whatever the Work modules register for a thread's scope, through
// one mount. Claude gets them on a server of their own (`withWorkTools`); codex and Muse through the
// bridge's `app.workTools` and `app.workCall`, listed only for a thread that carries a Work token.
export interface AppWork {
  tools: WorkToolMount
}
let work: AppWork | null = null
export function setAppWork(next: AppWork | null): void {
  work = next
}

/**
 * Add the Work tools of a thread's scope to a Claude thread's options, as
 * the `work` MCP server (claude.ts, beside withMacTools). A thread with no
 * Work tools (Work off, or a code thread) gets its options back untouched,
 * so its spawn is what it was. Allowed without the CLI's prompt: a Work
 * tool that acts outward is held by the Outbox, not asked here.
 */
export function withWorkTools(options: Options, session: SessionMeta): Options {
  const mount = work?.tools
  // The bridge's listing, zones named (work/ctx.ts): one set of words for every harness.
  const onApp = browserHooks.box?.offered(session.id)
  const tools = (mount?.listing(session) ?? []).filter((t) => !onApp || !BROWSER_TOOL_NAMES.some((n) => n === t.name))
  if (!mount || tools.length === 0) return options
  const listed = new Set(repoTools(session).map((t) => t.name))
  const server = createSdkMcpServer({
    name: WORK_TOOL_SERVER,
    version: '0.1.0',
    tools: tools.map((t) =>
      tool(
        t.name,
        t.description,
        // A loose object drawn as the tool's schema: the mount, not the SDK, answers a bad input (toolInput.ts).
        claudeInputOf(t.inputSchema) as unknown as Record<string, ZodType>,
        async (args, extra) => {
          const live = registry?.get(session.id) ?? session
          const signal = (extra as { signal?: AbortSignal } | undefined)?.signal ?? new AbortController().signal
          try {
            const result = await mount.call(live, t.name, args, signal)
            const opened = t.name === 'repo_open' && !result.isError ? registry?.get(session.id) : null
            const app = options.mcpServers?.app
            // Claude Code takes a changed list in the turn: a repo opened to change brings what a thread born in it has.
            if (opened && app?.type === 'sdk')
              for (const def of repoTools(opened)) {
                if (listed.has(def.name)) continue
                app.instance.registerTool(def.name, { description: def.description, inputSchema: def.inputSchema, _meta: { 'anthropic/alwaysLoad': true, ...def._meta } }, def.handler)
                listed.add(def.name)
              }
            return result
          } catch (err) {
            return { content: [{ type: 'text' as const, text: `error: ${err instanceof Error ? err.message : String(err)}` }], isError: true }
          }
        },
        { annotations: { readOnlyHint: t.readOnly } }
      )
    )
  })
  options.mcpServers = { ...(options.mcpServers ?? {}), [WORK_TOOL_SERVER]: server }
  options.allowedTools = [...(options.allowedTools ?? []), ...tools.map((t) => workToolId(t.name))]
  return options
}

/** The bridge's Work token for a thread that has Work tools at spawn; none otherwise, so its bridge asks nothing new. */
function workBridgeEnv(sessionId: string): Record<string, string> {
  const session = registry?.get(sessionId)
  if (!work || !session || !work.tools.of(session)) return {}
  return { TEMP_CODE_WORK_TOKEN: work.tools.tokenFor(sessionId) }
}

/** Each app server's release of its add-on tools, called where the claude handle ends (drivers/claude.ts). */
const addonReleases = new WeakMap<object, () => void>()
export function releaseAppTools(server: object | undefined): void {
  if (!server) return
  addonReleases.get(server)?.()
  addonReleases.delete(server)
}

// ── the stdio bridge (codex; cursor lacks per-run MCP config) ────────
// scripts/app-mcp-bridge.mjs is a dependency-free stdio MCP server that
// connects back to the app's WS port and forwards the three tools as
// app.* methods. The codex driver registers it per thread.

export interface AppBridgeInfo {
  port: number
  scriptPath: string
  /** node, bun, or the Electron-as-node fallback — resolved once at boot. */
  command: string
  env: Record<string, string>
  /** Each thread's own bridge token (TEMP_CODE_APP_TOKEN), checked on every app.* call by bridgeCallRefusal. */
  tokens: MacThreadTokens
}

let bridge: AppBridgeInfo | null = null
let bridgeMissingAt: string | undefined
const bridgeEnds = new Set<() => void>()
/** Runs `end` whenever the bridge is set again or taken away: what was served for the old one goes with it (appMcpHttp.ts). */
export function onAppBridgeEnd(end: () => void): void {
  bridgeEnds.add(end)
}
/** The bridge's launch; with no `tokens` given, a fresh random key. Null with `missingAt`: the script was not there. */
export function setAppBridge(info: (Omit<AppBridgeInfo, 'tokens'> & { tokens?: MacThreadTokens }) | null, missingAt?: string): void {
  for (const end of bridgeEnds) end()
  // a packed app's script runs from app.asar.unpacked: node cannot read inside the archive (appRoot.ts unpacked)
  bridge = info && { ...info, scriptPath: unpacked(info.scriptPath), tokens: info.tokens ?? new MacThreadTokens(null, 'app-bridge') }
  bridgeMissingAt = info ? undefined : missingAt
}
/** doctor.get's appBridge row: the script the host runs, or where it looked and what goes without it. */
export function appBridgeDoctor(): DoctorReport {
  if (bridge) return { found: true, path: bridge.scriptPath }
  return {
    found: false,
    ...(bridgeMissingAt && { path: bridgeMissingAt }),
    error: 'app tools are off for Codex, Muse and Antigravity threads'
  }
}
export function hasAppBridge(): boolean {
  return bridge !== null
}

/** Whether a thread of this provider reaches the app tools: claude in process, codex, Muse and agy through the app bridge (agy over loopback HTTP), cursor not yet. */
export function reachesAppTools(provider: SessionMeta['provider']): boolean {
  return provider === 'claude' || ((provider === 'codex' || provider === 'muse' || provider === 'antigravity') && hasAppBridge())
}

/**
 * Why an app.* request is refused, or null. Every app.* method answers as the
 * thread its `sessionId` names, so the request must carry that thread's own
 * bridge token as `appToken`: only the bridge the app spawned for the thread
 * holds it. A caller naming another thread's id, or none, is refused; with no
 * bridge set up, every app.* call is. Other methods pass.
 */
export function bridgeCallRefusal(method: string, params: unknown, info: AppBridgeInfo | null = bridge, denied: (sessionId: string) => readonly string[] = harnessDeniedOf): string | null {
  const { sessionId, appToken } = (params ?? {}) as { sessionId?: unknown; appToken?: unknown }
  // A master's sister makes no bridge call but those her list names (none today): her one act is her own tool, not the bridge (docs/agents/sister.md).
  if ((method.startsWith('app.') || method.startsWith('mac.')) && typeof sessionId === 'string' && registry?.sisterOf(sessionId)) return sisterMethodRefusal(method)
  // A review seat reports and does nothing else: no Mac, no other thread, no Work, no add-on, no page (reviews/engine.ts).
  if (typeof sessionId === 'string' && isReviewSeat(sessionId) && (method.startsWith('mac.') || (method.startsWith('app.') && method !== 'app.reportReview'))) return `forbidden: ${method} is not available to a reviewer`
  // The Mac bridge's calls (mac.run, mac.writeFile, …) are its own token's; a narrowed thread makes none of them.
  if (method.startsWith('mac.')) return typeof sessionId === 'string' && (denied(sessionId).length || isFenced(sessionId)) ? `forbidden: ${method} is not available to this thread` : null
  if (!method.startsWith('app.')) return null
  if (typeof sessionId !== 'string' || !info?.tokens.check(sessionId, appToken)) return `forbidden: ${method} needs the calling thread's own app token`
  // A fenced model-test attempt makes only the calls its fence lists (modelTests/fence.ts), whatever its bridge lists.
  if (isFenced(sessionId)) return trialMethodRefusal(method)
  // A thread a pillar narrowed (a mail chat) keeps only the calls narrowing.ts lists: no thread or agent of its own, no app or desktop change.
  return denied(sessionId).length ? narrowedMethodRefusal(method) : null
}

/** A thread of a job reaches a computer's desktop (the bridge's tools, bridged computer use) unless he turned that computer off in the job's settings; any other thread as its bridge says. */
function farDesktopOk(sessionId: string): boolean {
  const session = registry?.get(sessionId)
  if (!session || !fencedSession(session)) return true
  // Offered while any computer may be used; the one a call goes to is judged at the call (macTools.ts, computer/bridge.ts).
  return mayUseFarDesktop(session, null)
}

/**
 * Does this thread get the computer tools, and COMPUTER_MECHANICS with them?
 * Computer use runs on this host, or the thread's Mac bridge names a Mac that
 * offers it, and the thread's harness reaches the app server: claude in
 * process, codex, Muse and agy through the app bridge. A cursor thread gets neither.
 */
export function offersComputerTools(
  session: Pick<SessionMeta, 'provider'> & { id?: string },
  host: ComputerHost | null = computerHooks.current,
  bridged: (session: { id?: string }) => boolean = (s) => !!s.id && !!computerBridgeHooks.current?.offered(s.id) && farDesktopOk(s.id)
): boolean {
  // Never a fenced model-test attempt's: it drives no computer (modelTests/fence.ts).
  if (session.id && isFenced(session.id)) return false
  if (!host?.available() && !bridged(session)) return false
  return reachesAppTools(session.provider)
}

/**
 * COMPUTER_MECHANICS for this thread (computer/prompts.ts), or '' when it
 * gets no computer tools. Read once: claude's system prompt (mechanicsFor and
 * the driver's fallback for a subagent), codex's and Muse's first message.
 */
export function computerMechanicsFor(session: SessionMeta, host: ComputerHost | null = computerHooks.current): string {
  if (!offersComputerTools(session, host)) return ''
  // Claude's tools are in process and four, behind tool search unless loaded at spawn (§27.11); the bridge (Codex, Muse) also lists computer_result
  const claude = session.provider === 'claude'
  // the words of the host the tools act on: this one's when computer use is local, else the Mac's across the bridge (§29.5)
  const platform = host?.available() ? localComputerPlatform() : 'mac'
  return renderComputerMechanics({ ...wordsFor(session), search: claude && !eagerComputer(session, host), provenance: provenanceOf(session), held: !claude, platform })
}

/** The code tools' methods: merge, a merge review's findings, a batch's gate and landing rules. A Work thread is listed none of them, by any harness, but a Work master its `batch_rules`. A Work plan completes as a code plan does (`plan_complete` is not among them). */
export const WORK_HIDDEN_METHODS: ReadonlySet<string> = new Set(['app.linksPropose', 'app.mergeBranch', 'app.reportFindings', 'app.batchGate', 'app.deployWatch', 'app.batchRules', 'app.moveThread', 'app.reviewRequest', 'app.reviewRead'])

/** merge_branch from a thread in a job that has no repo open to change. */
export const NO_REPO_OPEN = 'refused: this thread has no repo open to change, so there is no branch to land. Open one with repo_open first.'

/** What a job's master has only where he started it (`workBridgeRefusal`, `batchToolsFor`). */
const WHOLE_MASTER_METHODS: ReadonlySet<string> = new Set(['app.batchGate', 'app.deployWatch', 'app.moveThread'])

/**
 * Why a Work thread's app.* call is refused, or null: the code tools are not a Work thread's, whichever harness asks
 * unless it is listed them (work/apptools.test.ts holds the lists and this check together): a Work master keeps
 * `batch_rules`, for the batch of code threads it started across a link (its steps are his alone). A marked code thread lands its own branch and plans
 * (`codeToolsHidden`, docs/agents/workspace-links.md).
 */
export function workBridgeRefusal(method: string, params: unknown, get: (sessionId: string) => Pick<SessionMeta, 'scope' | 'isMaster' | 'parentId' | 'linkFrom' | 'openedRepo'> & Partial<Pick<SessionMeta, 'agentType'>> | null | undefined): string | null {
  if (!WORK_HIDDEN_METHODS.has(method)) return null
  const { sessionId } = (params ?? {}) as { sessionId?: unknown }
  const caller = typeof sessionId === 'string' ? get(sessionId) : undefined
  if (method === 'app.linksPropose') return canPropose(caller) ? null : refusesProposal
  if (!caller || !fencedSession(caller)) return null
  // A chat that may pin itself is listed the batch's tools too: batch.ts tells it that it is no master yet.
  const batch = caller.isMaster ? !caller.parentId : mayPin({ ...caller, id: sessionId as string } as SessionMeta)
  // The gate early, the box's deploy and a move are a job's master's as any master's where he started it (work/scope.ts
  // `wholeMaster`); batch.ts asks the same again.
  if (WHOLE_MASTER_METHODS.has(method) && (!codeToolsHidden(caller) || batch))
    return wholeMaster(get as Parameters<typeof wholeMaster>[0], { ...caller, id: sessionId as string }) ? null : `refused: ${method} is for a master he started, or one a master of his started; a thread of the job started this one`
  // Council reads a job's branch inside the job's fence (reviews/engine.ts).
  if ((method === 'app.reviewRequest' || method === 'app.reviewRead') && caller.agentType !== 'reviewer') return null
  if (!codeToolsHidden(caller, method)) return null
  if (method === 'app.batchRules' && batch) return null
  // Listed from the start to a thread that may open a repo (the bridge's `listNow`): it hears what is missing.
  if (method === 'app.mergeBranch' && caller.agentType !== 'reviewer') return NO_REPO_OPEN
  return `refused: ${method} is not a tool of a job's thread`
}

/**
 * What the bridge is told of a fenced thread (scripts/app-mcp-bridge.mjs `listedTools`): a Work thread its scope (with
 * `TEMP_CODE_MASTER`, a Work master is listed its batch's rules); a marked code thread that it is one. `whole`: a master
 * he started, or a chat of his that may pin itself, which is listed the early gate, the deploy watch and the move.
 * `TEMP_CODE_REVIEWS=repo`: the reviews come with a repo it may open. `TEMP_CODE_NARROWED`: a mail chat, which opens none.
 */
export function workScopeEnv(session: (Pick<SessionMeta, 'scope' | 'linkFrom' | 'openedRepo'> & Partial<Pick<SessionMeta, 'id' | 'isMaster' | 'parentId' | 'agentType'>>) | null | undefined, whole = false): Record<string, string> {
  if (!session || !fencedSession(session)) return {}
  return {
    TEMP_CODE_SCOPE: codeToolsHidden(session) ? 'work' : 'marked',
    ...(opensRepo(session) ? { TEMP_CODE_REPO_OPEN: '1' } : {}),
    ...(whole ? { TEMP_CODE_WHOLE_MASTER: '1' } : {}),
    ...(session.id && mayAskReviews(session as SessionMeta) ? { TEMP_CODE_REVIEWS: offersReviewTools(session as SessionMeta) ? '1' : 'repo' } : {}),
    ...(session.id && harnessDeniedOf(session.id).length ? { TEMP_CODE_NARROWED: '1' } : {})
  }
}

/** MCP server entry for a codex thread's config override (config.toml
 *  shape: command/args/env). `computerImages`: whether a computer call's
 *  pictures come back as image parts (Muse and codex's measured default) or only as the file's line
 *  (the isolated codex steer/view proof modes). */
export function bridgeMcpConfig(sessionId: string, opts: { computerImages?: 'parts' | 'none' } = {}): Record<string, unknown> | null {
  if (!bridge) return null
  // A review seat's bridge carries its token and lists report_review alone: no Mac, computer, add-on or Work token.
  if (isReviewSeat(sessionId)) {
    return {
      command: bridge.command,
      args: [bridge.scriptPath],
      env: { ...bridge.env, TEMP_CODE_PORT: String(bridge.port), TEMP_CODE_SESSION: sessionId, TEMP_CODE_APP_TOKEN: bridge.tokens.tokenFor(sessionId), TEMP_CODE_REVIEW_SEAT: '1' }
    }
  }
  const row = registry?.get(sessionId)
  // Here where computer use runs, else a box thread whose Mac bridge offers it (computer/bridge.ts).
  const desktop = farDesktopOk(sessionId)
  const box = browserHooks.box
  const browserEnv = !box?.offered(sessionId) ? {}
    : !box.viaWork(sessionId) ? { TEMP_CODE_BROWSER_TOKEN: box.tokenFor(sessionId) }
    : row?.agentType === 'reviewer' ? { TEMP_CODE_BROWSER_REVIEW: '1' } : {}
  const trial = isFenced(sessionId)
  const computer = trial
    ? null
    : computerHooks.current?.available()
    ? computerHooks.current
    : desktop && computerBridgeHooks.current?.offered(sessionId) && computerBridgeHooks.tokens
      ? { tokens: computerBridgeHooks.tokens }
      : null
  return {
    command: bridge.command,
    args: [bridge.scriptPath],
    env: {
      ...bridge.env,
      TEMP_CODE_PORT: String(bridge.port),
      TEMP_CODE_SESSION: sessionId,
      // The thread's own token: the server answers an app.* call only for the thread it was made for (bridgeCallRefusal).
      TEMP_CODE_APP_TOKEN: bridge.tokens.tokenFor(sessionId),
      // The providers its tools may name, fixed at spawn: the catalog's, less any this host does not offer (offeredProviders).
      TEMP_CODE_PROVIDERS: providerIds(row).join(','),
      // The Mac bridge's per-thread token, only while the thread's bridge is on (macTools.ts).
      ...(desktop && !trial ? (macToolsHooks.current?.bridgeEnv(sessionId) ?? {}) : {}),
      // A model-test attempt is listed its few tools alone (the bridge's TRIAL_TOOLS); the server refuses the rest.
      ...(trial ? { TEMP_CODE_TRIAL: '1' } : {}),
      // Fixed at spawn: a scope that gains its first add-on or loses its last reboots the harness at its next turn (addons/scopeFlip.ts).
      ...(addons?.hasAddons(sessionId) ? { TEMP_CODE_ADDONS: '1' } : {}),
      // Work's tools, fixed at spawn like the rest: only a thread whose scope has them carries the token (work/ctx.ts).
      ...workBridgeEnv(sessionId),
      ...browserEnv,
      // A Work thread says so to its bridge, which lists less for it (the code tools: merge, plan, batch gate); a marked
      // code thread keeps the code tools but the gate early (docs/agents/workspace-links.md).
      ...workScopeEnv(row, !!row && (isMaster(row) || mayPin(row)) && isWhole(row)),
      ...(offersProposal(row) ? { TEMP_CODE_LINKS_PROPOSE: '1' } : {}),
      // A prototype is listed pin_look and build_look (the bridge's PROTOTYPE_TOOLS), fixed at spawn: a retype reboots the harness.
      ...(isPrototype(row) ? { TEMP_CODE_PROTOTYPE: '1' } : {}),
      // A master is listed its batch's tools, needs_you and plan_threads (the bridge's BATCH_TOOLS, MASTER_TOOLS), a Work master of
      // the code tools only batch_rules; fixed at spawn like the rest. A pin later puts the harness down for the next turn (sessions.ts heardPin).
      ...(row && isMaster(row) ? { TEMP_CODE_MASTER: '1' } : {}),
      // A chat that may pin itself (a code chat, a Work chat) is listed the batch's tools, as Claude's lists them deferred: its pin lands mid-turn (batchToolsFor).
      ...(row && mayPin(row) ? { TEMP_CODE_MAY_PIN: '1' } : {}),
      // report_findings, a merge reviewer's alone: known on the row at create, before the eager boot (mergeReview.ts).
      ...(row?.agentType === 'reviewer' ? { TEMP_CODE_REVIEWER: '1' } : {}),
      // ask_user_question, for a harness with no question tool of its own (asksThroughBridge).
      ...(row && asksThroughBridge(row.provider) ? { TEMP_CODE_ASK: '1' } : {}),
      // A thread whose workspace has a link is listed app_linked_workspaces (docs/agents/workspace-links.md).
      ...(registry && row && hasLinks(registry, row) ? { TEMP_CODE_LINKED: '1' } : {}),
      // The browser's tools, fixed at spawn as Claude's are: where this thread's pages can open, here or on a linked computer
      // (browser/bridgeTools.ts). The bridge lists them from app.browserTools; a picture rides as computer pictures do.
      ...(row && browserRouteOf(row, (id) => registry?.get(id)) ? { TEMP_CODE_BROWSER: '1', TEMP_CODE_BROWSER_IMAGES: opts.computerImages ?? 'none' } : {}),
      // The server tools, listed from app.serverTools (servers/tools.ts).
      ...(row && offersServerTools(row) ? { TEMP_CODE_SERVERS: '1' } : {}),
      // The computer tools, on a Mac only: the thread's own token, so its bridge never acts as another thread (computer/rpc.ts).
      ...(computer
        ? { TEMP_CODE_COMPUTER_TOKEN: computer.tokens.tokenFor(sessionId), TEMP_CODE_COMPUTER_IMAGES: opts.computerImages ?? 'none' }
        : {})
    },
    // wait_for_agent sleeps until a subagent settles — codex must not
    // kill the call with its default per-tool timeout.
    tool_timeout_sec: 86_400
  }
}

/**
 * Whether a provider's threads ask him through the bridge's ask_user_question (its `TEMP_CODE_ASK`): one whose harness
 * has no question tool of its own. Claude has AskUserQuestion, Codex and Muse request_user_input; agy's own ask_question
 * prints its options and ends the turn with no card (docs/agents/antigravity.md "Questions").
 */
export const asksThroughBridge = (provider: SessionMeta['provider']): boolean => provider === 'antigravity'

/**
 * How long one ask_user_question call waits before it answers that he has not yet: agy ends an MCP call at its own limit
 * (callHold.ts), so a call returns well before that and the model calls again, which picks up the same card
 * (sessions.ts askQuestions).
 */
export const ASK_HOLD_MS = CALL_HOLD_MS

/** The answer of an app tool call that was let go of (callHold.ts), into its thread as a report: it wakes an idle one. */
export function lateToolAnswer(sessionId: string, answer: LateAnswer): void {
  const meta = registry?.get(sessionId)
  if (!meta || meta.archived) return
  registry!.deliverAgentReport(sessionId, { agentId: 'tool', title: answer.tool, status: answer.failed ? 'failed' : 'done', text: answer.text })
}

/** What the model reads when a call's hold ran out with the card still open. */
export const ASK_STILL_OPEN =
  'No answer yet: the question is still open on the user\'s screen. Call ask_user_question again with exactly the same questions to keep waiting; that picks up the same card and asks nothing new.'

/** The calls of ask_user_question waiting on his answer, by `<sessionId>\0<call>`: app.askCancel aborts one. */
const askCalls = new Map<string, AbortController>()

type AskedQuestions = Parameters<SessionRegistry['askQuestions']>[1]

/** What ask_user_question was given, as the card's questions, or why it is refused. */
export function askedQuestions(raw: unknown): AskedQuestions | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'refused: give questions, one to four of them.'
  if (raw.length > 4) return `refused: that is ${raw.length} questions; ask four at most, the rest in a later call.`
  const questions: AskedQuestions = []
  for (const q of raw as { question?: unknown; header?: unknown; options?: unknown; multiSelect?: unknown }[]) {
    const question = typeof q?.question === 'string' ? q.question.trim() : ''
    if (!question) return 'refused: every question needs its words in `question`.'
    const options = Array.isArray(q.options)
      ? (q.options as { label?: unknown; description?: unknown }[]).flatMap((o) =>
          typeof o?.label === 'string' && o.label.trim() ? [{ label: o.label.trim(), ...(typeof o.description === 'string' && o.description.trim() ? { description: o.description.trim() } : {}) }] : []
        )
      : []
    if (options.length < 2 || options.length > 4) return `refused: "${question}" needs two to four options, each with a label.`
    const header = typeof q.header === 'string' && q.header.trim() ? q.header.trim().slice(0, 12).trim() : undefined
    questions.push({ question, ...(header ? { header } : {}), multiSelect: q.multiSelect === true, allowFreeform: true, options })
  }
  return questions
}

/** His answers as the model reads them: each question with what he picked or typed. */
export function askAnswerText(questions: AskedQuestions, answers: string[][] | null | 'waiting'): string {
  if (answers === 'waiting') return ASK_STILL_OPEN
  if (!answers) return 'No answer: the question was withdrawn. Carry on with your best judgment.'
  const lines = questions.map((q, i) => `- ${q.question} → ${answers[i]?.length ? answers[i].join(', ') : '(no answer)'}`)
  return `The user answered:\n${lines.join('\n')}`
}

/**
 * ask_user_question (the bridge's ASK_TOOLS): the questions as a card through the registry's question path
 * (sessions.ts askQuestions), held until he, Away, the ask-nothing rule, a message of his or a master's answer_agent
 * settles it. A call waits ASK_HOLD_MS at most; app.askCancel, or the bridge's request closing, lets go of the call
 * and leaves the card for the next call or the turn's end.
 */
export async function appAskUser(reg: Pick<SessionRegistry, 'askQuestions'>, caller: SessionMeta, args: { call: string | number; questions: unknown }): Promise<string> {
  if (!asksThroughBridge(caller.provider)) return 'refused: ask with your own question tool.'
  const questions = askedQuestions(args.questions)
  if (typeof questions === 'string') return questions
  const key = `${caller.id}\0${args.call}`
  const control = new AbortController()
  askCalls.get(key)?.abort()
  askCalls.set(key, control)
  try {
    return askAnswerText(questions, await reg.askQuestions(caller.id, questions, { signal: control.signal, holdMs: ASK_HOLD_MS }))
  } finally {
    if (askCalls.get(key) === control) askCalls.delete(key)
  }
}

/** app.askCancel: the bridge's call was cancelled; its card goes. False when no such call waits. */
export function appAskCancel(caller: SessionMeta, args: { call: string | number }): boolean {
  const control = askCalls.get(`${caller.id}\0${args.call}`)
  control?.abort()
  return !!control
}

/** The thread tools' words, as a model reads them (scripts/app-mcp-bridge.mjs says the same; lane N2 added hosts and query). */
export const LIST_THREADS_DESCRIPTION = "This project's threads: id, title, type, status, model, plan, transcript, last activity."
export const FLEET_HOSTS_PARAM = "'all': his other computers' too"
export const FLEET_QUERY_PARAM = 'A title or words to find on his computers'
export const READ_THREAD_DESCRIPTION = "A thread's digest, dialogue and tool actions; `<host>:<id>` for one on his other computers."

/** One thread as app_list_threads lists it, with what the read rule gives of it (work/scope.ts `readAnswer`). Its paths
 *  (a plan, a transcript) come only where the older fence gives them: a read through this door is a digest, never a file
 *  (A R8-S1, R9-S5). */
const threadRow = (s: SessionMeta, reader: SessionMeta, facts: ReturnType<typeof scopeFactsOf>, reach: Exclude<Reach, 'state'>): Record<string, unknown> => {
  const files = withinFence(facts, reader, s) && (!fencedSession(s) || fencedSession(reader))
  return {
    threadId: s.id,
    title: s.title,
    threadType: s.threadType,
    status: s.status,
    model: `${s.provider} · ${s.model}`,
    ...(s.planPath && files ? { planPath: s.planPath } : {}),
    // Whole: a thread in a private worktree has no .temp-code of its own.
    ...(files ? { transcript: join((s.projectId ? facts.project(s.projectId)?.cwd : null) ?? s.cwd, mirrorRelPath(s)) } : {}),
    updated: new Date(s.updatedAt).toISOString(),
    ...(typeof reach === 'object' ? { material: materialLineOf(reach.job) } : {})
  }
}

// ── registry-level operations (shared by the MCP tools and, later, the
// app.* WS methods the codex/cursor bridge calls) ─────────────────────

/** Whether a thread is of the workspace a thread with no project of its own is in: the same one, or across a link he
 *  made (a job and its repos are one workspace). A thread outside every workspace has no such bound. */
function besideIt(facts: ReturnType<typeof scopeFactsOf>, caller: SessionMeta): (s: SessionMeta) => boolean {
  const own = workspaceOfSession(facts, caller)
  if (!own) return () => true
  return (s) => {
    const its = workspaceOfSession(facts, s)
    return !!its && (its.id === own.id || workspacesLinked(facts, sideOf(facts, own), sideOf(facts, its)))
  }
}

/** This host's threads for a list: those of the caller's project that the read rule lets it read (every project's with
 *  `allProjects`; its workspace's for a thread with no project), and a line for each job that keeps its own. */
async function listedHere(reg: SessionRegistry, caller: SessionMeta, allProjects: boolean) {
  const facts = scopeFactsOf(reg)
  const reader = reg.get(caller.id) ?? caller
  const near = reader.projectId ? (s: SessionMeta) => s.projectId === reader.projectId : besideIt(facts, reader)
  const { seen, kept } = await judged(reg, reader, reg.list().filter((s) => !s.parentId && !s.archived && (allProjects || near(s))))
  return { rows: seen.map(([s, r]) => ({ status: s.status, updatedAt: s.updatedAt, row: () => threadRow(s, reader, facts, r) })), kept }
}

/**
 * app_list_threads on this host (`listedHere`), each with its own title: live threads first, then the newest, as many as
 * the caller's harness takes whole (fleet/find.ts `fittedList`). A note says how many are left out and how to find them.
 */
export async function appListThreads(reg: SessionRegistry, caller: SessionMeta, allProjects: boolean): Promise<Record<string, unknown>[]> {
  const { rows, kept } = await listedHere(reg, caller, allProjects)
  return fittedList(caller.provider, rows.sort(liveFirst).map((r) => r.row()), kept)
}

/** The threads of `candidates` the reader may read, with what it reads of each, and a line a job for the ones kept from it. */
async function judged(reg: SessionRegistry, reader: SessionMeta, candidates: readonly SessionMeta[]): Promise<{ seen: [SessionMeta, Exclude<Reach, 'state'>][]; kept: string[] }> {
  const answers = await Promise.all(candidates.map(reg.readPass(reader)))
  return {
    seen: answers.flatMap((a, i): [SessionMeta, Exclude<Reach, 'state'>][] => (a.reach === 'state' ? [] : [[candidates[i]!, a.reach]])),
    kept: keptLines(answers)
  }
}

/** A far thread's row: its computer named, no transcript path (the file is on that computer). */
const fleetRow = (r: FleetThreadRow): Record<string, unknown> => ({
  threadId: r.threadId,
  computer: r.hostName,
  title: r.title,
  threadType: r.threadType,
  status: r.status,
  model: r.model,
  updated: r.updated,
  ...(r.job ? { material: r.job } : {})
})

/** The computers a fleet ask could not reach, in a line each. */
const missedRows = (missed: readonly FleetMissed[]): string[] => missed.map((m) => `${m.hostName}: ${m.why}`)

/**
 * app_list_threads with `hosts: 'all'` (lane N2): this host's threads and every other computer's of his that this
 * thread may read, each judged on its own host by the reader's fence, in one list held to the same length. One linked
 * project, or every project with `allProjects`; a project with no copy on another computer has no far rows.
 */
export async function appListFleetThreads(reg: SessionRegistry, caller: SessionMeta, allProjects: boolean): Promise<Record<string, unknown>> {
  const linkId = caller.projectId ? (reg.getProject(caller.projectId)?.linkId ?? null) : null
  // A thread with no project has none to match on another computer: it lists every project there.
  const all = allProjects || !caller.projectId
  if (!fleet || (!all && !linkId)) return { threads: await appListThreads(reg, caller, allProjects) }
  let a: FleetAnswer
  try {
    a = await fleet.ask(reg.get(caller.id) ?? caller, { op: 'list', linkId: all ? null : linkId })
  } catch (err) {
    return { threads: await appListThreads(reg, caller, allProjects), notReached: [err instanceof Error ? err.message : String(err)] }
  }
  if (a.op !== 'list') return { threads: await appListThreads(reg, caller, allProjects) }
  const here = await listedHere(reg, caller, allProjects)
  const rows = [...here.rows, ...a.rows.map((r) => ({ status: r.status, updatedAt: Date.parse(r.updated), row: () => fleetRow(r) }))].sort(liveFirst)
  // A computer that gave as many as it gives may hold more than it said.
  const from = new Map<string, number>()
  for (const r of a.rows) from.set(r.host, (from.get(r.host) ?? 0) + 1)
  const full = [...from.values()].some((n) => n >= FLEET_LIST_MAX)
  const beside = a.missed.length ? { notReached: missedRows(a.missed) } : {}
  return { threads: fittedList(caller.provider, rows.map((r) => r.row()), [...here.kept, ...(a.kept ?? [])], full, beside), ...beside }
}

/**
 * app_list_threads with `query` (lane N2): threads on this host and on his other computers, one hit a thread. The ones
 * whose title answers come first, from every computer (fleet/find.ts), then the ones whose words do, each with its best
 * row. A thread the caller may not read is never searched, and each job that kept its threads out is named.
 */
export async function appSearchThreads(reg: SessionRegistry, caller: SessionMeta, query: string): Promise<Record<string, unknown>> {
  const q = query.trim()
  if (!q) return { hits: [] }
  if (!fleet) return { hits: [], notReached: ['search is not ready on this host'] }
  const reader = reg.get(caller.id) ?? caller
  const { seen, kept } = await judged(reg, reader, reg.list().filter((s) => !s.parentId && !s.archived).sort((a, b) => b.updatedAt - a.updatedAt))
  const reach = new Map(seen.map(([s, r]) => [s.id, r]))
  const [found, far] = await Promise.all([
    fleet.searchHere(q, [...reach.keys()]),
    fleet.ask(reader, { op: 'search', query: q }).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
  ])
  const here = hitsOf(q, seen.map(([s]) => s), found).map(({ thread: s, snippet, ts }) => {
    const r = reach.get(s.id)
    return { threadId: s.id, title: s.title, ...(snippet ? { snippet } : {}), at: new Date(ts).toISOString(), ...(typeof r === 'object' ? { material: materialLineOf(r.job) } : {}) }
  })
  if (typeof far === 'string') return { hits: here, notReached: [far], ...(kept.length ? { notSearched: kept } : {}) }
  const hits = far.op === 'search' ? far.hits.map((h) => ({ threadId: h.threadId, computer: h.hostName, title: h.title, ...(h.snippet ? { snippet: h.snippet } : {}), at: h.at, ...(h.job ? { material: h.job } : {}) })) : []
  const missed = far.op === 'search' ? far.missed : []
  const notSearched = [...new Set([...kept, ...(far.op === 'search' ? (far.kept ?? []) : [])])]
  return { hits: titlesFirst<{ title: string }>(q, [...here, ...hits]), ...(missed.length ? { notReached: missedRows(missed) } : {}), ...(notSearched.length ? { notSearched } : {}) }
}

/** A thread's digest as a thread reads it: a guest link's address in it (one he pasted) reads as its chip. */
export async function appReadThread(reg: SessionRegistry, threadId: string, caller?: SessionMeta): Promise<string | null> {
  const digest = await readThreadDigest(reg, threadId, caller)
  return digest === null ? null : maskGuestAddresses(digest)
}

async function readThreadDigest(
  reg: SessionRegistry,
  asked: string,
  caller?: SessionMeta
): Promise<string | null> {
  // "<id>@<seq>": the thread around one message, the reference a message sent on carries (shared/forward.ts).
  const { threadId, seq } = reg.get(asked) ? { threadId: asked, seq: null } : splitRefId(asked)
  // A `<host>:<id>` thread this caller started or spawned on another host:
  // its rows come over the link (crossHostAgents.ts) and read like a digest.
  // Any other far thread is read through the box (below) when this host has the fleet.
  if (caller && crossHost?.isRemote(threadId) && (!fleet || crossHost.supervises(caller, threadId))) {
    const r = await crossHost.events(caller, threadId, seq === null ? 0 : Math.max(0, seq - AROUND_ROWS), CROSS_HOST_EVENTS_MAX)
    if (typeof r === 'string') return r
    // Its host asked the one reach rule: a Work thread's words come under the line naming its job.
    const body = seq === null ? remoteDigest(threadId, r) : remoteAround(threadId, r, seq)
    return r.material ? `${r.material}\n\n${body}` : body
  }
  // A sister is no thread: no other thread may read her, whatever id it names (docs/agents/sister.md).
  const meta = reg.sisterOf(threadId) ? null : reg.get(threadId)
  // A `<host>:<id>` thread on another of his computers, read through the box inside this thread's fence (lane N2).
  const far = !meta && caller && fleet ? farThreadOf(threadId) : null
  if (far) {
    try {
      const r = await fleet!.ask(reg.get(caller!.id) ?? caller!, { op: 'read', host: far.environmentId, sessionId: far.sessionId, ...(seq === null ? {} : { seq }) })
      if (r.op !== 'read') return null
      let digest = r.digest
      if (digest.length > INLINE_DIGEST_MAX_CHARS) digest = `_[earlier turns trimmed]_\n\n…${digest.slice(-INLINE_DIGEST_MAX_CHARS)}`
      return r.material ? `${r.material}\n\n${digest}` : digest
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }
  if (!meta) return null
  // The one read rule (work/scope.ts `readAnswer`): a thread that carries a job reads under the line naming it
  // (docs/agents/workspace-links.md "Who reads what"); a refusal names the job and his switch.
  const read = caller ? await reg.readAnswerOf(caller, meta) : ({ reach: 'words' } as const)
  if (read.reach === 'state') return `refused: thread "${threadId}" ${readRefusal(read)}. app_list_threads lists the threads it may read.`
  const reached = read.reach
  let digest = seq === null ? threadDigest(reg, meta) : threadDigestAround(reg, meta, seq, INLINE_DIGEST_MAX_CHARS)
  if (digest.length > INLINE_DIGEST_MAX_CHARS) {
    digest = `_[earlier turns trimmed]_\n\n…${digest.slice(-INLINE_DIGEST_MAX_CHARS)}`
  }
  return reached === 'words' ? digest : `${materialLineOf(reached.job)}\n\n${digest}`
}

/** A `<host>:<id>` thread id, or null for a local id or a malformed one. */
function farThreadOf(threadId: string): { environmentId: string; sessionId: string } | null {
  try {
    return decodeAgentId(threadId)
  } catch {
    return null
  }
}

/** The file a tool call wrote or saved, by the input keys the harnesses use (Write, Edit, apply_patch's path, a screenshot's path). */
export function writtenPathOf(name: string, input: unknown): string | null {
  if (!input || typeof input !== 'object') return null
  const i = input as Record<string, unknown>
  // Absolute on this host or on a Windows host (C:\… or C:/…).
  const key = ['file_path', 'path', 'filePath', 'notebook_path', 'output_path', 'save_path', 'screenshot_path'].find((k) => typeof i[k] === 'string' && /^(\/|[A-Za-z]:[\\/])/.test(i[k] as string))
  if (!key) return null
  const writes = /write|edit|save|create|patch|screenshot|notebook|put/i.test(name)
  return writes ? (i[key] as string) : null
}

/**
 * The rows of a thread on another host as the same kind of digest:
 * dialogue plus one-line tool actions, then the files it left on its host
 * (what it wrote by tool call, and what sits in its attachments directory:
 * screenshots, notes), each named with the host, so `mac_fetch_file` or a
 * thread there can pull them.
 */
export function remoteDigest(threadId: string, r: ThreadEventsResult): string {
  const host = threadId.slice(0, Math.max(0, threadId.indexOf(':')))
  const { lines: body, written } = remoteLines(r.rows)
  const lines: string[] = [`_${threadId} on host ${host} · status ${r.status} · ${r.rows.length} rows (through seq ${r.lastSeq})_`, '', ...body]
  const files = [...written, ...(r.attachments ?? []).filter((p) => !written.includes(p))]
  if (files.length) {
    lines.push('', `**Files on host ${host}** (paths there; a Mac path is fetched with mac_fetch_file, a box path read by a thread on the box):`)
    for (const f of files) lines.push(`- ${f}`)
  }
  let digest = lines.join('\n')
  if (digest.length > INLINE_DIGEST_MAX_CHARS) digest = `_[earlier turns trimmed]_\n\n…${digest.slice(-INLINE_DIGEST_MAX_CHARS)}`
  return digest
}

/**
 * A thread on another host around one row (`"<host>:<id>@<seq>"`, the
 * reference a message sent on carries): the dialogue up to and with the row,
 * then what followed, each side cut to half the cap on the side away from
 * the row, as a local read is (mirror.ts threadDigestAround). The cut is of
 * the text as drawn, and the files list stays out, so nothing after the row
 * can push it from the answer.
 */
export function remoteAround(threadId: string, r: ThreadEventsResult, seq: number): string {
  const half = Math.floor(INLINE_DIGEST_MAX_CHARS / 2) - 300
  let before = remoteLines(r.rows.filter((row) => row.seq <= seq)).lines.join('\n').trimEnd()
  let after = remoteLines(r.rows.filter((row) => row.seq > seq)).lines.join('\n').trimEnd()
  if (before.length > half) before = `_[earlier turns trimmed]_\n\n…${before.slice(-half)}`
  if (after.length > half) after = `${after.slice(0, half)}…\n\n_[later turns trimmed]_`
  return [`_${threadId} around row ${seq}: the dialogue up to it, then what followed · status ${r.status}_`, before, `_[row ${seq} ends above; what followed:]_`, after || '_(nothing yet)_'].join('\n\n')
}

/** A far thread's rows as digest lines, and the files its tool calls wrote. */
function remoteLines(rows: ThreadEventsResult['rows']): { lines: string[]; written: string[] } {
  const lines: string[] = []
  const written: string[] = []
  for (const { event } of rows) {
    const e = event as { type?: string; text?: string; delta?: boolean; name?: string; input?: unknown; message?: string; status?: string; parentCallId?: string }
    switch (e.type) {
      case 'user-text':
        lines.push(`**User:** ${e.text ?? ''}`, '')
        break
      case 'assistant-text':
        if (!e.delta && !e.parentCallId && e.text) lines.push(e.text, '')
        break
      case 'tool-call': {
        if (e.name) lines.push(`- ${toolLine(e.name, e.input)}`)
        const path = e.name ? writtenPathOf(e.name, e.input) : null
        if (path && !written.includes(path)) written.push(path)
        break
      }
      case 'error':
        lines.push(`_error: ${e.message ?? ''}_`, '')
        break
      case 'status':
        if (e.status && e.status !== 'running' && e.status !== 'starting') lines.push(`_status: ${e.status}_`, '')
        break
    }
  }
  return { lines, written }
}

export interface StartThreadArgs {
  /** Pinned to this computer (`environmentId: "here"`, its own id, a run plan thread set to here): never placed by load. Set by the host, not a tool field. */
  here?: true
  /** Placement by load chose `environmentId` for this start, and why: set by the host on its own second pass, never a tool field. */
  placedBy?: string
  /** Why the computer it goes to was chosen for it (placement by load), said on the thread there. Set by the host. */
  placed?: string
  /** Started here only because no computer took it: the app may still move it for load later. Set by the host. */
  free?: true
  linkedTask?: LinkedTask
  threadType: ThreadType
  provider: ProviderId
  model?: string
  reasoning?: string
  projectId?: string
  planPath?: string
  seedThreadIds?: string[]
  firstMessage: string
  title?: string
  /** Claude models with a 1M window only; refused for anything else. */
  context1m?: boolean
  /** Start it on another host: `mac`, `any`, or an environment id (crossHostAgents.ts). */
  environmentId?: string
  /** What the host must have (placement.ts); with no environmentId, a Mac is picked, or any computer for `windows` or `linux`. */
  needs?: string[]
  /** From a master: a sibling batch thread this one waits for (carried; the scheduler acts on it). */
  after?: string
  /** Another workspace of the job: the job itself or a repo linked to it (docs/agents/workspace-links.md). */
  workspaceId?: string
  /** Born pinned as a master, as `session.create {master: true}` makes one (docs/agents/master-threads.md). */
  master?: boolean
  /** With `master`: a successor of this master, as "New master from this…" makes one (masterSuccessor.ts). */
  from?: string
  /** In a master's batch: the recipe row that picks the model when the call names none (standingRules.ts roleOfStart). */
  role?: RuleRole
  /**
   * A run plan's start (runPlan/runner.ts): the id the host named before the start, for the session made here or the
   * `childId` of one on another host, so a restart can tell whether it happened. Never in a tool's schema.
   */
  plannedId?: string
}

/** app_start_thread's `role`, here and in the bridge (scripts/app-mcp-bridge.mjs). */
export const ROLE_PARAM_DESCRIPTION = "The recipe row when you name no model; default by threadType."

/** app_start_thread's `master`, here and in the bridge (scripts/app-mcp-bridge.mjs). */
export const MASTER_PARAM_DESCRIPTION = 'Start it as a master thread, one that starts and supervises a batch of threads; ask for one only when the work needs a batch. This host only. From a master: a sub-master, whose batch lands only.'

/** app_start_thread's `from`, here and in the bridge (scripts/app-mcp-bridge.mjs). */
export const FROM_PARAM_DESCRIPTION = "With master: the master this one follows, taking its rules, steps, notes and folder."

/** The most of a plan a start to another computer carries: past it, the build starts where the file is. */
export const PLAN_SENT_MAX = 150_000

/**
 * The plan a start on another computer builds from, as text, since that computer has no copy of the file: the one it
 * names, or the starter's own when it is a planner starting a build. Null with none; a refusal in words when the path
 * is no plan this thread may hand on. Only a planning thread's own file goes, one this thread reaches: into a job or
 * Work Chats, a plan of that place alone, as a build here is held to (`workPlanRefusal`).
 */
function planSent(reg: SessionRegistry, caller: SessionMeta, args: StartThreadArgs, into: { job: WorkspaceMeta | null | 'elsewhere' } | 'repo'): { path: string; text: string } | string | null {
  // A planner's own plan goes unnamed where a start here would take it: in its own place, never across into a job.
  const own = args.threadType === 'implementation' && caller.threadType === 'planning' && (into === 'repo' || sessionScopeOf(caller) === 'work')
  const path = args.planPath ?? (own ? caller.planPath : null)
  if (!path) return null
  if (into !== 'repo' && into.job === 'elsewhere') return `refused: ${path} cannot be checked as a plan of that job from this computer. Leave planPath out, or start the build where the job lives.`
  const facts = scopeFactsOf(reg)
  const planners = reg.list().filter((s) => (s.threadType === 'planning' || s.threadType === 'project-plan') && s.planPath === path && (s.id === caller.id || withinFence(facts, caller, s)) &&
    // a job's plan never goes to a thread outside its fence
    (fencedSession(caller) || into !== 'repo' || !fencedSession(s)))
  const ours = into !== 'repo' ? workPlanRefusal(facts, planners, into.job as WorkspaceMeta | null, path) : planners.length ? null : `refused: ${path} is not a plan a planning thread this thread reaches wrote. Leave planPath out, or name one.`
  if (ours) return ours
  try {
    const text = readFileSync(path, 'utf8')
    if (text.length > PLAN_SENT_MAX || withPlan(args.firstMessage, { path, text }).length > PLAN_SENT_MAX + 40_000) return `refused: the plan is ${text.length} characters, too long to send to another computer; start the build on this computer (environmentId: "here"). Nothing was started.`
    return { path, text }
  } catch {
    return `refused: the plan ${path} could not be read. Nothing was started.`
  }
}

/** A first message with its plan under it, for a computer that has no copy of the file. */
const withPlan = (message: string, plan: { path: string; text: string } | null): string =>
  plan ? `${message}\n\nThe plan to build, whole, from ${basename(plan.path)} on the computer that started this thread:\n\n${plan.text}` : message

/** Why `after` keeps a start on this host: thread.start carries no `after`, so the far thread would start at once. */
export const AFTER_HERE_ONLY = 'refused: after cannot ride to another host, and the thread would start there at once; start it on this host, or start it there once that thread is done. Nothing was started.'

/** `after` on a batch's start: a thread of the same batch on this host, else the refusal; null when it may be carried. */
function afterRefusal(reg: SessionRegistry, membership: { masterId: string } | {}, after: string | undefined): string | null {
  if (!after) return null
  if (!('masterId' in membership)) return "refused: after names a sibling in a master's batch, and this thread is in none; leave after out. Nothing was started."
  const sibling = reg.get(after)
  if (!sibling || (sibling.masterId !== membership.masterId && sibling.id !== membership.masterId))
    return `refused: after names "${after}", which is not a thread of this batch on this host; name one app_list_threads lists. Nothing was started.`
  return null
}

/** Why a master stays on this host: thread.start to another host carries no pin. */
export const MASTER_HERE_ONLY = 'refused: a master starts on this host only; leave environmentId out, or leave master out.'

/** Create a thread and kick it off exactly as if the user had — same
 *  preambles, plan seed, project context, thread-reference digests.
 *  Returns a corrective refusal string on invalid input. */
/** What app_start_thread answers when it does not refuse: a thread started, or a start whose answer never came
 *  (`pending`, crossHostAgents.ts `startThread`: it may have started, and its words say to check it), which no answer
 *  may call created. */
export interface StartedThread extends Partial<LinkedTaskReceipt> {
  threadId: string
  title: string
  host?: string
  cwd?: string
  cwdNote?: string
  status?: string
  typeNote?: string
  recipe?: string
  /** His playbook's lowest effort raised the start's effort: the words that say so. */
  floor?: string
  pending?: string
  /** Its host answered `starting`: the start is kept there and its thread still being placed. The words to say. */
  starting?: string
  /** Where placement put it and why (placement.ts), for a start with `mac` or `needs`. */
  placed?: string
  /** A thread that has its repo's tools and not its job's: why (work/links/rule.ts `noJobWords`). */
  job?: string
}

async function linkedTaskTool(reg: SessionRegistry, caller: SessionMeta, args: StartThreadArgs): Promise<StartedThread | string> {
  const { startLinkedTask, receiptOf, taskStatus, stillLinkedForRegistry } = await import('./work/links/task')
  const here = hostOf(scopeFactsOf(reg))
  const target = { host: args.environmentId ?? here, workspaceId: args.workspaceId ?? '', projectId: args.projectId ?? null }
  const local = target.host === here
  const request = { caller: { registry: reg, sessionId: caller.id }, task: args.linkedTask!, target, brief: args.firstMessage, run: args }
  const reconcileLinkedTask = async (entry: TaskBinding): Promise<LinkedTaskReceipt> => {
    if (!local) return crossHost ? crossHost.reconcileLinkedTask(entry) : receiptOf(entry, 'pending', 'The host is offline.')
    const parent = reg.get(caller.id)
    const child = reg.get(entry.childId)
    if (!child || !parent || child.masterId !== parent.id || child.startedBy !== parent.id || !marked(child) ||
        child.linkFrom?.workspaceId !== entry.job || child.linkFrom?.host !== here || child.projectId !== target.projectId ||
        workspaceOfSession(scopeFactsOf(reg), child)?.id !== target.workspaceId)
      return receiptOf(entry, 'refused', 'The linked child is no longer in this batch.')
    if ((await reg.reachOf(parent, child)) !== 'words' || !stillLinkedForRegistry(reg, entry)) return taskStatus(entry, child.status)
    if (child.status === 'running' || child.status === 'starting' || child.status === 'queued') return taskStatus(entry, child.status)
    const turn = latestTurnRows(turnTail(reg, child.id))
    const seq = turn.findLast((row) => row.event.type === 'status' && !('parentCallId' in row.event && row.event.parentCallId))?.seq
    return taskStatus(entry, child.status, seq, turnText(turn))
  }
  const result = await startLinkedTask(request, async (entry) => {
    const now = reg.get(caller.id)
    if (!now || !stillLinkedForRegistry(reg, entry)) return receiptOf(entry, 'refused', 'The job or its link changed.')
    if (!local && !crossHost?.takesLinkedTasks(target.host))
      return receiptOf(entry, 'refused', 'The host is offline or does not support linked tasks. Nothing started.')
    const started = await startThreadAs(reg, now, { ...args, environmentId: local ? undefined : target.host }, entry)
    if (typeof started === 'string') return receiptOf(entry, 'refused', started)
    if (started.pending) return receiptOf(entry, 'pending', started.pending)
    if (started.starting) return receiptOf(entry, 'starting')
    return local ? reconcileLinkedTask(entry) : receiptOf(entry, 'running')
  }, reconcileLinkedTask)
  if (typeof result === 'string') return result
  const id = result.child.sessionId
  return { ...result, threadId: local ? id : encodeAgentId(target.host, id), host: target.host, title: '' }
}

/** What a master that keeps a run plan hears when it starts a thread itself: its batch starts from the plan. */
export const PLAN_FIRST_REFUSAL =
  'refused: your batch runs from its run plan. Add this one with plan_threads {changes: [{op: "add", thread: {…}}]}: the host starts it in its turn. End your turn.'

/**
 * Whether `planFirstRefusal` holds: off in this build (P3's switch). The master of round seven turns it on once the
 * run plan is proven on his data; until then every master starts as before.
 */
let planFirstOn = false
export function setPlanFirst(on: boolean): void {
  planFirstOn = on
}

/**
 * A master with a run plan starts no thread of its own (docs/agents/run-plan.md "Additions"): every new thread is an
 * addition the host starts in its turn. A master with no run plan starts as before (slice P3 makes
 * the plan every master's). The host's own start (`fromPlan`) passes; nothing a master sends can set it.
 */
export function planFirstRefusal(caller: Pick<SessionMeta, 'id' | 'isMaster'>, plans = runPlans()): string | null {
  if (!planFirstOn || !caller.isMaster || !plans?.store.has(caller.id)) return null
  return plans.store.get(caller.id)?.threads.length ? PLAN_FIRST_REFUSAL : null
}

/** The job a thread of its folder stands in; null for any other thread. */
function jobPlaced(reg: SessionRegistry, caller: SessionMeta): WorkspaceMeta | null {
  if (sessionScopeOf(caller) !== 'work') return null
  const home = workHomeOfSession(scopeFactsOf(reg), caller)
  return typeof home === 'string' ? null : home
}

export async function appStartThread(
  reg: SessionRegistry,
  caller: SessionMeta,
  asked: StartThreadArgs,
  opts: { fromPlan?: true } = {}
): Promise<StartedThread | string> {
  if (!opts.fromPlan) {
    const refused = planFirstRefusal(caller)
    if (refused) return refused
  }
  // `here`, this computer's own id, or `box` on the box: a pin. Read once, for every path a start takes (a linked
  // task's too): the start runs on this computer and placement by load leaves it alone. A need it names that this
  // computer lacks is a refusal, never dropped.
  const pin = pinnedHere(crossHost, asked.environmentId, asked.needs)
  if (typeof pin === 'string') return pin
  if (pin) {
    const { environmentId: _env, needs: _needs, ...rest } = asked
    asked = { ...rest, here: true }
  }
  if (asked.linkedTask !== undefined) return linkedTaskTool(reg, caller, asked)
  // A plain start of a job's own thread is placed by the job (its home, or the computer its needs name), whichever harness asks.
  // A thread of a batch whose master runs on another computer starts here: it starts on no other (`OWN_HOST_ONLY`).
  const owned = !asked.needs?.length && !!batchMembershipFrom(reg.get(caller.id) ?? caller, (id) => reg.get(id) ?? null)?.owner
  const home = owned || opts.fromPlan || asked.here || asked.workspaceId || asked.projectId || asked.master || asked.after || asked.planPath || asked.seedThreadIds?.length
    ? null : jobPlaced(reg, reg.get(caller.id) ?? caller)
  if (home?.sector && crossHost?.placeJob && needsJobPlacement(home.home, asked)) {
    try {
      asked = { ...asked, environmentId: await crossHost.placeJob(home.home, asked.needs), needs: undefined }
    } catch (err) {
      return `refused: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  // Orchestration threads are retired: a brief or batch file that still names the type gets an implementation thread, and the result says so.
  if (asked.threadType !== 'orchestration') return startThreadAs(reg, caller, asked)
  const started = await startThreadAs(reg, caller, { ...asked, threadType: 'implementation' })
  // A pending start says what was asked: whether it started is what the caller checks.
  return typeof started === 'string' ? started : { ...started, typeNote: started.pending || started.starting ? ORCHESTRATION_ASKED : ORCHESTRATION_RETIRED }
}

/** A run plan's thread as app_start_thread's arguments, on the model he approved it on (runPlan/runner.ts). */
function plannedArgs(master: SessionMeta, t: PlanThread, pick: RolePick | null, brief: string): StartThreadArgs {
  const far = t.computer && t.computer !== 'here' ? t.computer : undefined
  return {
    // A plan thread he set to this computer is pinned to it: placement by load leaves it here.
    ...(t.computer === 'here' ? { here: true as const } : {}),
    threadType: t.threadType,
    // No pick: no recipe row names one, so the master's own provider on its default model, as a bare call would run.
    provider: (pick?.provider ?? (pick ? 'claude' : master.provider)) as ProviderId,
    ...(pick ? { model: pick.model, ...(pick.reasoning ? { reasoning: pick.reasoning } : {}), ...(pick.context1m ? { context1m: true } : {}) } : {}),
    ...(t.context1m ? { context1m: true } : {}),
    title: t.title,
    firstMessage: brief,
    ...(far ? { environmentId: far } : {}),
    ...(t.needs?.length ? { needs: t.needs } : {}),
    ...(t.master ? { master: true } : {}),
    ...(t.role ? { role: t.role } : {}),
    ...(t.projectId ? { projectId: t.projectId } : {}),
    ...(t.workspaceId ? { workspaceId: t.workspaceId } : {}),
    ...(t.linkedTask ? { linkedTask: t.linkedTask as LinkedTask } : {}),
    ...(t.planPath ? { planPath: t.planPath } : {}),
    ...(t.seedThreadIds?.length ? { seedThreadIds: t.seedThreadIds } : {})
  }
}

/**
 * A run plan thread checked at the proposal as its start would be (`startRefusal`): the catalog of the computer it
 * names, the effort, the window, the far-host rules. Where the computer is chosen at the start (`any`, `mac`, needs),
 * a model this host does not serve passes when a computer in reach does.
 */
export function planStartCheck(master: SessionMeta, t: PlanThread, pick: RolePick | null): string | null {
  const args = plannedArgs(master, t, pick, '')
  const named = args.environmentId && args.environmentId !== ANY_HOST_ALIAS && args.environmentId !== MAC_HOST_ALIAS ? args.environmentId : undefined
  const view = hostCatalogView(master.id, named)
  if (typeof view === 'string') return view
  // Set to this computer with a need: this computer must have it, said when the plan is proposed, not at Start.
  const lacks = args.here && args.needs?.length ? crossHost?.lacksHere?.(args.needs) : null
  if (lacks) return `refused: ${lacks}, and the thread is set to this computer: name a computer that has it.`
  const checked = startRefusal({ ...args, environmentId: named }, view)
  if (typeof checked !== 'string') return args.master && args.environmentId ? MASTER_HERE_ONLY : null
  if (!named && !args.here && (args.environmentId || args.needs?.length) && args.model && hostServing(args.model)) return null
  return checked
}

/**
 * The host's own start of a run plan thread, as the master (runPlan/runner.ts): the same path the master's own
 * `app_start_thread` takes, so membership, the fence, the rules block, the preamble and the relay apply unchanged.
 * `sessionId` is the id the host named first ('' where the path cannot take one: across a link, a linked task).
 */
export async function startPlanned(reg: SessionRegistry, masterId: string, t: PlanThread, pick: RolePick | null, brief: string, sessionId: string): Promise<StartOutcome> {
  const master = reg.get(masterId)
  if (!master || !master.isMaster || master.archived) return { refused: 'its master is gone or archived' }
  const named = sessionId && !t.workspaceId && !t.linkedTask ? sessionId : undefined
  const started = await appStartThread(reg, master, { ...plannedArgs(master, t, pick, brief), ...(named ? { plannedId: named } : {}) }, { fromPlan: true })
  if (typeof started === 'string') return { refused: started }
  const far = started.host && started.host !== hostOf(scopeFactsOf(reg)) ? started.host : null
  const id = far ? (decodeAgentId(started.threadId)?.sessionId ?? started.threadId) : started.threadId
  return { sessionId: id, host: far ?? 'here', ...(pick ? { pick } : {}) }
}

/** The same, for a start whose answer never came: what was asked, not what started. */
export const ORCHESTRATION_ASKED = 'Orchestration threads are retired: this asked for an implementation thread, which has the same spawn tools.'

/** What app_start_thread says when it was asked for an orchestration thread. */
export const ORCHESTRATION_RETIRED = 'Orchestration threads are retired: this started an implementation thread, which has the same spawn tools.'

/**
 * The start with the recipe of the batch's master laid on it
 * (masterRules.ts): a call that names no model runs on the row for the
 * thread's role. One that names something else runs as called, and the
 * answer says so.
 */
async function startThreadAs(
  reg: SessionRegistry,
  caller: SessionMeta,
  wanted: StartThreadArgs,
  binding?: TaskBinding
): Promise<StartedThread | string> {
  // `mac` and `needs` are placed once, here: the catalog check and the start read the host it picked.
  // A batch start that names no computer is placed by load first (placeBatchStart); one that names a computer or a
  // need passes through it untouched.
  // A start pinned here (a run plan thread set to this computer) with needs: this computer must have them, and
  // they are then met, so they never send the start elsewhere.
  if (wanted.here && wanted.needs?.length) {
    const lacks = crossHost?.lacksHere?.(wanted.needs)
    if (lacks) return `refused: ${lacks}, and the start is set to this computer: name a computer that has it. Nothing was started.`
    const { needs: _met, ...pinned } = wanted
    wanted = pinned
  }
  const balanced = binding ? null : await placeBatchStart(reg, caller, wanted)
  if (balanced?.environmentId) {
    // The app chose that computer, not the caller: a start it refuses (its cap, its fence, a model it dropped since
    // its catalog came, a link that fell) is no refusal of the call. The next open computer is asked once; then the
    // start runs here, and its answer says who did not take it.
    const refusedBy: string[] = []
    let pick: Awaited<ReturnType<typeof placeBatchStart>> = balanced
    for (let tries = 0; tries < 2 && pick?.environmentId; tries++) {
      const there = await startThreadAs(reg, caller, { ...wanted, environmentId: pick.environmentId, placedBy: pick.placed ?? '' }, binding)
      // Taken out of the batch while its answer was on the way: that was his word, and it stays out.
      if (typeof there !== 'string' || there.includes(TAKEN_OUT_WORDS)) return there
      console.log(`[placement] a start placed on ${pick.environmentId} was not taken there (${there.replace(/\s+/g, ' ').slice(0, 200)})`)
      refusedBy.push(pick.environmentId)
      pick = tries === 0 ? await placeBatchStart(reg, caller, wanted, refusedBy) : null
    }
    const online = crossHost?.hostsOnline?.() ?? []
    const names = refusedBy.map((id) => online.find((h) => h.id === id)?.name ?? id).join(' and ')
    const here = await startThreadAs(reg, caller, { ...wanted, here: true, free: true }, binding)
    return typeof here === 'string' ? here : { ...here, placed: `this computer: ${names} did not take the start` }
  }
  const at = wanted.placedBy
    ? { environmentId: wanted.environmentId, placed: wanted.placedBy }
    : balanced?.placed
      ? { environmentId: undefined, placed: balanced.placed }
      : placeStart(crossHost, caller.id, wanted.environmentId, wanted.needs)
  if (typeof at === 'string') return at
  const { needs: _needs, environmentId: _env, placedBy: _placedBy, free: _free, ...rest } = wanted
  const asked: StartThreadArgs = { ...rest, ...(at.environmentId ? { environmentId: at.environmentId } : {}), ...(wanted.placedBy ? { placed: wanted.placedBy } : {}) }
  // A start the app may place may also be moved for load later (loadMover.ts): marked by its id in the batch.
  // Not a job's thread, whose batch the mover leaves alone, nor a research thread, whose report is a file of its computer.
  const movable = !binding && wanted.threadType === 'implementation' && !fencedSession(reg.get(caller.id) ?? caller) && (!!wanted.free || !!wanted.placedBy || !!balanceEligible(reg, caller, wanted))
  const placed = (started: StartedThread | string): StartedThread | string => {
    if (typeof started !== 'string' && movable && !started.pending) {
      const project = wanted.projectId ?? caller.projectId
      crossHost?.markMovable?.(started.threadId, project ? reg.getProject(project)?.linkId : null)
    }
    if (typeof started !== 'string' && balanced?.here) reg.append(started.threadId, placedNotice(balanced.here))
    if (typeof started === 'string' || !at.placed) return started
    // The master hears of a start its batch's thread made that the app placed elsewhere: one line (its own start
    // says the same in its answer).
    if (wanted.placedBy) {
      crossHost?.notePlaced?.(caller.id, started.threadId, at.placed)
      toldPlaced(reg, caller, started, at.placed)
    }
    return { ...started, placed: at.placed }
  }
  // A subagent another host spawned: whether its parent is in a batch, and whose, is that host's to know. It starts no
  // root here, which could only be a batch child nobody holds.
  const spawnedFrom = farSpawnHost(reg.get(caller.id) ?? caller, (id) => reg.get(id) ?? null)
  if (spawnedFrom) {
    const name = crossHost?.hostsOnline().find((h) => h.id === spawnedFrom)?.name ?? spawnedFrom
    return `refused: this thread's parent runs on ${name}, so its batch cannot be read here; start the thread from its parent there. Nothing was started.`
  }
  const view = hostCatalogView(caller.id, asked.environmentId)
  if (typeof view === 'string') return view
  const recipe = recipeFill(reg, caller, asked, view)
  // A start here is held by the registry's create, which tells the thread; one sent to another computer is raised
  // here too, since that computer may be older than his lowest effort (its create raises it again on receipt).
  const held = recipe.args.environmentId ? floorHeld(reg, recipe.args, view) : { args: recipe.args, note: null }
  const started = placed(await startThread(reg, caller, held.args, view, binding))
  if (typeof started === 'string') return started
  const note = held.note ?? (reg.floorNoteOf?.(started.threadId) || null)
  const floored = note ? { ...started, floor: `effort ${note}` } : started
  // A start into a linked repo that could not carry its job says so (sessions.ts `kindStartBlock`): never silent.
  const kind = reg.kindNoteOf?.(started.threadId) || null
  const raised = kind ? { ...floored, job: kind } : floored
  if (!recipe.note) return raised
  // A pending start's recipe note says what was asked, never that it started.
  return { ...raised, recipe: started.pending || started.starting ? recipe.note.replace(/started as called$/, 'asked for as called') : recipe.note }
}

/**
 * Placement by load (docs/agents/several-computers.md "Placement by load"): where a batch's implementation or
 * research thread starts when the call names no computer and no need. Null when the start is not one the app places,
 * so it goes on as it always did: "Balance across my computers" is off, the caller is in no batch of this host, the
 * start is a job's outside its repos, a plain protected thread's or a model test's, it carries something only this
 * computer has (a plan file, seeds, `after`, a master to follow, a plain thread's other workspace), or it is of
 * another type (a plan and a look are files their master reads here; a report's settle names its file). Otherwise the pick: another computer by its id, or this one with
 * nothing to add. The far computer checks the start itself, as it does one sent by name.
 */
/** The types the app places by load. */
const PLACED_TYPES: readonly ThreadType[] = ['implementation', 'research']

/** The project a job's thread starts in when that is one of its repos with a copy here; null for the job's own folder,
 *  which stays at the job's home, and for a repo only another computer has. The start itself checks the link. */
function jobRepoProject(reg: SessionRegistry, caller: SessionMeta, wanted: StartThreadArgs): ProjectMeta | null {
  const facts = scopeFactsOf(reg)
  const across = startsAcross(reg, caller, wanted)
  const repo = across ? namedWorkspace(reg, facts, across).row : marked(caller) ? workspaceOfSession(facts, caller) : null
  if (!repo || workspaceKindOf(repo) === 'work') return null
  return wanted.projectId ? reg.getProject(wanted.projectId) : rootProject(reg, repo, caller)
}

/**
 * Whether a start is one the app may place for load: every check of `placeBatchStart` that reads
 * the start and its starter and no computer. The project's link id when it is, else null.
 */
export function balanceEligible(reg: SessionRegistry, caller: SessionMeta, wanted: StartThreadArgs): string | null {
  if (!crossHost?.placeBalanced || wanted.here || wanted.placedBy || wanted.environmentId?.trim() || wanted.needs?.length) return null
  if (!PLACED_TYPES.includes(wanted.threadType) || wanted.from || wanted.master || wanted.after || wanted.planPath || wanted.seedThreadIds?.length) return null
  // Computer use works the screen of the computer its starter is on (a Mac master's computer thread on the box
  // would have no screen to work): a need of its own, though the call names none.
  if (wanted.role === 'computer') return null
  if (!balanceOn(reg.getHostSettings?.())) return null
  const callerNow = reg.get(caller.id) ?? caller
  // A build inherits its starter's plan (startThread's `planPath` default), and that file is here.
  if (callerNow.planPath) return null
  if (isTrial(callerNow.id)) return null
  const job = fencedSession(callerNow)
  if (!job && (wanted.workspaceId || protectedBatchThread(callerNow))) return null
  const membership = batchMembershipFrom(callerNow, (id) => reg.get(id) ?? null)
  // A far master's batch starts threads only on the computer its starter runs on.
  if (!membership || membership.owner) return null
  if (job) return jobRepoProject(reg, callerNow, wanted)?.linkId ?? null
  const project = (wanted.projectId ? reg.getProject(wanted.projectId) : callerNow.projectId ? reg.getProject(callerNow.projectId) : null) ?? null
  return project?.linkId ?? null
}

export async function placeBatchStart(
  reg: SessionRegistry,
  caller: SessionMeta,
  wanted: StartThreadArgs,
  /** Computers that already refused this start: never picked again for it. */
  except: readonly string[] = []
): Promise<{ environmentId: string | undefined; placed?: string; /** The start stays on this computer, by room or for want of any: why. */ here?: string } | null> {
  const linkId = balanceEligible(reg, caller, wanted)
  if (!linkId || !crossHost?.placeBalanced) return null
  const callerNow = reg.get(caller.id) ?? caller
  // The start as it runs here, the master's recipe laid on it: another computer takes it only as this same start
  // (provider, model, effort and window). One this computer cannot run is refused or pointed elsewhere as before.
  const here = hostCatalogView(caller.id, undefined)
  if (typeof here === 'string') return null
  const filledHere = recipeFill(reg, caller, wanted, here).args
  const asHere = startRefusal(filledHere, here)
  if (typeof asHere === 'string') return null
  const serves = (host: string): boolean => {
    const view = farCatalogView(host)
    if (!view) return false
    const filled = recipeFill(reg, caller, { ...wanted, environmentId: host }, view).args
    const there = startRefusal(filled, view)
    return typeof there !== 'string' && there.provider === asHere.provider && there.model === asHere.model && there.reasoning === asHere.reasoning && !!filled.context1m === !!filledHere.context1m
  }
  const picked = await crossHost.placeBalanced({
    project: linkId,
    serves: (host) => !except.includes(host) && serves(host),
    // Nobody named the computer, so the job's settings are asked first: "Computer use on" turned off there keeps it off.
    ...(fencedSession(callerNow) ? { allows: (host: string) => confirmFarDesktop(callerNow, host) } : {})
  }).catch(() => null)
  if (!picked) return null
  // Every computer that fits is tight or full: it starts here, and the answer says why it was not spread.
  if (picked.here) return { environmentId: undefined, here: picked.why, ...(picked.stays ? { placed: picked.why } : {}) }
  return { environmentId: picked.host, placed: picked.why }
}

/**
 * One line to the master's model when a thread of its batch started one the app placed on another computer for
 * load, given at its next turn (`whisper`: it starts no turn). No row is added to the master's transcript: the
 * thread stands on its board under its computer, and a line there would say it twice. A start its computer has not
 * taken yet is said as asked for, never as started.
 */
function toldPlaced(reg: SessionRegistry, caller: SessionMeta, started: StartedThread, why: string): void {
  const membership = batchMembershipFrom(reg.get(caller.id) ?? caller, (id) => reg.get(id) ?? null)
  if (!membership || membership.masterId === caller.id) return
  // The title and the computers' names in `why` are words others chose: one plain line each (`plainWords`).
  reg.whisper?.(membership.masterId, `${started.pending || started.starting ? 'Asked for' : 'Started'} "${plainWords(started.title)}" on ${plainWords(why)}.`)
}

/** A start held to his playbook's lowest effort (shared/playbook/floor.ts): raised, never refused, and told so. */
export function floorHeld(reg: Pick<SessionRegistry, "playbookFloor">, args: StartThreadArgs, view: Exclude<ReturnType<typeof hostCatalogView>, string>): { args: StartThreadArgs; note: string | null } {
  const floor = reg.playbookFloor?.() ?? 'off'
  if (floor === 'off') return { args, note: null }
  const requested = args.model || view.providers[args.provider]?.defaultModel || CATALOG[args.provider].defaultModel
  const routed = resolveModel(args.provider, requested, (p, id) => !!view.info(p, id))
  const info = view.info(routed.provider, routed.model)
  if (!info) return { args, note: null }
  // The same default startThread takes when the call names none, so a model with no default of its own is held too.
  const raised = raiseStart((args.reasoning ?? info.defaultReasoning ?? 'medium') as Reasoning, info.reasoning, floor)
  return raised.note ? { args: { ...args, reasoning: raised.reasoning }, note: raised.note } : { args, note: null }
}

/** A start laid against the recipe of the batch's master: the call as it runs, and what the answer says of the recipe. */
function recipeFill(reg: SessionRegistry, caller: SessionMeta, asked: StartThreadArgs, view: Exclude<ReturnType<typeof hostCatalogView>, string>): { args: StartThreadArgs; note: string | null } {
  const membership = batchMembershipOf(reg.get(caller.id) ?? caller)
  const role = roleOfStart(asked.threadType, asked.role)
  const row = 'masterId' in membership ? reg.masterRules?.pickFor(membership.masterId, role) : undefined
  if (!row || !role) return { args: asked, note: null }
  const fill = fillFromRecipe({ provider: asked.provider, model: asked.model, reasoning: asked.reasoning as Reasoning | undefined, context1m: asked.context1m }, row, role)
  if (!fill.filled) return { args: asked, note: fill.differs }
  const routed = resolveModel(fill.call.provider, fill.call.model!, (p, id) => !!view.info(p, id))
  const info = view.info(routed.provider, routed.model)
  // A row the host does not serve fills nothing: the call runs as it was made.
  if (!info) return { args: asked, note: `the master's recipe for ${ROLE_LABEL[role].toLowerCase()} is ${pickWords(row)}, which this host does not serve; started as called` }
  // What the call named stands as named. Where the row's model cannot take it (an effort off its ladder, the 1M
  // window on a model without one), the call runs as it was made: the recipe never turns a start into a refusal.
  const offLadder = !!asked.reasoning && info.reasoning.length > 0 && !info.reasoning.includes(asked.reasoning as Reasoning)
  if (offLadder || (asked.context1m && !supportsContext1m(routed.provider, routed.model, info)))
    return { args: asked, note: `the master's recipe for ${ROLE_LABEL[role].toLowerCase()} is ${pickWords(row)}, which does not take the ${offLadder ? `effort ${asked.reasoning}` : '1M window'} this call names; started as called` }
  // The row's effort and window where the model takes them.
  const reasoning = asked.reasoning ?? (fill.call.reasoning && (!info.reasoning.length || info.reasoning.includes(fill.call.reasoning)) ? fill.call.reasoning : undefined)
  const context1m = asked.context1m ?? (fill.call.context1m && supportsContext1m(routed.provider, routed.model, info) ? true : undefined)
  const { reasoning: _r, context1m: _c, ...rest } = asked
  return {
    args: { ...rest, provider: routed.provider, model: routed.model, ...(reasoning ? { reasoning } : {}), ...(context1m === undefined ? {} : { context1m }) },
    note: fill.differs ?? `${ROLE_LABEL[role].toLowerCase()}: ${[routed.model, reasoning, context1m ? '1M' : null].filter(Boolean).join(' ')}`
  }
}

/**
 * The checks a start makes before anything runs, in one place: a master's own `app_start_thread` and a run plan's
 * proposal (runPlan/tool.ts) both ask it, so a plan that would fail at Start fails when proposed. The model as the
 * catalog serves it, or the refusal in words.
 */
export function startRefusal(
  args: Pick<StartThreadArgs, 'provider' | 'model' | 'reasoning' | 'context1m' | 'from' | 'master' | 'environmentId' | 'seedThreadIds' | 'after'>,
  view: Exclude<ReturnType<typeof hostCatalogView>, string>
): string | { provider: ProviderId; model: string; reasoning: SessionMeta['reasoning'] } {
  // A thread is a person's choice, whoever starts it: the model policy
  // (shared/rules.ts) governs subagents only. What is checked here is the
  // catalog: the model exists for some provider (a gpt model requested under
  // provider "claude" routes to codex; only a model NO provider serves is
  // refused), the reasoning is on its ladder, context1m where it is offered.
  // On another host it is that host's catalog (peerCatalogs.ts): the box
  // serves no Muse Code rows, the Mac does.
  const requested = args.model || view.providers[args.provider]?.defaultModel || CATALOG[args.provider].defaultModel
  const { provider, model } = resolveModel(args.provider, requested, (p, id) => !!view.info(p, id))
  const info = view.info(provider, model)
  if (!info) {
    const far = args.environmentId?.trim() ? null : hostServing(requested)
    if (far) return `refused: ${requested} runs on ${far.name}, not on this host: pass environmentId: "${far.host}" to start the thread there.`
    const offered = view.providers
    return `refused: no provider serves model "${requested}". Valid: ${(Object.keys(offered) as ProviderId[]).map((p) => `${p}: ${offered[p]!.models.map((m) => m.id).join(', ')}`).join('; ')}`
  }
  const asked = args.reasoning ?? info.defaultReasoning ?? 'medium'
  // A thread is his choice, so the model's whole ladder is open: a mode it lacks is refused in plain words.
  const mode = modeRefusal(model, asked, info.reasoning)
  if (mode) return `refused: ${mode}`
  if (info.reasoning.length && !info.reasoning.includes(asked as (typeof info.reasoning)[number])) {
    return `refused: ${model} supports reasoning ${info.reasoning.join('|')}, not "${asked}".`
  }
  if (args.context1m && !supportsContext1m(provider, model, info)) {
    return `refused: ${model} does not offer the 1M context window — only Claude models do. Start the thread without context1m, or pick a Claude model.`
  }
  if (args.from && !args.master) return 'refused: from names the master this one follows; pass master: true with it.'
  if (args.master && args.environmentId?.trim()) return MASTER_HERE_ONLY
  if (args.environmentId?.trim() && args.seedThreadIds?.length) return 'refused: seedThreadIds cannot ride to another host; put what the thread needs into firstMessage.'
  return { provider, model, reasoning: asked as SessionMeta['reasoning'] }
}

async function startThread(
  reg: SessionRegistry,
  caller: SessionMeta,
  args: StartThreadArgs,
  view: Exclude<ReturnType<typeof hostCatalogView>, string>,
  binding?: TaskBinding
): Promise<StartedThread | string> {
  const checked = startRefusal(args, view)
  if (typeof checked === 'string') return checked
  const { provider, model, reasoning } = checked
  if (args.from) {
    if (args.workspaceId) return 'refused: a successor starts where the master it follows ran; leave workspaceId out.'
    const found = reg.get(args.from)
    // Its title is a word too: a caller that may not read it reads the kept label in every refusal,
    // asked before any refusal names it (R1-S8).
    const from = found && !readsNow(scopeFactsOf(reg), reg.get(caller.id) ?? caller, found) ? { ...found, title: FENCED_TITLE } : found
    const refused = successorRefusal(from) ?? successorStarterRefusal(from!, reg.get(caller.id) ?? caller, (a, b) => sameJob(scopeFactsOf(reg), a, b))
    if (refused) return refused
    if (!withinFence(scopeFactsOf(reg), reg.get(caller.id) ?? caller, from!)) return `refused: master "${args.from}" ${OUTSIDE_FENCE}. Nothing was started.`
    // A successor archives the old master: a thread may follow only a master of its own kind, never one across a link.
    if (sessionScopeOf(reg.get(caller.id) ?? caller) !== sessionScopeOf(from!)) return `refused: "${from!.title}" is ${sessionScopeOf(from!) === 'work' ? "a job's master" : "a repo's master"} and this thread is not; start its successor from its own side.`
  }
  // Across a workspace link (docs/agents/workspace-links.md): a Work thread into a linked code workspace, a code thread into a linked job.
  // Its own job named by the id its home gives it, on a computer that keeps a stand-in: the stand-in is that job here.
  if (args.workspaceId) args = { ...args, workspaceId: standInFor(reg, reg.get(caller.id) ?? caller, args.workspaceId) ?? args.workspaceId }
  // A start that stays in this thread's own workspace goes on below, named or not.
  const across = binding ? args.workspaceId! : startsAcross(reg, caller, args)
  if (across && args.from) return 'refused: a successor starts where the master it follows ran; leave projectId out.'
  if (across) return startAcrossLink(reg, caller, { ...args, workspaceId: across }, { provider, model, reasoning }, binding)
  if (args.workspaceId) args = { ...args, workspaceId: undefined }
  // Scope follows the starter (work/scope.ts): what a Work thread starts is a
  // Work thread of its own workspace, here or on another host, or nothing.
  // SessionRegistry.create holds the rule; these are its refusals in words.
  const work = sessionScopeOf(reg.get(caller.id) ?? caller) === 'work' ? scopeFactsOf(reg) : null
  if (work && !WORK_THREAD_TYPES.includes(args.threadType)) return notWorkTypeWords(`"${args.threadType}"`)
  const projectId = args.projectId ?? caller.projectId
  const known = args.projectId ? reg.getProject(args.projectId) : null
  const homeOf = work ? workHomeOfSession(work, reg.get(caller.id) ?? caller) : 'chat'
  if (homeOf === 'orphan') return 'refused: this thread has no workspace for its job on this host, so it starts no threads.'
  const home = homeOf === 'chat' ? null : homeOf
  if (work && args.projectId && known && known.workspaceId !== home?.id)
    return `refused: project "${known.name}" is outside this thread's workspace. A job's thread starts threads only in ${home ? `its own workspace (${home.name})` : 'chats across jobs'}; leave projectId out, or name one of its projects.`
  if (work && args.projectId && !known) return `refused: unknown projectId "${args.projectId}".`
  // On another host an id this host does not know is no refusal: the far
  // host lands the thread in its copy of the caller's project by the link.
  if (args.projectId && !known && !args.environmentId?.trim()) {
    return `refused: unknown projectId "${args.projectId}".`
  }
  // On another host: the Mac maps this box's cwd onto its own checkout and
  // runs the thread as its own (remote/crossHostThreads.ts); seeds stay
  // here, since the Mac has no copy of these threads.
  if (args.environmentId?.trim()) {
    if (!crossHost) return 'refused: threads on other hosts are not available here'
    if (args.seedThreadIds?.length) return 'refused: seedThreadIds cannot ride to another host; put what the thread needs into firstMessage.'
    if (args.after) return AFTER_HERE_ONLY
    // A job's plan is a file of this host's folder for it, which no other host reads: its text goes with the start.
    const plan = work ? planSent(reg, reg.get(caller.id) ?? caller, args, { job: home }) : null
    if (typeof plan === 'string') return plan
    // A chat that starts a thread is a master from that start (sessions.ts selfPin), told once the far host took it.
    const pin = reg.selfPin(caller.id)
    const callerNow = reg.get(caller.id) ?? caller
    // The project whose link facts ride along: the one named when this host
    // has it, else the caller's own (projectLinks.ts on the far host). A thread started in the repo itself, in no
    // project, sends the one at the repo's folder, or the far host knows no repo and starts it in its work root.
    const own = callerNow.projectId ?? (work ? null : reg.repoProjectOf?.(callerNow))
    const sent = known ?? (own ? reg.getProject(own) : null)
    const cwd = sent?.cwd ?? callerNow.cwd
    try {
      const started = await crossHost.startThread(callerNow, args.environmentId, {
        threadType: args.threadType,
        provider,
        model,
        reasoning,
        ...(args.context1m ? { context1m: true } : {}),
        ...(args.title ? { title: args.title } : {}),
        ...(args.plannedId ? { childId: args.plannedId } : {}),
        ...(args.placed ? { placed: args.placed } : {}),
        ...(args.planPath && !work ? { planPath: args.planPath } : {}),
        cwd,
        // A Work start names its workspace and sector, and its message rides inside `work` with
        // `firstMessage` left empty: a host from before Work refuses that as malformed, so no build
        // that would take the thread as a code thread ever starts it (contract-crosshost.ts).
        ...(work
          ? { firstMessage: '', projectId: null, work: { kind: 'start' as const, message: withPlan(args.firstMessage, plan), ...workHomeOf(home) } }
          : { firstMessage: args.firstMessage, projectId: sent?.id ?? null })
      })
      pin?.started()
      return started
    } catch (err) {
      pin?.refused()
      const why = err instanceof Error ? err.message : String(err)
      // Refused before it was sent (a batch's own rule): its words are the whole answer.
      if (why.endsWith('Nothing was started.')) return `refused: ${why.replace(/^refused: /, '')}`
      return work ? `refused: that host did not take the thread as a thread of this job (${why.replace(/\s+/g, ' ').trim().slice(0, 200)}). It runs a build from before Work, has Work off, or has no workspace for this job; nothing was started.` : `refused: ${why}`
    }
  }
  // A successor's own seed (the old master's digest) is added at its first message (masterSuccessor.ts successorAtFirst).
  const seeds = (args.seedThreadIds ?? []).filter((id) => id !== args.from).map((id) => reg.get(id))
  if (seeds.some((s) => !s)) {
    return `refused: seedThreadIds contains an unknown thread id. app_list_threads shows valid ids.`
  }
  const outside = seeds.find((s) => !withinFence(scopeFactsOf(reg), reg.get(caller.id) ?? caller, s!))
  if (outside) return `refused: seed thread "${outside.id}" ${OUTSIDE_FENCE}. Nothing was started; a seed is of this thread's own workspace or one linked to it. Read any other with app_read_thread and say what matters in firstMessage.`
  // "Start implementation from this plan" is zero-config: the caller's own
  // plan file is the default for the types that execute one.
  // A Work caller's own path is a plan only when it is a planning thread: a research thread's is its report.
  const planPath =
    args.planPath ??
    (args.threadType === 'implementation' &&
    caller.planPath &&
    (!work || caller.threadType === 'planning')
      ? caller.planPath
      : undefined)
  // A chat that starts a thread is a master from that start (sessions.ts
  // selfPin): pinned before the create, so the thread carries its id, and
  // told only once the start went through. Asked to start a master, it hands
  // the batch over and stays a chat.
  const pin = args.master ? null : reg.selfPin(caller.id)
  // Fresh read: the caller's CURRENT permission is what the new thread
  // inherits — it can never grant itself more than the user granted.
  const callerNow = reg.get(caller.id) ?? caller
  const membership = batchMembershipOf(args.from ? null : callerNow)
  const markedHome = callerNow.linkFrom?.by === 'thread' ? (callerNow.workspaceId ?? (callerNow.projectId ? reg.getProject(callerNow.projectId)?.workspaceId : null) ?? null) : null
  // A successor carries everything and works in the old one's folder: a next folder would be a new row under the repo,
  // which is his own window's to ask for (masterSuccessor.ts successorPlan).
  const plan = args.from ? successorPlan(reg.successorDeps(), args.from) : null
  // The thread and its first message are one step (startWith): a refused
  // message leaves no titled thread without its brief.
  let thread: SessionMeta
  try {
    thread = await reg.startWith(
      {
        provider,
        model,
        reasoning,
        permission: callerNow.permission,
        ...(args.context1m ? { context1m: true } : {}),
        projectId,
        threadType: args.threadType,
        planPath,
        title: args.title,
        parentId: null,
        // Pinned before the eager boot, so its first spawn is a master's.
        ...(args.master ? { master: true } : {}),
        ...(plan && typeof plan !== 'string' ? { successor: { fromId: args.from! } } : {}),
        // The caller hears when a plan it started completes (planFlow.ts).
        startedBy: caller.id,
        // The batch follows the starter (orchestration.ts batchMembershipOf): a
        // master's thread carries the master's id, a batch thread's thread (a
        // plan's build) inherits it; `after` names the sibling it waits for.
        ...membership,
        ...('masterId' in membership && args.after ? { after: args.after } : {}),
        // A marked caller works in a worktree of its own, no workspace's folder: what it starts with no project is in its
        // workspace, where it gets its own worktree too (R1-O5).
        ...(projectId ? {} : markedHome ? { workspaceId: markedHome } : { cwd: caller.cwd }),
        ...(args.plannedId ? { id: args.plannedId } : {})
      },
      args.firstMessage,
      {
        attachments: seeds.length
          ? seeds.map((s) => ({
              path: `thread:${s!.id}`,
              name: s!.title,
              kind: 'thread' as const,
              sessionId: s!.id
            }))
          : undefined,
        // The starter wrote the first message, not the owner.
        by: { kind: 'thread', sessionId: caller.id }
      }
    )
  } catch (err) {
    // Only a start that left the chat no batch thread takes the pin back (sessions.ts selfPin).
    pin?.refused()
    // Work's refusal is the tool's answer; anything else is a fault as before.
    if (err instanceof WorkRefused) return err.message
    throw err
  }
  pin?.started()
  const created = reg.get(thread.id) ?? thread
  // Held by `after` or the host's running cap (scheduler.ts): say why, in the words list_agents uses.
  const detail = created.status === 'queued' ? reg.queuedDetail(thread.id) : null
  const queued = created.status === 'queued' ? (detail ? `queued: ${detail}` : 'queued') : null
  return { threadId: thread.id, title: created.title, ...(queued ? { status: queued } : {}) }
}

/** A workspace a start names, as this host knows it: its row here (its own id, or this host's copy of a linked repo),
 *  the link row that names it, and whether it is a job. */
function namedWorkspace(reg: SessionRegistry, facts: ScopeFacts, id: string): { row: WorkspaceMeta | null; link: WorkspaceLink | null; work: boolean | null; name: string } {
  const all = reg.listWorkspaces()
  const link = linksOf(facts).find((r) => r.workWorkspaceId === id || r.codeWorkspaceId === id) ?? null
  const asJob = link?.workWorkspaceId === id
  const row = all.find((w) => w.id === id) ?? (link && !asJob && link.codeLinkId ? all.find((w) => w.linkId === link.codeLinkId && workspaceKindOf(w) !== 'work') : undefined) ?? null
  return { row, link, work: row ? workspaceKindOf(row) === 'work' : link ? asJob : null, name: row?.name ?? (asJob ? link?.workName : link?.codeName) ?? id }
}

/**
 * The workspace a start leaves its own for, or null for one that stays (docs/agents/workspace-links.md): the
 * `workspaceId` it names, or the workspace of a project it names in a repo of its job. A thread a job started in a
 * repo also crosses to another computer's copy of its own repo this way, so that host asks the job's home.
 */
function startsAcross(reg: SessionRegistry, caller: SessionMeta, args: StartThreadArgs): string | null {
  const now = reg.get(caller.id) ?? caller
  const facts = scopeFactsOf(reg)
  const own = workspaceOfSession(facts, now)?.id ?? null
  const project = args.projectId && fencedSession(now) ? reg.getProject(args.projectId) : null
  const named = args.workspaceId ?? (project && project.workspaceId !== own ? project.workspaceId : null)
  const stays = !named || named === own || namedWorkspace(reg, facts, named).row?.id === own
  if (!stays) return named
  return marked(now) && args.environmentId?.trim() ? own : null
}

/** This computer's stand-in of the caller's own job, when `id` is that job's id at its home (a brief written there names
 *  it so); null for any other id. By the home and the sector the stand-in was made for, read from this host's link rows. */
function standInFor(reg: SessionRegistry, caller: SessionMeta, id: string): string | null {
  const facts = scopeFactsOf(reg)
  const job = fencedSession(caller) ? jobHereOf(facts, caller) : null
  if (!job?.home || !job.sector || id === job.id) return null
  return linksOf(facts).some((r) => r.workWorkspaceId === id && r.workHost === job.home && r.workSector === job.sector) ? job.id : null
}

/** The project a thread works in there, or the one at the repo's own folder: it stands for the repo on another computer,
 *  which finds or makes its copy by it, and the repo's link id is minted with its own (projectLinks.ts). */
const rootProject = (reg: SessionRegistry, repo: WorkspaceMeta, caller: SessionMeta): ProjectMeta | null => {
  const here = reg.listProjects().filter((p) => p.workspaceId === repo.id && !p.archived)
  return here.find((p) => p.id === caller.projectId) ?? here.find((p) => p.cwd === repo.path) ?? null
}

/** Runs `run` with the links of a job another computer keeps, read from it now (work/home/calls.ts `withJobLinks`). */
export function withLinksOf<T>(reg: SessionRegistry, caller: SessionMeta, run: () => T | Promise<T>): Promise<T> {
  const now = reg.get(caller.id) ?? caller
  const job = fencedSession(now) ? jobHereOf(scopeFactsOf(reg), now) : null
  return Promise.resolve(job?.home && reg.withJobLinks ? reg.withJobLinks(job, run) : run())
}

/** A repo of the job this computer has no copy of, named by a thread that works for no job: it holds nothing to name the repo by there. */
const onlyElsewhere = (repo: string): string => `refused: this computer has no copy of ${repo}. Start the thread from the job, or ask him to open ${repo} on this computer first.`

async function startAcrossLink(...given: Parameters<typeof startAcrossNow>): Promise<StartedThread | string> {
  try {
    return await withLinksOf(given[0], given[1], () => startAcrossNow(...given))
  } catch (err) {
    // The job's home could not be asked: nothing was started, and its words say why.
    if (!jobHereOf(scopeFactsOf(given[0]), given[0].get(given[1].id) ?? given[1])?.home) throw err
    return `refused: ${err instanceof Error ? err.message : String(err)}`
  }
}

/**
 * `app_start_thread {workspaceId}`: a start into another workspace of the job (docs/agents/workspace-links.md). Inside
 * one workspace a thread is a thread: any thread of a job, in its folder or in a repo linked to it, starts a thread of
 * any type in the job or in any of those repos, here or on any computer that has it, at his New threads access for
 * the place. SessionRegistry.create holds the rule here (work/scope.ts `stampScope`), the far host's own check holds
 * it there, asking the job's home; these are the words.
 */
async function startAcrossNow(
  reg: SessionRegistry,
  caller: SessionMeta,
  args: StartThreadArgs,
  run: { provider: ProviderId; model: string; reasoning: SessionMeta['reasoning'] },
  binding?: TaskBinding
): Promise<StartedThread | string> {
  const callerNow = reg.get(caller.id) ?? caller
  const facts = scopeFactsOf(reg)
  const fromWork = sessionScopeOf(callerNow) === 'work'
  const mark = marked(callerNow) ? callerNow.linkFrom! : null
  const home = fromWork ? workHomeOfSession(facts, callerNow) : null
  if (fromWork && typeof home === 'string') return 'refused: this thread has no job, so there are no linked repos to start a thread in.'
  const own = fromWork ? (home as WorkspaceMeta) : workspaceOfSession(facts, callerNow)
  if (!own) return 'refused: this thread is outside every workspace, so it has no links.'
  const ownSide = sideOf(facts, own)
  /** the job this thread works for, as a link names it; null for a thread outside the fence */
  const job = fromWork ? ownSide : mark ? { host: mark.host, workspaceId: mark.workspaceId } : null
  const jobRow = job ? jobHereOf(facts, callerNow) : null
  const jobName = fromWork ? own.name : mark ? linkedWorkspaceName(facts, mark, 'work') : ''
  if (mark && !jobRow && mark.host === hostOf(facts)) return LOST_JOB
  const named = namedWorkspace(reg, facts, args.workspaceId!)
  // Its own job, by its id at home, by this host's row, or by the stand-in this host keeps of a job that lives elsewhere.
  const jobSector = job && linksOf(facts).find((r) => r.workHost === job.host && r.workWorkspaceId === job.workspaceId)?.workSector
  const isOwnJob = !!job && (args.workspaceId === job.workspaceId || (!!named.row && (named.row.id === jobRow?.id || (named.row.home === job.host && !!jobSector && named.row.sector === jobSector))))
  const far = args.environmentId?.trim()
  // A name this host does not know is a repo to a thread of a job and a job to any other: the far host answers for it.
  const toWork = isOwnJob || (named.work ?? !job)
  if (job && toWork && !isOwnJob) return otherJobWords(named.name, jobName)
  if (toWork && !WORK_THREAD_TYPES.includes(args.threadType)) return notWorkTypeWords(`"${args.threadType}"`)
  if (!toWork && named.row && job && !workspacesLinked(facts, job, sideOf(facts, named.row))) return notLinkedWords(named.row.name, jobName)
  if (!toWork && named.row && !job && !shareJob(facts, own, named.row)) {
    const first = linksOf(facts).find((r) => workspacesLinked(facts, { host: r.workHost, workspaceId: r.workWorkspaceId }, ownSide))
    return first ? notLinkedWords(named.row.name, first.workName) : `refused: ${own.name} and ${named.row.name} share no job. Only he links them: ask him to link both to one job in Project settings.`
  }
  if (far) {
    if (!crossHost) return 'refused: threads on other hosts are not available here'
    if (args.seedThreadIds?.length) return 'refused: seedThreadIds cannot ride to another host; put what the thread needs into firstMessage.'
    if (args.after) return AFTER_HERE_ONLY
    // A plan file is this host's: its text goes with the start.
    const plan = planSent(reg, callerNow, args, toWork ? { job: named.row ?? 'elsewhere' } : 'repo')
    if (typeof plan === 'string') return plan
    const firstMessage = withPlan(args.firstMessage, plan)
    /** the job travels with a thread that carries one, and with a start that would carry it here (work/scope.ts `scopeAtBirth`) */
    const sector = mark ? mark.projectSector : (await reg.kindLiveOf?.(callerNow.id)) && !ONE_KIND_WITHHELD.includes(own.sector ?? '') ? (own.sector ?? undefined) : undefined
    const common = { threadType: args.threadType, provider: run.provider, model: run.model, reasoning: run.reasoning, ...(args.context1m ? { context1m: true } : {}), ...(args.title ? { title: args.title } : {}), ...(args.plannedId ? { childId: args.plannedId } : {}), ...(args.placed ? { placed: args.placed } : {}), firstMessage: '', projectId: null as string | null, cwd: binding ? '/' : callerNow.cwd }
    try {
      let started: StartedThread
      if (toWork) {
        // The job's sector rides along: a computer that does not hold the job finds or makes its stand-in by it, and
        // asks the job's home about this repo before anything starts.
        const jobFacts = named.row ? workHomeOf(named.row) : { sector: named.link?.workSector ?? null, ...(named.link?.sectorOwner ? { sectorOwner: named.link.sectorOwner } : {}) }
        started = await crossHost.startThread(callerNow, far, {
          ...common,
          // A worker runs it in the starter's own repo, which it finds or clones by its project (crossHostThreads.ts `startInStarterRepo`).
          ...(fromWork ? {} : { projectId: rootProject(reg, own, callerNow)?.id ?? null }),
          work: { kind: 'start', message: firstMessage, sector: jobFacts.sector, ...(jobFacts.sectorOwner ? { sectorOwner: jobFacts.sectorOwner } : {}), workspaceLinkId: null, workspaceName: null },
          link: { kind: 'work', from: ownSide, jobId: args.workspaceId! }
        })
      } else {
        const project = args.projectId ? reg.getProject(args.projectId) : null
        if (project && named.row && project.workspaceId !== named.row.id) return notItsProjectWords(project.id, named.row.name, namedRows(reg.listProjects().filter((p) => p.workspaceId === named.row!.id), named.row))
        // The project at the repo's own folder stands for the repo, so a computer can find or make its copy.
        const root = project ?? (named.row ? rootProject(reg, named.row, callerNow) : null)
        const cwd = root?.cwd ?? named.row?.path ?? common.cwd
        if (!job) {
          if (!named.row) return named.link ? onlyElsewhere(named.name) : `refused: unknown workspaceId "${args.workspaceId}". app_linked_workspaces names the workspaces linked to this one.`
          started = await crossHost.startThread(callerNow, far, { ...common, firstMessage, placeAccess: true, projectId: root?.id ?? null, cwd })
        } else
          started = await crossHost.startThread(callerNow, far, {
            ...common,
            ...(binding ? { childId: binding.childId, binding } : root ? { projectId: root.id, cwd } : {}),
            link: {
              message: firstMessage, from: { ...job, ...(fromWork ? { linkId: ownSide.linkId ?? null } : {}) }, workspaceId: args.workspaceId!,
              // An id this host does not hold is the far host's own.
              projectId: binding || !project ? (args.projectId ?? null) : null,
              ...(binding ? {} : { codeLinkId: named.row?.linkId ?? named.link?.codeLinkId ?? null, ...(mark ? { starter: { ...ownSide, linkId: ownSide.linkId ?? reg.projectLinkFacts?.(rootProject(reg, own, callerNow)?.id ?? '')?.workspaceLinkId ?? null } } : {}), ...(sector ? { sector } : {}) }),
              ...(binding ? { kind: 'task' as const, task: { ...binding.task, grant: binding.grant, host: binding.target.host } } : { kind: 'code' as const })
            }
          })
      }
      return started
    } catch (err) {
      const said = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim()
      // The far host's own refusal comes whole (a wrong project is answered with its projects' names and ids); only a fault is read for the link being down.
      if (said.startsWith('refused: ')) return said.slice(0, 4_000)
      const why = said.slice(0, 300)
      return /offline|out of reach|not connected|no host is linked/i.test(why) ? `refused: ${far} is offline; nothing was started. Retry when it is back.` : `refused: ${why}`
    }
  }
  let target = named.row
  // The job of a thread another computer started: its home confirms the link, and this host keeps a stand-in of it.
  if (!target && isOwnJob && mark && reg.projectSites) {
    try {
      const site = await reg.projectSites.birth(mark, own.id)
      target = reg.listWorkspaces().find((w) => w.id === site.from.workspaceId) ?? null
    } catch (err) {
      return `refused: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  if (!target) {
    const lives = named.link ? (toWork ? named.link.workHost : named.link.codeHost) : null
    if (lives && !toWork && !job) return onlyElsewhere(named.name)
    return lives
      ? `refused: ${named.name} is not on this computer; pass environmentId "${lives}" to start the thread where it is.`
      : `refused: unknown workspaceId "${args.workspaceId}". app_linked_workspaces names the workspaces linked to this one.`
  }
  if (toWork && !job && !workspacesLinked(facts, ownSide, sideOf(facts, target))) return notLinkedWords(own.name, target.name)
  const project = args.projectId ? reg.getProject(args.projectId) : null
  if (args.projectId && (!project || project.workspaceId !== target.id)) return notItsProjectWords(args.projectId, target.name, namedRows(reg.listProjects().filter((p) => p.workspaceId === target.id), target))
  const seeds = (args.seedThreadIds ?? []).map((id) => reg.get(id))
  if (seeds.some((s) => !s)) return 'refused: seedThreadIds contains an unknown thread id. app_list_threads shows valid ids.'
  const unreached = seeds.find((s) => !withinFence(facts, callerNow, s!))
  if (unreached) return `refused: seed thread "${unreached.id}" is outside this thread's reach. Nothing was started; a seed is of this thread's own workspace or one linked to it. Read any other with app_read_thread and say what matters in firstMessage.`
  // A master's `after` holds here as on any start of its batch (scheduler.ts): the sibling it names must be of that batch.
  const membership = batchMembershipOf(callerNow)
  const afterRefused = afterRefusal(reg, membership, args.after)
  if (afterRefused) return afterRefused
  const task = binding ? await import('./work/links/task') : null
  if (binding && !task?.stillLinkedForRegistry(reg, binding)) return 'refused: the linked target changed.'
  let thread: SessionMeta
  try {
    thread = await reg.startWith(
      {
        ...(binding ? { id: binding.childId, about: taskChip(binding.task.taskId) } : args.plannedId ? { id: args.plannedId } : {}),
        provider: run.provider,
        model: run.model,
        reasoning: run.reasoning,
        // A thread across a link runs at his New threads access for its workspace, never the caller's grant.
        ...(args.context1m ? { context1m: true } : {}),
        threadType: args.threadType,
        title: args.title,
        parentId: null,
        ...(args.master ? { master: true } : {}),
        startedBy: caller.id,
        ...(args.after ? { after: args.after } : {}),
        // An explicit plan rides into the local linked start; the target's own check holds it (a Work build's plan is
        // its own Work home's planner's, sessions.ts `workPlanRefusal`: Sol R9-S4).
        ...(args.planPath ? { planPath: args.planPath } : {}),
        ...(project ? { projectId: project.id } : { workspaceId: target.id })
      },
      args.firstMessage,
      {
        attachments: seeds.length ? seeds.map((s) => ({ path: `thread:${s!.id}`, name: s!.title, kind: 'thread' as const, sessionId: s!.id })) : undefined,
        by: { kind: 'thread', sessionId: caller.id }
      }
    )
  } catch (err) {
    if (err instanceof WorkRefused) return err.message
    throw err
  }
  const created = reg.get(thread.id) ?? thread
  const detail = created.status === 'queued' ? reg.queuedDetail(thread.id) : null
  return { threadId: thread.id, title: created.title, ...(created.status === 'queued' ? { status: detail ? `queued: ${detail}` : 'queued' } : {}) }
}

/** A thread's own workspace as a link names it, and whether it is a job; null outside every workspace. */
function linkSideOfThread(reg: SessionRegistry, caller: SessionMeta): { side: { host: string; workspaceId: string; linkId: string | null }; work: boolean } | null {
  const facts = scopeFactsOf(reg)
  const work = sessionScopeOf(caller) === 'work'
  const home = work ? workHomeOfSession(facts, caller) : workspaceOfSession(facts, caller)
  if (!home || typeof home === 'string') return null
  return { side: { host: hostOf(facts), workspaceId: home.id, linkId: home.linkId ?? null }, work }
}

/** Whether a thread's workspace has a link: app_linked_workspaces is listed only then. */
export function hasLinks(reg: SessionRegistry, caller: SessionMeta): boolean {
  // A repo thread of a job this computer keeps a stand-in of: a stand-in holds no links, so the list is asked of the
  // job's home at the call (`linkedWorkspacesNow`), and the tool is offered for it.
  if (marked(caller) && caller.agentType !== 'reviewer' && jobHereOf(scopeFactsOf(reg), caller)?.home) return true
  return appLinkedWorkspaces(reg, caller).length > 0
}

/**
 * `app_linked_workspaces`: the workspaces linked to the caller's (docs/agents/workspace-links.md), with the ids
 * app_start_thread takes. A Work thread is told its linked code workspaces, each one's folder and projects when it
 * lives on this host; a code thread its linked jobs.
 */
export function appLinkedWorkspaces(reg: SessionRegistry, caller: SessionMeta): Record<string, unknown>[] {
  if (caller.agentType === 'reviewer' && caller.scope === 'work') return []
  const facts = scopeFactsOf(reg)
  const rows = linksOf(facts)
  const own = linkSideOfThread(reg, caller)
  if (!own) return []
  const here = own.side.host
  const mark = marked(caller) ? caller.linkFrom! : null
  const jobRow = mark ? jobHereOf(facts, caller) : null
  if (mark && !jobRow && mark.host === here) return []
  const isJob = (r: WorkspaceLink, host: string, id: string): boolean => r.workHost === host && r.workWorkspaceId === id
  /** the rows of the jobs this thread may start in: its own alone for a thread of a job, else each its repo is linked to */
  const mine = rows.filter((r) => codeSideIs(r, own.side) && (!mark || isJob(r, mark.host, mark.workspaceId)))
  const jobs = own.work ? [] : [...new Map(mine.map((r) => [`${r.workHost} ${r.workWorkspaceId}`, r])).values()]
  const shelf = rows.filter((r) => (own.work ? isJob(r, here, own.side.workspaceId) : jobs.some((j) => isJob(r, j.workHost, j.workWorkspaceId)) && !codeSideIs(r, own.side)))
  const seen = new Set<string>()
  const repos = shelf
    .flatMap((r) => {
      // Every copy of the code workspace this host knows: its own (one linkId on several hosts is one workspace) first,
      // then the copy the link names on another host. A copy here starts with no other host involved.
      const copies = reg.listWorkspaces().filter((w) => workspaceKindOf(w) !== 'work' && codeSideIs(r, sideOf(facts, w))).map((w) => ({
        kind: 'code',
        name: w.name,
        host: here,
        workspaceId: w.id,
        folder: w.path,
        projects: namedRows(reg.listProjects().filter((p) => p.workspaceId === w.id), w).map((p) => ({ projectId: p.id, name: p.name })),
        start: `app_start_thread with workspaceId (this host: preferred, its folder is local${w.linkId ? '; environmentId too for its copy on another computer' : ''})`
      }))
      // A thread outside the fence crosses by its own copy's path (`startAcrossNow`), so a repo only elsewhere is not offered it.
      const far = r.codeHost !== here && (own.work || mark) ? [{ kind: 'code', name: r.codeName, host: r.codeHost, workspaceId: r.codeWorkspaceId, start: `app_start_thread with workspaceId and environmentId "${r.codeHost}"` }] : []
      return [...copies, ...far]
    })
    .filter((e) => !seen.has(`${e.host} ${e.workspaceId}`) && !!seen.add(`${e.host} ${e.workspaceId}`))
  const types = '(chat, research, planning or implementation)'
  return [
    ...jobs.map((r) => ({ kind: 'job', name: r.workName, host: r.workHost, workspaceId: r.workWorkspaceId, start: r.workHost === here ? `app_start_thread with workspaceId ${types}` : `app_start_thread with workspaceId and environmentId "${r.workHost}" ${types}` })),
    ...repos
  ]
}

/** `app_linked_workspaces` as a thread asks it: a job kept on another computer is read there now. */
export const linkedWorkspacesNow = (reg: SessionRegistry, caller: SessionMeta): Promise<Record<string, unknown>[]> =>
  withLinksOf(reg, caller, () => appLinkedWorkspaces(reg, caller))

/** Where a Work thread's words come from, by name: its job, or "Work" for one with no job. */
export function materialOrigin(reg: SessionRegistry, workThread: SessionMeta): string {
  const home = workHomeOfSession(scopeFactsOf(reg), workThread)
  return typeof home === 'string' ? 'Work' : home.name
}

// ── thread notes (threadNotes.ts) ────────────────────────────────────

export interface UpdateNotesArgs {
  section: string
  mode?: 'replace' | 'append'
  content: string
}

/** One section replaced or appended in the caller's notes; the answer
 *  names the file (the harness may read it directly) and the section's
 *  size, never the whole text — the model wrote it. */
export function appUpdateNotes(reg: SessionRegistry, caller: SessionMeta, args: UpdateNotesArgs): string {
  const section = canonicalSection(args.section)
  if (!section) return 'refused: section must name a heading.'
  // The status has one way in, whichever tool names it.
  if (section === STATUS_SECTION) return appPostStatus(reg, caller, { status: args.content })
  if (args.content.length > NOTES_MAX_CHARS) return `refused: content over ${NOTES_MAX_CHARS} characters — notes are a brief, not a transcript.`
  if (reg.notesStreak(caller.id) === 'stop') return NOTES_STREAK_STOP
  const mode = args.mode ?? 'replace'
  const doc = reg.notes.update(caller.id, { section, mode, content: args.content })
  const body = sectionBody(doc.text, section)
  const lines = body ? body.split('\n').filter((l) => l.trim()).length : 0
  const known = (NOTE_SECTIONS as readonly string[]).includes(section) ? '' : ' (a heading of your own, kept after the fixed ones)'
  return `notes updated: ${section} ${mode === 'append' ? 'appended' : 'replaced'}, now ${lines} line${lines === 1 ? '' : 's'}${known}.${doc.path ? ` File: ${doc.path}` : ''}`
}

/** A word only the build speaks: landed, a rebase, a commit's id. A thread's brief says them last, close at hand when it
 *  writes its status, and no wording of the tool's description kept them out. */
const BUILD_WORD = /\b(landed|rebas(?:e|ed|es|ing)|(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40})\b/i
/** The threads whose last try was turned back for one: the next try stands, whatever it holds. */
const turnedBack = new Set<string>()
/** The build word a post holds, once a post: null when it has none, or was turned back already. */
export function buildWordOnce(sessionId: string, line: string): string | null {
  if (turnedBack.has(sessionId)) return null
  const word = BUILD_WORD.exec(line)?.[0] ?? null
  if (word) turnedBack.add(sessionId)
  return word
}

/**
 * post_status: the caller's status as a thing happens. One sentence of at most STATUS_MAX_CHARS for every thread
 * (longer is refused with the limit, never cut); it is the notes' Status section, and the notes' listener
 * (sessions.ts) writes its `status-update` row, so the board, the feed and every reader of `stateLine` follow. The line
 * it already has posts nothing. One in the build's words is turned back once, with what to write instead.
 */
export function appPostStatus(reg: Pick<SessionRegistry, 'notes'> & Partial<Pick<SessionRegistry, 'postSummary'>>, caller: SessionMeta, args: { status: string; summary?: string }): string {
  const line = statusText(args.status)
  if (!line) return 'refused: say where things stand in one sentence.'
  const word = args.summary?.trim() ? null : buildWordOnce(caller.id, line)
  if (word) return `not posted: "${word}" is the project's word. Write it to the person: what they can do now that they could not, and from when. No code words.`
  if (line.length > STATUS_MAX_CHARS) return `refused: that is ${line.length} characters; a status is one sentence of at most ${STATUS_MAX_CHARS}.`
  // The summary he asked for (statusSummary.ts): its row carries the updates it stands for. With no such order
  // standing (none asked, the wait over, an earlier order's id), it is a status like any other.
  if (args.summary?.trim() && reg.postSummary?.(caller.id, line, args.summary)) return 'posted: it stands for your updates before it, which are archived behind it.'
  const current = reg.notes.read(caller.id).text
  const next = withStatus(current || emptyNotes(), line)
  if (stateLine(next) === stateLine(current)) return 'not posted: that is already your status.'
  reg.notes.write(caller.id, next, Date.now(), 'tool')
  turnedBack.delete(caller.id)
  // With the answer goes the time the board shows for its result, so its next "when" is the board's (eta/host.ts).
  const note = statusEta(caller, line)
  return note ? `posted.${note}` : 'posted'
}

/** The board's time for the thread's result, said with a posted status; nothing when the host has none. */
function statusEta(caller: SessionMeta, line: string): string {
  try {
    return etas()?.statusNote(caller, line) ?? ''
  } catch {
    return ''
  }
}

export const POST_STATUS_SHAPE = {
  status: z.string().min(1).describe(POST_STATUS_PARAMS.status),
  summary: z.string().optional().describe(POST_STATUS_PARAMS.summary)
}

/** note_decision: one away row on the caller (sessions.ts awayNotice), counted toward the return toast. */
export function appNoteDecision(reg: Pick<SessionRegistry, 'awayNotice'>, caller: SessionMeta, args: { decision: string }): string {
  const decision = args.decision.replace(/\s+/g, ' ').trim()
  if (!decision) return 'refused: say what you decided.'
  if (decision.length > NOTE_DECISION_MAX_CHARS) return `refused: one line of at most ${NOTE_DECISION_MAX_CHARS} characters.`
  return reg.awayNotice(caller.id, 'decision', decision) ? 'noted' : 'already noted'
}

/** playbook (src/shared/playbook/tool.ts): one chapter, read-only. */
export const PLAYBOOK_SHAPE = {
  chapter: z.string().max(200).optional().describe(PLAYBOOK_PARAMS.chapter)
}

/** plan_threads: the run plan's tool (contract-runplan.ts, runPlan/tool.ts), and its old form, the ETA's list (eta/host.ts). */
export { PLAN_THREADS_SHAPE } from '@shared/contract-runplan'

/**
 * `plan_threads` for any harness: a run plan call goes to the host's run plans (runPlan/index.ts), a call in today's
 * form (titles alone) to the ETA's list of what is coming, as before.
 */
export function planThreadsTool(caller: SessionMeta, args: PlanThreadsArgs): string | Promise<string> {
  if (isRunPlanCall(args)) {
    const plans = runPlans()
    return plans ? plans.propose(caller, args) : 'refused: run plans are not available here'
  }
  const e = etas()
  return e ? e.planThreads(caller, { threads: (args.threads ?? []).map(({ title, type, threadType, minutes, after }) => ({ title, type: type ?? threadType, minutes, after })) }) : 'refused: expected times are not available here'
}

export const NOTE_DECISION_SHAPE = {
  decision: z.string().min(1).describe(NOTE_DECISION_PARAMS.decision)
}

/** note_asks (askList.ts): what the person asked for, recorded, moved or listed. Loose items, checked by `readNoteAsks`. */
export const NOTE_ASKS_SHAPE = {
  asks: LooseNoteAsksSchema.shape.asks.describe(NOTE_ASKS_PARAMS.asks),
  moves: LooseNoteAsksSchema.shape.moves.describe(NOTE_ASKS_PARAMS.moves)
}

export const UPDATE_NOTES_SHAPE = {
  section: z.string().min(1).max(80).describe(UPDATE_NOTES_PARAMS.section),
  mode: z.enum(['replace', 'append']).optional().describe(UPDATE_NOTES_PARAMS.mode),
  content: z.string().max(NOTES_MAX_CHARS).describe(UPDATE_NOTES_PARAMS.content)
}

// ── agent HTML pages (ported from T3 Code) ───────────────────────────

export interface HtmlPreviewArgs {
  parts?: unknown
  html?: string
  path?: string
  width?: number
  appearance?: HtmlRenderAppearance
}

export interface HtmlRenderArgs {
  parts?: unknown
  html?: string
  path?: string
  title: string
  height?: number
}

// The threads that have had the free page's rules: once each, with the first page they write by hand. Kept in
// memory, so a thread may get them once more after a restart.
const guided = new Set<string>()

/** The free page's rules for a thread's first page written by hand, and nothing after. */
function guideOnce(sessionId: string | undefined, args: { parts?: unknown; path?: string }): { guide?: string } {
  const byHand = args.parts === undefined && !/\.json$/i.test(args.path ?? '')
  if (!sessionId || !byHand || guided.has(sessionId)) return {}
  guided.add(sessionId)
  return { guide: FREE_PAGE_GUIDE }
}

/**
 * What a page's `path` may name for this caller. A thread held inside a fence (a Work thread, a marked code
 * thread: `fencedSession`) reads only its own folder, attachments and the repos open to it, since `path` would else bring in any
 * .html or .json on the host, another job's among them, and hand it back as a picture. The same rule judges
 * every local picture its page names. Any other thread reads
 * the host's files with its own tools, so `path` gives it nothing new.
 */
export function pagePathReach(
  sessionId: string | undefined,
  sessions: Pick<SessionRegistry, 'get'> | null = registry,
  attachments: (session: SessionMeta) => string[] = attachmentDirsOf
): { mayRead?: (realPath: string) => Promise<boolean> } {
  const session = sessionId ? sessions?.get(sessionId) : undefined
  if (!session || !fencedSession(session)) return {}
  let own: string[] = []
  try {
    own = attachments(session)
  } catch {
    // not known: refused below
  }
  // Its attachment folders are not known, so a sibling thread's could not be told from its own: it reads nothing
  // by path, rather than its whole folder.
  if (own.length === 0) return { mayRead: async () => false }
  const checkouts = reposOpenTo(session, (id) => sessions?.get(id)).map((repo) => repo.cwd)
  return { mayRead: fencedPageReach({ folder: session.cwd, own, checkouts }) }
}

/** Screenshot + metrics of a page; throws with a message the agent can act on. */
export async function appHtmlPreview(args: HtmlPreviewArgs, sessionId?: string): Promise<HtmlPreview & { guide?: string }> {
  const result = await previewHtml({ ...args, ...(sessionId ? { sessionId } : {}), ...pagePathReach(sessionId) })
  return { ...result, ...guideOnce(sessionId, args) }
}

/** Publish a page into the calling thread; throws with a message the agent can act on. */
export async function appHtmlRender(
  sessionId: string,
  args: HtmlRenderArgs
): Promise<{ htmlRender: HtmlRenderReference; message: string; findings?: readonly string[]; guide?: string }> {
  const { reference, findings } = await publishHtml({ sessionId, ...args, ...pagePathReach(sessionId) })
  let message = HTML_RENDER_SHOWN_MESSAGE
  if (registry?.resourceHost) {
    try {
      await (await registry.resourceHost()).publish(sessionId, reference.pageId, reference.title)
    } catch {
      message += ' The page remains in this thread. Its Resources folder was unavailable.'
    }
  }
  return { htmlRender: reference, message, ...(findings ? { findings } : {}), ...guideOnce(sessionId, args) }
}

/** The MCP content parts of a preview: the metrics as JSON, then the screenshot. */
export function htmlPreviewContent(result: HtmlPreview): Array<
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
> {
  const { png, ...metrics } = result
  return [
    { type: 'text', text: JSON.stringify(metrics) },
    { type: 'image', data: png, mimeType: 'image/png' }
  ]
}

type ToolResult = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>
  isError?: boolean
}

/** Errors come back as tool results, so the model reads the message and fixes the page. */
async function htmlTool(run: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await run()
  } catch (err) {
    return {
      content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
      isError: true
    }
  }
}

/** A page as data, as text or as a file; `pageSource` (htmlRender.ts) takes exactly one. A harness that sends
 *  the list as a JSON string is read as the list. */
const PAGE_SOURCE_SHAPE = {
  parts: z.array(z.unknown()).max(200).or(z.string().max(MAX_PAGE_SOURCE_CHARS)).optional().describe(HTML_TOOL_PARAMS.parts),
  html: z.string().min(1).max(MAX_PAGE_SOURCE_CHARS).optional().describe(HTML_TOOL_PARAMS.html),
  path: z.string().min(1).max(4096).optional().describe(HTML_TOOL_PARAMS.path)
}

export const HTML_PREVIEW_SHAPE = {
  ...PAGE_SOURCE_SHAPE,
  width: z.number().int().min(240).max(1600).optional().describe(HTML_TOOL_PARAMS.width),
  appearance: z.enum(['dark', 'light']).optional().describe(HTML_TOOL_PARAMS.appearance)
}

export const HTML_RENDER_SHAPE = {
  ...PAGE_SOURCE_SHAPE,
  title: z.string().min(1).max(HTML_RENDER_MAX_TITLE_LENGTH).describe(HTML_TOOL_PARAMS.title),
  height: z
    .number()
    .int()
    .min(HTML_RENDER_MIN_HEIGHT)
    .max(HTML_RENDER_MAX_HEIGHT)
    .optional()
    .describe(HTML_TOOL_PARAMS.height)
}

export const PAGE_GUIDE_SHAPE = {
  part: z.string().max(40).optional().describe(HTML_TOOL_PARAMS.part),
  free: z.boolean().optional().describe(HTML_TOOL_PARAMS.free)
}

export const htmlPreviewTool = (args: HtmlPreviewArgs, sessionId?: string): Promise<ToolResult> =>
  htmlTool(async () => ({ content: htmlPreviewContent(await appHtmlPreview(args, sessionId)) }))

export const htmlRenderTool = (sessionId: string, args: HtmlRenderArgs): Promise<ToolResult> =>
  htmlTool(async () => text(JSON.stringify(await appHtmlRender(sessionId, args))))

// ── the MCP toolset (claude sessions, in-process) ────────────────────

// A guest link's address never reaches a thread through the app's own tools: it reads as its chip.
const text = (t: string): { content: [{ type: 'text'; text: string }] } => ({
  content: [{ type: 'text', text: maskGuestAddresses(t) }]
})

export const CITE_SHAPE = {
  url: z.string().min(1).max(2000).describe(CITE_TOOL_PARAMS.url),
  claim: z.string().min(1).max(CITE_CLAIM_MAX).describe(CITE_TOOL_PARAMS.claim),
  title: z.string().max(300).optional().describe(CITE_TOOL_PARAMS.title)
}

let projectPlans: ProjectPlans | null = null
export function setProjectPlans(plans: ProjectPlans | null): void {
  projectPlans = plans
}

// The skill tools every thread gets (skills/tools.ts holds their one body; the bridge reaches it through index.ts).
let skillTools: SkillToolDeps | null = null
export function setAppSkillTools(deps: SkillToolDeps | null): void {
  skillTools = deps
}

/**
 * An add-on add or remove as a Work thread may make it, whichever harness asks
 * (Claude's tools here, the bridge's app.addonAdd and app.addonRemove in
 * index.ts): its own workspace's scope only, as one for every workspace would
 * reach code threads; a string is the refusal. A code thread's args pass as
 * they are.
 */
export function workAddonArgs<A extends { scope?: 'workspace' | 'global'; moveTo?: 'workspace' | 'global' }>(
  caller: SessionMeta,
  args: A
): A | string {
  if (fencedSession(caller) && sessionScopeOf(caller) !== 'work') return MARKED_ADDON_REFUSAL
  if (sessionScopeOf(caller) !== 'work') return args
  return args.scope === 'global' || args.moveTo === 'global' ? WORK_ADDON_REFUSAL : { ...args, scope: 'workspace' }
}

export const WORK_ADDON_REFUSAL = "refused: a job's thread adds and removes add-ons for its own workspace only, never for every workspace."
/** A marked code thread (docs/agents/workspace-links.md) changes no add-on: one would reach his own threads. */
export const MARKED_ADDON_REFUSAL = 'refused: this thread adds and removes no add-ons. Which servers it loads is set in Project settings, Servers.'
export const MARKED_SKILL_REFUSAL = "refused: this thread writes and removes skills for its repo and its job only, never for every workspace: a skill there is read by threads outside both."
export const WORK_SKILL_REFUSAL = "refused: a job's thread writes and removes skills for its own workspace and the repos linked to it only, never for every workspace: a skill there is read by threads outside the job too."

/**
 * A skill is instructions other threads read. One a thread of a job wrote for
 * every workspace would be read by threads outside the job: the fence, crossed
 * by a file. So a thread of a job, in the job's folder or in a repo of it,
 * writes and removes skills for its job and that job's repos only (`reach`:
 * its own workspace and the ones joined to it, work/shelf.ts), and a Work
 * Chat, which has no job, not at all. skills/tools.ts asks it inside
 * skillWrite and skillRemove (`scopeRefusal`), so it holds for whichever
 * caller reaches them: a Claude tool here, the bridge's app.skill* in index.ts.
 */
export function workSkillRefusal(caller: SessionMeta, scopeWorkspaceId: string | null, reach: readonly string[] = []): string | null {
  const reached = scopeWorkspaceId !== null && reach.includes(scopeWorkspaceId)
  if (fencedSession(caller) && sessionScopeOf(caller) !== 'work') return reached ? null : MARKED_SKILL_REFUSAL
  if (!registry || sessionScopeOf(caller) !== 'work') return null
  const home = workHomeOfSession(scopeFactsOf(registry), caller)
  return typeof home !== 'string' && (scopeWorkspaceId === home.id || reached) ? null : WORK_SKILL_REFUSAL
}

export const SKILL_WRITE_SHAPE = {
  name: z.string().describe(SKILL_WRITE_PARAMS.name),
  harnesses: z
    .array(z.enum(['all', ...SKILL_VIEWS]))
    .min(1)
    .max(5)
    .optional()
    .describe(SKILL_WRITE_PARAMS.harnesses),
  scope: z.enum(['workspace', 'global']).optional().describe(SKILL_WRITE_PARAMS.scope),
  workspace: z.string().max(200).optional().describe(SKILL_WRITE_PARAMS.workspace),
  files: z
    .array(z.object({ path: z.string().max(1_024), text: z.string(), executable: z.boolean().optional() }))
    .max(SKILL_MAX_FILES)
    .optional()
    .describe(SKILL_WRITE_PARAMS.files),
  dir: z.string().optional().describe(SKILL_WRITE_PARAMS.dir)
}

export const SKILL_REMOVE_SHAPE = {
  name: z.string().describe(SKILL_REMOVE_PARAMS.name),
  scope: z.enum(['workspace', 'global']).optional().describe(SKILL_REMOVE_PARAMS.scope),
  workspace: z.string().max(200).optional().describe(SKILL_REMOVE_PARAMS.workspace)
}

const SKILLS_NOT_READY = 'error: the skills store is not ready on this host'
async function resourceCall(s: SessionMeta, call: ResourceCall) {
  if (!registry?.resourceHost) throw new Error('Resources are unavailable.')
  return text(JSON.stringify(await (await registry.resourceHost()).tool(liveCaller(s), call)))
}
/** The caller as the registry holds it now: its title and workspace may have moved since the harness booted. */
const liveCaller = (session: SessionMeta): SessionMeta => registry?.get(session.id) ?? session

export const PLAN_COMPLETE_TOOL_NAME = 'plan_complete'
export const PLAN_COMPLETE_TOOL_DESCRIPTION =
  'Planning and project-plan threads only: say the plan is COMPLETE — the plan file is fully written and every decision is settled. Call it once, as the last tool call before your closing message. For an ordinary plan the app then starts the implementation thread itself (when auto-start is on) and tells whoever started this plan; a project plan gets `status: complete` and the user picks the next milestone from its options — nothing starts on its own. Refused while the plan file is missing or empty.'
export const PLAN_COMPLETE_SHAPE = {
  summary: z.string().optional().describe('One line on what the plan covers (optional)')
}

export const MERGE_BRANCH_SHAPE = {
  repo: z.string().min(1).optional().describe(MERGE_BRANCH_PARAMS.repo),
  branch: z.string().optional().describe(MERGE_BRANCH_PARAMS.branch),
  push: z.boolean().optional().describe(MERGE_BRANCH_PARAMS.push),
  cancel: z.boolean().optional().describe(MERGE_BRANCH_PARAMS.cancel)
}

export const BATCH_GATE_SHAPE = {
  notes: z.string().optional().describe(BATCH_GATE_PARAMS.notes),
  release: z.boolean().optional().describe(BATCH_GATE_PARAMS.release),
  project: z.string().max(200).optional().describe(BATCH_GATE_PARAMS.project)
}

export const BATCH_RULES_SHAPE = {
  land: z.enum(['as-they-finish', 'all-at-once']).optional().describe(BATCH_RULES_PARAMS.land),
  steps: z.array(BatchStepSpecSchema).max(32).optional().describe(BATCH_RULES_PARAMS.steps),
  then: z.enum(['notify', 'archive-children']).optional().describe(BATCH_RULES_PARAMS.then),
  summary: z.string().optional().describe(BATCH_RULES_PARAMS.summary),
  startAgainAfter: z.number().int().min(START_AGAIN_RULE_MIN).max(START_AGAIN_RULE_MAX).nullable().optional().describe(BATCH_RULES_PARAMS.startAgainAfter),
  // An open object here, as the bridge lists it: rulesTool (batch.ts) checks it against StandingPatchSchema and refuses
  // with the field's path. The schema written out cost every master's request about 2.9 KB on Claude.
  standing: z.record(z.string(), z.unknown()).optional().describe(BATCH_RULES_PARAMS.standing)
}

export const RESTART_ELSEWHERE_SHAPE = {
  threadId: z.string().describe(RESTART_ELSEWHERE_PARAMS.threadId),
  environmentId: z.string().optional().describe(RESTART_ELSEWHERE_PARAMS.environmentId)
}

export const ADOPT_THREAD_SHAPE = {
  threadId: z.string().describe(ADOPT_THREAD_PARAMS.threadId)
}

export const NEEDS_YOU_SHAPE = {
  title: z.string().max(200).optional().describe(NEEDS_YOU_PARAMS.title),
  detail: z.string().max(2_000).optional().describe(NEEDS_YOU_PARAMS.detail),
  expiresInMinutes: z.number().positive().max(10_080).optional().describe(NEEDS_YOU_PARAMS.expiresInMinutes),
  check: z.string().min(1).max(1024).optional().describe(NEEDS_YOU_PARAMS.check),
  clear: z.string().optional().describe(NEEDS_YOU_PARAMS.clear)
}

export const MOVE_THREAD_SHAPE = {
  threadId: z.string().max(400).describe(MOVE_THREAD_PARAMS.threadId),
  to: z.string().max(200).describe(MOVE_THREAD_PARAMS.to),
  endJobs: z.boolean().optional().describe(MOVE_THREAD_PARAMS.endJobs)
}

export const ARCHIVE_THREADS_SHAPE = {
  which: z.enum(['done', 'all']).optional().describe(ARCHIVE_THREADS_PARAMS.which),
  threadIds: z.array(z.string()).max(100).optional().describe(ARCHIVE_THREADS_PARAMS.threadIds)
}

/** A chat that may still pin itself by starting a thread: the rule, and no "Remove as master" of his on it
 *  (sessions.ts mayPinItself). One he unpinned is listed no batch tool: every call would refuse. */
const mayPin = (row: SessionMeta): boolean => registry?.mayPinItself?.(row) ?? chatPinsItself(row)

/** The batch tools a thread's `app` server lists at its spawn: a master's,
 *  and the same ones for a chat that may yet pin itself, which lists them
 *  deferred (appToolsMcp). A thread that carries a job (`fenced`) has them
 *  too where he started it (`whole`, work/scope.ts `wholeMaster`), else no
 *  early gate, no deploy watch and no move. No job's thread is started again
 *  from the box's copy yet (startAgain.ts), so none is listed that. */
export function batchToolsFor(t: { master: boolean; fenced: boolean; whole?: boolean; mayPin: boolean }): string[] {
  if (!t.master && !t.mayPin) return []
  const whole = !t.fenced || !!t.whole
  return [BATCH_RULES_TOOL_NAME, ...(whole ? [BATCH_GATE_TOOL_NAME, DEPLOY_WATCH_TOOL_NAME] : []), ADOPT_THREAD_TOOL_NAME, ARCHIVE_THREADS_TOOL_NAME, ...(t.fenced ? [] : [RESTART_ELSEWHERE_TOOL_NAME]), ...(whole ? [MOVE_THREAD_TOOL_NAME] : []), NEEDS_YOU_TOOL_NAME]
}

/** Whether a thread, as a master, runs its batch as any master does (work/scope.ts `wholeMaster`). */
export const isWhole = (session: SessionMeta): boolean => wholeMaster((id) => registry?.get(id), session)

/** A master thread (the pin on its row), which alone gets the batch tools. */
export function isMaster(session: SessionMeta): boolean {
  return isMasterSession(session)
}

export const REVIEW_REQUEST_SHAPE = {
  recipe: z.string().max(80).optional().describe(REVIEW_REQUEST_PARAMS.recipe),
  kind: z.enum(['screens', 'plumbing', 'security', 'plan', 'docs', 'other']).optional().describe(REVIEW_REQUEST_PARAMS.kind),
  branch: z.string().max(400).optional().describe(REVIEW_REQUEST_PARAMS.branch),
  note: z.string().max(8_000).optional().describe(REVIEW_REQUEST_PARAMS.note),
  thread: z.string().max(256).optional().describe(REVIEW_REQUEST_PARAMS.thread),
  cancel: z.boolean().optional().describe(REVIEW_REQUEST_PARAMS.cancel)
}
export const REVIEW_READ_SHAPE = {
  id: z.string().max(40).describe(REVIEW_READ_PARAMS.id),
  review: z.string().max(256).optional().describe(REVIEW_READ_PARAMS.review)
}
export const REPORT_REVIEW_SHAPE = {
  score: ReportReviewSchema.shape.score.describe(REPORT_REVIEW_PARAMS.score),
  said: ReportReviewSchema.shape.said.describe(REPORT_REVIEW_PARAMS.said),
  findings: ReportReviewSchema.shape.findings.describe(REPORT_REVIEW_PARAMS.findings),
  checked: ReportReviewSchema.shape.checked.describe(REPORT_REVIEW_PARAMS.checked),
  unchecked: ReportReviewSchema.shape.unchecked.describe(REPORT_REVIEW_PARAMS.unchecked),
  earlier: ReportReviewSchema.shape.earlier.describe(REPORT_REVIEW_PARAMS.earlier)
}

/** A review seat's whole app server: report_review, and nothing else (reviews/engine.ts). */
function reviewSeatMcp(session: SessionMeta): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: 'app',
    version: '0.1.0',
    alwaysLoad: true,
    tools: [
      tool(REPORT_REVIEW_TOOL, REPORT_REVIEW_DESCRIPTION, REPORT_REVIEW_SHAPE, async (args) =>
        text(reviews()?.report(session, args) ?? 'refused: reviews are not available here')
      )
    ]
  })
}

/** Whether a thread is offered review_request and review_read: one with a branch to review, or a batch whose threads
 *  have them, that is no reviewer of either kind. A job's thread with no repo open has neither. */
export function offersReviewTools(session: Pick<SessionMeta, 'id' | 'agentType' | 'scope' | 'openedRepo' | 'isMaster' | 'parentId'> & Pick<Partial<SessionMeta>, 'openedRepos'>): boolean {
  return mayAskReviews(session) && (sessionScopeOf(session) !== 'work' || opensRepo(session) || (!!session.isMaster && !session.parentId))
}
/** Reviews run here and the thread is no reviewer of either kind: it is offered them once it has a branch. */
const mayAskReviews = (session: Pick<SessionMeta, 'id' | 'agentType'>): boolean =>
  !!reviews() && session.agentType !== 'reviewer' && !isReviewSeat(session.id)

export const REPORT_FINDINGS_SHAPE = {
  findings: z
    .array(
      z.object({
        file: z.string().describe(REVIEW_FINDING_PARAMS.file),
        line: z.number().int().optional().describe(REVIEW_FINDING_PARAMS.line),
        summary: z.string().describe(REVIEW_FINDING_PARAMS.summary),
        failure_scenario: z.string().describe(REVIEW_FINDING_PARAMS.failure_scenario),
        verdict: z.enum(['CONFIRMED', 'PLAUSIBLE']).optional().describe(REVIEW_FINDING_PARAMS.verdict),
        category: z.string().max(40).optional().describe(REVIEW_FINDING_PARAMS.category),
        short_summary: z.string().max(60).optional().describe(REVIEW_FINDING_PARAMS.short_summary)
      })
    )
    .max(REVIEW_FINDINGS_MAX)
    .describe(REPORT_FINDINGS_PARAMS.findings),
  level: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional().describe(REPORT_FINDINGS_PARAMS.level)
}

/** A thread that answers him and hands work off: a master, and a root chat. Its rarely used tools stay loaded (appToolsMcp). */
export function frontThread(session: SessionMeta): boolean {
  return isMaster(session) || (session.threadType === 'chat' && !session.parentId)
}

/** A prototype root thread, which alone gets pin_look and build_look (docs/agents/prototype-threads.md). */
export function isPrototype(session: Pick<SessionMeta, 'threadType' | 'parentId'> | null | undefined): boolean {
  return session?.threadType === 'prototype' && !session.parentId
}

export const PIN_LOOK_SHAPE = {
  title: z.string().max(400).describe(PIN_LOOK_PARAMS.title),
  note: z.string().max(2_000).describe(PIN_LOOK_PARAMS.note),
  picture: z.string().max(4_000).optional().describe(PIN_LOOK_PARAMS.picture),
  html: z.string().max(LOOK_HTML_MAX).optional().describe(PIN_LOOK_PARAMS.html),
  url: z.string().max(2_000).optional().describe(PIN_LOOK_PARAMS.url),
  branch: z.string().max(400).optional().describe(PIN_LOOK_PARAMS.branch),
  round: z.number().int().optional().describe(PIN_LOOK_PARAMS.round)
}

export const BUILD_LOOK_SHAPE = {
  look: z.string().max(400).describe(BUILD_LOOK_PARAMS.look),
  notes: z.string().max(LOOK_BUILD_NOTES_MAX).optional().describe(BUILD_LOOK_PARAMS.notes)
}

/** The plan tools a thread gets: plan_complete for the two types that write a plan. */
function writesPlan(session: SessionMeta): boolean {
  return (session.threadType === 'planning' || session.threadType === 'project-plan') && !session.parentId
}

async function mergeTool(session: SessionMeta, args: { repo?: string; branch?: string; push?: boolean; cancel?: boolean }, signal?: AbortSignal) {
  const reviews = mergeReviews()
  const live = registry?.get(session.id) ?? session
  return text(reviews ? await reviews.mergeBranch(live, args, signal) : 'refused: merge reviews are not available here')
}

/**
 * What lands and reviews a branch, as a thread has it: merge_branch, and review_request and review_read (the host's
 * reviews of this thread's branch, reviews/engine.ts; the call waits for the round). A thread in a job has them once it
 * opened a repo to change, and Claude Code gets them in that turn (`withWorkTools`).
 */
function repoTools(session: SessionMeta) {
  return [
    ...(codeToolsHidden(session, 'app.mergeBranch')
      ? []
      : [tool(MERGE_BRANCH_TOOL_NAME, MERGE_BRANCH_TOOL_DESCRIPTION, MERGE_BRANCH_SHAPE,
          (args, x) => mergeTool(session, args, (x as { signal?: AbortSignal } | undefined)?.signal))]),
    ...(offersReviewTools(session)
      ? [
          tool(REVIEW_REQUEST_TOOL, REVIEW_REQUEST_DESCRIPTION, REVIEW_REQUEST_SHAPE, async (args, x) => {
            const r = reviews()
            return text(r ? await r.request(liveCaller(session), args, (x as { signal?: AbortSignal } | undefined)?.signal) : 'refused: reviews are not available here')
          }),
          deferredTool(tool(REVIEW_READ_TOOL, REVIEW_READ_DESCRIPTION, REVIEW_READ_SHAPE, async (args) => text(reviews()?.read(liveCaller(session), args) ?? 'refused: reviews are not available here')))
        ]
      : [])
  ]
}

export function appToolsMcp(session: SessionMeta): McpSdkServerConfigWithInstance {
  if (isReviewSeat(session.id)) return reviewSeatMcp(session)
  // cite_source exists only inside a research tree (the handle reboots on
  // a retype, so the check at boot is current); elsewhere it would only refuse.
  const research = registry?.researchRootOf(session.id) !== null
  // Opening a linked repo adds what lands and reviews its branch (`repoTools`). The Work scope stays fixed.
  // A marked code thread keeps them, inside the rest of the fence: it lands its own branch (docs/agents/workspace-links.md).
  const master = isMaster(session)
  const batchTools = batchToolsFor({ master, fenced: fencedSession(session), whole: isWhole(session), mayPin: mayPin(session) })
  const batchTool = <T extends { _meta?: Record<string, unknown> }>(def: T): T => (master ? def : deferredTool(def))
  // Tools few threads call ride by name alone on a thread that builds, plans, researches or runs for a parent, and load
  // on its first tool search for them: of 500 threads on the box in December, 11 started a thread, 18 showed a page and
  // one proposed a link, while every one of them carried the three schemas (7.9 KB) on every request. A master and a
  // chat, which answer him and hand work off, keep them loaded, and a prototype its pages (docs/agents/prompt-overhead.md).
  const front = frontThread(session)
  const rareTool = <T extends { _meta?: Record<string, unknown> }>(def: T): T => (front ? def : deferredTool(def))
  const pageTool = <T extends { _meta?: Record<string, unknown> }>(def: T): T => (front || isPrototype(session) ? def : deferredTool(def))
  const server = createSdkMcpServer({
    name: 'app',
    version: '0.1.0',
    // Tool search is on for every claude thread (drivers/claude.ts): the app's own tools stay in every
    // prompt, while add-on tools, the add-on management tools and the skill tools are found by search (deferredTool).
    alwaysLoad: true,
    // A model-test attempt is listed its few tools alone (modelTests/fence.ts); its add-on tools join below as any thread's.
    tools: trialListed(session, [
      ...(research
        ? [
            tool(CITE_TOOL_NAME, CITE_TOOL_DESCRIPTION, CITE_SHAPE, async (args) =>
              text(registry ? registry.citeSource(session.id, args) : 'app registry not ready')
            )
          ]
        : []),
      // A Work plan's too: its build starts as a code plan's does (planFlow.ts).
      ...(writesPlan(session)
        ? [
            tool(PLAN_COMPLETE_TOOL_NAME, PLAN_COMPLETE_TOOL_DESCRIPTION, PLAN_COMPLETE_SHAPE, async (args) => {
              if (!registry) return text('app registry not ready')
              // A project plan completes into its file (projectPlan.ts); an
              // ordinary plan into the plan flow (planFlow.ts).
              if (session.threadType === 'project-plan') {
                return text(projectPlans ? projectPlans.complete(session.id) : 'app registry not ready')
              }
              const result = await registry.completePlan(session.id, args)
              return text(typeof result === 'string' ? result : JSON.stringify(result))
            })
          ]
        : []),
      ...(offersProposal(session) ? [
        rareTool(tool('links_propose', PROPOSE_DESCRIPTION, { pairs: z.array(z.object({ repo: z.string(), job: z.string() })), rest: z.string().optional() }, async args => text(await appLinksPropose(session.id, args))))
      ] : []),
      // Only a thread whose workspace has a link is listed the links (docs/agents/workspace-links.md).
      ...(registry && hasLinks(registry, session)
        ? [
            rareTool(tool(LINKED_WORKSPACES_TOOL_NAME, LINKED_WORKSPACES_DESCRIPTION, {}, async () =>
              text(registry ? JSON.stringify(await linkedWorkspacesNow(registry, registry.get(session.id) ?? session)) : 'app registry not ready')
            ))
          ]
        : []),
      tool(
        'app_list_threads',
        LIST_THREADS_DESCRIPTION,
        {
          allProjects: z.boolean().default(false).describe('true: all projects'),
          hosts: z.enum(['all']).optional().describe(FLEET_HOSTS_PARAM),
          query: z.string().optional().describe(FLEET_QUERY_PARAM)
        },
        async (args) => {
          if (!registry) return text('app registry not ready')
          if (args.query?.trim()) return text(JSON.stringify(await appSearchThreads(registry, session, args.query.slice(0, 500))))
          if (args.hosts === 'all') return text(JSON.stringify(await appListFleetThreads(registry, session, args.allProjects)))
          return text(JSON.stringify(await appListThreads(registry, session, args.allProjects)))
        }
      ),
      tool(
        'app_read_thread',
        READ_THREAD_DESCRIPTION,
        { threadId: z.string() },
        async (args) => {
          if (!registry) return text('app registry not ready')
          const digest = await appReadThread(registry, args.threadId, session)
          return text(
            digest ??
              `refused: unknown thread "${args.threadId}". app_list_threads shows valid ids.`
          )
        }
      ),
      rareTool(tool(
        'app_start_thread',
        "Start a thread the person asked for or approved: a handoff, or a worker they want started, one call each. Any catalog model, independent of subagent policy.",
        {
          ...(sessionScopeOf(session) === 'work' && master && registry && hasLinks(registry, session) ? {
            linkedTask: LinkedTaskSchema.optional().describe('Only for a master in the job itself. Use the chosen workspace and host. Repeat the same operation to check it.')
          } : {}),
          threadType: ThreadTypeSchema,
          provider: z.enum(providerIds(session)),
          model: z
            .string()
            .optional()
            .describe(
              `Defaults per provider: ${providerIds(session).map((p) => `${p}=${CATALOG[p].defaultModel}`).join(', ')}`
            ),
          reasoning: z
            .enum(REASONING_LEVELS)
            .optional()
            .describe("Use the model's ladder or omit for its default"),
          context1m: z
            .boolean()
            .optional()
            .describe(
              '1M context on supported Claude models only'
            ),
          projectId: z.string().optional().describe("Defaults to this thread's project"),
          environmentId: z.string().optional().describe(hostParamDescription()),
          needs: z.array(z.string()).optional().describe(NEEDS_PARAM_DESCRIPTION),
          workspaceId: z
            .string()
            .optional()
            .describe('Another workspace of this job: the job or a repo linked to it. See app_linked_workspaces.'),
          planPath: z
            .string()
            .optional()
            .describe(
              "Build from this plan file, defaulting to this thread's plan."
            ),
          seedThreadIds: z
            .array(z.string())
            .optional()
            .describe('Seed with these digests'),
          firstMessage: z
            .string()
            .describe('Self-contained brief'),
          title: z.string().optional(),
          after: z
            .string()
            .optional()
            .describe("Master only. Wait for this sibling ID."),
          master: z.boolean().optional().describe(MASTER_PARAM_DESCRIPTION),
          from: z.string().optional().describe(FROM_PARAM_DESCRIPTION),
          role: z.enum(RULE_ROLES).optional().describe(ROLE_PARAM_DESCRIPTION)
        },
        async (args) => {
          if (!registry) return text('app registry not ready')
          const result = await appStartThread(registry, session, args)
          if (typeof result === 'string') return text(result)
          if (result.operationId) return text(JSON.stringify(result))
          return text(
            JSON.stringify({
              ...result,
              // A pending start, or one its host keeps and still places, claims no thread: its words are the note.
              note: result.pending
                ? result.pending
                : result.starting
                  ? result.starting
                  : result.status
                  ? 'thread created and queued — it starts on its own when it may; visible to the user now'
                  : 'thread created and working — visible to the user now'
            })
          )
        }
      )),
      tool(UPDATE_NOTES_TOOL_NAME, UPDATE_NOTES_DESCRIPTION, UPDATE_NOTES_SHAPE, async (args) =>
        text(registry ? appUpdateNotes(registry, session, args) : 'app registry not ready')
      ),
      // post_status on every thread: its status added as a thing happens, in its master's feed.
      tool(POST_STATUS_TOOL_NAME, POST_STATUS_DESCRIPTION, POST_STATUS_SHAPE, async (args) =>
        text(registry ? appPostStatus(registry, session, args) : 'app registry not ready')
      ),
      deferredTool(tool('resource_file', 'File a finished thing for him to read or use in this thread’s Resources: a file, pictures, a page. Never a by-product.', ResourceInput.shape,
        async (args) => resourceCall(session, { tool: 'resource_file', args }))),
      deferredTool(tool('resources_list', 'List files in this thread’s Resources.', { text: z.string().optional() },
        async (args) => resourceCall(session, { tool: 'resources_list', args }))),
      deferredTool(tool('resource_read', 'Read a resource by id.', { id: z.string() },
        async (args) => resourceCall(session, { tool: 'resource_read', args }))),
      deferredTool(tool('board_edit', 'Make or change a board in Resources: boxes, arrows, notes. The user edits it too.', BoardEditInput.shape,
        async (args) => resourceCall(session, { tool: 'board_edit', args }))),
      deferredTool(tool('pictures_edit', 'Change a picture set. ops: add{path,label?,caption?,at?} remove{picture|note} order{pictures} caption{picture,label?,caption?} layout{layout:one|pair|walk} note{picture,x,y,text} (x,y 0-1) answer{note,text} done{note,done}.', { set: z.string(), ops: z.array(z.record(z.string(), z.unknown())) },
        async (args) => resourceCall(session, ResourceCall.parse({ tool: 'pictures_edit', args })))),
      // The skill tools on every thread, deferred: found by tool search. A change to a person's skill raises a card on the call's own row.
      deferredTool(tool(SKILL_LIST_TOOL, SKILL_LIST_DESCRIPTION, {}, async () => text(skillTools ? await skillList(skillTools, liveCaller(session)) : SKILLS_NOT_READY))),
      deferredTool(
        tool(SKILL_WRITE_TOOL, SKILL_WRITE_DESCRIPTION, SKILL_WRITE_SHAPE, async (args, x) =>
          text(skillTools ? await skillWrite(skillTools, liveCaller(session), args, { callId: toolUseIdOf(x) }) : SKILLS_NOT_READY)
        )
      ),
      deferredTool(
        tool(SKILL_REMOVE_TOOL, SKILL_REMOVE_DESCRIPTION, SKILL_REMOVE_SHAPE, async (args, x) => {
          if (!skillTools) return text(SKILLS_NOT_READY)
          return text(await skillRemove(skillTools, liveCaller(session), args, { callId: toolUseIdOf(x) }))
        })
      ),
      // note_decision on every thread: the record of a choice made while the person is away.
      tool(NOTE_DECISION_TOOL_NAME, NOTE_DECISION_DESCRIPTION, NOTE_DECISION_SHAPE, async (args) =>
        text(registry ? appNoteDecision(registry, session, args) : 'app registry not ready')
      ),
      // note_asks on every thread: the list of what he asked for. No thread has to call it. A master and a chat that
      // may become one take his notes, so they carry it; any other thread finds it by tool search.
      (master || mayPin(session) ? <T,>(def: T): T => def : deferredTool)(
        tool(NOTE_ASKS_TOOL_NAME, NOTE_ASKS_DESCRIPTION, NOTE_ASKS_SHAPE, async (args) => text((await askTools()?.note(liveCaller(session), args)) ?? 'app registry not ready'))
      ),
      ...repoTools(session),
      // batch_rules, batch_gate, deploy_watch, adopt_thread, archive_threads and needs_you
      // on a master thread (batch.ts): what the app does when the batch is done,
      // the gate and release run early, a deploy's end reported, an existing thread brought into the
      // batch, and threads taken out of it. A Work master keeps the ones that
      // manage its threads and its batch's rules, for the code threads it
      // started across a link (the land step alone, batch.ts); the gate is
      // a code batch's. A chat that is no master yet lists the same ones
      // deferred: it pins itself mid-turn by starting a thread (sessions.ts
      // selfPin), and the tool set is fixed at spawn; each call still checks
      // the pin (batch.ts refusal).
      ...(batchTools.includes(BATCH_RULES_TOOL_NAME)
        ? [
            batchTool(
              tool(BATCH_RULES_TOOL_NAME, BATCH_RULES_TOOL_DESCRIPTION, BATCH_RULES_SHAPE, async (args) => {
                const b = batches()
                const live = registry?.get(session.id) ?? session
                return text(b ? b.rulesTool(live, args) : 'refused: batches are not available here')
              })
            )
          ]
        : []),
      // batch_gate never for a master whose batch came from a job (a Work master, a marked code master): its
      // steps run at the batch's end as he listed them, never early on a thread's word with notes it wrote.
      ...(batchTools.includes(BATCH_GATE_TOOL_NAME)
        ? [
            batchTool(
              tool(BATCH_GATE_TOOL_NAME, BATCH_GATE_TOOL_DESCRIPTION, BATCH_GATE_SHAPE, async (args) => {
                const b = batches()
                const live = registry?.get(session.id) ?? session
                return text(b ? await b.gate(live, args) : 'refused: batches are not available here')
              })
            ),
            batchTool(
              tool(DEPLOY_WATCH_TOOL_NAME, DEPLOY_WATCH_TOOL_DESCRIPTION, {}, async () => {
                const b = batches()
                const live = registry?.get(session.id) ?? session
                return text(b ? await b.deployWatchTool(live) : 'refused: batches are not available here')
              })
            )
          ]
        : []),
      ...(batchTools.includes(ADOPT_THREAD_TOOL_NAME)
        ? [
            batchTool(
              tool(ADOPT_THREAD_TOOL_NAME, ADOPT_THREAD_TOOL_DESCRIPTION, ADOPT_THREAD_SHAPE, async (args) => {
                const b = batches()
                const live = registry?.get(session.id) ?? session
                return text(b ? await b.adoptTool(live, args) : 'refused: batches are not available here')
              })
            ),
            batchTool(
              tool(ARCHIVE_THREADS_TOOL_NAME, ARCHIVE_THREADS_TOOL_DESCRIPTION, ARCHIVE_THREADS_SHAPE, async (args) => {
                const b = batches()
                const live = registry?.get(session.id) ?? session
                return text(b ? await b.archiveTool(live, args) : 'refused: batches are not available here')
              })
            ),
            // restart_elsewhere: a thread whose computer dropped, started again on another from the box's copy (startAgain.ts).
            ...(batchTools.includes(RESTART_ELSEWHERE_TOOL_NAME)
              ? [
                  batchTool(
                    tool(RESTART_ELSEWHERE_TOOL_NAME, RESTART_ELSEWHERE_TOOL_DESCRIPTION, RESTART_ELSEWHERE_SHAPE, async (args) => {
                      const b = batches()
                      const live = registry?.get(session.id) ?? session
                      return text(b ? await b.restartElsewhereTool(live, args) : 'refused: batches are not available here')
                    })
                  )
                ]
              : []),
            // move_thread: a thread of the batch, at rest, to another of his computers (lane N5).
            ...(batchTools.includes(MOVE_THREAD_TOOL_NAME)
              ? [
                  batchTool(
                    tool(MOVE_THREAD_TOOL_NAME, MOVE_THREAD_TOOL_DESCRIPTION, MOVE_THREAD_SHAPE, async (args) => {
                      const b = batches()
                      const live = registry?.get(session.id) ?? session
                      return text(b ? await b.moveTool(live, args) : 'refused: batches are not available here')
                    })
                  )
                ]
              : []),
            batchTool(
              tool(NEEDS_YOU_TOOL_NAME, NEEDS_YOU_TOOL_DESCRIPTION, NEEDS_YOU_SHAPE, async (args) => {
                const b = batches()
                const live = registry?.get(session.id) ?? session
                return text(b ? b.needsYouTool(live, args) : 'refused: batches are not available here')
              })
            ),
            // playbook: one chapter of the master's playbook, read at its moment (src/shared/playbook; orchestration.ts playbookFor).
            batchTool(
              tool(PLAYBOOK_TOOL_NAME, PLAYBOOK_TOOL_DESCRIPTION, PLAYBOOK_SHAPE, async (args) =>
                text(playbookFor(registry?.get(session.id) ?? session, args.chapter))
              )
            ),
            // plan_threads: the master's run plan, which begins as it is filed or on his word (runPlan/), or titles alone for the board (eta/host.ts).
            batchTool(
              tool(PLAN_THREADS_TOOL, PLAN_THREADS_DESCRIPTION, PLAN_THREADS_SHAPE, async (args) => text(await planThreadsTool(registry?.get(session.id) ?? session, args)))
            )
          ]
        : []),
      // pin_look and build_look on a prototype thread (looks.ts): its looks, and the pick's build on his word.
      // A retype reboots the handle, so the check at boot is current; each call checks the type again.
      ...(isPrototype(session)
        ? [
            tool(PIN_LOOK_TOOL_NAME, PIN_LOOK_TOOL_DESCRIPTION, PIN_LOOK_SHAPE, async (args) => {
              const l = looks()
              return text(l ? await l.pin(liveCaller(session), args) : 'refused: looks are not available here')
            }),
            tool(BUILD_LOOK_TOOL_NAME, BUILD_LOOK_TOOL_DESCRIPTION, BUILD_LOOK_SHAPE, async (args) => {
              const l = looks()
              return text(l ? buildAnswer(await l.build(liveCaller(session), args, { kind: 'thread', sessionId: session.id })) : 'refused: looks are not available here')
            })
          ]
        : []),
      // report_findings only for the reviewer thread of a run, including a job repo: the handle
      // boots after the run is registered, so the check at boot is current.
      ...(!codeToolsHidden(session, 'app.reportFindings') && mergeReviews()?.isReviewer(session.id)
        ? [
            tool(REPORT_FINDINGS_TOOL_NAME, REPORT_FINDINGS_TOOL_DESCRIPTION, REPORT_FINDINGS_SHAPE, async (args) =>
              text(mergeReviews()?.reportFindings(session, args) ?? 'refused: merge reviews are not available here')
            )
          ]
        : []),
      pageTool(tool(HTML_PREVIEW_TOOL_NAME, HTML_PREVIEW_TOOL_DESCRIPTION, HTML_PREVIEW_SHAPE, (args) =>
        htmlPreviewTool(args, session.id)
      )),
      pageTool(tool(HTML_RENDER_TOOL_NAME, HTML_RENDER_TOOL_DESCRIPTION, HTML_RENDER_SHAPE, (args) =>
        htmlRenderTool(session.id, args)
      )),
      // The parts' fields: it rides with the page tools, loaded where they are and found by search where they are.
      pageTool(tool(PAGE_GUIDE_TOOL_NAME, PAGE_GUIDE_TOOL_DESCRIPTION, PAGE_GUIDE_SHAPE, async (args) => text(pageGuide(args)))),
      // Computer use on a Mac thread: deferred behind tool search, or loaded for a thread that is going to use it (computer/mcp.ts).
      // Carried to a Mac from here, a Work thread gets it only when its workspace may use that Mac.
      ...(computerHooks.current?.available() || farDesktopOk(session.id) ? computerTools(session) : []),
      // The in-app browser on a computer with Docket's window: every thread, deferred behind tool search until it is used (browser/tools.ts).
      ...browserTools(session, (id) => registry?.get(id)),
      // The add-on registry's management tools: deferred, found by tool search like the add-on tools themselves.
      deferredTool(
        tool(ADDON_LIST_TOOL, ADDON_LIST_DESCRIPTION, {}, async () => {
          const live = registry?.get(session.id) ?? session
          return text(addons ? addons.list(live) : 'refused: add-ons are not available here')
        })
      ),
      // A Work thread adds and removes add-ons in its own workspace's scope only: one for every workspace would reach
      // code threads, and a global row it cannot see is not its to remove (addons/scope.ts).
      deferredTool(
        tool(ADDON_ADD_TOOL, ADDON_ADD_DESCRIPTION, ADDON_ADD_SHAPE, async (args) => {
          const live = registry?.get(session.id) ?? session
          if (!addons) return text('refused: add-ons are not available here')
          const held = workAddonArgs(live, args)
          return text(typeof held === 'string' ? held : await addons.add(live, held))
        })
      ),
      deferredTool(
        tool(ADDON_REMOVE_TOOL, ADDON_REMOVE_DESCRIPTION, ADDON_REMOVE_SHAPE, async (args) => {
          const live = registry?.get(session.id) ?? session
          if (!addons) return text('refused: add-ons are not available here')
          const held = workAddonArgs(live, args)
          return text(typeof held === 'string' ? held : await addons.remove(live, held))
        })
      ),
      deferredTool(
        tool(ADDON_SIGN_IN_TOOL, ADDON_SIGN_IN_DESCRIPTION, ADDON_SIGN_IN_SHAPE, async (args) => {
          const live = registry?.get(session.id) ?? session
          if (!addons) return text('refused: add-ons are not available here')
          const held = workAddonArgs(live, args)
          return text(typeof held === 'string' ? held : await addons.signIn(live, held))
        })
      ),
      deferredTool(
        tool(ADDON_KEY_TOOL, ADDON_KEY_DESCRIPTION, ADDON_KEY_SHAPE, async (args) => {
          const live = registry?.get(session.id) ?? session
          if (!addons) return text('refused: add-ons are not available here')
          const held = workAddonArgs(live, args)
          return text(typeof held === 'string' ? held : await addons.key(live, held))
        })
      ),
      deferredTool(
        tool(ADDON_EDIT_TOOL, ADDON_EDIT_DESCRIPTION, ADDON_EDIT_SHAPE, async (args) => {
          const live = registry?.get(session.id) ?? session
          if (!addons) return text('refused: add-ons are not available here')
          const held = workAddonArgs(live, args)
          return text(typeof held === 'string' ? held : await addons.edit(live, held))
        })
      ),
      deferredTool(tool(ADDON_RECIPE_TOOL, ADDON_RECIPE_DESCRIPTION, ADDON_RECIPE_SHAPE, async (args) => text(addonRecipe(args.name))))
    ])
  })
  // The thread's add-on tools join the live server and follow the store (addons/exposure.ts).
  const instance = server.instance as unknown as McpServerLike
  // His servers over SSH, behind tool search, in step with his list: none in a thread that may use none (servers/tools.ts).
  const releases = [addons?.exposure.attach(session, instance), followServerTools(session, instance, () => registry?.get(session.id)?.cwd ?? session.cwd)]
  addonReleases.set(server, () => releases.forEach((release) => release?.()))
  return server
}

/** A model-test attempt's app tools: its few by name; any other thread's, all of them. */
function trialListed<T extends { name: string }>(session: Pick<SessionMeta, 'id'>, tools: T[]): T[] {
  return isFenced(session.id) ? tools.filter((t) => TRIAL_APP_TOOLS.includes(t.name)) : tools
}

const ADDON_ADD_SHAPE = {
  name: z.string().describe(ADDON_ADD_PARAMS.name),
  description: z.string().max(500).optional().describe(ADDON_ADD_PARAMS.description),
  transport: z.enum(['stdio', 'http']).describe(ADDON_ADD_PARAMS.transport),
  command: z.string().optional().describe(ADDON_ADD_PARAMS.command),
  args: z.array(z.string()).optional().describe(ADDON_ADD_PARAMS.args),
  env: z.array(z.string()).optional().describe(ADDON_ADD_PARAMS.env),
  tokenEnv: z.string().optional().describe(ADDON_ADD_PARAMS.tokenEnv),
  url: z.string().optional().describe(ADDON_ADD_PARAMS.url),
  headers: z.array(z.string()).optional().describe(ADDON_ADD_PARAMS.headers),
  auth: z.enum(['none', 'fields', 'oauth']).optional().describe(ADDON_ADD_PARAMS.auth),
  scope: z.enum(['workspace', 'global']).optional().describe(ADDON_ADD_PARAMS.scope),
  platforms: z.array(z.enum(['darwin', 'linux'])).optional().describe(ADDON_ADD_PARAMS.platforms),
  clientId: z.string().optional().describe(ADDON_ADD_PARAMS.clientId),
  clientPort: z.number().int().optional().describe(ADDON_ADD_PARAMS.clientPort),
  clientHost: z.enum(['localhost', '127.0.0.1']).optional().describe(ADDON_ADD_PARAMS.clientHost),
  scopes: z.array(z.string()).optional().describe(ADDON_ADD_PARAMS.scopes)
}
const ADDON_REMOVE_SHAPE = {
  name: z.string().describe(ADDON_REMOVE_PARAMS.name),
  scope: z.enum(['workspace', 'global']).optional().describe(ADDON_REMOVE_PARAMS.scope)
}
const ADDON_SIGN_IN_SHAPE = {
  name: z.string().describe(ADDON_SIGN_IN_PARAMS.name),
  scope: z.enum(['workspace', 'global']).optional().describe(ADDON_SIGN_IN_PARAMS.scope),
  cancel: z.boolean().optional().describe(ADDON_SIGN_IN_PARAMS.cancel)
}
const ADDON_KEY_SHAPE = {
  name: z.string().describe(ADDON_KEY_PARAMS.name),
  key: z.string().describe(ADDON_KEY_PARAMS.key),
  scope: z.enum(['workspace', 'global']).optional().describe(ADDON_KEY_PARAMS.scope)
}
const ADDON_EDIT_SHAPE = {
  name: z.string().describe(ADDON_EDIT_PARAMS.name),
  scope: z.enum(['workspace', 'global']).optional().describe(ADDON_EDIT_PARAMS.scope),
  enabled: z.boolean().optional().describe(ADDON_EDIT_PARAMS.enabled),
  newName: z.string().optional().describe(ADDON_EDIT_PARAMS.newName),
  moveTo: z.enum(['workspace', 'global']).optional().describe(ADDON_EDIT_PARAMS.moveTo)
}
const ADDON_RECIPE_SHAPE = { name: z.string().optional().describe(ADDON_RECIPE_PARAMS.name) }

const PROPOSE_DESCRIPTION = 'Suggest links for his press. Repo name/path/key, job name/sector. rest: job for unassigned repos.'
const offersProposal = (s?: SessionMeta | null) => canPropose(s) && (!fleet || fleet.ownsComputer())

export async function appLinksPropose(sessionId: string, args: ProposalArgs): Promise<string> {
  const reg = registry
  const caller = reg?.get(sessionId)
  if (!reg || !caller || !offersProposal(caller)) return refusesProposal
  const input = ProposalArgs.parse(args)
  const catalog = await fleet?.proposalRows(caller)
  if (!catalog || !catalog.hosts.length) return 'The workspace list is not ready.'
  if (!offersProposal(reg.get(sessionId))) return refusesProposal
  const proposal = resolveProposal(input, catalog.hosts, catalog.missed)
  const message = proposalWords(proposal)
  reg.append(sessionId, { type: 'notice', kind: 'links', message, proposal })
  return message
}

export const LINKED_WORKSPACES_TOOL_NAME = 'app_linked_workspaces'
export const LINKED_WORKSPACES_DESCRIPTION = 'Linked jobs and repos by copy. Prefer local. Pass workspaceId, optional projectId and remote environmentId to app_start_thread.'

export const APP_TOOLS = [
  'mcp__app__links_propose',
  ...SERVER_TOOL_NAMES.map((name) => `mcp__app__${name}`),
  'mcp__app__plan_complete',
  `mcp__app__${LINKED_WORKSPACES_TOOL_NAME}`,
  'mcp__app__app_list_threads',
  'mcp__app__app_read_thread',
  'mcp__app__app_start_thread',
  `mcp__app__${UPDATE_NOTES_TOOL_NAME}`,
  `mcp__app__${POST_STATUS_TOOL_NAME}`,
  `mcp__app__${NOTE_DECISION_TOOL_NAME}`,
  `mcp__app__${NOTE_ASKS_TOOL_NAME}`,
  `mcp__app__${PLAN_THREADS_TOOL}`,
  `mcp__app__${HTML_PREVIEW_TOOL_NAME}`,
  `mcp__app__${HTML_RENDER_TOOL_NAME}`,
  `mcp__app__${PAGE_GUIDE_TOOL_NAME}`,
  `mcp__app__${CITE_TOOL_NAME}`,
  `mcp__app__${PLAN_COMPLETE_TOOL_NAME}`,
  `mcp__app__${MERGE_BRANCH_TOOL_NAME}`,
  `mcp__app__${REPORT_FINDINGS_TOOL_NAME}`,
  `mcp__app__${REVIEW_REQUEST_TOOL}`,
  `mcp__app__${REVIEW_READ_TOOL}`,
  `mcp__app__${REPORT_REVIEW_TOOL}`,
  `mcp__app__${BATCH_GATE_TOOL_NAME}`,
  `mcp__app__${DEPLOY_WATCH_TOOL_NAME}`,
  `mcp__app__${BATCH_RULES_TOOL_NAME}`,
  `mcp__app__${ADOPT_THREAD_TOOL_NAME}`,
  `mcp__app__${ARCHIVE_THREADS_TOOL_NAME}`,
  `mcp__app__${RESTART_ELSEWHERE_TOOL_NAME}`,
  `mcp__app__${NEEDS_YOU_TOOL_NAME}`,
  `mcp__app__${PLAYBOOK_TOOL_NAME}`,
  `mcp__app__${PIN_LOOK_TOOL_NAME}`,
  `mcp__app__${BUILD_LOOK_TOOL_NAME}`,
  'mcp__app__resource_file',
  'mcp__app__resource_read',
  'mcp__app__board_edit',
  'mcp__app__pictures_edit',
  'mcp__app__resources_list',
  `mcp__app__${SKILL_LIST_TOOL}`,
  `mcp__app__${SKILL_WRITE_TOOL}`,
  `mcp__app__${SKILL_REMOVE_TOOL}`,
  // The management tools raise the card that matters themselves (addon_add's is admin-only).
  `mcp__app__${ADDON_LIST_TOOL}`,
  `mcp__app__${ADDON_ADD_TOOL}`,
  `mcp__app__${ADDON_REMOVE_TOOL}`,
  `mcp__app__${ADDON_SIGN_IN_TOOL}`,
  `mcp__app__${ADDON_KEY_TOOL}`,
  `mcp__app__${ADDON_EDIT_TOOL}`,
  `mcp__app__${ADDON_RECIPE_TOOL}`,
  // Computer use asks its own card in safe and edits (computer/run.ts), so the CLI never asks a second time.
  // On every host, so the warm pool's argv does not split by host.
  ...COMPUTER_APP_TOOLS
]
