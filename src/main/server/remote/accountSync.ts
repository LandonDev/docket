import { randomBytes } from 'node:crypto'
import { accounts as coreAccounts, adapter, pinProfile, vault, withLock, type Hooks, type ServiceId } from 'aliax-core'
import type { SaveOrigin } from 'aliax-core/config'
import { liveKeychain } from 'aliax-core/adapters/claude'
import {
  accessExpiry,
  applyTransfer,
  isProvisional,
  beginHandoff,
  claimHandoff,
  clearReleased,
  confirmHandoff,
  exportAccount,
  hasRefresh,
  markSynced,
  ownsProfile,
  refreshFingerprint,
  stripRefresh,
  type ApplyOutcome,
  type Handoff,
  type Transfer,
  type TransferProfile
} from 'aliax-core/sync'
import { ACCOUNT_PROVIDERS, PROVIDER_OF, SERVICE_OF, type AccountProvider, type AccountRemoval, type ListedAccount } from '@shared/accounts'
import type { ServerPush } from '@shared/contract'
import { legStatus, type SyncStatus } from '@shared/syncStatus'
import type { PeerLink, Peers } from './peers'
import { SyncLedger } from './syncLedger'
import type { HeadroomSnapshot, HeadroomStore } from '../headroom'
import { admit, type ReceivePath } from '../devices/admission'
import type { Grant } from '@shared/devices/envelope'

/**
 * Accounts shared between this host and the ones it holds admin keys for
 * (thread V), on top of aliax-core's ownership rules (sync.ts):
 *  - as a host, it answers `accounts.push` (a handoff, saved provisionally
 *    until the sender says it stripped its copy, or an access-only copy from
 *    an owner) and `accounts.pull` (every account this host owns or holds
 *    statically, access-only; with `takeOver`, the full grant for the
 *    caller, held out under the profile's lock until the caller confirms it
 *    saved it, `accounts.confirm`, after which this host keeps an
 *    access-only copy; no word in time and this host keeps the grant). A
 *    socket that pulled gets every later rotation as an `account` push, so
 *    another host's main process stays current without asking; renderers
 *    never pull and never see a credential.
 *  - as a client of its peers (remote/peers.ts), it syncs on connect, on
 *    every local vault write, and on request: it pulls what the peer
 *    shares, settles what is half done (a grant the peer handed it that it
 *    has not confirmed, a grant it handed the peer that it has not told it
 *    about), then pushes what it owns, handing a grant off outright when
 *    the peer is its provider's home and the grant is not the one the CLI
 *    on this machine is signed in with (that one the CLI keeps refreshing;
 *    a fresh sign-in mints a grant for the box instead). A handoff strips
 *    this side only on an answer that echoes the fingerprint of the
 *    refresh token it sent, and the peer makes itself the owner on
 *    `accounts.released`.
 *  - what a peer sends unasked (an `account` push) or in answer to a pull
 *    lands only for an account already on file here: a host accepts account
 *    state only for accounts it paired or owns.
 *  - a consumer copy near its end asks its owner (aliax-core's askOwner)
 *    over the owner's link; an owner out of reach means the copy runs out
 *    and the Accounts page says so.
 *  - removals follow the owner (deleteProfile, prune). Every pull answer
 *    carries the sender's whole file (`listed`) and its tombstones, and a
 *    deletion is also pushed at once (`accounts.removed` over the links,
 *    the `accounts-removed` push to sockets that pulled). The tombstone
 *    rule: a host that deletes a profile it refreshes or a static token
 *    keeps a tombstone (service, account id, when) in its settings for
 *    TOMBSTONE_TTL_MS, dropped the moment a profile of that account is
 *    saved here again. A peer's push of the static token it still held when
 *    the removal was made is no such save (`lateCopy`): refused as stale. A peer deletes an access-only copy whose owner is
 *    the sender when the sender's list no longer has the account: the
 *    owner's file is the whole truth about what it refreshes. A static
 *    one-year token (no owner, every host holds one) is deleted only when
 *    a tombstone names it: absence from one host's list proves nothing,
 *    since that host may simply not have received it yet. Never deleted on
 *    a peer's word: a profile this host refreshes, the one its CLI is
 *    signed in with (Claude's Keychain item or credentials file, Codex's
 *    auth.json), or a provisional copy (a handoff in flight). Each deletion
 *    rebuilds the accounts snapshot at once (`refreshNow`), so the gateway
 *    and the routing stop naming the account before the next turn.
 *  - an add-on grant (service `addon`, one profile per add-on) goes only to
 *    the host that holds the add-on's row as its scope's home (`addonHome`:
 *    the box for a shared scope), never to a link of no such row, so a grant
 *    of a workspace only this host has never leaves it; to the home an OAuth
 *    grant this host refreshes goes as a handoff, anything else as a copy. A
 *    peer's add-on transfer lands as from an admin when this host has the
 *    add-on's row (`addonKnown`): the synced registry is what vouches for it.
 *    A pull and a broadcast carry a grant only to a host its row's scope is
 *    shared with (`mayReceive`, `addonShared`): every host for a global row,
 *    none for a workspace only this host has.
 */

const SERVICES: ServiceId[] = ['claude-code', 'codex', 'cursor', 'meta', 'muse-code', 'addon']
/** Settings row per provider: the environment new sign-ins are handed to. */
export const HOME_PREFIX = 'accounts.home.'
const PUSH_DEBOUNCE_MS = 1_000
/** How often each host pushes its headroom picture to its peers; a 429 pushes at once (debounced). */
export const HEADROOM_PUSH_MS = 30_000
const HEADROOM_DEBOUNCE_MS = 1_000
/** How long a grant handed out on a pull waits for the taker's confirm before this host keeps it. */
export const RELEASE_TIMEOUT_MS = 30_000
/** Settings row holding this host's tombstones (AccountRemoval[]). */
export const TOMBSTONES_KEY = 'accounts.tombstones'
/** Withdrawals of accounts another host refreshes, owed until it answers (F12). */
const WITHDRAWALS_KEY = 'accounts.withdrawals'
/**
 * Every handoff has an id, and its release or confirm names it with the
 * grant's refresh fingerprint; anything else is refused as stale
 * (pc-setup.md, M2). Each side keeps its half in a settings row by
 * `service:accountId` until the exchange ends, so a restart settles it:
 * the receiver's `accounts.handoff.` (a grant held provisionally, waiting
 * for the release), the sender's `accounts.released.` (stripped here, the
 * receiver not yet told) and a taker's `accounts.taking.` (a takeover
 * landed here, its confirm not yet answered).
 */
const HANDOFF_KEYS = { held: 'accounts.handoff.', released: 'accounts.released.', taking: 'accounts.taking.' } as const
type HandoffSide = keyof typeof HANDOFF_KEYS
interface HandoffRecord {
  id: string
  peer: string
  fingerprint: string
}
const newHandoffId = (): string => randomBytes(12).toString('base64url')
/** Each peer's last round (syncLedger.ts), kept across restarts: the owner's accounts' sync record. */
export const ACCOUNTS_STATUS_KEY = 'accounts.sync.status'
/** How long a tombstone is kept and sent. */
export const TOMBSTONE_TTL_MS = 30 * 86_400_000

export interface AccountSyncDeps {
  environmentId: string
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  peers: Pick<Peers, 'get' | 'all'>
  /** The accounts snapshot changed under us: rebuild and push it. */
  nudge: () => void
  /** A profile was added or removed: rebuild the routing snapshot now. Falls back to nudge. */
  refreshNow?: () => Promise<void> | void
  /** The gateway's rate-limit picture (headroom.ts); shared with every peer so both hosts route from the same one. */
  headroom?: Pick<HeadroomStore, 'own' | 'merge'>
  /** Force this host's own usage sweep; never fans out recursively. */
  refreshUsage?: (provider: AccountProvider) => Promise<unknown>
  /** Test seam: the headroom push cadence. */
  headroomPushMs?: number
  log?: (line: string) => void
  now?: () => number
  /** Test seams for the live sign-in: who the CLI here is signed in as, when its credential lapses, and installing a blob as that sign-in. */
  liveAccountId?: (service: ServiceId) => Promise<string | null>
  liveExpiry?: (service: ServiceId) => Promise<number | null>
  activate?: (service: ServiceId, name: string, blob: string) => Promise<void>
  /** On a given computer, the grants its manifest admits (devices/given.ts admitted); undefined on the giver and the box. */
  admitted?: () => readonly Grant[] | undefined
  /** Whether a handoff must name its id: false only in the box's legacy stretch (devices/giver.ts), for a Mac one release behind. */
  handoffIdRequired?: () => boolean
  /** The vault's accounts changed here (a save of any origin, a delete, a home moved): the giver re-sends its manifests (devices/giverDevices.ts). */
  onVaultChanged?: () => void
  /** Proof seam (TEMP_CODE_E2E_OLD_WIRE, isolated only): speak the wire of a Mac one release behind, with no handoff ids. */
  omitHandoffIds?: boolean
  /**
   * On the box, what a given computer may be handed (devices/mailbox.ts
   * `admittedFor`, keyed by the puller's env id): undefined for a host that is
   * no given computer here; null for one that may hold nothing (stopped,
   * being removed, no manifest); else the grants of its newest verified
   * manifest. A pull answer, a rotation push and a removal push to it carry
   * only the access copies (owner: this host) and the accounts those name.
   */
  admittedFor?: (envId: string) => readonly Grant[] | null | undefined
  /**
   * On a given computer, whether a row is one the giver gave (devices/given.ts isGivenRow): it is never
   * pushed, handed off, made the CLI's live sign-in or deleted here; the giver's manifest is its whole truth.
   */
  givenRow?: (service: ServiceId, name: string) => boolean
  /** Test seam: the fingerprint of the grant the CLI here is signed in with (the adapter's liveFingerprint). */
  liveFingerprint?: (service: ServiceId) => Promise<string | null>
  /** Test seam: the release timeout. */
  releaseTimeoutMs?: number
  /**
   * The host that holds the add-on's row as its scope's home (AddonGrants.homeOf:
   * storeSync.homeFor of the row's workspace non-null → rulesSync.homeOf()); null
   * when this host holds it, the scope is not shared, or the row is unknown here.
   * An add-on grant goes only to that host.
   */
  addonHome?: (addonId: string) => string | null
  /**
   * Whether a host may hold the add-on's grant: the row's scope is shared
   * (index.ts: a global row, or a workspace linked to the other hosts' copies).
   * A workspace only this host has (a Work workspace above all, which is never
   * linked) is shared with none. Unset or false: the grant is not sent there by
   * a pull or a broadcast.
   */
  addonShared?: (addonId: string, host: string) => boolean
  /** Whether this host has the add-on's row: its grant may then arrive from a peer as from an admin. */
  addonKnown?: (addonId: string) => boolean
  /** A profile left the vault here (deleteProfile, prune): the add-on host drops its grant. */
  onRemoved?: (service: ServiceId, name: string) => void
  /** A grant handed here became this host's to refresh (claimHandoff): no save says so, so the add-on keeper hears it here. */
  onClaimed?: (service: ServiceId, name: string) => void
}

export interface PullAnswer {
  transfers: Transfer[]
  /** A takeover's handoff id, which its confirm must name. */
  handoffId?: string
  /** The sender's whole file for the services asked (absent from a host too old to send it). */
  listed?: ListedAccount[]
  /** The sender's tombstones (absent from a host too old to send them). */
  tombstones?: AccountRemoval[]
}

export type DeleteAnswer = { ok: true; removal: AccountRemoval } | { ok: false; error: string }
export interface HeadroomAnswer {
  /** The answering host's own picture; null when it keeps none (an older host). */
  snapshot: HeadroomSnapshot | null
}

export interface ConfirmParams {
  service: ServiceId
  accountId: string
  refreshFingerprint: string
  /** The takeover's handoff id (PullAnswer.handoffId); a confirm naming another is stale. */
  handoffId?: string
}

export type ConfirmAnswer = { ok: true } | { ok: false; reason: 'unknown-account' | 'not-released' | 'fingerprint' | 'stale' }
export type ReleasedAnswer = { ok: true } | { ok: false; reason: 'unknown-account' | 'not-held' | 'stale' }

type PendingRelease = { handoff: Handoff; to: string; name: string; timer: NodeJS.Timeout; id: string }

export class AccountSync {
  /** Sockets that pulled, each with the host it pulled as (accounts.pull's `from`). */
  private readonly subscribers = new Map<(push: ServerPush) => void, string | null>()
  /** When each peer last pulled everything, and so read this host's tombstones (`lateCopy`). In memory: after a restart a peer counts as not having heard until its next sync. */
  private readonly pulledAt = new Map<string, number>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly syncing = new Map<string, Promise<void>>()
  private readonly resyncs = new Set<string>()
  /** Grants handed out on a takeOver pull, by `service:accountId`, until the taker confirms or the timeout. */
  private readonly pending = new Map<string, PendingRelease>()
  private headroomTimer: NodeJS.Timeout | null = null
  private headroomSoon: NodeJS.Timeout | null = null
  private readonly ledger: SyncLedger

  constructor(private readonly deps: AccountSyncDeps) {
    this.ledger = new SyncLedger(deps.store, ACCOUNTS_STATUS_KEY, () => this.now())
    if (deps.headroom) {
      this.headroomTimer = setInterval(() => void this.pushHeadroom(), deps.headroomPushMs ?? HEADROOM_PUSH_MS)
      this.headroomTimer.unref()
    }
  }

  private get me(): string {
    return this.deps.environmentId
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[accounts-sync] ${l}`)))(line)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** The one admission check (devices/admission.ts) on a transfer arriving by `path`; a refusal is logged by service and name only. */
  private admits(t: Transfer, path: ReceivePath, from: string): boolean {
    const out = admit(t, { path, policy: path === 'push' ? 'admin' : this.policyFor(t), admitted: this.deps.admitted?.() }, vault.profiles(t.service))
    if (!out.ok) this.log(`${t.service} ${t.profile.name} ${path === 'export' ? 'to' : 'from'} ${from}: not admitted (${out.reason})`)
    return out.ok
  }

  private idRequired(): boolean {
    return this.deps.handoffIdRequired?.() ?? true
  }

  private handoffRecord(side: HandoffSide, service: ServiceId, accountId: string): HandoffRecord | null {
    const raw = this.deps.store.getSetting(`${HANDOFF_KEYS[side]}${service}:${accountId}`)
    if (!raw) return null
    try {
      const r = JSON.parse(raw) as HandoffRecord
      return typeof r.id === 'string' && typeof r.peer === 'string' && typeof r.fingerprint === 'string' ? r : null
    } catch {
      return null
    }
  }

  private setHandoffRecord(side: HandoffSide, service: ServiceId, accountId: string, record: HandoffRecord | null): void {
    this.deps.store.setSetting(`${HANDOFF_KEYS[side]}${service}:${accountId}`, record ? JSON.stringify(record) : null)
  }

  /** Per provider, the environment new sign-ins are handed to; absent means this machine. */
  homes(): Partial<Record<AccountProvider, string>> {
    const out: Partial<Record<AccountProvider, string>> = {}
    for (const p of ACCOUNT_PROVIDERS) {
      const v = this.deps.store.getSetting(`${HOME_PREFIX}${p}`)
      if (v && v !== this.me) out[p] = v
    }
    return out
  }

  /**
   * Move a provider's home. To another host: every grant this machine
   * holds for it (and is not the CLI's own) goes there on the next sync.
   * Back to this machine: every grant that host owns is taken back.
   */
  async setHome(provider: AccountProvider, environmentId: string | null): Promise<void> {
    const was = this.homes()[provider]
    const next = environmentId && environmentId !== this.me ? environmentId : null
    this.deps.store.setSetting(`${HOME_PREFIX}${provider}`, next)
    this.deps.nudge()
    this.deps.onVaultChanged?.()
    if (!next && was) {
      const service = SERVICE_OF[provider]
      for (const p of vault.profiles(service)) {
        if (p.owner !== was || p.static) continue
        // takeOver says what became of it; a grant left provisional settles on the sync below.
        await this.takeOver(service, p.name, was).catch((err) => this.log(`${service} ${p.name}: could not take over from ${was} (${(err as Error).message})`))
      }
    }
    await this.syncAll()
  }

  // ── this host, asked by another host's main process ────────────────────

  /** The row a transfer would land on, for the lock: the account's existing name, else the sender's. */
  private storedNameFor(service: ServiceId, profile: TransferProfile): string {
    const list = vault.profiles(service)
    const match = list.find((p) => p.accountId === profile.accountId) ?? (profile.email ? list.find((p) => p.email?.toLowerCase() === profile.email!.toLowerCase()) : undefined)
    return match?.name ?? profile.name
  }

  async handlePush(from: string, t: Transfer, handoffId?: string): Promise<ApplyOutcome> {
    // A handoff names its id, or it is refused: its release must name the same one.
    if (t.mode === 'handoff' && !handoffId && this.idRequired()) {
      this.log(`${t.service} ${t.profile.name}: handoff from ${from} refused (it names no handoff id)`)
      return { ok: false, reason: 'stale' }
    }
    if (!this.admits(t, 'push', from)) return { ok: false, reason: 'unknown-account' }
    if (this.lateCopy(from, t)) {
      this.log(`${t.service} ${t.profile.name}: static token from ${from} refused (removed here, and ${from} has not heard)`)
      return { ok: false, reason: 'stale' }
    }
    const land = () => {
      const before = PROVIDER_OF[t.service] ? vault.profiles(t.service) : null
      const out = applyTransfer(t, from)
      const added = before !== null && out.ok && out.saved && !before.some((p) => p.name === out.name)
      return { out, added }
    }
    // A handoff waits for any refresh in flight here (a copy asking its owner) before it lands.
    const { out, added } = t.mode === 'handoff' ? await withLock(t.service, this.storedNameFor(t.service, t.profile), async () => land()) : land()
    if (!out.ok) {
      this.log(`${t.service} ${t.profile.name}: ${t.mode} from ${from} refused (${out.reason})`)
      return out
    }
    if (t.mode === 'handoff' && handoffId && out.refreshFingerprint) {
      this.setHandoffRecord('held', t.service, t.profile.accountId, { id: handoffId, peer: from, fingerprint: out.refreshFingerprint })
    }
    if (out.saved) {
      this.forgetTombstone(t.service, t.profile.accountId)
      this.log(`${t.service} ${out.name}: ${t.profile.static ? 'static token' : t.mode} from ${from} landed${t.mode === 'handoff' ? ', waiting for its word' : ''}`)
      // A grant handed over becomes the live sign-in once the sender has stripped its copy (handleReleased).
      if (t.mode !== 'handoff') void this.activateIfNothingLive(t.service, out.name, t.profile.static)
    }
    // The vault's save hook fires before applyTransfer writes the profile row.
    if (added) await this.refreshNow()
    else this.deps.nudge()
    return out
  }

  /**
   * A peer's headroom picture (`accounts.headroom`): what its gateway saw of
   * each account. Merged under its id; the answer carries ours, so one
   * request a way keeps both hosts routing from the same picture. A new
   * throttle in it re-picks here as if our own gateway had seen it.
   */
  handleHeadroom(from: string, snapshot: HeadroomSnapshot | null | undefined): HeadroomAnswer {
    const store = this.deps.headroom
    if (!store) return { snapshot: null }
    if (store.merge(from, snapshot)) this.deps.nudge()
    return { snapshot: store.own() }
  }

  /** A 429 landed here: every peer hears of it within a second. */
  pushHeadroomSoon(): void {
    if (!this.deps.headroom || this.headroomSoon) return
    this.headroomSoon = setTimeout(() => {
      this.headroomSoon = null
      void this.pushHeadroom()
    }, HEADROOM_DEBOUNCE_MS)
    this.headroomSoon.unref()
  }

  /** Push this host's picture to every connected peer and take theirs from the answers. */
  async pushHeadroom(environmentId?: string): Promise<string[]> {
    const failures: string[] = []
    const store = this.deps.headroom
    if (!store) return failures
    const links = environmentId ? [this.deps.peers.get(environmentId)] : this.deps.peers.all()
    await Promise.all(
      links.map(async (link) => {
        if (!link?.connected) return
        try {
          const answer = await link.request<HeadroomAnswer>('accounts.headroom', { from: this.me, snapshot: store.own() })
          if (store.merge(link.id, answer?.snapshot)) this.deps.nudge()
        } catch (err) {
          failures.push(`${link.env.name}: ${(err as Error).message}`)
          this.log(`${link.env.name}: headroom not shared (${(err as Error).message})`)
        }
      })
    )
    return failures
  }

  /**
   * One manual refresh reaches every connected host over its existing admin link. Not over a device
   * key's (a given computer's link to its box): the box refuses `accounts.refreshLocal` to it, and the
   * copies it holds come from the box's own sweep.
   */
  async refreshUsage(provider: AccountProvider): Promise<void> {
    const failures: string[] = []
    await Promise.all([
      this.deps.refreshUsage?.(provider).catch(err => { failures.push(`This host: ${(err as Error).message}`) }),
      ...this.deps.peers.all().filter(link => link.connected && !link.env.caps?.includes('device')).map(async link => {
        try {
          await link.request('accounts.refreshLocal', { provider })
        } catch (err) {
          failures.push(`${link.env.name}: ${(err as Error).message}`)
        }
      })
    ])
    // The samples collected by each sweep travel both ways before refresh completes.
    failures.push(...await this.pushHeadroom())
    await this.deps.refreshNow?.()
    if (failures.length) throw new Error(failures.join('\n'))
  }

  async handlePull(from: string, params: { service?: ServiceId; name?: string; takeOver?: boolean }): Promise<PullAnswer> {
    const gate = this.deps.admittedFor?.(from)
    if (gate === null) return { transfers: [], listed: [], tombstones: [] }
    if (gate) return this.pullFor(from, gate, params)
    if (!params.service && !params.name) this.pulledAt.set(from, this.now())
    const transfers: Transfer[] = []
    let handoffId: string | undefined
    for (const service of params.service ? [params.service] : SERVICES) {
      for (const p of vault.profiles(service)) {
        if (params.name && p.name !== params.name) continue
        if (this.deps.givenRow?.(service, p.name)) continue
        try {
          if (params.takeOver && params.name) {
            if (p.static || !ownsProfile(p)) continue
            const out = await this.handOut(service, p.name, p.accountId, from)
            transfers.push(out.transfer)
            handoffId = out.id
            this.log(`${service} ${p.name}: handed out to ${from}, waiting for its word`)
          } else if ((p.static || ownsProfile(p)) && this.mayReceive(service, p.name, from)) {
            const t = exportAccount(service, p.name, 'access')
            if (this.admits(t, 'export', from)) transfers.push(t)
          }
        } catch (err) {
          this.log(`${service} ${p.name}: not shared (${(err as Error).message})`)
        }
      }
    }
    return { transfers, ...(handoffId ? { handoffId } : {}), listed: this.listed(params.service ? [params.service] : SERVICES), tombstones: this.tombstones() }
  }

  /** A given computer's pull (handlePull's gate): only the access copies its manifest admits from this host, and only those accounts listed. */
  private pullFor(from: string, grants: readonly Grant[], params: { service?: ServiceId; name?: string }): PullAnswer {
    const services = params.service ? [params.service] : SERVICES
    const transfers: Transfer[] = []
    for (const service of services) {
      for (const p of vault.profiles(service)) {
        if ((params.name && p.name !== params.name) || p.static || !ownsProfile(p) || !this.mayReceive(service, p.name, from)) continue
        try {
          const t = exportAccount(service, p.name, 'access')
          if (this.grantedAccess(grants, t) && this.admits(t, 'export', from)) transfers.push(t)
        } catch (err) {
          this.log(`${service} ${p.name}: not shared (${(err as Error).message})`)
        }
      }
    }
    const named = (service: string, accountId: string): boolean => grants.some((g) => g.service === service && g.account === accountId)
    return {
      transfers,
      listed: this.listed(services).filter((l) => named(l.service, l.accountId)),
      tombstones: this.tombstones().filter((t) => services.includes(t.service) && named(t.service, t.accountId))
    }
  }

  /** Whether a grant admits this transfer as an access copy this host owns. */
  private grantedAccess(grants: readonly Grant[], t: Transfer): boolean {
    return !t.profile.static && grants.some((g) => g.service === t.service && g.account === t.profile.accountId && g.kind === 'access' && g.owner === this.me)
  }

  /** Whether a socket that pulled as `to` may hear this transfer: any host but a given computer, which hears only what it is admitted to. */
  private subscriberAdmits(to: string | null, t: Transfer): boolean {
    if (to === null) return true
    const gate = this.deps.admittedFor?.(to)
    return gate === undefined || (gate !== null && this.grantedAccess(gate, t))
  }

  /** The removals a socket that pulled as `to` may hear: a given computer only its admitted accounts'. */
  private removalsFor(to: string | null, removed: AccountRemoval[]): AccountRemoval[] {
    if (to === null) return removed
    const gate = this.deps.admittedFor?.(to)
    if (gate === undefined) return removed
    if (gate === null) return []
    return removed.filter((r) => gate.some((g) => g.service === r.service && g.account === r.accountId))
  }

  /** Every profile on file here for the services, with its owner: what a peer prunes against. */
  listed(services: ServiceId[] = SERVICES): ListedAccount[] {
    const out: ListedAccount[] = []
    for (const service of services) {
      for (const p of vault.profiles(service)) out.push({ service, accountId: p.accountId, name: p.name, static: p.static === true, owner: p.static ? null : (p.owner ?? this.me) })
    }
    return out
  }

  // ── removals ───────────────────────────────────────────────────────────

  /** This host's tombstones, the expired ones dropped. */
  tombstones(): AccountRemoval[] {
    const raw = this.deps.store.getSetting(TOMBSTONES_KEY)
    if (!raw) return []
    let rows: AccountRemoval[]
    try {
      rows = JSON.parse(raw) as AccountRemoval[]
    } catch {
      return []
    }
    const cutoff = this.now() - TOMBSTONE_TTL_MS
    return rows.filter((t) => t && typeof t.at === 'number' && t.at > cutoff)
  }

  private saveTombstones(rows: AccountRemoval[]): void {
    this.deps.store.setSetting(TOMBSTONES_KEY, rows.length ? JSON.stringify(rows) : null)
  }

  private recordTombstone(t: AccountRemoval): void {
    this.saveTombstones([...this.tombstones().filter((x) => !(x.service === t.service && x.accountId === t.accountId)), t])
  }

  /**
   * A copy of a static token this host removed, sent by a peer that has not heard of the removal: it pulled before it,
   * and pushes what it holds at the end of that same sync. Landing it would bring the token back everywhere and void
   * the tombstone. A copy made after the removal is a new token, and one from a peer that has pulled since is meant.
   */
  private lateCopy(from: string, t: Transfer): boolean {
    if (!t.profile.static) return false
    const tomb = this.tombstones().find((x) => x.service === t.service && x.accountId === t.profile.accountId)
    return tomb !== undefined && t.profile.createdAt <= tomb.at && (this.pulledAt.get(from) ?? 0) <= tomb.at
  }

  /** A profile of the account is on file here again: its tombstone is void. */
  private forgetTombstone(service: ServiceId, accountId: string): void {
    const rows = this.tombstones()
    const kept = rows.filter((x) => !(x.service === service && x.accountId === accountId))
    if (kept.length !== rows.length) this.saveTombstones(kept)
  }

  /**
   * Delete a saved profile here (the Accounts page's Remove, `accounts.delete`).
   * The vault row goes, the snapshot rebuilds at once, and every peer hears:
   * over the links as `accounts.removed`, to the sockets that pulled as an
   * `accounts-removed` push. A profile this host refreshed, or a static
   * token, leaves a tombstone for the hosts that are not connected now.
   */
  async deleteProfile(service: ServiceId, name: string): Promise<DeleteAnswer> {
    this.deps.onVaultChanged?.()
    const p = vault.profiles(service).find((x) => x.name === name)
    if (!p) return { ok: false, error: `no ${service} profile named ${name}` }
    if (this.deps.givenRow?.(service, name)) return { ok: false, error: `${name} was given to this computer; remove it on the computer that gave it` }
    // A copy another host refreshes: that host is asked to drop the grant too, until it answers (F12).
    const withdrawFrom = !p.static && !ownsProfile(p) && p.owner && this.deps.peers.get(p.owner) ? p.owner : null
    const removal: AccountRemoval = { service, accountId: p.accountId, name, static: p.static === true, at: this.now(), ...(withdrawFrom ? { withdraw: withdrawFrom } : {}) }
    if (withdrawFrom) this.saveWithdrawals([...this.withdrawals().filter((w) => !(w.to === withdrawFrom && w.removal.service === service && w.removal.accountId === p.accountId)), { to: withdrawFrom, removal }])
    vault.deleteProfile(service, name)
    coreAccounts.clearUsageCache(service)
    this.deps.onRemoved?.(service, name)
    if (p.static || ownsProfile(p)) this.recordTombstone(removal)
    this.log(`${service} ${name}: deleted here${p.static ? ' (static token)' : ownsProfile(p) ? '' : ` (a copy refreshed by ${p.owner})`}`)
    await this.refreshNow()
    void this.broadcastRemoved([removal]).then(() => (withdrawFrom ? this.sendWithdrawals(withdrawFrom) : undefined))
    return { ok: true, removal }
  }

  /** Withdrawals owed to the hosts that refresh them, kept until each answers (F12). */
  private withdrawals(): { to: string; removal: AccountRemoval }[] {
    try {
      const raw = this.deps.store.getSetting(WITHDRAWALS_KEY)
      return raw ? (JSON.parse(raw) as { to: string; removal: AccountRemoval }[]) : []
    } catch {
      return []
    }
  }

  private saveWithdrawals(rows: { to: string; removal: AccountRemoval }[]): void {
    this.deps.store.setSetting(WITHDRAWALS_KEY, rows.length ? JSON.stringify(rows) : null)
  }

  /**
   * Each withdrawal owed to `to`, sent again at every sync until it answers. One it refuses as forbidden
   * (this host is not its giver) is dropped: that host keeps refreshing, as before.
   */
  private async sendWithdrawals(to: string): Promise<void> {
    const link = this.deps.peers.get(to)
    if (!link?.connected) return
    for (const w of this.withdrawals().filter((x) => x.to === to)) {
      const settled = await link.request('accounts.removed', { from: this.me, removed: [w.removal] }).then(
        () => true,
        (err: Error) => /forbidden|refused/i.test(err.message)
      )
      if (settled) this.saveWithdrawals(this.withdrawals().filter((x) => !(x.to === to && x.removal.service === w.removal.service && x.removal.accountId === w.removal.accountId)))
    }
  }

  private async refreshNow(): Promise<void> {
    try {
      if (this.deps.refreshNow) await this.deps.refreshNow()
      else this.deps.nudge()
    } catch (err) {
      this.log(`snapshot did not rebuild (${(err as Error).message})`)
      this.deps.nudge()
    }
  }

  private async broadcastRemoved(removed: AccountRemoval[]): Promise<void> {
    for (const [send, to] of this.subscribers) {
      const heard = this.removalsFor(to, removed)
      if (heard.length === 0) continue
      try {
        send({ push: 'accounts-removed', from: this.me, removed: heard })
      } catch {
        // a socket on its way out
      }
    }
    for (const link of this.deps.peers.all()) {
      if (!link.connected) continue
      await link.request('accounts.removed', { from: this.me, removed }).catch((err) => this.log(`${link.env.name}: did not hear the removal (${(err as Error).message}); its next sync prunes`))
    }
  }

  /** A peer deleted profiles: prune what its word covers. */
  async handleRemoved(from: string, params: { removed: AccountRemoval[] }): Promise<{ dropped: number }> {
    // Only the giver reaches this method (it needs `give`): its withdrawal reaches what this host refreshes (F12).
    const dropped = await this.prune(from, undefined, params.removed, true)
    this.deps.nudge()
    return { dropped }
  }

  /**
   * Drop what `from`'s word no longer supports (the tombstone rule in the
   * module comment): an access-only copy refreshed by `from` that its list
   * omits or a tombstone names, and a static token a tombstone names. Never
   * a profile this host refreshes, its CLI's sign-in, or a provisional copy.
   * Returns how many went; the snapshot rebuilds at once when any did.
   */
  async prune(from: string, listed: ListedAccount[] | undefined, tombstones: AccountRemoval[] | undefined, fromGiver = false): Promise<number> {
    if (!listed && !tombstones) return 0
    // A peer's tombstone is read on the same clock as this host's own.
    const cutoff = this.now() - TOMBSTONE_TTL_MS
    tombstones = tombstones?.filter((t) => typeof t.at === 'number' && t.at > cutoff)
    let dropped = 0
    // On a given computer the box's word reaches only what was given; its own sign-ins are never pruned.
    const givenHere = this.deps.admitted?.() !== undefined
    for (const service of SERVICES) {
      const profiles = vault.profiles(service).filter((p) => !givenHere || this.deps.givenRow?.(service, p.name))
      if (profiles.length === 0) continue
      const live = await (this.deps.liveAccountId ?? ((s: ServiceId) => adapter(s).liveAccountId()))(service).catch(() => null)
      for (const p of profiles) {
        const tomb = tombstones?.find((t) => t.service === service && t.accountId === p.accountId)
        let why: string | null = null
        const withdrawn = fromGiver && tomb?.withdraw === this.me && !p.static && ownsProfile(p)
        if (p.static) {
          if (tomb) why = `its token was removed on ${from}`
        } else if (withdrawn) {
          why = `withdrawn by ${from}, which gave it`
        } else if (p.owner === from && !ownsProfile(p)) {
          if (tomb) why = `removed on ${from}, which refreshed it`
          else if (listed && !listed.some((l) => l.service === service && l.accountId === p.accountId)) why = `no longer on ${from}, which refreshed it`
        }
        if (!why) continue
        const keep = ownsProfile(p) && !withdrawn ? 'refreshed here' : live !== null && live === p.accountId ? "the CLI's sign-in here" : isProvisional(service, p) ? 'a handoff in flight' : null
        if (keep) {
          this.log(`${service} ${p.name}: ${why}; kept (${keep})`)
          continue
        }
        if (withdrawn) {
          // No handoff of it goes on, and every host that holds a copy this one refreshed hears it is gone.
          this.dropPending(`${service}:${p.accountId}`, 'withdrawn')
          this.recordTombstone({ service, accountId: p.accountId, name: p.name, static: false, at: this.now() })
          void this.broadcastRemoved([{ service, accountId: p.accountId, name: p.name, static: false, at: this.now() }])
        }
        vault.deleteProfile(service, p.name)
        coreAccounts.clearUsageCache(service)
        this.deps.onRemoved?.(service, p.name)
        dropped++
        this.log(`${service} ${p.name}: ${why}; deleted here`)
      }
    }
    if (dropped) await this.refreshNow()
    return dropped
  }

  /**
   * Export the full grant for `to` under the profile's lock and keep it
   * pending until `to` confirms with this handoff's id, or the timeout. The
   * grant the CLI here is signed in with is never handed out (the live-CLI
   * guard, the same as a push's), nor one whose lineage cannot be told.
   */
  private async handOut(service: ServiceId, name: string, accountId: string, to: string): Promise<{ transfer: Transfer; id: string }> {
    const key = `${service}:${accountId}`
    this.dropPending(key, 'handed out again')
    const stored = vault.readSecret(service, name)
    if (!stored || (await this.liveLineage(service, stored))) throw new Error('the sign-in here, or one that cannot be told apart; it stays here')
    const handoff = await beginHandoff(service, name, to)
    // Again under the lock, on the grant that would leave: a refresh between the first look and the lock may have made it the CLI's (F26).
    if (await this.liveLineage(service, handoff.transfer.blob)) {
      handoff.abort()
      throw new Error('the sign-in here, or one that cannot be told apart; it stays here')
    }
    const id = newHandoffId()
    const timer = setTimeout(() => {
      if (this.pending.get(key)?.handoff !== handoff) return
      this.pending.delete(key)
      handoff.abort()
      this.log(`${service} ${name}: no word from ${to}; still refreshed here`)
      this.deps.nudge()
    }, this.deps.releaseTimeoutMs ?? RELEASE_TIMEOUT_MS)
    timer.unref()
    this.pending.set(key, { handoff, to, name, timer, id })
    return { transfer: handoff.transfer, id }
  }

  private dropPending(key: string, why: string): void {
    const prior = this.pending.get(key)
    if (!prior) return
    clearTimeout(prior.timer)
    this.pending.delete(key)
    prior.handoff.abort()
    this.log(`${key}: the grant handed out to ${prior.to} is kept (${why})`)
  }

  /** The taker says it saved the grant with this fingerprint: strip here, or say what happened to it. */
  handleConfirm(from: string, params: ConfirmParams): ConfirmAnswer {
    const key = `${params.service}:${params.accountId}`
    const pending = this.pending.get(key)
    if (pending && pending.to === from) {
      if (params.handoffId !== pending.id && (params.handoffId !== undefined || this.idRequired())) {
        this.log(`${params.service} ${pending.name}: ${from} confirmed another handoff than the one handed out; still waiting`)
        return { ok: false, reason: 'stale' }
      }
      if (pending.handoff.fingerprint !== params.refreshFingerprint) {
        this.log(`${params.service} ${pending.name}: ${from} confirmed another grant than the one handed out; still waiting`)
        return { ok: false, reason: 'fingerprint' }
      }
      clearTimeout(pending.timer)
      this.pending.delete(key)
      // The commit record goes first: a crash anywhere in the strip is finished by the taker's next confirm (F08).
      this.setHandoffRecord('released', params.service, params.accountId, { id: pending.id, peer: from, fingerprint: pending.handoff.fingerprint })
      pending.handoff.commit()
      // The taker told us itself: nothing to tell it. The record stays, so a confirm whose answer was lost is answered again.
      clearReleased(params.service, pending.name)
      this.log(`${params.service} ${pending.name}: now refreshed by ${from}, access-only here`)
      this.deps.nudge()
      return { ok: true }
    }
    const p = vault.profiles(params.service).find((x) => x.accountId === params.accountId)
    if (!p) return { ok: false, reason: 'unknown-account' }
    // A commit this host recorded for this taker and grant: finish what a crash left of it (the strip, the owner), then ok.
    const record = this.handoffRecord('released', params.service, params.accountId)
    if (record) {
      // In the legacy stretch a Mac one release behind names no id we can hold it to.
      const named = params.handoffId === record.id || !this.idRequired()
      if (record.peer !== from || record.fingerprint !== params.refreshFingerprint || !named) return { ok: false, reason: 'stale' }
      if (this.holdsRefresh(params.service, p.name) || p.owner !== from) {
        confirmHandoff(params.service, p.name, from)
        this.log(`${params.service} ${p.name}: ${from} confirmed a handoff a restart cut short; now refreshed there`)
        this.deps.nudge()
      }
      clearReleased(params.service, p.name)
      return { ok: true }
    }
    // A Mac one release behind left no record: its access-only copy naming the taker is the only word.
    if (!this.idRequired() && !p.static && p.owner === from && !this.holdsRefresh(params.service, p.name)) {
      clearReleased(params.service, p.name)
      return { ok: true }
    }
    return { ok: false, reason: 'not-released' }
  }

  /** The sender of a handoff stripped its copy: the grant held here provisionally is this host's to refresh. */
  handleReleased(from: string, params: { service: ServiceId; accountId: string; handoffId?: string; refreshFingerprint?: string }): ReleasedAnswer {
    const p = vault.profiles(params.service).find((x) => x.accountId === params.accountId)
    if (!p) return { ok: false, reason: 'unknown-account' }
    const was = ownsProfile(p)
    if (!was) {
      // The release names the handoff that landed here and the grant it carried, or it is stale.
      const held = this.handoffRecord('held', params.service, params.accountId)
      const stored = this.storedOrNull(params.service, p.name)
      const now = stored ? refreshFingerprint(params.service, stored) : null
      // A Mac one release behind names neither (the legacy stretch): its handoff left no record either.
      const legacyRelease = !this.idRequired() && params.handoffId === undefined && !held
      if (!legacyRelease && (!held || held.peer !== from || held.id !== params.handoffId || held.fingerprint !== params.refreshFingerprint || now !== held.fingerprint)) {
        this.log(`${params.service} ${p.name}: a release from ${from} named another handoff or grant; refused`)
        return { ok: false, reason: 'stale' }
      }
    }
    if (!claimHandoff(params.service, p.name, from)) return { ok: false, reason: 'not-held' }
    this.setHandoffRecord('held', params.service, params.accountId, null)
    if (!was) {
      this.deps.onClaimed?.(params.service, p.name)
      this.log(`${params.service} ${p.name}: ${from} released it; refreshed here now`)
      void this.activateIfNothingLive(params.service, p.name, false)
      this.deps.nudge()
    }
    return { ok: true }
  }

  private storedOrNull(service: ServiceId, name: string): string | null {
    try {
      return vault.readSecret(service, name)
    } catch {
      return null
    }
  }

  private holdsRefresh(service: ServiceId, name: string): boolean {
    try {
      const stored = vault.readSecret(service, name)
      return stored !== null && hasRefresh(service, stored)
    } catch {
      return false
    }
  }

  /** A socket that pulled hears every later rotation of what this host owns. */
  subscribe(send: (push: ServerPush) => void, from: string | null = null): () => void {
    this.subscribers.set(send, from)
    return () => this.subscribers.delete(send)
  }

  /**
   * Whether a host may hold a profile's secret, by a pull or a broadcast: any
   * for a provider's sign-in; an add-on grant only where its row's scope is
   * shared with that host (`addonShared`), so a key of a workspace only this
   * host has never leaves it, and a global or linked one reaches every host
   * that shares it (F1, from M7's review).
   */
  private mayReceive(service: ServiceId, name: string, to: string | null): boolean {
    return service !== 'addon' || (!!to && (this.deps.addonShared?.(name, to) ?? false))
  }

  // ── this host as a client of its peers ─────────────────────────────────

  async syncAll(): Promise<void> {
    await Promise.all(this.deps.peers.all().map((l) => this.syncWith(l.id)))
  }

  /**
   * This computer's accounts with each host it links to (shared/syncStatus.ts): read from the saved ledger and the
   * withdrawals still owed, never from the vault, so a read signs nothing out and refreshes nothing. Behind while a
   * withdrawal waits for that host.
   */
  syncRecords(): SyncStatus[] {
    const owed = this.withdrawals()
    return this.deps.peers.all().map((link) =>
      legStatus({
        host: this.me,
        kind: 'accounts',
        on: true,
        connected: link.connected,
        running: this.syncing.has(link.id),
        ...this.ledger.get(link.id),
        pending: owed.filter((w) => w.to === link.id).length
      })
    )
  }

  /** Sync with the peer now, or once more after the run in flight (a pull that started before what it needed arrived). */
  resyncWith(environmentId: string): void {
    const running = this.syncing.get(environmentId)
    if (!running) return void this.syncWith(environmentId)
    if (this.resyncs.has(environmentId)) return
    this.resyncs.add(environmentId)
    void running.finally(() => {
      this.resyncs.delete(environmentId)
      void this.syncWith(environmentId)
    })
  }

  syncWith(environmentId: string): Promise<void> {
    const running = this.syncing.get(environmentId)
    if (running) return running
    const run = this.runSync(environmentId).finally(() => this.syncing.delete(environmentId))
    this.syncing.set(environmentId, run)
    return run
  }

  private async runSync(environmentId: string): Promise<void> {
    const link = this.deps.peers.get(environmentId)
    if (!link?.connected) return
    this.ledger.tried(link.id)
    try {
      // A withdrawal owed first, so the pull does not bring the account back (F12).
      await this.sendWithdrawals(link.id)
      // What the host owns or holds statically, for us: only accounts already on file here.
      const { transfers, listed, tombstones } = await link.request<PullAnswer>('accounts.pull', { from: this.me })
      let landed = 0
      for (const t of transfers) {
        if (!this.admits(t, 'pull', link.id)) continue
        const out = applyTransfer(t, link.id, this.policyFor(t))
        if (out.ok && out.saved) landed++
        else if (!out.ok) this.log(`${t.service} ${t.profile.name} from ${link.env.name}: refused (${out.reason})`)
      }
      // What the host no longer has, this host drops (the tombstone rule).
      const dropped = await this.prune(link.id, listed, tombstones)
      await this.settle(link)
      // What we own or hold statically, for the host.
      let sent = 0
      for (const service of SERVICES) {
        for (const p of vault.profiles(service)) if (await this.pushOne(link, service, p.name)) sent++
      }
      link.lastSyncAt = this.now()
      link.lastError = null
      this.ledger.done(link.id)
      if (landed || sent || dropped) this.log(`${link.env.name}: ${landed} landed, ${sent} sent, ${dropped} dropped`)
    } catch (err) {
      link.lastError = (err as Error).message
      this.ledger.failed(link.id, link.lastError)
      this.log(`${link.env.name}: sync failed (${link.lastError})`)
    }
    this.deps.nudge()
  }

  /**
   * Finish what an earlier exchange with this peer left half done. A grant
   * the peer handed this host that this host has not confirmed (a refresh
   * token on file under the peer's name): ask the peer to settle it, and
   * make this host the owner on ok, else drop back to an access-only copy.
   * A grant this host handed the peer and has not told it about: tell it.
   */
  private async settle(link: PeerLink): Promise<void> {
    for (const service of SERVICES) {
      for (const p of vault.profiles(service)) {
        if (p.static || p.owner !== link.id) continue
        try {
          if (this.holdsRefresh(service, p.name)) await this.confirmWith(link, service, p.name, p.accountId)
          else if (p.releasedAt !== undefined) await this.tellReleased(link, service, p.name, p.accountId)
        } catch (err) {
          this.log(`${service} ${p.name}: ${link.env.name} did not settle it (${(err as Error).message})`)
        }
      }
    }
  }

  /** The taker's confirm: on ok the grant is this host's; otherwise the owner kept it and the copy here is stripped. */
  private async confirmWith(link: PeerLink, service: ServiceId, name: string, accountId: string): Promise<boolean> {
    const stored = vault.readSecret(service, name)
    const fingerprint = stored ? refreshFingerprint(service, stored) : null
    if (!stored || !fingerprint) return false
    const taking = this.handoffRecord('taking', service, accountId)
    const handoffId = taking && taking.peer === link.id && taking.fingerprint === fingerprint ? taking.id : undefined
    const word = await link.request<ConfirmAnswer>('accounts.confirm', { from: this.me, service, accountId, refreshFingerprint: fingerprint, ...(this.deps.omitHandoffIds ? {} : { handoffId }) })
    this.setHandoffRecord('taking', service, accountId, null)
    if (word.ok) {
      claimHandoff(service, name, link.id)
      this.deps.onClaimed?.(service, name)
      this.log(`${service} ${name}: refreshed here now`)
      void this.activateIfNothingLive(service, name, false)
      this.deps.nudge()
      return true
    }
    const p = vault.profiles(service).find((x) => x.name === name)
    vault.saveSecret(service, name, stripRefresh(service, stored), 'sync')
    if (p) vault.upsertProfile(service, { ...p, owner: link.id, syncedAt: this.now() })
    this.log(`${service} ${name}: ${link.env.name} kept the grant (${word.reason}); access-only here`)
    this.deps.nudge()
    return false
  }

  /** The sender's last word after a handoff: the peer makes itself the owner. */
  private async tellReleased(link: PeerLink, service: ServiceId, name: string, accountId: string): Promise<void> {
    const record = this.handoffRecord('released', service, accountId)
    const mine = record && record.peer === link.id ? record : null
    const word = await link.request<ReleasedAnswer>('accounts.released', this.deps.omitHandoffIds ? { from: this.me, service, accountId } : { from: this.me, service, accountId, handoffId: mine?.id, refreshFingerprint: mine?.fingerprint })
    this.setHandoffRecord('released', service, accountId, null)
    if (word.ok) {
      clearReleased(service, name)
      return
    }
    // Nothing on the other side to release to: no host holds the refresh token; only a new sign-in mends that.
    clearReleased(service, name)
    this.log(`${service} ${name}: ${link.env.name} holds no grant to take over (${word.reason}); sign the account in again`)
  }

  /**
   * One profile to one host: a handoff when the host is the provider's home
   * and this machine holds a grant the CLI here is not signed in with, else
   * an access copy. Returns whether anything was sent.
   */
  private async pushOne(link: PeerLink, service: ServiceId, name: string): Promise<boolean> {
    // A given computer's link to its box (a device key) never sends its own sign-ins: the box refuses them, and they stay here.
    if (link.env.caps?.includes('device')) return false
    if (this.deps.givenRow?.(service, name)) return false
    const p = vault.profiles(service).find((x) => x.name === name)
    if (!p || (!p.static && !ownsProfile(p))) return false
    let stored: string | null
    try {
      stored = vault.readSecret(service, name)
    } catch {
      return false
    }
    if (!stored) return false
    const provider = PROVIDER_OF[service]
    // An add-on grant goes to its row's scope home alone, never to another link.
    const home = service === 'addon' ? (this.deps.addonHome?.(name) ?? undefined) : provider ? this.homes()[provider] : undefined
    if (service === 'addon' && home !== link.id) return false
    const wantsHandoff = !p.static && home === link.id && hasRefresh(service, stored)
    if (wantsHandoff && (await this.liveLineage(service, stored))) this.log(`${service} ${name}: the sign-in here, or one that cannot be told apart; access copy only`)
    let handoff = wantsHandoff && !(await this.liveLineage(service, stored))
    // The lock is held from the export to commit or abort: no refresh rotates the token meanwhile.
    const h = handoff ? await beginHandoff(service, name, link.id) : null
    // Again under the lock, on the grant that would leave (F26).
    if (h && (await this.liveLineage(service, h.transfer.blob))) {
      h.abort()
      handoff = false
      this.log(`${service} ${name}: the sign-in here, or one that cannot be told apart; access copy only`)
    }
    if (!handoff || !h) {
      const transfer = exportAccount(service, name, 'access')
      const out = await link.request<ApplyOutcome>('accounts.push', { from: this.me, transfer })
      if (!out.ok) {
        this.log(`${service} ${name} → ${link.env.name}: refused (${out.reason})`)
        return false
      }
      markSynced(service, name)
      return true
    }
    const handoffId = newHandoffId()
    let out: ApplyOutcome
    try {
      out = await link.request<ApplyOutcome>('accounts.push', { from: this.me, transfer: h.transfer, ...(this.deps.omitHandoffIds ? {} : { handoffId }) })
    } catch (err) {
      h.abort()
      throw err
    }
    if (!out.ok) {
      h.abort()
      this.log(`${service} ${name} → ${link.env.name}: refused (${out.reason})`)
      return false
    }
    if (out.refreshFingerprint !== h.fingerprint) {
      h.abort()
      this.log(`${service} ${name} → ${link.env.name}: it holds another grant for the account; this one stays here`)
      return false
    }
    // The record before the strip (F08): a crash between them is finished by the receiver's confirm.
    this.setHandoffRecord('released', service, p.accountId, { id: handoffId, peer: link.id, fingerprint: h.fingerprint })
    h.commit()
    this.log(`${service} ${name}: now refreshed by ${link.env.name}`)
    await this.tellReleased(link, service, name, p.accountId).catch((err) => this.log(`${service} ${name}: ${link.env.name} did not hear the release (${(err as Error).message}); told again on the next sync`))
    return true
  }

  /**
   * Whether the stored grant is the one the CLI on this machine is signed
   * in with. Handing that off would let the CLI's own refresh revoke it under
   * the new owner; the user adds the account again to mint one for the box.
   * A service whose adapter cannot fingerprint grants (Cursor: the IDE keeps
   * its own tokens) counts as live, since it cannot be ruled out.
   */
  async liveLineage(service: ServiceId, stored: string): Promise<boolean> {
    const a = adapter(service)
    if (!a.fingerprintOf || !a.liveFingerprint) return true
    // A lineage that cannot be read counts as unknown, so as the live one: nothing is handed off on a guess.
    let mine: string | null
    try {
      mine = a.fingerprintOf(stored)
    } catch {
      return true
    }
    if (mine === null) return true
    let live: string | null
    try {
      live = await (this.deps.liveFingerprint ? this.deps.liveFingerprint(service) : a.liveFingerprint())
    } catch {
      return true
    }
    return live !== null && mine === live
  }

  /** aliax-core's onSecretSaved: a write of this machine's own goes to every peer and every subscriber, debounced per profile. */
  onSecretSaved: NonNullable<Hooks['onSecretSaved']> = (serviceId: ServiceId, name: string, origin: SaveOrigin): void => {
    if (!name.startsWith('~')) this.deps.onVaultChanged?.()
    if (origin !== 'local') return
    const key = `${serviceId}:${name}`
    const prior = this.timers.get(key)
    if (prior) clearTimeout(prior)
    const timer = setTimeout(() => {
      this.timers.delete(key)
      void this.broadcast(serviceId, name)
    }, PUSH_DEBOUNCE_MS)
    timer.unref()
    this.timers.set(key, timer)
  }

  private async broadcast(service: ServiceId, name: string): Promise<void> {
    if (this.deps.givenRow?.(service, name)) return
    const p = vault.profiles(service).find((x) => x.name === name)
    if (p) this.forgetTombstone(service, p.accountId)
    if (!p || (!p.static && !ownsProfile(p))) return
    if (this.subscribers.size > 0) {
      try {
        const transfer = exportAccount(service, name, 'access')
        for (const [send, to] of this.subscribers) if (this.mayReceive(service, name, to) && this.subscriberAdmits(to, transfer)) send({ push: 'account', from: this.me, transfer })
      } catch (err) {
        this.log(`${service} ${name}: not pushed (${(err as Error).message})`)
      }
    }
    for (const link of this.deps.peers.all()) {
      if (!link.connected) continue
      await this.pushOne(link, service, name).catch((err) => this.log(`${service} ${name} → ${link.env.name}: ${(err as Error).message}`))
    }
  }

  /** An `account` push from a peer: its owner rotated. Only an account already on file here, and only from its owner. */
  onPeerPush = (from: string, push: ServerPush): void => {
    if (push.push === 'accounts-removed') {
      void this.handleRemoved(from, { removed: push.removed })
      return
    }
    if (push.push !== 'account') return
    if (!this.admits(push.transfer, 'rotation', from)) return
    const out = applyTransfer(push.transfer, from, this.policyFor(push.transfer))
    if (out.ok && out.saved) {
      this.log(`${push.transfer.service} ${out.name}: rotation from ${from} landed`)
      this.deps.nudge()
    } else if (!out.ok) {
      this.log(
        out.reason === 'unknown-account'
          ? `${push.transfer.service} ${push.transfer.profile.name}: ${from} pushed an account this host never had; refused`
          : `${push.transfer.service} ${push.transfer.profile.name}: rotation from ${from} refused (${out.reason})`
      )
    }
  }

  /**
   * How a peer's transfer lands: as from an admin for an add-on grant whose
   * add-on row this host has (the synced registry vouches for it, so a values
   * grant saved on the box reaches the Mac), else under the peer policy.
   */
  policyFor(t: Pick<Transfer, 'service' | 'profile'>): 'admin' | 'peer' {
    return t.service === 'addon' && this.deps.addonKnown?.(t.profile.accountId) ? 'admin' : 'peer'
  }

  /** aliax-core's askOwner: a consumer copy near its end asks its owner over our link. */
  askOwner: NonNullable<Hooks['askOwner']> = async (serviceId: ServiceId, name: string, owner: string): Promise<string | null> => {
    const link = this.deps.peers.get(owner)
    if (!link?.connected) return null
    try {
      const { transfers } = await link.request<PullAnswer>('accounts.pull', { from: this.me, service: serviceId, name })
      let landed: string | null = null
      for (const t of transfers) {
        if (!this.admits(t, 'askOwner', owner)) continue
        const out = applyTransfer(t, owner, this.policyFor(t))
        if (out.ok && t.service === serviceId) landed = out.name
      }
      if (!landed) return null
      this.deps.nudge()
      return vault.readSecret(serviceId, landed)
    } catch (err) {
      this.log(`${serviceId} ${name}: ${link.env.name} did not answer (${(err as Error).message})`)
      return null
    }
  }

  /**
   * Take a grant back from its owner (the home moved here): pull it, save it
   * provisionally, confirm with its fingerprint, and own it on the owner's
   * ok. No answer leaves the copy provisional until the next sync settles
   * it; a refusal means the owner kept it and the copy here is stripped.
   */
  async takeOver(service: ServiceId, name: string, from: string): Promise<ApplyOutcome | null> {
    const link = this.deps.peers.get(from)
    if (!link?.connected) return null
    return withLock(service, name, async () => {
      const { transfers, handoffId } = await link.request<PullAnswer>('accounts.pull', { from: this.me, service, name, takeOver: true })
      const t = transfers[0]
      if (!t) return null
      if (!this.admits(t, 'takeover', from)) return null
      const out = applyTransfer(t, from, 'peer')
      this.deps.nudge()
      if (!out.ok) {
        this.log(`${service} ${name}: the grant from ${link.env.name} did not land (${out.reason})`)
        return out
      }
      if (!out.refreshFingerprint) return out
      if (handoffId) this.setHandoffRecord('taking', service, t.profile.accountId, { id: handoffId, peer: from, fingerprint: out.refreshFingerprint })
      try {
        await this.confirmWith(link, service, out.name, t.profile.accountId)
      } catch (err) {
        this.log(`${service} ${name}: ${link.env.name} did not answer the confirm (${(err as Error).message}); settled on the next sync`)
      }
      return out
    })
  }

  /**
   * For the one-year token mint (aliax/staticTokens.ts): the grant back from
   * the host that refreshes it, over the takeOver pull above. Null once this
   * host holds it; otherwise why not, naming the host, for the row.
   */
  async takeBack(service: ServiceId, name: string, owner: string): Promise<string | null> {
    const link = this.deps.peers.get(owner)
    const host = link?.env.name ?? owner
    if (!link?.connected) return `${host}, which refreshes the grant, is not connected`
    try {
      const out = await this.takeOver(service, name, owner)
      const p = vault.profiles(service).find((x) => x.name === name)
      if (p && ownsProfile(p) && this.holdsRefresh(service, name)) return null
      if (p && !p.static && this.holdsRefresh(service, name)) return `${host} has not released the grant yet`
      return `${host} kept the grant${out && !out.ok ? ` (${out.reason})` : ''}`
    } catch (err) {
      return `${host} did not hand the grant back (${(err as Error).message})`
    }
  }

  /**
   * A host with no live sign-in for a service (the box) makes what it was
   * given the live one, so its CLI children can start; a static token
   * replaces a live copy that is only a consumer's (it lapses when the owner
   * is away), and a renewed static token replaces the older one of the same
   * account that is live, so the sign-in follows the renewal. A sign-in this
   * machine refreshes itself, and a static token of another account, are
   * never replaced.
   */
  private async activateIfNothingLive(service: ServiceId, name: string, isStatic: boolean): Promise<void> {
    // No CLI signs in with an add-on grant, and the pin it would write is noise; a given row is never the CLI's sign-in.
    if (service === 'addon' || this.deps.givenRow?.(service, name)) return
    const a = adapter(service)
    if (!a.detect()) return
    const liveId = await (this.deps.liveAccountId ?? ((s: ServiceId) => adapter(s).liveAccountId()))(service).catch(() => null)
    let blob: string | null
    try {
      blob = vault.readSecret(service, name)
    } catch {
      return
    }
    if (!blob) return
    if (liveId) {
      if (!isStatic) return
      const live = vault.profiles(service).find((p) => p.accountId === liveId)
      if (!live || ownsProfile(live)) return
      if (live.static) {
        if (live.name !== name) return
        // The live token's own renewal: install only what outlasts it.
        const liveExp = await (this.deps.liveExpiry ?? liveExpiryOf)(service).catch(() => null)
        const next = accessExpiry(service, blob)
        if (liveExp !== null && (next === null || next <= liveExp)) return
      }
    }
    try {
      await (this.deps.activate ?? installLive)(service, name, blob)
      pinProfile(service, name)
      coreAccounts.clearUsageCache(service)
      this.log(`${service}: ${name} is the live sign-in here now`)
      this.deps.nudge()
    } catch (err) {
      this.log(`${service}: could not make ${name} live (${(err as Error).message})`)
    }
  }

  close(): void {
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
    if (this.headroomTimer) clearInterval(this.headroomTimer)
    this.headroomTimer = null
    if (this.headroomSoon) clearTimeout(this.headroomSoon)
    this.headroomSoon = null
    for (const key of [...this.pending.keys()]) this.dropPending(key, 'closing')
  }
}

/** When the CLI's own credential on this host lapses (Claude only; the one service with static tokens). */
const liveExpiryOf = async (service: ServiceId): Promise<number | null> => {
  if (service !== 'claude-code') return null
  const keychain = await liveKeychain()
  if (!keychain) return null
  try {
    const exp = JSON.parse(keychain)?.claudeAiOauth?.expiresAt
    return typeof exp === 'number' ? exp : null
  } catch {
    return null
  }
}

/** The value an access-only Codex copy carries where its refresh token was:
 *  codex-cli 0.163+ refuses an auth.json whose `tokens` lack `refresh_token`
 *  ("missing field `refresh_token`") and then runs as if signed out, so every
 *  thread answered 401 from the API-key path. The gateway swaps the real token
 *  into each request and the owner refreshes, so the file's own refresh token
 *  is never used here; it only has to parse. */
export const ACCESS_ONLY_REFRESH = 'aliax-access-only'

/** A Codex blob the CLI will read: an access-only copy gets the placeholder refresh token. Other services and malformed blobs pass through. */
export function cliReadable(service: ServiceId, blob: string): string {
  if (service !== 'codex') return blob
  let parsed: { tokens?: Record<string, unknown> }
  try {
    parsed = JSON.parse(blob)
  } catch {
    return blob
  }
  if (!parsed?.tokens || typeof parsed.tokens !== 'object' || typeof parsed.tokens.refresh_token === 'string') return blob
  parsed.tokens.refresh_token = ACCESS_ONLY_REFRESH
  return JSON.stringify(parsed)
}

/** Make a blob the CLI's live sign-in on this host, restarting nothing. */
const installLive = async (service: ServiceId, name: string, blob: string): Promise<void> => {
  await adapter(service).activate(cliReadable(service, blob), coreAccounts.extra(service, name), new Set())
}

/** The running instance, for aliax-core's hooks (set by startServer; aliax.ts reads it). */
export const accountSyncHooks: { current: AccountSync | null } = { current: null }
