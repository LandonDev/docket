/**
 * Which machine an install runs on (docs/agents/several-computers.md "The hardware stamp"). An environment id is a
 * file, and a copy of the data folder carries it to another computer; the stamp is what a copy cannot carry: a hash
 * of the platform's own id, read fresh at every launch (src/main/hardwareId.ts).
 */

/** Hashed with the platform id, so the stamp names a machine to Docket alone. `scripts/mac/start-fresh.sh` holds the same words. */
export const HARDWARE_SALT = 'docket-hardware-v1'

/** A stamp: sha256 as hex. */
export const HARDWARE_STAMP = /^[0-9a-f]{64}$/

/** This machine as src/main/hardwareId.ts read it at launch. */
export interface HardwareRead {
  /** Null when the platform id could not be read. */
  stamp: string | null
  model: string | null
}

/** What a host says of its machine when it registers (remote/peerCalls.ts). */
export interface HardwareSaid {
  hardware: string
  /** The platform id could not be read at this launch: `hardware` is the stamp kept in environment.json, not a fresh read. */
  hardwareUnverified?: true
  /** The machine's model, for words ("Mac17,11"). */
  model?: string
}

/** The other computer under one environment id, as the box tells each of the two. */
export interface IdentityShared {
  name: string | null
  model: string | null
  /** When that computer last registered. */
  at: number
}

/** One machine the box saw register under an environment id. */
export interface PeerMachine {
  stamp: string
  name: string | null
  model: string | null
  /** The signed bundle's version it said, which a code-only update never changes. */
  bundle: string | null
  firstAt: number
  lastAt: number
}

/** What the box holds for one environment id: the first machine it saw, and every other since. */
export interface PeerIdentity {
  environmentId: string
  holder: PeerMachine
  others: PeerMachine[]
}

/** doctor.get's `identity`. */
export interface DoctorIdentity {
  /** This machine's stamp as sent; null when it was never read. */
  hardware: string | null
  model: string | null
  /** The stamp is the one kept in environment.json: the platform id could not be read at this launch. */
  unverified: boolean
  /** environment.json holds another machine's stamp: this data was made on another computer. */
  copied: boolean
  /** A host this computer registers with said another computer registers under the same id. */
  shared: IdentityShared | null
  /** On a host other computers register with: what it holds for each id. */
  peers: PeerIdentity[]
}

/** The one line under a computer's title in Settings. */
export const IDENTITY_SHARED_WORDS = "Another computer is using this computer's identity."

/** How long after the other computer last registered the line is still said. */
export const IDENTITY_SHARED_MS = 7 * 24 * 60 * 60_000

/** A peer's word that the id is shared, read from a reply or a push; null for anything else. */
export function identitySharedFrom(value: unknown): IdentityShared | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<IdentityShared>
  if (typeof v.at !== 'number' || !Number.isFinite(v.at)) return null
  return { name: typeof v.name === 'string' ? v.name : null, model: typeof v.model === 'string' ? v.model : null, at: v.at }
}

/** A computer as a log line names it: its name and its model in brackets. */
export function machineWords(machine: { name: string | null; model: string | null }): string {
  const name = machine.name ? `"${machine.name}"` : 'a computer with no name'
  return machine.model ? `${name} (${machine.model})` : name
}
