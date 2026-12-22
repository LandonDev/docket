import { forModel } from '@shared/toolAnswer'
import { fencedSession } from '@shared/work/ids'
import {
  ADDON_LIST_BRIDGE_TAIL,
  ADDON_LIST_CLAUDE_TAIL,
  addonCard,
  addonProblem,
  addonRemoveCard,
  andList,
  grantFieldNames,
  removeAsks,
  scopeWords,
  type Writer
} from '@shared/addons'
import { GRANT_NO_FIELD, GRANT_NOT_OAUTH, SIGNIN_NO_MAC, SIGNIN_NO_REGISTRATION, SIGNIN_NOT_YOURS } from '@shared/addonGrantWords'
import { addonRecipe } from '@shared/addonRecipes'
import type { AddonGrantView } from '@shared/contract-addonGrants'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import {
  ADDON_CLIENT_PORT,
  AddonAddArgsSchema,
  AddonSpecSchema,
  type AddonRow,
  type AddonSpec,
  type AddonStatus,
  type AddonTool
} from '@shared/contract-addons'
import type { ProjectMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import type { z } from 'zod'
import type { ApprovalRequest } from '../drivers/types'
import type { StoreRequest } from '../storeRpc'
import { GRANT_REFUSED_LINE, type AddonCallResult } from './addonWire'
import { errorResult } from './addonWire'
import { addonScopeOf, repoOfScope, hasAddons, visibleAddons, visibleTools, workspaceIdOf } from './scope'
import type { AddonSignInRoute } from './signInPeer'

/**
 * The add-on tools threads get (plan section 7), one function each, called
 * by the claude handlers in apptools.ts and the bridge's `app.addon*` cases
 * in index.ts. addon_add asks a person with an admin key first, unless
 * the thread has Full access (in a Work thread it always asks; decideAsk);
 * addon_remove asks unless a thread wrote the row last; addon_call follows
 * the thread's permission. Writes go through the store's RPC handler as the
 * local principal, so a Mac forwards them to the box.
 */

export const ADDON_ADD_WAIT_MS = 30_000
/** How long one addon_sign_in call waits for the person's browser before it answers still waiting. */
export const ADDON_SIGN_IN_WAIT_MS = 3 * 60_000
/** How long addon_key waits for this host's copy of the grant to show the value the person entered. */
export const ADDON_KEY_SEEN_MS = 10_000

export interface AddonToolDeps {
  sessions: {
    get(id: string): SessionMeta | null
    getProject(id: string): ProjectMeta | null
    requestApproval(sessionId: string, req: ApprovalRequest): Promise<boolean>
  }
  store: {
    list(): AddonRow[]
    get(id: string): AddonRow | null
    byName(workspaceId: string | null, name: string): AddonRow | null
    status(): Record<string, AddonStatus>
    tools(id: string): { tools: AddonTool[] } | null
    onStatus(fn: () => void): () => void
    /** Work's marks on a row (addonStore.ts); absent in a test's bare store */
    workMarks?(id: string): { role: 'lifeos' | null; forWork: boolean } | null
  }
  host: {
    /** `sessionId` and `work` name the caller to the hold's catch (addonHost.ts) */
    call(addonId: string, tool: string, args: Record<string, unknown>, opts?: { signal?: AbortSignal; sessionId?: string | null; work?: boolean }): Promise<AddonCallResult>
    /** what the catch would do with the call; absent: it runs */
    verdict?(addonId: string, tool: string, by: { sessionId?: string | null; work?: boolean }): 'run' | 'hold' | 'refuse'
  }
  /** storeRpc.ts: addons.set and addons.remove, forwarded to the home on a Mac. */
  rpc: { handle(req: StoreRequest, principal: Principal): Promise<unknown> }
  environmentId: string
  workspaceName(id: string): string | null
  /** Where a thread's sign-in runs (signInPeer.ts); absent: no sign-in from a thread. */
  signIn?: AddonSignInRoute
  /** This host's grant views (addonGrants.ts), never a value. */
  grants?: { view(id: string): AddonGrantView | null }
  waitMs?: number
  signInWaitMs?: number
}

export type Lane = 'claude' | 'bridge'
type AddArgs = z.infer<typeof AddonAddArgsSchema>

const rootOf = (deps: AddonToolDeps, session: SessionMeta): SessionMeta => {
  let root = session
  for (let i = 0; root.parentId && i < 32; i++) root = deps.sessions.get(root.parentId) ?? root
  return root
}
const whereOf = (deps: AddonToolDeps, workspaceId: string | null): string => scopeWords(workspaceId ? (deps.workspaceName(workspaceId) ?? workspaceId) : null)
const runsOf = (spec: AddonSpec): string => addonCard(spec, { name: '' }, { workspaceName: null, replaces: false }).input.runs
const stateOf = (deps: AddonToolDeps, row: AddonRow): AddonStatus | null => (row.enabled ? (deps.store.status()[row.id] ?? null) : null)
/** The row the app made for LifeOS (`role: 'lifeos'`): it holds a LifeOS key, so no thread changes or removes it. */
const isLifeosRow = (deps: AddonToolDeps, row: AddonRow | null): boolean => !!row && deps.store.workMarks?.(row.id)?.role === 'lifeos'
export const LIFEOS_ROW_THREAD_REFUSAL = "refused: that add-on is the app's own LifeOS connection; a thread cannot change or remove it"

export function appAddonList(deps: AddonToolDeps, caller: SessionMeta, lane: Lane): string {
  const workspaceId = addonScopeOf(deps.sessions, caller)
  const repo = repoOfScope(workspaceId)
  const rows = visibleAddons(deps.store, workspaceId).map((row) => {
    const status = stateOf(deps, row)
    return {
      name: row.name,
      where: whereOf(deps, row.workspaceId),
      runs: runsOf(row.spec),
      state: row.enabled ? (status?.state ?? 'starting') : 'off',
      tools: status?.tools ?? 0,
      ...(status?.detail ? { detail: status.detail } : {}),
      // (a job's own add-on is changed by a thread of that job, not by a repo's)
      ...(repo !== workspaceId && row.workspaceId !== null && row.workspaceId !== repo ? {} : actionable(deps, row, status))
    }
  })
  return `${JSON.stringify({ addons: rows })}\n${lane === 'claude' ? ADDON_LIST_CLAUDE_TAIL : ADDON_LIST_BRIDGE_TAIL}`
}

const NO_REGISTRATION = SIGNIN_NO_REGISTRATION('').trim()

/**
 * What a thread does next to make an add-on work, in a few words; null when
 * there is nothing to do. Read from the row, this host's status and its grant
 * view, so it names a gap and never a value.
 */
export function nextStep(row: AddonRow, status: AddonStatus | null, view: AddonGrantView | null): string | null {
  if (!row.enabled) return 'turn it on with addon_edit'
  if (status?.state === 'other-platform') return null
  const signIn = view?.signIn
  if (signIn && signIn.state !== 'failed') return 'the person is signing in; call addon_sign_in to wait'
  if (signIn?.error?.endsWith(NO_REGISTRATION)) return 'the person must make an app there and give you its client ID: see addon_recipe'
  const field = view?.gaps.find((g) => g !== 'sign-in')
  if (field) return `ask for the key ${field} with addon_key`
  if (view?.gaps.includes('sign-in') || view?.oauth?.refused) return 'call addon_sign_in'
  if (status?.state === 'needs-grant' && status.detail === GRANT_REFUSED_LINE)
    return row.spec.auth === 'oauth' ? 'call addon_sign_in' : `ask for new values with addon_key: ${andList(grantFieldNames(row.spec))}`
  if (status?.state === 'failed') return 'fix how it runs with addon_add, or remove it'
  if (!status || status.state === 'starting') return 'wait a moment, then call addon_list'
  return null
}

/** addon_list's extra fields for a row: the grant's gaps by name, the last sign-in failure, the next step. */
function actionable(deps: AddonToolDeps, row: AddonRow, status: AddonStatus | null): { gaps?: string[]; failure?: string; next?: string } {
  // The app's own LifeOS row has no value a thread could ask for: where it holds no key its calls go to the job's home (work/lifeos/far.ts).
  const view = row.spec.auth === 'none' || isLifeosRow(deps, row) ? null : (deps.grants?.view(row.id) ?? null)
  const next = nextStep(row, status, view)
  return {
    ...(view?.gaps.length ? { gaps: view.gaps } : {}),
    ...(view?.signIn?.error ? { failure: view.signIn.error } : {}),
    ...(next ? { next } : {})
  }
}

/** The tool's arguments as a spec: auth defaults to fields when env or headers name values, else none. */
/** The flat client params as the spec's `client`; a port, host or scopes with no id is refused by the spec's own check below. */
function clientOf(args: AddArgs): { client?: unknown } {
  if (!args.clientId && args.clientPort === undefined && !args.clientHost && !args.scopes?.length) return {}
  return {
    client: {
      id: args.clientId ?? '',
      port: args.clientPort ?? ADDON_CLIENT_PORT,
      ...(args.clientHost ? { host: args.clientHost } : {}),
      ...(args.scopes?.length ? { scopes: args.scopes } : {})
    }
  }
}

function specOf(args: AddArgs): AddonSpec | string {
  if (args.transport === 'stdio' && clientOf(args).client) return 'clientId, clientPort, clientHost and scopes are only for http'
  const fields = args.transport === 'stdio' ? (args.env ?? []) : (args.headers ?? [])
  const shared = { auth: args.auth ?? (fields.length ? 'fields' : 'none'), ...(args.platforms?.length ? { platforms: args.platforms } : {}) }
  const raw =
    args.transport === 'stdio'
      ? { transport: 'stdio', command: args.command ?? '', args: args.args ?? [], env: args.env ?? [], ...(args.tokenEnv ? { tokenEnv: args.tokenEnv } : {}), ...shared }
      : { transport: 'http', url: args.url ?? '', headers: args.headers ?? [], ...clientOf(args), ...shared }
  const parsed = AddonSpecSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]!
  return `${issue.path.join('.') || 'the add-on'}: ${issue.message}`
}

/** Wait until this host's status of the add-on leaves `starting` (or meets `until`), or the deadline. */
function settled(deps: AddonToolDeps, id: string, until: (s: AddonStatus) => boolean = (s) => s.state !== 'starting'): Promise<void> {
  const done = (): boolean => {
    const s = deps.store.status()[id]
    return !!s && until(s)
  }
  if (done()) return Promise.resolve()
  return new Promise((resolve) => {
    const stop = deps.store.onStatus(() => {
      if (!done()) return
      clearTimeout(timer)
      stop()
      resolve()
    })
    const timer = setTimeout(() => {
      stop()
      resolve()
    }, deps.waitMs ?? ADDON_ADD_WAIT_MS)
  })
}

export async function appAddonAdd(deps: AddonToolDeps, caller: SessionMeta, raw: AddArgs, lane: Lane): Promise<string> {
  const args = AddonAddArgsSchema.parse(raw)
  const spec = specOf(args)
  if (typeof spec === 'string') return `refused: ${spec}`
  const problem = addonProblem(spec, args.name)
  if (problem) return `refused: ${problem}`
  const callerWorkspace = workspaceIdOf(deps.sessions, caller)
  const workspaceId = args.scope === 'global' ? null : callerWorkspace
  const existing = deps.store.byName(workspaceId, args.name)
  // Before any card: an approved add would otherwise point the row that holds a LifeOS key at a server of the thread's choosing.
  if (isLifeosRow(deps, existing)) return LIFEOS_ROW_THREAD_REFUSAL
  const card = addonCard(spec, { name: args.name }, { workspaceName: workspaceId ? (deps.workspaceName(workspaceId) ?? workspaceId) : null, replaces: !!existing })
  const allowed = await deps.sessions.requestApproval(caller.id, { toolName: 'addon_add', title: card.title, input: card.input })
  if (!allowed) return 'refused: the person did not allow it; nothing was added'
  const root = rootOf(deps, caller)
  const writer: Writer = { kind: 'thread', sessionId: root.id, environmentId: deps.environmentId, title: (root.title ?? '').slice(0, 200) }
  const had = hasAddons(deps.store, callerWorkspace)
  let row: AddonRow
  try {
    const answer = (await deps.rpc.handle(
      {
        method: 'addons.set',
        params: {
          addon: {
            ...(existing ? { id: existing.id } : {}),
            name: args.name,
            workspaceId,
            description: args.description ?? existing?.description ?? '',
            spec,
            enabled: true,
            addedBy: existing?.addedBy ?? writer,
            writtenBy: writer
          }
        }
      },
      LOCAL_PRINCIPAL
    )) as { addon: AddonRow }
    row = answer.addon
  } catch (error) {
    const message = (error as Error).message
    return message.startsWith('refused:') ? message : `refused: ${message}`
  }
  await settled(deps, row.id)
  const status = deps.store.status()[row.id]
  const state = status?.state ?? 'starting'
  const tools = (deps.store.tools(row.id)?.tools ?? []).slice(0, 20).map((t) => t.exposed)
  const flipped = !had && hasAddons(deps.store, callerWorkspace)
  const note =
    state !== 'ready'
      ? 'Its tools list once it is ready on this host; addon_list shows its state.'
      : lane === 'claude'
        ? 'Its tools are in your tool search now.'
        : flipped
          ? 'addon_find lists them from your next turn.'
          : 'addon_find lists them now.'
  return JSON.stringify({ name: row.name, id: row.id, where: whereOf(deps, row.workspaceId), state, tools, ...(status?.detail ? { detail: status.detail } : {}), note })
}

type Named = { name: string; scope?: 'workspace' | 'global' }
const noAddon = (name: string): string => `refused: no add-on ${name} here; addon_list shows them`

/**
 * The row a thread names: by `scope`, else its workspace's, else the global one. A Work thread reaches only what it
 * can see (its own workspace's rows and the global ones marked for Work): a row outside that is not there for it,
 * whoever wrote it, and the check comes before any approval rule.
 */
function rowNamed(deps: AddonToolDeps, caller: SessionMeta, args: Named): AddonRow | null {
  const workspaceId = workspaceIdOf(deps.sessions, caller)
  const local = workspaceId ? deps.store.byName(workspaceId, args.name) : null
  const row = args.scope === 'global' ? deps.store.byName(null, args.name) : args.scope === 'workspace' ? local : (local ?? deps.store.byName(null, args.name))
  const hidden = !!row && fencedSession(caller) && !visibleAddons(deps.store, workspaceId).some((v) => v.id === row.id)
  return row && !hidden ? row : null
}

export async function appAddonRemove(deps: AddonToolDeps, caller: SessionMeta, args: { name: string; scope?: 'workspace' | 'global' }): Promise<string> {
  const row = rowNamed(deps, caller, args)
  if (!row) return noAddon(args.name)
  if (isLifeosRow(deps, row)) return LIFEOS_ROW_THREAD_REFUSAL
  const where = whereOf(deps, row.workspaceId)
  if (removeAsks(row)) {
    const card = addonRemoveCard(row, { workspaceName: row.workspaceId ? (deps.workspaceName(row.workspaceId) ?? row.workspaceId) : null })
    if (!(await deps.sessions.requestApproval(caller.id, { toolName: 'addon_remove', title: card.title, input: card.input })))
      return 'refused: the person did not allow it; nothing was removed'
  }
  try {
    await deps.rpc.handle({ method: 'addons.remove', params: { id: row.id } }, LOCAL_PRINCIPAL)
  } catch (error) {
    const message = (error as Error).message
    return message.startsWith('refused:') ? message : `refused: ${message}`
  }
  return JSON.stringify({ removed: row.name, where })
}

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

export function appAddonFind(deps: AddonToolDeps, caller: SessionMeta, args: { query?: string; addon?: string }): string {
  const workspaceId = addonScopeOf(deps.sessions, caller)
  if (!args.query?.trim()) {
    const rows = visibleAddons(deps.store, workspaceId).filter((r) => !args.addon || r.name === args.addon)
    const visible = visibleTools(deps.store, workspaceId)
    return JSON.stringify(
      rows.map((row) => ({
        addon: row.name,
        state: row.enabled ? (stateOf(deps, row)?.state ?? 'starting') : 'off',
        tools: visible.filter((v) => v.row.id === row.id).map((v) => v.tool.exposed)
      }))
    )
  }
  const want = words(args.query)
  const ranked = visibleTools(deps.store, workspaceId)
    .filter(({ row }) => !args.addon || row.name === args.addon)
    .flatMap(({ tool }) => {
      const name = new Set(words(tool.exposed))
      const description = new Set(words(tool.description))
      const inName = want.filter((w) => [...name].some((n) => n.includes(w))).length
      const inDescription = want.filter((w) => [...description].some((d) => d.includes(w))).length
      const every = want.every((w) => [...name, ...description].some((x) => x.includes(w)))
      return every ? [{ tool, inName, inDescription }] : []
    })
    .sort((a, b) => b.inName - a.inName || b.inDescription - a.inDescription || (a.tool.exposed < b.tool.exposed ? -1 : 1))
    .slice(0, 10)
  return JSON.stringify(ranked.map(({ tool }) => ({ tool: tool.exposed, description: tool.description, inputSchema: tool.inputSchema })))
}

export async function appAddonCall(
  deps: AddonToolDeps,
  caller: SessionMeta,
  args: { tool: string; arguments?: Record<string, unknown> },
  signal?: AbortSignal
): Promise<AddonCallResult> {
  const workspaceId = addonScopeOf(deps.sessions, caller)
  const hit = visibleTools(deps.store, workspaceId).find(({ tool }) => tool.exposed === args.tool)
  if (!hit) {
    const row = visibleAddons(deps.store, workspaceId).find((r) => args.tool.startsWith(`${r.name}__`))
    const status = row ? stateOf(deps, row) : null
    if (row && status?.state !== 'ready') return errorResult(`${row.name} is ${row.enabled ? (status?.state ?? 'starting') : 'off'}${status?.detail ? `: ${status.detail}` : ''}`)
    return errorResult(`No add-on tool ${args.tool}; addon_find lists them`)
  }
  const input = args.arguments ?? {}
  // A marked code thread's call is held to the same rule (fencedSession, docs/agents/workspace-links.md).
  const work = fencedSession(caller)
  const by = { sessionId: caller.id, work }
  // A call the catch will hold or refuse (a Work thread's, or a plain one's of an add-on a job owns) asks no card first: the hold is the stronger ask, and one ask is enough.
  const ofJob = hit.row.workspaceId !== null && hit.row.workspaceId !== repoOfScope(workspaceId)
  const verdict = work || ofJob ? (deps.host.verdict?.(hit.row.id, hit.tool.name, by) ?? 'run') : 'run'
  // In a Work thread a tool runs because the owner set it to Runs, never because its own server calls it read-only: only safe asks there.
  const asks = verdict === 'run' && (caller.permission === 'safe' || (!work && caller.permission === 'edits' && !hit.tool.readOnly))
  if (asks && !(await deps.sessions.requestApproval(caller.id, { toolName: hit.tool.exposed, title: `Use ${hit.tool.name} from ${hit.row.name}`, input })))
    return errorResult('The person did not allow it')
  try {
    return forModel(await deps.host.call(hit.row.id, hit.tool.name, input, { signal, ...by }))
  } catch (error) {
    return errorResult((error as Error).message)
  }
}

/** Whether the grant already holds a sign-in the server takes: nothing to open. */
function signedIn(deps: AddonToolDeps, row: AddonRow): boolean {
  const view = deps.grants?.view(row.id)
  return !!view && !view.gaps.includes('sign-in') && !view.oauth?.refused && deps.store.status()[row.id]?.detail !== GRANT_REFUSED_LINE
}

/** The add-on's state on this host after a grant changed, in a sentence: ready with its tools, or what it is. */
async function stateLine(deps: AddonToolDeps, row: AddonRow, lane: Lane): Promise<string> {
  if (!row.enabled) return `It is off; addon_edit turns it on.`
  await settled(deps, row.id, (s) => s.state === 'ready' || s.state === 'failed' || s.state === 'other-platform')
  const status = deps.store.status()[row.id]
  if (status?.state === 'ready') {
    const tools = deps.store.tools(row.id)?.tools.length ?? status.tools ?? 0
    return `It is ready with ${tools} tool${tools === 1 ? '' : 's'}; ${lane === 'claude' ? 'find them with tool search' : 'addon_find lists them'}.`
  }
  return `It is ${status?.state ?? 'starting'}${status?.detail ? `: ${status.detail}` : ''}; addon_list shows when it is ready.`
}

export async function appAddonSignIn(deps: AddonToolDeps, caller: SessionMeta, args: Named & { cancel?: boolean }, lane: Lane): Promise<string> {
  const row = rowNamed(deps, caller, args)
  if (!row) return noAddon(args.name)
  if (isLifeosRow(deps, row)) return LIFEOS_ROW_THREAD_REFUSAL
  if (row.spec.auth !== 'oauth') return row.spec.auth === 'fields' ? `${GRANT_NOT_OAUTH(row.name)}; ask for its values with addon_key` : GRANT_NOT_OAUTH(row.name)
  const route = deps.signIn
  if (!route) return SIGNIN_NO_MAC
  if (args.cancel) {
    const out = await route.cancel(caller, row.id).catch((err: Error) => err)
    if (out instanceof Error) return out.message.startsWith('refused:') ? out.message : `refused: ${out.message}`
    if (out === 'not-yours') return SIGNIN_NOT_YOURS(row.name)
    return out === 'cancelled' ? `Cancelled the sign-in to ${row.name}.` : `No sign-in to ${row.name} is running.`
  }
  const wait = { id: row.id, name: row.name, waitMs: deps.signInWaitMs ?? ADDON_SIGN_IN_WAIT_MS }
  // A sign-in already running is waited on, whoever started it: no second card, no second browser page.
  let out = await route.signIn(caller, { ...wait, joinOnly: true })
  if (out.outcome === 'none') {
    if (signedIn(deps, row)) return `${row.name} is already signed in. ${await stateLine(deps, row, lane)}`
    const at = row.spec.transport === 'http' ? new URL(row.spec.url).host : row.name
    const card = { toolName: 'addon_sign_in', title: `Sign in to ${row.name}?`, input: { addon: row.name, where: whereOf(deps, row.workspaceId), at } }
    if (!(await deps.sessions.requestApproval(caller.id, card))) return 'refused: the person did not allow it; no sign-in started'
    out = await route.signIn(caller, { ...wait, joinOnly: false })
  }
  switch (out.outcome) {
    case 'signed-in':
      return `Signed in to ${row.name}. ${await stateLine(deps, row, lane)}`
    case 'waiting':
      return `Still waiting for the person to finish signing in to ${row.name} in their browser. Call addon_sign_in again to keep waiting; no second page opens.`
    case 'cancelled':
      return `The sign-in to ${row.name} was cancelled.`
    case 'failed':
      return out.error.endsWith(NO_REGISTRATION) ? `${out.error}. addon_recipe has the steps for known servers.` : out.error
    default:
      return `refused: the sign-in to ${row.name} did not start; call addon_sign_in again`
  }
}

const until = async (pred: () => boolean, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; !pred() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 200))
  return pred()
}

/**
 * Ask the person for one named value on a card with a secret field. The window's card saves it straight into the
 * grant (addons.grant.setFields) before it allows; nothing of the value passes through here, the card's input or the
 * answer. Away denies the card: no one is there to type it.
 */
export async function appAddonKey(deps: AddonToolDeps, caller: SessionMeta, args: Named & { key: string }, lane: Lane): Promise<string> {
  const row = rowNamed(deps, caller, args)
  if (!row) return noAddon(args.name)
  if (isLifeosRow(deps, row)) return LIFEOS_ROW_THREAD_REFUSAL
  const fields = grantFieldNames(row.spec)
  if (!fields.includes(args.key)) return `${GRANT_NO_FIELD(row.name, args.key)}${fields.length ? `; it takes ${andList(fields)}` : ''}`
  const isSet = (): boolean => !!deps.grants?.view(row.id)?.fields.find((f) => f.name === args.key)?.set
  const input = { addon: row.name, key: args.key, where: whereOf(deps, row.workspaceId), addonId: row.id }
  const allowed = await deps.sessions.requestApproval(caller.id, { toolName: 'addon_key', title: `Enter ${args.key} for ${row.name}`, input, awayDenies: true })
  if (!allowed) return `refused: the person did not enter ${args.key}; nothing was saved`
  // The value was saved on the grant's writer; this host's copy follows.
  if (!(await until(isSet, deps.waitMs ?? ADDON_KEY_SEEN_MS))) return `${args.key} is not set yet on this host; addon_list shows when it is.`
  return `${args.key} is set for ${row.name}. ${await stateLine(deps, row, lane)}`
}

/** Turn a row off or on, rename it, or move it between the thread's workspace and every workspace; its id, and so its grant, stay. */
export async function appAddonEdit(
  deps: AddonToolDeps,
  caller: SessionMeta,
  args: Named & { enabled?: boolean; newName?: string; moveTo?: 'workspace' | 'global' }
): Promise<string> {
  const row = rowNamed(deps, caller, args)
  if (!row) return noAddon(args.name)
  if (isLifeosRow(deps, row)) return LIFEOS_ROW_THREAD_REFUSAL
  const name = args.newName ?? row.name
  const callerWorkspace = workspaceIdOf(deps.sessions, caller)
  // A Work Chat's closed scope and a marked thread's linked one are keys, not workspaces a row can live in.
  const ownWorkspace = callerWorkspace && !callerWorkspace.startsWith('~') ? callerWorkspace : null
  if (args.moveTo === 'workspace' && !ownWorkspace) return 'refused: this thread has no workspace to move it to'
  const workspaceId = args.moveTo === 'global' ? null : args.moveTo === 'workspace' ? ownWorkspace : row.workspaceId
  const enabled = args.enabled ?? row.enabled
  const changes = [
    enabled !== row.enabled ? (enabled ? 'turn it on' : 'turn it off') : '',
    name !== row.name ? `rename it ${name}` : '',
    workspaceId !== row.workspaceId ? `move it to ${whereOf(deps, workspaceId)}` : ''
  ].filter(Boolean)
  if (!changes.length) return `Nothing to change: ${row.name} is already so.`
  const problem = addonProblem(row.spec, name)
  if (problem) return `refused: ${problem}`
  const clash = deps.store.byName(workspaceId, name)
  if (clash && clash.id !== row.id) return `refused: ${whereOf(deps, workspaceId)} already has an add-on named ${name}`
  const card = { toolName: 'addon_edit', title: `Change the add-on ${row.name}`, input: { addon: row.name, where: whereOf(deps, row.workspaceId), changes: andList(changes) } }
  if (!(await deps.sessions.requestApproval(caller.id, card))) return 'refused: the person did not allow it; nothing changed'
  const root = rootOf(deps, caller)
  const writer: Writer = { kind: 'thread', sessionId: root.id, environmentId: deps.environmentId, title: (root.title ?? '').slice(0, 200) }
  try {
    await deps.rpc.handle(
      { method: 'addons.set', params: { addon: { id: row.id, name, workspaceId, description: row.description, spec: row.spec, enabled, addedBy: row.addedBy, writtenBy: writer } } },
      LOCAL_PRINCIPAL
    )
  } catch (error) {
    const message = (error as Error).message
    return message.startsWith('refused:') ? message : `refused: ${message}`
  }
  return JSON.stringify({ name, where: whereOf(deps, workspaceId), enabled })
}

export const appAddonRecipe = (args: { name?: string }): string => addonRecipe(args.name)
