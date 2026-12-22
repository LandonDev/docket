import type { AddonGrantBlob } from '@shared/addonGrant'
import type { AddonRow } from '@shared/contract-addons'
import type { SessionMeta } from '@shared/events'
import { setRelayWaits } from '../openServers'
import { resolveGrant } from './grants'
import { visibleAddons, workspaceIdOf, type ScopeSessions, type ScopeStore } from './scope'

/**
 * The sign-in Docket holds for one of his own servers (docs/agents/add-ons.md
 * "Workspace servers"). In a Muse Code or Antigravity thread Docket itself
 * speaks to his servers (drivers/harness/ownServers.ts), so a server that
 * wants a browser sign-in needs one of Docket's: the grant of the add-on he
 * signed in to in Settings → Add-ons at the same address. No sign-in that an
 * agent app keeps for itself is ever read.
 *
 * The grant is read from this computer's vault for each message and goes to
 * that address alone. Only an add-on the thread may use counts: one he
 * switched off, or another workspace's, lends nothing. Where several add-ons
 * have the address (two Slack workspaces), the one of the server's name is it;
 * Docket never guesses between accounts.
 */

export type OwnSignIn =
  /** What the server is to be sent. */
  | { state: 'held'; row: AddonRow; headers: Record<string, string> }
  /** The add-on is there and not signed in; it is off for this thread; no one of several bears the server's name; there is none. */
  | { state: 'waits' | 'off'; row: AddonRow }
  | { state: 'several' | 'none' }

/** What stands before a call made with an add-on's sign-in: the rule he set for that add-on's tool still decides. */
export interface OwnVerdict {
  verdict: 'run' | 'hold' | 'refuse'
  words?: string
}

export interface OwnSignInDeps {
  store: ScopeStore
  sessions: ScopeSessions
  read(addonId: string): AddonGrantBlob | null
  refresh(addonId: string): Promise<void>
  /** A thread whose job lives on another computer: which add-ons its home gives it, asked again. */
  reask(sessionId: string): Promise<void>
  verdict(addonId: string, tool: string, args: Record<string, unknown>, sessionId: string): Promise<OwnVerdict>
}

let deps: OwnSignInDeps | null = null
/** Set once at boot (index.ts). Unset, Docket holds no sign-in for any server of his. */
export function configureOwnSignIn(next: OwnSignInDeps | null): void {
  deps = next
  setRelayWaits(relayWaits)
  waiting.clear()
  lastRefused.clear()
}

const addressOf = (url: string): string | null => {
  try {
    const at = new URL(url)
    at.hash = ''
    at.pathname = at.pathname.replace(/\/+$/, '')
    return at.href
  } catch {
    return null
  }
}

/** The add-on whose sign-in is the server's, and whether this scope may use it. */
function addonFor(scope: string | null, name: string, url: string): { row: AddonRow; usable: boolean } | 'several' | 'none' {
  const address = addressOf(url)
  const at = (row: AddonRow): boolean => row.spec.transport === 'http' && row.spec.auth === 'oauth' && address !== null && addressOf(row.spec.url) === address
  const visible = visibleAddons(deps!.store, scope).filter(at)
  const seen = new Set(visible.map((row) => row.id))
  const rows = [...visible, ...deps!.store.list().filter((row) => row.workspaceId === null && !seen.has(row.id) && at(row))]
  const row = rows.find((r) => r.name === name) ?? (rows.length === 1 ? rows[0] : null)
  if (!row) return rows.length ? 'several' : 'none'
  return { row, usable: seen.has(row.id) && row.enabled }
}

function signInAt(found: ReturnType<typeof addonFor>): OwnSignIn {
  if (typeof found === 'string') return { state: found }
  if (!found.usable) return { state: 'off', row: found.row }
  const grant = resolveGrant(found.row.spec, deps!.read(found.row.id))
  return grant.ok ? { state: 'held', row: found.row, headers: grant.headers } : { state: 'waits', row: found.row }
}

/** How long a home's answer that an add-on is off stands before it is asked again. */
const REASK_MS = 15_000
const asked = new Map<string, number>()

/** The sign-in Docket holds now for this thread's server. */
export async function ownSignIn(session: SessionMeta, name: string, url: string): Promise<OwnSignIn> {
  if (!deps) return { state: 'none' }
  const find = (): ReturnType<typeof addonFor> => addonFor(workspaceIdOf(deps!.sessions, session), name, url)
  let found = find()
  // A job's home answers for the grant as it was: one refreshed since reads as off until it is asked again.
  if (typeof found !== 'string' && !found.usable && found.row.enabled && Date.now() - (asked.get(session.id) ?? 0) >= REASK_MS) {
    if (asked.size > 1024) asked.clear()
    asked.set(session.id, Date.now())
    await deps.reask(session.id).catch(() => undefined)
    found = find()
  }
  return signInAt(found)
}

/** One refresh for every message the server refused at once. */
const renewing = new Map<string, Promise<void>>()
/** After the server refused `used`: the sign-in as it is once refreshed. Its headers are the same when there is no newer one. */
export async function renewedSignIn(session: SessionMeta, name: string, url: string, used: Record<string, string>): Promise<OwnSignIn> {
  const now = await ownSignIn(session, name, url)
  if (now.state !== 'held' || now.headers.Authorization !== used.Authorization) return now
  const { id } = now.row
  let run = renewing.get(id)
  if (!run) renewing.set(id, (run = deps!.refresh(id).catch(() => undefined).finally(() => renewing.delete(id))))
  await run
  return ownSignIn(session, name, url)
}

/** What stands before a call made with this sign-in. A fault refuses. */
export async function ownVerdict(sessionId: string, row: AddonRow, tool: string, args: unknown): Promise<OwnVerdict> {
  try {
    return await deps!.verdict(row.id, tool, args && typeof args === 'object' ? (args as Record<string, unknown>) : {}, sessionId)
  } catch (err) {
    return { verdict: 'refuse', words: err instanceof Error ? err.message : String(err) }
  }
}

/** The one line a thread reads of a server with no tools here: which one waits, and where he signs in. */
export function signInWords(name: string, found: OwnSignIn): string {
  const waits = `${name} waits for his sign-in, so it has no tools in this thread.`
  switch (found.state) {
    case 'none':
      return `${waits} He adds it by its address in Settings → Add-ons and signs in there.`
    case 'several':
      return `${waits} Settings → Add-ons has several sign-ins for its address: he gives the one to use the name ${name}.`
    case 'waits':
      return `${waits} He signs in to ${found.row.name} in Settings → Add-ons.`
    case 'off':
      return `${name} has no tools in this thread: its sign-in is the add-on ${found.row.name}'s, which is off here (Settings → Add-ons, or Project settings → Servers).`
    case 'held':
      return `${name} refused the sign-in Docket holds. If it goes on refusing, he signs in to ${found.row.name} again in Settings → Add-ons.`
  }
}

// ── threads that started without a server's tools ─────────────────────────
// A program lists a server's tools once, when it starts. A thread that got the
// line above in their place starts its program again at the turn after his sign-in.

/** What a server refused: its address, and the sign-in it was sent, if any. */
interface Refused {
  url: string
  sent: string | null
}
const refusedOf = (url: string, found: OwnSignIn): Refused => ({ url, sent: found.state === 'held' ? (found.headers.Authorization ?? '') : null })
const newer = (now: OwnSignIn, was: Refused): boolean => now.state === 'held' && (now.headers.Authorization ?? '') !== was.sent

/** By thread, then server. `by` is the program's own start: one that ends late never clears what the next one noted. */
const waiting = new Map<string, Map<string, Refused & { session: SessionMeta; by: object }>>()

export function waitsForSignIn(by: object, session: SessionMeta, name: string, url: string, found: OwnSignIn): void {
  const of = waiting.get(session.id) ?? new Map()
  waiting.set(session.id, of.set(name, { ...refusedOf(url, found), session, by }))
}
export function signInSettled(by: object, sessionId: string, name?: string): void {
  const of = waiting.get(sessionId)
  for (const [at, entry] of of ?? []) if (entry.by === by && (name === undefined || at === name)) of!.delete(at)
  if (!of?.size) waiting.delete(sessionId)
}
export const startedUnsigned = (sessionId: string, name?: string): boolean => (name === undefined ? waiting.has(sessionId) : waiting.get(sessionId)?.has(name) === true)

/** Whether a server this thread's program started without has a sign-in now (sessions.ts asks as a turn starts). */
export async function signInCame(sessionId: string): Promise<boolean> {
  for (const [name, was] of waiting.get(sessionId) ?? []) if (newer(await ownSignIn(was.session, name, was.url), was)) return true
  return false
}

// ── what the Servers page says ───────────────────────────────────────────

/** Each server's last word to a Muse Code or Antigravity thread, while it was that it wants a sign-in. In memory alone. */
const lastRefused = new Map<string, Refused>()
export function noteRelayed(name: string, url: string, found: OwnSignIn | null): void {
  if (found) lastRefused.set(name, refusedOf(url, found))
  else lastRefused.delete(name)
}

/** Why a server has no tools in a workspace's Muse Code and Antigravity threads: he has not signed in, or its add-on is off there. Null: nothing known, or he has signed in since. */
export function relayWaits(scope: string, name: string): 'sign-in' | 'off' | null {
  const was = lastRefused.get(name)
  if (!was || !deps) return null
  const now = signInAt(addonFor(scope, name, was.url))
  return newer(now, was) ? null : now.state === 'off' ? 'off' : 'sign-in'
}
