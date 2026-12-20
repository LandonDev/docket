import { z } from 'zod'
import { actingKind, mayAct, type ComputerKind, type HostKind, type Verb } from './computerKind'
import type { MacBridgePolicy } from './contract-macbridge'
import type { PermissionPolicy } from './events'

/**
 * A call one of his computers makes to another through the box (docs/box.md
 * "Threads across hosts", "Through the box"). Macs never link to each other:
 * the asker sends `thread.forward {target, method, params}` on its own link,
 * the box judges it by kind and calls the target with the asker named
 * (`forwarded`), and the target judges it again by its own rules for that
 * asker. Plan two's `bridge.forward` (N3) and its move (N5) carry the same
 * asker and keep the same record.
 */

/** A host that takes forwarded calls, and a box that carries them: named in its hello's features and its presence. */
export const FORWARD_FEATURE = 'threads.forward'

/**
 * Lane N3: a box that carries the Mac bridge's calls between his computers (`bridge.forward`), and a computer whose
 * threads may send them, named in its hello's features and its presence. The target says it judges a forwarded bridge
 * call by its asker in its peer.register offers (`BRIDGE_FORWARD_OFFER`): the box carries one only to a computer that
 * says so, since an older one would judge it as the box's own.
 */
export const BRIDGE_FORWARD_FEATURE = 'bridge.forward'
export const BRIDGE_FORWARD_OFFER = 'mac-bridge.forward'

/**
 * The bridge calls the box carries between his computers: no computer use, no staged write (`peer.pull`). `browser.call`
 * is a page on another Mac (docs/agents/browser.md "A page on another computer"); the target judges its asker again.
 */
export const BRIDGE_FORWARDED_METHODS: ReadonlySet<string> = new Set([
  'browser.call',
  'mac.readFile',
  'mac.listDir',
  'mac.fetchFile',
  'mac.run',
  'mac.writeFile',
  'mac.jobStart',
  'mac.jobWrite',
  'mac.jobRead',
  'mac.jobSignal',
  'mac.jobClose',
  'mac.jobsEnd',
  'mac.cancel',
  'mac.held'
])

/** The longest a carried bridge call may run on the box: a command's approval wait and its longest run, and more. */
export const BRIDGE_FORWARD_MAX_MS = 45 * 60_000

/** The largest file `mac.fetchFile` brings back through the box: its answer is one frame on the asker's link. */
export const BRIDGE_FORWARD_FETCH_MAX_BYTES = 32 * 1024 * 1024

/** What `bridge.forward` answers: the target's result, and whether it allowed the call because its person is away. */
export interface BridgeForwardResult {
  result: unknown
  away?: true
}

/** Who asked, as the box vouches for it: the computer behind the socket that sent the forward, and its kind there. */
export const ForwardAskerSchema = z.object({
  environmentId: z.string().min(1).max(200),
  kind: z.enum(['giver', 'own', 'given', 'managed', 'admin'])
})
export type ForwardAsker = z.infer<typeof ForwardAskerSchema>

/** What the box keeps of a thread it carried a start for: who asked, and when. Keyed by target and thread. */
export interface ForwardRecord {
  asker: string
  at: number
}
export const FORWARDED_PREFIX = 'crossHost.forwarded.'
export const forwardedKey = (target: string, sessionId: string): string => `${FORWARDED_PREFIX}${target}.${sessionId}`

/** The longest a forwarded call may run on the box: a wait's window and more, never a call left open for good. */
export const FORWARD_MAX_MS = 10 * 60_000

/**
 * The box's check before it calls the target (`mayAct`, asked here and again there). The giver's own switch for an
 * asker is the giver's to judge, so the box lets that cell through and the giver refuses until he turned it on.
 */
export function forwardRefusal(p: {
  asker: string
  askerKind: HostKind | null
  target: string
  targetKind: HostKind | null
  box: string
  verb: Verb
  /** What is carried, for the words: threads (E4, the default) or commands (N3's bridge calls). */
  what?: 'threads' | 'commands'
}): string | null {
  const what = p.what ?? 'threads'
  if (p.target === p.asker) return `a computer runs its own ${what} itself, not through the box`
  if (p.target === p.box) return 'the box is reached on this computer\'s own link, not through itself'
  if (p.asker === p.box) return 'the box reaches each computer on its own link, not through itself'
  if (!p.askerKind) return 'the box does not know this computer: it takes forwards only from his own computers'
  if (!p.targetKind) return `the box does not know ${p.target}`
  if (mayAct(p.askerKind, actingKind(p.targetKind), p.verb, { turnedOn: true })) return null
  const target = actingKind(p.targetKind)
  if (actingKind(p.askerKind) === 'given' || p.askerKind === 'managed')
    return what === 'threads' ? 'only his own computers start threads on another computer' : 'only his own computers run commands on another computer'
  return `${target === 'managed' ? 'a managed' : 'a given'} computer takes no ${what} from his other computers`
}

const PERMISSION_ORDER: readonly PermissionPolicy[] = ['safe', 'edits', 'auto']
/** The most a thread may run with under the Mac bridge policy a computer gives the asker. */
const POLICY_CEILING: Record<Exclude<MacBridgePolicy, 'off'>, PermissionPolicy> = { read: 'safe', 'read+run': 'edits', full: 'auto' }

/**
 * The target's own terms for a forwarded asker (asked on every forwarded call): `mayAct` for its kind and this
 * computer's, the giver's switch for that asker, then the Mac bridge policy this computer gives the asker, never the
 * box's. A policy of `off` refuses; another cuts the thread's permission to its ceiling; none set leaves the asker's.
 */
export function forwardTerms(p: {
  asker: ForwardAsker
  self: ComputerKind
  turnedOn: boolean
  policy: MacBridgePolicy | null
  permission: PermissionPolicy
  verb?: Verb
  /** What is carried, for the words: threads (E4, the default) or commands (N3's bridge calls). */
  what?: 'threads' | 'commands'
}): { ok: true; permission: PermissionPolicy } | { ok: false; reason: string } {
  const what = p.what ?? 'threads'
  if (!mayAct(p.asker.kind, p.self, p.verb ?? 'command', { turnedOn: p.turnedOn })) {
    const reason =
      p.self === 'giver' && p.asker.kind === 'own'
        ? `this Mac takes ${what} from another of his computers only once he turns that computer on here (Settings → Computers)`
        : p.self === 'giver' || p.self === 'own'
          ? `only his own computers ${what === 'threads' ? 'start threads' : 'run commands'} here through the box`
          : `this computer takes no ${what} from his other computers`
    return { ok: false, reason }
  }
  if (p.policy === 'off') return { ok: false, reason: `this computer's Mac bridge policy for ${p.asker.environmentId} is off` }
  if (!p.policy) return { ok: true, permission: p.permission }
  const ceiling = POLICY_CEILING[p.policy]
  return { ok: true, permission: PERMISSION_ORDER.indexOf(p.permission) > PERMISSION_ORDER.indexOf(ceiling) ? ceiling : p.permission }
}
