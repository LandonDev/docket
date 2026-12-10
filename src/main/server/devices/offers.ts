import type { DatabaseSync } from 'node:sqlite'
import type { DevicesPush, GiverRecord } from '@shared/contract-devices'
import { OFFER_CAP, OFFER_TTL_MS, offerFresh, offerSignedBy, type Offer } from '@shared/devices/offer'
import type { DeviceBindings } from './binding'

/**
 * The box's half of a sign-in offered by one of his own computers
 * (docs/agents/pc-setup.md "A sign-in from one of his own computers"). A
 * proved socket of a live binding of kind `own` posts an offer sealed to the
 * giver (`devices.offer`); a given or managed computer is refused by its kind
 * here, whatever it sends. The box checks the computer's signature against
 * its binding and that the offer is sealed to the giver on file, keeps it in
 * `device_offers` (at most OFFERS_PER_COMPUTER a computer, OFFER_TTL_MS at
 * most, one issued in that time) and tells the giver's sockets (`device-offer`). It never reads the
 * account. The giver lists them (`devices.offers`) and ends one on his press
 * (`devices.offers` with `done`), `give`.
 */

export const OFFERS_PER_COMPUTER = 8
export { OFFER_TTL_MS }

export interface OffersDeps {
  bindings: Pick<DeviceBindings, 'get'>
  giver: () => GiverRecord | null
  toGiver: (push: DevicesPush) => void
  now?: () => number
  log?: (line: string) => void
}

export interface OfferRow {
  id: string
  envId: string
  offer: Offer
  at: number
}

export class DeviceOffers {
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(
    private readonly db: DatabaseSync,
    private readonly deps: OffersDeps
  ) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.log(`[devices] ${line}`))
  }

  /** devices.offer (the computer's proved socket, `envId` the env its proof bound). Throws `refused: …` for every rule it breaks. */
  offer(envId: string, offer: unknown): { ok: true } {
    const binding = this.deps.bindings.get(envId)
    if (!binding || binding.state !== 'active') throw new Error(`refused: ${envId} is not live here`)
    if (binding.computerKind !== 'own') throw new Error(`refused: only one of his own computers offers a sign-in; ${envId} is ${binding.computerKind}`)
    if (!offerSignedBy(offer, binding.identity.signPublic)) throw new Error('refused: the offer is not signed by this computer')
    if (offer.header.from !== envId) throw new Error('refused: an offer names its own computer')
    if (!offerFresh(offer.header.issuedAt, this.now())) throw new Error('refused: the offer is out of date')
    const giver = this.deps.giver()
    if (!giver?.identity.sealPublic) throw new Error('refused: no giver on file')
    if (offer.header.toKey !== giver.identity.sealPublic) throw new Error('refused: the offer is sealed to another key')
    const raw = JSON.stringify(offer)
    if (Buffer.byteLength(raw) > OFFER_CAP) throw new Error(`refused: the offer is over ${OFFER_CAP} bytes`)
    const same = this.db.prepare(`SELECT env_id FROM device_offers WHERE id = ?`).get(offer.header.id) as { env_id: string } | undefined
    if (same) {
      if (same.env_id !== envId) throw new Error('refused: that offer id is taken')
      return { ok: true }
    }
    const count = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM device_offers WHERE env_id = ?`).get(envId) as { n: number }).n)
    if (count >= OFFERS_PER_COMPUTER) throw new Error(`refused: ${OFFERS_PER_COMPUTER} offers from ${envId} wait for the giver`)
    this.db.prepare(`INSERT INTO device_offers (id, env_id, offer, at) VALUES (?, ?, ?, ?)`).run(offer.header.id, envId, raw, this.now())
    this.log(`${envId}: a sign-in offered to the giver`)
    this.deps.toGiver({ push: 'device-offer', envId })
    return { ok: true }
  }

  /** devices.offers (give): every offer still waiting from a computer that is still one of his own. */
  list(): { offers: OfferRow[] } {
    this.sweep()
    const rows = this.db.prepare(`SELECT id, env_id, offer, at FROM device_offers ORDER BY at`).all() as { id: string; env_id: string; offer: string; at: number }[]
    return { offers: rows.map((r) => ({ id: r.id, envId: r.env_id, offer: JSON.parse(r.offer) as Offer, at: r.at })) }
  }

  /** devices.offers with `done` (give): the giver took or declined it. */
  done(id: string): { ok: true } {
    this.db.prepare(`DELETE FROM device_offers WHERE id = ?`).run(id)
    return { ok: true }
  }

  /** Offers past their time, and those of a computer that is no longer a live one of his own, go. */
  sweep(): number {
    let n = Number(this.db.prepare(`DELETE FROM device_offers WHERE at < ?`).run(this.now() - OFFER_TTL_MS).changes)
    const envs = this.db.prepare(`SELECT DISTINCT env_id FROM device_offers`).all() as { env_id: string }[]
    for (const { env_id } of envs) {
      const b = this.deps.bindings.get(env_id)
      if (!b || b.state !== 'active' || b.computerKind !== 'own') n += Number(this.db.prepare(`DELETE FROM device_offers WHERE env_id = ?`).run(env_id).changes)
    }
    return n
  }
}
