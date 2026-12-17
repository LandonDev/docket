import { z } from 'zod'
import type { MethodCapability } from './capabilities'
import type { BoundKind, ManagedBy } from './computerKind'
import type { RunRow } from './setupRun'

// Computers set up from the giver (docs/agents/pc-setup.md): the giver's
// claim on the box, and later the mailbox of letters to given computers.

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

/** A computer's device identity: Ed25519 to sign, X25519 to be sealed to (src/shared/devices/keys.ts), base64url raw keys. */
export const DeviceIdentitySchema = z.object({ signPublic: z.string().min(1).max(64), sealPublic: z.string().min(1).max(64) })
export type DeviceIdentity = z.infer<typeof DeviceIdentitySchema>

/** What a setup link gives (the setup dialog's rows; the link to the box is always given). */
export const SetupItemsSchema = z.object({ accounts: z.boolean(), lifeos: z.boolean(), reader: z.boolean(), folders: z.boolean() })
/** A computer's kind as his press names it (shared/computerKind.ts): given, one of his own, or managed by someone else. */
export const SetupKindSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('given') }),
  z.object({ kind: z.literal('own') }),
  z.object({ kind: z.literal('managed'), by: z.string().trim().min(1).max(80), sector: z.string().trim().min(1).max(40) })
])
export type SetupKind = z.infer<typeof SetupKindSchema>
export type SetupItems = z.infer<typeof SetupItemsSchema>

export interface GiverRecord {
  keyId: string
  identity: DeviceIdentity
  /** The giver's name as it said it ("Landon's MacBook"). */
  name: string
  at: number
}

/** A letter as it crosses the wire (shared/devices/envelope.ts `Letter`); openLetter validates it whole, so this only bounds it. */
export const LetterWireSchema = z.object({
  header: z.record(z.string(), z.unknown()),
  ephemeral: z.string().max(200),
  sealed: z.string().max(400_000),
  signature: z.string().max(200)
})

/** A sign-in offered to the giver as it crosses the wire (shared/devices/offer.ts `Offer`); the box and the giver check it whole. */
export const OfferWireSchema = z.object({
  header: z.record(z.string(), z.unknown()),
  ephemeral: z.string().max(200),
  sealed: z.string().max(70_000),
  signature: z.string().max(200)
})

/** A sign-in one of his own computers offered, as the giver's window shows it (devices/giverOffers.ts): never the secret. */
export interface OfferedSignIn {
  id: string
  /** The computer that offered it, and its name on the giver's list. */
  envId: string
  computer: string
  service: string
  account: string
  email: string | null
  at: number
}

/** A given computer's signed word that it applied a letter (devices/given.ts): what it holds now, by service and account id only. */
export const DeviceAckSchema = z.object({
  envId: z.string().min(1).max(64),
  letterId: z.string().min(1).max(64),
  seq: z.number().int().nonnegative(),
  /** sha256 hex of canonicalJson(header) of the letter applied. */
  digest: z.string().min(1).max(128),
  /** The given accounts it holds after the apply. */
  holds: z.array(z.object({ service: z.string().max(32), account: z.string().max(200) })).max(500),
  /** Its own sign-ins, made there before setup: listed, never touched. */
  own: z.array(z.object({ service: z.string().max(32), account: z.string().max(200) })).max(500),
  /** Set while its lease has run out and its given accounts are paused. */
  paused: z.boolean().optional(),
  at: z.number().int(),
  /** Ed25519 by the computer's device key over canonicalJson of every field above. */
  signature: z.string().min(1).max(200)
})
export type DeviceAck = z.infer<typeof DeviceAckSchema>

/** One given computer as the box keeps it (devices/mailbox.ts). */
export type BindingState = 'pending' | 'active' | 'stopped' | 'removing' | 'retired'
export interface DeviceBinding {
  envId: string
  keyId: string
  identity: DeviceIdentity
  generation: number
  name: string
  state: BindingState
  createdAt: number
  /** The newest verified letter's header seq and kind. */
  seq: number | null
  kind: string | null
  /** The newest ack, verified against the binding's key. */
  ack: DeviceAck | null
  lastSeenAt: number | null
  removalId: string | null
  retiredAt: number | null
  /** Its kind (shared/computerKind.ts), set only by the giver's devices.kind. */
  computerKind: BoundKind
  /** Who administers it, for a managed computer; else null. */
  managed: ManagedBy | null
}

/** The computer's steps, in order (devices/setup/useLink.ts). */
export const SETUP_STEPS = ['link', 'allow', 'accounts', 'lifeos', 'work', 'folders'] as const
export type SetupStepName = SetupStep
export type SetupStepState = SetupStepRow['state']

/** Written once into the window's storage on the computer (lib/appearance.ts, lib/models.ts). */
export interface SetupSeeds {
  appearance?: { code?: 'dark' | 'light' | 'system'; work?: 'dark' | 'light' | 'system' }
  defaultModels?: Record<string, string>
  work?: boolean
}

/** His press on the giver: which computer, who manages it, its Work job, and whether its key stops at edits. */
export const RekeyStartSchema = z.object({
  envId: z.string().min(1).max(64),
  by: z.string().trim().min(1).max(80),
  sector: z.string().trim().min(1).max(40),
  /** The narrower key: no `approve`, so the threads its window starts stop at edits. */
  narrow: z.boolean()
})
export type RekeyStart = z.infer<typeof RekeyStartSchema>

/** A swap's phase on the box (devices/rekey.ts): offered down the socket, claimed by the computer, then done or ended. */
export type RekeyPhase = 'offered' | 'claimed' | 'done' | 'aborted' | 'expired'

/** What the dialog lists before his press: the keys that end, or why the swap cannot run. */
export interface RekeyPreview {
  envId: string
  name: string
  /** The full key the computer holds now, and every live key it made. */
  keys: { id: string; name: string }[]
  /** Set when the swap cannot run now (not linked, not a full key, a swap under way). */
  refusal: string | null
}

/** One swap as the box keeps it. `identity` and `generation` once the computer claimed. */
export interface RekeyRecord {
  rekeyId: string
  envId: string
  name: string
  phase: RekeyPhase
  narrow: boolean
  managed: ManagedBy
  startedAt: number
  expiresAt: number
  endedAt: number | null
  identity: DeviceIdentity | null
  generation: number | null
}

/** What his press came to: done, ended (with why), or still under way when the minute ran out. */
export type RekeyOutcome = { state: 'done' } | { state: 'ended'; why: string } | { state: 'waiting'; expiresAt: number }

/** The offer the box pushes down the full key's own socket. */
export interface RekeyOffer {
  rekeyId: string
  /** Whose letters the computer will open: the giver's signing key, from the box's giver record. */
  giver: { signPublic: string; name: string; envId: string }
  box: { envId: string }
  expiresAt: number
}

/** A swap ends if not done this long after his press: two live keys never outlast it. */
export const REKEY_TTL_MS = 15 * 60_000

export const DevicesRequestSchemas = [
  /** → { giver }: the Mac's first link after the upgrade (remote; admin, a key made before the upgrade). */
  request('devices.claimGiver', z.object({ identity: DeviceIdentitySchema, name: z.string().min(1).max(120), proof: z.string().max(200).optional() })),
  /** → { giver | null, upgradeAt | null }: who the giver is, for /ui and the Computers list. */
  z.object({ id: z.string(), method: z.literal('devices.giver'), params: z.object({}).optional() }),
  /** → { giver | null }: the box's own say, tc-local only (keyId null clears it). */
  request('devices.setGiver', z.object({ keyId: z.string().nullable(), name: z.string().min(1).max(120).optional() })),
  /** → { nonce }: a device key's socket asks once, then proves it in peer.register's `proof` (devices/binding.ts). */
  z.object({ id: z.string(), method: z.literal('devices.challenge'), params: z.object({}).optional() }),
  /**
   * → { binding }: the giver binds a computer (give): the pending key becomes its device key, at this
   * generation; a retired env id, or one bound under another identity, is refused.
   */
  request(
    'devices.activate',
    z.object({ envId: z.string().min(1).max(64), keyId: z.string().min(1).max(64), identity: DeviceIdentitySchema, generation: z.number().int().positive(), name: z.string().min(1).max(120) })
  ),
  /** → { ok, superseded }: a letter for one computer (give); the box checks the giver's signature before it reads the header. */
  request('devices.post', z.object({ letter: LetterWireSchema })),
  /** → { letter | null, removal | null }: the newest letter for the calling computer (its proved socket only). */
  z.object({ id: z.string(), method: z.literal('devices.mail'), params: z.object({}).optional() }),
  /**
   * → { ticket, expiresIn }: a ticket minted on a given computer's proved socket (its main process's
   * link), so the socket its window opens with it starts proved; a bearer alone never mints one.
   */
  z.object({ id: z.string(), method: z.literal('devices.ticket'), params: z.object({}).optional() }),
  /** → { ok }: the calling computer's signed ack of a letter it applied. */
  request('devices.ack', z.object({ ack: DeviceAckSchema })),
  /** → { ok }: one of his own computers offers the giver a sign-in of its own, sealed to it (its proved socket; the box refuses any other kind). */
  request('devices.offer', z.object({ offer: OfferWireSchema })),
  /** → { offers }: every sign-in offered and still waiting, after `done` (one the giver took or declined) goes (give). */
  z.object({ id: z.string(), method: z.literal('devices.offers'), params: z.object({ done: z.string().min(1).max(64).optional() }).optional() }),
  /** → { bindings }: every computer the box binds, for the giver's Computers list (give; admin reads too). */
  z.object({ id: z.string(), method: z.literal('devices.list'), params: z.object({}).optional() }),
  /**
   * → { removalId, wrote }: Remove (give): the box persists the removal, puts the key in farewell (its sockets,
   * lanes and tickets closed with FAREWELL_CLOSE, queued calls cancelled), and retires the binding
   * everywhere; the key is revoked on the computer's receipt at /api/farewell, or after 30 days. Its threads
   * waiting in line on any computer leave it; `wrote` names what it last wrote that stays (devices/farewell.ts).
   */
  request('devices.remove', z.object({ envId: z.string().min(1).max(64) })),
  /**
   * → { binding }: the giver marks a computer given, one of his own or managed (give); managed names who
   * administers it and the one Work sector it serves. No key sets its own kind; every rule on the box reads the
   * binding, and `own` holds while it says so (capabilities.ts, shared/ownCaps.ts).
   */
  request(
    'devices.kind',
    z.discriminatedUnion('kind', [
      z.object({ envId: z.string().min(1).max(64), kind: z.literal('given') }),
      z.object({ envId: z.string().min(1).max(64), kind: z.literal('own') }),
      z.object({ envId: z.string().min(1).max(64), kind: z.literal('managed'), by: z.string().trim().min(1).max(80), sector: z.string().trim().min(1).max(40) })
    ])
  ),
  // The swap of an old full key for a managed computer's device key (devices/rekey.ts; several-computers.md "A full key
  // swapped in place"): one method a side, each step an `op`, so the request union stays within what TypeScript can hold.
  /**
   * The giver's (give; `abort` also `tc-local` on the box): `preview` → RekeyPreview, the keys that end or why it cannot
   * run; `start` → { rekeyId, expiresAt }, the offer down the computer's own socket; `list` → { swaps: RekeyRecord[] };
   * `abort` → { ended }, a swap not yet done ends, its new key with it, the full key stays.
   */
  request(
    'devices.rekey',
    z.discriminatedUnion('op', [
      z.object({ op: z.literal('preview'), envId: z.string().min(1).max(64) }),
      RekeyStartSchema.extend({ op: z.literal('start'), giver: z.object({ envId: z.string().min(1).max(64), name: z.string().min(1).max(120) }) }),
      z.object({ op: z.literal('list') }),
      z.object({ op: z.literal('abort'), envId: z.string().min(1).max(64) })
    ])
  ),
  /**
   * The computer's: `claim` → { keyId, key, generation } on the full key's registered socket; `prove` → { ok } on a socket
   * of the new key after devices.challenge, never registering as a peer; `finish` → { revoked } on that proved socket.
   */
  request(
    'devices.rekeyStep',
    z.discriminatedUnion('op', [
      z.object({ op: z.literal('claim'), rekeyId: z.string().min(1).max(64), envId: z.string().min(1).max(64), identity: DeviceIdentitySchema, signature: z.string().min(1).max(200) }),
      z.object({ op: z.literal('prove'), rekeyId: z.string().min(1).max(64), proof: z.string().min(1).max(200) }),
      z.object({ op: z.literal('finish'), rekeyId: z.string().min(1).max(64) })
    ])
  ),
  /** The giver's own window (local): `preview` → RekeyPreview; `start` → RekeyOutcome, his press, waited for up to a minute. */
  request('devices.managed', z.discriminatedUnion('op', [z.object({ op: z.literal('preview'), envId: z.string().min(1).max(64) }), RekeyStartSchema.extend({ op: z.literal('start') })])),
  /** → { claim: SetupClaimRecord | null }: what the computer that used a setup link signed (give), for the giver to check against its own verifier. */
  request('devices.setupProof', z.object({ pairingId: z.string().min(1).max(64) })),
  // One setup record a computer on the box (devices/setup/run.ts, shared/setupRun.ts): the computer writes its own, the giver reads.
  /**
   * One method, by `op` (one row keeps the request union small enough for tsc): `put` → { ok, leftAt }, the checklist
   * `run` of the computer whose socket proved its id, never another's; `get` → { runs: SetupRun[] }, every live
   * computer's or `envId`'s (a computer's own socket reads its own alone); `leave` → { run }, `envId` left or picked
   * up again (`left: false`), a computer its own, the giver any.
   */
  request(
    'devices.run',
    z.object({ op: z.enum(['put', 'get', 'leave']), run: z.unknown().optional(), envId: z.string().min(1).max(64).optional(), left: z.boolean().optional() })
  ),
  // The giver's own window (local): its Computers group in Settings → Hosts.
  /** → { computers: ComputerRow[], giver: GiverRecord | null }: what each computer holds and when it last synced. */
  z.object({ id: z.string(), method: z.literal('devices.computers'), params: z.object({}).optional() }),
  /** → { ok }: Stop, Start again, Remove, Retry on one computer's row. */
  /**
   * With `offer`, his press on a sign-in that computer offered (devices/giverOffers.ts): `add` or `decline` → { ok, reason? }.
   * The offers ride devices.computers' answer: a method of their own would push the request union past TypeScript's limit.
   */
  request('devices.computer', z.object({ envId: z.string().min(1).max(64), action: z.enum(['stop', 'start', 'remove', 'retry', 'add', 'decline']), offer: z.string().min(1).max(64).optional() })),
  /** → { ok }: his choice of a computer's kind on its page: the box's devices.kind, then a manifest tells the computer. */
  request('devices.setKind', z.object({ envId: z.string().min(1).max(64), kind: SetupKindSchema })),
  /** → { ok }: the giver's fence (devices/hostRules.ts): one of his own computers may start threads on this Mac. */
  request('devices.setOpen', z.object({ envId: z.string().min(1).max(64), on: z.boolean() })),
  /** → { ok }: one of his own computers may watch this Mac's screen, under this Mac's own watch switch (giverDevices.ts `watchOpen`). */
  request('devices.setWatch', z.object({ envId: z.string().min(1).max(64), on: z.boolean() })),
  /** → { ok }: his pick of a computer's accounts (`service:account`; null: every one), sent to it at once (devices/giverDevices.ts). */
  request('devices.setAccounts', z.object({ envId: z.string().min(1).max(64), accounts: z.array(z.string().min(1).max(200)).max(200).nullable() })),
  // The setup link (docs/agents/pc-setup.md "The setup link"), the giver's window (local).
  /** → { link, expiresAt, pairingId }: a link for one computer; the link is answered once and kept nowhere but the vault's secret. */
  request(
    'devices.setup.make',
    z.object({
      name: z.string().trim().min(1).max(80),
      items: SetupItemsSchema,
      workspaces: z.array(z.string().min(1).max(120)).max(200),
      /** Its kind, set on the box at Allow; given when absent. */
      kind: SetupKindSchema.optional()
    })
  ),
  /** → { ok }: Cancel: the pairing, its pending key and any claim end on the box; the secret goes. */
  request('devices.setup.cancel', z.object({ pairingId: z.string().min(1).max(64) })),
  /** → { ok, envId }: Allow on the notice: activate, the first letters, the workspaces. */
  request('devices.setup.allow', z.object({ pairingId: z.string().min(1).max(64) })),
  /** → { ok }: Remove on the notice before Allow: the same as Cancel. */
  request('devices.setup.deny', z.object({ pairingId: z.string().min(1).max(64) })),
  /** → { links: SetupLinkRow[] }: this Mac's open links, so a reloaded window shows the notice again. */
  z.object({ id: z.string(), method: z.literal('devices.setup.links'), params: z.object({}).optional() }),
  // The computer being set up (local).
  /** → SetupPeek: what a pasted link gives and from whom; nothing moves. */
  request('devices.setup.peek', z.object({ link: z.string().min(1).max(600) })),
  /** → { ok }: Set up this PC; the steps report as `device-setup` pushes. */
  request('devices.setup.start', z.object({ link: z.string().min(1).max(600) })),
  /** → SetupState | null: the steps, the words, the seeds. */
  z.object({ id: z.string(), method: z.literal('devices.setup.state'), params: z.object({}).optional() }),
  /** → { ok }: run a failed step again. */
  request('devices.setup.retry', z.object({ step: z.enum(['link', 'allow', 'accounts', 'lifeos', 'work', 'folders']) })),
  /** → { added }: the folders his pick named, into Files. */
  /**
   * The checklists, by `op`: `read` → { run: SetupRun | null }, `envId`'s as the box keeps it; `list` → { runs }, every
   * computer's on the box (Overview's "Setting up, 7 of 12"); `leave` → { ok }, left or picked up (`left: false`): with
   * `envId` the giver's of that computer, through the box, without it this computer's own; `launch` → { launch }, the
   * setup link Docket was opened with (`--setup-link`, `docket://setup`; devices/setup/launchLink.ts), taken once.
   */
  request('devices.setup.run', z.object({ op: z.enum(['read', 'list', 'leave', 'launch']), envId: z.string().min(1).max(64).optional(), left: z.boolean().optional() })),
  request('devices.setup.folders', z.object({ paths: z.array(z.string().min(1).max(1000)).min(1).max(50) })),
  /** → OverSshAnswer: the adder's own ssh runs install.sh on `target` (host or user@host) with the link (devices/setup/overSsh.ts). */
  request('devices.setup.ssh', z.object({ link: z.string().min(1).max(600), target: z.string().min(1).max(320) })),
  /**
   * A proof's seam (isolated instances with TEMP_CODE_E2E_DEVICES=1 only; scripts/e2e-given-computer.ts),
   * until the setup link (M4) does the same: `identity` this host's env id and public identity; on the giver
   * `give` (bind and activate a computer, then its first manifest) and `post` (a letter again); on a given
   * computer `pin` (pinGiver and the sealed box environment), `apply` (a letter fed in) and `state`.
   */
  request('devices.proof', z.object({ op: z.enum(['identity', 'give', 'post', 'pin', 'apply', 'state']), args: z.record(z.string(), z.unknown()).optional() }))
] as const

/** What the computer that used a setup link signed, as the box stored it (devices/setupPairings.ts). */
export interface SetupClaimRecord {
  pairingId: string
  name: string
  envId: string
  keyId: string
  identity: DeviceIdentity
  origin: string
  bundleDigest: string
  challenge: string
  proof: { verifierSig: string; deviceSig: string }
  generation: number
  at: number
}

/** One of the giver's links: open, its claim waiting for Allow, refused, allowed or ended. */
export interface SetupLinkRow {
  pairingId: string
  name: string
  expiresAt: number
  state: 'open' | 'asking' | 'refused' | 'allowed' | 'ended'
  words?: string[]
  reason?: string
}

/** What a pasted link gives, from whom, through which box. */
export interface SetupPeek {
  origin: string
  giver: string
  items: SetupItems
  expiresAt: number
}

export type SetupStep = 'link' | 'allow' | 'accounts' | 'lifeos' | 'work' | 'folders'
export interface SetupStepRow {
  step: SetupStep
  state: 'waiting' | 'working' | 'done' | 'failed'
  reason?: string
}
/** The computer's setup as its window draws it: only the steps the link gives (LifeOS's install on Windows alone). */
export interface SetupState {
  origin: string
  giver: string
  /** The three words, once the claim is made; the giver's notice shows the same. */
  words: string[] | null
  steps: SetupStepRow[]
  done: boolean
  /** The one checklist (shared/setupRun.ts): these steps, then its kind, each synced kind's first round and Ready for
   *  work, as the box keeps it too. Absent from a host before M1. */
  rows?: RunRow[]
  /** He left the checklist (here or on the giver): the first screen stays shut until it is picked up. */
  leftAt?: number | null
}

/** One row of the giver's Computers group: its own record merged with the box's binding and the newest ack. */
export interface ComputerRow {
  envId: string
  name: string
  state: 'active' | 'stopped' | 'removing' | 'retired'
  /** The given accounts it said it holds in its newest ack, by service and account id. */
  holds: { service: string; account: string }[]
  /** When its newest ack was made, or null before the first. */
  syncedAt: number | null
  /** Its lease ran out and its given accounts are paused there. */
  paused: boolean
  /** The giver's newest letter to it, and the one its newest signed ack applied (null before the first); absent from
   *  a giver one release behind. */
  seq?: number
  ackSeq?: number | null
  /** A removal waits for the computer to be in touch. */
  waitingForContact: boolean
  lastError: string | null
  /** Its kind as the box's binding holds it; absent from a box one release behind. */
  kind?: BoundKind
  managed?: ManagedBy | null
  /** One of his own computers he turned on at this Mac (the giver's fence, devices/hostRules.ts): it may start threads here. */
  open?: boolean
  /** One of his own computers he let watch this Mac's screen (the watch rule's "if turned on", shared/video/watchRule.ts). */
  watch?: boolean
  /** His pick of the accounts it holds (`service:account`); absent: every account the giver can give. */
  picked?: string[]
  /** What it last wrote that stays, as the box named it at Remove (devices/farewell.ts); absent before a Remove. */
  wrote?: string[]
}

/** The box's row in the Computers group: what it holds and when this Mac last synced with it; no Stop or Remove. */
export interface BoxComputerRow {
  envId: string
  name: string
  holds: { service: string; account: string }[]
  syncedAt: number | null
}

/** `devices.computers`' answer. */
export interface ComputersAnswer {
  computers: ComputerRow[]
  giver: GiverRecord | null
  box?: BoxComputerRow | null
  /** Sign-ins his own computers offered this Mac, opened here (devices/giverOffers.ts). */
  offers?: OfferedSignIn[]
}

/** The close code a key in farewell gets: not 4001, so the computer retries, and from then reaches only /api/farewell. */
export const FAREWELL_CLOSE = 4010
/** A computer's kind moved (`own` on or off, devices.kind): its sockets close and open again under the new caps. */
export const KIND_CHANGED_CLOSE = 4020
/** A key in farewell with no receipt is revoked after this long. */
export const FAREWELL_TTL_MS = 30 * 86_400_000
/** A manifest's lease; the giver re-signs one a day while online. */
export const LEASE_MS = 30 * 86_400_000

export const DEVICES_CAPS = {
  'devices.claimGiver': 'admin',
  'devices.giver': 'admin',
  'devices.setGiver': 'local',
  'devices.challenge': 'admin',
  'devices.activate': 'give',
  'devices.post': 'give',
  'devices.mail': 'admin',
  'devices.ack': 'admin',
  'devices.ticket': 'admin',
  'devices.list': 'admin',
  'devices.offer': 'admin',
  'devices.offers': 'give',
  'devices.remove': 'give',
  'devices.kind': 'give',
  'devices.setupProof': 'give',
  'devices.run': 'admin',
  'devices.rekey': 'give',
  'devices.rekeyStep': 'admin',
  'devices.managed': 'local',
  'devices.computers': 'local',
  'devices.computer': 'local',
  'devices.setKind': 'local',
  'devices.setOpen': 'local',
  'devices.setWatch': 'local',
  'devices.setAccounts': 'local',
  'devices.setup.make': 'local',
  'devices.setup.cancel': 'local',
  'devices.setup.allow': 'local',
  'devices.setup.deny': 'local',
  'devices.setup.links': 'local',
  'devices.setup.peek': 'local',
  'devices.setup.start': 'local',
  'devices.setup.state': 'local',
  'devices.setup.retry': 'local',
  'devices.setup.folders': 'local',
  'devices.setup.ssh': 'local',
  'devices.setup.run': 'local',
  'devices.proof': 'local'
} as const satisfies Record<string, MethodCapability>

/** Pushes: a letter waiting (to the addressee's socket) and a computer's news (to the giver's). */
export type DevicesPush =
  | { push: 'device-mail'; seq: number }
  | { push: 'device-acked' | 'device-gone'; envId: string }
  /** The box changed a computer's kind (devices.kind): the giver keeps it and sends that computer its whole truth again. */
  | { push: 'device-kind'; envId: string; kind: import('./computerKind').BoundKind; managed: import('./computerKind').ManagedBy | null }
  /** To the giver: one of his own computers offered a sign-in. */
  | { push: 'device-offer'; envId: string }
  /** A computer bound, or (with `pairingId`) a setup link's claim made: the giver fetches devices.setupProof. */
  | { push: 'device-joined'; envId: string; pairingId?: string }
  /** To the full key's own socket: a device key is offered (devices/rekey.ts). */
  | ({ push: 'device-rekey-offer' } & RekeyOffer)
  /** To the giver: a swap moved; `done` carries what the giver keeps the computer by. */
  | { push: 'device-rekey'; swap: RekeyRecord }
  /** The giver's window (local): a checked claim waits for Allow. */
  | { push: 'device-allow'; pairingId: string; name: string; words: string[] }
  /** The giver's window (local): a link's state changed (refused, allowed, ended). */
  | { push: 'device-link'; link: SetupLinkRow }
  /** The window of the computer being set up (local): one step's state. */
  | { push: 'device-setup'; step: SetupStep; state: SetupStepRow['state']; reason?: string; words?: string[] }
  /** A computer's setup record moved on the box (devices/setup/run.ts): to the giver's sockets, and from there its windows. */
  | { push: 'device-setup-run'; envId: string }
  /** This computer's window (local): Docket was opened with a setup link; take it with devices.setup.run op `launch`. Never the link itself. */
  | { push: 'device-setup-launch' }

/**
 * A device key's proof in peer.register (`proof`, contract-macbridge.ts; devices/given.ts makes it,
 * the box checks it): Ed25519 by the computer's device key over canonicalJson(peerProofPayload) of the
 * nonce its socket got from devices.challenge, its own env id (`from`) and its box key's id.
 */
export const peerProofPayload = (p: { nonce: string; from: string; keyId: string }): { nonce: string; from: string; keyId: string } => ({ nonce: p.nonce, from: p.from, keyId: p.keyId })

/** What a computer signs with its new device key to claim a swap (devices/rekey.ts): the swap, its id, the identity. */
export const rekeyClaimPayload = (p: { rekeyId: string; envId: string; identity: DeviceIdentity }): { rekeyId: string; envId: string; identity: DeviceIdentity } => ({
  rekeyId: p.rekeyId,
  envId: p.envId,
  identity: { signPublic: p.identity.signPublic, sealPublic: p.identity.sealPublic }
})

/** The signed receipt a removed computer posts to /api/farewell: Ed25519 by its device key over canonicalJson(farewellPayload). */
export const farewellPayload = (p: { removalId: string; envId: string }): { removalId: string; envId: string } => ({ removalId: p.removalId, envId: p.envId })
export type FarewellRequest = { op: 'mail' } | { op: 'receipt'; removalId: string; signature: string }
