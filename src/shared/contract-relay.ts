import { BrowserEndpointsSchema, type BrowserEndpoints } from './browserEndpoints'
import { z } from 'zod'
import { HeldRefSchema } from './work/acts'
import { NoticeWorkSchema } from './work/tell'
import type { ClientRequest } from './contract'
import { WORK_NOT_CARRIED, WORK_RELAY } from './contract-work'
import { MODEL_TESTS_RELAY } from './contract-modelTests'
import { SERVERS_NOT_CARRIED } from './contract-servers'
import type { HostKind, ManagedBy } from './computerKind'
import type { BuildFacts } from './deployDrift'
import { HostFactsSchema } from './hostFacts'
import { MANAGE_METHODS } from './manage'
import { MacPresenceSchema, PowerStateSchema, ScreenStateSchema, type MacPresence, type PowerState, type ScreenState } from './macPresence'

/**
 * The relay (docs/box.md "The relay: the phone and the API reach the Mac
 * through the box"). A client paired with the box opens a second socket
 * lane, `/ws?ticket=…&host=<envId>`, and the box serves it under the Mac's
 * environment id: every request frame crosses the Mac's admin peer link as
 * a `relay.frame` peer call, the Mac's own `attach()` answers it on a
 * virtual socket, and the Mac's frames come back verbatim as `relay.frames`.
 * The box keeps every relayed host's presence (link, screen, power) and
 * refuses a call a state forbids with one typed line. `/mcp` takes a
 * relayed host as one more host (`relay.facade`).
 */

/** The offer a Mac makes in `peer.register` when it will serve relayed lanes and facade calls. */
export const RELAY_OFFER = 'relay'
/** `/ws?ticket=…&host=<envId>`: the query that makes a socket a relayed lane. */
export const RELAY_HOST_QUERY = 'host'
/** Close codes the box uses on a relayed lane. */
export const RELAY_CLOSE_UNREACHABLE = 4010 // the link to the host dropped (or the host went to sleep)
export const RELAY_CLOSE_HOST_CLOSED = 4011 // the host closed its end (backpressure, shutdown)
export const RELAY_CLOSE_CONTRACT = 4012 // the host speaks another contract version
/** One relay.open / relay.frame / relay.close peer call gets this long. */
export const RELAY_CALL_MS = 30_000
/** One relay.facade peer call gets this long (a facade read is bounded; a start may spawn a harness). */
export const RELAY_FACADE_MS = 60_000
/** Bytes of frames one relay.frames request carries at most (a single larger frame goes alone). */
export const RELAY_FRAMES_MAX_BYTES = 2 * 1024 * 1024
/** Queued bytes on a virtual socket past which the host closes it. */
export const RELAY_SOCKET_BUFFER_MAX = 16 * 1024 * 1024
/** The Mac sends its presence this often while a link is up, change or not. */
export const RELAY_HEARTBEAT_MS = 60_000
/** The box keeps the last picture of this many hosts. */
export const RELAY_HOSTS_MAX = 16

// A host's own picture of its screen and power lives in macPresence.ts, apart
// from this file's method table: the renderer's first paint reads it.
export { MacPresenceSchema, PowerStateSchema, ScreenStateSchema, type MacPresence, type PowerState, type ScreenState }

/** One host reachable through the relay, as the box sees it (wireSchemas.ts HostPresenceSchema pins it). */
export interface HostPresence {
  environmentId: string
  /** The computer's one name as it said in peer.register or its last presence (src/main/hostLabel.ts); "Mac" for an older host that said nothing. */
  name: string
  /** The machine's stamp as it said in peer.register (src/main/hardwareId.ts): what a past identity is folded by
   *  (hostNames.ts `pastIdentities`). Absent from an older host. */
  hardware?: string
  /** `darwin`, `linux`, …; from the host's build, else `unknown`. */
  platform: string
  link: 'up' | 'down'
  /** When `link` last changed (the box's clock). */
  since: number
  screen: ScreenState
  power: PowerState
  /** The screen saver is up with no password needed (MacPresence.saver); absent when not, or from an older host. */
  saver?: boolean
  /** The last frame the box took from the host's link (register, presence, reply), null before any. */
  lastSeenAt: number | null
  build: BuildFacts | null
  /** What the host takes beyond the contract, as its own presence last said (MacPresence.features); absent from an
   *  older host. A relayed lane's hello carries them. */
  features?: string[]
  /** Its kind (computerKind.ts `hostKind`), for words only; absent from an older box and for a host it cannot tell. */
  kind?: HostKind
  /** Who administers it, when `kind` is `managed`. */
  managed?: ManagedBy
}

/** The one word a client acts on. */
export type RelayState = 'available' | 'locked' | 'asleep' | 'unreachable'

export function relayState(p: Pick<HostPresence, 'link' | 'screen' | 'power'>): RelayState {
  if (p.link === 'down') return 'unreachable'
  if (p.power === 'asleep') return 'asleep'
  if (p.screen === 'locked') return 'locked'
  return 'available'
}

const two = (n: number): string => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The local date parts of a moment, in `timeZone` when given (tests), else the process zone. */
function parts(at: number, timeZone?: string): { day: number; month: number; year: number; hour: number; minute: number } {
  if (!timeZone) {
    const d = new Date(at)
    return { day: d.getDate(), month: d.getMonth(), year: d.getFullYear(), hour: d.getHours(), minute: d.getMinutes() }
  }
  const got: Record<string, number> = {}
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(at)))
    if (p.type !== 'literal') got[p.type] = Number(p.value)
  return { day: got.day, month: got.month - 1, year: got.year, hour: got.hour % 24, minute: got.minute }
}

/** `HH:MM` in local time; `D Mon HH:MM` when not today. Pure: takes `now`; `timeZone` fixes the zone (tests). */
export function sinceText(since: number, now: number, timeZone?: string): string {
  const s = parts(since, timeZone)
  const n = parts(now, timeZone)
  const clock = `${two(s.hour)}:${two(s.minute)}`
  const today = s.day === n.day && s.month === n.month && s.year === n.year
  return today ? clock : `${s.day} ${MONTHS[s.month]} ${clock}`
}

/**
 * The refusal for a call to a host in this state, or null when it may run.
 * `need` is the method's row in RELAY_METHODS: a `screen` method is refused on a
 * locked host, everything is refused on an asleep or unreachable one.
 *   unavailable: the Mac is locked
 *   unavailable: the Mac is asleep
 *   unavailable: the Mac is unreachable since 09:14
 */
export function relayRefusal(p: HostPresence, need: 'link' | 'screen', now: number, timeZone?: string): string | null {
  const state = relayState(p)
  if (state === 'unreachable') return `unavailable: the Mac is unreachable since ${sinceText(p.since, now, timeZone)}`
  if (state === 'asleep') return 'unavailable: the Mac is asleep'
  if (state === 'locked' && need === 'screen') return 'unavailable: the Mac is locked'
  return null
}

/** The same words for a request the link drop cut: `linkDown: the Mac is unreachable since 09:14`. */
export function linkDownText(p: Pick<HostPresence, 'since'>, now: number, timeZone?: string): string {
  return `linkDown: the Mac is unreachable since ${sinceText(p.since, now, timeZone)}`
}

const MANAGE_RELAY = Object.fromEntries(Object.keys(MANAGE_METHODS).map((m) => [m, 'link' as const])) as Record<keyof typeof MANAGE_METHODS, 'link'>

/** Which contract methods a relayed lane forwards, and what each needs on the host. */
export const RELAY_METHODS: Partial<Record<ClientRequest['method'], 'link' | 'screen'>> = {
  // the shell
  'catalog.get': 'link',
  // the computers being driven on that host: the phone's Computers list and its live pictures name their threads by these rows
  'computer.sessions': 'link',
  // Stop on a Mac's row from the phone's full screen: computer use ends for that thread's turn, on the Mac
  'computer.stop': 'link',
  'computer.code': 'link',
  'workspace.list': 'link',
  // a new Work workspace from the phone's Work band, on the host the lane names (milestone 46)
  'workspace.create': 'link',
  'workspace.icon': 'link',
  // a rename from the phone, on the host the lane names; that host forwards it to the settings home
  'workspace.rename': 'link',
  'workspace.root': 'link',
  'project.list': 'link',
  'project.changes': 'link',
  'project.diff': 'link',
  'project.files': 'link',
  'project.log': 'link',
  'project.branches': 'link',
  'project.show': 'link',
  'project.compare': 'link',
  'project.blame': 'link',
  'file.read': 'link',
  'fs.media': 'link',
  // a media file's bytes by its token (milestone 47: the phone's short video and small picture);
  // the token is the serving host's own (server/media.ts), so it goes to that host; admin there
  'media.read': 'link',
  // a page a thread showed (`html_render`), for the main process of a window that reaches the thread's computer through the box
  'page.read': 'link',
  // an HTML file's live page on a computer the window reaches through the box: its token is that computer's own
  'fs.page': 'link',
  'fs.pagePart': 'link',
  'fs.readPreview': 'link',
  'fs.read': 'link',
  'fs.list': 'link',
  'fs.projectFiles': 'link',
  // a file by its path on a computer the window reaches through the box: a link in a thread looks for it, opens it in the
  // editor, saves an edit back and copies it here (renderer lib/links); each passes that computer's own path fence
  'fs.inspectPaths': 'link',
  'fs.listPath': 'link',
  'fs.readText': 'link',
  'fs.readBase64': 'link',
  'fs.readPart': 'link',
  'fs.tree': 'link',
  'fs.statFiles': 'link',
  'fs.digest': 'link',
  'fs.writeText': 'link',
  'search.project': 'link',
  'session.search': 'link',
  'notes.get': 'link',
  'notes.list': 'link',
  'notes.search': 'link',
  'rules.get': 'link',
  'plans.get': 'link',
  'defaults.get': 'link',
  'defaults.list': 'link',
  'review.get': 'link',
  'hosts.get': 'link',
  'reviewRecipes.get': 'link',
  // threads
  'session.list': 'link',
  'session.changes': 'link',
  'session.events': 'link',
  'session.rowBody': 'link',
  // a running item's output from an offset (taskLog.ts): the phone's follow-the-tail page reads a relayed host's too
  'session.taskLog': 'link',
  'session.subscribe': 'link',
  'session.unsubscribe': 'link',
  // the thread the phone shows, so its rows leave the Mac's push coalescer at once
  'session.focus': 'link',
  'session.context': 'link',
  'session.create': 'link',
  'session.send': 'link',
  'session.forward': 'link',
  'session.alsoSend': 'link',
  'session.forwardFiles': 'link',
  'session.interrupt': 'link',
  // Stop on one background task, for a computer without `running.stop`; and Compact on the composer's meter
  'session.stopTask': 'link',
  'session.compact': 'link',
  'session.approve': 'link',
  'session.answer': 'link',
  'session.permission': 'link',
  'session.tune': 'link',
  'session.rename': 'link',
  'session.archive': 'link',
  'session.pin': 'link',
  'session.pause': 'link',
  'session.resume': 'link',
  'session.start': 'link',
  'session.continue': 'link',
  'session.notes.get': 'link',
  'session.notes.set': 'link',
  'queue.list': 'link',
  'queue.add': 'link',
  'queue.remove': 'link',
  'queue.update': 'link',
  'queue.reorder': 'link',
  'queue.compactNext': 'link',
  'queue.steer': 'link',
  'plan.implement': 'link',
  'projectPlan.get': 'link',
  'projectPlan.linkOf': 'link',
  // a master's run plan on the computer that keeps it: a window or the phone reaches a Mac's through the box
  'runPlan.get': 'link',
  'runPlan.brief': 'link',
  'runPlan.start': 'link',
  'runPlan.release': 'link',
  'runPlan.hold': 'link',
  'runPlan.sendGo': 'link',
  'batch.get': 'link',
  // a Mac's master on the phone's board: the answer, and the relayed lane then hears that master's board pushes
  'batch.board': 'link',
  // the sheet's press-time shelf read reaches a Mac master through the box, as the board does (I R13-O1)
  'batch.done': 'link',
  'batch.children': 'link',
  // the phone's Masters page: a Mac reached through the box tells its own masters
  'batch.masters': 'link',
  'batch.timeline': 'link',
  'batch.log': 'link',
  'eta.get': 'link',
  'eta.summaries': 'link',
  'eta.board': 'link',
  'eta.usual': 'link',
  'eta.report': 'link',
  'looks.get': 'link',
  'looks.list': 'link',
  'resources.list': 'link',
  'resources.listAll': 'link',
  'resources.made.list': 'link',
  'resources.made.change': 'link',
  'resources.board.open': 'link', 'resources.board.edit': 'link', 'resources.board.undo': 'link', 'resources.board.make': 'link', 'resources.board.versions': 'link', 'resources.board.restore': 'link',
  'resources.pictures.get': 'link',
  'resources.pictures.edit': 'link',
  'resources.pictures.new': 'link',
  'checkpoint.status': 'link',
  // his Undo and Keep of a thread's files, on the computer the files are on
  'checkpoint.undo': 'link',
  'checkpoint.keep': 'link',
  // attachments land in the Mac thread's own dir; the Mac fences the paths
  'attachment.begin': 'link',
  'attachment.chunk': 'link',
  'attachment.commit': 'link',
  'attachment.abort': 'link',
  'attachment.settings': 'link',
  'attachment.digest': 'link',
  'attachment.readRange': 'link',
  'attachment.read': 'link',
  // GitHub, read from the Mac's checkout
  'github.inbox': 'link',
  'github.inboxRefresh': 'link',
  'github.details': 'link',
  'github.thread': 'link',
  'github.prDiff': 'link',
  'github.prStatus': 'link',
  // devices: the Mac answers for itself on a relayed lane
  'host.devices.hosts': 'link',
  'host.devices': 'link',
  'host.devices.watch': 'link',
  'host.devices.unwatch': 'link',
  'host.simulator.shutdown': 'link',
  'host.simulator.delete': 'link',
  'host.device.openXcode': 'screen',
  // steering a Mac thread's batch, plan, review, resources and routing (both hosts gate the caps)
  'session.reroute': 'link',
  'session.setMaster': 'link',
  'session.successorPlan': 'link',
  'away.history': 'link',
  'reviewPins.list': 'link',
  'reviews.list': 'link',
  'reviews.view': 'link',
  'reviews.history': 'link',
  'reviewPins.set': 'link',
  // a Mac thread read on the phone is read on the Mac
  'session.markRead': 'link',
  'session.markUnread': 'link',
  'session.server': 'link',
  // a need cleared on the phone or another window is cleared on the thread's own computer
  'session.clearNeed': 'link',
  'session.batch': 'link',
  'review.override': 'link',
  'resources.remove': 'link',
  'batch.setRules': 'link',
  'batch.stopStep': 'link',
  'batch.clearNeed': 'link',
  'sister.get': 'link',
  'sister.open': 'link',
  'sister.model': 'link',
  'sister.stop': 'link',
  'sister.startOver': 'link',
  'sister.restore': 'link',
  'sister.seen': 'link',
  'sister.compact': 'link',
  'sister.context': 'link',
  'batch.seen': 'link',
  'batch.summarize': 'link',
  'batch.adopt': 'link',
  'batch.archive': 'link',
  'looks.build': 'link',
  'looks.note': 'link',
  'looks.note.remove': 'link',
  'looks.notes.send': 'link',
  'projectPlan.pin': 'link',
  'projectPlan.tick': 'link',
  'projectPlan.link': 'link',
  'macBridge.thread.get': 'link',
  // the Mac's project and workspace settings, as the phone's settings sheet edits them (admin on both hosts)
  'accounts.list': 'link',
  'project.setAccounts': 'link',
  'project.setStartOn': 'link',
  'workspace.setAccounts': 'link',
  'project.setPreamble': 'link',
  'workspace.setPreamble': 'link',
  'workspace.setDesignSystem': 'link',
  'workspace.detectDesignSystem': 'link',
  'project.settings.get': 'link',
  'project.settings.set': 'link',
  'project.ensureLinked': 'link',
  // a new thread's own worktree, made on the computer it will run on (One Docket's draft, docs/agents/one-docket.md
  // "A thread's own worktree"); a managed computer still refuses it from afar (devices/managedFence.ts)
  'project.create': 'link',
  'project.cloneAll': 'link',
  'checkouts.pull': 'link',
  'plans.set': 'link',
  'review.set': 'link',
  'hosts.set': 'link',
  'reviewRecipes.set': 'link',
  // A computer's page and Load read from a window on another of his computers (plan one's C4, several-computers.md
  // "A window sees every computer")
  'admission.get': 'link',
  'limits.settings': 'link',
  'keeper.get': 'link',
  'updates.idle.get': 'link',
  'doctor.get': 'link',
  'antigravity.path': 'link',
  'userServers.get': 'link',
  'host.name.get': 'link',
  'host.readiness': 'link',
  'load.get': 'link',
  // a far computer's things, read on that computer (running.ts): a thread's section and a computer's list ask it there
  'running.get': 'link',
  // his Stop on a far computer's thing, checked at the relay and again on that computer
  'running.stop': 'link',
  'power.status': 'link',
  // and their setters (D1b): plan one's manage table, which the box and the computer each ask of the caller (manage.ts)
  ...MANAGE_RELAY,
  // the host's own harness and memory sync with its links: the Mac answers for itself (admin on both hosts)
  'harness.status': 'link',
  'harness.sync': 'link',
  'memory.status': 'link',
  'memory.sync': 'link',
  // Work (contract-work.ts): the switch and every pillar method a key can hold, unless its pillar's relay row keeps it here; a workspace may live on the Mac
  ...WORK_RELAY,
  // Model tests (contract-modelTests.ts): kept on the settings home, every call answered there
  ...MODEL_TESTS_RELAY
}

/**
 * Methods the phone speaks that never cross, by design; the phone reads them on the box's own lane.
 *  - host.deployStatus, host.deploy, host.log: the box's own deploy trigger means nothing under another host's id.
 *  - macBridge.activity, macBridge.stop: the box's view of the calls its threads make into the Mac; under the
 *    Mac's id they would answer what the Mac serves instead, and Stop would act on the wrong side of the bridge.
 *  - away.get, away.set: Away is kept in step between linked hosts by their own peer leg; the box's answer stands for both.
 *  - video.open, video.close: a lane's stream is the box's own to open and close. The phone cannot reach the host it is
 *    relayed to, so the box asks that host to publish the window to it and answers the lane itself (remote/relay.ts
 *    `video`, docs/agents/live-video.md "From his other devices"); neither call crosses as a frame. video.paste,
 *    video.copy and video.size go into a stream the same socket opened, so they are the box's too.
 *  - computer.drive: the box's page and its Windows VM are the box's own rows, and a whole screen's Take over is the
 *    box's to carry (remote/relay.ts `video`, video/screenWheel.ts; from the phone only after Face ID); a Mac's or a
 *    PC's window is never driven from the picture.
 */
export const RELAY_NOT_CARRIED: readonly ClientRequest['method'][] = [
  // The phone asks the box directly, even for a move between two peers.
  'session.move.preview', 'session.move',
  // FleetSections.fleetSource uses a paired connection. The answering host owns the
  // facts watch, coordinates sync and checks update requests with the box.
  'hosts.facts', 'hosts.unwatch', 'sync.status', 'sync.now',
  'fleet.wants', 'fleet.update.run', 'fleet.update.cancel',
  'host.deployStatus',
  'host.deploy',
  'host.log',
  'macBridge.activity',
  'macBridge.stop',
  // Asks on his other computers (D1a): the box keeps them all and answers them on its own lane (remote/farAskBook.ts).
  'macBridge.far.list',
  'macBridge.far.decide',
  // Away is one state the hosts keep in step themselves (remote/awaySync.ts): the phone reads and sets it on each lane's own host.
  'away.get',
  'away.set',
  // Themes and models are kept in step by the hosts themselves (remote/appearanceSync.ts); a window writes its own host's.
  'appearance.get',
  'appearance.set',
  'workspaceLayout.get',
  'workspaceLayout.set',
  // What he asked for is kept in step the same way (remote/askListSync.ts); his window reads and presses on its own host.
  'askList.get',
  'askList.set',
  'askList.press',
  // The one set of thread defaults lives on the box and every computer follows it (RulesSync): the phone writes the
  // report's master on a host it is paired with itself, never through another's relay. The models agents may run on are
  // written the same way (SharedSettings.writer).
  'defaults.set',
  'rules.set',
  'video.open',
  'video.close',
  'video.paste',
  'video.copy',
  'video.size',
  'computer.drive',
  // Servers' home is the box, which the phone reaches itself; home asks a server's own computer (contract-servers.ts `SERVERS_FAR`)
  ...SERVERS_NOT_CARRIED,
  'peer.servers',
  // Work methods whose rows are this host's own (a pillar's relay row says `'never'`, contract-work.ts)
  ...WORK_NOT_CARRIED
]

/** Methods a relayed lane answers on the box itself (the key's own rows). */
export const RELAY_BOX_LOCAL: readonly ClientRequest['method'][] = [
  'remote.push.register',
  'remote.push.unregister',
  'remote.push.status',
  'remote.push.activity'
]

/** The refusal for a method in neither table. */
export const relayForbidden = (method: string): string => `forbidden: ${method} does not relay to another host`

// ── peer.call methods (box → host), inside the admin peer.call push ──────
export const RELAY_PEER_METHODS = ['relay.open', 'relay.frame', 'relay.close', 'relay.facade', 'relay.browserEndpoints'] as const
export type RelayPeerMethod = (typeof RELAY_PEER_METHODS)[number]
export const isRelayPeerMethod = (m: string): m is RelayPeerMethod => (RELAY_PEER_METHODS as readonly string[]).includes(m)

/** The relayed caller as the host sees it: the box key's row, never the secret. */
export const RelayPrincipalSchema = z.object({
  keyId: z.string().min(1).max(40),
  name: z.string().max(120),
  audience: z.enum(['client', 'mcp']),
  caps: z.array(z.enum(['read', 'operate', 'approve', 'admin', 'give', 'device', 'pending'])),
  /**
   * One of his own computers (shared/ownCaps.ts): its env id, the box's word. `own` itself never rides in `caps`, so
   * a host from before it reads the lane as the given computer's it also is (zod drops this field there).
   */
  own: z.string().min(1).max(64).optional(),
  /** The giver's window or his phone, on the box's word (D1b): the column a manage row is asked in there (manage.ts). */
  caller: z.enum(['giver', 'phone']).optional()
})
export type RelayPrincipal = z.infer<typeof RelayPrincipalSchema>

/** A lane's caller as the box sends it to the far host: `own` out of the caps, its computer named beside them. */
export function relayPrincipalOf(
  p: { keyId: string; name: string; audience: 'client' | 'mcp'; caps: readonly string[]; provedEnv?: string },
  caller?: 'giver' | 'phone' | null
): RelayPrincipal {
  const own = p.caps.includes('own') && p.provedEnv ? p.provedEnv : undefined
  return {
    keyId: p.keyId,
    name: p.name,
    audience: p.audience,
    caps: p.caps.filter((c): c is RelayPrincipal['caps'][number] => c !== 'own'),
    ...(own ? { own } : {}),
    ...(caller && !own ? { caller } : {})
  }
}

const socketId = z.string().min(1).max(40)
export const RelayOpenArgsSchema = z.object({ socketId, principal: RelayPrincipalSchema })
/** The frame is the client's request as the box parsed it (ClientRequestSchema); the host parses it again. */
export const RelayFrameArgsSchema = z.object({ socketId, frame: z.unknown() })
export const RelayCloseArgsSchema = z.object({ socketId, reason: z.string().max(200) })
export const RelayFacadeArgsSchema = z.object({
  principal: RelayPrincipalSchema,
  name: z.string().min(1).max(80),
  arguments: z.unknown()
})
export type RelayOpenArgs = z.infer<typeof RelayOpenArgsSchema>
export type RelayFrameArgs = z.infer<typeof RelayFrameArgsSchema>
export type RelayCloseArgs = z.infer<typeof RelayCloseArgsSchema>
export type RelayFacadeArgs = z.infer<typeof RelayFacadeArgsSchema>
/** No list asks for current endpoints. A list announces a move and asks for an acknowledgement. */
export const RelayBrowserEndpointsArgsSchema = z.object({ browserEndpoints: BrowserEndpointsSchema.optional() })
export type RelayBrowserEndpointsArgs = { browserEndpoints?: BrowserEndpoints }
export interface RelayCallParams {
  /** The box's environment id. */
  from: string
  args: RelayOpenArgs | RelayFrameArgs | RelayCloseArgs | RelayFacadeArgs | RelayBrowserEndpointsArgs
}
export interface RelayOpenResult {
  ok: true
  contract: number
}
export type RelayFacadeResult =
  | { ok: true; result: unknown }
  | { ok: false; code: 'not_found' | 'forbidden' | 'invalid' | 'conflict' | 'unavailable'; message: string }

// ── requests the host sends the box on its own link (admin) ─────────────
const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })
const from = z.string().min(1).max(200)
/** A notice of a thread on the host (remote/notifier.ts Notice, without `url`: the box's /ui cannot open it). */
export const RelayNoticeSchema = z.object({
  event: z.enum(['needs_you', 'finished', 'failed', 'stuck']),
  /** The phone's category and actions (notifier.ts NoticeKind); an older host leaves it out and the box reads it off `event`. */
  kind: z.enum(['approval', 'question', 'plan', 'waiting', 'finished', 'failed', 'stuck', 'batch', 'stopped']).optional(),
  /** Absent only on a notice of Work's (`work`). */
  threadId: z.string().min(1).max(200).optional(),
  title: z.string().max(300),
  /** The project or workspace the thread is in. */
  subtitle: z.string().max(300).optional(),
  body: z.string().max(1_000),
  ts: z.number().int(),
  seq: z.number().int(),
  /** The approval a phone may decide from the notification (kind `approval`), on the host the notice names. */
  requestId: z.string().max(200).optional(),
  /** A computer step held for the session tier: the phone's Run now and Skip (`tc.run-skip`). */
  choices: z.literal('run-skip').optional(),
  /** The host's own name: the phone adds it to the subtitle when several hosts are paired. */
  hostName: z.string().max(120).optional(),
  /** A window on the host shows the thread to its person now: the box tells its webhooks, not the phone. */
  onScreen: z.literal(true).optional(),
  /** An act held for the owner's press: the phone's tap opens this item in the Outbox (never a Send of its own). */
  held: HeldRefSchema.optional(),
  /** A master's needs-you item: the phone's tap opens the board at that row. */
  need: z.string().min(1).max(200).optional(),
  /** an agent's act on a server that waits: its wait (servers/asks.ts) */
  serverAsk: z.string().min(1).max(200).optional(),
  /** A notice of Work's with no thread (the day's digest, or a tell that cannot wait): what the phone's tap opens. */
  work: NoticeWorkSchema.optional()
})
export type RelayNotice = z.infer<typeof RelayNoticeSchema>
export const RelayRequestSchemas = [
  request('relay.browserEndpoints', z.object({ from, args: RelayBrowserEndpointsArgsSchema })),
  /** The host's presence changed, or its heartbeat, with the facts that moved since the last it sent (hostFacts.ts).
   *  The reply includes endpoints when the peer sent its own. */
  request('peer.presence', z.object({ from, presence: MacPresenceSchema, browserEndpoints: BrowserEndpointsSchema.optional(), facts: HostFactsSchema.optional() })),
  /** Frames the host's attach() sent on a relayed lane, in order. → { ok: true }, or an error naming an unknown socket. */
  request('relay.frames', z.object({ from, socketId, frames: z.array(z.unknown()).min(1).max(500), batchSeq: z.number().int().positive().optional() })),
  /** The host closed its end of a lane. → { ok: true } */
  request('relay.closed', z.object({ from, socketId, reason: z.string().max(200) })),
  /** A notice of a thread on the host, for the box's APNs, hub and webhooks. → { ok: true } */
  request('relay.notice', z.object({ from, notice: RelayNoticeSchema })),
  /** A proof seam (TEMP_CODE_E2E_PRESENCE=1 on an isolated instance): this host's presence, flipped by hand. → MacPresence */
  request('presence.set', z.object({ screen: ScreenStateSchema.optional(), power: PowerStateSchema.optional() }))
] as const
