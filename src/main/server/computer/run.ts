import type { z } from 'zod'
import {
  AX_WALK,
  COMPUTER_WAIT,
  NO_INPUT_ACTIONS,
  SERVICE,
  actionElements,
  waitActionWait,
  type AppRef,
  type AppInfo,
  type ComputerAction,
  type ComputerError,
  type ComputerMethod,
  type ComputerParams,
  type ComputerResult,
  type ElementBrief,
  type FrontReport,
  type IgnoredRoutes,
  type Observation,
  type PermissionName,
  type Prior,
  type StepResult,
  type Tier
} from '@shared/computer/protocol'
import { buildPrior, lastInputEffect } from '@shared/computer/batchStop'
import { COMPUTER_ACTIONS, COMPUTER_TOOLS, formatStepLine, mayRunAtAx, wireAction, type ActionClass, type ComputerToolName } from '@shared/computer/tools'
import { actionWords, asFourTool, computerActivity, computerApprovalInput, computerApprovalTitle, computerHeldTitle, needsApproval, type AppsOutcome, type TitleContext } from '@shared/computer/words'
import { errorLine, isFocusRefusal, type ErrorContext } from '@shared/computer/errorWords'
import { hostErrorLine, noObservationLine, noReadForTextLine, sessionRefusedLine } from '@shared/computer/hostErrors'
import { FAILED_WORDS, maskedTexts, planWords, plannedSteps, readSummary, scrubReadText, settledSteps, startSteps, type PlannedStep } from '@shared/computer/historyWords'
import { approvalLine } from '@shared/approvalLine'
import { CONFIRM_KIND_INFO, askedFlag, type ConfirmNeed } from '@shared/computer/policy'
import { clipboardHeldLine } from '@shared/computer/scheduleRules'
import { fallsToFront, frontFallLine, withFront } from '@shared/computer/frontFall'
import { LOCAL_CARD_WORDS, READER_WAIT_WORDS, UNREAD_WORDS } from '@shared/computer/heldCalls'
import { awayVerdict } from '@shared/away'
import { asksOther, RUN_BOX_EXES, clicksBlind, confirmOf, cutBeside, cutFields, elementAt, formsPageHost, heldTargets, isBrowserApp, isMirrorUrl, mirrorPage, isCutValue, withValues, namedKeysUnplaced, needsFreshRead, pointerAfter, readOutward, restage, screenMark, screenOfBook, screenOfObservation, uploadSends, type HeldTarget, type OutwardRead, type PointerAt, type Screen } from '@shared/computer/outward'
import type { PermissionPolicy, SessionMeta } from '@shared/events'
import type { ApprovalRequest } from '../drivers/types'
import { computerAxWaits, planBatch, stoppedBefore, type AxWaitRows } from './batchPlan'
import { ComputerHostError, ComputerRpcError, appTimedOut } from './connection'
import { ElementBook } from './elements'
import {
  passwordTarget,
  refusedLaunch,
  refusedLaunchList,
  refusedVmKey,
  vmLaunchFile,
  refusedOpenItem,
  refusedTarget,
  type Resolved,
  type TargetResolver
} from './policy'
import { aimLive } from './aimLive'
import {
  formatAppsList,
  frontLine,
  mergeFront,
  outcomeOf,
  refusal,
  refusalOf,
  refused,
  type ComputerToolOutcome,
  type LandedShot,
  type LaunchReport,
  type StepsResult
} from './result'
import type { ComputerService } from './service'
import type { ComputerHistory, HistoryEntry, PictureTarget } from './history'
import type { CallReader } from './pending'
import { landShot, nextShotNumber } from './shots'
import type { SessionTierGate, TierDecision, TierGateContext } from './tierGate'
import type { Admitted, SettingsStore, TierVerdicts } from './verdicts'
import type { CallTiming } from '@shared/computer/bridgeTiming'
import { fencedSession } from '@shared/work/ids'
import { isFormsUrl } from '@shared/work/msforms'
import { computerActStays } from '@shared/work/leaves'
import { OS_APP_NAME } from '@shared/appName'
import { CODE_LINES, codeCardTitle, type CodeCardInput } from '@shared/computer/codeCard'
import { CARRY_HELD, DRAG_TO_ALONE, DRAG_TO_UNSERVED, WAIT_UNTIL_IN_BATCH, WAIT_UNTIL_UNSERVED, dragsAway, dropApp, dropWindow, ownHalf, waitingUntilLine, type StepMarks } from '@shared/computer/stepLines'
import { askForCode } from './codeAsk'
import { parseElementLine, parseObservation } from '@shared/computer/observation'

/**
 * One computer call, start to end (docs/computer-protocol.md "Sessions" and
 * "Permission and Stop"): normalize and check the arguments, refuse what may
 * not run, ask the card in safe and edits, open the thread's service session,
 * resolve the target, probe an app once, run the actions in segments (a step
 * that needs the session tier goes to the gate, a key-window failure is
 * retried once at the next tier), learn the verdicts, land the pictures and
 * build the outcome. ComputerSessions runs it behind each thread's queue.
 */

export interface ComputerToolContext {
  threadId: string
  /** read inside the queue, right before the card; default the registry's live row */
  permission?: () => PermissionPolicy
  /** claude's tool_use id: the card sits under the tool's row */
  callId?: string
  /** claude's extra.signal, the bridge's cancel, a closed bridge socket */
  signal?: AbortSignal
  /** how a card is asked; default registry.requestApproval for this host's threads */
  approve?: (req: ApprovalRequest) => Promise<boolean>
  /**
   * How a code card is asked (shared/computer/codeCard.ts): his code, or null. Default the registry's card for this
   * host's threads; a box thread's call on this Mac asks it on the bridge's card (remote/macComputer.ts askCode).
   */
  askCode?: (input: CodeCardInput, signal: AbortSignal) => Promise<string | null>
  /** the thread's root for the tier gate; default the host's rootOf (a box thread on the Mac: macComputerKey(box, root)) */
  rootId?: string
  /**
   * A bridged call (pending.ts): every service request waits for someone to
   * read the call's answer; Claude's calls carry none and pay nothing.
   */
  reader?: Pick<CallReader, 'present' | 'whenPresent' | 'request'>
  /** the call's tally (shared/computer/bridgeTiming.ts): each service request's round trip, each observation's wait */
  timing?: CallTiming
  /** a bridged call's turn, as its box named it: the journal groups the thread's calls by it (computer/history.ts) */
  turn?: string
  /**
   * The call is a Work thread's, said by the host that owns the thread (a
   * box thread's call on this Mac, remote/macComputer.ts). A thread of this
   * host is read from its own row; nothing here is the model's to set.
   */
  work?: boolean
  /**
   * The owner asked the thread for its job, said by the host that owns the thread beside `work` (a box thread's call
   * on this Mac); absent means not asked. A thread of this host is asked through the hold (`ComputerHold.asked`).
   */
  asked?: boolean
  /**
   * Another computer's thread, whose own host keeps the act for his press (remote/macComputer.ts): takes the act in
   * place of this host's Outbox and answers the line. Absent beside `work`, nothing can keep it and it is refused.
   */
  keep?: (call: HeldComputerCall) => string
  /**
   * The owner pressed Send on this call, which the hold had kept (below).
   * It runs as it was held, with no card and no second judging, once the
   * window still holds what he was shown. Set only by the hold's own rerun.
   */
  pressed?: {
    mark: string
    targets: HeldTarget[]
    /** made again from its row after a restart: the window is known by its title alone, so exactly one window of the app must bear it */
    rebuilt?: boolean
    /** the act's own word as the screen read it ("Remove"): a dialog its steps open that asks the same is confirmed as part of it (outward.ts `confirmOf`) */
    confirm?: string
    /** the one window it was read in, by the service's id: a call from another computer, whose thread may have ended here since */
    windowId?: number
  }
  /** Runs this same call again through the thread's queue (sessions.ts sets it): how a held call is carried out on the press. */
  rerun?: (pressed: NonNullable<ComputerToolContext['pressed']>, args?: Record<string, unknown>) => Promise<ComputerToolOutcome>
}

// ── the hold on a Work thread's acts (docs/agents/work-outbox.md, docs/computer-protocol.md §19.3) ──

/** One computer call the host kept for the owner's press. */
export interface HeldComputerCall {
  threadId: string
  tool: ComputerToolName
  args: Record<string, unknown>
  app: { name: string; bundleId: string | null }
  window: string | null
  /** `screen`: the host read the act as outward; `flag`: the model flagged it */
  why: 'screen' | 'flag'
  /** the act's own word: "Send" */
  label: string
  /** the whole call in the card's words */
  title: string
  /** what the host read on the screen; null for a call held on the model's flag alone */
  read: OutwardRead | null
  /** what the window must still hold when he presses, and the elements the steps act on */
  mark: string
  targets: HeldTarget[]
  /** the window as it was read; null without Screen Recording */
  picture: { path: string; mimeType: string; width: number; height: number } | null
  /** Carries out exactly this call. Answers how it went; a window that moved on answers `stale`. */
  carryOut(): Promise<ComputerToolOutcome>
  /** Told once the row waits on him no more (sent, put away, out of date): what the act was read on may go. */
  ended?(): void
  /** the computer that held it (`HeldVia`); absent, this host's own screen */
  via?: HeldVia
  /** the window's id in its service, as it was read */
  windowId?: number
  /** the linked computer whose screen it is (`via: 'mac'`) */
  mac?: HeldMac
  /** the confirm of a question a press opened (`confirmOpened`): `args` are its own, not the pressed call's */
  anew?: true
}

/**
 * Which computer held a call, besides this host's own screen: the Windows VM, the box's browser, a linked Mac or PC the
 * thread works through the bridge, or a page of this computer's own browser pane.
 */
export type HeldVia = 'vm' | 'box' | 'mac' | 'page'

/** The linked computer an act waits on: its id and name, the run of its app that read the window, and the window's id there. */
export interface HeldMac {
  id: string
  name: string
  boot: string
  windowId?: number
}

/**
 * A computer a held call is carried out on from its row alone, as after a restart, when nothing of the call is left
 * in memory (outbox/ctx.ts `computer.act`). Each wiring sets its own: index.ts this host's screen and a linked Mac's
 * (through the bridge), winvm/vm.ts the VM, work/browser/box the box browser, browser/desktop the pane's pages.
 */
export interface HeldComputer {
  /** why nothing can run there now, in his words ("The Windows VM is asleep. Wake it and press again."), else null */
  unavailable(mac?: HeldMac): string | null
  /** the call again as he pressed it, through the thread's own queue (`ComputerSessions.run` with `pressed`) */
  run(threadId: string, tool: string, args: Record<string, unknown>, pressed: NonNullable<ComputerToolContext['pressed']>, mac?: HeldMac): Promise<ComputerToolOutcome>
}
const heldComputers = new Map<HeldVia | 'host', HeldComputer>()
/** Set by each computer's wiring; null drops it. */
export function configureHeldComputer(via: HeldVia | 'host', computer: HeldComputer | null): void {
  if (computer) heldComputers.set(via, computer)
  else heldComputers.delete(via)
}
/** The computer a row names (absent: this host's own screen), or null when it is not on this host. */
export const heldComputer = (via: HeldVia | undefined): HeldComputer | null => heldComputers.get(via ?? 'host') ?? null

/** Where a held call goes: the Outbox writes the row and answers the line the model reads. */
export interface ComputerHold {
  hold(call: HeldComputerCall): string
  /**
   * Whether the owner asked this thread for its job (Work's `ctx.threads.asked`). In such a thread an act that stays
   * with him (`computerActStays`, shared/work/leaves.ts) is not held: it runs as an act the host never read as
   * outward runs. Absent, no thread was asked.
   */
  asked?(threadId: string): boolean
}
let computerHold: ComputerHold | null = null
/** Set once at boot by Work's outbox part. Unset, a Work thread's outward act is refused: nothing can hold it. */
export function configureComputerHold(hold: ComputerHold | null): void {
  computerHold = hold
}
/** An act read somewhere other than run.ts (a linked Mac's screen, a page of the browser pane), kept for his press: the line the thread reads, or null when nothing here can keep it. */
export function holdForPress(call: HeldComputerCall): string | null {
  return computerHold ? computerHold.hold(call) : null
}
/** Whether an act can be kept here now: Work's Outbox is up. */
export const canHold = (): boolean => computerHold !== null
/** What takes a call's held act: the thread's own host for a call from another computer, else this host's Outbox; null when nothing can keep it. */
const keeperOf = (ctx: ComputerToolContext): ((call: HeldComputerCall) => string) | null => (ctx.work === true ? (ctx.keep ?? null) : computerHold ? (call) => computerHold!.hold(call) : null)
/** Whether the owner asked this host's thread for its job, as the hold says; false with no hold. The Mac bridge sends it beside `work`. */
export function threadAsked(threadId: string): boolean {
  try {
    return computerHold?.asked?.(threadId) === true
  } catch {
    return false
  }
}

/**
 * Whose hands are on a thread's screen: Work's browser pillar sets it while Work is on. A line answers a
 * thread whose pane the owner has taken over (Take over), and refuses its calls, every turn, until he hands
 * back; the hold's own press is his and is never refused by it.
 */
let ownerDrives: ((threadId: string) => string | null) | null = null
export function configureOwnerDrives(fn: ((threadId: string) => string | null) | null, unless?: (threadId: string) => string | null): void {
  // a stop clears only its own gate: another Work mount (a test's) may have set one since
  if (fn === null && unless && ownerDrives !== unless) return
  ownerDrives = fn
}
/**
 * His Take over of this computer's whole screen from another of his computers (computer/screenVideo.ts `ScreenDrive`):
 * while it holds, every thread's call here is refused, whatever pane it holds.
 */
let screenDriven: ((threadId: string) => string | null) | null = null
export function configureScreenDriven(fn: ((threadId: string) => string | null) | null): void {
  screenDriven = fn
}
/** The line refusing a thread's call while the owner drives its pane or this screen, or null. A gate that cannot answer refuses nothing: Work failing must not stop a code thread's computer use. */
export function ownerDrivesLine(threadId: string): string | null {
  try {
    return screenDriven?.(threadId) ?? ownerDrives?.(threadId) ?? null
  } catch (err) {
    console.error('[computer] the Take over gate did not answer:', err)
    return null
  }
}

/** The most cut texts beside controls (outward.ts `HeldNear`) one step reads again whole; its fields it reads all. */
const BESIDE_CUT_MAX = 60
export const HELD_UNAVAILABLE =
  "held: this step sends, posts, pays, deletes or the like, and it cannot be kept for the owner's press from here, so it was not carried out. Do not reach the same effect another way; say what is ready to go and carry on with the rest."
export const HELD_STALE = 'the window no longer holds what was shown when this was held'
export const HELD_PARTIAL = "refused: a field's text is longer than the window's read shows, and it could not be read whole, so nothing could bind what would go. Nothing was sent. Read the window with computer_observe and try again."
/** The host's own read before a Work thread's step is made this many times, FRESH_READ_RETRY_MS apart. */
export const FRESH_READ_TRIES = 2
export const FRESH_READ_RETRY_MS = 300
export const HELD_UNREAD = "refused: the window could not be read just now, and in a job's thread nothing acts on a window the host has not read. Read it with computer_observe and try again."
/** Microsoft Forms is reached only through the msform tools' own browser (docs/agents/work-msforms.md): a Work thread's step on a Forms page, or its open of a Forms address, is refused. */
export const FORMS_STEP_REFUSED = 'refused: Microsoft Forms pages are reached only through the msform tools; nothing was pressed.'
export const FORMS_OPEN_REFUSED = 'refused: Microsoft Forms pages are reached only through the msform tools; nothing was opened.'
export const HELD_UNPLACED = "refused: a step names an element or a point the window does not have, so it cannot be kept for the owner's press as it would run. Read the window and name what to act on."
export const AWAY_PASSWORD = 'denied: the person is away, and text goes into a password field only with them there; finish around it and name it in your report'

export interface ComputerRegistry {
  get(sessionId: string): SessionMeta | null
  requestApproval(sessionId: string, req: ApprovalRequest): Promise<boolean>
  /** A code card (shared/computer/codeCard.ts): his one-time code, or null. Absent where no card can take one. */
  requestCode?(sessionId: string, req: { input: CodeCardInput; callId?: string; signal?: AbortSignal }): Promise<string | null>
  /** Is the person away for this thread's kind (sessions.ts awayFor; a box thread's key on the Mac: MacComputer.awayFor). */
  awayFor(threadId: string): boolean
  /** Why the thread's job may not use this computer's screen, or null (sessions.ts `mayUseScreen`); absent, no job limits it. */
  mayUseScreen?(threadId: string): Promise<string | null>
}

export interface AppState {
  key: string
  pid: number
  bundleId: string | null
  name: string
  /** of the last observation the model got */
  epoch: string
  seq: number
  /** the window this thread last used in the app */
  window: { id: number; title: string } | null
  thin: boolean
  /** the service returned an observation the model never saw: the next read is full */
  needsFull: boolean
  book: ElementBook
}

/** The window a drag into another app ends in, as a job's thread's drop is judged on it (§5.4). */
interface Landing {
  step: number
  app: { pid: number; bundleId: string | null; name: string }
  obs: Observation
  screen: Screen
  /** what the drop does as him there, or null when it is an upload or a move of a file */
  read: OutwardRead | null
  /** it sends the file: a chat's window, or a control named for a send */
  sends: boolean
}

/** A held button the service lets go by itself 30 s after its press: past this no move carries anything. */
const CARRY_KEPT_MS = SERVICE.heldInputReleaseMs + 5_000

/**
 * What letting go of a dragged file at a step's target does in the window it lands in. Whether it sends is said in one
 * place for every way a file is given (outward.ts `uploadSends`). A page takes it as an upload, which runs. In an app's
 * own window a drop writes there, as pasted text does: a document others edit and a command line wait as that does.
 */
function dropRead(s: ComputerAction, screen: Screen, step: number): Pick<Landing, 'read' | 'sends'> {
  const sent = uploadSends(screen, s.element ?? (s.coordinate ? elementAt(screen, s.coordinate) : null))
  const read = sent ?? (isBrowserApp(screen.app) ? null : readOutward([{ action: 'paste', text: 'file' }], screen))
  return { read: read && { ...read, step }, sends: sent !== null }
}

/** The half of a drag that lands in the other window, as the press there that finds its place again. */
const dropPlace = (s: ComputerAction): ComputerAction => ({ action: 'left_click', ...(s.element !== undefined ? { element: s.element } : { coordinate: s.coordinate }) })

/** What a held drag must still find when he presses: what is dragged, in its own window, and where it lands, in the other. */
function dropTargets(s: ComputerAction, from: Screen | null, to: Screen, label: string): HeldTarget[] | null {
  const start = from ? heldTargets([ownHalf(s)], from) : null
  const end = heldTargets([dropPlace(s)], to, null, label)
  return start && end && [...start, ...end]
}

/** His press on a held drag: the window it lands in still holds what he was shown, and both ends are found again; null when not. */
function restageDrop(s: ComputerAction, held: { targets: readonly HeldTarget[]; mark: string }, from: Screen, to: Screen): ComputerAction[] | null {
  const start = restage([ownHalf(s)], held.targets.filter((x) => x.param === 'start_element'), screenMark(from), from)
  const end = restage([dropPlace(s)], held.targets.filter((x) => x.param !== 'start_element'), held.mark, to)
  if (!start || !end) return null
  return [{ ...s, start_element: start[0]!.start_element, ...(end[0]!.element !== undefined ? { element: end[0]!.element } : {}) }]
}

export interface ThreadComputer {
  threadId: string
  serviceSession: string
  /** the epoch session.open last ran in */
  openedIn: string | null
  apps: Map<string, AppState>
  /** The last apps list this thread saw, for tab names on its card. */
  listedApps?: AppInfo[]
  /** the model's `app` strings, lower-cased → key */
  aliases: Map<string, string>
  /** app keys, last used first */
  used: string[]
  queue: Promise<unknown>
  live: {
    since: number
    lastCallAt: number
    running: { tool: string; words: string; startedAt: number } | null
    tier: Tier | null
    /** the running call is held for the session tier or the clipboard (schedule.ts): the row says this instead */
    held?: string | null
    /** a card of this host's own thread waits: its title as a question (the row's `asking`) */
    asking?: string | null
  } | null
  /** Stop this turn */
  stopped: boolean
  /** the call in flight (the queue runs one at a time) */
  inflight: AbortController | null
  /** the thread ended: calls still queued answer cancelled and send nothing */
  ended: boolean
  idleTimer: unknown
  nextShot: number | null
  /** steals the front guard undid after their call answered (apps/frontRestored): said once, in the thread's next result */
  pendingFront: string[]
  /** where the thread's last pointer step left the pointer: a later press with no target lands there (outward.ts) */
  pointer?: PointerAt
  /** the app the thread's left button went down in, and when it last pressed or moved it: a move into another app's window carries what was pressed (§5.4) */
  pressedIn?: { pid: number; at: number } | null
}

export interface RunHost {
  service: ComputerService
  verdicts: TierVerdicts
  gate(): SessionTierGate
  registry: ComputerRegistry
  store: SettingsStore
  resolveApp?: (query: string) => AppRef | null
  /** the call's app pinned to a pid, the list cached until apps/changed */
  targets: TargetResolver
  landing(threadId: string): string
  rootOf(threadId: string): string
  now(): number
  log(line: string): void
  /** the thread's live row moved */
  touched(t: ThreadComputer): void
  /** the thread's journal (history.ts); without it nothing is journaled, as in every script and test that builds its own sessions */
  history?: ComputerHistory
  /** the service runs in the Windows VM (work/winvm): Windows' launch list with its command lines and script hosts, and no runnable file opened */
  vm?: boolean
  /** which computer this is, for a held call's row (`HeldVia`); absent, this host's own screen */
  via?: HeldVia
}

/** What a call's journal entry needs of how it went: runChecked and runApps fill it as they go, runComputerTool writes it. */
interface CallNote {
  /** the service's results, one per action, in the actions' order: `not-run` where none came */
  results?: StepResult[]
  /** the call's closing read, whether or not the model got it: the picture is of the window it names */
  observation?: Observation
  front?: FrontReport
  /** the person's app, for the front fact */
  person?: string | null
  menusLeftOpen?: string[]
  /** a request failed whole */
  error?: ComputerError
  /** the call threw: its end belongs to the first step with no answer, whatever ran before it */
  threw?: boolean
  /** the closing read failed after the steps answered: the service's own error, which the model is told too */
  unread?: ComputerError
  /** computer_apps: what the launch did */
  launched?: AppsOutcome
  /** why the tier gate refused a step, by the step's index: the journal words a Skip, a locked screen, a sleeping Mac as what they were */
  gate?: Record<number, string>
  /** the call was kept for the owner's press: nothing of it ran, and the journal says what was asked */
  held?: true
  /** the one-time code he gave the call's code card: held back from the answer and the journal, and no picture kept */
  code?: string
}

/** A finished call's journal entry and the window to picture, handed to the thread's queue (sessions.ts). */
export type JournalDone = (entry: HistoryEntry, target: PictureTarget | null) => void

/** Where a person turns a grant on, said once per install with the first refusal. */
export const PERMISSION_SWITCH: Readonly<Record<PermissionName, string>> = {
  accessibility: `turn on ${OS_APP_NAME} under System Settings → Privacy & Security → Accessibility`,
  screenRecording: `turn on ${OS_APP_NAME} under System Settings → Privacy & Security → Screen & System Audio Recording`
}
export const permissionPromptedSetting = (which: PermissionName): string => `computer.prompted.${which}`

const ABORT_WORDS: Record<string, string> = {
  stopped: hostErrorLine('stopped'),
  paused: hostErrorLine('cancelled', 'the thread was paused'),
  interrupt: hostErrorLine('cancelled', 'the turn was stopped'),
  ended: hostErrorLine('cancelled', 'the thread ended'),
  settled: hostErrorLine('cancelled', 'the turn ended'),
  unread: hostErrorLine('cancelled', UNREAD_WORDS),
  superseded: hostErrorLine('cancelled', 'a later computer call replaced it'),
  cancel: hostErrorLine('cancelled', 'computer_result cancelled it')
}

/** The line a call answers once its signal fired, or null while it runs on. */
export function abortedLine(signal: AbortSignal | undefined): string | null {
  if (!signal?.aborted) return null
  return (typeof signal.reason === 'string' && ABORT_WORDS[signal.reason]) || hostErrorLine('cancelled', 'the call was given up')
}

const issueWords = (error: z.ZodError): string => {
  const i = error.issues[0]
  return i ? `${i.path.length ? `${i.path.join('.')}: ` : ''}${i.message}` : 'refused'
}

const shotPolicy = (screenshot: boolean | undefined): 'always' | 'never' | 'auto' =>
  screenshot === true ? 'always' : screenshot === false ? 'never' : 'auto'

/** "Slow apps": how long a call waits before it asks an app that did not answer once more. */
export const SLOW_RETRY_MS = 1_000
/** A wait a Stop cuts short. */
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
const sendsInput = (a: ComputerAction): boolean => !NO_INPUT_ACTIONS.includes(a.action)
const classOf = (a: ComputerAction): ActionClass | null => COMPUTER_ACTIONS[a.action].class

export function lookupApp(t: ThreadComputer, query: string): AppState | undefined {
  const q = query.toLowerCase()
  return t.apps.get(t.aliases.get(q) ?? q)
}

type Args = Record<string, unknown> & {
  app?: string
  window?: string
  screenshot?: boolean
  action?: ComputerAction['action']
  actions?: ComputerAction[]
}

/** A known unselected tab, after exact window matches and before substring window matches. */
function knownTab(t: ThreadComputer, query: string | undefined, ref: string | undefined): { title: string; window: string } | null {
  if (!query || !ref) return null
  const known = lookupApp(t, query)
  const app = t.listedApps?.find((a) =>
    known ? a.pid === known.pid : [a.name, a.bundleId].some((s) => s?.toLowerCase() === query.toLowerCase())
  )
  const windows = app?.windows ?? []
  if (windows.some((w) => w.title === ref)) return null
  const tabs = windows.flatMap((w) => (w.tabs ?? []).map((tab) => ({ ...tab, window: w.title })))
  const exact = tabs.find((tab) => tab.title === ref)
  const match = exact ?? (windows.some((w) => w.title.includes(ref)) ? undefined : tabs.find((tab) => tab.title.includes(ref)))
  return match && !match.selected ? { title: match.title, window: match.window } : null
}

/** What every targeted request carries (protocol.ts TargetSchema). */
interface TargetBase {
  session: string
  app: AppRef
  window?: { id: number } | { title: string }
  launch: boolean
  epoch?: string
  axTimeoutMs?: number
}
type Targeted = <M extends ComputerMethod>(method: M, params: (target: TargetBase) => ComputerParams<M>) => Promise<ComputerResult<M>>

/**
 * Step 1 of a call, on its own (the Mac bridge's box side checks a call with
 * it before it crosses): a per-verb name becomes `computer_act` with its
 * action, `confirm` kept, and the tool's full schema parses the arguments.
 * Where text with no target goes is the service's to judge (§27.7).
 */
export function checkComputerCall(toolName: string, rawArgs: unknown): { ok: true; tool: ComputerToolName; args: Record<string, unknown> } | { ok: false; line: string } {
  const four = asFourTool(toolName, rawArgs)
  if (!four) return { ok: false, line: hostErrorLine('invalid_args', `no computer tool is called ${toolName}`) }
  const spec = COMPUTER_TOOLS.find((s) => s.name === four.tool)!
  const parsed = spec.input.safeParse(four.args)
  if (!parsed.success) return { ok: false, line: hostErrorLine('invalid_args', issueWords(parsed.error)) }
  const batch = four.tool === 'computer_batch' ? ((parsed.data as Args).actions as ComputerAction[] | undefined) : undefined
  if (batch?.some((a) => a.action === 'wait' && a.until)) return { ok: false, line: hostErrorLine('invalid_args', WAIT_UNTIL_IN_BATCH) }
  return { ok: true, tool: four.tool, args: parsed.data as Args }
}

export async function runComputerTool(
  host: RunHost,
  t: ThreadComputer,
  ctx: ComputerToolContext,
  toolName: string,
  rawArgs: unknown,
  signal: AbortSignal,
  journaled?: JournalDone
): Promise<ComputerToolOutcome> {
  // 1. normalize and check
  const checked = checkComputerCall(toolName, rawArgs)
  if (!checked.ok) return refusal(checked.line)
  const tool = checked.tool
  const args = checked.args as Args
  const known = args.app ? lookupApp(t, args.app) : undefined

  // the journal's start, with the steps as planned: their targets are read from the book now, before the call's
  // closing read replaces it. A call refused below is journaled too, as a start and its end at once.
  const note: CallNote = {}
  const words = { app: known?.name ?? args.app ?? '', ...(known ? { book: known.book } : {}) }
  let planned: PlannedStep[] = []
  let entry: HistoryEntry | null = null
  if (host.history) {
    try {
      planned = plannedSteps(tool, args, words)
      const plan = planWords(tool, planned)
      entry = host.history.begin(t.threadId, {
        app: words.app,
        window: args.window ?? known?.window?.title ?? null,
        steps: startSteps(planned),
        ...(plan ? { plan } : {}),
        ...(ctx.turn !== undefined ? { token: ctx.turn } : {}),
        // the texts the steps hold back: the journal takes them out of every string of the call it keeps
        masked: maskedTexts(tool, args, words)
      })
    } catch (e) {
      host.log(`computer history: the start of a call was not written: ${(e as Error).message}`)
    }
  }
  /** The entry's end, from the note and the outcome; nothing it does reaches the answer. */
  const settle = (out: ComputerToolOutcome | undefined): void => {
    if (!entry) return
    const obs = note.observation
    try {
      const after = args.app ? lookupApp(t, args.app) : undefined
      // an abort with no reason of its own (a harness that gave the call up, a dropped bridge) is not the model's cancel
      const abort = signal.aborted ? (typeof signal.reason === 'string' ? signal.reason : 'aborted') : undefined
      // the model reads the closing observation only when it is the answer's body, and looked at a picture only when one came with it
      const read = obs && out?.body === obs.text ? readSummary(obs.text, out.shots.length > 0) : null
      const app = obs?.app.name ?? after?.name ?? words.app
      void entry.end({
        app,
        window: obs?.window.title ?? after?.window?.title ?? args.window ?? null,
        steps: settledSteps({
          tool,
          args,
          ctx: { app, ...(after ? { book: after.book } : {}) },
          planned,
          ...(note.results ? { results: note.results } : {}),
          ...(obs?.waited ? { waited: obs.waited } : {}),
          ...(note.front ? { front: note.front } : {}),
          person: note.person ?? null,
          ...(note.menusLeftOpen ? { menusLeftOpen: note.menusLeftOpen } : {}),
          ...(!out || note.held || (out.isError && !note.error && (note.threw || !note.results?.some((r) => r.status !== 'not-run')))
            ? { refused: { ...(out?.refused ? { kind: out.refused } : {}), line: out?.body ?? '' } }
            : {}),
          ...(note.error ? { error: note.error } : {}),
          ...(note.threw ? { threw: true } : {}),
          ...(note.unread ? { unread: note.unread } : {}),
          ...(obs?.selectedTab !== undefined ? { selectedTab: obs.selectedTab } : {}),
          ...(abort ? { abort } : {}),
          ...(note.launched ? { launched: note.launched } : {}),
          ...(note.gate ? { gate: note.gate } : {})
        }),
        ...(read ? { read: read.words } : {}),
        ...(read?.more ? { text: obs!.text } : {}),
        ...(note.code ? { masked: [note.code] } : {})
      })
    } catch (e) {
      host.log(`computer history: the end of a call was not worded: ${(e as Error).message}`)
      // the call did end: its entry ends too, as what was asked, so no reader goes on showing it as running
      // (how it went is not known here: the first step says so, the rest read as not run, as for a refused call)
      void entry.end({
        app: words.app,
        window: args.window ?? null,
        steps: planned.map(({ asked, done: _done, said: _said, ...step }, k) => ({ ...step, ...asked, ...(k === 0 ? { state: 'failed' as const, reason: FAILED_WORDS } : { state: 'not-run' as const }) }))
      })
    }
    // a call that typed his code keeps no picture: the field shows it
    journaled?.(entry, obs && !note.code ? { session: t.serviceSession, pid: obs.app.pid, windowId: obs.window.id, width: obs.space.width, height: obs.space.height, epoch: obs.epoch } : null)
  }

  // 2. refusals before anything
  // The owner's press on a held call is his own decision: a Stop he gave the thread's turn, or a pause, does not refuse
  // it. The Stop itself stands for the thread's own calls: nothing here clears it.
  const meta = ctx.pressed ? null : host.registry.get(ctx.threadId)
  const stopped = t.stopped && !ctx.pressed
  const aborted = abortedLine(signal)
  const driving = aborted || stopped || ctx.pressed ? null : ownerDrivesLine(ctx.threadId)
  const unavailable = aborted || stopped || driving || meta?.status === 'paused' ? null : host.service.unavailableReason()
  const early = aborted
    ? refusal(aborted)
    : stopped
      ? refused('stopped')
      : driving
        ? refusal(driving)
        : meta?.status === 'paused'
          ? refused('paused')
          : unavailable
            ? refused('service_unavailable', unavailable)
            : null
  if (early) {
    settle(early)
    return early
  }

  const now = host.now()
  t.live = t.live ?? { since: now, lastCallAt: now, running: null, tier: null }
  // the words name the element from the thread's book: "Clicking Save in TextEdit"
  const activity = computerActivity(tool, args, (i) => known?.book.brief(i) ?? null, known?.name)?.text
  t.live.running = { tool, words: activity ?? 'Using the computer', startedAt: now }
  host.touched(t)
  let out: ComputerToolOutcome | undefined
  try {
    out = await runChecked(host, t, ctx, tool, args, signal, note)
    // his code is in the field the closing read printed: the answer says it nowhere, and carries no picture
    if (note.code) out = heldCode(out, note.code)
    if (t.pendingFront.length) {
      const late = t.pendingFront.splice(0)
      out = { ...out, steps: [...out.steps, ...late] }
    }
    return out
  } finally {
    if (t.live) {
      t.live.running = null
      t.live.held = null
      t.live.asking = null
      t.live.lastCallAt = host.now()
    }
    host.touched(t)
    settle(out)
  }
}

async function runChecked(
  host: RunHost,
  t: ThreadComputer,
  ctx: ComputerToolContext,
  tool: ComputerToolName,
  args: Args,
  signal: AbortSignal,
  note: CallNote
): Promise<ComputerToolOutcome> {
  const threadId = ctx.threadId
  // This computer turned off in the settings of the job the thread works for (work/scope.ts `mayUseScreen`).
  const off = host.vm ? null : await host.registry.mayUseScreen?.(threadId)
  if (off) return refusal(off)
  const app = (): AppState | undefined => (args.app ? lookupApp(t, args.app) : undefined)
  const steps = actionsOf(tool, args)
  const readFocus = app()?.book.focused ?? null

  // read first: an element, or text, needs a read of the app in this thread
  // (a drag into another app's window names its end in that app's read, asked for below)
  const named =
    tool === 'computer_observe' ? (args.element !== undefined ? [args.element as number] : []) : steps.map(ownHalf).flatMap(actionElements)
  for (const s of steps) {
    const to = dropApp(s)
    if (!ctx.pressed && to !== undefined && s.element !== undefined && !lookupApp(t, to)) return refused('no_observation', noObservationLine(s.element, to))
  }
  // (a call the owner pressed reads the window itself and finds its targets again, below: the thread's session may have closed since it was held)
  if (!ctx.pressed && named.length && !app()) return refused('no_observation', noObservationLine(named[0], args.app!))
  if (!ctx.pressed && steps.some((s) => s.action === 'type' || s.action === 'paste') && !app()) return refused('no_observation', noReadForTextLine(args.app!))
  // text with no target goes to the window the thread read: the service judges a named window by its live titles (§27.6)
  const blindText = steps.some((s) => (s.action === 'type' || s.action === 'paste') && s.element === undefined && s.named === undefined)
  // with no window read (it closed), the service has no id to hold text into a named window to: refused as before
  if (!ctx.pressed && args.window && blindText && !app()?.window) return refused('no_observation', noReadForTextLine(args.app!, args.window))

  // The acts of a thread that carries a job (a Work thread, or one of the job in a repo) are judged by the host, whatever
  // the model flagged (below, once the app is pinned): one the host reads as outward, or the model flagged, is kept for the
  // owner's press and asks no card. So the flag is no card here.
  const own = host.registry.get(threadId)
  const work = ctx.work === true || (!!own && fencedSession(own))
  // In a thread he asked for the job, an act that stays with him runs with no hold (shared/work/leaves.ts): a bridged
  // call takes its own host's word, a thread of this host the hold's. Read only when something would be held.
  const stays = (read: OutwardRead | null, kind: string | null): boolean =>
    computerActStays(read, kind) && (ctx.work === true ? ctx.asked === true : threadAsked(threadId))

  // an app no call may touch, or an item that is no page, file or folder: refused before the card
  if (tool === 'computer_apps') {
    const line =
      (typeof args.launch === 'string' ? refusedLaunch(args.launch, !!host.vm, work) : null) ?? (openOf(args).map((item) => refusedOpenItem(item, !!host.vm)).find((l) => l !== null) ?? null)
    if (line) return refusalOf(line)
    // a thread that carries a job opens no Forms page: only the msform tools reach Forms
    if (work && openOf(args).some(isFormsUrl)) return refusal(FORMS_OPEN_REFUSED)
    if (work && openOf(args).some(isMirrorUrl)) return refusalOf(hostErrorLine('refused_app', 'mirror'))
  }
  // in the Windows VM the Windows key is his: Win+R and Win+X are ways to a command line
  if (host.vm) {
    const line = refusedVmKey(steps)
    if (line) return refusalOf(line)
  }

  // 3. the card, the permission read now: safe and edits ask for every act, every mode for a flag or a password field
  // A call the owner pressed: his press is every card's answer.
  const permission = ctx.pressed ? 'safe' : (ctx.permission?.() ?? host.registry.get(threadId)?.permission ?? 'safe')
  const ask = ctx.pressed ? async (): Promise<boolean> => true : (ctx.approve ?? ((req: ApprovalRequest) => host.registry.requestApproval(threadId, req)))
  /** The row's held line while a wait of the call's own lasts; a line the gate set meanwhile is left alone. */
  const holding = async <T>(line: string, wait: () => Promise<T>): Promise<T> => {
    const live = t.live
    const mine = live !== null && !live.held
    if (mine) {
      live.held = line
      host.touched(t)
    }
    try {
      return await wait()
    } finally {
      if (mine && live!.held === line) {
        live!.held = null
        host.touched(t)
      }
    }
  }
  // a card is a hold: the row says so, and a bridged call held on it answers in time (pending.ts). A card of this
  // host's own thread is also the row's `asking`, its title as a question; a box thread's is the bridge's to say
  const approve = (req: ApprovalRequest): Promise<boolean> =>
    holding(LOCAL_CARD_WORDS, async () => {
      const live = ctx.approve ? null : t.live
      const line = live ? approvalLine('computer', req.input, req.title) : null
      if (live) {
        live.asking = line
        host.touched(t)
      }
      try {
        return await ask(req)
      } finally {
        if (live && live.asking === line) {
          live.asking = null
          host.touched(t)
        }
      }
    })
  const hostNeed = passwordTarget(steps, app()?.book)
  // a `type` with `code: true` asks him for a one-time code on a card, his entry its only OK (codeCard.ts)
  const coded = tool === 'computer_act' && args.code === true && !ctx.pressed
  if (coded) {
    if (!ctx.askCode && (ctx.approve || ctx.reader || !host.registry.requestCode)) return refusal(CODE_LINES.bridged)
    const field = typeof args.element === 'number' ? app()?.book.brief(args.element) : null
    if (!field) return refusal(CODE_LINES.noRead)
    if (hostNeed) return refusal(CODE_LINES.password(`[${field.index}] ${briefWords(field, field.index)}`))
  }
  let resolvedApp: { pid: number; bundleId: string | null; name: string } | undefined
  const titleCtx = (): TitleContext => {
    const a = app()
    const tab = knownTab(t, args.app, args.window)
    const listed = t.listedApps?.find((entry) => [entry.name, entry.bundleId].some((name) => name?.toLowerCase() === args.app?.toLowerCase()))
    return {
      appName: a?.name ?? listed?.name ?? args.app ?? 'an app',
      window: tab?.window ?? args.window ?? a?.window?.title ?? null,
      ...(tab ? { tab: tab.title } : {}),
      element: (i) => a?.book.brief(i) ?? null,
      elementIn: (query, i) => lookupApp(t, query)?.book.brief(i) ?? null,
      maskText: hostNeed !== null
    }
  }
  const gateCtx = (classes: ActionClass[]): TierGateContext => {
    const a = app()
    const targetApp = resolvedApp ?? (a ? { pid: a.pid, bundleId: a.bundleId, name: a.name } : undefined)
    const window = t.listedApps?.find((entry) => entry.pid === targetApp?.pid)?.windows?.find((w) => w.title === titleCtx().window)
    return {
      threadId,
      rootId: ctx.rootId ?? host.rootOf(threadId),
      permission,
      app: targetApp ?? { pid: 0, bundleId: null, name: args.app ?? '' },
      window: window ? { id: window.id, title: window.title } : a?.window ?? null,
      classes,
      serviceSession: t.serviceSession,
      ...(ctx.callId ? { callId: ctx.callId } : {}),
      ...(ctx.reader ? { reader: ctx.reader } : {})
    }
  }
  /** the model's flag as it gave it; an upload's asks nothing unless the act sends (policy.ts `askedFlag`), which the window says once it is read */
  const given = (tool !== 'computer_observe' ? (args.confirm as { kind: ConfirmNeed['kind']; what: string } | undefined) : undefined) ?? null
  let flag = askedFlag(given)
  const need = coded ? { ask: false, confirm: null } : needsApproval(tool, work ? ({ ...args, confirm: undefined } as typeof args) : args, permission, hostNeed)
  /** The card, where the call needs one: null to go on, else the answer of a call that was not allowed. */
  const askCard = async (): Promise<ComputerToolOutcome | null> => {
    if (!need.ask) return null
    // a step expected to take the session tier says so on the card, as information: the tier itself never waits
    const bundleId = app()?.bundleId ?? null
    const session = steps.some(
      // a step with an ax route tries it first (§24.1): the card claims the session tier only for one without
      (a) => sendsInput(a) && (dropApp(a) !== undefined || (host.verdicts.needsSession(bundleId, a) && !mayRunAtAx(a)) || (a.action === 'perform' && a.name === 'raise'))
    )
    // a step whose class needs the app in front says so; an Allow covers the hold (§26.6)
    const front =
      !session &&
      host.service.serves?.('front') === true &&
      steps.some((a) => sendsInput(a) && (host.verdicts.needsFront(bundleId, a) || needsKeyWindowFront(host, bundleId, a)))
    const words = titleCtx()
    // Away allows every card but a money act, read off the model's own flag: the card's confirm may be the host's `password`.
    // In a Work thread it also denies text into a password field (the flagged and the outward never reach this card).
    const awayDenies = awayVerdict({ what: 'computer', kind: work ? null : flag?.kind, password: hostNeed !== null }, work ? 'work' : 'code') === 'deny'
    const allowed = await approve({
      toolName: `mcp__app__${tool}`,
      input: computerApprovalInput(tool, args, words, need.confirm),
      title: computerApprovalTitle(tool, args, words, need.confirm, { session, front }),
      callId: ctx.callId,
      signal,
      ...(awayDenies ? { awayDenies: true as const } : {})
    })
    if (!allowed) {
      const stopped = abortedLine(signal)
      if (stopped) return refusal(stopped)
      if (awayDenies && host.registry.awayFor(threadId)) return work ? { ...refusal(AWAY_PASSWORD), refused: 'denied' } : refused('away')
      return refused('denied')
    }
    const after = abortedLine(signal)
    if (after) return refusal(after)
    return null
  }
  // A code thread's card comes here, before anything is asked of the service, as it always did.
  if (!work) {
    const notAllowed = await askCard()
    if (notAllowed) return notAllowed
  }

  const asked = new Set<PermissionName>()
  const askOnce = (which: PermissionName): void => {
    if (asked.has(which)) return
    asked.add(which)
    const key = permissionPromptedSetting(which)
    if (host.store.getSetting(key)) return
    host.store.setSetting(key, String(host.now()))
    void host.service.request('permissions.request', { which }).catch(() => undefined)
  }

  // 4. the connection and the session, a session the service forgot opened again once
  const open = async (): Promise<void> => {
    const conn = await host.service.connection()
    if (t.openedIn === conn.epoch) return
    await timed('session.open', { session: t.serviceSession })
    t.openedIn = conn.epoch
  }
  /** One service request, its round trip and any observation's wait on the call's tally. */
  async function timed<M extends ComputerMethod>(method: M, params: ComputerParams<M>): Promise<ComputerResult<M>> {
    const tally = ctx.timing
    if (!tally) return await host.service.request(method, params, { signal })
    const at = host.now()
    try {
      const result = await host.service.request(method, params, { signal })
      tally.addWaited(waitedIn(result))
      return result
    } finally {
      tally.addService(host.now() - at)
    }
  }
  async function send<M extends ComputerMethod>(method: M, params: ComputerParams<M>): Promise<ComputerResult<M>> {
    await open()
    try {
      return await timed(method, params)
    } catch (e) {
      if (!(e instanceof ComputerRpcError) || e.data?.kind !== 'unknown_session') throw e
      t.openedIn = null
      await open()
      return await timed(method, params)
    }
  }
  /** On the bridge, requests wait for a reader so nothing runs unread. */
  async function withReader<T>(request: () => Promise<T>): Promise<T> {
    const reader = ctx.reader
    if (!reader) return await request()
    if (!reader.present()) await holding(READER_WAIT_WORDS, () => reader.whenPresent(signal))
    return await reader.request(signal, request)
  }

  async function call<M extends ComputerMethod>(method: M, params: ComputerParams<M>): Promise<ComputerResult<M>> {
    return await withReader(() => send(method, params))
  }

  /** The window a drag ends in, read for a job's thread: a drop is judged where it lands, never where it starts. */
  const readLanding = async (step: number, app: Landing['app'], picture = false): Promise<Landing | null> => {
    const s = steps[step]!
    const obs = await call('state.get', {
      session: t.serviceSession, app: { pid: app.pid }, ...(s.to?.window ? { window: s.to.window } : {}), launch: false, tabs: 'background', mode: 'full', geometry: true,
      screenshot: picture ? 'always' : 'never', wait: COMPUTER_WAIT.observe
    })
    const st = [...t.apps.values()].find((a) => a.pid === app.pid)
    if (st) st.needsFull = true
    const screen = screenOfObservation(obs.text, { bundleId: app.bundleId, name: app.name })
    return screen && { step, app, obs, screen, ...dropRead(s, screen, step) }
  }

  const errCtx: ErrorContext = {
    app: args.app ?? (typeof args.launch === 'string' ? args.launch : undefined),
    window: args.window,
    ...(tool === 'computer_act' ? { action: steps[0] } : {}),
    ...(tool === 'computer_apps' && openOf(args).length ? { open: openOf(args) } : {}),
    // the VM's errors are a Windows PC's, whatever the box is (§29.5)
    ...(host.vm ? { platform: 'windows' as const } : {})
  }
  try {
    if (tool === 'computer_apps') {
      if (work && !ctx.pressed) {
        flag = askedFlag(given, typeof args.launch === 'string' && uploadSends({ app: { name: args.launch, bundleId: args.launch }, focused: null, elements: new Map() }) !== null)
        // Opening items into an app that the model flagged is kept as any flagged act is; an unflagged open asks its card as before.
        if (flag && !stays(null, flag.kind)) {
          const rerun = ctx.rerun
          const keep = keeperOf(ctx)
          if (!keep || !rerun) return refusal(HELD_UNAVAILABLE)
          const label = CONFIRM_KIND_INFO[flag.kind].label
          try {
            const line = keep({
              threadId,
              tool,
              args: { ...args },
              app: { name: typeof args.launch === 'string' ? args.launch : titleCtx().appName, bundleId: null },
              window: null,
              why: 'flag',
              label,
              title: computerHeldTitle(tool, args, titleCtx(), null, flag),
              read: null,
              mark: '',
              targets: [],
              picture: null,
              carryOut: () => rerun({ mark: '', targets: [] }),
              ...(host.via ? { via: host.via } : {})
            })
            note.held = true
            return { steps: [], shots: [], body: line, isError: false }
          } catch (e) {
            host.log(`a call could not be held in ${threadId}: ${(e as Error).message}`)
            return refusal(HELD_UNAVAILABLE)
          }
        }
        const notAllowed = await askCard()
        if (notAllowed) return notAllowed
      }
      const apps = await runApps(call, args, t, note, !!host.vm, work)
      return abortedLine(signal) ? refusal(abortedLine(signal)!) : apps
    }

    // 5. the target: the app pinned to a pid before any request, and checked
    const pin = await pinApp(host, args.app!, call, t.serviceSession, work)
    if ('line' in pin) return refusalOf(pin.line)
    resolvedApp = pin.app
    /** the person's app as the list cached before the act reads it, for the front line */
    const person = host.targets.activeName(pin.app.pid)
    note.person = person
    const offLimits = refusedTarget(pin.app, steps.some(sendsInput) ? 'act' : 'read', process.pid, work)
    if (offLimits) return refusalOf(offLimits)
    // §5.4: a drag that ends in another app's window acts there too, so that app is found and judged as the call's own
    const landings: Landing[] = []
    if (dragsAway(args)) {
      if (host.service.serves?.('drag-to') !== true) return refusal(DRAG_TO_UNSERVED)
      for (const [i, s] of steps.entries()) {
        const query = dropApp(s)
        if (query === undefined) continue
        const end = await pinApp(host, query, call, t.serviceSession, work)
        if ('line' in end) return refusalOf(end.line)
        const barred = refusedTarget(end.app, 'act', process.pid, work)
        if (barred) return refusalOf(barred)
        const title = dropWindow(s)
        const used = lookupApp(t, query)?.window
        const window = title !== undefined ? { title } : used ? { id: used.id } : undefined
        steps[i] = { ...s, to: { pid: end.app.pid, ...(window ? { window } : {}) } }
        if (work) {
          const landing = await readLanding(i, end.app)
          if (!landing) return refusal(HELD_UNREAD)
          if (formsPageHost(landing.screen)) return refusal(FORMS_STEP_REFUSED)
          if (mirrorPage(landing.screen)) return refusalOf(hostErrorLine('refused_app', 'mirror'))
          landings.push(landing)
        }
      }
    }
    if (coded) {
      const asked = await askCodeCard(host, t, ctx, args, pin.app.pid, signal, holding)
      if ('line' in asked) return refusal(asked.line)
      const { code: _code, ...step } = steps[0] as ComputerAction & StepMarks
      steps[0] = { ...step, element: asked.element, text: asked.code, secret: true } as ComputerAction
      delete args.code
      Object.assign(args, { element: asked.element, text: asked.code, secret: true, screenshot: false })
      note.code = asked.code
      if (asked.read) {
        remember(t, args.app!, asked.read)
        lookupApp(t, args.app!)!.needsFull = true
      }
    }
    /**
     * The one window a call made again after a restart was verified to mean (below): every read and every step of the
     * call goes to it by its id, never by its title again.
     */
    let pinned: { id: number } | null = null
    /** the window as his press found it, before its steps ran: what a confirm the steps open is judged against */
    let pressedOn: Screen | null = null
    if (work && tool !== 'computer_observe') {
      const identity = { bundleId: pin.app.bundleId, name: pin.app.name }
      /** The window as it is now, whole and with frames. The model never sees this read, so the app's next read is full: no diff is taken against it. */
      /** Why the last fresh read failed, in the service's words, for the refusal to name. */
      let unreadWhy: string | null = null
      /**
       * A read that fails is made once more, a moment later: in the Discord job of 2026-12 a Work thread's own read of
       * the window answered while 25 of the host's reads for its clicks failed. A bound window that is gone falls back
       * to the app's main window, as `targeted` does; a window pinned or named stays as it is.
       */
      const fresh = async (picture: boolean): Promise<Observation | null> => {
        const st = app()
        let window = pinned ?? (args.window ? { title: args.window } : st?.window ? { id: st.window.id } : undefined)
        for (let attempt = 1; ; attempt++) {
          try {
            const obs = await call('state.get', {
              session: t.serviceSession,
              app: { pid: pin.app.pid },
              ...(window ? { window } : {}),
              launch: false,
              tabs: 'background',
              mode: 'full',
              geometry: true,
              screenshot: picture ? 'always' : 'never',
              wait: COMPUTER_WAIT.observe
            })
            const now = app()
            if (now) now.needsFull = true
            unreadWhy = null
            return obs
          } catch (error) {
            if (error instanceof ComputerRpcError && error.data?.kind === 'browser_refused') throw error
            unreadWhy = (error as Error).message
            host.log(`the hold's read of ${args.app} failed in ${threadId} (try ${attempt}): ${error instanceof ComputerRpcError ? `${error.data?.kind ?? error.code} ` : ''}${unreadWhy}`)
            if (attempt === FRESH_READ_TRIES || signal?.aborted) return null
            if (error instanceof ComputerRpcError && error.data?.kind === 'window_not_found' && !pinned && !args.window) window = undefined
            await new Promise((r) => setTimeout(r, FRESH_READ_RETRY_MS))
          }
        }
      }
      /**
       * The screen with every field the read printed cut read again whole (`state.get` with `element`, §4.4), so the
       * hold binds what would go and not its first 160 characters; null when one cannot be read whole. `targets`: the
       * words beside a control that binds them (outward.ts `HeldNear`), which are no words while they are cut.
       */
      const wholeFields = async (screen: Screen, epoch: string | undefined, targets: readonly HeldTarget[] = []): Promise<Screen | null> => {
        const cut = cutFields(screen, targets)
        if (!cut.length) return screen
        if (!epoch || cut.length - cutFields(screen).length > BESIDE_CUT_MAX) return null
        const st = app()
        const window = pinned ?? (args.window ? { title: args.window } : st?.window ? { id: st.window.id } : undefined)
        const values = new Map<number, string>()
        for (const element of cut) {
          try {
            const obs = await call('state.get', { session: t.serviceSession, app: { pid: pin.app.pid }, ...(window ? { window } : {}), launch: false, tabs: 'background', element, epoch, geometry: false, screenshot: 'never', wait: COMPUTER_WAIT.observe })
            const value = screenOfObservation(obs.text, identity)?.elements.get(element)?.value
            if (value === undefined || isCutValue(value)) return null
            values.set(element, value)
          } catch {
            return null
          }
        }
        return withValues(screen, values)
      }
      if (ctx.pressed) {
        // The owner pressed: the call runs as it was held, once the window still holds what he was shown. The targets are
        // found again by what they are, since the service may have numbered the window anew since. A click with no
        // target must find the pointer, wherever the thread's calls have put it since, still on what he was shown.
        if (ctx.pressed.rebuilt) {
          // A browser's tabs: another tab of the one window bearing that title may show the same screen (the same form,
          // the same values, the same controls) in another session, and no browser or service keeps a tab's identity
          // across a restart. So the step is out of date, and the thread stages it again on the tab it reads.
          // (nor is a drag's other window known by its title, §5.4)
          if (isBrowserApp(identity) || landings.length) return { ...refusal(HELD_STALE), stale: true }
          // After a restart only its title says which window he was shown. The service takes a title loosely (a part
          // of one, the first of several), so the host asks first: exactly one window of the app bears exactly this
          // title, or the step is out of date.
          const windows = (await call('apps.list', { windows: true })).apps.find((e) => e.pid === pin.app.pid)?.windows ?? []
          const twins = args.window ? windows.filter((w) => w.title === args.window) : []
          if (twins.length !== 1) return { ...refusal(HELD_STALE), stale: true }
          pinned = { id: twins[0]!.id }
        } else if (ctx.pressed.windowId !== undefined) pinned = { id: ctx.pressed.windowId }
        const obs = await fresh(false)
        const read = obs ? screenOfObservation(obs.text, identity) : null
        // A field that cannot be read whole cannot be checked against what he was shown: stale, nothing sent.
        const screen = read ? await wholeFields(read, obs?.epoch, ctx.pressed.targets) : null
        // A page that has become a Forms page since he was shown it is no place to press
        if (formsPageHost(read)) return refusal(FORMS_STEP_REFUSED)
        if (mirrorPage(read)) return refusalOf(hostErrorLine('refused_app', 'mirror'))
        const staged = !screen ? null : landings.length ? restageDrop(steps[0]!, ctx.pressed, screen, landings[0]!.screen) : restage(steps, ctx.pressed.targets, ctx.pressed.mark, screen, t.pointer ?? null)
        if (!obs || !staged) return { ...refusal(HELD_STALE), stale: true }
        // (a dialog that opens after a drop is the other window's)
        pressedOn = landings.length ? null : screen
        remember(t, args.app!, obs)
        lookupApp(t, args.app!)!.needsFull = true
        steps.splice(0, steps.length, ...staged)
        t.pointer = pointerAfter(staged, t.pointer ?? null)
      } else {
        const acting = steps.some(sendsInput)
        const pointer = t.pointer ?? null
        // A click with no target where nobody knows the pointer is cannot be judged, nor kept for a press: refused.
        if (clicksBlind(steps, pointer)) return refusal(HELD_UNPLACED)
        const st = app()
        let screen: Screen | null = st && st.book.size > 0 ? screenOfBook(st.book, identity) : null
        // A step that lands by position needs the window's frames; a key goes to wherever the focus is now, which the
        // book knows only as of the thread's last read; and an app this thread never read has no book at all.
        // And a step that names an element the book lacks (one the host's own reads numbered and the model never saw)
        // is judged from a fresh read too: nothing acts on a control the host has not read.
        const own = steps.map(ownHalf)
        const unread = !!screen && own.some((s) => actionElements(s).some((i) => !screen!.elements.has(i)))
        // Explorer and Task Manager own the boxes that run what is typed: their window's title is read now, never the book's
        const runBoxApp = RUN_BOX_EXES.includes(identity.bundleId?.toLowerCase() ?? '')
        // A browser's page is read now, never the book's: its address says whether the tab is on Forms now
        if (acting && (!screen || unread || runBoxApp || isBrowserApp(identity) || needsFreshRead(own, pointer, identity))) {
          const obs = await fresh(false)
          const now = obs ? screenOfObservation(obs.text, identity) : null
          // Never judged against a stale book or an empty screen: a read that failed holds nothing back, so nothing runs.
          if (!now) return refusal(unreadWhy ? `${HELD_UNREAD} The read failed: ${unreadWhy}` : HELD_UNREAD)
          screen = now
        }
        // Forms is reached only through the msform tools: no step of a thread that carries a job on its pages, held or run
        if (acting && formsPageHost(screen)) return refusal(FORMS_STEP_REFUSED)
        if (acting && mirrorPage(screen)) return refusalOf(hostErrorLine('refused_app', 'mirror'))
        // A key or text to an element by a name the window does not hold once, as the service picks it: nobody can say where it goes.
        if (acting && screen && namedKeysUnplaced(steps, screen)) return refusal(HELD_UNPLACED)
        // a fresh read carries its window's title, which tells the Run box and Task Manager's "Create new task" from the rest of their apps (consoleRead)
        // his code going into the field he was shown is his own act: nothing of it is held, and no copy of it kept
        // What is dragged from another app and dropped here is judged as a drop here, before the move that brings it
        if (t.pressedIn && t.pressedIn.pid !== pin.app.pid && host.now() - t.pressedIn.at < CARRY_KEPT_MS && steps.some((s) => s.action === 'mouse_move')) {
          const now = await fresh(false)
          const here = now ? screenOfObservation(now.text, identity) : null
          if (!here) return refusal(HELD_UNREAD)
          if (steps.some((s, i) => s.action === 'mouse_move' && ((r) => r && !stays(r, null))(dropRead(s, here, i).read))) return refusal(CARRY_HELD)
        }
        const read = acting && !coded ? (readOutward(own, screen, pointer) ?? landings.find((l) => l.read)?.read ?? null) : null
        flag = askedFlag(given, landings.length ? landings.some((l) => l.sends) : !!screen && uploadSends(screen) !== null)
        if ((read || flag) && !stays(read, flag?.kind ?? null)) {
          // Kept for the owner's press: nothing of the call runs.
          // A drop is shown and bound by the window it lands in; what is dragged, by its own element (`restageDrop`).
          if (landings.length && (tool !== 'computer_act' || steps[0]!.start_element === undefined)) return refusal(DRAG_TO_ALONE)
          const rerun = ctx.rerun
          // A thread of another host (a box thread on this Mac) keeps its acts in its own host's Outbox; one whose host
          // cannot, or with no hold set here, has nothing to keep it: refused before anything more is read.
          const keep = keeperOf(ctx)
          if (!keep || !rerun) return refusal(HELD_UNAVAILABLE)
          // He is shown the window as it is now.
          const landing = landings.length ? await readLanding(0, landings[0]!.app, true) : null
          if (landings.length && !landing) return refusal(HELD_UNREAD)
          const shownApp = landing?.app ?? identity
          const obs = landing?.obs ?? (await fresh(true))
          const now = landing?.screen ?? (obs ? screenOfObservation(obs.text, identity) : null) ?? screen ?? { app: identity, focused: null, elements: new Map() }
          // A long field is bound whole: one that cannot be read so is no binding at all.
          // (the numbers it holds are the read's own: the window's just now, else the one the call was judged on)
          // (a drop leaves the window's own fields where they are: their text as read is enough)
          const label = read?.label ?? CONFIRM_KIND_INFO[flag!.kind].label
          const nears = (at: Screen): HeldTarget[] | null => heldTargets(steps, at, pointer, label)
          const shown = landing ? now : await wholeFields(now, obs?.epoch ?? app()?.epoch, nears(now) ?? [])
          if (!shown) return refusal(HELD_PARTIAL)
          // Every step's target is kept by what it is, so the press runs on what he was shown or not at all.
          const targets = landing ? dropTargets(steps[0]!, screen, shown, label) : nears(shown) ?? (screen ? nears(screen) : null)
          if (!targets) return refusal(HELD_UNPLACED)
          let picture: HeldComputerCall['picture'] = null
          if (obs) picture = await keptPicture(host, t, obs)
          const gaveUp = abortedLine(signal)
          if (gaveUp) return refusal(gaveUp)
          const mark = screenMark(shown)
          let line: string
          try {
            line = keep({
              threadId,
              tool,
              args: { ...args },
              app: { name: shownApp.name, bundleId: shownApp.bundleId },
              // The title the window really bears, as read now: a call may name it by `#id` or by a part of its title,
              // which say nothing after a restart.
              window: obs?.window.title ?? titleCtx().window,
              ...(obs && !landing ? { windowId: obs.window.id } : {}),
              why: read ? 'screen' : 'flag',
              label,
              title: computerHeldTitle(tool, args, landing ? { ...titleCtx(), appName: shownApp.name, window: obs?.window.title ?? null } : titleCtx(), read?.label ?? null, flag),
              read,
              mark,
              targets,
              picture,
              // (the Outbox calls this once per press it claimed: store.ts `claim`)
              carryOut: () => rerun({ mark, targets, ...(read ? { confirm: read.label } : {}) }),
              ...(host.via ? { via: host.via } : {})
            })
          } catch (e) {
            host.log(`a call could not be held in ${threadId}: ${(e as Error).message}`)
            return refusal(HELD_UNAVAILABLE)
          }
          note.held = true
          return { steps: [], shots: [], body: line, isError: false }
        }
        const notAllowed = await askCard()
        if (notAllowed) return notAllowed
        // Where this call leaves the pointer: a later press with no target of its own lands there.
        t.pointer = pointerAfter(own, pointer)
      }
    }
    const a = app()
    const bound = !args.window && a?.window ? { id: a.window.id } : undefined
    // text with no target in a call that names no window is pinned to the window the thread read, by id; a named
    // window goes as given, with the id the thread read for the service to hold the text to (§27.6)
    const readOne = !args.window && blindText && a?.window ? { id: a.window.id } : undefined
    const textWindowId = args.window && blindText && a?.window ? a.window.id : undefined
    /** a window a step opened: the call's later requests act there (§27.5) */
    let followed: { id: number } | null = null
    /** the window the thread had bound before the call followed one */
    const original = a?.window ? { ...a.window } : null
    const expectFocus = steps.length ? a?.book.focused ?? undefined : undefined
    const epoch = a?.epoch ?? steps.map((s) => (dropApp(s) !== undefined ? lookupApp(t, dropApp(s)!)?.epoch : undefined)).find((e) => e !== undefined)
    const namesElement = named.length > 0 || steps.some((s) => actionElements(s).length > 0)
    const windowOf = (useBound: boolean): TargetBase['window'] =>
      followed ?? readOne ?? pinned ?? (args.window ? { title: args.window } : bound && useBound ? bound : undefined)
    const target = (useBound = true): TargetBase => {
      const window = windowOf(useBound)
      return {
        session: t.serviceSession,
        app: { pid: pin.app.pid },
        ...(window ? { window } : {}),
        launch: false,
        ...((namesElement || expectFocus !== undefined) && epoch ? { epoch } : {}),
        // "Slow apps": an app seen slow waits longer from its first question, where the service speaks it
        ...(host.service.serves?.('ax-timeout') === true && host.verdicts.isSlow(pin.app.bundleId) ? { axTimeoutMs: AX_WALK.slowTimeoutMs } : {})
      }
    }
    /**
     * "Slow apps": the service's own `timeout` ran nothing of the request, so the app is marked slow and asked once
     * more after a pause, with the longer wait.
     */
    const slowly = async <T>(send: () => Promise<T>): Promise<T> => {
      try {
        return await send()
      } catch (e) {
        if (!appTimedOut(e) || signal.aborted) throw e
        host.verdicts.markSlow(pin.app.bundleId, pin.app.name)
        await pause(SLOW_RETRY_MS, signal)
        if (signal.aborted) throw e
        return await send()
      }
    }
    /**
     * A followed window that closed falls back to the call's own window, once (§27.5); a bound window that closed
     * falls back to the app's main window, once.
     */
    const targeted: Targeted = async (method, params) => {
      try {
        return await slowly(() => call(method, params(target())))
      } catch (e) {
        const gone = e instanceof ComputerRpcError && e.data?.kind === 'window_not_found'
        if (gone && followed) {
          followed = null
          const st = app()
          if (st) st.window = original
          return await targeted(method, params)
        }
        if (!(gone && bound && !readOne)) throw e
        if (a) a.window = null
        return await call(method, params(target(false)))
      }
    }

    const shots: LandedShot[] = []
    const notes: string[] = []
    // a launch on the way to the target may have brought the app forward: the journal's fact, as the model's line
    if (pin.front) note.front = pin.front
    const pinFront = pin.front ? frontLine(pin.app.name, pin.front, person) : null
    if (pinFront) notes.push(pinFront)
    const land = async (shot: NonNullable<Observation['shot']>, label: string, where: LandedShot['where']): Promise<void> => {
      const dir = host.landing(threadId)
      t.nextShot ??= await nextShotNumber(dir)
      const landed = await landShot(shot, dir, t.nextShot, label, where)
      t.nextShot = landed.n + 1
      const { n: _n, ...rest } = landed
      shots.push(rest)
    }
    const noteMissing = (error: ComputerError | undefined): void => {
      if (error?.kind !== 'permission_missing' || !error.which) return
      if (!asked.has(error.which)) notes.push(`${error.which === 'screenRecording' ? 'Screen Recording' : 'Accessibility'} is off: ${PERMISSION_SWITCH[error.which]}`)
      askOnce(error.which)
    }
    /** The app a read is of, as the call named it: a call that ends with a drag into another app's window reads that window. */
    const readOf = (obs: Observation): string => {
      const to = obs.app.pid === pin.app.pid ? undefined : steps.find((s) => s.to?.pid === obs.app.pid)
      return (to && dropApp(to)) ?? args.app!
    }
    /** The model will not see the observation just taken: that app's next read is full. */
    const discarded = (obs?: Observation): void => {
      const query = obs ? readOf(obs) : args.app!
      const st = lookupApp(t, query)
      if (!st) return
      st.needsFull = true
      if (query === args.app) st.book.focused = readFocus
    }
    const take = async (obs: Observation | undefined): Promise<void> => {
      if (!obs) return
      note.observation = obs
      remember(t, readOf(obs), obs)
      noteMissing(obs.shotError)
      if (obs.shot) await land(obs.shot, 'observation', 'observation')
    }

    // 6. the call
    if (tool === 'computer_observe') {
      const full = args.full === true || a?.needsFull === true
      const obs = await targeted('state.get', (tg) => ({
        ...tg,
        tabs: 'background',
        mode: full ? 'full' : 'auto',
        ...(args.element !== undefined ? { element: args.element as number } : {}),
        screenshot: shotPolicy(args.screenshot),
        ...(typeof args.menus === 'boolean' ? { menus: args.menus } : {}),
        wait: COMPUTER_WAIT.observe
      }))
      await take(obs)
      const stopped = abortedLine(signal)
      if (stopped) {
        discarded()
        return refusal(stopped)
      }
      const out = outcomeOf([], { steps: [], observation: obs }, shots, undefined, errCtx)
      return { ...out, steps: [...out.steps, ...notes] }
    }

    // §7.1: a wait for a thing. It sends nothing, so it runs outside the reader gate under its own held line, and a
    // bridged call answers held at 20 s as any hold does; the read after it waits for a reader as every read does.
    const waitFor = tool === 'computer_act' && steps[0]?.action === 'wait' && steps[0].until ? steps[0] : null
    if (waitFor) {
      if (host.service.serves?.('wait-until') !== true) return refusal(WAIT_UNTIL_UNSERVED)
      const r = await holding(waitingUntilLine(waitFor), () =>
        slowly(() =>
          send('action.run', { ...target(), action: wireAction(waitFor), tiers: ['ax'], tabs: 'background', wait: waitActionWait(waitFor.duration!), observe: { mode: 'none' } })
        )
      )
      const step = r.step
      note.results = [step]
      if (step.status === 'ok' && step.opened) {
        // a window that opened is where the read goes, and the thread binds it (§27.5)
        followed = { id: step.opened.id }
        const st = app()
        if (st) st.window = { id: step.opened.id, title: step.opened.title }
      }
      let observation: Observation | undefined
      let observationError: ComputerError | undefined
      if (step.status === 'ok' && !signal.aborted) {
        try {
          observation = await targeted('state.get', (tg) => ({
            ...tg,
            tabs: 'background',
            mode: app()?.needsFull ? 'full' : 'auto',
            screenshot: shotPolicy(args.screenshot),
            wait: COMPUTER_WAIT.observe
          }))
        } catch (e) {
          if (!(e instanceof ComputerRpcError) || !e.data) throw e
          observationError = e.data
          note.unread = e.data
        }
      }
      await take(observation)
      const stopped = abortedLine(signal)
      if (stopped) {
        if (observation) discarded()
        return refusal(stopped)
      }
      const out = outcomeOf([waitFor], { steps: [step], observation, observationError }, shots, undefined, errCtx, person)
      return { ...out, steps: [...out.steps, ...notes] }
    }

    const single = tool === 'computer_act'
    const actions: ComputerAction[] = steps
    /** An observation the model will not see: the book takes it, and that app's next read is full. */
    const drop = (obs: Observation): void => {
      const focused = lookupApp(t, readOf(obs))?.book.focused ?? null
      remember(t, readOf(obs), obs)
      const st = lookupApp(t, readOf(obs))!
      st.book.focused = focused
      st.needsFull = true
    }
    const actsWith = (callKey: string) => runActions(host, {
      threadId,
      session: t.serviceSession,
      args,
      actions,
      expectFocus,
      ...(textWindowId !== undefined ? { textWindowId } : {}),
      single,
      signal,
      targeted,
      follow: (opened) => {
        // every target the call holds moves to the window the step opened, and the thread binds it (§27.5)
        followed = { id: opened.id }
        const st = app()
        if (st) st.window = { id: opened.id, title: opened.title }
      },
      call,
      appOf: app,
      readsFull: (last) => (last.to && dropApp(last) !== undefined ? (lookupApp(t, dropApp(last)!)?.needsFull ?? true) : app()?.needsFull === true),
      drop,
      gateCtx,
      wordsOf: (a) => actionWords(a, titleCtx()),
      callKey,
      slow: () => host.verdicts.markSlow(pin.app.bundleId, pin.app.name),
      // what the service has confirmed is the journal's whatever comes after: a later request of the batch that
      // fails leaves these steps as they ran, and a step the gate refused keeps the gate's reason
      onSteps: (steps, gate, did) => {
        note.results = steps
        if (gate) note.gate = gate
        // (with a launch's own report, if the app came forward on the way to its target)
        if (did?.front) note.front = mergeFront(pin.front, did.front)
        if (did?.menusLeftOpen) note.menusLeftOpen = did.menusLeftOpen
      }
    })
    /** the field his card named, as the book had it before the step */
    const cardField = note.code && typeof actions[0]?.element === 'number' ? app()?.book.brief(actions[0].element) ?? null : null
    let result = await actsWith(`${threadId}:${++callSeq}`)
    // His code is not lost to one focus refusal (§17.6): nothing was sent, and the closing read calls focused the very
    // field he was asked for (its number, role and name), so the step runs once more with the code this call holds,
    // under the service's own focus check, and no second card. The code is never kept past the call.
    const refused = result.steps[0]
    if (cardField && single && refused?.status === 'failed' && isFocusRefusal(refused.error) && result.observation && focusedField(result.observation.text, cardField) && !abortedLine(signal)) {
      drop(result.observation)
      result = await actsWith(`${threadId}:${++callSeq}`)
    }
    if (result.observationError) note.unread = result.observationError
    for (const s of result.steps) {
      if (s.status !== 'ok') continue
      if (s.action === 'left_mouse_down') t.pressedIn = { pid: pin.app.pid, at: host.now() }
      else if (s.action === 'left_mouse_up') t.pressedIn = null
      else if (s.action === 'mouse_move' && t.pressedIn) t.pressedIn.at = host.now()
    }
    for (const s of result.steps) if (s.status === 'failed') noteMissing(s.error)
    for (const [i, s] of result.steps.entries()) if (s.status === 'ok' && s.shot) await land(s.shot, `step ${i + 1}`, i + 1)
    await take(result.observation)
    // after the closing read, so a full read that leaves them out keeps them: a named step's element (§27.9), and the
    // password field a refusal named, so the resend by element asks the password card (§27.7a)
    const book = app()?.book
    if (book)
      for (const s of result.steps) {
        if (s.status === 'ok' && s.resolved !== undefined && s.element?.index === s.resolved) book.learn(s.element)
        if (s.status === 'failed' && s.error.kind === 'focus_moved' && s.error.reason === 'secure' && s.error.focused) book.learn(s.error.focused)
      }
    // the window the thread used closed, or the app quit (§22.6): its next call targets the app's main window
    if (result.observationError?.kind === 'window_not_found') {
      const st = app()
      if (st) st.window = null
    }
    const lastTier = [...result.steps].reverse().find((s) => s.status === 'ok' && s.tier !== null)
    if (t.live && lastTier?.status === 'ok') t.live.tier = lastTier.tier
    const out = outcomeOf(actions, result, shots, result.hostLines, errCtx, person)
    if (result.requestLine) return { ...out, body: result.requestLine, isError: true }
    const stoppedLine = abortedLine(signal)
    if (stoppedLine && result.observation) discarded(result.observation)
    if (!stoppedLine && pressedOn && ctx.pressed?.confirm && result.steps.every((s) => s.status === 'ok')) {
      const confirmed = await confirmOpened(host, t, ctx, args, pressedOn, ctx.pressed.confirm, { pid: pin.app.pid, identity: { bundleId: pin.app.bundleId, name: pin.app.name } }, windowOf(true), followed !== null, call, signal)
      if (confirmed) return { ...out, steps: [...out.steps, ...notes, ...confirmed.steps], shots: [...out.shots, ...confirmed.shots], ...(confirmed.body ? { body: confirmed.body } : {}), isError: out.isError || confirmed.isError, ...(confirmed.left ? { left: confirmed.left } : {}) }
    }
    return { ...out, steps: [...out.steps, ...notes], ...(stoppedLine ? { body: stoppedLine, isError: true } : {}) }
  } catch (e) {
    note.threw = true
    const stoppedLine = abortedLine(signal)
    if (stoppedLine) return refusal(stoppedLine)
    if (e instanceof ComputerHostError) return { ...refusal(e.message), refused: e.kind }
    if (e instanceof ComputerRpcError) {
      // the line says where the switch is; the system asks once per install
      if (e.data?.kind === 'permission_missing' && e.data.which) askOnce(e.data.which)
      // the service caught an app no call may touch (a path to TempCode.app): the host's own words for it
      if (e.data?.kind === 'open_refused' && e.data.reason === 'app') return refused('refused_app', 'tempcode')
      if (e.data) note.error = e.data
      if (e.data?.kind === 'browser_refused') return refusal(e.data.message)
      return refusal(e.data ? errorLine(e.data, errCtx) : e.message)
    }
    host.log(`computer call failed in ${threadId}: ${(e as Error).stack ?? e}`)
    return refusal(`the computer call failed: ${(e as Error).message}`)
  }
}

/** The window as he is shown it on the card; null when none was taken or it could not be kept. */
async function keptPicture(host: RunHost, t: ThreadComputer, obs: Observation): Promise<HeldComputerCall['picture']> {
  if (!obs.shot) return null
  try {
    const dir = host.landing(t.threadId)
    t.nextShot ??= await nextShotNumber(dir)
    const landed = await landShot(obs.shot, dir, t.nextShot, 'held', 'observation')
    t.nextShot = landed.n + 1
    return { path: landed.path, mimeType: landed.mimeType, width: landed.width, height: landed.height }
  } catch (e) {
    host.log(`a held call's picture was not kept in ${t.threadId}: ${(e as Error).message}`)
    return null
  }
}

/** A question a press opened that was left open for him to press: why, for its thread and for his own item in the Outbox. */
const leftOpen = (said: string, why: string): ComputerToolOutcome => ({
  steps: [`The question it opened was left open, its ${said} unpressed: it ${why}. The owner is told to press it in the window.`],
  shots: [],
  body: '',
  isError: false,
  left: `The question it opened ${why}. Press it yourself in the window.`
})

/**
 * His press on a held act whose steps opened a dialog asking the same ("Remove Dana?" after Remove): the dialog's one
 * confirm is pressed as part of the act, as its own pressed call, bound to the window as it was just read, so it
 * runs as any press does or not at all. A question that names something his card did not say (outward.ts `asksOther`) is
 * left unpressed and waits as an item of its own, with its words. Null when the steps opened no such dialog.
 */
async function confirmOpened(
  host: RunHost,
  t: ThreadComputer,
  ctx: ComputerToolContext,
  args: Args,
  before: Screen,
  label: string,
  app: { pid: number; identity: Screen['app'] },
  window: TargetBase['window'],
  followed: boolean,
  call: <M extends ComputerMethod>(m: M, p: ComputerParams<M>) => Promise<ComputerResult<M>>,
  signal: AbortSignal
): Promise<ComputerToolOutcome | null> {
  let obs: Observation
  try {
    obs = await call('state.get', { session: t.serviceSession, app: { pid: app.pid }, ...(window ? { window } : {}), launch: false, tabs: 'background', mode: 'full', geometry: true, screenshot: 'never', wait: COMPUTER_WAIT.observe })
  } catch {
    return null
  }
  const now = screenOfObservation(obs.text, app.identity)
  const index = now ? confirmOf(before, now, label) : null
  if (!now || index === null) return null
  const said = `${now.elements.get(index)!.role} ${JSON.stringify(now.elements.get(index)!.name ?? '')}`
  const step: ComputerAction = { action: 'left_click', element: index }
  const other = asksOther(before, now, index, label, ctx.pressed!.targets)
  const targets = heldTargets([step], now, null, other === null ? '' : label)
  // A field or a word of the question the read printed cut cannot be bound whole here, nor one of two alike: he presses it himself.
  if (targets && (cutFields(now, targets).length || (targets.some((x) => x.near) && cutBeside(now, index)))) return leftOpen(said, 'is too long to be read whole')
  if (!targets || targets.some((x) => x.near && x.near.count !== 1)) return leftOpen(said, 'could not be told from what stands beside it')
  remember(t, args.app!, obs)
  lookupApp(t, args.app!)!.needsFull = true
  // the window the steps followed is the thread's bound one now: named by no title, the call goes to it
  const confirmArgs = { app: args.app, ...(args.window && !followed ? { window: args.window } : {}), action: 'left_click', element: index }
  if (other !== null) {
    const left = { steps: [`The question it opened was left unpressed. It asks for something the card did not say: ${JSON.stringify(other.slice(0, 300))}`], shots: [], isError: false }
    const [keep, rerun] = [keeperOf(ctx), ctx.rerun]
    if (!keep || !rerun) return { ...left, body: '' }
    const shown = await call('state.get', { session: t.serviceSession, app: { pid: app.pid }, ...(window ? { window } : {}), launch: false, tabs: 'background', mode: 'full', geometry: true, screenshot: 'always', wait: COMPUTER_WAIT.observe }).catch(() => obs)
    const mark = screenMark(now)
    const line = keep({
      threadId: t.threadId,
      tool: 'computer_act',
      args: confirmArgs,
      app: { name: app.identity.name, bundleId: app.identity.bundleId },
      window: obs.window.title,
      windowId: obs.window.id,
      why: 'screen',
      label,
      title: `${label}: ${other}`.slice(0, 200),
      read: { step: 0, why: 'control', label, on: `${said} in the question ${JSON.stringify(other.slice(0, 200))}`, grantable: false },
      mark,
      targets,
      picture: await keptPicture(host, t, shown),
      anew: true,
      carryOut: () => rerun({ mark, targets, confirm: label }, confirmArgs),
      ...(host.via ? { via: host.via } : {})
    })
    return { ...left, body: line }
  }
  const out = await runComputerTool(host, t, { ...ctx, pressed: { mark: screenMark(now), targets } }, 'computer_act', confirmArgs, signal)
  if ((out as { stale?: true }).stale) return leftOpen(said, 'changed before it was pressed')
  const { stale: _stale, ...rest } = out as ComputerToolOutcome & { stale?: true }
  return { ...rest, steps: [`Confirmed in the dialog it opened: ${said}.`, ...rest.steps] }
}

/** computer_apps' items, as the model gave them. *//** computer_apps' items, as the model gave them. */
const openOf = (args: Args): string[] => (Array.isArray(args.open) ? (args.open as string[]) : [])

/**
 * computer_apps: one apps.launch with the items, the session a late steal
 * names and the refused bundles, then the list. The app it answered is
 * checked against the refused ones as a pinned target is.
 */
async function runApps(
  call: <M extends ComputerMethod>(m: M, p: ComputerParams<M>) => Promise<ComputerResult<M>>,
  args: Args,
  t: ThreadComputer,
  note: CallNote,
  vm = false,
  work = false
): Promise<ComputerToolOutcome> {
  const session = t.serviceSession
  const launch = typeof args.launch === 'string' ? args.launch : null
  const open = openOf(args)
  const r = launch ? await call('apps.launch', { app: vm ? vmLaunchFile(launch) : launch, ...(open.length ? { open } : {}), session, refuse: refusedLaunchList(vm ? 'win32' : undefined, vm, work) }) : null
  // the launch is the journal's from its answer: a list that fails after it does not unsay it
  if (r) note.launched = { launched: r.launched, opened: open.length > 0 }
  if (r?.front) note.front = r.front
  const { apps } = await call('apps.list', { windows: true })
  t.listedApps = apps
  const app = r ? apps.find((a) => a.pid === r.pid) : undefined
  const offLimits = r ? refusedTarget(app ?? { pid: r.pid, bundleId: null }, open.length ? 'act' : 'read', process.pid, work) : null
  if (offLimits) {
    // refused as a target: the call's end is the refusal, as it was asked
    delete note.launched
    return refusalOf(offLimits)
  }
  if (r) note.person = apps.find((a) => a.active && a.pid !== r.pid)?.name ?? null
  const launched: LaunchReport | undefined =
    r && launch
      ? {
          name: app?.name ?? launch,
          launched: r.launched,
          ...(open.length ? { open } : {}),
          ...(r.front ? { front: r.front } : {}),
          ...(r.window ? { window: r.window } : {}),
          ...(r.others?.length ? { others: r.others } : {}),
          // put back, the person's app is in front again as the list reads it
          person: apps.find((a) => a.active && a.pid !== r.pid)?.name ?? null
        }
      : undefined
  return { steps: [], shots: [], body: formatAppsList(apps, launched), isError: false }
}

/**
 * Whether a read's header names this field focused, and the field is still the one the book had: a diff or an
 * unchanged read prints no line for an element that did not change; one that prints it keeps its role and name.
 */
function focusedField(text: string, field: ElementBrief): boolean {
  try {
    const read = parseObservation(text)
    if (read.header.focused !== field.index) return false
    const now = read.lines.find((l) => l.type === 'element' && l.index === field.index)
    if (!now) return true
    const was = parseElementLine(`[${field.index}] ${field.line}`)
    return now.type === 'element' && now.role === was.role && now.name === was.name
  } catch {
    return false
  }
}

/** An answer with his code taken out of every line and the read, and no picture. */
function heldCode(out: ComputerToolOutcome, code: string): ComputerToolOutcome {
  const scrub = (text: string): string => scrubReadText(text, [code]).split(code).join('‹code›')
  return { ...out, steps: out.steps.map(scrub), body: out.body === null ? null : scrub(out.body), shots: [] }
}

/**
 * The code card for a `type` with `code: true` (codeAsk.ts): the window's picture, the card naming the app, the
 * site and the field, and his code, while the field is still there. The row says a card waits, as for any card.
 */
async function askCodeCard(
  host: RunHost,
  t: ThreadComputer,
  ctx: ComputerToolContext,
  args: Args,
  pid: number,
  signal: AbortSignal,
  holding: <T>(line: string, wait: () => Promise<T>) => Promise<T>
): Promise<{ code: string; element: number; read: Observation | null } | { line: string }> {
  const st = lookupApp(t, args.app!)!
  const element = args.element as number
  const brief = st.book.brief(element)
  const tab = knownTab(t, args.app, args.window)
  const card = { app: st.name, site: tab?.title ?? args.window ?? st.window?.title ?? null, field: briefWords(brief, element) }
  const ask = (input: CodeCardInput, cardSignal: AbortSignal): Promise<string | null> =>
    holding(LOCAL_CARD_WORDS, async () => {
      // a box thread's card is the bridge's to say, as its approvals are
      const live = ctx.askCode ? null : t.live
      const line = codeCardTitle(input)
      if (live) {
        live.asking = line
        host.touched(t)
      }
      try {
        if (ctx.askCode) return await ctx.askCode(input, cardSignal)
        return await host.registry.requestCode!(ctx.threadId, { input, ...(ctx.callId ? { callId: ctx.callId } : {}), signal: cardSignal })
      } finally {
        if (live && live.asking === line) {
          live.asking = null
          host.touched(t)
        }
      }
    })
  const answer = await askForCode({
    call: (method, params) => host.service.request(method, params, { signal }),
    target: { session: t.serviceSession, app: { pid }, ...(st.window ? { window: { id: st.window.id } } : {}), epoch: st.epoch },
    element,
    brief,
    card,
    land: async (shot) => {
      const dir = host.landing(ctx.threadId)
      t.nextShot ??= await nextShotNumber(dir)
      const landed = await landShot(shot, dir, t.nextShot, 'code', 'observation')
      t.nextShot = landed.n + 1
      return { path: landed.path, width: landed.width, height: landed.height }
    },
    ask,
    signal
  })
  const stopped = abortedLine(signal)
  if (stopped) return { line: stopped }
  if ('lapsed' in answer) return { line: CODE_LINES.lapsed }
  if ('declined' in answer) return { line: CODE_LINES.declined }
  return answer
}

/** A field as the card names it: `text field "Code"`, or its index when the book has no line. */
function briefWords(brief: ElementBrief | null, index: number): string {
  if (!brief) return `[${index}]`
  try {
    const e = parseElementLine(`[${brief.index}] ${brief.line}`)
    return e.name !== undefined ? `${e.role} ${JSON.stringify(e.name)}` : e.role
  } catch {
    return `[${index}]`
  }
}

function actionOf(args: Args): ComputerAction {
  const { app: _app, window: _window, screenshot: _screenshot, confirm: _confirm, ...action } = args
  return action as ComputerAction
}

/** The steps a call runs: computer_act's one, computer_batch's list, none for apps and observe. */
function actionsOf(tool: ComputerToolName, args: Args): ComputerAction[] {
  return tool === 'computer_act' ? [actionOf(args)] : tool === 'computer_batch' ? (args.actions as ComputerAction[]) : []
}

/** The proof's pin (resolveApp with a pid) wins; else the resolver, on the service's own app methods. */
async function pinApp(
  host: RunHost,
  query: string,
  call: <M extends ComputerMethod>(m: M, p: ComputerParams<M>) => Promise<ComputerResult<M>>,
  session: string,
  work = false
): Promise<Resolved> {
  const proof = host.resolveApp?.(query)
  if (proof?.pid !== undefined) return { app: { pid: proof.pid, bundleId: null, name: query } }
  return host.targets.resolve(
    proof?.app ?? query,
    {
      list: async () => (await call('apps.list', {})).apps,
      launch: (app) => call('apps.launch', { app: host.vm ? vmLaunchFile(app) : app, session, refuse: refusedLaunchList(host.vm ? 'win32' : undefined, !!host.vm, work) }),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms))
    },
    (e) => (e instanceof ComputerRpcError ? (e.data ?? null) : null)
  )
}

/** The app's state from an observation the model gets: who it is, its window, the epoch, the book. */
/** The smart wait the service reported for the observations in a result: a `state.get`'s own, or an action's or batch's closing one. */
export function waitedIn(result: unknown): number {
  if (!result || typeof result !== 'object') return 0
  const r = result as { text?: unknown; waited?: { waitedMs?: number }; observation?: { waited?: { waitedMs?: number } } }
  const own = typeof r.text === 'string' ? (r.waited?.waitedMs ?? 0) : 0
  return own + (r.observation?.waited?.waitedMs ?? 0)
}

export function remember(t: ThreadComputer, query: string, obs: Observation): void {
  const key = (obs.app.bundleId ?? obs.app.name).toLowerCase()
  const st: AppState = t.apps.get(key) ?? {
    key,
    pid: obs.app.pid,
    bundleId: obs.app.bundleId,
    name: obs.app.name,
    epoch: obs.epoch,
    seq: obs.seq,
    window: null,
    thin: false,
    needsFull: false,
    book: new ElementBook()
  }
  if (st.epoch !== obs.epoch) st.book.clear()
  Object.assign(st, { pid: obs.app.pid, bundleId: obs.app.bundleId, name: obs.app.name, epoch: obs.epoch, seq: obs.seq, thin: obs.stats.thin })
  st.window = { id: obs.window.id, title: obs.window.title }
  const tab = obs.page?.tab ?? obs.selectedTab
  const listed = t.listedApps?.find((a) => a.pid === obs.app.pid)?.windows?.find((w) => w.id === obs.window.id)
  if (listed) {
    listed.title = obs.window.title
    if (tab) for (const entry of listed.tabs ?? []) entry.selected = entry.title === tab
  }
  st.book.apply(obs.text, obs.kind)
  if (obs.kind === 'full') st.needsFull = false
  t.apps.set(key, st)
  for (const alias of [query, obs.app.name, obs.app.bundleId]) if (alias) t.aliases.set(alias.toLowerCase(), key)
  t.used = [key, ...t.used.filter((k) => k !== key)]
}

interface ActionsRun {
  /**
   * The call's results so far, one per action in the actions' order, and why the gate refused a step: told before
   * the first request, after each one, when a retry clears a step and at the end, so a request that throws loses none.
   */
  onSteps?: (steps: StepResult[], gate?: Record<number, string>, did?: { front?: FrontReport; menusLeftOpen?: string[] }) => void
  threadId: string
  session: string
  args: Args
  actions: ComputerAction[]
  single: boolean
  expectFocus?: number
  /** the window the thread last read, sent when the call names a window and types with no target (§27.6) */
  textWindowId?: number
  signal: AbortSignal
  targeted: Targeted
  /** a step opened a window: the call's later requests and its closing read go there (§27.5) */
  follow: (opened: { id: number; title: string }) => void
  call: <M extends ComputerMethod>(method: M, params: ComputerParams<M>) => Promise<ComputerResult<M>>
  appOf: () => AppState | undefined
  /** whether the read that closes a request ending with this step is full: its app's last one never reached the thread */
  readsFull: (last: ComputerAction) => boolean
  drop: (obs: Observation) => void
  /** the gate's context for the call's current app and window */
  gateCtx: (classes: ActionClass[]) => TierGateContext
  /** a step as the card names it */
  wordsOf: (action: ComputerAction) => string
  /** this call, unique on the host: the gate keys a paste's deadline by it */
  callKey: string
  /** "Slow apps": the app did not answer a closing read in time */
  slow: () => void
}

let callSeq = 0

/**
 * The actions in segments of equal tier lists. A step the service says needs
 * the session tier, one the verdict says needs it, and a key-window retry of a
 * key or paste go to the gate; an admit re-runs from that step with `session`
 * allowed, a refusal fails it. A step the verdict sends to the session tier
 * that may have an `ax` route (`mayRunAtAx`, §24.1) tries `ax` alone first,
 * the routes the app ignored left out, and goes to the gate only when that
 * answers `needs_tier`. A `type` that met a window that is not key retries once
 * at `ax`. Every acting call names the routes the app was seen to ignore. A
 * retry drops the first run's closing observation, so that app's next read is
 * full.
 */
async function runActions(host: RunHost, run: ActionsRun): Promise<StepsResult & { hostLines: Map<number, string>; requestLine?: string }> {
  const { actions, signal, gateCtx } = run
  const gate = host.gate()
  const bundleOf = (): string | null => run.appOf()?.bundleId ?? null
  const classes = [...new Set(actions.filter(sendsInput).map(classOf).filter((c): c is ActionClass => c !== null))]
  // `front` only to a service that speaks it (§26, decision 14)
  const served = host.service.serves?.('front') === true
  const admitted: Admitted = { session: gate.admitted(gateCtx(classes)), front: served && (gate.frontAdmitted?.(gateCtx(classes)) ?? false) }
  const override = new Map<number, Tier[]>()
  const tiersOf = (a: ComputerAction, i: number): Tier[] => override.get(i) ?? host.verdicts.tiersFor(bundleOf(), a, admitted)
  const steps: StepResult[] = actions.map((a, index) => ({ index, action: a.action, status: 'not-run' }))
  const hostLines = new Map<number, string>()
  /** why the gate refused each step it refused */
  const gateWhy: Record<number, string> = {}
  /** what the requests so far did beside their steps: the app that came forward, the menus left open (set below) */
  const did = (): { front?: FrontReport; menusLeftOpen?: string[] } => ({ ...(front ? { front } : {}), ...(menusLeftOpen.length ? { menusLeftOpen: [...menusLeftOpen] } : {}) })
  const tell = (): void => run.onSteps?.(steps.slice(), Object.keys(gateWhy).length ? { ...gateWhy } : undefined, did())
  /** a step that waited before it ran: the line said before its own */
  const heldLines = new Map<number, string>()
  let observation: Observation | undefined
  let observationError: ComputerError | undefined
  let front: FrontReport | undefined
  const menusLeftOpen: string[] = []
  /** A step that will not run: its error's words, its line the host's. */
  const fail = (i: number, error: ComputerError): void => {
    steps[i] = { index: i, action: actions[i].action, status: 'failed', error }
    hostLines.set(i, formatStepLine(steps[i], actions[i]))
  }
  /** steps trying `ax` alone before the gate, under a `session` verdict */
  const axFirst = new Set<number>()
  const refuse = (i: number, decision: Extract<TierDecision, { admit: false }>, menu?: string[], needed: 'front' | 'session' = 'session'): void => {
    gateWhy[i] = decision.reason
    const message =
      decision.reason === 'cancelled'
        ? (abortedLine(signal) ?? sessionRefusedLine('cancelled'))
        : sessionRefusedLine(decision.reason, run.appOf()?.name ?? run.args.app, { menu, tier: needed })
    fail(i, { kind: 'needs_tier', message, needed, ...(menu ? { menu } : {}) })
  }
  const stepCtx = (i: number) => {
    const a = actions[i]
    const cls = classOf(a)
    return { ...gateCtx(cls ? [cls] : []), step: i, action: a, words: run.wordsOf(a), call: run.callKey, signal }
  }
  /** A step that needs the app in front: the verdict's tiers, `front` kept where a learned `session` verdict left it out (§26.17). */
  const frontTiers = (a: ComputerAction): Tier[] => withFront(host.verdicts.tiersFor(bundleOf(), a, { front: true, session: admitted.session }))
  /** The gate for a step that needs `front` or `session`; admitted, the step's tiers with that one in them. */
  const askGate = async (i: number, menu?: string[], needed: 'front' | 'session' = 'session'): Promise<Tier[] | null> => {
    const decision = await gate.request({ ...stepCtx(i), ...(needed === 'front' ? { needed } : {}) })
    if (!decision.admit) {
      refuse(i, decision, menu, needed)
      return null
    }
    return needed === 'front' ? frontTiers(actions[i]) : host.verdicts.tiersFor(bundleOf(), actions[i], { front: admitted.front, session: true })
  }
  /** A paste the service held off for the person's copy: wait for a quiet clipboard, then run it again; null when it may not. */
  const askClipboard = async (i: number, tiers: Tier[]): Promise<Tier[] | null> => {
    const decision = gate.clipboard ? await gate.clipboard(stepCtx(i)) : { ok: false as const, message: hostErrorLine('clipboard_recent') }
    if (decision.ok) {
      const line = clipboardHeldLine(decision.waitedMs)
      if (line) heldLines.set(i, line)
      return tiers
    }
    const message = decision.cancelled ? (abortedLine(signal) ?? hostErrorLine('cancelled')) : hostErrorLine('clipboard_recent')
    fail(i, { kind: 'clipboard_busy', message, reason: 'recent-copy' })
    return null
  }

  // the verdict alone says session for a step the gate did not admit up front
  let stopAt = actions.length
  for (const [i, a] of actions.entries()) {
    if (!sendsInput(a)) continue
    // the verdict alone says session, or front where the call did not offer it (§26.6)
    const needed =
      // (a drag into another window goes by the pointer alone, §5.4)
      !admitted.session && (a.to || host.verdicts.needsSession(bundleOf(), a))
        ? 'session'
        : served && !admitted.front && host.verdicts.needsFront(bundleOf(), a)
          ? 'front'
          : null
    if (!needed) continue
    if (mayRunAtAx(a)) {
      override.set(i, ['ax'])
      axFirst.add(i)
      continue
    }
    const tiers = await askGate(i, undefined, needed)
    if (!tiers) {
      stopAt = i
      break
    }
    override.set(i, tiers)
  }

  // a step the gate refused up front is the journal's from here, whatever a request does after
  tell()
  // probe an app once, before the first process-tier input, after the card
  await probeOnce(host, run, actions.slice(0, stopAt))

  /**
   * §27.8 ended the call before step `i`: it and every later step not yet run read the stop, numbered from the call's
   * last step that ran and sent input, whatever request the stop came from.
   */
  const stopFrom = (i: number): void => {
    let afterStep = -1
    for (let k = i - 1; k >= 0 && afterStep < 0; k--) if (steps[k].status === 'ok' && sendsInput(actions[k])) afterStep = k
    if (afterStep < 0) return
    for (let k = i; k < actions.length; k++)
      if (steps[k].status === 'not-run') steps[k] = { index: k, action: actions[k].action, status: 'not-run', stopped: { afterStep, reason: 'no-change' } }
  }

  const waits = computerAxWaits()

  /** the tiers each step has been offered past its first run: `process → front → session`, each once (§26, decision 13) */
  const offered = new Map<number, Set<Tier>>()
  const wasOffered = (i: number, tier: Tier): boolean => offered.get(i)?.has(tier) === true
  /** §26.17: a short step that saw no change in the background, nothing after it run, `front` not yet tried for it nor seen to miss for its class */
  const mayFall = (i: number, s: StepResult, later: StepResult[]): boolean => {
    const cls = classOf(actions[i])
    const missesInFront = cls !== null && (host.verdicts.ignoredFor(bundleOf())?.front ?? []).includes(cls)
    return served && !wasOffered(i, 'front') && !missesInFront && fallsToFront(actions[i], s, later.some((x) => x.status !== 'not-run'))
  }
  /** a key or paste whose window was not key leaves out the tiers that refused it on every later retry */
  const dropped = new Map<number, Tier[]>()
  let from = 0
  let ranAny = false
  let tabsAny = false
  let stopped = false
  let opened = false
  while (from < stopAt && !signal.aborted) {
    const segments = planBatch(actions.slice(from, stopAt), (a, k) => tiersOf(a, from + k))
    let failedAt: number | null = null
    /** a step that saw no change in the background and runs again in front (§26.17) */
    let fellAt: number | null = null
    for (const seg of segments) {
      const at = from + seg.from
      // the host's half of §27.8: blind keys after a step that changed nothing in an earlier request never go out
      if (at > 0 && stoppedBefore(actions, steps, at) !== null) {
        stopFrom(at)
        stopped = true
        break
      }
      // what the call's earlier requests did, for the service to read as if they had run in this one (§27.7b); before
      // any step sent input there is nothing to tell, and the read's focus still binds the call's first key or text step
      const before = steps.slice(0, at)
      const inputBefore = lastInputEffect(actions, before) !== undefined || before.some((s) => s.status === 'failed' && s.error.session !== undefined)
      const prior = inputBefore ? buildPrior(actions, before) : undefined
      const expectFocus = inputBefore ? undefined : run.expectFocus
      // Capture aimed while this call ran: nothing more goes out, so no key of it lands in the sheet (computer/aimLive.ts).
      // The check is per request: a request's steps are posted by the service in one go.
      if (seg.actions.some(sendsInput) && aimLive()) {
        tell()
        return { steps: steps.filter((s) => s.status !== 'not-run'), hostLines, requestLine: hostErrorLine('refused_app', 'tempcode') }
      }
      // an ax-first try leaves the ignored routes out, so it never ends ok/none short of the gate
      const skip = seg.actions.some((_, k) => axFirst.has(at + k))
      const ignored = host.verdicts.ignoredFor(bundleOf())
      const sendSegment = () =>
        runSegment(run, gate, classes, seg.actions, seg.tiers, seg.last, { ignored: skip ? { ...ignored, skip: true } : ignored, expectFocus, tabsAny, prior, waits })
      let r: StepsResult
      try {
        r = await sendSegment()
      } catch (e) {
        if (!(e instanceof ComputerRpcError && e.data?.kind === 'tab_in_use') || !actions.some(sendsInput)) throw e
        // Request errors run no steps. Reads never come here; this act takes the same hold as a session step.
        const decision = await gate.request({ ...stepCtx(at), words: `select tab ${JSON.stringify(run.args.window ?? '')} and ${run.wordsOf(actions[at])}` })
        if (!decision.admit) {
          // the refusal is this step's: the journal says a locked screen as it does for any refused step
          gateWhy[at] = decision.reason
          tell()
          return { steps: steps.filter((s) => s.status !== 'not-run'), hostLines, requestLine: decision.message }
        }
        tabsAny = true
        r = await sendSegment()
      }
      ranAny = true
      front = mergeFront(front, r.front)
      for (const m of r.menusLeftOpen ?? []) if (!menusLeftOpen.includes(m)) menusLeftOpen.push(m)
      r.steps.forEach((s, k) => (steps[at + k] = { ...s, index: at + k }))
      tell()
      for (const s of r.steps)
        if (s.status === 'ok' && s.opened) {
          run.follow(s.opened)
          opened = true
        }
      const appName = r.observation?.app.name ?? run.appOf()?.name
      // (a drag into another window says nothing of how the app takes one of its own)
      for (const [k, s] of r.steps.entries()) if (!seg.actions[k].to) host.verdicts.learn(r.observation?.app.bundleId ?? bundleOf(), seg.actions[k], s, appName)
      for (const s of r.steps) if (s.status === 'ok' && s.tier === 'session') gate.ran?.(gateCtx(classes), s.session)
      const fell = admitted.front ? r.steps.findIndex((s, k) => mayFall(at + k, s, r.steps.slice(k + 1))) : -1
      if (fell >= 0) {
        fellAt = at + fell
        break
      }
      if (seg.last) {
        observation = r.observation
        observationError = r.observationError
      }
      const failed = r.steps.findIndex((s) => s.status === 'failed')
      if (failed >= 0) {
        failedAt = at + failed
        break
      }
      // a step the service stopped ends the call: no later request, the closing read as after a failure (§27.7b)
      const stop = r.steps.findIndex((s) => s.status === 'not-run' && s.stopped)
      if (stop >= 0) {
        stopFrom(at + stop)
        stopped = true
        break
      }
    }
    if (fellAt !== null && !signal.aborted) {
      // the same step once more, at `front` alone: what ran before it stands, nothing after it ran
      axFirst.delete(fellAt)
      offered.set(fellAt, new Set([...(offered.get(fellAt) ?? []), 'front']))
      override.set(fellAt, ['front'])
      heldLines.set(fellAt, frontFallLine(run.appOf()?.name ?? run.args.app ?? 'the app'))
      if (observation) run.drop(observation)
      observation = undefined
      observationError = undefined
      for (let i = fellAt; i < actions.length; i++) steps[i] = { index: i, action: actions[i].action, status: 'not-run' }
      tell()
      from = fellAt
      continue
    }
    // a refused named target or a focus the call did not plan for is the model's to resolve: never retried
    if (stopped || failedAt === null || signal.aborted) break
    const failed = steps[failedAt]
    if (failed.status !== 'failed') break
    const a = actions[failedAt]
    let retry: Tier[] | null = null
    // the clipboard's wait has its own deadline (schedule.ts), so a paste refused again may wait again
    const recentCopy = failed.error.kind === 'clipboard_busy' && failed.error.reason === 'recent-copy'
    const wasAxFirst = axFirst.delete(failedAt)
    /** the tier this retry offers; a tier already offered to the step ends the chain */
    let offering: Tier | null = null
    if (recentCopy) retry = await askClipboard(failedAt, tiersOf(a, failedAt))
    else if (failed.error.kind === 'needs_tier' && failed.error.needed === 'front' && served && !wasOffered(failedAt, 'front')) {
      offering = 'front'
      retry = admitted.front ? frontTiers(a) : await askGate(failedAt, failed.error.menu, 'front')
    } else if (failed.error.kind === 'needs_tier' && (failed.error.needed === 'session' || wasAxFirst) && !wasOffered(failedAt, 'session')) {
      offering = 'session'
      retry = await askGate(failedAt, failed.error.menu)
    } else if (failed.error.kind === 'key_window_unavailable') {
      // a key or paste: the menu route refuses a window that is not key as the process keys do (§24.2)
      const drop: Tier[] = a.action === 'key' || a.action === 'paste' ? ['ax', 'process'] : ['process']
      dropped.set(failedAt, drop)
      if (a.action === 'type') {
        if (wasOffered(failedAt, 'ax')) break
        offering = 'ax'
        retry = ['ax']
      } else {
        // `front` makes the target window key with AXMain and AXRaise before the session tier is asked (§26, decision 10);
        // a front the gate refuses goes on to the session tier's own ask
        if (served && !wasOffered(failedAt, 'front')) {
          offering = 'front'
          const tiers = admitted.front ? frontTiers(a) : await askGate(failedAt, undefined, 'front')
          retry = tiers?.filter((tier) => !drop.includes(tier)) ?? null
        }
        if (!retry && !signal.aborted && !wasOffered(failedAt, 'session')) {
          offering = 'session'
          retry = (await askGate(failedAt))?.filter((tier) => !drop.includes(tier) && tier !== 'front') ?? null
        }
        if (!retry) break
      }
    } else break
    retry = retry?.filter((tier) => !(dropped.get(failedAt) ?? []).includes(tier)) ?? null
    if (!retry?.length) break
    if (offering) offered.set(failedAt, new Set([...(offered.get(failedAt) ?? []), offering]))
    override.set(failedAt, retry)
    if (observation) run.drop(observation)
    observation = undefined
    observationError = undefined
    for (let i = failedAt; i < actions.length; i++) steps[i] = { index: i, action: actions[i].action, status: 'not-run' }
    // the first try's failure is no longer the step's answer
    tell()
    from = failedAt
  }

  // a batch that ended before its last segment, or a refusal after steps that ran: read the window once; a closing
  // read the app did not answer in time is asked again the same way ("Slow apps")
  const slowRead = observationError?.kind === 'timeout'
  if (slowRead) run.slow()
  if (ranAny && !observation && (!observationError || slowRead) && !signal.aborted) {
    observationError = undefined
    try {
      observation = await run.targeted('state.get', (tg) => ({
        ...tg,
        tabs: 'background',
        // a window the call opened is read whole (§27.5)
        mode: run.appOf()?.needsFull || opened ? 'full' : 'auto',
        screenshot: shotPolicy(run.args.screenshot),
        wait: COMPUTER_WAIT.action
      }))
    } catch (e) {
      if (!(e instanceof ComputerRpcError)) throw e
      observationError = e.data ?? { kind: 'timeout', message: e.message }
    }
  }
  for (const [i, line] of heldLines) if (steps[i].status !== 'not-run') hostLines.set(i, `${line}\n${hostLines.get(i) ?? formatStepLine(steps[i], actions[i])}`)
  tell()
  return { steps, observation, observationError, hostLines, ...(front ? { front } : {}), ...(menusLeftOpen.length ? { menusLeftOpen } : {}) }
}

/** One acting request, through the gate: it may take `session` out of the tiers, holds the Mac for it and puts it back after. */
interface SegmentOptions {
  ignored?: IgnoredRoutes
  expectFocus?: number
  tabsAny: boolean
  /** the call's earlier requests, on every request after the first (§27.7b) */
  prior?: Prior
  waits: AxWaitRows
}

async function runSegment(
  run: ActionsRun,
  gate: SessionTierGate,
  classes: ActionClass[],
  actions: ComputerAction[],
  tiers: Tier[],
  last: boolean,
  { ignored, expectFocus, tabsAny, prior, waits }: SegmentOptions
): Promise<StepsResult> {
  const observe = last ? { mode: run.readsFull(actions[actions.length - 1]) ? ('full' as const) : ('auto' as const), screenshot: shotPolicy(run.args.screenshot) } : { mode: 'none' as const }
  const wait = last ? COMPUTER_WAIT.action : COMPUTER_WAIT.step
  const extras = (allowed: Tier[]) => ({
    // the service picks the ax rows for the steps that went in at ax (§27.3)
    axWait: last ? waits.axAction : waits.axStep,
    axStepWait: waits.axStep,
    ...(prior ? { prior } : {}),
    ...(run.textWindowId !== undefined ? { textWindowId: run.textWindowId } : {}),
    ...(expectFocus !== undefined ? { expectFocus } : {}),
    ...(gate.pasteQuietMs !== undefined ? { pasteQuietMs: gate.pasteQuietMs } : {}),
    ...(allowed.includes('session') && gate.personIdleMs ? { personIdleMs: gate.personIdleMs() } : {}),
    ...(ignored ? { ignored } : {})
  })
  const ctx = { ...run.gateCtx(classes), tiers: tabsAny && !tiers.includes('session') ? [...tiers, 'session' as const] : tiers, actions, signal: run.signal }
  const tabs = (allowed: Tier[]) => tabsAny && allowed.includes('session') ? 'any' as const : 'background' as const
  if (run.single) {
    const action = actions[0]
    const r = await gate.run(ctx, (allowed) =>
      run.targeted('action.run', (tg) => ({
        ...tg,
        action: wireAction(action),
        tiers: allowed,
        tabs: tabs(allowed),
        wait: action.action === 'wait' && action.duration ? waitActionWait(action.duration) : wait,
        observe,
        ...extras(allowed)
      }))
    )
    return {
      steps: [r.step],
      observation: r.observation,
      observationError: r.observationError,
      ...(r.front ? { front: r.front } : {}),
      ...(r.menusLeftOpen ? { menusLeftOpen: r.menusLeftOpen } : {})
    }
  }
  return await gate.run(ctx, (allowed) => run.targeted('action.batch', (tg) => ({ ...tg, actions: actions.map(wireAction), tiers: allowed, tabs: tabs(allowed), stepWait: COMPUTER_WAIT.step, wait, observe, ...extras(allowed) })))
}

/** A key or paste into an app whose background windows were seen not key: its retry brings the app forward (§26, decision 10). */
function needsKeyWindowFront(host: RunHost, bundleId: string | null, a: ComputerAction): boolean {
  return (a.action === 'key' || a.action === 'paste') && host.verdicts.get(bundleId)?.needsKeyWindow === true
}

async function probeOnce(host: RunHost, run: ActionsRun, actions: ComputerAction[]): Promise<void> {
  const a = run.appOf()
  if (!a?.bundleId || !host.verdicts.needsProbe(a.bundleId)) return
  if (!actions.some((x) => sendsInput(x) && !COMPUTER_ACTIONS[x.action].axOnly && !x.to)) return
  if (host.service.permissions()?.accessibility === false) return
  try {
    const report = await run.call('input.probe', { session: run.session, app: { pid: a.pid }, ...(a.window ? { window: { id: a.window.id } } : {}) })
    host.verdicts.learnProbe(a.bundleId, report, a.name)
  } catch (e) {
    host.verdicts.stampProbe(a.bundleId, a.name)
    host.log(`the probe of ${a.name} failed: ${(e as Error).message}`)
  }
}
