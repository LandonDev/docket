import type { SessionMeta } from '@shared/events'
import type { WorkspaceMeta } from '@shared/domain'
import { ownServerStrings, USER_SERVER_APPS, type OwnServerConfig, type UserServerApp } from '@shared/userServers'
import { fencedSession } from '@shared/work/ids'
import type { WorkspaceWorkSettings } from '@shared/work'
import { fencesServers, ONE_KIND_WITHHELD } from '@shared/work/oneKind'
import { signInRefused, signInTaken } from './refusedSignIns'
import { userServersAbsent, userServersHeldBackIn, userServersWhole } from './userServers'

/**
 * His own servers in a job's threads (docs/agents/add-ons.md "Workspace
 * servers"). A thread inside the Work fence reads none of his config: its
 * CLI mounts what Docket hands it and a hook refuses every other server
 * (drivers/claude.ts `fenceWorkOptions`, drivers/codex.ts). This file says
 * which of his servers Docket hands it: every one his app's config names on
 * this computer, but
 *
 *  - none for a thread a pillar narrowed (a mail chat reads strangers'
 *    words), a reviewer, a Work Chat, or a thread whose job this computer
 *    cannot name (its link gone, Work off);
 *  - none when the job is fenced (`fencesServers`: his setting, and on from
 *    the start for a job with its own rules, Purdue), or its home gave no
 *    answer (a stand-in reads the home's settings; unanswered reads fenced);
 *  - not one he switched off for the job (`serversOff`, as `own:<name>`);
 *  - not a stdio server his per-computer rule starts in none of the job's
 *    workspaces (userServers.ts), nor one whose file this computer lacks;
 *  - never his own LifeOS server: a job reads LifeOS by its managed sector
 *    key alone, and his personal key reaches every sector.
 *
 * A call through one of his servers runs under the thread's access, as it
 * does in any thread of his. His switch `holdOwnSends` (off by default)
 * makes a send through one wait for his press: the Claude driver asks him
 * in a hook (`ownSendHeld`), and Away denies it. Codex has no such hook, so
 * a Codex thread of a workspace with the hold on is handed none of them.
 *
 * An entry holds his keys. It goes from his config to the thread's own CLI
 * and is never logged, stored, listed to a window or shown to a model: the
 * Servers page reads names alone (`ownServerRows`).
 */

/** A switched-off server of his in a job's `serversOff`: this prefix and its name. An add-on is there by its id. */
export const OWN_SERVER = 'own:'

export interface OpenServersDeps {
  /** The job a thread inside the fence belongs to on this computer, while Work is on and its link stands; null when there is none. */
  jobOf(session: SessionMeta): WorkspaceMeta | null
  /** Whether the job a thread carries has its own rules (Purdue), or cannot be told not to (work/scope.ts `underOwnRules`): asked where `jobOf` names none. */
  ownRules?(session: SessionMeta): boolean
  /** The job's settings as they are now: its own row's, or its home's answer inside a stand-in's start. */
  settings(jobId: string): Pick<WorkspaceWorkSettings, 'fenceServers' | 'serversOff' | 'holdOwnSends'>
  /** The same, asked at a call: a stand-in asks the job's home again, and a home that does not answer reads as fenced and held. */
  settingsNow(job: WorkspaceMeta): Promise<Pick<WorkspaceWorkSettings, 'fenceServers' | 'serversOff' | 'holdOwnSends'>>
  /**
   * Whether the job's home says, now, that this thread's repo is still linked to it: asked for a code thread a job's
   * thread started whose job lives elsewhere (its mark outlives an unlink); true for every other thread. Absent: true.
   */
  linkStands?(session: SessionMeta, job: WorkspaceMeta): Promise<boolean>
  /** The workspaces his per-computer rule may name for this job's threads: the job, the repos linked to it here, the thread's own. */
  workspacesOf(job: WorkspaceMeta, session?: SessionMeta): string[]
  /** LifeOS's own address, and every LifeOS key this computer holds: a server that carries either is LifeOS. */
  lifeosAddress(): string
  lifeosKeys(): string[]
}

let deps: OpenServersDeps | null = null
/** Set once at boot by Work's scope part. Unset (Work's mount did not come up, a test), no thread inside the fence is handed a server of his. */
export function configureOpenServers(next: OpenServersDeps | null): void {
  deps = next
  recent.clear()
}

const hostOf = (address: string): string | null => {
  try {
    return new URL(address).hostname.replace(/\.$/, '').toLowerCase()
  } catch {
    return null
  }
}

/** Whether one of his servers is LifeOS under any name: by its name, its address, or a LifeOS key anywhere in its entry. */
export function lifeosServer(name: string, config: OwnServerConfig, address: string, keys: readonly string[]): boolean {
  if (/^life[-_]?os(?:$|[-_])/i.test(name)) return true
  const lifeos = hostOf(address)
  for (const value of ownServerStrings(config)) {
    // A key anywhere in the string (a header value with a prefix, a flag's `--key=…`), and an address anywhere in it too.
    if (/\blo[bpe]?_[A-Za-z0-9_-]{8,}/.test(value) || keys.some((key) => key.length >= 8 && value.includes(key))) return true
    if (lifeos) for (const url of value.match(/https?:\/\/[^\s'"<>]+/gi) ?? []) if (hostOf(url) === lifeos) return true
  }
  return false
}

/**
 * A server's name as a tool's name carries it whole (`mcp__<name>__<tool>`): letters, digits, `-` and single `_`. A name
 * a CLI would rewrite, or one with `__` in it, could read as another server's tool to the fence's hook, so such a server
 * is never handed over and never listed.
 */
export const handableName = (name: string): boolean => /^[A-Za-z0-9](?:[A-Za-z0-9-]|_(?!_))*$/.test(name) && !name.endsWith('_')

type FencedThread = Pick<SessionMeta, 'id' | 'cwd' | 'scope' | 'linkFrom' | 'agentType' | 'projectId' | 'workspaceId'>

/** What decided a thread's servers when its CLI started, as one string: the job's fence, the servers of his switched off, and for an app with no hook his hold. */
const decidedBy = (app: UserServerApp, job: WorkspaceMeta | null, settings: Pick<WorkspaceWorkSettings, 'fenceServers' | 'serversOff' | 'holdOwnSends'> | null): string =>
  job && settings ? JSON.stringify([fencesServers(settings, job.sector), (settings.serversOff ?? []).filter((id) => id.startsWith(OWN_SERVER)).sort(), app !== 'claude' && settings.holdOwnSends === true]) : 'none'
/** Each live thread's `decidedBy` at its last start. */
const started = new Map<string, string>()
const startedWith = (session: FencedThread, sig: string): void => {
  started.delete(session.id)
  started.set(session.id, sig)
  if (started.size > 4096) started.delete(started.keys().next().value!)
}

/**
 * His servers this thread's CLI is to mount, by name, as one app's config holds them; null for a thread that keeps
 * the fence as it was (see the file's head). `denied` is what a pillar denies the thread (narrowing.ts
 * `harnessDeniedOf`): any at all and it is a narrowed thread. A fault reads as fenced.
 */
export function openServersFor(app: UserServerApp, session: FencedThread, denied: readonly string[]): Record<string, OwnServerConfig> | null {
  if (!deps || !fencedSession(session) || session.agentType === 'reviewer' || denied.length) return null
  try {
    const job = deps.jobOf(session as SessionMeta)
    const settings = job ? deps.settings(job.id) : null
    startedWith(session, decidedBy(app, job, settings))
    if (!job || !settings || fencesServers(settings, job.sector)) return null
    // No hook of Codex's could hold a send for his press: with his hold on, a Codex thread gets none of his servers.
    if (settings.holdOwnSends && app !== 'claude') return {}
    const off = new Set(settings.serversOff ?? [])
    const held = new Set(userServersHeldBackIn(app, session.cwd, deps.workspacesOf(job, session as SessionMeta)))
    const address = deps.lifeosAddress()
    const keys = deps.lifeosKeys()
    const out: Record<string, OwnServerConfig> = {}
    for (const [name, config] of userServersWhole(app)) {
      if (!handableName(name) || off.has(OWN_SERVER + name) || held.has(name) || lifeosServer(name, config, address, keys)) continue
      out[name] = config
    }
    return out
  } catch {
    return null
  }
}

/** How long a turn's start waits on a job's home for `ownServersStale` before it goes on as it is. */
export const STALE_ASK_MS = 3_000

/**
 * Whether what decided this thread's servers at its start has changed since, for a thread whose job lives on another
 * computer: he switched a server of his off or on there, fenced or opened the workspace, or (for an app with no hook)
 * turned his hold on or off. The job's home restarts its own threads at his press; no one tells another computer, so
 * the registry asks this at each turn's start and puts a stale CLI down before the turn (sessions.ts). A home that
 * does not answer in time reads as fenced and held, as everywhere; a slow one holds no turn past `STALE_ASK_MS`.
 */
export async function ownServersStale(app: UserServerApp, session: FencedThread): Promise<boolean> {
  const was = started.get(session.id)
  if (was === undefined || !deps) return false
  try {
    const job = deps.jobOf(session as SessionMeta)
    if (job && !job.home) return false
    if (!job) return was !== 'none'
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), STALE_ASK_MS)))
    try {
      const settings = await Promise.race([settingsFor(job, session), late])
      // His hold, turned on since a thread started with its repo's hooks loaded: its next turn starts without them.
      return settings !== null && (decidedBy(app, job, settings) !== was || (repoHooks.has(session.id) && settings.holdOwnSends === true))
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return false
  }
}

/**
 * A tool's name that reads as a send: something that leaves in his name (a message, a post, a reply, a share, an
 * invitation, a booking). Docket sees no more of his own server's tool than its name, so the name decides; a read
 * named like a send only asks him once more than it had to.
 */
export const sendNamed = (tool: string): boolean =>
  /(^|[_-])(send|post|publish|reply|share|invite|book|schedule|announce|comment|message|email|notify|submit|broadcast)([_-]|$)/i.test(tool.replace(/([a-z0-9])([A-Z])/g, '$1_$2'))

/**
 * Whether this call through one of his own servers waits for his press: the tool is named as a send and the job's
 * hold is on now. Asked at each call, of the job's home when this computer holds a stand-in, so his switch takes
 * hold on every computer without a restart. A home that does not answer, a job that cannot be named and a fault hold.
 */
export async function ownSendHeld(session: FencedThread, tool: string): Promise<boolean> {
  if (!sendNamed(tool)) return false
  try {
    const job = deps?.jobOf(session as SessionMeta)
    return !job || (await deps!.settingsNow(job)).holdOwnSends === true
  } catch {
    return true
  }
}

/**
 * Whether his hold on sends is on for this thread's job as its CLI starts. A Claude thread under the hold reads no
 * hook that is not Docket's (drivers/claude.ts `JobThread`): a repo's hook could change a send after he read its card.
 * A thread with no job here has none of his servers and nothing to hold; a job that does not answer, and a fault, hold.
 */
export function ownHoldAtStart(session: FencedThread): boolean {
  try {
    const job = deps?.jobOf(session as SessionMeta)
    return !!job && deps!.settings(job.id).holdOwnSends === true
  } catch {
    return true
  }
}
/**
 * Whether a thread keeps the bare fence because its job has its own rules (Purdue) and he has not opened its fence: it
 * is given none of his listed settings, his AGENTS.md text or its repo's tier (drivers/claude.ts, drivers/codex.ts),
 * as it is handed none of his servers. Asked as its CLI starts; a job that does not answer, a repo's thread whose
 * link is gone and whose job may be such a one, and a fault keep it.
 */
export function ownRulesAtStart(session: FencedThread): boolean {
  try {
    const job = deps?.jobOf(session as SessionMeta)
    if (!job) {
      const sector = session.linkFrom?.projectSector
      if (sector) return ONE_KIND_WITHHELD.includes(sector)
      // Work's mount did not come up: nobody here can say whose thread it is.
      return deps ? (deps.ownRules?.(session as SessionMeta) ?? false) : fencedSession(session)
    }
    return ONE_KIND_WITHHELD.includes(job.sector ?? '') && fencesServers(deps!.settings(job.id), job.sector)
  } catch {
    return true
  }
}
/** The live threads whose CLI started with its repo's own hooks loaded (`startedWithRepoHooks`). */
const repoHooks = new Set<string>()
/** Said by the Claude driver at each start: whether this thread's CLI reads its repo's hooks. `ownServersStale` restarts one that does once his hold is on. */
export function startedWithRepoHooks(session: Pick<FencedThread, 'id'>, loaded: boolean): void {
  repoHooks.delete(session.id)
  if (!loaded) return
  repoHooks.add(session.id)
  if (repoHooks.size > 4096) repoHooks.delete(repoHooks.values().next().value!)
}

// ── what his servers last said of themselves ─────────────────────────────
// A CLI names each server's state when a thread starts (Claude's init, Codex's
// startup status). The last word per name is kept in memory, for the page's
// one line; nothing of a server but its name and that word.

export type OwnServerState = 'ready' | 'sign-in' | 'failed'
/**
 * Kept per app: he may be signed in to a server in one app and not in the other. And for Codex apart for a job's
 * threads (`codex-here`): they run under a Codex home that holds none of his sign-ins with a server (drivers/codex.ts
 * `ensureCodexWorkHome`), so one asks there though he is signed in. Claude Code's Work root links his credentials file.
 */
type Seat = UserServerApp | 'codex-here'
const seen = new Map<string, Partial<Record<Seat, OwnServerState>>>()
/** A thread's CLI listed its servers' states (`[{ name, status }]`): each of his own is kept by name and app; a server of any other kind is not his and is not kept. `fenced`: the thread runs inside the Work fence. */
export function noteOwnServers(app: UserServerApp, listed: unknown, fenced = false): void {
  if (!Array.isArray(listed)) return
  const his = userServersWhole(app)
  const seat: Seat = app === 'codex' && fenced ? 'codex-here' : app
  for (const entry of listed as { name?: unknown; status?: unknown }[]) {
    if (typeof entry?.name !== 'string' || !his.has(entry.name)) continue
    const state = entry.status === 'connected' ? 'ready' : entry.status === 'needs-auth' ? 'sign-in' : entry.status === 'failed' ? 'failed' : null
    if (state) seen.set(entry.name, { ...seen.get(entry.name), [seat]: state })
    if (state === 'ready' && app === 'claude') signInTaken(entry.name)
  }
}

/** Whether one of these was down at its last word to a thread of this app: signed out, or it failed to start. */
export const ownServerDown = (app: UserServerApp, names: readonly string[]): boolean => names.some((name) => ['sign-in', 'failed'].includes(seen.get(name)?.[app] ?? ''))

/** How long a job's settings, asked for a call, answer the calls after it: one ask of a far home serves a burst of calls. */
export const SETTINGS_FRESH_MS = 15_000
type ServerSettings = Pick<WorkspaceWorkSettings, 'fenceServers' | 'serversOff' | 'holdOwnSends'>
const recent = new Map<string, { at: number; settings: ServerSettings }>()
/** What a job reads as for a thread whose repo its home no longer links, and when the home gives no answer: the same as at such a thread's start. */
const CLOSED: ServerSettings = Object.freeze({ fenceServers: true, holdOwnSends: true })
/**
 * The job's settings for one thread's call, its live check and its words, at most `SETTINGS_FRESH_MS` old, kept per
 * job and repo. A started thread whose job lives elsewhere reads closed once its home says the repo is no longer
 * linked, exactly as its next start would (home/calls.ts `withMarkedJob`). The hold asks anew each time (`ownSendHeld`).
 */
async function settingsFor(job: WorkspaceMeta, session: FencedThread, now = Date.now()): Promise<ServerSettings> {
  const key = `${job.id}|${session.scope === 'work' ? '' : (session.projectId ?? session.workspaceId ?? '')}`
  const kept = recent.get(key)
  if (kept && now - kept.at < SETTINGS_FRESH_MS) return kept.settings
  const stands = deps!.linkStands ? await deps!.linkStands(session as SessionMeta, job).catch(() => false) : true
  const settings = stands ? await deps!.settingsNow(job) : CLOSED
  recent.set(key, { at: now, settings })
  if (recent.size > 256) recent.delete(recent.keys().next().value!)
  return settings
}

/** His press changed a job's server settings on this computer, its home: the next call reads them anew. */
export function serverSettingsChanged(jobId: string): void {
  for (const key of [...recent.keys()]) if (key.startsWith(`${jobId}|`)) recent.delete(key)
}

/**
 * Why a thread inside the fence was not handed one of his own servers, in words a model can act on, or null when the
 * name is no server of his (the fence's own words stand). Nothing here asks him for a grant: a server is off only by
 * a switch of his. The job is asked now, its home from another computer, so the reason is the one that stands.
 */
export async function ownServerRefusal(app: UserServerApp, session: FencedThread, name: string, denied: readonly string[]): Promise<string | null> {
  if (!deps || denied.length || session.agentType === 'reviewer') return null
  try {
    const config = userServersWhole(app).get(name)
    if (!config || !handableName(name)) return null
    if (lifeosServer(name, config, deps.lifeosAddress(), deps.lifeosKeys())) return `${name} is not loaded here: this workspace reads LifeOS through its own key. Use the app's lifeos tools.`
    const job = deps.jobOf(session as SessionMeta)
    // A thread of a job this computer cannot name (no row and no copy of its link here, or its link is gone).
    if (!job) return session.scope === 'work' && !session.workspaceId && !session.projectId ? null : `${name} is not loaded here: this computer cannot name this thread's workspace, so the thread keeps the app's servers alone.`
    const settings = await settingsFor(job, session)
    if (fencesServers(settings, job.sector)) return job.home ? `${name} is not loaded here: this workspace's threads use only its own servers, or its home computer did not answer when this thread started.` : `${name} is not loaded here: this workspace's threads use only its own servers (Project settings, Servers).`
    if (settings.serversOff?.includes(OWN_SERVER + name)) return `${name} is switched off for this workspace's threads (Project settings, Servers).`
    if (settings.holdOwnSends && app !== 'claude') return `${name} is not loaded here: this workspace holds sends through his own servers (Project settings, Servers), and this thread's app cannot hold one for his press.`
    if (userServersHeldBackIn(app, session.cwd, deps.workspacesOf(job, session as SessionMeta)).includes(name))
      return userServersAbsent(app, session.cwd).includes(name)
        ? `${name} is not loaded here: its program is not on this computer.`
        : `${name} is off on this computer for this workspace's threads. He turns it on in Settings, on this computer's page (Your MCP servers).`
    return `${name} was switched on after this thread started. It loads at the thread's next start.`
  } catch {
    return null
  }
}

/**
 * Why a server this thread WAS handed may no longer be called, or null while it stands: he switched it off for the
 * workspace, or fenced the workspace, since the thread started. A CLI keeps what it mounted until its next start, and
 * only the job's home restarts its own threads at his press, so the fence's hook asks this at each call: his switch
 * takes hold at once on every computer. A fault refuses.
 */
export async function ownServerGone(session: FencedThread, name: string): Promise<string | null> {
  try {
    const job = deps?.jobOf(session as SessionMeta)
    if (!job) return `${name} is no longer available: this computer cannot name this thread's workspace.`
    const settings = await settingsFor(job, session)
    if (fencesServers(settings, job.sector)) return job.home ? `${name} is no longer available: this workspace's threads now use only its own servers, or its home computer did not answer.` : `${name} is no longer available: this workspace's threads now use only its own servers (Project settings, Servers).`
    if (settings.serversOff?.includes(OWN_SERVER + name)) return `${name} was switched off for this workspace's threads (Project settings, Servers).`
    return null
  } catch {
    return `${name} could not be checked against this workspace's settings.`
  }
}

/** One of his servers as the Servers page lists it: its name and what stands in its way, never its entry. */
export interface OwnServerRow {
  name: string
  /** The agent apps whose config names it: a thread of another app has no such server. */
  apps: UserServerApp[]
  on: boolean
  /** Why no thread of this job starts it here whatever the switch says: `missing`, its program is not on this computer; `settings`, his rule for this computer starts it in none of the job's workspaces. */
  held: 'settings' | 'missing' | null
  /** Where its last word to a thread was that he has not signed in: in every app that names it, or in one of them; `codex-here`: only in this kind of thread on Codex, whose home holds none of his sign-ins. Null: nowhere known. */
  signIn: 'all' | UserServerApp | 'codex-here' | null
  /** Its last word to a thread, in an app whose threads have it, was that it failed to start. */
  failed: boolean
  /** Why it has no tools in a Muse Code or Antigravity thread: he has not signed in to it in Settings → Add-ons (`sign-in`), or that add-on is off for the workspace (`off`). Null: nothing known. */
  relay: 'sign-in' | 'off' | null
}

/** How a server stands with Muse Code and Antigravity threads (addons/ownSignIn.ts sets it: this file loads nothing of the add-ons). */
let relayWaits: (scope: string, name: string) => OwnServerRow['relay'] = () => null
export function setRelayWaits(next: typeof relayWaits): void {
  relayWaits = next
}

/** His servers on this computer for a job's page, by name, LifeOS left out. */
export function ownServerRows(job: WorkspaceMeta): OwnServerRow[] {
  if (!deps) return []
  const { serversOff, holdOwnSends } = deps.settings(job.id)
  const off = new Set(serversOff ?? [])
  const address = deps.lifeosAddress()
  const keys = deps.lifeosKeys()
  const ids = deps.workspacesOf(job)
  const rows = new Map<string, { apps: UserServerApp[]; held: number; missing: number }>()
  for (const app of USER_SERVER_APPS) {
    const held = new Set(userServersHeldBackIn(app, '', ids))
    const missing = new Set(userServersAbsent(app, ''))
    for (const [name, config] of userServersWhole(app)) {
      if (!handableName(name) || lifeosServer(name, config, address, keys)) continue
      const row = rows.get(name) ?? { apps: [], held: 0, missing: 0 }
      row.apps.push(app)
      if (held.has(name)) row.held++
      if (missing.has(name)) row.missing++
      rows.set(name, row)
    }
  }
  return [...rows]
    .map(([name, row]) => {
      // Since a restart no thread may have heard from it yet: what was counted before stands (refusedSignIns.ts).
      const asks = row.apps.filter((app) => (seen.get(name)?.[app] ?? (app === 'claude' && signInRefused(name) ? 'sign-in' : null)) === 'sign-in')
      const here = row.apps.includes('codex') && seen.get(name)?.['codex-here'] === 'sign-in'
      const signIn = asks.length ? (asks.length === row.apps.length ? ('all' as const) : asks[0]) : here ? ('codex-here' as const) : null
      // Under his hold no Codex thread is handed it: how it fared there says nothing.
      const seats: Seat[] = row.apps.flatMap((app): Seat[] => (app === 'claude' ? ['claude'] : holdOwnSends ? [] : ['codex', 'codex-here']))
      const failed = seats.some((seat) => seen.get(name)?.[seat] === 'failed')
      return { name, apps: row.apps, failed, relay: relayWaits(job.id, name), on: !off.has(OWN_SERVER + name), held: row.held < row.apps.length ? null : row.missing === row.apps.length ? ('missing' as const) : ('settings' as const), signIn }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}
