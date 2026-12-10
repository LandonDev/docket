import { hasRefresh } from 'aliax-core/sync'
import { adapter, type ServiceId } from 'aliax-core'
import type { OfferedSignIn } from '@shared/contract-devices'
import type { DeviceKeys } from '@shared/devices/keys'
import { OFFER_SKEW_MS, OFFER_TTL_MS, offerFresh, openOffer, type Offer, type OfferAccount } from '@shared/devices/offer'
import { givenBlob, type GivenComputer } from './giverDevices'

/**
 * The giver's side of a sign-in one of his own computers offered
 * (docs/agents/pc-setup.md "A sign-in from one of his own computers"). The
 * box holds the sealed offers; this Mac opens each with its own seal key and
 * checks it against its own list of computers: one it set up (the device key
 * that signed it is the one it bound), active, of kind `own`; the
 * box's id for it is the signed one, it is inside its 30 days, he has not
 * answered it before, and the token itself names the account it claims. An
 * offer that fails a check, or names an account already on file here, goes.
 *
 * Nothing lands until his press, Add: the account is saved here as a
 * sign-in of this Mac's own, so it reaches every computer as any account
 * does (the manifests, and the box through the account sync). It never
 * lands over a row on file: an account or email already here is refused, so
 * an offer cannot replace a grant he holds; a name taken gets " (2)".
 */

/** The offers he answered (id → when), kept for an offer's life so a box cannot show one again. */
export const ANSWERED_SETTING = 'devices.offersAnswered'

/**
 * Whose a static token is, read from the token alone, with no network: a Meta key and a Muse login name
 * their account in themselves (aliax-core's adapters); a Claude one-year token carries the account it was
 * minted for (`oauthAccount`, as saveStaticClaude writes it). The token's true owner shows only when it is
 * used, so for Claude this binds the offer's label to the token's own record of it.
 */
export async function tokenIdentity(service: ServiceId, blob: string): Promise<{ accountId: string; email?: string } | null> {
  if (service === 'claude-code') {
    try {
      const a = (JSON.parse(blob) as { oauthAccount?: { accountUuid?: unknown; emailAddress?: unknown } }).oauthAccount
      if (typeof a?.accountUuid !== 'string' || !a.accountUuid) return null
      return { accountId: a.accountUuid, ...(typeof a.emailAddress === 'string' && a.emailAddress ? { email: a.emailAddress } : {}) }
    } catch {
      return null
    }
  }
  if (service !== 'meta' && service !== 'muse-code') return null
  return (await adapter(service).identify?.(blob)) ?? null
}

export interface OfferRowOnBox {
  id: string
  envId: string
  offer: Offer
  at: number
}

export interface OnFileRow {
  name: string
  accountId: string
  email?: string
}

export interface GiverOffersDeps {
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  keys: () => DeviceKeys
  computers: () => GivenComputer[]
  box: () => { request<T>(method: string, params?: unknown): Promise<T> } | null
  onFile: (service: ServiceId) => OnFileRow[]
  /** Save the account here as this Mac's own sign-in (a local vault write, so the sync and the manifests carry it). */
  save: (account: OfferAccount) => void
  /** Whose the token is, read from the token itself (aliax-core's adapters), never from what the offer says. */
  identify: (service: ServiceId, blob: string) => Promise<{ accountId: string; email?: string } | null>
  /** An offer was answered: the windows read the list again. */
  changed?: () => void
  /** Added to all computers: each computer's pick of accounts takes it too (giverDevices.ts pickEverywhere). */
  pickEverywhere?: (service: string, account: string) => void
  now?: () => number
  log?: (line: string) => void
}

export type OfferAnswer = { ok: true } | { ok: false; reason: 'gone' | 'refused' | 'on-file' | 'no-box' }

type Checked = { ok: true; row: OfferRowOnBox; computer: GivenComputer; account: OfferAccount; email: string | null } | { ok: false; row: OfferRowOnBox; why: string }

export class GiverOffers {
  constructor(private readonly deps: GiverOffersDeps) {}

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[devices] ${l}`)))(line)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** The answered record, past an offer's life pruned. */
  private answered(): Record<string, number> {
    try {
      const raw = this.deps.store.getSetting(ANSWERED_SETTING)
      const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {}
      // Kept as long as an offer of any time it could carry stays fresh.
      const floor = this.now() - OFFER_TTL_MS - OFFER_SKEW_MS
      return Object.fromEntries(Object.entries(parsed).filter(([, at]) => typeof at === 'number' && at >= floor))
    } catch {
      return {}
    }
  }

  private markAnswered(id: string): void {
    this.deps.store.setSetting(ANSWERED_SETTING, JSON.stringify({ ...this.answered(), [id]: this.now() }))
  }

  private async check(row: OfferRowOnBox): Promise<Checked> {
    const computer = this.deps.computers().find((c) => c.envId === row.envId)
    if (!computer || computer.state !== 'active' || computer.kind !== 'own') return { ok: false, row, why: 'not one of his own computers here' }
    const opened = openOffer(row.offer, this.deps.keys(), { envId: computer.envId, signPublic: computer.identity.signPublic })
    if (!opened.ok) return { ok: false, row, why: opened.reason }
    // The box's id is the signed one, so the offer he saw is the offer his press takes.
    if (row.id !== opened.header.id) return { ok: false, row, why: 'id' }
    if (!offerFresh(opened.header.issuedAt, this.now())) return { ok: false, row, why: 'stale' }
    if (row.id in this.answered()) return { ok: false, row, why: 'answered' }
    const { account } = opened
    if (hasRefresh(account.service as ServiceId, account.blob)) return { ok: false, row, why: 'refresh-token' }
    const who = await this.deps.identify(account.service as ServiceId, account.blob).catch(() => null)
    if (!who || who.accountId !== account.profile.accountId) return { ok: false, row, why: 'identity' }
    if (who.email && account.profile.email && who.email.toLowerCase() !== account.profile.email.toLowerCase()) return { ok: false, row, why: 'identity' }
    if (this.onFile(account) || (who.email && this.onFile({ ...account, profile: { ...account.profile, email: who.email } }))) return { ok: false, row, why: 'on-file' }
    return { ok: true, row, computer, account, email: who.email ?? account.profile.email ?? null }
  }

  /** Whether the account, or another account under its email, is already here. */
  private onFile(account: OfferAccount): boolean {
    const email = account.profile.email?.toLowerCase()
    return this.deps.onFile(account.service as ServiceId).some((p) => p.accountId === account.profile.accountId || (!!email && p.email?.toLowerCase() === email))
  }

  /** A name no row of the service has, in any case (one vault file on Windows). */
  private freeName(account: OfferAccount): string {
    const taken = new Set(this.deps.onFile(account.service as ServiceId).map((p) => p.name.toLowerCase()))
    const base = account.profile.name
    if (!taken.has(base.toLowerCase())) return base
    for (let n = 2; ; n++) if (!taken.has(`${base} (${n})`.toLowerCase())) return `${base} (${n})`
  }

  private async rows(): Promise<OfferRowOnBox[]> {
    const box = this.deps.box()
    if (!box) return []
    return (await box.request<{ offers: OfferRowOnBox[] }>('devices.offers')).offers
  }

  private async done(id: string): Promise<void> {
    await this.deps.box()?.request('devices.offers', { done: id })
  }

  /** What waits for his press, opened here; an offer that fails a check goes from the box. */
  async offered(): Promise<OfferedSignIn[]> {
    const out: OfferedSignIn[] = []
    for (const row of await this.rows().catch(() => [])) {
      const c = await this.check(row)
      if (!c.ok) {
        this.log(`${row.envId}: an offered sign-in let go (${c.why})`)
        await this.done(row.id).catch(() => {})
        continue
      }
      out.push({ id: row.id, envId: row.envId, computer: c.computer.name, service: c.account.service, account: c.account.profile.accountId, email: c.email, at: row.at })
    }
    return out
  }

  /** His press: Add to all computers, or Decline. Checked again at the press, against what is on file now. */
  async answer(id: string, add: boolean): Promise<OfferAnswer> {
    if (!this.deps.box()) return { ok: false, reason: 'no-box' }
    const row = (await this.rows()).find((r) => r.id === id)
    if (!row) return { ok: false, reason: 'gone' }
    if (!add) {
      this.markAnswered(id)
      await this.done(id).catch(() => {})
      this.deps.changed?.()
      return { ok: true }
    }
    const c = await this.check(row)
    if (!c.ok) {
      this.log(`${row.envId}: an offered sign-in refused at his press (${c.why})`)
      await this.done(id)
      this.deps.changed?.()
      return { ok: false, reason: c.why === 'on-file' ? 'on-file' : 'refused' }
    }
    // Two presses in two windows: the checks above waited, so the one that comes second finds the first's answer.
    if (id in this.answered() || this.onFile(c.account)) return { ok: false, reason: 'gone' }
    // Only the fields a given computer may hold (Claude's token and whose it is), as when this Mac gives it.
    const service = c.account.service as ServiceId
    this.deps.save({ ...c.account, blob: givenBlob(service, c.account.blob), profile: { ...c.account.profile, name: this.freeName(c.account), ...(c.email ? { email: c.email } : {}) } })
    this.markAnswered(id)
    this.deps.pickEverywhere?.(service, c.account.profile.accountId)
    this.log(`${c.computer.name}: a ${c.account.service} sign-in added to every computer`)
    await this.done(id).catch(() => {})
    this.deps.changed?.()
    return { ok: true }
  }
}
