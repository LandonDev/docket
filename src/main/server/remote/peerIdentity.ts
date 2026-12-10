import { HARDWARE_STAMP, IDENTITY_SHARED_MS, identitySharedFrom, machineWords, type DoctorIdentity, type HardwareSaid, type IdentityBoundMiss, type IdentityCheck, type IdentityComputer, type IdentityShared, type PeerIdentity, type PeerMachine, type ReplaceRequest, type ReplaceState } from '@shared/hardware'

/**
 * Which machine registers under an environment id (docs/agents/several-computers.md "The hardware stamp"). The host
 * peers register with keeps the first stamp it sees for an id and notes every other, and says what it sees: a log
 * line, `doctor.get`, and a word to each of the two computers. It refuses only behind `peers.identity.enforce`
 * ("The box refuses a second machine"), which is off until every computer it lists is ready for it.
 */

/** The setting that holds one id's machines. */
export const peerHardwareKey = (environmentId: string): string => `peers.hardware.${environmentId}`
const PREFIX = 'peers.hardware.'

/** The box setting behind the refusals: `on` refuses, anything else keeps and says only. */
export const IDENTITY_ENFORCE_KEY = 'peers.identity.enforce'

/** A refusal's first word, which a client matches: the id is another computer's, or this computer is already linked under it. */
export const IDENTITY_HELD = 'identity-held'
export const IDENTITY_TWIN = 'identity-twin'

/** The first release whose signed bundle sends a stamp (lane A1a). An older bundle's own code sends none, so a fallback to it would be refused. */
export const STAMP_FIRST_RELEASE = 503

/** Other machines kept per id: the newest, so a stream of made-up stamps cannot grow the row. */
const OTHERS_KEPT = 8

/** What a registration says of its machine (peer.register's params). */
export interface MachineSaid extends Partial<HardwareSaid> {
  name?: string
  /** The signed bundle's version. */
  bundle?: string
}

/** What the box makes of one registration. */
export type Sighting =
  /** No stamp, or one the sender could not read afresh: it proves no machine, so nothing is kept. */
  | { kind: 'unknown' }
  /** The first stamp seen for the id, or that machine again. */
  | { kind: 'holder'; machine: PeerMachine; first: boolean }
  /** Another machine under an id the box holds a stamp for. */
  | { kind: 'other'; machine: PeerMachine; holder: PeerMachine; first: boolean }

export interface PeerIdentitiesDeps {
  getSetting: (key: string) => string | null
  setSetting: (key: string, value: string) => void
  /** Every stored key with the prefix, for the report (the store's own scan). */
  settingsWithPrefix: (prefix: string) => Map<string, string>
  log?: (line: string) => void
}

const machineFrom = (value: unknown): PeerMachine | null => {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<PeerMachine>
  if (typeof v.stamp !== 'string' || !HARDWARE_STAMP.test(v.stamp)) return null
  return {
    stamp: v.stamp,
    name: typeof v.name === 'string' ? v.name : null,
    model: typeof v.model === 'string' ? v.model : null,
    bundle: typeof v.bundle === 'string' ? v.bundle : null,
    firstAt: typeof v.firstAt === 'number' ? v.firstAt : 0,
    lastAt: typeof v.lastAt === 'number' ? v.lastAt : 0
  }
}

/** This install's machine as peer.register carries it; nothing where the app was started without one (a test, an in-process proof). */
export function machineSaid(machine: { said: HardwareSaid | null; bundle?: string } | null | undefined): MachineSaid {
  if (!machine) return {}
  return { ...(machine.said ?? {}), ...(machine.bundle ? { bundle: machine.bundle } : {}) }
}

const requestFrom = (value: unknown): ReplaceRequest | null => {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<ReplaceRequest>
  if (typeof v.stamp !== 'string' || !HARDWARE_STAMP.test(v.stamp)) return null
  return {
    stamp: v.stamp,
    name: typeof v.name === 'string' ? v.name : null,
    model: typeof v.model === 'string' ? v.model : null,
    at: typeof v.at === 'number' ? v.at : 0,
    ...(typeof v.declinedAt === 'number' ? { declinedAt: v.declinedAt } : {})
  }
}

export class PeerIdentities {
  private readonly log: (line: string) => void

  constructor(private readonly deps: PeerIdentitiesDeps) {
    this.log = deps.log ?? ((line) => console.log(`[identity] ${line}`))
  }

  /** What is held for one id; null while no machine registered under it with a stamp. */
  of(environmentId: string): PeerIdentity | null {
    return this.parse(environmentId, this.deps.getSetting(peerHardwareKey(environmentId)))
  }

  /** Every id with a stamp held. */
  all(): PeerIdentity[] {
    return [...this.deps.settingsWithPrefix(PREFIX)]
      .map(([key, value]) => this.parse(key.slice(PREFIX.length), value))
      .filter((identity): identity is PeerIdentity => identity !== null)
  }

  /** A registration under `environmentId`: keep the first stamp, note another, refuse neither. */
  seen(environmentId: string, said: MachineSaid, now: number = Date.now()): Sighting {
    if (!said.hardware || !HARDWARE_STAMP.test(said.hardware) || said.hardwareUnverified) return { kind: 'unknown' }
    const held = this.of(environmentId)
    const fresh = (prior?: PeerMachine): PeerMachine => ({
      stamp: said.hardware!,
      name: said.name ?? prior?.name ?? null,
      model: said.model ?? prior?.model ?? null,
      bundle: said.bundle ?? prior?.bundle ?? null,
      firstAt: prior?.firstAt ?? now,
      lastAt: now
    })
    if (!held || held.holder.stamp === said.hardware) {
      const machine = fresh(held?.holder)
      this.keep({ environmentId, holder: machine, others: held?.others ?? [], ...(held?.request ? { request: held.request } : {}) })
      return { kind: 'holder', machine, first: !held }
    }
    const prior = held.others.find((other) => other.stamp === said.hardware)
    const machine = fresh(prior)
    const others = [machine, ...held.others.filter((other) => other.stamp !== said.hardware)].slice(0, OTHERS_KEPT)
    this.keep({ ...held, others })
    if (!prior) this.log(`two computers register as ${environmentId}: ${machineWords(held.holder)} holds it, ${machineWords(machine)} registered too`)
    return { kind: 'other', machine, holder: held.holder, first: !prior }
  }

  /** Whether the box refuses (the setting `peers.identity.enforce`). */
  enforcing(): boolean {
    return this.deps.getSetting(IDENTITY_ENFORCE_KEY) === 'on'
  }

  setEnforcing(on: boolean): void {
    this.deps.setSetting(IDENTITY_ENFORCE_KEY, on ? 'on' : 'off')
    this.log(`peers.identity.enforce is ${on ? 'on' : 'off'}`)
  }

  /**
   * Why a registration under `environmentId` is refused, or null. Only while the box enforces, and only once the id
   * holds a stamp: another stamp is another computer, and no stamp proves none. A stamp marked unverified (the
   * platform id could not be read at that launch) is taken as the holder's when it is the holder's.
   */
  refusal(environmentId: string, said: MachineSaid): string | null {
    if (!this.enforcing()) return null
    const held = this.of(environmentId)
    if (!held) return null
    if (!said.hardware || !HARDWARE_STAMP.test(said.hardware))
      return `${IDENTITY_HELD}: ${environmentId} is the identity of ${machineWords(held.holder)}, and this computer sent no hardware stamp, so it cannot be told from a copy. Update Docket on this computer.`
    if (said.hardware === held.holder.stamp) return null
    return `${IDENTITY_HELD}: ${environmentId} is the identity of another computer, ${machineWords(held.holder)}. This computer needs an identity of its own.`
  }

  /** Forget what is held for an id (`tc-local identity.clear`, and Remove's retire): the next stamp to register holds it. Answers what was held. */
  clear(environmentId: string): PeerIdentity | null {
    const held = this.of(environmentId)
    if (!held) return null
    this.deps.setSetting(peerHardwareKey(environmentId), '')
    this.log(`the stamp held for ${environmentId} is cleared (was ${machineWords(held.holder)})`)
    return held
  }

  /**
   * A copy asks to replace the computer that holds `environmentId` (src/main/copyChoice.ts): kept beside the holder,
   * newest ask wins, until he allows or declines it on the holder's page or the phone. Throws with words when the id
   * holds no computer to replace.
   */
  request(environmentId: string, said: { hardware: string; model?: string; name?: string }, now: number = Date.now()): ReplaceState {
    const held = this.of(environmentId)
    if (!held) throw new Error('The box holds no computer under this identity yet.')
    if (held.holder.stamp === said.hardware) return 'allowed'
    const request: ReplaceRequest = { stamp: said.hardware, name: said.name ?? null, model: said.model ?? null, at: now }
    this.keep({ ...held, request })
    this.log(`${machineWords(request)} asks to replace ${machineWords(held.holder)} as ${environmentId}`)
    return 'waiting'
  }

  /** Where a copy's ask stands, for the copy's next launch. */
  replaceState(environmentId: string, stamp: string): ReplaceState {
    const held = this.of(environmentId)
    if (!held) return 'none'
    if (held.holder.stamp === stamp) return 'allowed'
    if (held.request?.stamp !== stamp) return 'none'
    return held.request.declinedAt ? 'declined' : 'waiting'
  }

  /**
   * His Allow: the copy holds the id from now on and the old holder becomes one of the others, so with the refusals on
   * it is turned away and asks its own choice. Refused on a link registered as the asking machine itself: a copy never
   * allows its own ask. Answers what is held now.
   */
  allowReplace(environmentId: string, callerStamp: string | null, now: number = Date.now()): PeerIdentity {
    const held = this.of(environmentId)
    const ask = held?.request
    if (!held || !ask || ask.declinedAt) throw new Error('No request to replace this computer is waiting.')
    if (callerStamp === ask.stamp) throw new Error('The computer that asked cannot allow its own request.')
    const holder: PeerMachine = { stamp: ask.stamp, name: ask.name, model: ask.model, bundle: null, firstAt: now, lastAt: now }
    const others = [held.holder, ...held.others.filter((other) => other.stamp !== ask.stamp)].slice(0, OTHERS_KEPT)
    const next: PeerIdentity = { environmentId, holder, others }
    this.keep(next)
    this.log(`${machineWords(holder)} now holds ${environmentId}, in place of ${machineWords(held.holder)}: he allowed it`)
    return next
  }

  /** His Decline: the ask stays, marked, so the copy hears so; a new ask from it replaces the mark. */
  declineReplace(environmentId: string, now: number = Date.now()): PeerIdentity {
    const held = this.of(environmentId)
    if (!held?.request || held.request.declinedAt) throw new Error('No request to replace this computer is waiting.')
    const next: PeerIdentity = { ...held, request: { ...held.request, declinedAt: now } }
    this.keep(next)
    this.log(`he declined ${machineWords(held.request)}'s ask to replace ${machineWords(held.holder)} as ${environmentId}`)
    return next
  }

  /** What to tell the machine with `stamp` under `environmentId`: the other computer, while one registered within the week. */
  sharedFor(environmentId: string, stamp: string | undefined, now: number = Date.now()): IdentityShared | null {
    const held = this.of(environmentId)
    if (!held || !stamp) return null
    const rest = [held.holder, ...held.others].filter((machine) => machine.stamp !== stamp)
    // A stamp the box never kept (an unverified one, say) is no party to the id.
    if (rest.length > held.others.length) return null
    const newest = rest.sort((a, b) => b.lastAt - a.lastAt)[0]
    return newest && now - newest.lastAt < IDENTITY_SHARED_MS ? { name: newest.name, model: newest.model, at: newest.lastAt } : null
  }

  private parse(environmentId: string, raw: string | null): PeerIdentity | null {
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as { holder?: unknown; others?: unknown }
      const holder = machineFrom(parsed.holder)
      if (!holder) return null
      const others = Array.isArray(parsed.others) ? parsed.others.map(machineFrom).filter((m): m is PeerMachine => m !== null) : []
      const request = requestFrom((parsed as { request?: unknown }).request)
      return { environmentId, holder, others, ...(request ? { request } : {}) }
    } catch {
      return null
    }
  }

  private keep(identity: PeerIdentity): void {
    this.deps.setSetting(
      peerHardwareKey(identity.environmentId),
      JSON.stringify({ holder: identity.holder, others: identity.others, ...(identity.request ? { request: identity.request } : {}) })
    )
  }
}

/** The release number in a bundle's version ("1.0.505"); null for any other shape. */
const releaseOf = (bundle: string | null): number | null => {
  const m = bundle ? /^\d+\.\d+\.(\d+)$/.exec(bundle) : null
  return m ? Number(m[1]) : null
}

/** One computer as the box lists it, for the check: its name, and the stamp its live registration sent (absent while it has none). */
export interface ListedComputer {
  environmentId: string
  name: string | null
  /** Registered now: the stamp that registration sent, null when it sent none. */
  registered?: { hardware: string | null }
}

/**
 * Whether `peers.identity.enforce` may go on: every computer the box lists must be one the refusals would still let
 * register, from its code pack and from its signed bundle alike. `models` names the model that must hold an id (an
 * id two computers registered under is not safe until one is named); `except` names computers the caller lets be refused.
 */
export function identityCheck(input: { enforce: boolean; computers: ListedComputer[]; held: PeerIdentity[]; models?: Record<string, string>; except?: string[]; bound?: { since: number; misses: IdentityBoundMiss[] }; now?: number }): IdentityCheck {
  const held = new Map(input.held.map((identity) => [identity.environmentId, identity]))
  const listed = new Map(input.computers.map((computer) => [computer.environmentId, computer]))
  for (const identity of input.held) if (!listed.has(identity.environmentId)) listed.set(identity.environmentId, { environmentId: identity.environmentId, name: identity.holder.name })
  const except = new Set(input.except ?? [])
  const reason = (computer: ListedComputer): string | null => {
    const identity = held.get(computer.environmentId)
    if (!identity) return 'no stamp is held for it: it has not registered from a build that sends one, and once one is held a build that sends none is refused'
    const holder = identity.holder
    const want = input.models?.[computer.environmentId]
    if (want && holder.model !== want) return `the stamp held is of ${machineWords(holder)}, not of a ${want}: clear it (identity.clear) and let the right computer register first`
    if (!want && identity.others.length > 0) return `${identity.others.length === 1 ? 'another computer' : `${identity.others.length} other computers`} registered under this id too (${identity.others.map(machineWords).join(', ')}); ${machineWords(holder)} holds it: name the model that should (models)`
    const release = releaseOf(holder.bundle)
    if (release === null) return `its signed bundle's version is unknown (${holder.bundle ?? 'it said none'}), so its fallback code may send no stamp`
    if (release < STAMP_FIRST_RELEASE) return `its signed bundle is ${holder.bundle}, older than 1.0.${STAMP_FIRST_RELEASE}, the first that sends a stamp: a fallback to the bundle's own code would be refused`
    if (computer.registered && !computer.registered.hardware) return 'it is registered now from a build that sent no stamp'
    if (computer.registered && computer.registered.hardware !== holder.stamp) return `it is registered now from another computer than the one that holds the id, ${machineWords(holder)}`
    return null
  }
  const computers: IdentityComputer[] = [...listed.values()].map((computer) => {
    const holder = held.get(computer.environmentId)?.holder ?? null
    const why = reason(computer)
    return { environmentId: computer.environmentId, name: computer.name ?? holder?.name ?? null, model: holder?.model ?? null, bundle: holder?.bundle ?? null, registered: !!computer.registered, safe: why === null, why }
  })
  const why = computers.filter((computer) => !computer.safe && !except.has(computer.environmentId)).map((computer) => `${computer.environmentId} (${computer.name ?? 'no name'}): ${computer.why}`)
  const bound = input.bound ?? { since: input.now ?? Date.now(), misses: [] }
  why.push(...boundReasons(bound.misses, except, input.now ?? Date.now()))
  return { enforce: input.enforce, safe: why.length === 0, why, computers, bound }
}

/** A miss this recent still counts against switching the refusals on. */
export const BOUND_MISS_FRESH_MS = 24 * 60 * 60_000

/** One line per computer and key whose calls the switch would refuse (remote/peerBound.ts): the misses of the last day. */
function boundReasons(misses: IdentityBoundMiss[], except: Set<string>, now: number): string[] {
  const callers = new Map<string, { who: string; count: number; methods: Set<string>; lastAt: number }>()
  for (const miss of misses) {
    if (now - miss.lastAt >= BOUND_MISS_FRESH_MS || (miss.from && except.has(miss.from))) continue
    const who = `${miss.from ?? 'a link registered as no computer'} (key ${miss.key ? `"${miss.key}"` : 'unnamed'})`
    const caller = callers.get(who) ?? { who, count: 0, methods: new Set<string>(), lastAt: 0 }
    caller.count += miss.count
    caller.methods.add(miss.method)
    caller.lastAt = Math.max(caller.lastAt, miss.lastAt)
    callers.set(who, caller)
  }
  return [...callers.values()].map(
    (caller) =>
      `${caller.who}: ${caller.count} ${caller.count === 1 ? 'call' : 'calls'} came on a link not registered as that computer (${[...caller.methods].join(', ')}), the last at ${new Date(caller.lastAt).toISOString()}: the switch refuses them`
  )
}

/**
 * This computer's side: what each host it registers with said of its id. Held in memory: every link-up registers
 * again and hears the answer again, and a host that no longer sees two machines says so then.
 */
export class IdentityNotice {
  private readonly said = new Map<string, IdentityShared>()

  constructor(private readonly log: (line: string) => void = (line) => console.log(`[identity] ${line}`)) {}

  /** A host's word, from its peer.register reply or its `peer.identity` push; anything but a sharing clears it. */
  told(from: string, value: unknown): void {
    const shared = identitySharedFrom(value)
    const before = this.said.get(from)
    if (!shared) {
      this.said.delete(from)
      return
    }
    this.said.set(from, shared)
    if (!before) this.log(`${from} says another computer registers under this computer's id: ${machineWords(shared)}`)
  }

  /** The newest sharing any host told, while it is within the week. */
  current(now: number = Date.now()): IdentityShared | null {
    const newest = [...this.said.values()].sort((a, b) => b.at - a.at)[0]
    return newest && now - newest.at < IDENTITY_SHARED_MS ? newest : null
  }
}

/** doctor.get's `identity` from this host's own machine, what it was told, and what it holds for its peers. */
export function doctorIdentity(machine: { said: HardwareSaid | null; copied: boolean } | null, shared: IdentityShared | null, peers: PeerIdentity[]): DoctorIdentity {
  return {
    hardware: machine?.said?.hardware ?? null,
    model: machine?.said?.model ?? null,
    unverified: machine?.said?.hardwareUnverified === true,
    copied: machine?.copied === true,
    shared,
    peers
  }
}
