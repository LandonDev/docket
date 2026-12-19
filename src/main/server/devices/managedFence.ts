import type { ServerPush } from '@shared/contract'
import type { HostPresence } from '@shared/contract-relay'
import type { ManagedBy } from '@shared/computerKind'
import { deviceBindingsHook } from './binding'

/**
 * The managed fence (docs/agents/several-computers.md "A managed computer"): what a computer someone else
 * administers (his Purdue PC) may never take or do, read on the box and again on the computer. It binds only a
 * computer the box's binding marks `managed` (devices.kind); every other computer is untouched.
 *
 * On the box:
 * - every call the box sends down to it goes through `managedCallRefusal` (PeerCalls' call fence): no thread starts
 *   or spawns there, no workspace-link ask, no command, file or job of the Mac bridge, no publish, no add-on sign-in,
 *   no simulator; Work's asks that start nothing (`probe`, `call`) and a Work thread's own computer-use calls and
 *   their picture still go, as today.
 * - its peer socket is refused the follower reads (`MANAGED_FOLLOWER_READS`): the store's skills and add-on rows,
 *   the rules, defaults, plans and reviews, and project settings. Its window reads them live over its own socket.
 * - its accounts pull answers nothing, and the giver's manifest for it is empty.
 * - the Work rows its window uses that a device key lacks are granted back (`MANAGED_GRANTS`), for its own
 *   sector only.
 *
 * On the computer (`ManagedHere`, told by the box's host list):
 * - the same `managedCallRefusal` on every call that arrives, and a thread cap of 0 for every caller;
 * - the store, rules and project-settings followers stop, and the copies already here are removed;
 * - harness config and memory sync are off and cannot be turned on.
 */

/** On the box: who manages a computer its binding marks managed (and not retired), else null. */
export function managedBound(envId: string | null | undefined): ManagedBy | null {
  if (!envId) return null
  const bound = deviceBindingsHook.current?.kindOf(envId)
  return bound?.kind === 'managed' ? (bound.managed ?? { by: '', sector: '' }) : null
}

/** A setter that would turn harness config or memory sync on, on a managed computer. */
export const MANAGED_SYNC_REFUSAL = 'refused: this computer is managed; harness config and memory do not sync to it'

/** What the box's follower code reads on a link; refused on a managed computer's peer socket. */
export const MANAGED_FOLLOWER_READS: ReadonlySet<string> = new Set([
  'skills.list',
  'skills.get',
  'addons.list',
  'rules.get',
  'defaults.get',
  'plans.get',
  'review.get',
  'reviewRecipes.get',
  'project.settings.get',
  'workspaceLayout.get'
])

/**
 * The admin-tier Work rows a device key lacks that a managed computer's window uses for its job, granted back:
 * `workspace` names a workspace in its params, which must be of the computer's sector; `routine` names a routine,
 * whose workspace must be; `sector` is the VM's file sync (the VM is Purdue's job's, plan two decision 4), granted
 * while the box holds a Work workspace of the sector. Not here, since each reaches every job on the box: `work.set`
 * (Work on or off), `work.office.filesSetRoots` and `.filesCopyOut` (the box's Files roots and their copy switch;
 * the roots' handler takes only his own desktop anyway) and `work.browser.video` (the box's one browser). Nor
 * `work.mail.setWaiting`, whose handler takes only an admin key (mail/waiting.ts `mustBePerson`).
 */
export const MANAGED_GRANTS = {
  'work.office.filesCopySet': 'workspace',
  'work.routines.save': 'workspace',  // and, with an id, that routine's own workspace too
  'work.routines.remove': 'routine',
  'work.office.vmSync': 'sector'
} as const satisfies Record<string, 'workspace' | 'routine' | 'sector'>

export type ManagedGrant = keyof typeof MANAGED_GRANTS

/** The sector whose job holds the Windows VM (its Teams libraries are Purdue's: plan two decision 4). */
export const VM_SECTOR = 'purdue'

const managedWords = (managed: ManagedBy | null): string => (managed?.by ? `managed by ${managed.by}` : 'managed')

/** Calls the box may send down to a managed computer whatever they carry: their picture, a pause, its own reads. */
const MANAGED_CALLS_OPEN: ReadonlySet<string> = new Set([
  // reads and stops of a thread there a computer started before the mark; nothing that drives one or takes one over
  'thread.list',
  'thread.events',
  'thread.check',
  'thread.wait',
  'thread.interrupt',
  'thread.pause',
  'thread.archive',
  'mac.cancel',
  'mac.held',
  'relay.open',
  'relay.frame',
  'relay.close',
  'relay.browserEndpoints',
  'host.devices',
  // the end and the reading of a computer session already running there (only a Work thread's starts one, below)
  'mac.computerEnd',
  'mac.computerReader',
  'video.publish'
])

/** A Work thread's computer-use call (computer/bridge.ts marks it `hold.work`): its window there, driven as today. */
const workComputerCall = (p: Record<string, unknown> | null): boolean => record(record(p?.args)?.hold)?.work === true || record(p?.thread)?.scope === 'work'

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)

/**
 * Whether a `peer.call` may reach a managed computer, asked by the box before it sends and by the computer when it
 * arrives. Null when it may; otherwise the refusal's words, which the calling tool says after its own "refused: ".
 */
export function managedCallRefusal(method: string, params: unknown, managed: ManagedBy | null): string | null {
  const p = record(params)
  if (method === 'thread.start') {
    const work = record(record(p?.args)?.work)
    if (!record(p?.args)?.link && (work?.kind === 'probe' || work?.kind === 'call')) return null
    return `this computer is ${managedWords(managed)}, and no thread starts there at another computer's word`
  }
  if (MANAGED_CALLS_OPEN.has(method)) return null
  if (method === 'mac.computer' && workComputerCall(p)) return null
  return `this computer is ${managedWords(managed)}, and ${method} does not reach it from afar`
}

/**
 * On a managed computer, a request from any remote caller (a lane the box carries from his phone or another window):
 * only the reads of its threads and its state (`MANAGED_LANE_READS`) and its orders from afar. A thread started, a
 * message sent, a setting changed, and any read of its files, checkouts or Work there are refused; a method added
 * later is refused until it is named here. The person at that computer's own window is local and keeps everything.
 */
export function managedLaneRefusal(method: string, managed: ManagedBy | null): string | null {
  if (MANAGED_ORDERS_FROM_AFAR.has(method) || MANAGED_LANE_READS.has(method)) return null
  return `refused: this computer is ${managedWords(managed)}, and ${method} does not reach it from afar`
}

/**
 * The orders from afar a managed computer takes (its name, Update Docket, Restart Docket, Remove: the `mayAct` rows
 * `name`, `update`, `restart`). Today only the name has a method; the lanes that add update and restart add theirs
 * here. Remove is the box's, never a request to the computer.
 */
export const MANAGED_ORDERS_FROM_AFAR: ReadonlySet<string> = new Set(['host.name.set'])

/** The reads a lane may make of a managed computer: its threads, their rows and notes, its masters and their times. */
export const MANAGED_LANE_READS: ReadonlySet<string> = new Set([
  'catalog.get',
  'computer.sessions',
  'workspace.list',
  'project.list',
  'session.list',
  'session.changes',
  'session.events',
  'away.history',
  'session.rowBody',
  'session.taskLog',
  'session.subscribe',
  'session.unsubscribe',
  'session.context',
  'session.notes.get',
  'queue.list',
  'batch.get',
  'batch.board',
  'batch.done',
  'batch.children',
  'batch.masters',
  'batch.timeline',
  'batch.log',
  'eta.get',
  'eta.summaries',
  'eta.board',
  'eta.usual',
  'eta.report'
])

export interface ManagedGrantDeps {
  /** A workspace's Work sector on the box, null for none or a code workspace. */
  sectorOfWorkspace(workspaceId: string): string | null
  /** The workspace a routine belongs to on the box, null for none. */
  workspaceOfRoutine(routineId: string): string | null
  /** Whether the box holds a Work workspace of this sector. */
  hasSector(sector: string): boolean
}

/**
 * A managed computer's request on the box, past the device key's own rules: `grant` for a Work row granted back
 * within its sector, `refused` for a follower read on its peer socket or a granted row outside its sector, null when
 * the fence has no word (the key's capabilities decide).
 */
export function managedRequestRule(
  req: { method: string; params?: unknown },
  who: { managed: ManagedBy; peerSocket: boolean },
  deps: ManagedGrantDeps
): { grant: true } | { refused: string } | null {
  if (who.peerSocket && MANAGED_FOLLOWER_READS.has(req.method))
    return { refused: `refused: ${req.method} is not copied to a computer ${managedWords(who.managed)}; its window reads it from the box` }
  if (!Object.hasOwn(MANAGED_GRANTS, req.method)) return null
  const scope = MANAGED_GRANTS[req.method as ManagedGrant]
  const p = record(req.params)
  const sector = who.managed.sector
  const outside = { refused: `refused: ${req.method} is granted to this computer for ${sector || 'its own'} job only` }
  if (!sector) return outside
  if (scope === 'sector') return sector === VM_SECTOR && deps.hasSector(sector) ? { grant: true } : outside
  // A save that names a routine moves that routine: its own workspace must be of the sector as well.
  if (req.method === 'work.routines.save' && typeof p?.id === 'string') {
    const was = deps.workspaceOfRoutine(p.id)
    if (!was || deps.sectorOfWorkspace(was) !== sector) return outside
  }
  const workspaceId =
    scope === 'routine'
      ? typeof p?.id === 'string'
        ? deps.workspaceOfRoutine(p.id)
        : null
      : typeof p?.workspaceId === 'string'
        ? p.workspaceId
        : null
  return workspaceId && deps.sectorOfWorkspace(workspaceId) === sector ? { grant: true } : outside
}

/** The setting a managed computer keeps its kind in, so the fence holds from boot before the box answers. */
export const MANAGED_SELF_KEY = 'managed.self'
/** Set once the purge of a managed computer's copies has run whole; a purge that threw runs again at the next word. */
export const MANAGED_PURGED_KEY = 'managed.purged'

export interface ManagedHereDeps {
  environmentId: string
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  /** Removes the copies already here; run once each time this computer becomes managed. */
  purge(): void
  log?: (line: string) => void
}

/**
 * This computer's own word on whether it is managed: what the box's host list last said of it (a hello or a
 * `presence` push), kept in the store. Only the box keeps a host list, so no other link speaks to it.
 */
export class ManagedHere {
  private managed: ManagedBy | null

  constructor(private readonly deps: ManagedHereDeps) {
    this.managed = parseManaged(deps.store.getSetting(MANAGED_SELF_KEY))
  }

  current(): ManagedBy | null {
    return this.managed
  }

  /** The box's host list, from its hello or a `presence` push. A list that does not name this computer says nothing. */
  heard(hosts: readonly HostPresence[] | undefined): void {
    const me = hosts?.find((h) => h.environmentId === this.deps.environmentId)
    if (!me || !me.kind) return
    const next = me.kind === 'managed' ? { by: me.managed?.by ?? '', sector: me.managed?.sector ?? '' } : null
    const was = this.managed
    if (JSON.stringify(was) === JSON.stringify(next)) return this.purgeOwed()
    this.managed = next
    this.deps.store.setSetting(MANAGED_SELF_KEY, next ? JSON.stringify(next) : null)
    if (!next) this.deps.store.setSetting(MANAGED_PURGED_KEY, null)
    if (!was || !next) this.log(next ? `this computer is now ${managedWords(next)} (sector ${next.sector || 'none'})` : 'this computer is no longer managed')
    this.purgeOwed()
  }

  /** The copies go once per time this computer becomes managed; one that threw is owed until it runs whole. */
  purgeOwed(): void {
    if (!this.managed || this.deps.store.getSetting(MANAGED_PURGED_KEY) === '1') return
    try {
      this.deps.purge()
      this.deps.store.setSetting(MANAGED_PURGED_KEY, '1')
    } catch (err) {
      this.log(`the purge stopped (${(err as Error).message}); it runs again at the box's next word`)
    }
  }

  /** A push from the box: its `presence` list. Never consumes it. */
  onPeerPush(push: ServerPush): void {
    if (push.push === 'presence') this.heard(push.hosts)
  }

  /** A remote caller's request here (devices/managedFence.ts `managedLaneRefusal`); null when not managed. */
  laneRefusal(method: string): string | null {
    return this.managed ? managedLaneRefusal(method, this.managed) : null
  }

  /** The refusal of a call that arrived from the box, null when it may run (or this computer is not managed). */
  callRefusal(method: string, params: unknown): string | null {
    return this.managed ? managedCallRefusal(method, params, this.managed) : null
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[managed] ${l}`)))(line)
  }
}

function parseManaged(raw: string | null): ManagedBy | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<ManagedBy>
    return { by: typeof v.by === 'string' ? v.by : '', sector: typeof v.sector === 'string' ? v.sector : '' }
  } catch {
    return null
  }
}

export interface PurgeDeps {
  skills: { list(): { id: string }[]; remove(id: string): boolean }
  addons: { list(): { id: string }[]; remove(id: string): boolean }
  /** Each synced rule kind put back to Docket's own, for the global scope and every workspace. */
  clearRules(): void
  log?: (line: string) => void
}

/**
 * The copies a managed computer already holds, removed: the store's skill and add-on rows (the skills
 * materializer then takes their folders out of `.claude`, `.codex` and Muse's config) and the synced rules.
 */
export function purgeManagedCopies(deps: PurgeDeps): { skills: number; addons: number } {
  let skills = 0
  let addons = 0
  for (const s of deps.skills.list()) if (deps.skills.remove(s.id)) skills++
  for (const a of deps.addons.list()) if (deps.addons.remove(a.id)) addons++
  deps.clearRules()
  ;(deps.log ?? ((l: string) => console.log(`[managed] ${l}`)))(`removed ${skills} skills, ${addons} add-on rows and the synced rules`)
  return { skills, addons }
}
