import { createHash } from 'node:crypto'
import { canonicalJson, openSealed, sealTo, signBytes, verifyBytes } from './keys'

/**
 * A sign-in one of his own computers offers the giver (docs/agents/pc-setup.md
 * "A sign-in from one of his own computers"): one account, sealed to the
 * giver's seal key (which the computer read from the giver's signed manifest,
 * never from the box) and signed by the computer's device key. The box sees
 * who offered and nothing of the account; it checks the signature against the
 * computer's binding and keeps the offer until the giver takes or declines it.
 * The giver opens it, checks the signature against its own record of the
 * computer, and adds the account only on his press.
 *
 * Only a static grant is offered (a Claude one-year token, Muse's login, a
 * Meta key): a grant with a refresh token would leave two computers
 * refreshing it, so it stays on the computer that made it.
 */

export const OFFER_CAP = 64 * 1024
/** An offer lives this long: the box drops it, and the giver refuses one issued earlier. */
export const OFFER_TTL_MS = 30 * 86_400_000
/** How far ahead of the giver's clock an offer's time may be. */
export const OFFER_SKEW_MS = 10 * 60_000
/** Its own key-derivation label: an offer never opens as a letter, nor a letter as an offer. */
const OFFER_SEAL_LABEL = 'tempcode device offer v1'
/** The services an own computer may offer, as the giver gives them (giverDevices.ts). */
export const OFFER_SERVICES: ReadonlySet<string> = new Set(['claude-code', 'meta', 'muse-code'])

export interface OfferHeader {
  v: 1
  /** One account's offer from one computer has one id (`offerId`): a post sent again is the same offer. */
  id: string
  /** The offering computer's env id and its device signing key. */
  from: string
  fromKey: string
  /** The giver's seal key, from the computer's newest manifest. */
  toKey: string
  issuedAt: number
}

/** The account as it crosses: aliax-core's Transfer of a static grant. */
export interface OfferAccount {
  service: string
  mode: 'access'
  profile: {
    name: string
    accountId: string
    email?: string
    nickname?: string
    color?: string
    createdAt: number
    static: true
    owner: null
  }
  blob: string
  expiresAt: number | null
}

export interface Offer {
  header: OfferHeader
  ephemeral: string
  sealed: string
  signature: string
}

export type OfferRefusal = 'malformed' | 'wrong-addressee' | 'wrong-sender' | 'bad-signature' | 'unreadable'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const only = (v: Record<string, unknown>, fields: readonly string[]): boolean => Object.keys(v).every((k) => fields.includes(k))
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const optStr = (v: unknown, max: number): boolean => v === undefined || (typeof v === 'string' && v.length <= max)
const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** A vault name: never one of the bare secrets (`~…`) the vault keeps beside profiles. */
const vaultName = (v: unknown): v is string => str(v, 200) && !v.startsWith('~')

/** The id of one account's offer from one computer. */
export const offerId = (from: string, service: string, accountId: string): string => createHash('sha256').update(canonicalJson({ offer: [from, service, accountId] })).digest('base64url').slice(0, 32)

/** Whether an offer's time is inside its life, by the reader's clock. */
export const offerFresh = (issuedAt: number, now: number): boolean => issuedAt >= now - OFFER_TTL_MS && issuedAt <= now + OFFER_SKEW_MS

export function isOfferHeader(v: unknown): v is OfferHeader {
  return isRecord(v) && only(v, ['v', 'id', 'from', 'fromKey', 'toKey', 'issuedAt']) && v.v === 1 && str(v.id, 64) && str(v.from, 64) && str(v.fromKey, 200) && str(v.toKey, 200) && time(v.issuedAt)
}

export function isOffer(v: unknown): v is Offer {
  return isRecord(v) && only(v, ['header', 'ephemeral', 'sealed', 'signature']) && isOfferHeader(v.header) && str(v.ephemeral, 200) && str(v.sealed, OFFER_CAP) && str(v.signature, 200)
}

/** A static grant of a service the giver gives, and nothing else: no owner, no refresh holder. */
export function isOfferAccount(v: unknown): v is OfferAccount {
  if (!isRecord(v) || !only(v, ['service', 'mode', 'profile', 'blob', 'expiresAt'])) return false
  if (!str(v.service, 40) || !OFFER_SERVICES.has(v.service) || v.mode !== 'access' || !str(v.blob, OFFER_CAP) || !(v.expiresAt === null || time(v.expiresAt))) return false
  const p = v.profile
  return (
    isRecord(p) &&
    only(p, ['name', 'accountId', 'email', 'nickname', 'color', 'createdAt', 'static', 'owner']) &&
    vaultName(p.name) &&
    str(p.accountId, 200) &&
    (p.email === undefined || str(p.email, 320)) &&
    optStr(p.nickname, 200) &&
    optStr(p.color, 40) &&
    time(p.createdAt) &&
    p.static === true &&
    p.owner === null
  )
}

/** What the device key signs: kept apart from a letter's and an ack's bytes by its own wrapper. */
const signedBytes = ({ header, ephemeral, sealed }: Omit<Offer, 'signature'>): Buffer => Buffer.from(canonicalJson({ offer: { header, ephemeral, sealed } }))

export function sealOffer(header: OfferHeader, account: OfferAccount, signPrivate: string): Offer {
  if (!isOfferHeader(header) || !isOfferAccount(account)) throw new Error('Could not seal offer')
  const box = sealTo(header.toKey, Buffer.from(canonicalJson(account)), Buffer.from(canonicalJson({ offer: header })), OFFER_SEAL_LABEL)
  const unsigned = { header, ...box }
  return { ...unsigned, signature: signBytes(signPrivate, signedBytes(unsigned)) }
}

/** The box's check: well formed and signed by the key it names. */
export function offerSignedBy(offer: unknown, signPublic: string): offer is Offer {
  try {
    return isOffer(offer) && offer.header.fromKey === signPublic && verifyBytes(signPublic, signedBytes(offer), offer.signature)
  } catch {
    return false
  }
}

export function openOffer(
  offer: unknown,
  me: { sealPublic: string; sealPrivate: string },
  sender: { envId: string; signPublic: string }
): { ok: true; header: OfferHeader; account: OfferAccount } | { ok: false; reason: OfferRefusal } {
  try {
    if (!isOffer(offer)) return { ok: false, reason: 'malformed' }
    const { header } = offer
    if (header.toKey !== me.sealPublic) return { ok: false, reason: 'wrong-addressee' }
    if (header.from !== sender.envId || header.fromKey !== sender.signPublic) return { ok: false, reason: 'wrong-sender' }
    if (!verifyBytes(sender.signPublic, signedBytes(offer), offer.signature)) return { ok: false, reason: 'bad-signature' }
    const plain = openSealed(me.sealPrivate, me.sealPublic, offer, Buffer.from(canonicalJson({ offer: header })), OFFER_SEAL_LABEL)
    if (plain === null) return { ok: false, reason: 'unreadable' }
    const account: unknown = JSON.parse(plain.toString('utf8'))
    if (!isOfferAccount(account)) return { ok: false, reason: 'malformed' }
    // The id is the account's: a box that files one offer under another's id is caught here.
    if (header.id !== offerId(header.from, account.service, account.profile.accountId)) return { ok: false, reason: 'malformed' }
    return { ok: true, header, account }
  } catch {
    return { ok: false, reason: 'malformed' }
  }
}
