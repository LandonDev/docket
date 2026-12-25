import type { DatabaseSync } from 'node:sqlite'
import { compiled } from '../compiled'
import type { Capability, Principal } from '@shared/capabilities'
import {
  REKEY_TTL_MS,
  rekeyClaimPayload,
  type DeviceBinding,
  type DeviceIdentity,
  type DevicesPush,
  type GiverRecord,
  type RekeyOutcome,
  type RekeyPhase,
  type RekeyPreview,
  type RekeyRecord,
  type RekeyStart
} from '@shared/contract-devices'
import { canonicalJson, verifyBytes } from '@shared/devices/keys'
import type { RemoteAuth } from '../remote/auth'
import { DEVICE_CAPS, type DeviceBindings } from './binding'
import type { GiverDevices } from './giverDevices'

/**
 * An old full key swapped in place for a managed computer's device key (plan two, lane G2b; docs/agents/several-computers.md
 * "A full key swapped in place"). The Purdue PC holds an admin key minted by hand before setup links existed: Remove cannot
 * cut it, and Purdue's admins can read it. One press on the giver ends that, with nothing done at the PC.
 *
 * 1. **Offer.** The giver's `devices.rekey` `start` (give): the box checks the computer is linked now on a full key that is
 *    neither the giver's nor a device's, keeps the swap, and pushes `device-rekey-offer` down that key's own socket.
 * 2. **Claim.** The computer, on that same registered socket, sends devices.rekeyStep's `claim` with a device identity it made
 *    and signed for. The box mints the device key (the narrower one, without `approve`, if he chose it), binds the env id
 *    to it as managed (his `by` and `sector`), and answers the key once.
 * 3. **Prove.** The computer opens a second socket with the new key, asks `devices.challenge`, and proves it with
 *    its `prove` (the same proof as a device's peer.register, never registering as a peer, so its first socket
 *    keeps answering). Then its `finish` on that proved socket: only now does the box revoke the full key and
 *    every live key it made (`created_by`), and tell the giver, which keeps the computer and sends its first letters.
 *
 * A swap not done 15 minutes after the press ends (`sweep`): the new key is revoked and its binding dropped whole, not
 * retired, so the full key may register as that env id again; the full key is untouched. `devices.rekey`'s `abort` (the
 * giver, or `tc-local` on the box, since nobody can type at that PC) ends one the same way. The env id, the computer's
 * bridge policy for the box and Work's `mayUseDesktop` name the same id throughout.
 */

const NARROW_CAPS: readonly Capability[] = DEVICE_CAPS.filter((c) => c !== 'approve')

interface RekeyRow {
  id: string
  env_id: string
  name: string
  old_key_id: string
  new_key_id: string | null
  narrow: number
  managed_by: string
  managed_sector: string
  giver_env: string
  giver_name: string
  phase: RekeyPhase
  started_at: number
  expires_at: number
  ended_at: number | null
  identity: string | null
  generation: number | null
}

const recordOf = (r: RekeyRow): RekeyRecord => ({
  rekeyId: r.id,
  envId: r.env_id,
  name: r.name,
  phase: r.phase,
  narrow: r.narrow === 1,
  managed: { by: r.managed_by, sector: r.managed_sector },
  startedAt: r.started_at,
  expiresAt: r.expires_at,
  endedAt: r.ended_at,
  identity: r.identity ? (JSON.parse(r.identity) as DeviceIdentity) : null,
  generation: r.generation
})

const live = (phase: RekeyPhase): boolean => phase === 'offered' || phase === 'claimed'

export interface RekeysDeps {
  auth: Pick<RemoteAuth, 'prepareBearer' | 'insertPrepared' | 'rekey' | 'revokeKey' | 'getKey' | 'listKeys'>
  bindings: Pick<DeviceBindings, 'get' | 'bind' | 'setKind' | 'nextGeneration' | 'registerRefusal' | 'provedEnv' | 'dropSwapped'>
  giver: () => GiverRecord | null
  /** The box's own env id. */
  boxEnvId: string
  /** The key an env id's peer socket is registered under now (PeerCalls.registrantOf): undefined while none, null for the box's own. */
  registrantOf: (envId: string) => string | null | undefined
  /** The connection an env id is registered on (PeerCalls.connectionOf). */
  connectionOf: (envId: string) => number | null
  /** A push down the env id's registered socket; false when none is up. */
  toComputer: (envId: string, push: DevicesPush) => boolean
  toGiver: (push: DevicesPush) => void
  /** A swap bound, kept or dropped a computer: what follows its kind (the host list, ports, its sync options) moves too. */
  kindMoved?: (envId: string) => void
  now?: () => number
  log?: (line: string) => void
}

export class Rekeys {
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(
    private readonly db: DatabaseSync,
    private readonly deps: RekeysDeps
  ) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.log(`[rekey] ${line}`))
  }

  private row(id: string): RekeyRow | null {
    return (this.db.prepare(`SELECT * FROM device_rekeys WHERE id = ?`).get(id) as RekeyRow | undefined) ?? null
  }

  private liveRow(envId: string): RekeyRow | null {
    return (compiled(this.db, `SELECT * FROM device_rekeys WHERE env_id = ? AND phase IN ('offered', 'claimed') ORDER BY started_at DESC LIMIT 1`).get(envId) as RekeyRow | undefined) ?? null
  }

  /** Whether a key is the full key of a swap under way for this env id: it still registers as that computer. */
  swapping(envId: string, keyId: string): boolean {
    const row = this.liveRow(envId)
    return !!row && row.old_key_id === keyId && row.expires_at > this.now()
  }

  /**
   * The computer registered again on its full key while its swap is under way (a restart lost the claim's answer, or the
   * offer itself): the offer goes again, and its claim under the same identity gets the same key id under a new secret.
   */
  registered(envId: string): void {
    const row = this.liveRow(envId)
    const giver = this.deps.giver()
    if (!row || !giver || row.expires_at <= this.now() || this.deps.registrantOf(envId) !== row.old_key_id) return
    this.offer(row, giver)
  }

  private offer(row: RekeyRow, giver: GiverRecord): boolean {
    return this.deps.toComputer(row.env_id, {
      push: 'device-rekey-offer',
      rekeyId: row.id,
      giver: { signPublic: giver.identity.signPublic, name: row.giver_name, envId: row.giver_env },
      box: { envId: this.deps.boxEnvId },
      expiresAt: row.expires_at
    })
  }

  /** A swap has written its binding and is not done: the computer still runs on its full key (DeviceBindings.setSwaps). */
  waiting(envId: string): boolean {
    const row = this.liveRow(envId)
    return !!row && row.phase === 'claimed' && row.expires_at > this.now()
  }

  /** Every swap, newest first. */
  list(): { swaps: RekeyRecord[] } {
    return { swaps: (this.db.prepare(`SELECT * FROM device_rekeys ORDER BY started_at DESC LIMIT 50`).all() as unknown as RekeyRow[]).map(recordOf) }
  }

  /** The live keys a full key made (remote.keys.create records its maker): they end with it. */
  private minted(keyId: string): { id: string; name: string }[] {
    return this.deps.auth
      .listKeys()
      .filter((k) => k.createdBy === keyId)
      .map((k) => ({ id: k.id, name: k.name }))
  }

  /** Why this computer's key cannot be swapped now, or null. */
  private refusal(envId: string): string | null {
    if (envId === this.deps.boxEnvId) return "the box's own socket is no computer to swap"
    if (this.liveRow(envId)) return 'a swap of this computer is under way'
    const keyId = this.deps.registrantOf(envId)
    if (keyId === undefined) return 'it is not linked; switch it on and try again'
    if (keyId === null) return "the box's own socket is no computer to swap"
    if (this.deps.giver()?.keyId === keyId) return "the giver's own key is never swapped"
    const key = this.deps.auth.getKey(keyId)
    if (!key || key.revokedAt !== null) return 'its key has ended'
    if (key.caps.includes('device') || key.caps.includes('pending')) return 'it holds a device key already'
    const bound = this.deps.bindings.get(envId)
    if (bound && bound.state !== 'retired') return 'it is set up already'
    if (!key.caps.includes('admin')) return 'it holds no full key'
    return null
  }

  /** devices.rekey `preview` (give): the keys that end, or why the swap cannot run now. */
  preview(envId: string): RekeyPreview {
    this.sweep()
    const refusal = this.refusal(envId)
    const keyId = this.deps.registrantOf(envId)
    const key = keyId ? this.deps.auth.getKey(keyId) : null
    return { envId, name: key?.name ?? envId, keys: key && !refusal ? [{ id: key.id, name: key.name }, ...this.minted(key.id)] : [], refusal }
  }

  /** devices.rekey `start` (give): the giver's key alone, never the box's own socket or any other key. */
  start(principal: Principal, params: RekeyStart & { giver: { envId: string; name: string } }): { rekeyId: string; expiresAt: number } {
    if (principal.kind !== 'remote') throw new Error("refused: the box's own socket does not start a swap; the giver does")
    const giver = this.deps.giver()
    if (!giver?.identity.signPublic || giver.keyId !== principal.keyId) throw new Error('refused: only the giver starts a swap')
    this.sweep()
    const refusal = this.refusal(params.envId)
    if (refusal) throw new Error(`refused: ${refusal}`)
    const oldKeyId = this.deps.registrantOf(params.envId)!
    const name = this.deps.auth.getKey(oldKeyId)?.name ?? params.envId
    const id = crypto.randomUUID()
    const now = this.now()
    const expiresAt = now + REKEY_TTL_MS
    this.db
      .prepare(
        `INSERT INTO device_rekeys (id, env_id, name, old_key_id, narrow, managed_by, managed_sector, giver_env, giver_name, phase, started_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'offered', ?, ?)`
      )
      .run(id, params.envId, name, oldKeyId, params.narrow ? 1 : 0, params.by, params.sector, params.giver.envId, params.giver.name, now, expiresAt)
    if (!this.offer(this.row(id)!, giver)) {
      this.end(this.row(id)!, 'aborted')
      throw new Error('unavailable: it is not linked; switch it on and try again')
    }
    this.log(`${params.envId} (${name}): a device key offered in place of key ${oldKeyId}${params.narrow ? ', without approve' : ''}`)
    this.tell(id)
    return { rekeyId: id, expiresAt }
  }

  /**
   * devices.rekeyStep `claim`: the computer, on the full key's registered socket, claims its device key. A second claim with the
   * same identity while the swap waits (a lost answer) gets the same key id under a new secret; the first stops working.
   */
  async claim(connection: number, principal: Principal, p: { rekeyId: string; envId: string; identity: DeviceIdentity; signature: string }): Promise<{ keyId: string; key: string; generation: number }> {
    this.sweep()
    const row = this.row(p.rekeyId)
    if (!row || !live(row.phase)) throw new Error('refused: this swap has ended')
    if (principal.kind !== 'remote' || principal.keyId !== row.old_key_id || p.envId !== row.env_id) throw new Error('refused: only the key being swapped claims, as its own computer')
    if (this.deps.connectionOf(row.env_id) !== connection) throw new Error('refused: claim on the socket the computer is registered on')
    if (!verifyBytes(p.identity.signPublic, Buffer.from(canonicalJson(rekeyClaimPayload(p))), p.signature)) throw new Error('refused: the claim does not verify')
    const prepared = await this.deps.auth.prepareBearer()
    const now = this.row(p.rekeyId)!
    // The sweep may not have run since the swap's end: a claim past it gets nothing.
    if (now.expires_at <= this.now()) throw new Error('refused: this swap has ended')
    if (now.phase === 'claimed') {
      const held = now.identity ? (JSON.parse(now.identity) as DeviceIdentity) : null
      if (!held || held.signPublic !== p.identity.signPublic || held.sealPublic !== p.identity.sealPublic || !now.new_key_id) throw new Error('refused: this swap was claimed under another identity')
      if (!this.deps.auth.rekey(now.new_key_id, prepared)) throw new Error('refused: this swap has ended')
      this.log(`${row.env_id}: claimed again after a lost answer; key ${now.new_key_id} has a new secret`)
      return { keyId: now.new_key_id, key: `tc_${now.new_key_id}.${prepared.token.slice(prepared.token.indexOf('.') + 1)}`, generation: now.generation! }
    }
    if (now.phase !== 'offered') throw new Error('refused: this swap has ended')
    const generation = this.deps.bindings.nextGeneration(row.env_id)
    // The key, the binding and the swap's phase in one commit. The binding is a given computer's until the swap is done:
    // nothing on the computer acts on managed (its fence, its purge) for a swap that may still end undone.
    this.db.exec('BEGIN')
    try {
      this.deps.auth.insertPrepared(prepared, { name: row.name, caps: [...(row.narrow ? NARROW_CAPS : DEVICE_CAPS)], createdBy: `rekey:${row.id}` })
      const bound = this.deps.bindings.bind({ envId: row.env_id, keyId: prepared.id, identity: p.identity, generation, name: row.name })
      if (!bound.ok) throw new Error(`refused: ${bound.error}`)
      this.db
        .prepare(`UPDATE device_rekeys SET phase = 'claimed', new_key_id = ?, identity = ?, generation = ? WHERE id = ? AND phase = 'offered'`)
        .run(prepared.id, JSON.stringify(rekeyClaimPayload(p).identity), generation, row.id)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    this.log(`${row.env_id}: claimed; device key ${prepared.id}, generation ${generation}`)
    this.tell(row.id)
    return { keyId: prepared.id, key: prepared.token, generation }
  }

  /** devices.rekeyStep `prove`: a socket of the new key proves it, as a device's peer.register does, without registering. */
  prove(connection: number, principal: Principal, p: { rekeyId: string; proof: string }): { ok: true } {
    this.sweep()
    const row = this.row(p.rekeyId)
    if (!row || (row.phase !== 'claimed' && row.phase !== 'done')) throw new Error('refused: this swap has ended')
    if (principal.kind !== 'remote' || principal.keyId !== row.new_key_id) throw new Error("refused: only the swap's new key proves it")
    const refused = this.deps.bindings.registerRefusal(connection, principal, { from: row.env_id, proof: p.proof })
    if (refused) throw new Error(refused)
    return { ok: true }
  }

  /**
   * devices.rekeyStep `finish`, on the new key's proved socket: the full key and every live key it made are revoked (each closes
   * its sockets), and the giver hears it. Asked again once done, it answers the same, so a lost answer is recovered.
   */
  finish(connection: number, principal: Principal, p: { rekeyId: string }): { revoked: string[] } {
    this.sweep()
    const row = this.row(p.rekeyId)
    if (!row) throw new Error('refused: this swap has ended')
    if (principal.kind !== 'remote' || principal.keyId !== row.new_key_id || this.deps.bindings.provedEnv(connection) !== row.env_id) throw new Error('refused: finish on a proved socket of the new key')
    if (row.phase === 'done') return { revoked: [] }
    if (row.phase !== 'claimed') throw new Error('refused: this swap has ended')
    return { revoked: this.complete(row) }
  }

  /**
   * The swap done, in one commit: the computer managed, the full key and every live key it made revoked, the phase.
   * A box that stops partway leaves the swap claimed and the full key live, so the computer finishes it again; never
   * a full key gone and a swap still open.
   */
  private complete(row: RekeyRow): string[] {
    let revoked: string[] = []
    this.db.exec('BEGIN')
    try {
      const kind = this.deps.bindings.setKind({ envId: row.env_id, kind: 'managed', by: row.managed_by, sector: row.managed_sector })
      if (!kind.ok) throw new Error(`refused: ${kind.error}`)
      revoked = [row.old_key_id, ...this.minted(row.old_key_id).map((k) => k.id)].filter((id) => this.deps.auth.revokeKey(id))
      this.db.prepare(`UPDATE device_rekeys SET phase = 'done', ended_at = ? WHERE id = ?`).run(this.now(), row.id)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    this.log(`${row.env_id} (${row.name}): swapped; key ${row.new_key_id} in place of ${revoked.join(', ') || 'nothing left to revoke'}`)
    this.tell(row.id)
    return revoked
  }

  /** devices.rekey `abort` (give, or tc-local): a swap not yet done ends; the full key stays. False when none was under way. */
  abort(envId: string): { ended: boolean } {
    const row = this.liveRow(envId)
    if (!row) return { ended: false }
    this.end(row, 'aborted')
    return { ended: true }
  }

  /** Swaps past their 15 minutes end. A row that cannot be closed out is marked ended and logged: it never stops the box. */
  sweep(): number {
    const rows = this.db.prepare(`SELECT * FROM device_rekeys WHERE phase IN ('offered', 'claimed') AND expires_at <= ?`).all(this.now()) as unknown as RekeyRow[]
    for (const row of rows) {
      try {
        this.end(row, 'expired')
      } catch (err) {
        this.db.prepare(`UPDATE device_rekeys SET phase = 'expired', ended_at = ? WHERE id = ? AND phase IN ('offered', 'claimed')`).run(this.now(), row.id)
        this.log(`${row.env_id}: the swap could not be closed out (${(err as Error).message}); marked ended`)
      }
    }
    return rows.length
  }

  /** A swap ends undone: its new key revoked, its binding dropped whole; the full key is not touched. */
  private end(row: RekeyRow, phase: 'aborted' | 'expired'): void {
    // The full key gone by another road (a revoke on the box) leaves the new key the computer's only one: the swap is
    // completed instead, the computer managed and the keys the full key made revoked with it.
    if (row.new_key_id && this.deps.auth.getKey(row.old_key_id)?.revokedAt != null) {
      this.log(`${row.env_id}: its full key is gone, so the swap is completed; key ${row.new_key_id} stays`)
      return void this.complete(row)
    }
    if (row.new_key_id) {
      this.deps.auth.revokeKey(row.new_key_id)
      this.deps.bindings.dropSwapped(row.env_id, row.new_key_id)
    }
    this.db.prepare(`UPDATE device_rekeys SET phase = ?, ended_at = ? WHERE id = ? AND phase IN ('offered', 'claimed')`).run(phase, this.now(), row.id)
    this.log(`${row.env_id} (${row.name}): the swap ${phase === 'expired' ? 'ran out' : 'was ended'}; key ${row.old_key_id} stays`)
    this.tell(row.id)
  }

  private tell(id: string): void {
    const row = this.row(id)
    if (row) this.deps.toGiver({ push: 'device-rekey', swap: recordOf(row) })
    // Only an end moves a kind: a claim's binding is not the computer's until the swap is done.
    if (row && row.phase !== 'offered' && row.phase !== 'claimed' && row.new_key_id) this.deps.kindMoved?.(row.env_id)
  }
}

// ── the giver ────────────────────────────────────────────────────────

/** How long his press waits for the swap before it answers "under way". */
export const REKEY_WAIT_MS = 60_000

export interface GiverRekeysDeps {
  box: () => { envId: string; origin: string; request: <T>(method: string, params?: unknown) => Promise<T> } | null
  computers: Pick<GiverDevices, 'list' | 'add' | 'activate' | 'firstManifestAfterAck'>
  environmentId: string
  giverName: () => string
  log?: (line: string) => void
}

/**
 * The giver's half: his press asks the box, then waits for the swap's news (`device-rekey`). A swap the box says is done
 * is kept as a managed computer with no accounts, and its activate letter goes; the first (empty) manifest follows its ack.
 * A giver that missed the news finds the swap at its next catch-up, kept only while the box still binds that identity.
 */
export class GiverRekeys {
  private readonly waiting = new Map<string, (outcome: RekeyOutcome) => void>()

  constructor(private readonly deps: GiverRekeysDeps) {}

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[rekey] ${l}`)))(line)
  }

  private link() {
    const box = this.deps.box()
    if (!box) throw new Error('This Mac is not linked to the box')
    return box
  }

  preview(envId: string): Promise<RekeyPreview> {
    return this.link().request<RekeyPreview>('devices.rekey', { op: 'preview', envId })
  }

  /** His press: the swap starts, and the answer waits for it to finish, end, or the minute to run out. */
  async start(params: RekeyStart, waitMs = REKEY_WAIT_MS): Promise<RekeyOutcome> {
    const box = this.link()
    const { rekeyId, expiresAt } = await box.request<{ rekeyId: string; expiresAt: number }>('devices.rekey', { op: 'start', ...params, giver: { envId: this.deps.environmentId, name: this.deps.giverName() } })
    return new Promise<RekeyOutcome>((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(rekeyId)
        resolve({ state: 'waiting', expiresAt })
      }, waitMs)
      timer.unref?.()
      this.waiting.set(rekeyId, (outcome) => {
        clearTimeout(timer)
        this.waiting.delete(rekeyId)
        resolve(outcome)
      })
    })
  }

  /** The box's `device-rekey` push. */
  async heard(swap: RekeyRecord): Promise<void> {
    // His press hears the outcome even when keeping the computer here fails; catch-up keeps it later.
    if (swap.phase === 'done') await this.keep(swap).catch((err) => this.log(`${swap.name} not kept yet (${(err as Error).message})`))
    const outcome: RekeyOutcome | null =
      swap.phase === 'done' ? { state: 'done' }
      : swap.phase === 'expired' ? { state: 'ended', why: 'The PC did not finish within 15 minutes. Its key is unchanged.' }
      : swap.phase === 'aborted' ? { state: 'ended', why: 'The change was stopped. Its key is unchanged.' }
      : null
    if (outcome) this.waiting.get(swap.rekeyId)?.(outcome)
  }

  /** The box link came up: a finished swap this Mac never kept is kept now, while the box still binds it. */
  async catchUp(): Promise<void> {
    const box = this.deps.box()
    if (!box) return
    const [{ swaps }, { bindings }] = await Promise.all([box.request<{ swaps: RekeyRecord[] }>('devices.rekey', { op: 'list' }), box.request<{ bindings: DeviceBinding[] }>('devices.list', {})])
    for (const swap of swaps) {
      if (swap.phase !== 'done') continue
      const b = bindings.find((x) => x.envId === swap.envId)
      if (b && (b.state === 'active' || b.state === 'stopped') && b.generation === swap.generation && b.identity.signPublic === swap.identity?.signPublic) await this.keep(swap)
    }
  }

  private async keep(swap: RekeyRecord): Promise<void> {
    const box = this.deps.box()
    if (!box || !swap.identity || !swap.generation) return
    if (this.deps.computers.list().some((c) => c.envId === swap.envId && c.generation === swap.generation)) return
    this.deps.computers.add({ envId: swap.envId, name: swap.name, identity: swap.identity, generation: swap.generation, accounts: false, kind: 'managed', managed: swap.managed })
    this.deps.computers.firstManifestAfterAck(swap.envId)
    await this.deps.computers.activate(swap.envId, { box: { envId: box.envId, origin: box.origin }, giver: { envId: this.deps.environmentId, name: this.deps.giverName() } })
    this.log(`${swap.name} (${swap.envId}) kept as a managed computer, managed by ${swap.managed.by}`)
  }
}
