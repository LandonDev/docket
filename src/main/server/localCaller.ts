import { statSync } from 'node:fs'
import { createHash, timingSafeEqual } from 'node:crypto'
import { allows, bareLocal, BARE_LOCAL_CAPS, requiredCapability, type Capability, type Principal } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'

/**
 * Who a caller on this host's own socket is (plan slice A1, docs/agents/remote-access.md "The local socket").
 *
 * The socket listens on 127.0.0.1 and asks only that no browser Origin came with the upgrade (originAllowed.ts), so
 * any process of the machine opens it: a thread's shell, a script, `tc-local`. The port therefore says nothing of who
 * pressed. A socket is his when it proves it:
 * - his window says this start's window secret (`Principal.ownWindow`, needClear.ts `markOwnWindow`);
 * - on an isolated copy, a proof's script says the copy's owner key (`Principal.ownerKey`, `markOwnerKey` below);
 * - on a host with no window (the box), nothing on the socket is his: his press comes through a paired key.
 * Until then the socket is held as a key that reads and operates would be (`BARE_LOCAL_CAPS`), by the same table
 * every key is judged by (`requiredCapability`), so every answer, send, grant, link and setting is refused it, the
 * ones added later too. The host's own in-process calls never were a socket and are not judged here.
 *
 * This closes the socket. It hides no file: a shell on the machine still reads the database, the vault key and
 * the agents' own config, as the docs say.
 */

/** What a refused call hears. One line, in plain words, with the way through for each kind of caller. */
export const notHisWords = (method: string): string =>
  `forbidden: ${method} is the owner's own press, from his window or a paired device; a thread, a script or a shell on this computer cannot make it. ` +
  `A proof on an isolated copy says the copy's owner key first (scripts/lib/ownerKey.ts); on the box an operator opens ${OPERATOR_FILE} as root for ${OPERATOR_LIFE_MINUTES} minutes.`

/** The same, when root's file is there but its time is up: the door closed itself. */
export const doorClosedWords = (method: string): string =>
  `${notHisWords(method)} The operator's door closed: ${OPERATOR_FILE} is older than ${OPERATOR_LIFE_MINUTES} minutes; remove it and make it again to open the door.`

/**
 * Calls above read and operate that a bare local socket keeps, each a host tool's and none a press of his:
 * - `code.announce`: the release script on the box tells its own host a code pack is ready (scripts/code-pack.ts).
 * - `host.deployStatus`: the release script reads whether a deploy runs (scripts/release.ts). A read.
 * - `remote.status`, `remote.keys.list`, `remote.pairings.list`, `remote.environments.list`, `doctor.profile`,
 *   `harness.warm`, `harness.status`, `memory.status`: an operator's reads and upkeep through `tc-local`; they show
 *   no secret (a key's token exists once, at its making) and decide nothing.
 * `remote.keys.create`, `remote.pairings.create` and their revokes are kept under a ceiling, see `bareMint`.
 */
export const BARE_LOCAL_ALSO: ReadonlySet<string> = new Set([
  'code.announce',
  'host.deployStatus',
  'remote.status',
  'remote.keys.list',
  'remote.pairings.list',
  'remote.environments.list',
  'doctor.profile',
  'harness.warm',
  'harness.status',
  'memory.status'
])

/**
 * The bridge's own calls: `app.*` answers as the thread whose token it carries (apptools.ts `bridgeCallRefusal`) and
 * `mac.*` is a box thread's command on its Mac, judged by that Mac's policy. Both come from the bridge a harness
 * runs, over this socket, and neither is a press of his.
 */
const bridgeCall = (method: string): boolean => method.startsWith('app.') || method.startsWith('mac.')

/**
 * Making and ending keys from a bare local socket: a key or a pairing that only reads, and the end of one that only
 * reads. Such a key presses nothing: no answer, send, start or setting, and nothing it writes is his. The box's
 * deploy probe makes a read-only pairing, redeems it and ends both after every update (scripts/box/box-probe.mjs,
 * which root installs); the proof kit's window pairs with one. Every other key or pairing is his window's to make
 * (or the box operator's, or a copy's owner's).
 */
export const BARE_MINT: ReadonlySet<string> = new Set(['remote.keys.create', 'remote.pairings.create', 'remote.keys.revoke', 'remote.pairings.revoke'])

const weak = (caps: readonly string[] | undefined): boolean => !!caps && caps.length > 0 && caps.every((cap) => cap === 'read')

/**
 * Presses the table lets a reader and operator make that are his alone (`ownerPressRefusal`), since each decides what
 * runs, what every thread is told, or speaks for him:
 * - `session.answer`: his answer to a thread's question card ("just go" is his word only);
 * - `batch.setRules`: a batch's steps, commands run at its end; `work.projects.setSteps`: a project's ship steps,
 *   the same commands for every batch that lands there; `session.setThreadRules`: what a thread is told;
 * - Workspace servers and tool rules also require admin at the Work boundary.
 * - `computer.drive`: who drives a computer, his Take over and its hand back to the agent.
 * The app's own paths that answer for him by his rule never come through this door: Away's allow (sessions.ts, in
 * process), a master's `answer_agent` to its own child (`app.answerAgent`, the thread's own token) and a far parent's
 * `thread.answer` over a computer's link.
 */
export const OWNER_PRESSES: ReadonlySet<string> = new Set(['session.answer', 'batch.setRules', 'work.projects.setSteps', 'session.setThreadRules', 'computer.drive',
  'work.addons.grant', 'work.addons.list', 'work.addons.propose', 'work.addons.revoke', 'work.addons.set', 'work.outbox.setForWork', 'work.outbox.setRules'])

/**
 * And on an isolated copy alone, never on his data: `work.set`. The deploy trial's probe turns Work on in its
 * scratch data to read each pillar (scripts/box/probe-work.mjs, which root installs on the box and a release
 * cannot change), and a copy's switch is nobody's setting.
 */
export const BARE_COPY_ALSO: ReadonlySet<string> = new Set(['work.set'])

/**
 * What a worker's own shell may ask while it is set up with no window (src/main/worker.ts, scripts/worker/docket-join):
 * use a setup link, only while the worker is linked to nothing, and read how the setup stands. The link opens nothing
 * by itself: he allows the computer on his Mac, by the three words both show.
 */
export const WORKER_JOIN: ReadonlySet<string> = new Set(['devices.setup.peek', 'devices.setup.start'])
export const WORKER_READS: ReadonlySet<string> = new Set(['devices.setup.state', 'host.readiness'])

export interface LocalAt {
  /** This host is a worker: linked to nothing yet (`open`), or set up. */
  worker?: 'open' | 'linked'
  /** This host runs on an isolated copy, not his data (src/main/ownerKey.ts `hisOwnData`). */
  copy?: boolean
  /** The operator's door stands open (`operatorState`): a host with no window, root made the file, and its time is not up. */
  operator: boolean
  /** Root's file is there but its time is up: a refusal says the door closed itself. */
  doorClosed?: boolean
  /** The caps of the key or pairing (open or redeemed, never a setup link's) a revoke names; undefined when there is none. */
  capsOf(kind: 'key' | 'pairing', id: string): readonly string[] | undefined
}

/** Why a bare local socket may not mint or end what this request names; null when it may. */
function bareMint(req: { method: string; params?: unknown }, at: LocalAt): string | null {
  const params = (req.params ?? {}) as { caps?: unknown; setup?: unknown; id?: unknown }
  if (req.method === 'remote.keys.create' || req.method === 'remote.pairings.create') {
    if (params.setup !== undefined) return notHisWords(req.method)
    return Array.isArray(params.caps) && weak(params.caps as string[]) ? null : notHisWords(req.method)
  }
  const id = typeof params.id === 'string' ? params.id : ''
  return weak(at.capsOf(req.method === 'remote.keys.revoke' ? 'key' : 'pairing', id)) ? null : notHisWords(req.method)
}

/**
 * What a local caller may not ask; null when it may. Only a bare socket is judged: his window, a copy's owner and
 * the host's own calls pass, as the local socket always has.
 */
export function localRefusal(principal: Principal, req: { method: ClientRequest['method']; params?: unknown }, at: LocalAt): string | null {
  if (!bareLocal(principal) || at.operator) return null
  const need = requiredCapability(req)
  if (need !== 'local' && allows(BARE_LOCAL_CAPS as Capability[], need)) return null
  if (bridgeCall(req.method) || BARE_LOCAL_ALSO.has(req.method) || (at.copy && BARE_COPY_ALSO.has(req.method))) return null
  if ((at.worker && WORKER_READS.has(req.method)) || (at.worker === 'open' && WORKER_JOIN.has(req.method))) return null
  if (BARE_MINT.has(req.method)) return bareMint(req, at)
  return at.doorClosed ? doorClosedWords(req.method) : notHisWords(req.method)
}

/** Whether this caller presses as him: a key is judged by its own rules elsewhere; a local one must not be bare. */
export const pressesAsHim = (principal: Principal, at: Pick<LocalAt, 'operator'>): boolean =>
  principal.kind === 'local' && principal.thread === undefined && (!bareLocal(principal) || at.operator)

/**
 * A press the table lets a reader and operator make but that is his alone, since it decides what runs or what
 * every thread is told (a batch's steps, a thread's rules): his window here, or a client key of his that may
 * approve and is not waiting for Allow. The MCP facade's keys are another agent's, whatever they hold. Null when
 * it is his.
 */
export function ownerPressRefusal(principal: Principal, method: string, at: Pick<LocalAt, 'operator'>): string | null {
  if (principal.kind === 'local') return pressesAsHim(principal, at) ? null : notHisWords(method)
  if (principal.audience !== 'client' || principal.caps.includes('pending') || !allows(principal.caps, 'approve')) return notHisWords(method)
  return null
}

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()

/**
 * Mark a local socket as an isolated copy's owner once it has said the copy's key (index.ts, the `#owner` frame).
 * As the window's mark: only a socket's own principal, never one that named a thread, and a wrong word changes
 * nothing. A host with no key (every host on his real data) marks no one.
 */
export function markOwnerKey(principal: Principal, said: string, key: string | undefined): boolean {
  if (principal.kind !== 'local' || principal.socket !== true || principal.thread !== undefined) return false
  if (!key || !timingSafeEqual(digest(said), digest(key))) return false
  principal.ownerKey = true
  return true
}

/**
 * The operator's door on a host with no window. `tc-local` on the box was the implicit admin, and a thread's shell
 * there is the same Unix user, so the socket cannot tell his shell from a thread's. Root can: the service's user
 * holds no sudo, so a file only root can make says he is at the keyboard. While it exists every local socket is
 * the operator's (a thread's too, so it is opened for the minutes a pairing or a repair takes, then removed):
 *
 *   sudo touch /etc/temp-code.operator   …   sudo rm /etc/temp-code.operator
 *
 * A file the service's own user could have made (not root's, or writable by others) opens nothing.
 */
export const OPERATOR_FILE = '/etc/temp-code.operator'

/** How long root's file opens the door, counted from its last change: a forgotten file must not leave the box open. */
export const OPERATOR_LIFE_MINUTES = 15
export const OPERATOR_LIFE_MS = OPERATOR_LIFE_MINUTES * 60_000

type Stat = { uid: number; mode: number; mtimeMs: number; ctimeMs: number; isFile(): boolean }

/** The door as it stands: open (with when it closes), closed by its time (`expired`), or shut (no such file of root's). */
export type OperatorDoor = { state: 'open'; until: number } | { state: 'expired'; since: number } | { state: 'shut' }

/**
 * Root's file, read at each call. It opens the door only while its last change is under fifteen minutes old, by
 * both its modified and its changed time: `touch -d` can date the first ahead, never the second, which the kernel
 * sets. A file the service's own user could have made (not root's, or writable by others) opens nothing.
 */
export function operatorState(headless: boolean, now = Date.now(), path: string = OPERATOR_FILE, stat: (path: string) => Stat = statSync): OperatorDoor {
  if (!headless || process.platform === 'win32') return { state: 'shut' }
  let s: Stat
  try {
    s = stat(path)
  } catch {
    return { state: 'shut' }
  }
  if (!s.isFile() || s.uid !== 0 || (s.mode & 0o022) !== 0) return { state: 'shut' }
  const changed = Math.max(s.mtimeMs, s.ctimeMs)
  const age = now - Math.min(s.mtimeMs, s.ctimeMs)
  if (age < 0 || age >= OPERATOR_LIFE_MS || changed - now > 60_000) return { state: 'expired', since: Math.min(s.mtimeMs, s.ctimeMs) + OPERATOR_LIFE_MS }
  return { state: 'open', until: Math.min(s.mtimeMs, s.ctimeMs) + OPERATOR_LIFE_MS }
}

export const operatorOpen = (headless: boolean, now?: number, path?: string, stat?: (path: string) => Stat): boolean =>
  operatorState(headless, now, path, stat).state === 'open'

/** What doctor.get says of the door: shut, open until a time, or closed by its time since one (ISO times). */
export const doctorDoor = (door: OperatorDoor): { state: OperatorDoor['state']; file: string; until?: string; since?: string } =>
  door.state === 'open'
    ? { state: 'open', file: OPERATOR_FILE, ...(Number.isFinite(door.until) ? { until: new Date(door.until).toISOString() } : {}) }
    : door.state === 'expired'
      ? { state: 'expired', file: OPERATOR_FILE, since: new Date(door.since).toISOString() }
      : { state: 'shut', file: OPERATOR_FILE }

/** One line in the log each time the door opens or closes, read where the host asks it. */
export function watchDoor(read: () => OperatorDoor, log: (line: string) => void = (line) => console.log(line)): () => OperatorDoor {
  let last: OperatorDoor['state'] = 'shut'
  return () => {
    const door = read()
    if (door.state !== last) {
      if (door.state === 'open') log(`[operator] the door is open until ${new Date(door.until).toISOString()}: every local socket presses as the owner`)
      else if (last === 'open') log(`[operator] the door closed${door.state === 'expired' ? ` after ${OPERATOR_LIFE_MINUTES} minutes` : ''}`)
      last = door.state
    }
    return door
  }
}
