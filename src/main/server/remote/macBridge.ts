import { isMovePeerMethod } from '@shared/contract-session-move'
import { browserEndpointsFromReply, type BrowserEndpoints } from '@shared/browserEndpoints'
import { randomBytes } from 'node:crypto'
import { isCode } from '@shared/computer/codeCard'
import { existsSync, statSync } from 'node:fs'
import { lstat, open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, posix, resolve, sep, win32 } from 'node:path'
import type { ClientRequest, ServerPush } from '@shared/contract'
import {
  heldFacts,
  trimNumber,
  MAC_APPROVAL_WAIT_MS,
  MAC_BRIDGE_OFF,
  MAC_BRIDGE_DEFAULT_MAX_RUNNING,
  MAC_BRIDGE_DEFAULT_MAX_THREADS,
  MAC_BRIDGE_MAX_RUNNING_CAP,
  MAC_BRIDGE_MAX_THREADS_CAP,
  MAC_BRIDGE_OFFER,
  MAC_FETCH_MAX_BYTES,
  MAC_LIST_MAX_ENTRIES,
  MAC_READ_DEFAULT_BYTES,
  MAC_RUN_DEFAULT_TIMEOUT_MS,
  MacBridgePolicySchema,
  MacFetchFileArgsSchema,
  MacListDirArgsSchema,
  MacReadFileArgsSchema,
  MacRunArgsSchema,
  type MacBridgeHeld,
  type MacBridgeHostPolicy,
  type MacBridgeLoad,
  type MacBridgeOutcome,
  type MacBridgeThreadAdmission,
  type MacBridgePolicy,
  type MacBridgePush,
  type MacBridgeRequest,
  type MacCallParams,
  type MacDirEntry,
  type MacFetchFileWire,
  type MacListDirResult,
  type MacReadFileResult,
  type MacRunResult
} from '@shared/contract-macbridge'
import type { MacDecideRemember } from '@shared/contract-macbridge-rules'
import { insideRoots, plainWindowsPath, realSpelling } from './fence'
import { isSecretPath } from './harnessSet'
import { coversHome, hostPath, MacBridgeRuleBook, readRemembers, runOffer, runRememberKind, workFloor } from './macBridgeRules'
import { runMacCommand, type RunningCommand } from './macRunner'
import { servePeerCall, type LinkRequest } from './peerCalls'
import { serveMacWrite, writeFoldersOf } from './macBridgeWrite'
import type { MacWriteFileResult } from '@shared/contract-macbridge'
import { threadRunsUnattended, workMustAsk, type MacAwayCaller, type MacCallThread } from '@shared/contract-macbridge'
import type { MacBridgeActivity, MacBridgeCall, MacCancelArgs, MacCancelResult, MacHeldArgs } from '@shared/contract-macbridge'
import { isMacFarPeerMethod, isMacJobPeerMethod, isMacPausePeerMethod, type MacPeerMethod } from '@shared/contract-macjobs'
import { MacFarDecideArgsSchema } from '@shared/contract-macbridge'
import { CREDENTIAL_PATH, farAnswerRefusal, type FarAskReport } from '@shared/farAsks'
import type { Target } from '@shared/computerKind'
import { isCrossHostPeerMethod } from '@shared/contract-crosshost'
import { isHostDevicesPeerMethod } from '@shared/contract-hostdevices'
import { isPublishPeerMethod } from '@shared/contract-publish'
import { isRelayPeerMethod } from '@shared/contract-relay'
import { isVideoPeerMethod } from '@shared/contract-videopublish'
import { isAddonSignInPeerMethod } from '@shared/contract-addonSignIn'
import { MacJobs, type JobSpawner } from './macJobs'
import { MacLoadGuard, type HoldEnd, type HoldKind, type LoadSample } from './macLoadGuard'
import {
  COMPUTER_HOLD_EXPIRED,
  COMPUTER_HOLD_STOPPED,
  COMPUTER_SWITCH_PREFIX,
  MAC_BRIDGE_DEFAULT_MAX_COMPUTER,
  MAC_BRIDGE_MAX_COMPUTER_CAP,
  MAC_COMPUTER_CODE_OFFER,
  MAC_COMPUTER_DRAG_TO_OFFER,
  MAC_COMPUTER_HOLD_OFFER,
  MAC_COMPUTER_KEEPS_OFFER,
  MAC_COMPUTER_OFFER,
  MAX_COMPUTER_PREFIX,
  isMacComputerPeerMethod
} from '@shared/contract-maccomputer'
import { MacComputer, type MacComputerHost, type ComputerRequestShape } from './macComputer'
import { BRIDGE_FORWARD_FETCH_MAX_BYTES, BRIDGE_FORWARD_OFFER, BRIDGE_FORWARDED_METHODS, ForwardAskerSchema, type ForwardAsker } from '@shared/forwarding'
import { PermissionPolicySchema, type PermissionPolicy } from '@shared/events'

/**
 * The Mac side of the Mac bridge (docs/box.md "The Mac bridge: what a box
 * thread may touch on the Mac"). A box thread's mac.* call arrives here as a
 * `peer.call` push on the link this Mac's main process holds to that box,
 * and the Mac decides everything:
 *
 *  - Per box, a policy (`macBridge.policy.<envId>`): off (nothing stored, or
 *    'off' once he sets it; a first link by his admin key stores read+run,
 *    remote/linkDefaults.ts) | read | read+run | full, and shared folders (`macBridge.shared.<envId>`):
 *    absolute dirs, never '/', never the home directory or one above it.
 *  - Reads and listings inside this Mac's app-managed roots or a shared
 *    folder go through without a prompt; any other path asks the person at
 *    the Mac, once per request, with "allow this folder for this thread".
 *    Under full, every other path goes through as well, except the keys and
 *    credentials macDenied names and the directories above home (`/`,
 *    `/Users`), which still ask every time.
 *  - The decision comes before any read: a path outside what the policy
 *    admits asks (or, with the bridge off, is refused) whether or not it
 *    exists, so the box learns nothing of it until the person allows.
 *  - Every command asks, showing argv and cwd, with a remember choice (exact,
 *    folder, program, thread; macBridgeRules.ts, which also holds the
 *    always-ask floor). It runs through the login shell (macRunner.ts).
 *  - A thread in full access on its box (permission `auto`, sent with every
 *    call) is never prompted: whatever the policy admits for the host goes
 *    through as if remembered, reads, writes, commands and jobs alike. The
 *    policy still rules: off refuses, read refuses commands.
 *  - A command admitted without a prompt (remembered, or such a thread) is
 *    `quiet` unless the host's "Show running commands"
 *    (`macBridge.showRunning.<envId>`, off by default under full, on
 *    otherwise) is on: the request still exists, with Stop, but carries
 *    `quiet: true` and the renderer draws no card for it (runPresentation).
 *  - Computer use (macComputer.ts): a host whose policy is above Off and
 *    whose switch (`macBridge.computer.<envId>`, off by default) is on gets
 *    the `computer` offer in peer.register, so its bridged threads get the
 *    four computer_* tools; each call runs here in a session keyed by the
 *    box thread, a live session holds a guard slot under the host's cap and
 *    its computer cap (`macBridge.maxComputer.<envId>`, default 2), and an
 *    acting call in safe and edits asks a card of kind computer; under full
 *    access only a money act's card asks (macComputer.ts `ask`, `decideAsk`).
 *  - The load guard (macLoadGuard.ts) sits between the decision and the
 *    spawn of every command and job: at most `macBridge.maxRunning.<envId>`
 *    (default 4) of a host's run at once, and while the Mac's one-minute
 *    load is over `macBridge.loadLimit`, when he set one by hand (back
 *    under at three quarters of it), none starts; unset, nothing is held
 *    for load. A call it holds is `held`, not refused: it waits
 *    its turn in order within the call's own deadline, shows its place on
 *    the Mac ("Waiting for the Mac, load 12.3 of 8, 3rd in line") and can
 *    be stopped there. Reads, listings, fetches and writes are never held.
 *    `macBridge.maxThreads.<envId>` is no cap between his own computers, only a
 *    0 that takes no threads; where one is given or managed it (default 2) caps the
 *    threads a host starts here, and past it a start waits in line (crossHostThreads.ts `callerCap`).
 *
 *  - A thread that pauses or stops on its box sends `mac.cancel` naming the
 *    calls it had out here: each gets what the Stop button sends (a waiting
 *    card is denied, a running command killed) and its interactive jobs end;
 *    the box has already answered those calls, so the late reply is dropped
 *    there. While paused, the box holds the thread's commands, jobs and
 *    writes and lists them here with `mac.held`: each is a `paused` row
 *    (status 'paused', id `mb_held_<id>`) with nothing to stop, gone when the
 *    box releases or refuses it. A read from a paused thread arrives marked
 *    `paused` and is refused where it would have asked.
 *
 * The prompt is a `macBridge.request` push to this Mac's own local sockets
 * (its renderer), answered by `macBridge.decide`, which is local-only: no
 * key, no phone and no box can ever answer one. Remember rules live in
 * memory, per (box, thread), and end with the app. One log line per call
 * names the host, thread, method and decision, never a file's contents.
 */

export const POLICY_PREFIX = 'macBridge.policy.'
/** Why a computer that reaches this Mac through the box gets no computer use here (lane N3): the policy row's words. */
export const CARRIED_NO_APPS = 'it reaches this Mac through the box, and apps only go to a computer linked here'
export const SHARED_PREFIX = 'macBridge.shared.'
/** 'on' | 'off', or unset for the policy's default (off under full, on otherwise). */
export const SHOW_RUNNING_PREFIX = 'macBridge.showRunning.'
/** The load guard's caps per host (an integer, else the defaults) and the Mac-wide load limit (a number, else none). */
export const MAX_RUNNING_PREFIX = 'macBridge.maxRunning.'
export const MAX_THREADS_PREFIX = 'macBridge.maxThreads.'
export const LOAD_LIMIT_KEY = 'macBridge.loadLimit'
/** A request asks no longer than the box will wait for it, less this margin for the reply to travel. */
const REPLY_MARGIN_MS = 3_000
/** A burst of cards and answers reaches the box as one far report. */
const FAR_REPORT_MS = 50

export interface MacBridgeDeps {
  /** This Mac's own environment id: what it registers as on a host. */
  environmentId: string
  /** A host's caps moved (`setLimits`): its link hears this Mac's free slots again (relayServe.ts `limitsMoved`). */
  onLimits?: (envId: string) => void
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
  }
  /** This Mac's own app-managed roots (index.ts managedRoots). */
  managedRoots: () => string[]
  /** The saved hosts (remote.environments), by id and name. */
  environments: () => { id: string; name: string }[]
  /** How to send on the link to a host, while it is up. */
  link: (envId: string) => LinkRequest | null
  home?: string
  shell?: string
  run?: typeof runMacCommand
  log?: (line: string) => void
  /** Interactive jobs' process (macJobs.ts): node-pty by default. */
  jobSpawner?: JobSpawner
  /** Offers besides the bridge's that ride the same peer.register (the threads offer, remote/crossHostThreads.ts). */
  offers?: () => string[]
  /** The load watch's sampler and cadence (macLoadGuard.ts): os.loadavg every 15 s by default; intervalMs 0 never ticks (tests). */
  load?: { sample?: () => LoadSample; intervalMs?: number }
  /** Mac-local threads a host started here that are live now (crossHostThreads.ts); counts toward `macBridge.maxThreads.<envId>`. */
  liveThreads?: (envId: string) => number
  /** Whether this computer and the host are both his own (server/index.ts `hisOwn`): then no cap per host. */
  ownCaller?: (envId: string) => boolean
  /** This computer's own running cap (admission.ts), said as the host's where it has none of its own. */
  runningCap?: () => number
  /** The person is away from the computer for the calling thread's workspace (away.ts `forCaller`; null: a call that names no thread): a call that would ask them is allowed at once, quiet and remembered nowhere, and its reply marked (`ctx.markAway`). */
  away?: (caller: MacAwayCaller | null) => boolean
  /** The host details sent with peer.register: RelayServer.registration, and the machine this install runs on (peerIdentity.ts `machineSaid`). */
  registration?: (envId: string) => import('./relayServe').RelayRegistration & import('./peerIdentity').MachineSaid
  /** peer.register to `envId` failed: what `registration` gave was not taken (RelayServer.registerFailed). */
  registerFailed?: (envId: string, why?: string) => void
  /** What a host answered of this computer's id in peer.register: another machine under it, or nothing (peerIdentity.ts IdentityNotice). */
  onIdentity?: (envId: string, identity: unknown) => void
  onBrowserEndpoints?: (id: string, endpoints: BrowserEndpoints) => void
  /**
   * A device key's proof for peer.register (devices/given.ts proofFor): on a given computer's link to its box,
   * the nonce from devices.challenge signed by its device key; null on every other link.
   */
  proof?: (envId: string, request: <T>(method: string, params?: unknown) => Promise<T>) => Promise<string | null> | null
  /** This computer's kind, as a far answer's second check reads it (devices/hostRules.ts givenHost); the giver where unset. */
  selfKind?: () => Target
  /**
   * Bridge calls the box carries from another of his computers (lane N3, remote/bridgeForward.ts): whether a host is
   * the box that carries them to this one, this computer's terms for the asker (its kind, the giver's switch, the
   * policy it gives the asker; shared/forwarding.ts `forwardTerms`), and the computers that may ask, as the box lists
   * them, so Settings shows a policy row for each. Absent: none is taken.
   */
  forwarded?: {
    carrier: (from: string) => boolean
    terms: (asker: ForwardAsker, policy: MacBridgePolicy | null, permission: PermissionPolicy) => { ok: true; permission: PermissionPolicy } | { ok: false; reason: string }
    askers: () => { id: string; name: string; up: boolean }[]
    /** This computer's own name, for a refusal the asker's thread reads (hostLabel.ts). */
    selfName?: () => string
  }
  /** This Mac's computer host (computer/mcp.ts computerHooks), or null where computer use is unavailable. */
  computerHost?: () => MacComputerHost | null
  /** Why computer use is unavailable here (computer/binary.ts computerUnavailable), or null; absent means it never is available. */
  computerUnavailable?: () => string | null
  /** Where a box thread's pictures land here before they are read back (macComputer.ts bridgedLanding). */
  computerLanding?: (key: string) => string
}

// ── the policy, pure ─────────────────────────────────────────────────


/** A folder a box may read without asking: absolute, a directory, by its real path; never '/', home, or above home. */
export function validateSharedFolder(path: string, home: string = homedir()): string {
  if (!isAbsolute(path) || (process.platform === 'win32' && !plainWindowsPath(path)))
    throw new Error(`a shared folder must be an absolute path: ${path}`)
  const real = realSpelling(resolve(path))
  const realHome = realSpelling(home)
  if (coversHome(real, realHome))
    throw new Error(`refused: ${path} would share the whole home directory or disk`)
  if (!existsSync(real) || !statSync(real).isDirectory()) throw new Error(`not a folder: ${path}`)
  return real
}

/** The folder "allow this folder for this thread" admits for a path, or null where that would be home or wider. */
export function rememberFolder(
  real: string,
  isDir: boolean,
  home: string = homedir()
): string | null {
  const folder = isDir ? real : dirname(real)
  return coversHome(folder, realSpelling(home)) ? null : folder
}

/**
 * Keys and credentials full access never reads without asking, relative to
 * home: whole folders, then single files. Besides these, any file the harness
 * sync's secret rule names (harnessSet.ts isSecretPath: *.pem, *.key,
 * auth.json, .credentials.json, …) asks wherever it lives.
 */
export const FULL_DENY_DIRS = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.config/gh',
  '.aliax',
  'Library/Keychains',
  'Library/Application Support/TempCode',
  'Library/Application Support/temp-code',
  'Library/Application Support/Docket'
] as const
/** On a Windows host, in place of the Mac's ~/Library ones: Windows' saved credentials and keys, the app's data. */
export const WINDOWS_FULL_DENY_DIRS = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.config/gh',
  '.aliax',
  'AppData/Roaming/Microsoft/Credentials',
  'AppData/Local/Microsoft/Credentials',
  'AppData/Roaming/Microsoft/Protect',
  'AppData/Local/Microsoft/Vault',
  // The installed app's data is the package's name (windowFrame.ts localUserData); a build named after the product writes TempCode.
  'AppData/Local/TempCode',
  'AppData/Local/temp-code',
  'AppData/Local/Docket'
] as const
export const FULL_DENY_FILES = ['.claude/.credentials.json', '.codex/auth.json'] as const

/** Strict containment on a segment boundary, case-folded (macOS volumes are case-insensitive by default). */
function underFolded(path: string, root: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = path.toLowerCase()
  const r = root.toLowerCase().replace(platform === 'win32' ? /[\\/]+$/ : /\/+$/, '')
  return p === r || p.startsWith(r + (platform === 'win32' ? win32.sep : posix.sep))
}

/**
 * Whether full access must still ask for a real path: a deny-list folder or
 * file under home (by its literal and its real spelling, so a symlinked
 * ~/.aliax is caught at its target too), a secret by name anywhere, or a
 * directory above home ('/', '/Users'), which would show every account's
 * folder. Home itself does not ask.
 */
export function macDenied(real: string, home: string, platform: NodeJS.Platform = process.platform): boolean {
  const here = platform === process.platform
  const join = (platform === 'win32' ? win32 : posix).join
  const homes = [...new Set([home, here ? realSpelling(home) : home])]
  for (const h of homes) {
    if (real !== h && coversHome(real, h, platform)) return true
    for (const rel of [...(platform === 'win32' ? WINDOWS_FULL_DENY_DIRS : FULL_DENY_DIRS), ...FULL_DENY_FILES]) {
      const literal = join(h, rel)
      if (underFolded(real, literal, platform) || (here && underFolded(real, realSpelling(literal), platform))) return true
    }
  }
  const base = (platform === 'win32' ? win32 : posix).basename(real)
  return isSecretPath(base) || isSecretPath(base.toLowerCase())
}

export type ReadVerdict =
  { allow: true; why: 'managed' | 'shared' | 'remembered' | 'full' } | { allow: false }

/** Whether a read goes through without asking. `full` is the home whose keys still ask, when the policy is full. */
export function readVerdict(
  real: string,
  rules: {
    managed: readonly string[]
    shared: readonly string[]
    remembered: readonly string[]
    full?: { home: string } | null
  }
): ReadVerdict {
  if (rules.managed.length && insideRoots(real, rules.managed))
    return { allow: true, why: 'managed' }
  if (rules.shared.length && insideRoots(real, rules.shared)) return { allow: true, why: 'shared' }
  if (rules.remembered.length && insideRoots(real, rules.remembered))
    return { allow: true, why: 'remembered' }
  if (rules.full && !macDenied(real, rules.full.home)) return { allow: true, why: 'full' }
  return { allow: false }
}

/**
 * How a command (or job) reaches the Mac's screen. One that nothing admits
 * prompts, and a prompt always shows. One a rule remembers, or one from a
 * thread in full access on its box, starts at once; it shows as a running
 * card only while the host's "Show running commands" is on, else it is
 * quiet: in the pending list with Stop, no card. What is admitted never
 * changes here: this is presentation only.
 */
export type RunPresentation =
  | { prompt: true }
  | { prompt: false; why: 'remembered' | 'full access'; quiet: boolean }

export function runPresentation(opts: {
  remembered: boolean
  unattended: boolean
  showRunning: boolean
}): RunPresentation {
  if (!opts.remembered && !opts.unattended) return { prompt: true }
  return {
    prompt: false,
    why: opts.remembered ? 'remembered' : 'full access',
    quiet: !opts.showRunning
  }
}

/** The default of "Show running commands" for a policy: off under full, on otherwise. */
export function showRunningDefault(policy: MacBridgePolicy): boolean {
  return policy !== 'full'
}

/** The key "allow this exact command" remembers: argv or the command string, and the cwd. */
export const commandKey = (spec: { argv?: string[]; command?: string; cwd: string }): string =>
  JSON.stringify([spec.argv ?? null, spec.command ?? null, spec.cwd])

/**
 * A box path for this Mac, by its real spelling: absolute, or `~` / `~/…`
 * for this Mac's home (the thread's tool text names it). `~user` and
 * relative paths are refused. Resolving the spelling reads no file and its
 * result never reaches the box before the policy has decided.
 */
export function macPath(path: string, home: string = homedir()): string {
  return realSpelling(hostPath(path, home))
}


/** utf8 when the bytes are text (a cut multi-byte tail is trimmed), else null. */
export function asText(buf: Buffer): string | null {
  if (buf.includes(0)) return null
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let trim = 0; trim <= 3 && trim <= buf.length; trim++) {
    try {
      return decoder.decode(buf.subarray(0, buf.length - trim))
    } catch {
      /* try one byte shorter: a character cut at the end */
    }
  }
  return null
}

// ── the bridge ───────────────────────────────────────────────────────

/** A card's answer; `byAway` when the flip to Away decided it (awayChanged), so the owning call marks itself. */
export interface MacAnswer {
  allow: boolean
  remember: Remember
  outcome: MacBridgeOutcome
  byAway?: true
}

/** A calling thread, as much as the Away answer reads: its box's word, off the wire. */
const callerOf = (thread: MacAwayCaller): MacAwayCaller => ({
  ...(thread.scope === 'work' ? { scope: 'work' as const } : {}),
  ...(typeof thread.space === 'string' && thread.space ? { space: thread.space } : {})
})

interface Pending {
  request: MacBridgeRequest
  decide: (allow: boolean, remember: Remember, byAway?: boolean) => void
  /** Away denies this card instead of allowing it at the flip: a computer act the model flagged as spending money (macComputer.ts). */
  awayDenies?: boolean
  /** Away leaves this card waiting for the owner: a Work thread's command on the always-ask list, a code card. */
  awayKeeps?: boolean
  /** The asking box thread: only its own workspace's switch decides this card at the flip; none named, only every workspace's. */
  awayOf?: MacAwayCaller
  stop?: () => void
  timer: NodeJS.Timeout
  /** The box's `peer.call` id this request serves: what a `mac.cancel` names. */
  callId?: string
}

/** The Mac's answer to a read a paused thread sent that would have asked (macPause.ts says the same for a held call). */
export const REFUSED_PAUSED = 'refused: the thread is paused'
/** The row id of a call a paused box thread holds (mac.held). */
export const HELD_ROW_PREFIX = 'mb_held_'

/** A decide's remember (contract-macbridge-rules.ts). */
type Remember = MacDecideRemember

/**
 * The bridge's own offers on a link, ahead of the host's others (remote/hostOffers.ts). `forwarded`: it judges a
 * bridge call the box carries from another of his computers by that computer (lane N3).
 */
export const bridgeOffers = (forwarded: boolean, computer: boolean): string[] => [
  MAC_BRIDGE_OFFER,
  ...(forwarded ? [BRIDGE_FORWARD_OFFER] : []),
  ...(computer ? [MAC_COMPUTER_OFFER, MAC_COMPUTER_HOLD_OFFER, MAC_COMPUTER_KEEPS_OFFER, MAC_COMPUTER_CODE_OFFER, MAC_COMPUTER_DRAG_TO_OFFER] : [])
]

export class MacBridge {
  private readonly pendingById = new Map<string, Pending>()
  /** The far report's coalescing timer, and what each host last took (sendFar). */
  private farTimer: NodeJS.Timeout | null = null
  private readonly farSent = new Map<string, string>()
  /** A code he gave a code card (`macBridge.code`), held from giveCode to the card's waiter alone: never a row, a push or a log. */
  private readonly givenCodes = new Map<string, string>()
  /** Calls paused box threads hold (mac.held), as `paused` rows, by row id. */
  private readonly heldRows = new Map<string, MacBridgeRequest>()
  /** The box a carried asker's paused row came through (lane N3), when it is not the row's host. */
  private readonly heldVia = new Map<string, string>()
  private readonly listeners = new Set<(push: MacBridgePush) => void>()
  /** Remembered approvals per (host, thread), in memory only (macBridgeRules.ts). */
  readonly rules: MacBridgeRuleBook
  private readonly registered = new Set<string>()
  private readonly home: string
  private readonly log: (line: string) => void
  /** The caps and the load watch (macLoadGuard.ts); every held call's standing lands on its request. */
  readonly guard: MacLoadGuard
  /** A held computer session's standing goes to its caller too (macComputer.ts sends it to the box). */
  private readonly standingListeners = new Map<string, (held: MacBridgeHeld) => void>()

  constructor(private readonly deps: MacBridgeDeps) {
    this.home = deps.home ?? homedir()
    this.rules = new MacBridgeRuleBook(this.home)
    this.log = deps.log ?? ((line) => console.log(`[mac-bridge] ${line}`))
    this.guard = new MacLoadGuard({
      maxRunning: (envId) => this.maxRunningOf(envId),
      maxComputer: (envId) => this.maxComputerOf(envId),
      loadLimit: () => this.loadLimitPinned(),
      ...(deps.load?.sample ? { sample: deps.load.sample } : {}),
      ...(deps.load?.intervalMs !== undefined ? { intervalMs: deps.load.intervalMs } : {}),
      onChange: (id, held) => this.standingChanged(id, held),
      log: (line) => this.log(`load guard: ${line}`)
    })
  }

  // ── settings ───────────────────────────────────────────────────────

  policyOf(envId: string): MacBridgePolicy {
    const parsed = MacBridgePolicySchema.safeParse(
      this.deps.store.getSetting(`${POLICY_PREFIX}${envId}`)
    )
    return parsed.success ? parsed.data : 'off'
  }

  /** The policy stored for a host, or null when none was ever set (a forwarded asker's terms read it, lane E4). */
  policySet(envId: string): MacBridgePolicy | null {
    const parsed = MacBridgePolicySchema.safeParse(this.deps.store.getSetting(`${POLICY_PREFIX}${envId}`))
    return parsed.success ? parsed.data : null
  }

  setPolicy(envId: string, policy: MacBridgePolicy): MacBridgeHostPolicy[] {
    this.knownHost(envId)
    const offered = this.computerOffered(envId)
    // an off he sets is stored as 'off', never as nothing: a later first link (remote/linkDefaults.ts) opens only what was never set
    this.deps.store.setSetting(`${POLICY_PREFIX}${envId}`, policy)
    if (policy === 'off' || policy === 'read') this.jobsInstance?.endHost(envId)
    if (policy === 'off') this.computerInstance?.endHost(envId)
    this.log(`${this.nameOf(envId)} (${envId}): policy ${policy}`)
    if (offered !== this.computerOffered(envId)) this.registerAgain(envId)
    return this.hosts()
  }

  // ── computer use (macComputer.ts) ───────────────────────────────────

  /** Computer use for a host: its switch, on only when stored 'on' (nothing and 'off' read off). */
  computerOf(envId: string): boolean {
    return this.deps.store.getSetting(`${COMPUTER_SWITCH_PREFIX}${envId}`) === 'on'
  }

  /** Why this Mac cannot serve computer use, or null when it can. */
  computerUnavailable(): string | null {
    return this.deps.computerUnavailable ? this.deps.computerUnavailable() : 'computer use is not built into this app'
  }

  /** What peer.register offers a host: computer use only with Access above Off, the switch on and this Mac able to serve it. */
  computerOffered(envId: string): boolean {
    return this.policyOf(envId) !== 'off' && this.computerOf(envId) && this.computerUnavailable() === null
  }

  /** The switch; off ends the host's live sessions. A change of the offer registers again on a live link, so the host hears it now. */
  setComputer(envId: string, on: boolean): MacBridgeHostPolicy[] {
    this.knownHost(envId)
    if (!this.deps.environments().some((e) => e.id === envId)) throw new Error(`refused: ${CARRIED_NO_APPS}`)
    const offered = this.computerOffered(envId)
    this.deps.store.setSetting(`${COMPUTER_SWITCH_PREFIX}${envId}`, on ? 'on' : 'off')
    if (!on) this.computerInstance?.endHost(envId)
    this.log(`${this.nameOf(envId)} (${envId}): computer use ${on ? 'on' : 'off'}`)
    if (offered !== this.computerOffered(envId)) this.registerAgain(envId)
    return this.hosts()
  }

  /** Concurrent computer sessions this host may hold on the Mac. */
  maxComputerOf(envId: string): number {
    return this.intSetting(`${MAX_COMPUTER_PREFIX}${envId}`, MAC_BRIDGE_DEFAULT_MAX_COMPUTER, 1, MAC_BRIDGE_MAX_COMPUTER_CAP)
  }

  /** What this host offers changed (pages began to open here): register again on every host it is registered with. */
  offersChanged(): void {
    for (const envId of this.registered) void this.linkUp(envId)
  }

  private registerAgain(envId: string): void {
    if (this.registered.has(envId)) void this.linkUp(envId)
  }

  sharedOf(envId: string): string[] {
    try {
      const list = JSON.parse(
        this.deps.store.getSetting(`${SHARED_PREFIX}${envId}`) ?? '[]'
      ) as unknown
      return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : []
    } catch {
      return []
    }
  }

  /** Replace a host's shared folders; one bad folder refuses the whole list. */
  setShared(envId: string, folders: string[]): MacBridgeHostPolicy[] {
    this.knownHost(envId)
    const clean = [...new Set(folders.map((f) => validateSharedFolder(f, this.home)))]
    this.deps.store.setSetting(
      `${SHARED_PREFIX}${envId}`,
      clean.length ? JSON.stringify(clean) : null
    )
    this.log(`${this.nameOf(envId)} (${envId}): ${clean.length} shared folder(s)`)
    return this.hosts()
  }

  /** Whether a command admitted without a prompt shows as a running card: pinned, else the policy's default. */
  showRunningOf(envId: string): boolean {
    const raw = this.deps.store.getSetting(`${SHOW_RUNNING_PREFIX}${envId}`)
    if (raw === 'on') return true
    if (raw === 'off') return false
    return showRunningDefault(this.policyOf(envId))
  }

  setShowRunning(envId: string, show: boolean): MacBridgeHostPolicy[] {
    this.knownHost(envId)
    this.deps.store.setSetting(`${SHOW_RUNNING_PREFIX}${envId}`, show ? 'on' : 'off')
    this.log(`${this.nameOf(envId)} (${envId}): show running commands ${show ? 'on' : 'off'}`)
    return this.hosts()
  }

  // ── the load guard's settings ───────────────────────────────────────

  private intSetting(key: string, fallback: number, min: number, max: number): number {
    const raw = this.deps.store.getSetting(key)
    const n = raw === null ? NaN : Number(raw)
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback
  }

  /** Concurrent commands and jobs this host may run on the Mac. */
  maxRunningOf(envId: string): number {
    return this.intSetting(
      `${MAX_RUNNING_PREFIX}${envId}`,
      MAC_BRIDGE_DEFAULT_MAX_RUNNING,
      1,
      MAC_BRIDGE_MAX_RUNNING_CAP
    )
  }

  /** Concurrent Mac-local threads this host may have started here: no limit for one of his own but a 0. */
  maxThreadsOf(envId: string): number {
    const own = !!this.deps.ownCaller?.(envId)
    if (own) return this.deps.store.getSetting(`${MAX_THREADS_PREFIX}${envId}`) === '0' ? 0 : Infinity
    return this.intSetting(
      `${MAX_THREADS_PREFIX}${envId}`,
      MAC_BRIDGE_DEFAULT_MAX_THREADS,
      0,
      MAC_BRIDGE_MAX_THREADS_CAP
    )
  }

  /** The cap as a row says it: a number, this computer's own running cap where the host has none. */
  private threadCap(envId: string): Pick<MacBridgeHostPolicy, 'maxThreads' | 'threadLimit'> {
    const max = this.maxThreadsOf(envId)
    return {
      maxThreads: Number.isFinite(max) ? max : (this.deps.runningCap?.() ?? MAC_BRIDGE_MAX_THREADS_CAP),
      ...(this.deps.ownCaller?.(envId) ? { threadLimit: false as const } : {})
    }
  }

  /** A host's caps; null puts one back to its default. A raised cap releases held calls at once. */
  setLimits(
    envId: string,
    limits: { maxRunning?: number | null; maxThreads?: number | null; maxComputer?: number | null }
  ): MacBridgeHostPolicy[] {
    this.knownHost(envId)
    if (limits.maxRunning !== undefined) {
      const n = limits.maxRunning
      if (n !== null && (!Number.isInteger(n) || n < 1 || n > MAC_BRIDGE_MAX_RUNNING_CAP))
        throw new Error(`running: a whole number from 1 to ${MAC_BRIDGE_MAX_RUNNING_CAP}`)
      this.deps.store.setSetting(`${MAX_RUNNING_PREFIX}${envId}`, n === null ? null : String(n))
    }
    if (limits.maxThreads !== undefined) {
      const n = limits.maxThreads
      if (n !== null && (!Number.isInteger(n) || n < 0 || n > MAC_BRIDGE_MAX_THREADS_CAP))
        throw new Error(`threads: a whole number from 0 to ${MAC_BRIDGE_MAX_THREADS_CAP}`)
      this.deps.store.setSetting(`${MAX_THREADS_PREFIX}${envId}`, n === null ? null : String(n))
    }
    if (limits.maxComputer !== undefined) {
      const n = limits.maxComputer
      if (n !== null && (!Number.isInteger(n) || n < 1 || n > MAC_BRIDGE_MAX_COMPUTER_CAP))
        throw new Error(`computer sessions: a whole number from 1 to ${MAC_BRIDGE_MAX_COMPUTER_CAP}`)
      this.deps.store.setSetting(`${MAX_COMPUTER_PREFIX}${envId}`, n === null ? null : String(n))
    }
    this.log(
      `${this.nameOf(envId)} (${envId}): caps running ${this.maxRunningOf(envId)}, threads ${this.threadCap(envId).maxThreads}, computer sessions ${this.maxComputerOf(envId)}`
    )
    this.guard.reconsider()
    this.deps.onLimits?.(envId)
    return this.hosts()
  }

  /** `macBridge.loadLimit` when set by hand, else null (nothing is held for load). */
  loadLimitPinned(): number | null {
    const raw = this.deps.store.getSetting(LOAD_LIMIT_KEY)
    const n = raw === null ? NaN : Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  }

  setLoadLimit(limit: number | null): MacBridgeLoad {
    if (limit !== null && (!Number.isFinite(limit) || limit <= 0))
      throw new Error('the load limit is a number above 0')
    this.deps.store.setSetting(LOAD_LIMIT_KEY, limit === null ? null : String(limit))
    this.log(`load limit ${limit === null ? 'off' : limit}`)
    this.guard.reconsider()
    return this.guard.status()
  }

  loadStatus(): MacBridgeLoad {
    return this.guard.status()
  }

  /**
   * Whether a host's next Mac-local thread would start here now (docs/box.md
   * "Threads across hosts", `macBridge.admitThread`). The start itself never
   * hears this: past the cap it waits in line (crossHostThreads.ts
   * `callerCap`), and only a cap of 0 refuses it.
   */
  admitThread(envId: string): MacBridgeThreadAdmission {
    const live = this.deps.liveThreads?.(envId) ?? 0
    const max = this.maxThreadsOf(envId)
    if (live < max) return { ok: true, live, max: this.threadCap(envId).maxThreads }
    return {
      ok: false,
      live,
      max,
      reason:
        max === 0
          ? `the Mac takes no threads from this host ("Its threads here" is off for it in the Mac's Settings → Sharing)`
          : `the Mac already runs ${live} ${live === 1 ? 'thread' : 'threads'} from this host, its cap of ${max}: a start from it waits in line for one to end, or the person raises "Threads at once" in the host's Mac bridge settings (the Mac's Settings → Hosts)`
    }
  }

  hosts(): MacBridgeHostPolicy[] {
    const unavailable = this.computerUnavailable()
    const rows: MacBridgeHostPolicy[] = this.deps.environments().map((e) => ({
      environmentId: e.id,
      name: e.name,
      policy: this.policyOf(e.id),
      shared: this.sharedOf(e.id),
      showRunning: this.showRunningOf(e.id),
      registered: this.registered.has(e.id),
      maxRunning: this.maxRunningOf(e.id),
      ...this.threadCap(e.id),
      running: this.guard.runningCount(e.id),
      held: this.guard.heldCount(e.id),
      threads: this.deps.liveThreads?.(e.id) ?? 0,
      computer: this.computerOf(e.id),
      computerUnavailable: unavailable,
      maxComputer: this.maxComputerOf(e.id),
      computerLive: this.guard.computerCount(e.id)
    }))
    // His computers that reach this one through the box (lane N3): the same row, keyed by the asker; no apps.
    const saved = new Set(this.deps.environments().map((e) => e.id))
    const askers = this.askers().filter((a) => !saved.has(a.id))
    return [
      ...rows,
      ...askers.map((a) => ({
        environmentId: a.id,
        name: a.name,
        policy: this.policyOf(a.id),
        shared: this.sharedOf(a.id),
        showRunning: this.showRunningOf(a.id),
        registered: a.up,
        maxRunning: this.maxRunningOf(a.id),
        ...this.threadCap(a.id),
        running: this.guard.runningCount(a.id),
        held: this.guard.heldCount(a.id),
        threads: this.deps.liveThreads?.(a.id) ?? 0,
        computer: false,
        computerUnavailable: CARRIED_NO_APPS,
        maxComputer: this.maxComputerOf(a.id),
        computerLive: 0
      }))
    ]
  }

  /** His computers the box lists that may send this one bridge calls (lane N3); none where nothing is carried. */
  private askers(): { id: string; name: string; up: boolean }[] {
    return this.deps.forwarded?.askers() ?? []
  }

  private nameOf(envId: string): string {
    return this.deps.environments().find((e) => e.id === envId)?.name ?? this.askers().find((a) => a.id === envId)?.name ?? envId
  }

  private knownHost(envId: string): void {
    if (!this.deps.environments().some((e) => e.id === envId) && !this.askers().some((a) => a.id === envId))
      throw new Error(`unknown host: ${envId}`)
  }

  /**
   * A bridge call the box carried from another of his computers (lane N3): only from the box this Mac links to, only
   * on this computer's terms for the asker, never for computer use. A thread of a job is carried as any other: its job's
   * switch for this computer was asked by the computer it runs on, and its floor still asks here. It is judged exactly as a
   * call from a host this Mac links to, with the asker in the host's place: its policy (off until he sets it here),
   * shared folders, caps and remembered answers. The thread's permission is cut to what that policy allows
   * (`forwardTerms`), so only `full` lets a full-access thread there go without asking.
   */
  private forwardedFrom(
    from: string,
    raw: unknown,
    method: MacPeerMethod,
    params: MacCallParams
  ): { env: { id: string; name: string }; thread: MacCallThread } {
    const forward = this.deps.forwarded
    if (!forward?.carrier(from)) throw new Error('this Mac takes a forwarded call only from the box it links to')
    const asker = ForwardAskerSchema.parse(raw)
    const { thread } = params
    if (asker.environmentId === this.deps.environmentId || asker.environmentId === from)
      throw new Error('forbidden: a computer reaches itself and the box on its own link, not through the box')
    if (isMacComputerPeerMethod(method)) throw new Error(`forbidden: ${CARRIED_NO_APPS}`)
    // What the box carries is judged here too, not left to the box alone.
    if (!BRIDGE_FORWARDED_METHODS.has(method)) throw new Error(`forbidden: ${method} is not carried through the box`)
    if (method === 'mac.writeFile' && (params.args as { staged?: unknown })?.staged !== undefined)
      throw new Error('a write through the box goes in one piece: this one is too large')
    const name = this.nameOf(asker.environmentId)
    // A cancel ends what the asker already has here, whatever the policy says now; the kinds and his switch still rule.
    const ends = method === 'mac.cancel' || (method === 'mac.held' && !(params.args as MacHeldArgs)?.held?.length)
    const permission = PermissionPolicySchema.safeParse(thread.permission)
    // Off is refused below in words that name the asker; here the policy only cuts the thread's permission.
    const set = ends ? null : this.policySet(asker.environmentId)
    const terms = forward.terms(asker, set === 'off' ? null : set, permission.success ? permission.data : 'safe')
    if (!terms.ok) throw new Error(`forbidden: ${terms.reason}`)
    // Not set reads as off here: commands wait for his word on this computer.
    if (!ends && this.policyOf(asker.environmentId) === 'off')
      throw new Error(`${forward.selfName?.() ?? this.deps.environmentId} takes no commands from ${name}: he allows them on ${forward.selfName?.() ?? 'that computer'}, in Settings → Computers → ${name}`)
    return {
      env: { id: asker.environmentId, name },
      thread: permission.success ? { ...thread, permission: terms.permission } : thread
    }
  }

  // ── the link ───────────────────────────────────────────────────────

  /** The link to a host opened: offer the bridge on it. True once the host took the registration. */
  async linkUp(envId: string): Promise<boolean> {
    const request = this.deps.link(envId)
    if (!request) return false
    try {
      // Null at once on every link but a given computer's to its box, so peer.register goes out as before there.
      const proving = this.deps.proof?.(envId, <T>(method: string, params?: unknown) => request(method, params) as Promise<T>) ?? null
      const proof = proving ? await proving : null
      const reply = await request('peer.register', {
        ...(proof ? { proof } : {}),
        from: this.deps.environmentId,
        offers: [...bridgeOffers(!!this.deps.forwarded, this.computerOffered(envId)), ...(this.deps.offers?.() ?? [])],
        home: this.home,
        ...(this.deps.registration?.(envId) ?? {})
      })
      const endpoints = browserEndpointsFromReply(reply)
      if (endpoints) this.deps.onBrowserEndpoints?.(envId, endpoints)
      this.deps.onIdentity?.(envId, (reply as { identity?: unknown } | null)?.identity)
      this.registered.add(envId)
      // A new link starts with nothing waiting at the host: it hears the list only when something waits here.
      this.farSent.set(envId, '[]')
      this.sendFar(envId)
      return true
    } catch (err) {
      // Refused (another computer holds this id there, remote/peerIdentity.ts), unanswered, or a host too old to have
      // peer.register: no bridge there, and nothing syncs with it (remote/linkStart.ts).
      const why = err instanceof Error ? err.message : String(err)
      this.deps.registerFailed?.(envId, why)
      this.log(`${this.nameOf(envId)}: not registered (${why})`)
      return false
    }
  }

  linkDown(envId: string): void {
    this.registered.delete(envId)
    this.farSent.delete(envId)
    this.computerInstance?.linkDown(envId)
    // What that box held is its own to list again when the link is back.
    for (const [id, row] of [...this.heldRows])
      if (row.environmentId === envId || this.heldVia.get(id) === envId) this.dropHeldRow(id)
  }

  /** A push from a host: a peer.call is served and answered on the same link. */
  onPeerPush(envId: string, push: ServerPush): boolean {
    if (push.push !== 'peer.call') return false
    const request = this.deps.link(envId)
    if (!request) return true
    void servePeerCall(
      push,
      envId,
      (method, params, ctx) => this.handle(method, params, ctx),
      request,
      this.log
    )
    return true
  }

  // ── the renderer ───────────────────────────────────────────────────

  subscribe(listener: (push: MacBridgePush) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(push: MacBridgePush): void {
    for (const l of this.listeners) l(push)
    if (push.push === 'macBridge.request' || push.push === 'macBridge.resolved') this.farMoved()
  }

  // ── asks answered from afar (D1a, shared/farAsks.ts) ───────────────

  /** What waits here that the box may show his other windows and the phone: a pending card, never a code card. */
  farReport(): FarAskReport[] {
    return [...this.pendingById.values()]
      .map((p) => p.request)
      .filter((r) => r.status === 'pending' && !r.code && !r.quiet)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((request) => ({ floor: this.floorOf(request), request }))
  }

  /** Why a card is on the always-ask floor: its command's reason, or a credential path read or written. */
  private floorOf(r: MacBridgeRequest): string | null {
    if (r.kind === 'run') return r.alwaysAsk ?? null
    if ((r.kind === 'read' || r.kind === 'write') && r.path && macDenied(r.path, this.home)) return CREDENTIAL_PATH
    return null
  }

  private farMoved(): void {
    if (this.farTimer) return
    this.farTimer = setTimeout(() => {
      this.farTimer = null
      this.sendFar()
    }, FAR_REPORT_MS)
    this.farTimer.unref?.()
  }

  /** Tell each host this computer registered with what waits here, once a list differs from what it last took. */
  private sendFar(only?: string): void {
    const asks = this.farReport()
    const body = JSON.stringify(asks)
    for (const envId of only ? [only] : [...this.registered]) {
      if (this.farSent.get(envId) === body) continue
      const request = this.deps.link(envId)
      if (!request) continue
      this.farSent.set(envId, body)
      request('macBridge.asks.report', { asks }).catch((err: unknown) => {
        // A host too old to take it, or a link gone: said again at the next change or link-up.
        this.farSent.delete(envId)
        this.log(`${this.nameOf(envId)}: asks not reported (${err instanceof Error ? err.message : String(err)})`)
      })
    }
  }

  /**
   * `mac.farDecide`: his answer from another window or the phone, carried by the box, which judged it first. Judged
   * again here with this computer's own kind and the card's own floor; only a pending card that is not a code card.
   */
  farDecide(host: { id: string; name: string }, raw: unknown): { ok: true } {
    const args = MacFarDecideArgsSchema.parse(raw)
    const p = this.pendingById.get(args.id)
    if (!p || p.request.status !== 'pending' || p.request.code || p.request.quiet) throw new Error('that ask is no longer waiting')
    const refusal = farAnswerRefusal(args.caller, this.deps.selfKind?.() ?? 'giver', { floor: this.floorOf(p.request) }, { faceId: args.faceId === true })
    const line = `${host.name} (${host.id}) far answer to ${args.id} by ${args.by || args.caller}`
    if (refusal) {
      this.log(`${line} → refused (${refusal})`)
      throw new Error(refusal)
    }
    this.log(`${line} → ${args.allow ? 'allowed' : 'denied'}`)
    return this.decide(args.id, args.allow, false)
  }

  pending(): MacBridgeRequest[] {
    return [...[...this.pendingById.values()].map((p) => p.request), ...this.heldRows.values()].sort(
      (a, b) => a.createdAt - b.createdAt
    )
  }

  decide(id: string, allow: boolean, remember: MacDecideRemember = false): { ok: true } {
    if (this.heldRows.has(id))
      throw new Error('that call waits on its host while the thread is paused: nothing runs here')
    const p = this.pendingById.get(id)
    if (!p) throw new Error('that request is no longer waiting')
    if (p.request.status === 'running') {
      if (allow) throw new Error('that command is already running')
      p.stop?.()
      return { ok: true }
    }
    if (p.request.status === 'held') {
      // Allowed already, waiting on the load guard: Stop takes it out of the line.
      if (allow) throw new Error('that command is already allowed and waiting its turn')
      this.guard.cancel(id)
      return { ok: true }
    }
    // A code card takes his code itself (giveCode): its Allow is refused, its Deny stands.
    if (allow && p.request.code) throw new Error('this card takes the code itself')
    // A computer card remembers nothing: every acting call asks, as a Mac thread's does.
    p.decide(allow, p.request.kind === 'computer' ? false : remember)
    return { ok: true }
  }

  /**
   * `macBridge.code` (local): his one-time code for a waiting code card. It goes to the card's waiter alone (askCode),
   * which types it on this Mac; false when no such card waits or the code is not one. The code is never written.
   */
  giveCode(id: string, code: string): { taken: boolean } {
    const p = this.pendingById.get(id)
    if (!p?.request.code || p.request.status !== 'pending' || !isCode(code)) return { taken: false }
    this.givenCodes.set(id, code)
    p.decide(true, false)
    return { taken: true }
  }

  /**
   * A code card for a box thread's `type` with `code: true` (macComputer.ts askCode): a computer card that Away and
   * Full access never answer, only his code; resolves with it, or null on Deny, the wait running out or a cancel.
   */
  private askCode(shape: ComputerRequestShape, until: number, callId?: string): { id: string; answer: Promise<{ code: string | null; outcome: MacBridgeOutcome }> } {
    const asked = this.ask(shape, until, false, callId, { awayKeeps: true })
    const answer = asked.answer.then((a) => {
      const code = a.allow ? (this.givenCodes.get(asked.id) ?? null) : null
      this.givenCodes.delete(asked.id)
      return { code, outcome: a.outcome }
    })
    return { id: asked.id, answer }
  }

  /**
   * What a key may read (`macBridge.activity`, read): every saved host's caps
   * and counts (with how many requests wait for a decision here, never the
   * requests themselves), the load, and every call past the prompt: held,
   * running, or paused on its box. The policy's folders, the remember offers
   * and the deadlines stay off the wire.
   */
  activity(): MacBridgeActivity {
    const pendingCount = new Map<string, number>()
    for (const p of this.pendingById.values())
      if (p.request.status === 'pending')
        pendingCount.set(p.request.environmentId, (pendingCount.get(p.request.environmentId) ?? 0) + 1)
    const hosts = this.hosts().map(
      ({ shared: _shared, showRunning: _show, computer: _c, computerUnavailable: _u, maxComputer: _m, computerLive: _l, threadLimit: _t, ...host }) => ({
        ...host,
        pending: pendingCount.get(host.environmentId) ?? 0
      })
    )
    const calls: MacBridgeCall[] = []
    for (const r of this.pending()) {
      if (r.status === 'pending') continue
      calls.push({
        id: r.id,
        environmentId: r.environmentId,
        hostName: r.hostName,
        sessionId: r.sessionId,
        threadTitle: r.threadTitle,
        kind: r.kind,
        method: r.method,
        ...(r.command !== undefined ? { command: r.command } : {}),
        ...(r.argv ? { argv: r.argv } : {}),
        ...(r.cwd !== undefined ? { cwd: r.cwd } : {}),
        ...(r.path !== undefined ? { path: r.path } : {}),
        ...(r.computer ? { computer: { app: r.computer.app, window: r.computer.window } } : {}),
        status: r.status,
        ...(r.held ? { held: r.held } : {}),
        ...(r.interactive ? { interactive: true as const } : {}),
        createdAt: r.createdAt
      })
    }
    return { hosts, load: this.loadStatus(), calls, at: Date.now() }
  }

  /**
   * `macBridge.stop` (operate): what the Stop button sends for a running
   * command (killed) or a held one (out of the line). A request that waits
   * for a decision is refused: deciding is the Mac's own.
   */
  stop(id: string): { ok: true } {
    const p = this.pendingById.get(id)
    if (p?.request.status === 'pending') throw new Error('that request waits for a decision on the Mac')
    return this.decide(id, false)
  }

  /**
   * A proof's seam (TEMP_CODE_E2E_SEED=1 only): rows that look like calls
   * in flight, for a test server with no box. Stop and decide on them do
   * nothing; nothing is emitted; a no-op without the variable.
   */
  seed(calls: MacBridgeRequest[]): number {
    if (process.env.TEMP_CODE_E2E_SEED !== '1') return 0
    for (const request of calls) {
      this.pendingById.set(request.id, {
        request,
        decide: () => {},
        stop: () => {},
        timer: setTimeout(() => {}, 0)
      })
    }
    return calls.length
  }

  /**
   * Hold an allowed command or job on the load guard until its turn (or the
   * call's deadline, `until`): the request turns `held` with its standing
   * for the renderer, and comes back as `admitted`, else the request is
   * finished and the reason thrown for the box thread's tool result.
   */
  private async hold(
    envId: string,
    id: string,
    until: number,
    line: (decision: string) => void,
    kind: HoldKind = 'job'
  ): Promise<void> {
    const gate = this.guard.acquire(envId, id, until, kind)
    if (gate.admitted) return
    const p = this.pendingById.get(id)
    if (p) {
      p.request = { ...p.request, status: 'held', held: gate.held }
      this.emit({ push: 'macBridge.request', request: p.request })
    }
    this.standingListeners.get(id)?.(gate.held)
    // the log keeps the load's figure, which the row's words leave to its computer's Load section
    line(`held (${[gate.held.reason === 'load' ? `load ${gate.held.load.toFixed(1)} of ${trimNumber(gate.held.limit)}` : null, ...heldFacts(gate.held)].filter(Boolean).join(', ')})`)
    const end: HoldEnd = await gate.done
    if (end === 'admitted') {
      line('released')
      return
    }
    this.finish(id, end === 'expired' ? 'expired' : 'stopped')
    line(end === 'expired' ? 'held until the call ran out of time' : 'stopped while waiting')
    throw new Error(end === 'expired' ? COMPUTER_HOLD_EXPIRED : COMPUTER_HOLD_STOPPED)
  }

  /** The guard moved a held call (its place, its reason, the load) or let it go: the row follows. */
  private standingChanged(id: string, held: MacBridgeHeld | null): void {
    const p = this.pendingById.get(id)
    if (!p || p.request.status !== 'held' || !held) return
    p.request = { ...p.request, held }
    this.emit({ push: 'macBridge.request', request: p.request })
    this.standingListeners.get(id)?.(held)
  }

  /** Is the person at this Mac away for this box thread's workspace (its `space`, by its box's word); a call that names no thread, only while every workspace is. */
  private awayOn(thread: MacAwayCaller | null): boolean {
    return this.deps.away?.(thread ? callerOf(thread) : null) ?? false
  }

  /**
   * Away moved: every card still waiting here whose own thread's workspace
   * is away now is decided as the person would no longer be asked, allowed
   * (denied for a money act, `awayDenies`), with nothing remembered. Its call
   * reads `byAway` and marks its reply. A card of another workspace stays his.
   */
  awayChanged(): void {
    for (const p of [...this.pendingById.values()]) {
      if (p.request.status !== 'pending' || p.request.quiet || p.awayKeeps) continue
      if (!this.awayOn(p.awayOf ?? null)) continue
      this.log(`${p.request.hostName}: ${p.request.method} ${p.awayDenies ? 'denied' : 'allowed'} (away turned on)`)
      p.decide(!p.awayDenies, false, true)
    }
  }

  /**
   * Ask the person at the Mac; resolves false on a denial or when the wait
   * runs out. A quiet request is one the caller decides at once and the
   * renderer never draws (runPresentation); it is still listed, with Stop.
   */
  private ask(
    shape: Omit<MacBridgeRequest, 'id' | 'createdAt' | 'expiresAt' | 'status' | 'quiet'>,
    until: number,
    quiet = false,
    callId?: string,
    opts: { awayDenies?: boolean; awayKeeps?: boolean; awayOf?: MacAwayCaller } = {}
  ): {
    id: string
    answer: Promise<MacAnswer>
  } {
    const id = `mb_${randomBytes(9).toString('base64url')}`
    const now = Date.now()
    const request: MacBridgeRequest = {
      ...shape,
      id,
      createdAt: now,
      expiresAt: until,
      status: 'pending',
      ...(quiet ? { quiet: true } : {})
    }
    const answer = new Promise<MacAnswer>(
      (resolve) => {
        let settled = false
        const timer = setTimeout(
          () => {
            if (settled) return
            settled = true
            this.finish(id, 'expired')
            resolve({ allow: false, remember: false, outcome: 'expired' })
          },
          Math.max(0, until - now)
        )
        timer.unref()
        this.pendingById.set(id, {
          request,
          timer,
          ...(callId ? { callId } : {}),
          ...(opts.awayDenies ? { awayDenies: true } : {}),
          ...(opts.awayKeeps ? { awayKeeps: true } : {}),
          ...(opts.awayOf ? { awayOf: callerOf(opts.awayOf) } : {}),
          decide: (allow, remember, byAway) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            if (!allow) this.finish(id, 'denied')
            resolve({ allow, remember, outcome: allow ? 'allowed' : 'denied', ...(byAway ? { byAway: true as const } : {}) })
          }
        })
      }
    )
    this.emit({ push: 'macBridge.request', request })
    return { id, answer }
  }

  private finish(id: string, outcome: MacBridgeOutcome): void {
    this.guard.release(id)
    const p = this.pendingById.get(id)
    if (!p) return
    clearTimeout(p.timer)
    this.pendingById.delete(id)
    this.emit({ push: 'macBridge.resolved', id, outcome })
  }

  // ── pause and stop on the box (macPause.ts) ────────────────────────

  /**
   * mac.cancel: the thread paused or stopped. Every request of its that
   * serves one of the named calls gets what the Stop button sends (decide
   * false: a waiting card is denied, a running command killed), and with
   * `jobs` its interactive jobs end as stopped. Needs no policy: there is
   * nothing to admit, only things to end.
   */
  cancel(
    env: { id: string; name: string },
    thread: MacCallThread,
    args: MacCancelArgs,
    line: (decision: string) => void
  ): MacCancelResult {
    const wanted = new Set(Array.isArray(args.callIds) ? args.callIds : [])
    let cancelled = 0
    for (const [id, p] of [...this.pendingById]) {
      if (p.request.environmentId !== env.id || p.request.sessionId !== thread.id) continue
      if (!p.callId || !wanted.has(p.callId)) continue
      if (p.request.status === 'running') p.stop?.()
      else p.decide(false, false)
      cancelled++
      void id
    }
    cancelled += this.computerInstance?.cancel(env.id, thread.id, wanted, args.reason) ?? 0
    const jobsEnded = args.jobs ? (this.jobsInstance?.stopThread(env.id, thread.id, line) ?? 0) : 0
    line(`${args.reason === 'paused' ? 'paused' : 'stopped'}: ${cancelled} cancelled, ${jobsEnded} job(s) ended`)
    return { cancelled, jobsEnded }
  }

  /**
   * mac.held: the whole set a paused thread holds on its box right now. Each
   * is a `paused` row here (nothing runs, nothing to stop); a row no longer
   * in the set goes.
   */
  held(
    env: { id: string; name: string },
    thread: MacCallThread,
    args: MacHeldArgs,
    line: (decision: string) => void,
    /** The link the call came on: a carried asker's rows go when the box's link drops (lane N3). */
    via: string = env.id
  ): { listed: number } {
    const list = Array.isArray(args.held) ? args.held : []
    const keep = new Set(list.map((h) => `${HELD_ROW_PREFIX}${h.id}`))
    for (const [id, row] of [...this.heldRows])
      if (row.environmentId === env.id && row.sessionId === thread.id && !keep.has(id))
        this.dropHeldRow(id)
    for (const h of list) {
      const id = `${HELD_ROW_PREFIX}${h.id}`
      if (this.heldRows.has(id)) continue
      const row: MacBridgeRequest = {
        id,
        environmentId: env.id,
        hostName: env.name,
        sessionId: thread.id,
        threadTitle: String(thread.title ?? ''),
        kind: h.method === 'mac.writeFile' ? 'write' : h.method === 'mac.run' || h.method === 'mac.jobStart' ? 'run' : 'read',
        method: h.method === 'mac.jobStart' ? 'mac.run' : h.method,
        ...(h.argv ? { argv: h.argv } : {}),
        ...(h.command !== undefined ? { command: h.command } : {}),
        ...(h.cwd !== undefined ? { cwd: h.cwd } : {}),
        ...(h.path !== undefined ? { path: h.path } : {}),
        ...(h.bytes !== undefined ? { bytes: h.bytes } : {}),
        ...(h.method === 'mac.jobStart' ? { interactive: true as const } : {}),
        createdAt: typeof h.since === 'number' ? h.since : Date.now(),
        expiresAt: Number.MAX_SAFE_INTEGER,
        status: 'paused'
      }
      this.heldRows.set(id, row)
      if (via !== env.id) this.heldVia.set(id, via)
      this.emit({ push: 'macBridge.request', request: row })
    }
    line(`${list.length} held`)
    return { listed: list.length }
  }

  private dropHeldRow(id: string): void {
    this.heldVia.delete(id)
    if (!this.heldRows.delete(id)) return
    this.emit({ push: 'macBridge.resolved', id, outcome: 'done' })
  }

  // ── a call from a box ──────────────────────────────────────────────

  async handle(
    method: MacPeerMethod,
    wire: Extract<MacBridgePush, { push: 'peer.call' }>['params'],
    ctx: {
      from: string
      deadlineAt: number
      /** The box's `peer.call` id (a `mac.cancel` names it); absent from a test's direct call. */
      callId?: string
      progress?: (chunk: string, skipped?: number) => void
      /** This call was allowed because the person is away: its reply carries `away: true` (peerCalls.ts), and the box writes the allowed row. */
      markAway?: () => void
    }
  ): Promise<unknown> {
    // Other offers route before the bridge. Refuse them here if their handler is absent.
    if (method === 'work.standIn.read' || method === 'work.home.holds' || isCrossHostPeerMethod(method) || isHostDevicesPeerMethod(method) || isPublishPeerMethod(method) || isRelayPeerMethod(method) || isVideoPeerMethod(method) || isAddonSignInPeerMethod(method) || isMovePeerMethod(method) || method === 'browser.call' || method === 'servers.far')
      throw new Error(`${method} is not a Mac bridge call`)
    const params = wire as MacCallParams & { forwarded?: unknown }
    let env = this.deps.environments().find((e) => e.id === ctx.from)
    let thread = params?.thread
    if (!env) throw new Error('this Mac does not know that host')
    if (isMacFarPeerMethod(method)) return this.farDecide(env, (wire as { args?: unknown } | null)?.args)
    if (!thread || typeof thread.id !== 'string') throw new Error('the call names no thread')
    // A call the box carried from another of his computers runs as that computer's, on this computer's terms for it.
    if (params.forwarded !== undefined) ({ env, thread } = this.forwardedFrom(ctx.from, params.forwarded, method, { ...params, thread }))
    const line = (decision: string): void =>
      this.log(`${env.name} (${env.id}) thread=${thread.id} ${method} → ${decision}`)
    const markAway = ctx.markAway ?? (() => {})
    if (isMacPausePeerMethod(method))
      return method === 'mac.cancel'
        ? this.cancel(env, thread, params.args as MacCancelArgs, line)
        : this.held(env, thread, params.args as MacHeldArgs, line, ctx.from)
    // Computer use decides its own policy, switch and card (macComputer.ts).
    if (isMacComputerPeerMethod(method))
      return this.computer.handle(env, thread, method, params.args, {
        deadlineAt: ctx.deadlineAt,
        ...(ctx.callId ? { callId: ctx.callId } : {}),
        ...(ctx.progress ? { progress: ctx.progress } : {})
      })
    // The box holds a paused thread's commands, jobs and writes itself; only a read comes marked, and only a prompt-free one is answered.
    if (thread.paused && !['mac.readFile', 'mac.listDir', 'mac.fetchFile'].includes(method)) {
      line('refused (paused)')
      throw new Error(REFUSED_PAUSED)
    }
    if (method === 'mac.writeFile')
      return this.writeFile(env, thread, params.args, ctx.deadlineAt, ctx.callId, markAway)
    const policy = this.policyOf(env.id)
    const unattended = threadRunsUnattended(thread)
    if (policy === 'off') {
      line('refused (bridge off)')
      throw new Error(MAC_BRIDGE_OFF)
    }
    if (isMacJobPeerMethod(method))
      return this.jobs.handle(env, thread, method, params.args, {
        policy,
        deadlineAt: ctx.deadlineAt,
        line,
        callId: ctx.callId,
        markAway
      })
    if (method === 'mac.run') {
      if (policy !== 'read+run' && policy !== 'full') {
        line('refused (policy read)')
        throw new Error(
          "this host may read on the Mac but not run commands (the Mac's Settings → Hosts)"
        )
      }
      return this.run(env, thread, params.args, ctx.deadlineAt, line, markAway, ctx.progress, ctx.callId)
    }
    const schema =
      method === 'mac.readFile'
        ? MacReadFileArgsSchema
        : method === 'mac.listDir'
          ? MacListDirArgsSchema
          : MacFetchFileArgsSchema
    const args = schema.parse(params.args) as { path: string; maxBytes?: number }
    // Decide first, touch the file after: a path the policy does not admit
    // asks (or was refused above) whether or not it exists.
    const real = macPath(args.path, this.home)
    const isDir = method === 'mac.listDir'
    const full = policy === 'full' ? { home: this.home } : null
    const verdict = readVerdict(real, {
      managed: this.deps.managedRoots(),
      shared: this.sharedOf(env.id),
      remembered: this.rules.readFolders(env.id, thread.id),
      full
    })
    if (verdict.allow || unattended) {
      if (verdict.allow && verdict.why === 'remembered') this.rules.creditRead(env.id, thread.id, real)
      line(`allowed (${verdict.allow ? verdict.why : 'full access'})`)
    } else if (thread.paused) {
      // A paused thread's read goes only where it needs no prompt: nobody asks the person for a thread that is not running.
      line('refused (paused)')
      throw new Error(REFUSED_PAUSED)
    } else if (this.awayOn(thread)) {
      // Nobody is at the Mac to ask: allowed once, secrets too, and never remembered as a folder.
      line('allowed (away)')
      markAway()
    } else {
      // Under full only keys, credentials and the dirs above home ask: each
      // time, never remembered as a folder (that would admit the secret too).
      const folder = full ? null : rememberFolder(real, isDir, this.home)
      const { id, answer } = this.ask(
        {
          environmentId: env.id,
          hostName: env.name,
          sessionId: thread.id,
          threadTitle: String(thread.title ?? ''),
          kind: 'read',
          method,
          path: real,
          ...(folder ? { folder } : {})
        },
        Math.min(Date.now() + MAC_APPROVAL_WAIT_MS, ctx.deadlineAt - REPLY_MARGIN_MS),
        false,
        ctx.callId,
        { awayOf: thread }
      )
      const decision = await answer
      if (!decision.allow) {
        line(decision.outcome)
        throw new Error(
          decision.outcome === 'expired'
            ? 'nobody at the Mac answered in time'
            : 'denied at the Mac'
        )
      }
      if (decision.byAway) markAway()
      const keep = readRemembers(decision.remember) && !!folder
      if (keep) this.rules.addRead(ruleThread(env, thread), folder)
      line(`allowed (${decision.byAway ? 'away turned on' : 'asked'}${keep ? ', folder remembered' : ''})`)
      this.finish(id, 'allowed')
    }
    if (method === 'mac.listDir') return listDir(real)
    if (method === 'mac.readFile') return readMacFile(real, args.maxBytes ?? MAC_READ_DEFAULT_BYTES)
    // Through the box the file comes back in one frame on the asker's link: a smaller cap.
    return fetchMacFile(real, params.forwarded !== undefined ? BRIDGE_FORWARD_FETCH_MAX_BYTES : MAC_FETCH_MAX_BYTES)
  }

  private async run(
    env: { id: string; name: string },
    thread: MacCallThread,
    raw: unknown,
    deadlineAt: number,
    line: (decision: string) => void,
    markAway: () => void,
    progress?: (chunk: string, skipped?: number) => void,
    callId?: string
  ): Promise<MacRunResult> {
    const args = MacRunArgsSchema.parse(raw)
    if (!args.argv === !args.command) throw new Error('mac.run takes argv or command, one of them')
    const cwd = args.cwd ? macPath(args.cwd, this.home) : realSpelling(this.home)
    if (!existsSync(cwd) || !statSync(cwd).isDirectory())
      throw new Error(`no such folder on the Mac: ${cwd}`)
    const timeoutMs = args.timeoutMs ?? MAC_RUN_DEFAULT_TIMEOUT_MS
    const spec = { ...(args.argv ? { argv: args.argv } : { command: args.command }), cwd }
    const askUntil = Math.min(
      Date.now() + MAC_APPROVAL_WAIT_MS,
      deadlineAt - timeoutMs - REPLY_MARGIN_MS
    )
    if (askUntil <= Date.now()) throw new Error('the call left no time to ask the Mac')
    const rule = this.rules.runAllowed(env.id, thread.id, spec)
    // A Work thread's command on its floor (workFloor: the always-ask list, save osascript that drives only local apps) stays a prompt for the owner: neither full access nor Away admits it.
    const mustAsk = workMustAsk(thread, workFloor(spec, this.home))
    // Full access on the box: decided at once, as a remembered command is.
    const unattended = threadRunsUnattended(thread) && !mustAsk
    // Away: what would prompt is admitted the same way, always quiet, and never remembered.
    const away = !rule && !unattended && !mustAsk && this.awayOn(thread)
    const shown = runPresentation({
      remembered: !!rule,
      unattended: unattended || away,
      showRunning: this.showRunningOf(env.id)
    })
    if (away) markAway()
    // Every command is listed on the Mac, remembered or not: a remembered one
    // starts at once, as running, and is quiet (no card) unless the host shows them.
    const { id, answer } = this.ask(
      {
        environmentId: env.id,
        hostName: env.name,
        sessionId: thread.id,
        threadTitle: String(thread.title ?? ''),
        kind: 'run',
        method: 'mac.run',
        ...spec,
        timeoutMs,
        ...runOffer(spec, this.home)
      },
      askUntil,
      !shown.prompt && (shown.quiet || away),
      callId,
      { awayOf: thread, ...(mustAsk ? { awayKeeps: true } : {}) }
    )
    const remembered = !shown.prompt
    const decision = remembered
      ? { allow: true, remember: false as MacDecideRemember, outcome: 'allowed' as const }
      : await answer
    if (remembered) this.pendingById.get(id)?.decide(true, false)
    if (!decision.allow) {
      line(decision.outcome)
      throw new Error(
        decision.outcome === 'expired' ? 'nobody at the Mac answered in time' : 'denied at the Mac'
      )
    }
    if ('byAway' in decision && decision.byAway) markAway()
    const kind = runRememberKind(decision.remember)
    const made = kind ? this.rules.addRun(ruleThread(env, thread), kind, spec) : null
    line(
      `allowed (${rule ? `remembered${rule.kind === 'exact' ? '' : `: ${rule.kind}`}` : unattended ? 'full access' : away ? 'away' : made ? `asked, ${made.kind === 'exact' ? 'command' : made.kind} remembered` : 'byAway' in decision && decision.byAway ? 'away turned on' : 'asked'}${!shown.prompt && (shown.quiet || away) ? ', quiet' : ''}) argv0=${basename(args.argv?.[0] ?? args.command?.split(/\s/)[0] ?? '')}`
    )
    // The load guard: at the host's cap, or with the Mac over its load limit,
    // the command waits its turn here, within the time the call left for the
    // command to still get its whole timeout.
    await this.hold(env.id, id, deadlineAt - timeoutMs - REPLY_MARGIN_MS, line)
    const p = this.pendingById.get(id)
    let running: RunningCommand
    try {
      running = (this.deps.run ?? runMacCommand)({
        ...spec,
        timeoutMs: Math.max(1_000, Math.min(timeoutMs, deadlineAt - Date.now() - REPLY_MARGIN_MS)),
        ...(this.deps.shell ? { shell: this.deps.shell } : {}),
        // The output streams to the box while it runs (peer.progress); the reply still carries it whole.
        ...(progress ? { onOutput: progress } : {})
      })
    } catch (err) {
      this.finish(id, 'stopped')
      throw err
    }
    if (p) {
      p.stop = running.stop
      p.request = { ...p.request, status: 'running', held: undefined }
      delete p.request.held
      this.emit({ push: 'macBridge.request', request: p.request })
    }
    const result = await running.result
    this.finish(id, result.timedOut || result.signal ? 'stopped' : 'done')
    line(
      `ran: exit ${result.exitCode ?? result.signal}${result.timedOut ? ', timed out' : ''}${result.truncated ? ', output capped' : ''}`
    )
    return result
  }

  // ── interactive jobs (macJobs.ts) ────────────────────────────────────

  private jobsInstance: MacJobs | null = null
  /** mac.run background: true and the calls on its job; the card is mac.run's, marked interactive. */
  get jobs(): MacJobs {
    this.jobsInstance ??= new MacJobs({
      ask: (shape, until, remembered, callId, markAway, mustAsk, awayOf) => {
        // Away admits what would prompt as a remembered job is, always quiet, remembering nothing. Not a Work thread's always-ask command.
        // Only the box thread's own workspace's switch counts; a start that names no thread needs every workspace's.
        const away = !remembered && !mustAsk && this.awayOn(awayOf ?? null)
        if (away) {
          this.log(`${shape.hostName}: mac.jobStart allowed (away)`)
          markAway?.()
        }
        // A remembered job starts at once, as running; it is quiet (no card)
        // unless the host shows running commands (runPresentation).
        const asked = this.ask(
          shape,
          until,
          away || (remembered && !this.showRunningOf(shape.environmentId)),
          callId,
          { ...(awayOf ? { awayOf } : {}), ...(mustAsk ? { awayKeeps: true } : {}) }
        )
        if (remembered || away) this.pendingById.get(asked.id)?.decide(true, false)
        return {
          id: asked.id,
          answer: asked.answer.then((d) => {
            if (d.byAway && d.allow) markAway?.()
            return d
          })
        }
      },
      hold: (envId, id, until, line) => this.hold(envId, id, until, line),
      running: (id, stop) => {
        const p = this.pendingById.get(id)
        if (!p) return
        p.stop = stop
        p.request = { ...p.request, status: 'running' }
        delete p.request.held
        this.emit({ push: 'macBridge.request', request: p.request })
      },
      finish: (id, outcome) => this.finish(id, outcome),
      home: this.home,
      ...(this.deps.shell ? { shell: this.deps.shell } : {}),
      ...(this.deps.jobSpawner ? { spawner: this.deps.jobSpawner } : {}),
      log: this.log
    })
    return this.jobsInstance
  }

  // ── computer use (macComputer.ts) ────────────────────────────────────

  private computerInstance: MacComputer | null = null
  get computer(): MacComputer {
    this.computerInstance ??= new MacComputer({
      host: () => this.deps.computerHost?.() ?? null,
      unavailable: () => this.computerUnavailable(),
      ...(this.deps.computerLanding ? { landing: this.deps.computerLanding } : {}),
      bridge: {
        policyOf: (envId) => this.policyOf(envId),
        computerOf: (envId) => this.computerOf(envId),
        away: (caller) => this.awayOn(caller),
        askComputer: (shape, until, callId, opts) => this.ask(shape, until, false, callId, opts),
        askCode: (shape, until, callId) => this.askCode(shape, until, callId),
        finishCard: (id, outcome) => this.finish(id, outcome),
        openLive: (shape, stop) => this.openLive(shape, stop),
        holdLive: (envId, id, until, opts) => this.holdLive(envId, id, until, opts),
        updateLive: (id, computer) => {
          const p = this.pendingById.get(id)
          if (!p || (p.request.computer?.app === computer.app && p.request.computer?.window === computer.window)) return
          p.request = { ...p.request, computer: { ...computer, actions: [] } }
          this.emit({ push: 'macBridge.request', request: p.request })
        },
        // A session still in line leaves it, so a slot that opens later never admits a session that ended.
        finishLive: (id, outcome) => {
          this.guard.cancel(id)
          this.finish(id, outcome)
        }
      },
      log: this.log
    })
    return this.computerInstance
  }

  /** A live computer session as a running request with Stop: listed on the Mac, never a card. */
  private openLive(shape: ComputerRequestShape, stop: () => void): string {
    const id = `mb_${randomBytes(9).toString('base64url')}`
    const request: MacBridgeRequest = { ...shape, id, createdAt: Date.now(), expiresAt: Number.MAX_SAFE_INTEGER, status: 'running' }
    // No expiry: the session ends at the box turn's settle, a Stop or three idle minutes (macComputer.ts).
    const timer = setTimeout(() => {}, 0)
    this.pendingById.set(id, { request, timer, stop, decide: () => {} })
    this.emit({ push: 'macBridge.request', request })
    return id
  }

  /** The guard for a live session (kind computer): in line with its standing, out of it when the call is given up; running again once admitted. */
  private async holdLive(
    envId: string,
    id: string,
    until: number,
    opts: { signal: AbortSignal; onStanding: (held: MacBridgeHeld) => void }
  ): Promise<void> {
    const line = (decision: string): void => this.log(`${this.nameOf(envId)} (${envId}) computer session ${id} → ${decision}`)
    const leave = (): void => void this.guard.cancel(id)
    this.standingListeners.set(id, opts.onStanding)
    opts.signal.addEventListener('abort', leave, { once: true })
    try {
      if (opts.signal.aborted) {
        this.finish(id, 'stopped')
        throw new Error(COMPUTER_HOLD_STOPPED)
      }
      await this.hold(envId, id, until, line, 'computer')
    } finally {
      opts.signal.removeEventListener('abort', leave)
      this.standingListeners.delete(id)
    }
    const p = this.pendingById.get(id)
    if (p && p.request.status === 'held') {
      p.request = { ...p.request, status: 'running' }
      delete p.request.held
      this.emit({ push: 'macBridge.request', request: p.request })
    }
  }

  close(): void {
    this.computerInstance?.close()
    this.jobsInstance?.closeAll()
    this.guard.close()
    this.heldRows.clear()
    this.heldVia.clear()
    for (const [id, p] of this.pendingById) {
      p.stop?.()
      p.decide(false, false)
      this.finish(id, 'expired')
    }
    this.rules.clear()
    this.listeners.clear()
  }

  /** mac.writeFile (macBridgeWrite.ts): this bridge's prompt and log, the policy read raw (a level above read this build does not know writes). */
  private writeFile(
    env: { id: string; name: string },
    thread: { id: string; title: string; scope?: 'work'; space?: string },
    args: unknown,
    deadlineAt: number,
    callId: string | undefined,
    markAway: () => void
  ): Promise<MacWriteFileResult> {
    return serveMacWrite(
      {
        env,
        thread,
        policy: this.deps.store.getSetting(`${POLICY_PREFIX}${env.id}`),
        home: this.home,
        managed: this.deps.managedRoots(),
        shared: this.sharedOf(env.id),
        remembered: writeFoldersOf(this, env.id, thread.id),
        ask: (shape, until) => {
          // Away: a quiet request, allowed at once, remembering nothing.
          if (this.awayOn(thread)) {
            markAway()
            const asked = this.ask(shape, until, true, callId, { awayOf: thread })
            this.pendingById.get(asked.id)?.decide(true, false, true)
            return asked
          }
          const asked = this.ask(shape, until, false, callId, { awayOf: thread })
          return {
            id: asked.id,
            answer: asked.answer.then((d) => {
              if (d.byAway && d.allow) markAway()
              return d
            })
          }
        },
        finish: (id, outcome) => this.finish(id, outcome),
        link: this.deps.link(env.id),
        log: this.log
      },
      args,
      deadlineAt
    )
  }
}

// ── the filesystem side ──────────────────────────────────────────────

async function listDir(real: string): Promise<MacListDirResult> {
  const st = await stat(real)
  if (!st.isDirectory()) throw new Error(`not a folder: ${real}`)
  const names = (await readdir(real)).sort()
  const entries: MacDirEntry[] = []
  for (const name of names.slice(0, MAC_LIST_MAX_ENTRIES)) {
    try {
      const s = await lstat(`${real}${real.endsWith(sep) ? '' : sep}${name}`)
      entries.push({
        name,
        kind: s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'dir' : s.isFile() ? 'file' : 'other',
        size: s.size,
        mtime: Math.round(s.mtimeMs)
      })
    } catch {
      /* gone between readdir and lstat */
    }
  }
  return { path: real, entries, truncated: names.length > MAC_LIST_MAX_ENTRIES }
}

async function readMacFile(real: string, maxBytes: number): Promise<MacReadFileResult> {
  const st = await stat(real)
  if (!st.isFile()) throw new Error(`not a file: ${real}`)
  const fh = await open(real, 'r')
  try {
    const want = Math.min(maxBytes, st.size)
    const buf = Buffer.alloc(want)
    const { bytesRead } = await fh.read(buf, 0, want, 0)
    const bytes = buf.subarray(0, bytesRead)
    const text = asText(bytes)
    return {
      path: real,
      size: st.size,
      bytes: bytesRead,
      truncated: st.size > bytesRead,
      encoding: text === null ? 'base64' : 'utf8',
      content: text ?? bytes.toString('base64')
    }
  } finally {
    await fh.close()
  }
}

async function fetchMacFile(real: string, max: number): Promise<MacFetchFileWire> {
  const st = await stat(real)
  if (!st.isFile()) throw new Error(`not a file: ${real}`)
  if (st.size > max) throw new Error(`too large to fetch: ${st.size} bytes (the limit is ${max})`)
  const data = await readFile(real)
  return {
    name: basename(real),
    size: data.length,
    mtime: Math.round(st.mtimeMs),
    dataBase64: data.toString('base64')
  }
}

/** The Mac's own renderer's macBridge.* methods (local), and the two a key may call (`macBridge.activity`, `macBridge.stop`). */
export function handleMacBridge(
  req: ClientRequest,
  bridge: MacBridge
): { handled: true; result: unknown } | { handled: false } {
  switch (req.method) {
    case 'macBridge.pending':
      return { handled: true, result: bridge.pending() }
    case 'macBridge.decide':
      return {
        handled: true,
        result: bridge.decide(req.params.id, req.params.allow, req.params.remember ?? false)
      }
    case 'macBridge.code':
      // his one-time code goes to the card's waiter alone: never a row, a log line or the box (computer/codeCard.ts)
      return { handled: true, result: bridge.giveCode(req.params.id, req.params.code) }
    case 'macBridge.policy.get':
      return { handled: true, result: bridge.hosts() }
    case 'macBridge.policy.set':
      return {
        handled: true,
        result: bridge.setPolicy(req.params.environmentId, req.params.policy)
      }
    case 'macBridge.shared.set':
      return {
        handled: true,
        result: bridge.setShared(req.params.environmentId, req.params.folders)
      }
    case 'macBridge.showRunning.set':
      return {
        handled: true,
        result: bridge.setShowRunning(req.params.environmentId, req.params.show)
      }
    case 'macBridge.limits.set':
      return {
        handled: true,
        result: bridge.setLimits(req.params.environmentId, {
          ...(req.params.maxRunning !== undefined ? { maxRunning: req.params.maxRunning } : {}),
          ...(req.params.maxThreads !== undefined ? { maxThreads: req.params.maxThreads } : {}),
          ...(req.params.maxComputer !== undefined ? { maxComputer: req.params.maxComputer } : {})
        })
      }
    case 'macBridge.computer.set':
      return { handled: true, result: bridge.setComputer(req.params.environmentId, req.params.on) }
    case 'macBridge.loadLimit.set':
      return { handled: true, result: bridge.setLoadLimit(req.params.limit) }
    case 'macBridge.load.get':
      return { handled: true, result: bridge.loadStatus() }
    case 'macBridge.admitThread':
      return { handled: true, result: bridge.admitThread(req.params.environmentId) }
    case 'macBridge.activity':
      return { handled: true, result: bridge.activity() }
    case 'macBridge.stop':
      return { handled: true, result: bridge.stop(req.params.id) }
    case 'macBridge.rules.list':
      return { handled: true, result: bridge.rules.list(req.params?.sessionId) }
    case 'macBridge.rules.forget':
      return {
        handled: true,
        result: bridge.rules.forget(req.params.sessionId, req.params.ruleId)
      }
    default:
      return { handled: false }
  }
}

/** The thread a remember rule is filed under. */
function ruleThread(
  env: { id: string; name: string },
  thread: { id: string; title?: string }
): { environmentId: string; hostName: string; sessionId: string; threadTitle: string } {
  return {
    environmentId: env.id,
    hostName: env.name,
    sessionId: thread.id,
    threadTitle: String(thread.title ?? '')
  }
}
