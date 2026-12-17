import { randomBytes } from 'node:crypto'
import type { ServiceId } from 'aliax-core'
import type { StoredProfile } from 'aliax-core/vault'
import { forTransfer, hasRefresh } from 'aliax-core/sync'
import { LEASE_MS, type ComputerRow, type DeviceBinding, type DeviceIdentity } from '@shared/contract-devices'
import type { BoundKind, ManagedBy } from '@shared/computerKind'
import { bridgeOf } from '../remote/linkDefaults'
import { sealLetter, type Grant, type Letter, type LetterAccount, type LetterHeader, type LetterKind } from '@shared/devices/envelope'
import type { DeviceKeys } from '@shared/devices/keys'
import { givenAccountsStatus, type SyncStatus } from '@shared/syncStatus'
import { ACCOUNT_PICK } from '@shared/syncPolicy'

/**
 * The giver's side of given computers (docs/agents/pc-setup.md): which
 * computers it set up, and the letters that tell each what it may hold.
 *
 * A manifest is the whole truth for a computer: every account the giver can
 * give, by service, canonical id and kind. A static grant (a Claude one-year
 * token, Muse's login, a Meta key) rides the sealed body; Codex, owned by
 * the box, rides as an admission alone and its access copy comes from the
 * box. A grant this Mac refreshes itself is not given (no computer could
 * reach it to refresh), nor is Cursor, nor an add-on grant. Ticking "His
 * accounts" means all of them, later ones too, so a manifest goes on every
 * vault write or delete, an owner or home change, the box link coming up,
 * once a day while online, and on Retry. `seq` rises on every letter.
 */

export const COMPUTERS_SETTING = 'devices.computers'
/** LifeOS enrollments Remove has yet to revoke: kept apart from the computer's row, which goes when the box retires it. */
export const OWED_REVOKES_SETTING = 'devices.enrollments.owed'
const GIVEN_SERVICES: readonly ServiceId[] = ['claude-code', 'codex', 'meta', 'muse-code']
/** Services whose every profile is a static grant, whatever the row says (aliax-core treats them so). */
const ALWAYS_STATIC: ReadonlySet<ServiceId> = new Set(['meta', 'muse-code'])
export const RESIGN_MS = 24 * 3_600_000

export interface GivenComputer {
  envId: string
  name: string
  identity: DeviceIdentity
  generation: number
  /** The last letter's seq; the next is one more. */
  seq: number
  state: 'active' | 'stopped' | 'removing'
  /** What the setup link gave: accounts at all. */
  accounts: boolean
  removalId?: string
  /** LifeOS enrollments the setup made for it, revoked by Remove (setup/lifeosEnroll.ts). */
  enrollments?: string[]
  /** Set from Allow until the computer acks its activate letter: no manifest goes before, so none supersedes it on the box. */
  awaitingActivate?: boolean
  lastPostAt?: number
  lastError?: string | null
  /** An activate, stop or remove letter whose post failed: sealed to the computer, posted again on the box link's next up and on Retry. */
  unsent?: Letter
  /** Its kind as the box last answered devices.kind; the box's binding wins when the list reads it. */
  kind?: BoundKind
  /** He turned this `own` computer on at the giver: it may start threads here (`opened`). */
  open?: boolean
  /** He let this `own` computer watch this Mac's screen (`watchOpen`), under this Mac's own watch switch. */
  watch?: boolean
  managed?: ManagedBy | null
  /** His pick of accounts for it (`service:account`, shared/syncPolicy.ts ACCOUNT_PICK); absent: every account this Mac
   *  can give, later ones too. */
  picked?: string[]
  /** What the box named at Remove as written by it and left in place (devices/farewell.ts), shown while it leaves. */
  wrote?: string[]
}

export interface ManifestSource {
  profiles: (service: ServiceId) => StoredProfile[]
  readSecret: (service: ServiceId, name: string) => string | null
}

/**
 * What the box holds of what this Mac gives, for its row in the Computers
 * group: every static grant (the vault syncs them to it) and every grant it
 * refreshes. Read from the rows alone, never a secret.
 */
export function boxHolds(source: Pick<ManifestSource, 'profiles'>, boxEnvId: string): { service: string; account: string }[] {
  return GIVEN_SERVICES.flatMap((service) =>
    source
      .profiles(service)
      .filter((p) => !!p.static || ALWAYS_STATIC.has(service) || p.owner === boxEnvId)
      .map((p) => ({ service, account: p.accountId }))
  )
}

/** The fields of a static Claude blob a given computer may hold: the token and whose it is, never the desktop app's session cookies. */
const CLAUDE_GIVEN_FIELDS = ['keychain', 'oauthAccount', 'tokenKind'] as const

/** A static grant's blob as it may leave this Mac: aliax-core's `forTransfer`, then, for Claude, only the allowed fields. */
export function givenBlob(service: ServiceId, blob: string): string {
  const out = forTransfer(service, blob)
  if (service !== 'claude-code') return out
  try {
    const parsed = JSON.parse(out) as Record<string, unknown>
    return JSON.stringify(Object.fromEntries(CLAUDE_GIVEN_FIELDS.filter((k) => k in parsed).map((k) => [k, parsed[k]])))
  } catch {
    return out
  }
}

/** An account as his pick names it. */
export const pickId = (service: string, account: string): string => `${service}:${account}`

/**
 * What the manifest gives, and what it cannot (a grant this Mac refreshes itself). `picked`: his pick for the computer;
 * an account outside it is left out, so the next letter takes it off there (the manifest is the whole truth).
 */
export function grantsFor(
  source: ManifestSource,
  boxEnvId: string,
  picked?: readonly string[] | null
): { accounts: LetterAccount[]; meta: Record<string, unknown>; withheld: { service: string; account: string }[] } {
  const accounts: LetterAccount[] = []
  const meta: Record<string, unknown> = {}
  const withheld: { service: string; account: string }[] = []
  const pick = picked ? new Set(picked) : null
  for (const service of GIVEN_SERVICES) {
    for (const p of source.profiles(service)) {
      if (pick && !pick.has(pickId(service, p.accountId))) continue
      const isStatic = !!p.static || ALWAYS_STATIC.has(service)
      if (isStatic) {
        let secret: string | null = null
        try {
          secret = source.readSecret(service, p.name)
        } catch {
          secret = null
        }
        // A blob with a refresh token is never given, whatever its row says.
        if (!secret || hasRefresh(service, secret)) {
          withheld.push({ service, account: p.accountId })
          continue
        }
        accounts.push({ service, account: p.accountId, kind: 'static', secret: givenBlob(service, secret) })
      } else if (p.owner === boxEnvId) {
        accounts.push({ service, account: p.accountId, kind: 'access', owner: boxEnvId })
      } else {
        withheld.push({ service, account: p.accountId })
        continue
      }
      meta[`${service}:${p.accountId}`] = { name: p.name, email: p.email, nickname: p.nickname, color: p.color, createdAt: p.createdAt }
    }
  }
  return { accounts, meta, withheld }
}

const grantOf = (a: LetterAccount): Grant => ({ service: a.service, account: a.account, kind: a.kind, ...(a.owner ? { owner: a.owner } : {}) })

export interface LetterInput {
  computer: GivenComputer
  giver: DeviceKeys
  kind: LetterKind
  seq: number
  now: number
  accounts?: LetterAccount[]
  extra?: Record<string, unknown>
}

export function letterFor(input: LetterInput): Letter {
  const accounts = input.accounts ?? []
  const header: LetterHeader = {
    v: 1,
    id: randomBytes(12).toString('base64url'),
    kind: input.kind,
    to: input.computer.envId,
    toKey: input.computer.identity.sealPublic,
    generation: input.computer.generation,
    from: input.giver.signPublic,
    seq: input.seq,
    issuedAt: input.now,
    leaseUntil: input.kind === 'manifest' ? input.now + LEASE_MS : null,
    grants: accounts.map(grantOf)
  }
  return sealLetter(header, { kind: input.kind, seq: input.seq, accounts, ...(input.extra ? { extra: input.extra } : {}) }, input.giver.signPrivate)
}

export interface GiverDevicesDeps {
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  keys: () => DeviceKeys
  source: ManifestSource
  /** The box this Mac gives through, or null while it has none. */
  box: () => { envId: string; request<T>(method: string, params?: unknown): Promise<T> } | null
  now?: () => number
  log?: (line: string) => void
  /** A computer the box retired: its env id leaves this host's workspaces for good (WorkSettingsStore.dropHost). */
  forgotten?: (envId: string) => void
  /** A computer's list changed (a post, a state): the Computers group redraws. */
  changed?: () => void
}

export class GiverDevices {
  private chain: Promise<unknown> = Promise.resolve()
  private timer: NodeJS.Timeout | null = null
  private daily: NodeJS.Timeout | null = null

  constructor(private readonly deps: GiverDevicesDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[devices] ${l}`)))(line)
  }

  list(): GivenComputer[] {
    try {
      const raw = this.deps.store.getSetting(COMPUTERS_SETTING)
      return raw ? (JSON.parse(raw) as GivenComputer[]) : []
    } catch {
      return []
    }
  }

  private save(list: GivenComputer[]): void {
    this.deps.store.setSetting(COMPUTERS_SETTING, list.length ? JSON.stringify(list) : null)
    this.deps.changed?.()
  }

  private update(envId: string, patch: Partial<GivenComputer>): GivenComputer | null {
    const list = this.list()
    const i = list.findIndex((c) => c.envId === envId)
    if (i < 0) return null
    list[i] = { ...list[i], ...patch }
    this.save(list)
    return list[i]
  }

  /** A computer the giver just allowed (setup's Allow): kept, then its activate letter and first manifest go. */
  add(computer: Omit<GivenComputer, 'seq' | 'state'>): GivenComputer {
    const list = this.list().filter((c) => c.envId !== computer.envId)
    const row: GivenComputer = { ...computer, seq: 0, state: 'active' }
    this.save([...list, row])
    return row
  }

  /** One letter to one computer, in order with every other: the seq is taken and saved before the post. */
  /**
   * One letter to one computer, in order with every other. The seq is taken and saved before the post,
   * and an activate, stop or remove letter is saved sealed with it (with `patch`, the state it carries)
   * before the box is even asked (F09): a link that is down, a post that fails or a crash leaves it to
   * post again (`catchUp`); its success, or a newer letter's, clears it.
   */
  private send(envId: string, kind: LetterKind, build: (c: GivenComputer) => Pick<LetterInput, 'accounts' | 'extra'>, patch: Partial<GivenComputer> = {}): Promise<boolean> {
    const run = this.chain.then(async () => {
      const c = this.list().find((x) => x.envId === envId)
      const box = this.deps.box()
      if (!c || (!box && kind === 'manifest')) return false
      const seq = c.seq + 1
      const letter = letterFor({ computer: c, giver: this.deps.keys(), kind, seq, now: this.now(), ...build(c) })
      this.update(envId, { ...patch, seq, ...(kind === 'manifest' ? {} : { unsent: letter }) })
      if (!box) return false
      try {
        await box.request('devices.post', { letter })
        this.update(envId, { lastPostAt: this.now(), lastError: null, unsent: undefined })
        return true
      } catch (err) {
        this.update(envId, { lastError: (err as Error).message })
        this.log(`${c.name}: ${kind} ${seq} not posted (${(err as Error).message})`)
        return false
      }
    })
    this.chain = run.catch(() => {})
    return run
  }

  activate(envId: string, extra: Record<string, unknown>): Promise<boolean> {
    return this.send(envId, 'activate', () => ({ extra }))
  }

  /** Setup's Allow: the first manifest waits for the activate letter's ack (`acked`). */
  firstManifestAfterAck(envId: string): void {
    this.update(envId, { awaitingActivate: true })
  }

  /** The box heard a computer's ack (`device-acked`): a manifest owed since Allow goes now. */
  acked(envId: string): Promise<boolean> {
    const c = this.list().find((x) => x.envId === envId)
    if (!c?.awaitingActivate) return Promise.resolve(false)
    this.update(envId, { awaitingActivate: false })
    return this.manifest(envId)
  }

  /** The whole truth for one computer now: what it may hold, or nothing while stopped or without accounts. */
  manifest(envId: string): Promise<boolean> {
    const c = this.list().find((x) => x.envId === envId)
    if (!c || c.state === 'removing' || c.awaitingActivate) return Promise.resolve(false)
    if (c.state === 'stopped') return Promise.resolve(false)
    const box = this.deps.box()
    if (!box) return Promise.resolve(false)
    // Each manifest says the computer's kind too, so the computer knows it is one of his own on the giver's word;
    // one of his own also takes what this Mac lets the box do (remote/linkDefaults.ts takeOwnBridge), and the key
    // it seals a sign-in of its own to when it offers one here (devices/given.ts offerOwn).
    return this.send(envId, 'manifest', (cur) => {
      const kind = cur.kind ?? 'given'
      // A managed computer is told who administers it, which its Ready for work says (shared/readiness.ts managedRows); one of
      // his own also takes the key it seals a sign-in of its own to when it offers one here (devices/given.ts offerOwn).
      const said = { kind, ...(kind === 'own' ? { bridge: bridgeOf(this.deps.store, box.envId), offerTo: this.deps.keys().sealPublic } : {}), ...(kind === 'managed' && cur.managed ? { managed: cur.managed } : {}) }
      // A managed computer is given no account (several-computers.md "A managed computer").
      if (!cur.accounts || kind === 'managed') return { accounts: [], extra: { meta: {}, ...said } }
      const g = grantsFor(this.deps.source, box.envId, cur.picked)
      return { accounts: g.accounts, extra: { meta: g.meta, ...said } }
    })
  }

  /** Every active computer, soon: the vault changed, an owner or home moved, the box link came up. */
  manifestAllSoon(delayMs = 2_000): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.manifestAll()
    }, delayMs)
    this.timer.unref?.()
  }

  async manifestAll(): Promise<void> {
    await this.catchUp()
    for (const c of this.list()) if (c.state === 'active') await this.manifest(c.envId)
  }

  /** Retry on a computer's row: what the box missed, then the whole truth. */
  async retry(envId: string): Promise<boolean> {
    await this.catchUp(envId)
    return this.manifest(envId)
  }

  /**
   * What a dropped box link lost: a letter whose post failed goes again (a box that already holds it
   * answers stale, which settles it), and an activate letter the computer acked while this Mac was not
   * listening releases the first manifest, which the caller sends.
   */
  async catchUp(only?: string): Promise<void> {
    const box = this.deps.box()
    if (!box) return
    for (const c of this.list()) {
      if (only && c.envId !== only) continue
      if (c.unsent) {
        const letter = c.unsent
        const sent = await box.request('devices.post', { letter }).then(
          () => true,
          (err: Error) => /stale|seq/i.test(err.message)
        )
        if (!sent) continue
        const now = this.list().find((x) => x.envId === c.envId)
        if (now?.unsent?.header.id === letter.header.id) this.update(c.envId, { unsent: undefined, lastError: null, lastPostAt: this.now() })
      }
    }
    const bindings = await box.request<{ bindings: DeviceBinding[] }>('devices.list').then((a) => a.bindings, () => [] as DeviceBinding[])
    for (const c of this.list()) {
      if (only && c.envId !== only) continue
      const b = bindings.find((x) => x.envId === c.envId)
      // A kind the box set while this Mac was away (its device-kind push missed): kept, so the manifest after is right.
      if (b?.computerKind && (b.computerKind !== c.kind || JSON.stringify(b.managed ?? null) !== JSON.stringify(c.managed ?? null))) this.update(c.envId, { kind: b.computerKind, managed: b.managed ?? null })
      if (!c.awaitingActivate) continue
      // The caller sends the manifest next (manifestAll, retry).
      if (b?.kind === 'activate' && b.seq !== null && b.ack?.seq === b.seq) this.update(c.envId, { awaitingActivate: false })
    }
  }

  /** The daily re-sign, so a computer's lease never runs out while this Mac is online. */
  startDaily(): void {
    if (this.daily) return
    this.daily = setInterval(() => void this.manifestAll(), RESIGN_MS)
    this.daily.unref?.()
  }

  stopDaily(): void {
    if (this.daily) clearInterval(this.daily)
    if (this.timer) clearTimeout(this.timer)
    this.daily = this.timer = null
  }

  /** Stop: the accounts come off at its next contact; the link stays. Start again sends a fresh manifest. */
  async stop(envId: string): Promise<boolean> {
    if (!this.list().some((c) => c.envId === envId)) return false
    return this.send(envId, 'stop', () => ({}), { state: 'stopped' })
  }

  async start(envId: string): Promise<boolean> {
    if (!this.update(envId, { state: 'active' })) return false
    return this.manifest(envId)
  }

  /**
   * Remove: the box puts the key in farewell and retires the binding; the
   * `remove` letter tells the computer to wipe what the link gave and sign
   * its receipt. `revokeLifeos` ends the LifeOS sessions the setup made.
   */
  async remove(envId: string, revokeLifeos?: (enrollment: string) => Promise<void>): Promise<string | null> {
    const c = this.list().find((x) => x.envId === envId)
    const box = this.deps.box()
    if (!c || !box) return null
    // Owed before the box hears anything (F06): a lost reply or a crash after it still leaves the revoke on file.
    this.owe(c.enrollments ?? [], c.name)
    const { removalId, wrote } = await box.request<{ removalId: string; wrote?: string[] }>('devices.remove', { envId })
    this.update(envId, { state: 'removing', removalId, ...(wrote?.length ? { wrote } : {}) })
    await this.send(envId, 'remove', () => ({ extra: { removalId } }))
    if (revokeLifeos) await this.revokeOwed(revokeLifeos)
    return removalId
  }

  /**
   * Mark a computer given, one of his own, or managed: the box holds it on the binding (devices.kind, give), this
   * Mac keeps what it answered, and a manifest tells the computer. Leaving `own` closes the giver's fence to it
   * again. False when the computer is not this Mac's or the box is out of reach.
   */
  /** The box changed a computer's kind (its `device-kind` push): kept here, and the whole truth goes again under it. */
  heardKind(envId: string, kind: BoundKind, managed: ManagedBy | null): Promise<boolean> {
    const c = this.list().find((x) => x.envId === envId)
    if (!c) return Promise.resolve(false)
    if (c.kind === kind && JSON.stringify(c.managed ?? null) === JSON.stringify(managed)) return Promise.resolve(false)
    // leaving `own` closes the watch here too: a kind he turns back gets it again only by his press
    this.update(envId, { kind, managed, ...(kind === 'own' ? {} : { watch: false }) })
    return this.manifest(envId)
  }

  async setKind(envId: string, kind: BoundKind, managed?: ManagedBy): Promise<boolean> {
    const box = this.deps.box()
    if (!box || !this.list().some((c) => c.envId === envId)) return false
    if (kind === 'managed' && !managed) throw new Error('a managed computer names who administers it')
    const { binding } = await box.request<{ binding: DeviceBinding }>('devices.kind', { envId, kind, ...(kind === 'managed' ? managed : {}) })
    // His press is the record this Mac keeps (an offered sign-in is judged by it, giverOffers.ts): a box that answers
    // another kind is refused, and the row keeps what it held.
    if (binding.computerKind !== kind) throw new Error(`the box answered ${binding.computerKind} for ${kind}`)
    this.update(envId, { kind, managed: kind === 'managed' ? (managed ?? null) : null, ...(kind === 'own' ? {} : { open: false, watch: false }) })
    await this.manifest(envId)
    return true
  }

  /**
   * The giver's fence (devices/hostRules.ts `ownFenceRefusal`): whether he turned this `own` computer on here, so it
   * may start threads on this Mac. Off by default; only his press on this Mac sets it.
   */
  opened(envId: string): boolean {
    const c = this.list().find((x) => x.envId === envId)
    return !!c && c.state !== 'removing' && c.kind === 'own' && c.open === true
  }

  setOpen(envId: string, on: boolean): boolean {
    const c = this.list().find((x) => x.envId === envId)
    if (!c || c.kind !== 'own') return false
    this.update(envId, { open: on })
    this.log(`${c.name}: ${on ? 'may' : 'may not'} start threads here`)
    return true
  }

  /**
   * The watch rule's "if turned on" (shared/video/watchRule.ts): whether he let this `own` computer watch this Mac's
   * screen, its window's and its Take over's alike, under this Mac's own watch switch. Off by default; only his press on
   * this Mac sets it, and it closes when the computer stops being `own` or is being removed.
   */
  watchOpen(envId: string): boolean {
    const c = this.list().find((x) => x.envId === envId)
    return !!c && c.state !== 'removing' && c.kind === 'own' && c.watch === true
  }

  setWatch(envId: string, on: boolean): boolean {
    const c = this.list().find((x) => x.envId === envId)
    if (!c || c.kind !== 'own') return false
    this.update(envId, { watch: on })
    this.log(`${c.name}: ${on ? 'may' : 'may not'} watch this screen`)
    return true
  }

  /**
   * His pick of accounts for one computer (`service:account`; null: every one, later ones too), sent at once: an
   * account he dropped leaves at this letter. False for a computer not this Mac's, one being removed, or a managed one,
   * which holds none.
   */
  async setPicked(envId: string, picked: readonly string[] | null): Promise<boolean> {
    const c = this.list().find((x) => x.envId === envId)
    if (!c || c.state === 'removing' || ACCOUNT_PICK[c.kind ?? 'given'] !== 'pick') return false
    this.update(envId, { picked: picked === null ? undefined : [...new Set(picked)] })
    this.log(`${c.name}: ${picked === null ? 'every account' : `${picked.length} picked accounts`}`)
    await this.manifest(envId)
    return true
  }

  /**
   * An offered sign-in he added to all computers (giverOffers.ts): each computer with a pick takes it into the pick too,
   * so "all" holds where he picked before. A computer with no pick takes it already; a managed one takes none.
   */
  pickEverywhere(service: string, account: string): void {
    const id = pickId(service, account)
    for (const c of this.list()) {
      if (!c.picked || c.picked.includes(id) || ACCOUNT_PICK[c.kind ?? 'given'] !== 'pick') continue
      void this.setPicked(c.envId, [...c.picked, id])
    }
  }

  /** The LifeOS enrollments a Remove has yet to revoke. */
  owedRevokes(): { enrollment: string; name: string }[] {
    try {
      const raw = this.deps.store.getSetting(OWED_REVOKES_SETTING)
      return raw ? (JSON.parse(raw) as { enrollment: string; name: string }[]) : []
    } catch {
      return []
    }
  }

  /** LifeOS enrollments to revoke: a Remove's, or one an Allow minted and could not hand on (setup/makeLink.ts). */
  owe(enrollments: readonly string[], name: string): void {
    const owed = this.owedRevokes()
    for (const enrollment of enrollments) if (!owed.some((o) => o.enrollment === enrollment)) owed.push({ enrollment, name })
    this.deps.store.setSetting(OWED_REVOKES_SETTING, owed.length ? JSON.stringify(owed) : null)
  }

  /** Each owed revoke tried once; one that fails stays owed (Remove, and each time this Mac's Work signs in to LifeOS). */
  async revokeOwed(revokeLifeos: (enrollment: string) => Promise<void>): Promise<number> {
    let done = 0
    for (const o of this.owedRevokes()) {
      try {
        await revokeLifeos(o.enrollment)
      } catch (err) {
        this.log(`${o.name}: LifeOS enrollment not revoked yet (${(err as Error).message}); tried again at the next Work sign-in`)
        continue
      }
      done++
      const left = this.owedRevokes().filter((x) => x.enrollment !== o.enrollment)
      this.deps.store.setSetting(OWED_REVOKES_SETTING, left.length ? JSON.stringify(left) : null)
    }
    return done
  }

  /**
   * The Computers group's rows: this Mac's record of each computer, with what
   * the box last heard from it (its signed ack). A computer the box retired
   * leaves the list here too.
   */
  rows(bindings: readonly DeviceBinding[]): ComputerRow[] {
    const out: ComputerRow[] = []
    for (const c of this.list()) {
      const b = bindings.find((x) => x.envId === c.envId)
      if (b?.state === 'retired') {
        this.forget(c.envId)
        continue
      }
      out.push({
        envId: c.envId,
        name: c.name,
        state: c.state,
        holds: b?.ack?.holds ?? [],
        syncedAt: b?.ack?.at ?? null,
        paused: !!b?.ack?.paused,
        seq: c.seq,
        ackSeq: b?.ack?.seq ?? null,
        waitingForContact: c.state === 'removing',
        lastError: c.lastError ?? null,
        // The box's binding says the kind; a box one release behind says none, and this Mac's last answer stands.
        kind: b?.computerKind ?? c.kind ?? 'given',
        managed: b?.computerKind ? (b.managed ?? null) : (c.managed ?? null),
        ...(c.open && (b?.computerKind ?? c.kind) === 'own' ? { open: true } : {}),
        ...(c.watch && (b?.computerKind ?? c.kind) === 'own' ? { watch: true } : {}),
        ...(c.picked ? { picked: c.picked } : {}),
        ...(c.state === 'removing' && c.wrote?.length ? { wrote: c.wrote } : {})
      })
    }
    return out
  }

  /** Its sync record of each computer it gives accounts (shared/syncStatus.ts): what this Mac knows alone, a failed
   *  post or a letter not sent; the box's record says whether the computer applied the newest. */
  syncRecords(): SyncStatus[] {
    return this.list()
      .filter((c) => c.accounts && c.state !== 'removing')
      .map((c) =>
        givenAccountsStatus({ host: c.envId, stopped: c.state === 'stopped', seq: c.seq, error: c.lastError ?? null, unsent: !!c.unsent, tried: c.lastPostAt ?? null })
      )
  }

  /** The box retired it (its receipt, or 30 days): it leaves the list. */
  forget(envId: string): void {
    this.save(this.list().filter((c) => c.envId !== envId))
    this.deps.forgotten?.(envId)
  }
}
