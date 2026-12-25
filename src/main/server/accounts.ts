import { existsSync, watch, type FSWatcher } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  accounts,
  blockedWindow,
  adapter,
  isLive,
  limitLabel,
  liveWindow,
  pickNext,
  pinnedProfile,
  readMarker,
  tiersFor,
  vault,
  type Limit,
  type LimitInfo,
  type Owner,
  type ProfileView,
  type ServiceId,
  type ServiceView,
  type UsageReport
} from 'aliax-core'
import { dataDir, environmentId } from 'aliax-core/config'
import {
  ACCOUNT_PROVIDERS,
  PROVIDER_OF,
  SERVICE_OF,
  emptyAccounts,
  wholeSnapshot,
  isHeldProvider,
  pickedProviderOf,
  isRoutedProvider,
  routedProviderOf,
  type AccountHeadroom,
  type AccountProvider,
  type AccountRoute,
  type AccountsSnapshot,
  type PeerState,
  type VaultLockReason,
  type KeyProfileView,
  type ProviderAccounts, type MintProgress } from '@shared/accounts'
import { CATALOG, type ProviderId } from '@shared/catalog'
import type { SessionMeta } from '@shared/events'
import { chooseAccount, eligible, planReport, planReports, type ResolvedPin, type RouteOptions } from './accountRouting'
import { agyProfileViews, chargeAgyLimit } from './antigravityUsage'
import { STICKY, holdsCache, type LastAnswer } from './accountScore'
import type { HeadroomStore } from './headroom'
import type { UsageWindow } from 'aliax-core'
import type { HeldRoute, HeldThread } from './gatewayWire'
import { whenLoopIdle } from './stalls'
import { afterLaunch, PAST_FIRST_SECOND_MS, readLaunchFact, writeLaunchFact } from './launchFacts'
import { observingLimit } from './usageSamples'
import { noteWatchFailure } from './watchGuard'

export interface AccountsDeps {
  listServices: () => Promise<ServiceView[]>
  usage: (id: ServiceId, force?: boolean) => Promise<UsageReport[]>
  /** Aliax's global pin: what unscoped (terminal) traffic spends from. */
  pinned: (id: ServiceId) => string | null
  owner: () => Owner | null
  vaultPresent: () => boolean
  locked: () => boolean
  /** Why the vault is locked: a key-file reason (aliax-core VaultLocked), 'keychain', or null. */
  lockReason?: () => VaultLockReason | 'keychain' | null
  /** The live sign-in of a service, for a machine without an Aliax vault. */
  live: (id: ServiceId, force: boolean) => Promise<{ profile: ProfileView; report: UsageReport; fresh?: true } | null>
  /** Forced poll of one account, for choosing a failover target. */
  usageOf: (id: ServiceId, name: string) => Promise<UsageReport | null>
  /** Make the next poll of one account skip its TTL. */
  markStale: (id: ServiceId, name: string) => void
  /** Charge a window an error message named, so the account is not picked again before its report refreshes. */
  observeLimit: (id: ServiceId, name: string, limit: Limit) => void
  /** File the windows a harness observed of its own account (Muse's `usage/changed`), behind the service's own poll. */
  observeWindows: (id: ServiceId, name: string, windows: UsageWindow[]) => void
  /** Live threads per account for a provider, from the session registry. */
  load: (provider: AccountProvider) => Record<string, number>
  /** What a thread's last answer was cached under, from its row; null when none is on file. */
  lastAnswer: (sessionId: string) => LastAnswer | null
  /** Per provider, the environment new sign-ins are handed to (remote/accountSync.ts). */
  homes: () => Partial<Record<AccountProvider, string>>
  /** The account-sync links to other hosts, by environment id. */
  peers: () => Record<string, PeerState>
  /** What the gateways of every host have seen of each account's rate limits (headroom.ts); null routes the older way. */
  headroom: () => Pick<HeadroomStore, 'summary'> & Partial<Pick<HeadroomStore, 'observeUsage' | 'observeAnswer' | 'reconcileUsage' | 'readAt' | 'readOf'>> | null
  dataDir: () => string
  pollMs: number
  now: () => number
  /** On a given computer (devices/given.ts): the given rows routing skips now (its lease ran out, or the row is being dropped). */
  held?: (provider: AccountProvider) => readonly string[]
  /** On a given computer, the Accounts page's one line (AccountsSnapshot.given). */
  given?: () => AccountsSnapshot['given']
  /** This host's Antigravity rows: Aliax lists no internal service, and another host's rows are not this host's to spend. */
  agyProfiles: () => ProfileView[]
  /** Charge an Antigravity row's window: its quota lives on the row, not in the usage cache `observeLimit` charges. */
  agyCharge: (name: string, limit: Limit) => void
  /** The host's "Switch Google accounts when Antigravity runs out" setting; off holds every Antigravity thread on its account. */
  agySwitch?: () => boolean
  /** This host's Antigravity rows agy refused (signed out): never a pick. */
  agyOut?: () => readonly string[]
}

/** The accounts a failover moved between. */
export interface Switched {
  from: string
  to: string
}

/** The least time between two reads the limit resumer asks of one account (`roomRead`): Claude's usage cache, so a
 *  stopped thread never knocks faster than the poll itself would, and every stop on the account shares the one read. */
export const READ_ASK_MS = 10 * 60_000
/** Services whose usage nobody can ask for: Muse's comes only from a running session's own `usage/changed`. */
const NEVER_POLLED: ReadonlySet<string> = new Set([SERVICE_OF.muse])
/** How long after a window's reset before the next poll believes it. */
export const RESET_GRACE_MS = 15_000
/**
 * How long a 401 keeps an account out of routing. The usage cache cannot
 * lift the mark (Aliax's poll of the dead account still reads healthy, and a
 * standby never polls), so the mark lasts this long, one request then tries
 * the account again, and a second 401 marks it again while the gateway
 * replays that request elsewhere. A successful answer lifts it at once.
 * Not for a provider in `PROBED`.
 */
export const OUT_RETRY_MS = 10 * 60_000
/**
 * Providers whose usage read goes out under the very sign-in the requests
 * use, so it can speak for a 401: ChatGPT's. There the next thread's request
 * is never the probe. A dead mark holds until that account's own read
 * answers whole (`observeFreshAnswer`) or a request of its own is answered;
 * the read is asked at the mark and again every `READ_ASK_MS` while it
 * holds; a refused read reports the sign-in expired (aliax-core's Codex
 * adapter), which keeps the account out with no mark at all.
 */
const PROBED: ReadonlySet<AccountProvider> = new Set<AccountProvider>(['codex'])
/**
 * How long a probed mark holds with no word from the account's own read: a
 * standby whose owner is away, a usage endpoint that will not answer. Then
 * one request may try the account, as an unprobed mark lets one every ten minutes.
 */
export const OUT_UNPROBED_MS = 60 * 60_000
/**
 * How long an account Codex could not set up stays out of routing (failureKind.ts `ACCOUNT_SETUP`). Nothing can
 * probe it: the fault is in Codex's own check before a turn, which only a turn makes. So the mark holds this long,
 * then one thread may try the account again; a request it answers lifts the mark at once, and a second fault marks
 * it again without a second notice.
 */
export const BROKEN_RETRY_MS = 30 * 60_000

/** One model's room across a provider's accounts, as routing judges it now (`limitsNow`). */
export interface ModelRoom {
  provider: AccountProvider
  model: string
  /** Whether some account could take a turn of this model now. */
  room: boolean
  /** With none: when the first has room again, where the host knows. */
  opensAt: number | null
}

/** An account out of routing whole, and why (`limitsNow`). */
export interface AccountOut {
  provider: AccountProvider
  account: string
  why: 'sign-in' | 'setup' | 'held'
  /** When the mark lapses and the account is tried again; null while it waits on a sign-in or its giver. */
  until: number | null
}

/** The catalog's models by the accounts they spend from: one list for the snapshot's verdicts and for `limitsNow`. */
function modelsBySpender(): Map<AccountProvider, string[]> {
  const by = new Map<AccountProvider, string[]>()
  for (const harness of Object.keys(CATALOG) as ProviderId[]) {
    for (const m of CATALOG[harness].models) {
      const picked = pickedProviderOf(harness, m.id)
      if (!picked) continue
      const list = by.get(picked) ?? []
      if (!list.includes(m.id)) list.push(m.id)
      by.set(picked, list)
    }
  }
  return by
}
/**
 * How long "this account may not use this model" is believed (a Codex 400 `model_not_found`): a plan that lacks the
 * model stays so, but a rollout flaps within minutes (openai/codex #67287), so the account gets another try in time.
 */
export const UNSERVED_MS = 60 * 60_000
/** How long "this account served this model" is believed, for the one use it has: where to move a refused thread. */
export const SERVED_MS = 24 * 60 * 60_000
/** How long a 401's mark lasts on this provider when nothing lifts it. */
const outHoldMs = (provider: AccountProvider): number => (PROBED.has(provider) ? OUT_UNPROBED_MS : OUT_RETRY_MS)
/** A reset further away than this re-arms on the next build instead. */
const RESET_HORIZON_MS = 24 * 3_600_000
/** The most often one socket hears the `accounts` push (index.ts): every
 *  routed answer moves a usage window, and the rows need no more than this. */
export const ACCOUNTS_PUSH_MS = 5_000

/**
 * Which accounts a pickable picture moved for, per provider: the names whose
 * out mark, cooldown, expiry or full windows changed, or appeared or left;
 * `'all'` when the pin moved (every thread of the provider may route
 * elsewhere) or there was no picture before. Null when nothing moved.
 */
export type PickableChange = Partial<Record<AccountProvider, Set<string> | 'all'>>

export function pickableChange(prev: string | null, next: string): PickableChange | null {
  type Picture = Record<string, { pinned: string | null; out: string[]; throttled: string[]; profiles: [string, boolean, string[]][] }>
  const after = JSON.parse(next) as Picture
  const before = prev ? (JSON.parse(prev) as Picture) : null
  const changed: PickableChange = {}
  for (const p of ACCOUNT_PROVIDERS) {
    const a = after[p]
    const b = before?.[p]
    if (!a) continue
    if (!b || a.pinned !== b.pinned) {
      changed[p] = 'all'
      continue
    }
    const names = new Set<string>()
    const diff = (x: string[], y: string[]): void => {
      for (const n of x) if (!y.includes(n)) names.add(n)
      for (const n of y) if (!x.includes(n)) names.add(n)
    }
    diff(a.out, b.out)
    diff(a.throttled, b.throttled)
    const rows = (list: [string, boolean, string[]][]): Map<string, string> => new Map(list.map(([name, expired, full]) => [name, JSON.stringify([expired, full])]))
    const ra = rows(a.profiles)
    const rb = rows(b.profiles)
    for (const [name, v] of ra) if (rb.get(name) !== v) names.add(name)
    for (const name of rb.keys()) if (!ra.has(name)) names.add(name)
    if (names.size) changed[p] = names
  }
  return Object.keys(changed).length ? changed : null
}

/** How often a change in headroom's answer rate or last-seen time alone reaches the listeners. */
export const RATE_REFRESH_MS = 60_000

/**
 * What a snapshot shows, less the build's own clock: equal digests are the same
 * picture. `rates: false` also leaves out each account's `ratePerMin` and
 * `seenAt`, which move on every routed answer: with threads working they once
 * sent the whole snapshot to every socket every 5 s.
 */
export function snapshotDigest(snap: AccountsSnapshot, rates = true): string {
  if (rates) return JSON.stringify({ ...snap, updatedAt: 0 })
  return JSON.stringify({ ...snap, updatedAt: 0 }, (key, value) => (key === 'ratePerMin' || key === 'seenAt' ? undefined : value))
}

/**
 * The `accounts` push one socket hears: the newest snapshot, at most once per
 * `everyMs`, and never the one it already has. The first goes out at once; a
 * change inside the window waits for its end and goes out as the newest.
 */
export function accountsPusher(
  send: (snapshot: AccountsSnapshot) => void,
  everyMs = ACCOUNTS_PUSH_MS,
  now: () => number = Date.now
): { offer(snapshot: AccountsSnapshot): void; dispose(): void } {
  let sent: AccountsSnapshot | null = null
  let sentAt = -Infinity
  let pending: AccountsSnapshot | null = null
  let timer: NodeJS.Timeout | null = null
  const flush = (): void => {
    timer = null
    if (!pending || pending === sent) return
    sent = pending
    pending = null
    sentAt = now()
    send(sent)
  }
  return {
    offer(snapshot) {
      if (snapshot === sent) return
      pending = snapshot
      if (timer) return
      const wait = sentAt + everyMs - now()
      if (wait <= 0) flush()
      else timer = setTimeout(flush, wait)
    },
    dispose() {
      if (timer) clearTimeout(timer)
      timer = null
      pending = null
    }
  }
}

/** The picture the next launch answers from (`answer`), and its shape's version. */
const KEPT_SNAPSHOT = 'accounts'
const KEPT_VERSION = 1
/** The picture changes many times a minute and only the next launch reads it. */
const KEPT_EVERY_MS = 60_000

const LIVE_TTL: Partial<Record<ServiceId, number>> = { 'claude-code': 10 * 60_000 }
const liveCache = new Map<ServiceId, { at: number; value: { profile: ProfileView; report: UsageReport } | null }>()

/**
 * No vault to read: poll the credentials the CLI itself is signed in with and
 * show them as one unnamed profile. Nothing is written back; the CLI renews
 * its own tokens.
 */
export async function liveAccount(
  id: ServiceId,
  force: boolean
): Promise<{ profile: ProfileView; report: UsageReport; fresh?: true } | null> {
  const a = adapter(id)
  if (!a.detect()) return null
  const cached = liveCache.get(id)
  if (!force && cached && Date.now() - cached.at < (LIVE_TTL[id] ?? 90_000)) return cached.value
  let value: { profile: ProfileView; report: UsageReport } | null = null
  try {
    const cap = await a.capture((suffix) => join(tmpdir(), `temp-code-live-${id}-${suffix}`))
    if (cap.blob) {
      const name = cap.email ?? cap.accountId
      const profile: KeyProfileView = { name, email: cap.email, accountId: cap.accountId, createdAt: 0, active: true, activeOn: ['Active'] }
      const r = await a.usage(cap.blob, true, force, null)
      const report: UsageReport =
        r.note === 'usage temporarily unavailable'
          ? { profileName: name, windows: [], plan: r.plan, rateLimit: { provider: a.name, until: r.retryAfterMs !== undefined ? Date.now() + r.retryAfterMs : undefined } }
          : { profileName: name, windows: r.windows, note: r.note, extra: r.extra, banked: r.banked, plan: r.plan, expired: r.expired }
      // A read with windows and no note is the provider's whole answer, as a poll's is (`fresh`); the cache's copy is not.
      value = { profile, report, ...(r.windows.length > 0 && !r.note ? { fresh: true } : {}) }
    }
  } catch {
    value = null
  }
  liveCache.set(id, { at: Date.now(), value: value ? { profile: value.profile, report: value.report } : null })
  return value
}

/** Core's services with each profile's account id, which tells a window over several computers that two rows are one account. */
export function withAccountIds(views: ServiceView[]): ServiceView[] {
  return views.map((view) => {
    const ids = new Map(vault.profiles(view.id).map((p) => [p.name, p.accountId]))
    return { ...view, profiles: view.profiles.map((p): KeyProfileView => ({ ...p, accountId: ids.get(p.name) })) }
  })
}

const defaults = (): AccountsDeps => ({
  listServices: async () => withAccountIds(await accounts.listServices()),
  usage: accounts.usage,
  pinned: pinnedProfile,
  owner: () => {
    const m = readMarker()
    return isLive(m) ? m.owner : null
  },
  vaultPresent: () => existsSync(join(dataDir(), 'profiles.json')),
  locked: vault.vaultLocked,
  lockReason: vault.vaultLockReason,
  live: liveAccount,
  usageOf: (id, name) => accounts.usageOf(id, name, true),
  markStale: accounts.markUsageStale,
  observeLimit: (id, name, limit) => void accounts.observeLimit(id, name, limit),
  observeWindows: (id, name, windows) => void accounts.observeWindows(id, name, windows),
  load: () => ({}),
  lastAnswer: () => null,
  homes: () => ({}),
  peers: () => ({}),
  headroom: () => null,
  agyProfiles: () => agyProfileViews(environmentId()),
  agyCharge: (name, limit) => {
    if (limit.window === '5h' || limit.window === 'weekly') chargeAgyLimit(name, limit.window, limit.resetsAt)
  },
  dataDir,
  pollMs: 60_000,
  now: Date.now
})

/**
 * The server's view of Aliax's accounts: every saved profile and its usage,
 * plus Aliax's global pin. Rebuilt on demand, on a poll, and whenever Aliax
 * rewrites its settings or usage cache; every rebuild goes to the
 * listeners, which push it to each window. Threads pick their own account
 * from it (routeFor); nothing here moves the global pin.
 */
export class AccountsService {
  /** One-year token mints under way, for the Claude rows (set by aliaxPages.ts; null until then). */
  mint: (() => MintProgress | null) | null = null
  private deps: AccountsDeps
  private snap: AccountsSnapshot = emptyAccounts()
  private built = false
  private listeners = new Set<(snapshot: AccountsSnapshot) => void>()
  private pickableListeners = new Set<(snapshot: AccountsSnapshot, changed: PickableChange | null) => void>()
  /** The last picture the listeners heard, and the last pickable set. */
  private digest: string | null = null
  /** The same with rates and last-seen times, when they were last sent, and the send waiting on RATE_REFRESH_MS. */
  private rateDigest: string | null = null
  private ratesAt = 0
  private rateTimer: NodeJS.Timeout | null = null
  private pickable: string | null = null
  private watcher: FSWatcher | null = null
  private debounce: NodeJS.Timeout | null = null
  private poll: NodeJS.Timeout | null = null
  private reset: NodeJS.Timeout | null = null
  private chain: Promise<unknown> = Promise.resolve()
  /** The first build, shared by every ask before it lands; and the last launch's picture (undefined until read). */
  private first: Promise<void> | null = null
  private kept: AccountsSnapshot | null | undefined
  /** Each build's place in start order, and the newest that landed: an older picture never replaces a newer one. */
  private buildSeq = 0
  private landedSeq = 0
  /** One failover in flight per thread: a limit that fires twice on one turn asks once. */
  private failovers = new Map<string, Promise<Switched | null>>()
  /** Accounts a 401 took out of routing, with when: provider → name → marked at. */
  private out = new Map<AccountProvider, Map<string, number>>()
  /** Accounts Codex could not set up, with when and in whose words (`markBroken`): provider → name → mark. */
  private broken = new Map<AccountProvider, Map<string, { at: number; words: string; told: boolean }>>()
  /** A host resume's account for a thread while it goes on (`holdRoute`): the one the host vouched for, kept as the
   *  route while it has room, so the spawn does not trade it for a higher pick nobody has read. */
  private held = new Map<string, HeldRoute>()
  /** Held threads whose harness has taken the nudge and whose first request has not gone yet (`freezeHold`). */
  private frozen = new Set<string>()
  /** When the limit resumer last asked for a read of an account, by `service:name` (`roomRead`). */
  private readAsked = new Map<string, number>()

  constructor(deps: Partial<AccountsDeps> = {}) {
    this.deps = { ...defaults(), ...deps }
  }

  snapshot(): AccountsSnapshot {
    return this.snap
  }

  /** Every rebuild whose picture changed (a usage window moved, a profile
   *  came or went); a rebuild that read the same picture tells nobody. */
  onChange(listener: (snapshot: AccountsSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** A rebuild that changed what a thread could be routed to (pickableDigest):
   *  the open threads re-pick then, never on a usage or headroom number. */
  onPickable(listener: (snapshot: AccountsSnapshot, changed: PickableChange | null) => void): () => void {
    this.pickableListeners.add(listener)
    return () => this.pickableListeners.delete(listener)
  }

  /**
   * What a pick can choose between, per provider: the profiles, the pin, and
   * which accounts are out (a 401 mark, an expired sign-in, a 429 cooldown)
   * or have a window full and not yet reset. Usage percentages and headroom
   * numbers are left out: they move with every answer and only reorder the
   * accounts a pick already had.
   */
  pickableDigest(snap: AccountsSnapshot = this.snap): string {
    const now = this.deps.now()
    const out: Record<string, unknown> = {}
    for (const p of ACCOUNT_PROVIDERS) {
      const v = snap.providers[p]
      out[p] = {
        pinned: v.pinned,
        out: [...this.outFor(p)].sort(),
        throttled: Object.entries(v.headroom ?? {})
          .filter(([, h]) => (h.throttledUntil ?? 0) > now)
          .map(([name]) => name)
          .sort(),
        profiles: v.profiles
          .map((profile) => {
            const report = v.reports.find((r) => r.profileName === profile.name)
            const full = (report?.windows ?? [])
              .filter((w) => w.usedPercent >= 100 && !(w.resetsAt !== undefined && w.resetsAt <= now))
              .map((w) => w.label)
              .sort()
            return [profile.name, !!report?.expired, full]
          })
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      }
    }
    return JSON.stringify(out)
  }

  /** Watch Aliax's files (one fd) and poll while nobody else will. */
  start(): void {
    const dir = this.deps.dataDir()
    if (existsSync(dir)) {
      try {
        this.watcher = watch(dir, (_event, file) => {
          if (file !== 'settings.json' && file !== 'usage-cache.json') return
          this.nudge()
        })
        this.watcher.on('error', () => {})
      } catch (err) {
        noteWatchFailure("Aliax's settings", 'the poll catches up', err)
      }
    }
    // Aliax polls when it owns the gateway; anyone else's poll would only
    // read the cache it writes. With no live owner, nobody else will.
    this.poll = setInterval(() => {
      if (this.deps.owner() !== 'aliax') whenLoopIdle(() => void this.rebuild(false))
    }, this.deps.pollMs)
    // The first build reads each provider's sign-in (the Keychain on a Mac) and polls its usage. With the last
    // launch's picture to answer windows (`answer`), it waits out the launch's first second; a routing read
    // (`list`) before then builds at once.
    if (this.keptSnapshot()) afterLaunch(() => this.poll && void this.list().catch(() => {}), PAST_FIRST_SECOND_MS)
    else void this.rebuild(false)
  }

  /** Something changed under us (a file, an observed window): rebuild soon, once. */
  nudge(): void {
    if (this.debounce) clearTimeout(this.debounce)
    // Every routed answer nudges: the rebuild waits for a quiet loop.
    this.debounce = setTimeout(() => whenLoopIdle(() => void this.rebuild(false)), 200)
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    if (this.debounce) clearTimeout(this.debounce)
    if (this.poll) clearInterval(this.poll)
    this.poll = null
    if (this.reset) clearTimeout(this.reset)
    this.reset = null
    if (this.rateTimer) clearTimeout(this.rateTimer)
    this.rateTimer = null
  }

  /** When the earliest full window resets, from the reports we hold. */
  nextReset(): { at: number; stale: { id: ServiceId; name: string }[] } | null {
    const now = this.deps.now()
    let at = Infinity
    const due: { id: ServiceId; name: string; at: number }[] = []
    for (const p of ACCOUNT_PROVIDERS) {
      for (const r of this.snap.providers[p].reports) {
        for (const w of r.windows) {
          if (w.usedPercent < 100 || w.resetsAt === undefined || w.resetsAt <= now) continue
          due.push({ id: SERVICE_OF[p], name: r.profileName, at: w.resetsAt })
          at = Math.min(at, w.resetsAt)
        }
      }
    }
    if (at === Infinity) return null
    // Everything resetting within the grace of the earliest goes stale together.
    const stale = due.filter((d) => d.at <= at + RESET_GRACE_MS).map(({ id, name }) => ({ id, name }))
    return { at: at + RESET_GRACE_MS, stale: stale.filter((s, i) => stale.findIndex((o) => o.id === s.id && o.name === s.name) === i) }
  }

  /**
   * Re-armed after every build: one timer for the soonest reset, owner-only
   * (Aliax polls on its own when it holds the gateway, and we follow its
   * cache). Firing marks those accounts stale and rebuilds, which polls them
   * in turn through the chain, so a slow poll never overlaps the next.
   */
  private armReset(): void {
    if (this.reset) clearTimeout(this.reset)
    this.reset = null
    if (!this.poll) return
    const next = this.nextReset()
    if (!next) return
    const delay = next.at - this.deps.now()
    if (delay > RESET_HORIZON_MS) return
    this.reset = setTimeout(() => {
      this.reset = null
      if (this.deps.owner() === 'aliax') return
      for (const s of next.stale) this.deps.markStale(s.id, s.name)
      void this.rebuild(false)
    }, Math.max(delay, 0))
  }

  /**
   * The account a thread's child spends from at spawn, from the cached
   * snapshot (many subagents may spawn at once; nobody polls here).
   */
  /** Keep this route (`vouchedAccount`'s, its account and service together) as the thread's while a host resume takes
   *  it on (null lets go). */
  holdRoute(sessionId: string, route: HeldRoute | null): void {
    const was = this.held.get(sessionId) ?? null
    if (was?.account === route?.account && was?.serviceId === route?.serviceId) return
    if (route) this.held.set(sessionId, route)
    else this.held.delete(sessionId)
    this.frozen.delete(sessionId)
    for (const fn of this.heldListeners) fn()
  }

  /** The harness took the resumed turn's nudge: the held account is that turn's first request's, as checked, whatever the
   *  picture says of it before the request goes (another thread's cooldown on it, an older copy). Only the provider's
   *  own refusal of that request moves the turn (`pickNext`). */
  freezeHold(sessionId: string): void {
    if (this.held.has(sessionId)) this.frozen.add(sessionId)
  }

  /** Whether the route a host resume holds for this thread (its very account, on its service) still has room; null
   *  when none is held. */
  holdOpen(sessionId: string, model: string | null): boolean | null {
    const held = this.held.get(sessionId)
    return held ? this.heldHasRoom(held, model) : null
  }

  /** The threads a host resume holds, each with its route: the gateway asks `substitute` about their requests on it. */
  heldThreads(): HeldThread[] {
    return [...this.held].map(([thread, route]) => ({ thread, ...route }))
  }

  private readonly heldListeners = new Set<() => void>()
  /** A hold was taken or let go (the gateway's own process follows). */
  onHeld(listener: () => void): () => void {
    this.heldListeners.add(listener)
    return () => void this.heldListeners.delete(listener)
  }

  /** The account a host resume holds for this thread while it has room on the provider of `serviceId`. A held account
   *  with no room, or out, ends the hold. Undefined: none held there. */
  private heldOpen(serviceId: ServiceId, thread: string | undefined, model: string | null): string | undefined {
    const provider = PROVIDER_OF[serviceId]
    const held = thread !== undefined ? this.held.get(thread) : undefined
    // A request on another service than the held route's (a side call) leaves the hold alone.
    if (!held || !provider || held.serviceId !== serviceId) return undefined
    // The turn's first request goes to the account checked: the one decision, until the provider refuses it.
    if (this.frozen.delete(thread!)) return held.account
    if (this.heldHasRoom(held, model)) return held.account
    this.holdRoute(thread!, null)
    return undefined
  }

  private heldHasRoom(held: HeldRoute, model: string | null): boolean {
    const provider = PROVIDER_OF[held.serviceId]
    if (!provider) return false
    const snap = this.snap.providers[provider]
    return snap.profiles.some((p) => p.name === held.account) && eligible(held.account, { serviceId: held.serviceId, out: this.outFor(provider), reports: snap.reports, headroom: this.headroomFor(provider, model), tiers: tiersFor(held.serviceId, model), now: this.deps.now() })
  }

  routeFor(meta: SessionMeta, pin: ResolvedPin | null, opts?: RouteOptions): { route: AccountRoute | null; current: string | null } {
    // A pin stays what the URL names; the gateway sends every request to the held account (`substitute`), so the row
    // and the room the resume reads name that one. A Muse pin opens its own account and is never held off it.
    // The held route's service rides with it, a pin's included: a Meta key is looked for among the Meta keys.
    const held = !pin || meta.provider !== 'muse' ? this.held.get(meta.id) : undefined
    if (held && this.heldHasRoom(held, meta.model ?? null)) {
      const service = held.serviceId === 'meta' ? { service: 'meta' as const } : {}
      return { route: { account: pin ? pin.name : held.account, pin: !!pin, ...service }, current: held.account }
    }
    // A Meta row under either harness spends from the meta keys (shared/accounts.ts routedProviderOf).
    const routed = routedProviderOf(meta.provider, meta.model)
    // A muse or Antigravity thread is picked by its windows alone: no gateway load marks, no headroom.
    const picked = pickedProviderOf(meta.provider, meta.model)
    // A Google account moves only by his pick, or by the switch (on unless he turned it off); and then only off an account without room.
    const holds = isHeldProvider(picked)
    const choice = chooseAccount({
      pin: pin?.name ?? null,
      current: meta.account ?? null,
      stored: meta.account ?? null,
      fresh: holds ? false : (opts?.fresh ?? false),
      hold: holds && !(this.deps.agySwitch?.() ?? false),
      // The row's last change is the thread's last answer or status: the prompt-cache clock.
      lastActiveAt: meta.updatedAt,
      cached: !opts?.rescore && this.cacheHeld(meta),
      model: meta.model ?? null,
      provider: meta.provider,
      snapshot: this.snap,
      load: picked ? (opts?.load ?? this.deps.load(picked)) : {},
      // An account the provider refused this model is no pick for it; a pin stays the route all the same.
      out: [...(routed || holds ? this.outFor(picked!) : []), ...(opts?.avoid ?? []), ...(routed ? this.unservedFor(routed, meta.model ?? null) : [])],
      headroom: routed ? this.headroomFor(routed, meta.model ?? null) : undefined,
      now: this.deps.now()
    })
    // No gateway moves a Muse request: the driver opens the route's own account, so the row names that one, a pin
    // that is out included. A row on another account would judge room where the turn never spends.
    return picked === 'muse' && choice.route ? { ...choice, current: choice.route.account } : choice
  }

  /** The row's time moves with every status, its own send included, so a hold reads the last answer itself. */
  private cacheHeld(meta: SessionMeta): boolean {
    const tokens = meta.context?.tokens ?? 0
    if (tokens <= STICKY.holdTokens) return false
    return holdsCache(this.deps.lastAnswer(meta.id), { account: meta.account ?? null, model: meta.model ?? null, tokens, now: this.deps.now() })
  }

  /** The gateway's picture of a provider's accounts for a pick, read live (the snapshot's copy is for the rows); undefined routes the older way (no store). */
  private headroomFor(provider: AccountProvider, model: string | null = null): Record<string, AccountHeadroom> | undefined {
    const store = this.deps.headroom()
    if (!store) return undefined
    return store.summary(SERVICE_OF[provider], this.snap.providers[provider].profiles.map((p) => p.name), this.deps.now(), model)
  }

  /**
   * An account answered 401: its sign-in is dead (the token lapsed and the
   * owner's refresh failed) and no thread should route to it. Returns whether
   * the mark is new, so the caller logs once. The next poll of it skips its
   * TTL, in case the owner can learn more.
   */
  markOut(serviceId: ServiceId, name: string): boolean {
    const provider = PROVIDER_OF[serviceId]
    if (!provider) return false
    const marks = this.out.get(provider) ?? new Map<string, number>()
    const fresh = !this.isOut(provider, name)
    marks.set(name, this.deps.now())
    this.out.set(provider, marks)
    if (fresh) this.deps.markStale(serviceId, name)
    // The account's own read is its probe: asked now, at most once per READ_ASK_MS.
    if (PROBED.has(provider)) this.askRead(serviceId, name)
    return fresh
  }

  /** The account answered: the mark lifts, and so does a setup fault's. */
  markAnswered(serviceId: ServiceId, name: string): void {
    const provider = PROVIDER_OF[serviceId]
    if (!provider) return
    this.out.get(provider)?.delete(name)
    if (this.broken.get(provider)?.delete(name)) {
      console.log(`[accounts] ${provider}: ${name} answered a request; back in routing`)
      this.nudge()
    }
  }

  /**
   * Codex could not set the account up before a turn (failureKind.ts `ACCOUNT_SETUP`): it leaves routing until a
   * request of its own is answered, or `BROKEN_RETRY_MS` passes and one thread tries it again. No window is charged
   * and no reset is read: nothing was spent. Answers whether the person is owed the one notice of it: true the first
   * time the account is marked, false while it has been told and has not answered since, however often it faults.
   */
  markBroken(provider: AccountProvider, name: string, words: string): boolean {
    const marks = this.broken.get(provider) ?? new Map<string, { at: number; words: string; told: boolean }>()
    const was = marks.get(name)
    marks.set(name, { at: this.deps.now(), words, told: true })
    this.broken.set(provider, marks)
    if (!was || !this.isBroken(provider, name, was.at)) this.nudge()
    return !was?.told
  }

  /** Whether the account's setup mark still holds; `at` judges an older mark's time. */
  isBroken(provider: AccountProvider, name: string, at = this.broken.get(provider)?.get(name)?.at): boolean {
    return at !== undefined && this.deps.now() - at < BROKEN_RETRY_MS
  }

  isOut(provider: AccountProvider, name: string): boolean {
    const at = this.out.get(provider)?.get(name)
    return at !== undefined && this.deps.now() - at < outHoldMs(provider)
  }

  /**
   * Every routed account out of routing right now, with when its mark lapses
   * (null for a dead sign-in the snapshot reports, which lasts until a report
   * says otherwise): the gateway's own process reads these so `substitute`
   * asks main only about an account that is out.
   */
  outMarks(): { serviceId: ServiceId; name: string; until: number | null }[] {
    const marks: { serviceId: ServiceId; name: string; until: number | null }[] = []
    for (const provider of ACCOUNT_PROVIDERS) {
      if (!isRoutedProvider(provider)) continue
      const expired = new Set(this.snap.providers[provider].reports.filter((r) => r.expired).map((r) => r.profileName))
      for (const name of expired) marks.push({ serviceId: SERVICE_OF[provider], name, until: null })
      // A paused or dropping given row (devices/given.ts) stays out until the giver's next manifest.
      for (const name of this.deps.held?.(provider) ?? []) if (!expired.has(name)) marks.push({ serviceId: SERVICE_OF[provider], name, until: null })
      for (const [name, at] of this.out.get(provider) ?? []) {
        if (!expired.has(name) && this.isOut(provider, name)) marks.push({ serviceId: SERVICE_OF[provider], name, until: at + outHoldMs(provider) })
      }
      for (const [name, mark] of this.broken.get(provider) ?? []) {
        if (!expired.has(name) && !this.isOut(provider, name) && this.isBroken(provider, name)) marks.push({ serviceId: SERVICE_OF[provider], name, until: mark.at + BROKEN_RETRY_MS })
      }
    }
    return marks
  }

  /** Accounts out of routing for a provider right now, marks and dead sign-ins the snapshot reports alike. */
  outFor(provider: AccountProvider): string[] {
    const names = new Set<string>()
    for (const [name] of this.out.get(provider) ?? []) if (this.isOut(provider, name)) names.add(name)
    for (const [name] of this.broken.get(provider) ?? []) if (this.isBroken(provider, name)) names.add(name)
    for (const r of this.snap.providers[provider].reports) if (r.expired) names.add(r.profileName)
    for (const name of this.deps.held?.(provider) ?? []) names.add(name)
    if (provider === 'antigravity') for (const name of this.deps.agyOut?.() ?? []) names.add(name)
    return [...names]
  }

  /**
   * The account a scoped request should spend from instead of `account`. For a thread a host resume holds
   * (`holdRoute`), the held account while it has room, named even when `account` is the same: the gateway takes the
   * answer as the request's pin, so the account the host checked is the one every request of the resumed turn spends
   * from, over a route the gateway kept for the thread and over an open pin in the URL. Otherwise, when `account` is out: the best pick for the model with room, the live load counted, as a
   * first spawn would get. Null keeps the request where it is (the account is fine, or nothing else has room: the 401
   * then surfaces).
   */
  substitute(serviceId: ServiceId, account: string, model: string | null, thread?: string): string | null {
    const held = this.heldOpen(serviceId, thread, model)
    if (held) return held
    const provider = PROVIDER_OF[serviceId]
    if (!provider || !this.outFor(provider).includes(account)) return null
    const { route } = chooseAccount({
      pin: null,
      current: null,
      model,
      provider,
      snapshot: this.snap,
      load: this.deps.load(provider),
      out: this.outFor(provider),
      headroom: this.headroomFor(provider, model),
      now: this.deps.now()
    })
    return route && route.account !== account ? route.account : null
  }

  /** What each account has shown of each model: served it (a 2xx to a request naming it) or was refused it (a 400
   *  that denies the account the model). In memory, this host's own: the next request teaches it again. */
  private readonly served = new Map<string, { ok: boolean; at: number }>()
  private servedKey = (provider: AccountProvider, account: string, model: string): string => `${provider}\n${account}\n${model}`

  /** An account answered a request for a model: it serves it (`ok`), or the provider refused it the model. */
  noteServed(serviceId: ServiceId, account: string, model: string | null, ok: boolean): void {
    const provider = PROVIDER_OF[serviceId]
    if (!provider || !model) return
    const key = this.servedKey(provider, account, model)
    const was = this.served.get(key)
    this.served.set(key, { ok, at: this.deps.now() })
    // A refusal, or the end of one, moves the picks: the threads of that account hear it.
    if (was?.ok !== ok && (was !== undefined || !ok)) this.nudge()
  }

  /** Whether the account is known to serve the model (true), known to be refused it (false), or neither (null). */
  serves(provider: AccountProvider, account: string, model: string | null): boolean | null {
    const mark = model ? this.served.get(this.servedKey(provider, account, model)) : undefined
    if (!mark || this.deps.now() - mark.at >= (mark.ok ? SERVED_MS : UNSERVED_MS)) return null
    return mark.ok
  }

  /** The accounts the provider refused the model, for a pick to leave out. */
  private unservedFor(provider: AccountProvider, model: string | null): string[] {
    return model ? this.snap.providers[provider].profiles.map((p) => p.name).filter((name) => this.serves(provider, name, model) === false) : []
  }

  /**
   * The provider refused `info.account` the model (a Codex 400 `model_not_found` or
   * `model_not_in_accessible_catalog`): entitlement, not quota. Nothing is charged and no window is full; the
   * refusal is kept for the next picks. Answers the account the thread's request replays under: one known to serve
   * the model (it answered a request for it), with room, the best of them as a first spawn would pick; null when
   * none is known to, and the 400 goes through with its own words. The gateway moves no pinned thread on the answer.
   */
  pickServing(info: LimitInfo): string | null {
    const provider = PROVIDER_OF[info.serviceId]
    if (!provider) return null
    this.noteServed(info.serviceId, info.account, info.model, false)
    const model = info.model ?? null
    const snap = this.snap.providers[provider]
    const able = snap.profiles.filter((p) => !info.tried.includes(p.name) && this.serves(provider, p.name, model) === true)
    if (!able.length) return null
    const { route } = chooseAccount({
      pin: null,
      current: null,
      model,
      provider,
      snapshot: { ...this.snap, providers: { ...this.snap.providers, [provider]: { ...snap, profiles: able } } },
      load: this.deps.load(provider),
      out: this.outFor(provider),
      headroom: this.headroomFor(provider, model),
      now: this.deps.now()
    })
    // A candidate with no room is no place to send it: its limit would stop the thread where the refusal's own words would not.
    return route && route.account !== info.account && this.hasRoom(provider, model, route.account) ? route.account : null
  }

  /** The plan an account is on, as its last usage read named it. */
  planOf(provider: AccountProvider, account: string | null): string | null {
    return (account && this.snap.providers[provider]?.reports.find((r) => r.profileName === account)?.plan?.name) || null
  }

  /**
   * The gateway's 429 handler asks for the next account, confirmed by a
   * forced poll. For a thread (`info.thread`) that is one with room in the
   * refused model's windows, soonest reset of the model's own window first.
   * For the pin (unscoped terminal traffic) the same, on the weekly clock.
   * Either way the live load counts, so a failover lands on the emptiest
   * account with room. Null passes the 429 through.
   */
  async pickNext(info: LimitInfo): Promise<string | null> {
    const provider = PROVIDER_OF[info.serviceId]
    if (!provider) return null
    // A host resume holds the account it vouched for (`holdRoute`): the gateway's pick for that thread is that account
    // while it has room. Once the held account is the one refused, or has no room, the hold is over and the pick is the
    // usual one, confirmed by its forced poll: the refusal is itself a fresh read, so the account checked is still the
    // account charged, and the turn moves on instead of stopping.
    const held = this.heldOpen(info.serviceId, info.thread, info.model ?? null)
    if (held && held !== info.account) return held
    if (held) this.holdRoute(info.thread!, null)
    const snap = (await this.list()).providers[provider]
    const now = this.deps.now()
    const out = this.outFor(provider)
    const headroom = this.headroomFor(provider, info.model ?? null)
    const tiers = tiersFor(info.serviceId, info.model)
    // A limit never moves a thread onto an account the provider refused its model.
    const unserved = this.unservedFor(provider, info.model ?? null)
    const usable = (name: string): boolean => !unserved.includes(name) && eligible(name, { serviceId: info.serviceId, out, reports: snap.reports, headroom, tiers, now })
    const excluded = snap.profiles.filter((p) => !usable(p.name)).map((p) => p.name)
    return pickNext({
      serviceId: info.serviceId,
      model: info.model,
      scoped: info.thread !== undefined,
      window: info.limit.window,
      profiles: snap.profiles.filter((p) => usable(p.name)),
      reports: planReports(info.serviceId, snap.reports),
      tried: [...new Set([...info.tried, ...out, ...excluded])],
      load: this.deps.load(provider),
      poll: (name) => this.deps.usageOf(info.serviceId, name).then((r) => planReport(info.serviceId, r), () => null),
      now
    })
  }

  /**
   * A thread's error named a usage limit the gateway did not replay (no
   * candidate at the time, or the limit came back as text): charge the
   * thread's account, and pick the next account with room for its model.
   * Only that thread moves; the gateway's own pick on its next request
   * reads the same cache and lands on the same account. Null leaves the
   * thread's Continue button alone.
   */
  /** A harness that sees its own account's windows (Muse's `usage/changed`):
   *  filed behind the service's poll, then the snapshot follows. */
  observeUsage(provider: AccountProvider, account: string, windows: UsageWindow[]): void {
    this.deps.observeWindows(SERVICE_OF[provider], account, windows)
    this.deps.markStale(SERVICE_OF[provider], account)
    void this.rebuild(true, provider)
  }

  /** A real provider sample, including regular polls; cached fallbacks never reach this path. `resetUnread`: the
   *  sample says the window is full now and nothing new about its reset (usageSamples.ts `observingLimit`). */
  observeFreshWindow(service: ServiceId, account: string, window: UsageWindow, opts: { resetUnread?: boolean } = {}): void {
    this.deps.headroom()?.observeUsage?.(service, account, window, opts)
    this.nudge()
  }

  /** A whole fresh poll answer: a label it no longer lists is retired across hosts. On a probed provider it is also
   *  the account's own probe answering 200: a 401's mark lifts. */
  observeFreshAnswer(service: ServiceId, account: string, labels: string[]): void {
    this.deps.headroom()?.observeAnswer?.(service, account, labels)
    const provider = PROVIDER_OF[service]
    if (provider && PROBED.has(provider) && this.out.get(provider)?.delete(account)) console.log(`[accounts] ${provider}: ${account} answered its usage read; back in routing`)
    this.nudge()
  }

  /** Whether this account itself can spend on the model now. */
  hasRoom(provider: AccountProvider, model: string | null, account: string | null): boolean {
    if (!account) return false
    const snap = this.snap.providers[provider]
    return snap.profiles.some(p => p.name === account) && eligible(account, {
      serviceId: SERVICE_OF[provider], out: this.outFor(provider), reports: snap.reports,
      headroom: this.headroomFor(provider, model), tiers: tiersFor(SERVICE_OF[provider], model), now: this.deps.now()
    })
  }

  /**
   * Room the host can vouch for (docs/agents/provider-traffic.md "Threads resume by themselves"): whether the
   * account a stopped thread's next turn will spend from has room for its model, by a read from the provider made
   * after `since` (the stop) and after the reset of each full window that only the clock has lifted. The account is
   * the one the turn will spend from: through the gateway the expected pick (a pin that is out spends elsewhere);
   * for a harness with no gateway (Muse) the route's own, so a pin waits for its own account (`routeFor`).
   * True: vouched. False: by the picture the account has no room. Null: the picture says room and nothing read
   * since vouches for it (an old report, a failed, empty or throttled poll, a window whose reset only the clock
   * passed, no report at all), or the host knows no account. A service nobody can poll (Muse) is vouched by the
   * passing of the reset its own refusal named. Unknown waits; with `ask`, a read of that account is
   * asked for (that one account polled, which keeps to its own Retry-After, then a rebuild), at most once per
   * `READ_ASK_MS` per account whatever number of stops wait on it, and so is one of a full window with no reset.
   */
  roomRead(
    meta: SessionMeta,
    pin: ResolvedPin | null,
    since: number,
    /** `failed`: the limit that stopped the thread; its window (credits for a quota stop) needs a read too, whatever the model's tiers. */
    opts: { ask?: boolean; sticky?: boolean; failed?: { window?: Limit['window']; quota?: boolean } } = {}
  ): boolean | null {
    return this.readRoom(meta, pin, since, opts).room
  }

  /**
   * What each model has room for now, and which accounts are out of routing: one read of the picture the picks
   * use, with no poll (a thread or its parent asks this before it chooses a model; `list_limits`). `room` is the
   * spawn's own rule (`eligible`) over every account; a provider with no account on this computer is left out.
   */
  limitsNow(): { models: ModelRoom[]; out: AccountOut[] } {
    const models: ModelRoom[] = []
    const out: AccountOut[] = []
    for (const [provider, ids] of modelsBySpender()) {
      const snap = this.snap.providers[provider]
      if (!snap?.profiles.length) continue
      for (const model of ids) {
        const room = this.roomElsewhere(provider, model, null) === true
        models.push({ provider, model, room, opensAt: room ? null : this.opensAt(provider, model) })
      }
      const names = new Set(snap.profiles.map((p) => p.name))
      for (const name of this.outFor(provider)) {
        if (!names.has(name)) continue
        const mark = this.broken.get(provider)?.get(name)
        const setup = !!mark && this.isBroken(provider, name)
        const held = (this.deps.held?.(provider) ?? []).includes(name)
        out.push({ provider, account: name, why: setup ? 'setup' : held ? 'held' : 'sign-in', until: setup ? mark.at + BROKEN_RETRY_MS : null })
      }
    }
    return { models, out }
  }

  /**
   * Routing's own verdict on each account, for the snapshot (`ProviderAccounts.routing`): out of routing whole, or
   * the catalog's models it has no room for now, by the rule a spawn and a failover use (`eligible`). A window
   * that draws usage says a model is limited by this and not by its own reading of the bars, so the two agree.
   */
  private withVerdicts(snap: AccountsSnapshot): AccountsSnapshot {
    const now = this.deps.now()
    const by = modelsBySpender()
    const providers = { ...snap.providers }
    for (const provider of ACCOUNT_PROVIDERS) {
      const view = snap.providers[provider]
      if (!view?.profiles.length) continue
      const out = this.outFor(provider)
      const serviceId = SERVICE_OF[provider]
      const closed: NonNullable<ProviderAccounts['routing']>['closed'] = {}
      const models = by.get(provider) ?? []
      const rooms = models.map((model) => ({ model, headroom: this.headroomFor(provider, model), tiers: tiersFor(serviceId, model), unserved: this.unservedFor(provider, model) }))
      for (const { name } of view.profiles) {
        if (out.includes(name)) {
          closed[name] = { out: true }
          continue
        }
        const shut = rooms.filter((r) => r.unserved.includes(name) || !eligible(name, { serviceId, out, reports: view.reports, headroom: r.headroom, tiers: r.tiers, now })).map((r) => r.model)
        if (shut.length) closed[name] = { models: shut }
      }
      providers[provider] = { ...view, routing: { models, closed } }
    }
    return { ...snap, providers }
  }

  /** The account a host resume should put the thread on: the one `roomRead` vouched for (the best pick when the host
   *  can vouch for it, else a lower one read since the stop); null when it vouches for none. */
  vouchedAccount(meta: SessionMeta, pin: ResolvedPin | null, since: number, opts: { failed?: { window?: Limit['window']; quota?: boolean }; avoid?: string[] } = {}): HeldRoute | null {
    const read = this.readRoom(meta, pin, since, opts)
    const provider = pickedProviderOf(meta.provider, meta.model)
    return read.room === true && read.account && provider ? { account: read.account, serviceId: SERVICE_OF[provider] } : null
  }

  /** Whether nothing will ever vouch for the room of this Muse stop: no poll reaches Muse, so an account has a way back
   *  only through a known reset, room now, or a session of its own running to report it (`live`: threads up on it).
   *  A pin is its one account; an unpinned thread may go on any account, so it is unknowable only when none has a way. */
  roomUnknowable(meta: SessionMeta, pin: ResolvedPin | null, live: (account: string) => number, failed?: { window?: Limit['window']; quota?: boolean }): boolean {
    const provider = pickedProviderOf(meta.provider, meta.model)
    if (!provider) return false
    // A credit stop: no usage endpoint reports a balance, so only an explicit read of one could vouch for it. With none
    // on file for any account the thread could use, nothing will.
    if (failed?.quota) {
      const store = this.deps.headroom()
      const names = this.snap.providers[provider]?.profiles.map((p) => p.name) ?? []
      return !names.some((name) => (store?.readOf?.(SERVICE_OF[provider], name, 'Credits') ?? 0) > 0)
    }
    if (!NEVER_POLLED.has(SERVICE_OF[provider])) return false
    const snap = this.snap.providers[provider]
    const serviceId = SERVICE_OF[provider]
    const model = meta.model ?? null
    const now = this.deps.now()
    const tiers = tiersFor(serviceId, model)
    const noWay = (account: string): boolean => {
      if (live(account) > 0) return false
      if (eligible(account, { serviceId, out: this.outFor(provider), reports: snap.reports, headroom: this.headroomFor(provider, model), tiers, now })) return false
      const report = snap.reports.find((r) => r.profileName === account)
      return tiers.some((label) => {
        const w = liveWindow(report, label, now)
        return !!w && w.usedPercent >= 100 && w.resetsAt === undefined
      })
    }
    if (pin) {
      const account = this.routeFor(meta, pin, { fresh: false }).current ?? meta.account ?? null
      return !!account && noWay(account)
    }
    return snap.profiles.length > 0 && snap.profiles.every((p) => noWay(p.name))
  }

  private readRoom(
    meta: SessionMeta,
    pin: ResolvedPin | null,
    since: number,
    /** `avoid`: accounts a try of this stop already failed to start on; the next try takes another. */
    opts: { ask?: boolean; sticky?: boolean; failed?: { window?: Limit['window']; quota?: boolean }; avoid?: string[] }
  ): { room: boolean | null; account: string | null } {
    const provider = pickedProviderOf(meta.provider, meta.model)
    const snap = provider ? this.snap.providers[provider] : null
    if (!provider || !snap?.profiles.length) return { room: null, account: null }
    // The account the turn spends from (`routeFor`'s current: for Muse, the route's own); with none that has room,
    // the thread's own, whose read is the one that can change that.
    // `sticky`: the route a turn starting now takes (the row's account while it has room), not the best fresh pick.
    // Through the gateway a pin is no different: the account vouched for is held, and the gateway sends every request
    // of the turn to it (`substitute`), the pin's open or not.
    const avoid = opts.avoid ?? []
    const picked = this.routeFor(meta, pin, { fresh: !opts.sticky, ...(avoid.length ? { avoid } : {}) }).current ?? meta.account ?? null
    // With accounts to avoid and nothing else picked, there is no next account: the stop waits.
    const account = picked && avoid.includes(picked) ? null : picked
    const serviceId = SERVICE_OF[provider]
    const model = meta.model ?? null
    const now = this.deps.now()
    const tiers = tiersFor(serviceId, model)
    const reportOf = (name: string): UsageReport | undefined => snap.reports.find((r) => r.profileName === name)
    // A full window with no reset on file waits for a read, never for a clock: ask for one.
    const fullForGood = (name: string): boolean => tiers.some((label) => { const w = liveWindow(reportOf(name), label, now); return !!w && w.usedPercent >= 100 && w.resetsAt === undefined })
    if (!account) {
      if (opts.ask) for (const p of snap.profiles) if (fullForGood(p.name)) this.askRead(serviceId, p.name)
      return { room: false, account: null }
    }
    const usable = (name: string): boolean => !avoid.includes(name) && eligible(name, { serviceId, out: this.outFor(provider), reports: snap.reports, headroom: this.headroomFor(provider, model), tiers, now })
    if (!usable(account)) {
      if (opts.ask && fullForGood(account)) this.askRead(serviceId, account)
      return { room: false, account }
    }
    const store = this.deps.headroom()
    // Every window the turn needs, and the very one that stopped it: a credit stop (a Meta key has no tiers at all)
    // needs a read of the balance, and a balance the host cannot read leaves the room unknown.
    const failedLabel = opts.failed?.quota ? 'Credits' : opts.failed?.window ? limitLabel(serviceId, opts.failed.window) : null
    const needed = failedLabel && !tiers.includes(failedLabel) ? [...tiers, failedLabel] : tiers
    const vouches = (name: string): boolean => {
      const report = reportOf(name)
      // A window the picture holds full whose reset has passed: only a read after that reset says it refilled.
      const liftedAt = (label: string): number => {
        const w = report?.windows.find((x) => x.label === label)
        return w && w.usedPercent >= 100 && w.resetsAt !== undefined && w.resetsAt <= now ? w.resetsAt : 0
      }
      if (store?.readOf && needed.every((label) => store.readOf!(serviceId, name, label) >= Math.max(since, liftedAt(label)))) return true
      // Nobody can ask Muse, and a stop on its one login leaves no session running to report: the reset its own
      // refusal named, once passed, is all the word there will be. A wrong guess costs one try, and the next refusal
      // files the window again with its new reset.
      return NEVER_POLLED.has(serviceId) && tiers.some((label) => liftedAt(label) >= since)
    }
    if (vouches(account)) return { room: true, account }
    // The best pick is unread since the stop, but a lower one with room was read since: the resume takes that one
    // (`vouchedAccount`). Never for the route a turn now takes, nor past a Muse pin, which opens its own account.
    if (!opts.sticky && !(provider === 'muse' && pin)) {
      const other = snap.profiles.find((p) => p.name !== account && usable(p.name) && vouches(p.name))
      if (other) return { room: true, account: other.name }
    }
    if (opts.ask) this.askRead(serviceId, account)
    return { room: null, account }
  }

  /** One read of the account, shared by every stop that waits on it, at most once per `READ_ASK_MS`. */
  private askRead(serviceId: ServiceId, name: string): void {
    // On a standby (Aliax owns the gateway) a read is forwarded as the whole service's sweep, whatever account asks:
    // one ask per service, never one per waiting account.
    const key = this.deps.owner() === 'aliax' ? `${serviceId}:*` : `${serviceId}:${name}`
    const now = this.deps.now()
    if (now - (this.readAsked.get(key) ?? -Infinity) < READ_ASK_MS) return
    this.readAsked.set(key, now)
    // That one account, not the sweep: one account's 429 cuts a sweep off and serves the rest their cache. Its own
    // countdown still holds (aliax-core never knocks during a Retry-After). Then the picture takes it.
    void this.deps
      .usageOf(serviceId, name)
      .catch(() => null)
      .then(() => this.rebuild(false))
  }

  /** The provider refused the account until `resetsAt` (Muse's quota stop): charge the window so the picks leave it out. */
  observeQuota(provider: AccountProvider, account: string, window: Limit['window'], resetsAt: number): void {
    const limit: Limit = { window, ...(resetsAt ? { resetsAt } : {}) }
    observingLimit(limit, () => (provider === 'antigravity' ? this.deps.agyCharge(account, limit) : this.deps.observeLimit(SERVICE_OF[provider], account, limit)))
    void this.rebuild(true, provider)
  }

  /**
   * Whether any account but `account` could take the model's next turn now,
   * by the cached picture and the spawn's own rule (`eligible`: not out,
   * room in the model's windows, no cooldown). Null while the snapshot knows
   * no account for the provider. The failure card leads with Route
   * automatically only when this is not false.
   */
  roomElsewhere(provider: AccountProvider, model: string | null, account: string | null): boolean | null {
    const snap = this.snap.providers[provider]
    if (!snap?.profiles.length) return null
    const serviceId = SERVICE_OF[provider]
    const out = this.outFor(provider)
    const headroom = this.headroomFor(provider, model)
    const tiers = tiersFor(serviceId, model)
    const now = this.deps.now()
    // An account the provider refused this model is no room for it.
    const unserved = this.unservedFor(provider, model)
    return snap.profiles.some((p) => p.name !== account && !unserved.includes(p.name) && eligible(p.name, { serviceId, out, reports: snap.reports, headroom, tiers, now }))
  }

  /**
   * The window that keeps the model off this account now, by the cached picture: the first of the model's windows
   * that is full and not yet reset, as a 429 on it would classify. Null with room, with no picture, or for a dead
   * sign-in (which is no window). A Codex stop reads its true window by this where only the harness's words named
   * one (sessions.ts `limitNow`).
   */
  spentWindow(provider: AccountProvider, model: string | null, account: string | null): Limit['window'] | null {
    const report = account ? this.snap.providers[provider]?.reports.find((r) => r.profileName === account) : undefined
    if (!report || report.expired) return null
    const serviceId = SERVICE_OF[provider]
    return blockedWindow(serviceId, planReport(serviceId, report), tiersFor(serviceId, model), this.deps.now())?.window ?? null
  }

  /** When the account's cooldown for the model lifts, by the gateway's picture; null when it is not in one. */
  capLiftsAt(provider: AccountProvider, model: string | null, account: string | null): number | null {
    if (!account) return null
    const until = this.headroomFor(provider, model)?.[account]?.throttledUntil ?? 0
    return until > this.deps.now() ? until : null
  }

  /**
   * When the model is out on every account: the soonest moment one has room
   * again (the end of its spent window, or of its cooldown, whichever is
   * later), by the cached picture. Null when an account has room now, or
   * when no account's end is known. "Fable is out until 3:10 PM".
   */
  opensAt(provider: AccountProvider, model: string | null): number | null {
    return this.opensRead(provider, model)?.at ?? null
  }

  /**
   * `opensAt` with how old it is: `asOf` is when a host last read the full
   * windows behind the time from the provider, each reset with its own read
   * (the oldest of them; null when one has no dated read). A time the
   * gateway's own cooldown alone sets is exact and never old: its `asOf` is
   * the time itself, which stays put from read to read. A reader says
   * "about" for an old or undated read (src/shared/limitStrip.ts).
   */
  opensRead(provider: AccountProvider, model: string | null): { at: number; asOf: number | null } | null {
    const snap = this.snap.providers[provider]
    if (!snap?.profiles.length) return null
    const serviceId = SERVICE_OF[provider]
    const out = this.outFor(provider)
    const headroom = this.headroomFor(provider, model)
    const store = this.deps.headroom()
    const tiers = tiersFor(serviceId, model)
    const now = this.deps.now()
    let soonest: { at: number; asOf: number | null } | null = null
    for (const p of snap.profiles) {
      if (out.includes(p.name)) continue
      const report = snap.reports.find((r) => r.profileName === p.name)
      // Every window the model needs must be back: the latest of the full ones, and of the cooldown.
      let at = headroom?.[p.name]?.throttledUntil ?? 0
      let known = !report?.expired
      let asOf: number | null = Infinity
      // A Claude account's spent extra-usage balance never keeps it out (accountRouting.ts `planReport`).
      for (const label of serviceId === 'claude-code' ? tiers : [...tiers, 'Credits']) {
        const w = liveWindow(report, label, now)
        if (!w || w.usedPercent < 100) continue
        // A full window with no reset on file (credits, a report with no clock) has no known end.
        if (w.resetsAt === undefined) known = false
        else {
          at = Math.max(at, w.resetsAt)
          const read = store?.readAt?.(serviceId, p.name, label, w.resetsAt) ?? null
          asOf = asOf === null || read === null ? null : Math.min(asOf, read)
        }
      }
      if (!known) continue
      if (at <= now) return null
      if (soonest === null || at < soonest.at) soonest = { at, asOf: asOf === Infinity ? at : asOf }
    }
    return soonest
  }

  failover(
    sessionId: string,
    info: { provider: AccountProvider; model: string | null; window: Limit['window']; account: string | null }
  ): Promise<Switched | null> {
    const inflight = this.failovers.get(sessionId)
    if (inflight) return inflight
    const run = this.runFailover(sessionId, info).finally(() => {
      this.failovers.delete(sessionId)
    })
    this.failovers.set(sessionId, run)
    return run
  }

  private async runFailover(
    sessionId: string,
    info: { provider: AccountProvider; model: string | null; window: Limit['window']; account: string | null }
  ): Promise<Switched | null> {
    if (info.window === 'transient') return null
    const id = SERVICE_OF[info.provider]
    // An unscoped thread (an owner too old for scoped routes) spent from the pin.
    const from = info.account ?? this.deps.pinned(id)
    if (!from) return null
    const limit: Limit = { window: info.window }
    observingLimit(limit, () => this.deps.observeLimit(id, from, limit))
    const to = await this.pickNext({
      service: info.provider,
      serviceId: id,
      model: info.model,
      limit: { window: info.window },
      tried: [from],
      account: from,
      thread: sessionId
    })
    return to ? { from, to } : null
  }

  async list(): Promise<AccountsSnapshot> {
    if (!this.built) await (this.first ??= this.rebuild(false).finally(() => (this.first = null)))
    return this.snap
  }

  /** A window's ask (`accounts.list`): the picture, or until the first build lands the one the last launch kept
   *  (launchFacts.ts), the build going on behind it and pushed when it lands. Routing never reads the kept one. */
  async answer(): Promise<AccountsSnapshot> {
    if (this.built) return this.snap
    const kept = this.keptSnapshot()
    if (!kept) return this.list()
    if (!this.poll) afterLaunch(() => void this.list().catch(() => {}), PAST_FIRST_SECOND_MS)
    return wholeSnapshot(kept)
  }

  private keptSnapshot(): AccountsSnapshot | null {
    if (this.kept === undefined) this.kept = readLaunchFact<AccountsSnapshot>(KEPT_SNAPSHOT, KEPT_VERSION)
    return this.kept
  }

  /** Rebuild immediately after a profile is added or removed. */
  rebuildNow(): Promise<void> {
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = null
    return this.rebuild(false)
  }

  /** Route a profile just added or removed (a sync push, a given computer) now: the profiles read from the vault,
   *  each kept profile with the usage it had, and no usage ask, so the push is answered without waiting on a poll or
   *  a forced refresh in flight. An ordinary rebuild follows at once (`nudge`) and reads the usage, the new
   *  profile's included; a build that started before lands after this one only to be dropped. */
  async routeNow(): Promise<void> {
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = null
    const seq = ++this.buildSeq
    this.land(seq, await this.build(false, undefined, true))
    this.nudge()
  }

  /** The user's Refresh: force a poll (forwarded to the owner when standby). */
  async refresh(provider: AccountProvider): Promise<AccountsSnapshot> {
    await this.rebuild(true, provider)
    const note = this.snap.providers[provider].note
    if (note?.startsWith('usage unavailable (')) throw new Error(note)
    return this.snap
  }

  /** Rebuilds run one at a time; a forced one only forces its provider. */
  private rebuild(force: boolean, only?: AccountProvider): Promise<void> {
    const run = this.chain.then(() => {
      const seq = ++this.buildSeq
      return this.build(force, only).then((snap) => this.land(seq, snap))
    })
    this.chain = run.catch(() => {})
    return run
  }

  private land(seq: number, snap: AccountsSnapshot): void {
    if (seq < this.landedSeq) {
      // Read before a newer build landed (a profile added while this one waited on usage): the newer stands.
      this.nudge()
      return
    }
    this.landedSeq = seq
    // The marks are in `outFor`, which reads the picture's own dead sign-ins: the verdicts are stamped on the new one.
    this.snap = snap
    snap = this.snap = this.withVerdicts(snap)
    this.built = true
    this.armReset()
    // A mark that waits on its account's own read asks for it again (`askRead` spaces the asks).
    for (const provider of PROBED) for (const [name] of this.out.get(provider) ?? []) if (this.isOut(provider, name)) this.askRead(SERVICE_OF[provider], name)
    // Every routed answer nudges a rebuild; only a changed picture is news.
    // Rates and last-seen times alone are news once a minute.
    const digest = snapshotDigest(snap, false)
    if (digest !== this.digest) this.tell(snap, digest)
    else if (snapshotDigest(snap) !== this.rateDigest && !this.rateTimer) {
      this.rateTimer = setTimeout(() => {
        this.rateTimer = null
        if (snapshotDigest(this.snap) !== this.rateDigest) this.tell(this.snap, snapshotDigest(this.snap, false))
      }, Math.max(0, this.ratesAt + RATE_REFRESH_MS - this.deps.now()))
      this.rateTimer.unref?.()
    }
    const pickable = this.pickableDigest(snap)
    if (pickable !== this.pickable) {
      // Which accounts moved, so the registry re-picks only their threads
      // (a window reset at the clock hour once re-picked every thread).
      const changed = pickableChange(this.pickable, pickable)
      this.pickable = pickable
      for (const l of this.pickableListeners) l(snap, changed)
    }
  }

  private tell(snap: AccountsSnapshot, digest: string): void {
    if (this.rateTimer) clearTimeout(this.rateTimer)
    this.rateTimer = null
    this.digest = digest
    this.rateDigest = snapshotDigest(snap)
    this.ratesAt = this.deps.now()
    writeLaunchFact(KEPT_SNAPSHOT, KEPT_VERSION, snap, KEPT_EVERY_MS)
    for (const l of this.listeners) l(snap)
  }

  private async build(force: boolean, only?: AccountProvider, keptUsage = false): Promise<AccountsSnapshot> {
    const d = this.deps
    const owner = d.owner()
    const providers = {} as Record<AccountProvider, ProviderAccounts>
    if (!d.vaultPresent() || d.locked()) {
      const reason = d.vaultPresent() ? (d.lockReason?.() ?? 'keychain') : null
      const vaultLock = reason && reason !== 'keychain' ? reason : undefined
      const note = reason === 'keychain' ? 'Aliax vault locked: allow temp-code in Keychain' : reason ? 'Vault locked on this computer' : undefined
      for (const p of ACCOUNT_PROVIDERS) {
        const live = await d.live(SERVICE_OF[p], force && (!only || only === p)).catch(() => null)
        // A fresh read of the live sign-in is evidence like any poll's: filed, so a stop on it can be vouched for.
        if (live?.fresh) {
          for (const w of live.report.windows) this.observeFreshWindow(SERVICE_OF[p], live.profile.name, w)
          this.observeFreshAnswer(SERVICE_OF[p], live.profile.name, live.report.windows.map((w) => w.label))
        }
        providers[p] = {
          pinned: live?.profile.name ?? null,
          profiles: live ? [live.profile] : [],
          reports: live ? (d.headroom()?.reconcileUsage?.(SERVICE_OF[p], [live.report]) ?? [live.report]) : [],
          owner,
          note
        }
      }
      return { updatedAt: Date.now(), providers, homes: d.homes(), peers: d.peers(), ...(vaultLock ? { vaultLock } : {}), ...this.givenLine() }
    }
    const services = await d.listServices().catch(() => [] as ServiceView[])
    for (const p of ACCOUNT_PROVIDERS) {
      const id = SERVICE_OF[p]
      const view = p === 'antigravity' ? { profiles: d.agyProfiles(), notice: undefined } : services.find((s) => s.id === id)
      const profiles = view?.profiles ?? []
      let reports: UsageReport[] = []
      let note: string | undefined
      if (keptUsage) {
        // The usage each profile had in the last picture; a new one has none until the next rebuild.
        const kept = new Set(profiles.map((x) => x.name))
        reports = (this.snap.providers[p]?.reports ?? []).filter((r) => kept.has(r.profileName))
        const was = this.snap.providers[p]?.note
        if (was?.startsWith('usage unavailable (')) note = was
      } else if (profiles.length > 0) {
        try {
          reports = await d.usage(id, force && (!only || only === p))
          // The vault keeps every host's Antigravity rows; this host's alone are on its books.
          if (p === 'antigravity') reports = reports.filter((r) => profiles.some((x) => x.name === r.profileName))
        } catch (e) {
          note = `usage unavailable (${(e as Error).message})`
        }
      }
      const headroom = d.headroom()
      reports = headroom?.reconcileUsage?.(id, reports) ?? reports
      providers[p] = {
        pinned: d.pinned(id) ?? profiles.find((x) => x.active)?.name ?? null,
        profiles,
        reports,
        owner,
        note: note ?? view?.notice,
        ...(p === 'claude' ? { mint: this.mint?.() ?? undefined } : {}),
        ...(headroom && profiles.length ? { headroom: headroom.summary(id, profiles.map((x) => x.name), d.now()) } : {})
      }
    }
    return { updatedAt: Date.now(), providers, homes: d.homes(), peers: d.peers(), ...this.givenLine() }
  }

  private givenLine(): Pick<AccountsSnapshot, 'given'> {
    const given = this.deps.given?.()
    return given ? { given } : {}
  }
}
