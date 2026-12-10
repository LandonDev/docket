import { HARDWARE_STAMP, IDENTITY_SHARED_MS, identitySharedFrom, machineWords, type DoctorIdentity, type HardwareSaid, type IdentityShared, type PeerIdentity, type PeerMachine } from '@shared/hardware'

/**
 * Which machine registers under an environment id (docs/agents/several-computers.md "The hardware stamp"). The host
 * peers register with keeps the first stamp it sees for an id and notes every other; it refuses nothing, and says
 * what it sees: a log line, `doctor.get`, and a word to each of the two computers.
 */

/** The setting that holds one id's machines. */
export const peerHardwareKey = (environmentId: string): string => `peers.hardware.${environmentId}`
const PREFIX = 'peers.hardware.'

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
      this.keep({ environmentId, holder: machine, others: held?.others ?? [] })
      return { kind: 'holder', machine, first: !held }
    }
    const prior = held.others.find((other) => other.stamp === said.hardware)
    const machine = fresh(prior)
    const others = [machine, ...held.others.filter((other) => other.stamp !== said.hardware)].slice(0, OTHERS_KEPT)
    this.keep({ environmentId, holder: held.holder, others })
    if (!prior) this.log(`two computers register as ${environmentId}: ${machineWords(held.holder)} holds it, ${machineWords(machine)} registered too`)
    return { kind: 'other', machine, holder: held.holder, first: !prior }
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
      return { environmentId, holder, others }
    } catch {
      return null
    }
  }

  private keep(identity: PeerIdentity): void {
    this.deps.setSetting(peerHardwareKey(identity.environmentId), JSON.stringify({ holder: identity.holder, others: identity.others }))
  }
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
