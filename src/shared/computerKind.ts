/**
 * Kinds of computer (docs/agents/several-computers.md "Kinds of computer"):
 * the giver (his main Mac), `own` (a computer that is his alone, any
 * platform), `given` (set up by link: accounts lent, nothing more) and
 * `managed` (someone else administers it: his Purdue PC). The box is the hub
 * and no kind; the Windows VM, the phone and the iPad are not hosts.
 *
 * The kind lives on the box's binding of a computer (devices/binding.ts) and
 * only the giver's `devices.kind` sets it; no key sets its own. A computer on
 * a full key that is not the giver's, with no binding, reads as `admin`
 * (`Holds a full key`) and acts as `given` here.
 *
 * `mayAct` is asked by every verb plan two adds, on the box and again on the
 * target; each verb is one row of `MAY_ACT`. A verb with no row is refused
 * loudly (computerKind.test.ts fails on one).
 */

export type ComputerKind = 'giver' | 'own' | 'given' | 'managed'
export const COMPUTER_KINDS: readonly ComputerKind[] = ['giver', 'own', 'given', 'managed']

/** What the box's binding may hold, each set by the giver's `devices.kind`. */
export type BoundKind = Exclude<ComputerKind, 'giver'>
export const BOUND_KINDS: readonly BoundKind[] = ['own', 'given', 'managed']
/** What `devices.kind` sets. */
export const SETTABLE_KINDS: readonly BoundKind[] = ['own', 'given', 'managed']

/** Who administers a managed computer, and the one Work sector it serves. */
export interface ManagedBy {
  by: string
  sector: string
}

/** A computer's kind as the box's host list says it: `admin` is an old full key that is not the giver's. */
export type HostKind = ComputerKind | 'admin'

/** How a kind follows what the box holds (skills, rules, add-on rows, settings); shared/syncPolicy.ts splits it by
 *  kind of state, with the values each kind of computer may hold. */
export type SyncDefault = 'follow and edit' | 'follow' | 'off'

export interface KindRules {
  /** The default for every sync kind a computer of this kind takes. */
  sync: SyncDefault
  /** Harness config and memory sync may be on there. */
  harness: boolean
  /** Placement may pick it for a thread nobody sent by id. */
  placed: boolean
  /** Its whole screen may be watched from afar (lane S1 makes the rule). */
  watched: boolean
}

/** What each kind gets ("Every kind of machine" in plan two). */
export const KIND_RULES: Record<ComputerKind, KindRules> = {
  giver: { sync: 'follow and edit', harness: true, placed: true, watched: true },
  own: { sync: 'follow and edit', harness: true, placed: true, watched: true },
  given: { sync: 'follow', harness: false, placed: false, watched: false },
  managed: { sync: 'off', harness: false, placed: false, watched: false }
}

/**
 * Who asks: a computer by its kind, his phone, an old full key (`admin`), a
 * thread's tool, or the box's own socket. Only the giver's window, his phone
 * and an `own` computer may ever act; a thread acts only where a row names
 * threads (none does yet).
 */
export type Caller = HostKind | 'phone' | 'thread' | 'box'
/** Whom: a computer by its kind, or the box. */
export type Target = ComputerKind | 'box'
export const TARGETS: readonly Target[] = ['giver', 'own', 'given', 'managed', 'box']

/** One cell: allowed, refused, or allowed once he turned that caller on at the target. */
export type Cell = 'yes' | 'no' | 'if turned on'

/** The two columns that may act: the giver's window with his phone, and an `own` computer. */
export type Column = 'giver' | 'own'

type Row = Record<Column, Record<Target, Cell>>

const every = (cell: Cell): Record<Target, Cell> => ({ giver: cell, own: cell, given: cell, managed: cell, box: cell })
/** From the giver: to `own` and the box; to managed only its name, update and restart; to given nothing. */
const FROM_GIVER_FOUR: Record<Target, Cell> = { giver: 'yes', own: 'yes', given: 'no', managed: 'yes', box: 'yes' }
/** From an `own` computer: to `own`; to the giver only once he turned that caller on there. */
const FROM_OWN_MANAGE: Record<Target, Cell> = { giver: 'if turned on', own: 'yes', given: 'no', managed: 'no', box: 'no' }

/**
 * The verbs and their rows ("Who may act on whom" in plan two). A later lane
 * adds its verb here; its method then asks `mayAct` on the box and on the
 * target. G1 adds the rows and no method asks them yet.
 */
export const MAY_ACT = {
  /** A computer's one name (A3). */
  name: { giver: FROM_GIVER_FOUR, own: FROM_OWN_MANAGE },
  /** Update Docket there; the box's update is its deploy. */
  update: { giver: FROM_GIVER_FOUR, own: FROM_OWN_MANAGE },
  /** Restart Docket there. */
  restart: { giver: FROM_GIVER_FOUR, own: FROM_OWN_MANAGE },
  /** Its settings, agent apps, tools, Open on… and Copy to… (plan one's manage table, K2, M3, N6). */
  manage: { giver: { giver: 'yes', own: 'yes', given: 'no', managed: 'no', box: 'yes' }, own: FROM_OWN_MANAGE },
  /** A wanted version, "newest" only (K3). */
  want: { giver: every('yes'), own: { giver: 'no', own: 'yes', given: 'no', managed: 'no', box: 'no' } },
  /** A row of sync policy (L2); the giver's, a given's and a managed's rows are the giver's alone. */
  syncPolicy: { giver: every('yes'), own: { giver: 'no', own: 'yes', given: 'no', managed: 'no', box: 'no' } },
  /** Sync now there (L1a): it runs its own legs with its own rights; nothing runs on a managed computer at another's word. */
  syncNow: { giver: { giver: 'yes', own: 'yes', given: 'yes', managed: 'no', box: 'yes' }, own: { giver: 'yes', own: 'yes', given: 'no', managed: 'no', box: 'yes' } },
  /** Move a thread (N5): asked of both ends. */
  move: { giver: { giver: 'yes', own: 'yes', given: 'yes', managed: 'no', box: 'yes' }, own: { giver: 'if turned on', own: 'yes', given: 'no', managed: 'no', box: 'yes' } },
  /** A command through the box (N3) or a thread forward (E4), then the target's own policy for the asker. */
  command: { giver: { giver: 'yes', own: 'yes', given: 'no', managed: 'no', box: 'yes' }, own: { giver: 'if turned on', own: 'yes', given: 'no', managed: 'no', box: 'yes' } },
  /** A thread's dev server on the target, offered to the caller's window (N4). */
  ports: { giver: { giver: 'yes', own: 'yes', given: 'no', managed: 'no', box: 'yes' }, own: { giver: 'no', own: 'yes', given: 'no', managed: 'no', box: 'yes' } },
  /** List, read and search the target's threads, and hold a branch claim there (N2); a reader's fence is the thread's
   *  host's to judge. His own computers read on the giver, as their windows do (B1); nothing reads a given or managed one. */
  threads: { giver: { giver: 'yes', own: 'yes', given: 'no', managed: 'no', box: 'yes' }, own: { giver: 'yes', own: 'yes', given: 'no', managed: 'no', box: 'yes' } },
  /** Answer a plain ask raised on the target (D1a). */
  answer: { giver: every('yes'), own: { giver: 'no', own: 'yes', given: 'no', managed: 'no', box: 'no' } },
  /** Answer an always-ask (`sudo`, `launchctl`, credential reads): the giver's window, or the phone after Face ID. */
  answerFloor: { giver: every('yes'), own: every('no') }
} as const satisfies Record<string, Row>

export type Verb = keyof typeof MAY_ACT
export const VERBS = Object.keys(MAY_ACT) as Verb[]

/** The column a caller acts in, or null for one that never may. */
export function columnOf(caller: Caller): Column | null {
  if (caller === 'giver' || caller === 'phone') return 'giver'
  if (caller === 'own') return 'own'
  return null
}

/** The kind a host acts as: an old full key counts as `given`. */
export const actingKind = (kind: HostKind): ComputerKind => (kind === 'admin' ? 'given' : kind)

/**
 * Whether `caller` may do `verb` to `target`. `turnedOn`: he turned this
 * caller on at the target (the giver's switch, read by the lane that adds
 * it). Throws on a verb with no row, so a lane cannot forget one.
 */
export function mayAct(caller: Caller, target: Target, verb: Verb, opts: { turnedOn?: boolean } = {}): boolean {
  const row: Row | undefined = Object.hasOwn(MAY_ACT, verb) ? MAY_ACT[verb] : undefined
  if (!row) throw new Error(`mayAct: ${String(verb)} has no row in MAY_ACT`)
  const column = columnOf(caller)
  if (!column) return false
  const cell = row[column][target]
  return cell === 'yes' || (cell === 'if turned on' && opts.turnedOn === true)
}

/**
 * A host's kind as the box's host list says it: its binding's kind, else
 * `giver` for the giver's key, else `admin` for another full key (`admin` and
 * not `device`). Null for one not registered now with no binding, for a key
 * that is neither, and for the box itself.
 */
export function hostKind(p: { bound: BoundKind | null; keyId: string | null | undefined; giverKeyId: string | null | undefined; fullKey: boolean }): HostKind | null {
  if (p.bound) return p.bound
  if (!p.keyId) return null
  if (p.keyId === p.giverKeyId) return 'giver'
  return p.fullKey ? 'admin' : null
}

/** Each host's kind by envId, as a window keeps it from the box's host list; hosts with no kind are left out. */
export type HostKinds = Record<string, { kind: HostKind; managed?: ManagedBy }>

export function kindsOf(hosts: readonly { environmentId: string; kind?: HostKind; managed?: ManagedBy }[]): HostKinds {
  const out: HostKinds = {}
  for (const h of hosts) if (h.kind) out[h.environmentId] = h.managed ? { kind: h.kind, managed: h.managed } : { kind: h.kind }
  return out
}

/**
 * What a computer on an old full key loses when the giver swaps that key for a managed computer's device key (devices/rekey.ts):
 * the swap's dialog lists these before his press. The first three are what a full key holds and a device key does not; the
 * rest is the managed fence (several-computers.md "A managed computer"), with the Work rows not granted back.
 */
export const MANAGED_LOSES: readonly string[] = [
  'Making keys and setup links',
  'Deploying the box',
  'Changing skills, rules and add-ons',
  "Work's switch, Files roots, copying files out, watching the box's browser and waiting-mail settings",
  'Its copies of skills, rules, add-ons and agent settings',
  'Threads started on it from another computer'
]

/** The Kind row's words on a computer's page. */
export function kindWords(kind: HostKind, managed?: ManagedBy | null): string {
  switch (kind) {
    case 'giver':
      return 'Gives accounts'
    case 'own':
      return 'Yours alone'
    case 'given':
      return 'Given'
    case 'managed':
      return managed?.by ? `Managed by ${managed.by}` : 'Managed'
    case 'admin':
      return 'Holds a full key'
  }
}

/**
 * Whether a window whose key to the box holds `caps` opens a lane through the box to a computer of `target` kind
 * (plan one's C4, several-computers.md "A window sees every computer"). The giver's window (`give`) opens one to every
 * computer the box lists; an `own` computer's to the giver and the other `own` ones, the kinds the box carries its
 * lanes to (relay.ts `ownLaneRefusal`); a given or managed computer's window, and an old full key's, to none. An
 * unknown kind (an older box) is not one of his own.
 */
export function mayOpenLane(caps: readonly string[], target: HostKind | undefined): boolean {
  if (caps.includes('give')) return true
  return caps.includes('own') && (target === 'giver' || target === 'own')
}

/** The box's half: a device key with no `own` (a given or managed computer) opens no relayed lane. Phone and bot keys hold no `device`. */
export const laneRefusedTo = (caps: readonly string[]): boolean => caps.includes('device') && !caps.includes('own')
