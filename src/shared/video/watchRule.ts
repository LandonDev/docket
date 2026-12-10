import { allows, type Principal } from '../capabilities'
import { KIND_RULES, type ComputerKind, type HostKind } from '../computerKind'

/**
 * Who may watch whom (docs/agents/live-video.md "Who may watch"; plan two "See any machine"): one table, asked by
 * `video.open` on the box (video/rpc.ts) and by every source, the Windows VM's and the box's browser's too, and again
 * on a Mac or a PC before it publishes a window (video/publisher.ts).
 *
 * A viewer is the window or phone that asks, by the kind of the computer its key belongs to. What is shown is a
 * computer by its kind, or `work`: the Windows VM and the box's browser, which belong to Work threads. "By its switch"
 * is the watched computer's own `computer.video.remote`, with three values: off, my computers, my computers and my
 * phone.
 */

/**
 * Who watches. `self` is a desktop's own socket watching its own machine, as today; `none` is a thread's tool, the
 * box's own socket, an `mcp` key or a key without `approve`: never a picture.
 */
export type Viewer = 'self' | 'giver' | 'phone' | 'own' | 'given' | 'managed' | 'none'
export const VIEWERS: readonly Viewer[] = ['self', 'giver', 'phone', 'own', 'given', 'managed', 'none']

/** What is shown: a computer's screen or a thread's window on it, by the computer's kind; or a Work tile (the VM, the box's browser). */
export type Shown = ComputerKind | 'work'
export const SHOWN: readonly Shown[] = ['giver', 'own', 'given', 'managed', 'work']

/** The watched computer's switch ("May be watched from my other computers"). */
export type WatchSwitch = 'off' | 'computers' | 'phone'

/**
 * One cell. `by switch`: the watched computer's switch admits this viewer (a window needs "my computers", a phone
 * "my computers and my phone"). `if turned on`: he turned this viewer on at the giver, and its switch admits it.
 * `its sector`: a Work tile held by a Work thread of the viewer's own sector.
 */
export type WatchCell = 'yes' | 'no' | 'by switch' | 'if turned on' | 'its sector'

const none: Record<Shown, WatchCell> = { giver: 'no', own: 'no', given: 'no', managed: 'no', work: 'no' }

/**
 * The table. Two cells narrow what was allowed before S1: a given computer's window no longer watches a driven
 * thread's window on a Mac whose switch is on, and a managed window sees only its own sector's Work tiles.
 */
export const WATCH_RULE: Record<Viewer, Record<Shown, WatchCell>> = {
  // a desktop's own socket: only its own machine reaches it, and the box's local socket is `none`
  self: { giver: 'yes', own: 'yes', given: 'yes', managed: 'yes', work: 'yes' },
  // the giver's window watching a thread's window on the giver goes through the box, so its own switch still counts
  giver: { giver: 'by switch', own: 'by switch', given: 'no', managed: 'no', work: 'yes' },
  phone: { giver: 'by switch', own: 'by switch', given: 'no', managed: 'no', work: 'yes' },
  own: { giver: 'if turned on', own: 'by switch', given: 'no', managed: 'no', work: 'yes' },
  given: { ...none, work: 'yes' },
  managed: { ...none, work: 'its sector' },
  none
}

/** What a cell reads beyond the two kinds. */
export interface WatchFacts {
  /** the watched computer's switch; unknown (the box asking for a Mac's window) reads as off */
  switch?: WatchSwitch
  /** he turned this viewer on at the giver */
  turnedOn?: boolean
  /** a managed viewer's Work sector, and the sector of the thread that holds the tile (null: nobody holds it) */
  sector?: { viewer: string | null; tile: string | null }
}

/** Whether the switch admits this viewer: a phone needs "my computers and my phone", a window either on value. */
export const switchAdmits = (viewer: Viewer, value: WatchSwitch | undefined): boolean =>
  value === 'phone' || (value === 'computers' && viewer !== 'phone')

/** Whether `viewer` may watch `shown` now. */
export function mayWatchShown(viewer: Viewer, shown: Shown, facts: WatchFacts = {}): boolean {
  switch (WATCH_RULE[viewer][shown]) {
    case 'yes':
      return true
    case 'no':
      return false
    case 'by switch':
      return switchAdmits(viewer, facts.switch)
    case 'if turned on':
      return facts.turnedOn === true && switchAdmits(viewer, facts.switch)
    case 'its sector':
      return !!facts.sector?.viewer && facts.sector.viewer === facts.sector.tile
  }
}

/**
 * Whether any switch could let `viewer` watch `shown`: what the box can say of a Mac's or a PC's window before it asks
 * that computer, whose switch it does not hold. The computer then asks `mayWatchShown` with its own.
 */
export function mayAskToWatch(viewer: Viewer, shown: Shown, facts: Pick<WatchFacts, 'turnedOn'> = {}): boolean {
  const cell = WATCH_RULE[viewer][shown]
  return cell === 'yes' || cell === 'by switch' || (cell === 'if turned on' && facts.turnedOn === true)
}

/**
 * The switch a computer holds: `computer.video.remote` is '0' off, '1' my computers and my phone, and unset my
 * computers on a kind that may be watched (`KIND_RULES.watched`), else off.
 */
export function watchSwitchOf(value: string | null | undefined, kind: ComputerKind): WatchSwitch {
  if (value === '0') return 'off'
  if (value === '1') return 'phone'
  return KIND_RULES[kind].watched ? 'computers' : 'off'
}

/** A key's computer by kind, as the box's bindings and its giver say (index.ts `kindOfKey`), with a managed one's sector. */
export type KeyKind = { kind: HostKind; sector?: string | null } | null

/**
 * The viewer a socket is. A remote caller needs `approve` on a `client` key, as before. The box's binding of the
 * key's computer wins over what the key said of itself when it paired: a bound `own`, given or managed computer is
 * that kind, and a device key the box binds to no computer is given, whatever `client` it named. Then a phone's key is
 * the phone, the giver's key the giver, and any other key (an old full key that is not the giver's, a key the box
 * knows no computer for) counts as given. Off the box `kindOfKey` is absent and every desktop key reads as given: a
 * Mac or a PC answers no viewer but its own desktop and the box's publish leg.
 */
export function viewerOf(principal: Principal, o: { desktop: boolean; kindOfKey?: (keyId: string) => KeyKind }): { viewer: Viewer; sector: string | null } {
  if (principal.kind === 'local') return { viewer: o.desktop ? 'self' : 'none', sector: null }
  if (principal.audience !== 'client' || !allows(principal.caps, 'approve')) return { viewer: 'none', sector: null }
  const known = o.kindOfKey?.(principal.keyId) ?? null
  if (known?.kind === 'own' || known?.kind === 'given') return { viewer: known.kind, sector: null }
  if (known?.kind === 'managed') return { viewer: 'managed', sector: known.sector ?? null }
  if (principal.caps.includes('device')) return { viewer: 'given', sector: null }
  if (principal.client === 'phone') return { viewer: 'phone', sector: null }
  return { viewer: known?.kind === 'giver' ? 'giver' : 'given', sector: null }
}

/** The viewers the box passes to a Mac or a PC by the publish leg: the only ones a computer's window can ever go to. */
export const PUBLISH_VIEWERS = ['giver', 'phone', 'own'] as const
export type PublishViewer = (typeof PUBLISH_VIEWERS)[number]
export const isPublishViewer = (v: Viewer): v is PublishViewer => (PUBLISH_VIEWERS as readonly string[]).includes(v)

/**
 * A computer as shown, by its kind on the box's host list: an old full key (`admin`) reads as `own` until he marks
 * it (hostOrderRules.ts `ownComputer`), so his own Macs on such keys stay watchable by their switch. A computer the
 * box knows no kind for reads as `given`: never watched.
 */
export const shownKind = (kind: HostKind | null | undefined): ComputerKind => (kind === 'admin' ? 'own' : (kind ?? 'given'))
