import { vault } from 'aliax-core'
import { ADDON_SERVICE } from '@shared/addonGrant'
import { peerProofPayload, rekeyClaimPayload, type RekeyOffer } from '@shared/contract-devices'
import { canonicalJson, signBytes } from '@shared/devices/keys'
import { HostError } from '../remote/environments'
import { PeerRefusal } from '../remote/peerCalls'
import type { GivenComputer, SecretStore } from './given'
import type { DeviceIdentities } from './identity'

/**
 * The computer's half of a swap (devices/rekey.ts has the box's): a computer on an old full key takes the device key the
 * box offers and moves its box link onto it, keeping its env id and its saved routes. Nothing is asked at its screen.
 *
 * 1. `device-rekey-offer` on the box's link, while this computer holds no pins (it was never given): it signs a claim with
 *    its device identity (made now if it had none) and sends devices.rekeyStep's `claim` on that same link.
 * 2. The key the box answers goes into the vault at once (`~device-rekey`), so a restart from here on resumes the swap.
 * 3. A second socket with the new key proves it (`devices.challenge`, then `prove`), then `finish`:
 *    the box revokes the full key.
 * 4. Only then the pins are written (given.ts `pinGiver`), which seals the box's saved row onto the new key; the row takes
 *    the device key's caps from the box's hello, and the links open again under it. The vault's swap record goes last.
 *
 * Until 4 the saved row still holds the full key, so a swap that ends early leaves this computer on it. The record goes
 * only when the box refuses the new key itself (the swap ended undone and its key was revoked, or the computer was
 * removed): any other failure, the box's own included, is tried again, since once the box finished the new key is the
 * only one this computer has. Step 4 is tried again until it lands, and again at the next start.
 */

export const REKEY_SECRET = '~device-rekey'
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000]

interface Held {
  v: 1
  rekeyId: string
  box: { envId: string; origin: string }
  giver: RekeyOffer['giver']
  key: string
  generation: number
  expiresAt: number
}

export const vaultRekeyStore: SecretStore = {
  read: () => vault.readSecret(ADDON_SERVICE, REKEY_SECRET),
  write: (raw) => vault.saveSecret(ADDON_SERVICE, REKEY_SECRET, raw, 'sync'),
  clear: () => vault.deleteProfile(ADDON_SERVICE, REKEY_SECRET)
}

type Request = <T>(method: string, params?: unknown) => Promise<T>

export interface RekeyHereDeps {
  environmentId: string
  identity: Pick<DeviceIdentities, 'keys' | 'publicIdentity'>
  given: Pick<GivenComputer, 'pins' | 'pinGiver'>
  held?: SecretStore
  /** The connected link to a saved host, on the key its row holds now. */
  link: (envId: string) => Request | null
  /** The saved host's first route, for the pins (the farewell route reads it). */
  originOf: (envId: string) => string | null
  /** A second socket to the host under another key, opened and waiting for calls. */
  openProbe: (envId: string, key: string) => Promise<{ request: Request; close: () => void }>
  /** The saved row takes the caps of the key it reads now, and the links open again under it. */
  resave: (envId: string) => Promise<void>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  log?: (line: string) => void
}

/** The box refused the claim itself: nothing is held yet, so the offer is let go. */
const refused = (err: unknown): boolean => err instanceof PeerRefusal || (err instanceof HostError && err.reason === 'unauthorized')
/** The box no longer takes the new key: the swap ended undone (or the computer was removed), and the record may go. */
const keyEnded = (err: unknown): boolean => err instanceof HostError && err.reason === 'unauthorized'

export class RekeyHere {
  private running: Promise<boolean> | null = null

  constructor(private readonly deps: RekeyHereDeps) {}

  private get store(): SecretStore {
    return this.deps.held ?? vaultRekeyStore
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[rekey] ${l}`)))(line)
  }

  private read(): Held | null {
    try {
      const raw = this.store.read()
      const h = raw ? (JSON.parse(raw) as Held) : null
      return h?.v === 1 && h.key && h.rekeyId ? h : null
    } catch {
      return null
    }
  }

  private drop(): void {
    try {
      this.store.clear()
    } catch {
      // a locked vault holds it; the next resume reads a key the box no longer takes and drops it then
    }
  }

  /** The box's push. True when it was this module's. */
  onPeerPush(from: string, push: { push: string }): boolean {
    if (push.push !== 'device-rekey-offer') return false
    void this.take(from, push as unknown as RekeyOffer & { push: string }).catch((err) => this.log(`the offer from ${from} was not taken (${(err as Error).message})`))
    return true
  }

  /** Steps 1 and 2, then the rest. Answers whether the swap finished. */
  take(from: string, offer: RekeyOffer): Promise<boolean> {
    if (this.running) return this.running
    const run = this.claim(from, offer).finally(() => {
      this.running = null
    })
    this.running = run
    return run
  }

  private async claim(from: string, offer: RekeyOffer): Promise<boolean> {
    if (this.deps.given.pins()) return this.refuse('this computer is set up from a giver already')
    if (offer.box.envId !== from) return this.refuse(`the offer names ${offer.box.envId}, not the host it came from`)
    if (offer.expiresAt <= this.now()) return this.refuse('the offer has ended')
    const request = this.deps.link(from)
    if (!request) return this.refuse('the link to the box is not up')
    const origin = this.deps.originOf(from)
    if (!origin) return this.refuse('the box has no saved route')
    const identity = this.deps.identity.publicIdentity()
    const envId = this.deps.environmentId
    const signature = signBytes(this.deps.identity.keys().signPrivate, Buffer.from(canonicalJson(rekeyClaimPayload({ rekeyId: offer.rekeyId, envId, identity }))))
    // A lost answer is asked again: the box answers the same key id under a new secret.
    let answer: { keyId: string; key: string; generation: number }
    for (let i = 0; ; i++) {
      try {
        answer = await request('devices.rekeyStep', { op: 'claim', rekeyId: offer.rekeyId, envId, identity, signature })
        break
      } catch (err) {
        if (refused(err) || i >= 2) throw err
        await this.sleep(RETRY_MS[i])
      }
    }
    const held: Held = { v: 1, rekeyId: offer.rekeyId, box: { envId: from, origin }, giver: offer.giver, key: answer.key, generation: answer.generation, expiresAt: offer.expiresAt }
    this.store.write(JSON.stringify(held))
    this.log(`claimed a device key (${answer.keyId}) from ${from}; proving it`)
    return this.tries(held)
  }

  private sleep(ms: number): Promise<void> {
    return (this.deps.sleep ?? ((t) => new Promise((r) => setTimeout(r, t))))(ms)
  }

  private refuse(why: string): boolean {
    this.log(`offer not taken: ${why}`)
    return false
  }

  /** Boot: a swap the last run did not finish goes on; one whose pins were written goes on from step 4. */
  resume(): Promise<boolean> | null {
    const held = this.read()
    if (!held) return null
    return this.finish(held, this.deps.given.pins()?.boxKey === held.key)
  }

  private finish(held: Held, proved = false): Promise<boolean> {
    if (this.running) return this.running
    const run = (proved ? this.settle(held) : this.tries(held)).finally(() => {
      this.running = null
    })
    this.running = run
    return run
  }

  private async tries(held: Held): Promise<boolean> {
    for (let i = 0; ; i++) {
      try {
        await this.prove(held)
        break
      } catch (err) {
        if (keyEnded(err)) {
          this.drop()
          this.log(`the swap ended without finishing (${(err as Error).message}); the full key stays`)
          return false
        }
        this.log(`the swap's proof is tried again (${(err as Error).message})`)
        await this.sleep(RETRY_MS[Math.min(i, RETRY_MS.length - 1)])
      }
    }
    return this.settle(held)
  }

  /** Step 4, until it lands: the pins, then the saved row and the links. */
  private async settle(held: Held): Promise<boolean> {
    for (let i = 0; ; i++) {
      try {
        // Every time, though the pins may hold the key already: pinGiver writes them before it seals the row, and the same
        // pins again change nothing but the seal.
        await this.deps.given.pinGiver({ giver: held.giver, box: held.box, boxKey: held.key, generation: held.generation })
        await this.deps.resave(held.box.envId)
        break
      } catch (err) {
        // The box refuses the new key now (the computer was removed meanwhile): Remove's own path takes it from here.
        if (keyEnded(err)) {
          this.drop()
          this.log(`the box no longer takes the new key (${(err as Error).message}); the swap's record goes`)
          return false
        }
        this.log(`the new key is not saved yet (${(err as Error).message}); trying again`)
        await this.sleep(RETRY_MS[Math.min(i, RETRY_MS.length - 1)])
      }
    }
    this.drop()
    this.log(`swapped: the box link now holds a device key (generation ${held.generation})`)
    return true
  }

  /** Step 3, on a socket of its own. */
  private async prove(held: Held): Promise<void> {
    const keyId = /^tc_([A-Za-z0-9_-]+)\./.exec(held.key)?.[1]
    if (!keyId) throw new PeerRefusal('the key the box answered is not a key')
    const probe = await this.deps.openProbe(held.box.envId, held.key)
    try {
      const { nonce } = await probe.request<{ nonce: string }>('devices.challenge', {})
      const proof = signBytes(this.deps.identity.keys().signPrivate, Buffer.from(canonicalJson(peerProofPayload({ nonce, from: this.deps.environmentId, keyId }))))
      await probe.request('devices.rekeyStep', { op: 'prove', rekeyId: held.rekeyId, proof })
      await probe.request('devices.rekeyStep', { op: 'finish', rekeyId: held.rekeyId })
    } finally {
      probe.close()
    }
  }
}
