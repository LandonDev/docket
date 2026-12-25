import type { AccountRoute } from '@shared/accounts'
import type { ProviderId } from '@shared/catalog'
import type { AgentEvent, ApprovalChoices, Attachment, LimitWindow, SessionMeta } from '@shared/events'
import type { UsageWindow } from 'aliax-core'
import type { McpTiming, SendPhase } from '../sendSpans'

/**
 * The per-harness contract. A driver owns exactly one running harness
 * process/loop for one session and translates its native stream into
 * normalized AgentEvents via emit().
 *
 * Rules:
 *  - The driver NEVER holds provider credentials. It runs the official
 *    harness (Agent SDK / codex app-server / cursor-agent) under the
 *    user's own local login.
 *  - Everything user-visible must go through emit() — the event log is
 *    the source of truth, drivers are stateless from the UI's view.
 */

/** A tool call awaiting the user's Allow/Deny. */
export interface ApprovalRequest {
  /** the harness's own id when it has one; minted otherwise */
  requestId?: string
  toolName: string
  input: unknown
  title?: string
  callId?: string
  /** the card's two buttons; absent is Allow and Deny */
  choices?: ApprovalChoices
  /** the harness gave up waiting (turn interrupted) */
  signal?: AbortSignal
  /** Away denies this card instead of allowing it: a computer act the model flagged as spending money (computer/run.ts, @shared/away awayAllowsKind) */
  awayDenies?: true
}

export interface DriverCtx {
  session: SessionMeta
  /** The thread's row as it is now (a `liveTune` driver reads the effort and speed of each turn here); absent in tests. */
  meta?: () => SessionMeta | null
  /** The account that answered the thread's newest request (the gateway's word, else the spawn's): what the
   *  harness's own usage reports describe. Absent: the account the process was routed to at its spawn. */
  accountOf?: () => string | null
  /** The Aliax account this process spends from, baked into its gateway URL; absent or null sends unscoped. */
  route?: AccountRoute | null
  emit: (event: AgentEvent) => void
  /** Persist the provider-native session/thread id once known (resume). */
  setNativeId: (nativeId: string) => void
  /** The harness answered the resume with "no such session": its transcript
   *  store never had the id (the thread's history came here from another
   *  host) or lost it. The registry forgets the id, reboots fresh once the
   *  turn settles, seeded with the thread's own transcript, and continues.
   *  A driver that drops a session it cannot go on in (Antigravity's refused
   *  request) gives the `reason` the continue names. */
  nativeSessionLost?: (reason?: string) => void
  /** The process behind this handle is gone with no turn open (its stream
   *  ended, by a kill or a crash between turns). The registry settles the
   *  row by its rule at once: a thread watching its own background work
   *  idles with its tasks gone, a master kept watching by its batch reads
   *  stopped with Resume, an idle row only loses the dead handle. A driver
   *  with a turn open reports the death as an error instead. Absent, a
   *  watching driver idles itself. */
  harnessGone?: () => void
  /** Ask the user: emits approval-request + status waiting, resolves on
   *  session.approve (false after the timeout, on abort, or on dispose),
   *  then emits approval-resolved + status running. One path for harness
   *  permission prompts and the app tools' own gate. */
  requestApproval: (req: ApprovalRequest) => Promise<boolean>
  /** Resolves once the session's undo baseline (taken off the send path)
   *  has landed; a driver's first write-capable tool waits on it. */
  awaitBaseline?: () => Promise<void>
  /** A write tool is about to write `path`: the host looks whether it is there (checkpointTurns.ts `look`). Only for a
   *  driver that holds the tool until this resolves; one that hears of a write as it runs must not call it. */
  beforeWrite?: (path: string) => Promise<void>
  /** A line the host adds to a finished shell call's result (a dev server it
   *  opened was forwarded: "Forwarded to http://localhost:5174 on the Mac");
   *  null adds nothing. A driver with a post-tool hook asks it; the host
   *  whispers the line into the turn for one without (threadPorts.ts). */
  toolResultTail?: (callId: string, output: string) => Promise<string | null>
  /** A phase of the current send landed (sendSpans.ts): `handle` with
   *  `warm` or `cold` when the process is made, `init` at the harness's
   *  own init, `first-message` on anything back, `first-content` on the
   *  first text delta or tool call. Cheap and idempotent; absent in tests. */
  mark?: (phase: SendPhase, note?: string) => void
  mcpTiming?: (timing: McpTiming) => void
  /** The harness reported the account's own usage windows (Muse's
   *  `usage/changed`: the 5-hour and weekly percent blocks): the registry
   *  files them on the thread's account so the meters read them with no
   *  poll. Absent in tests and for harnesses whose traffic the gateway sees. */
  observeUsage?: (windows: UsageWindow[]) => void
  /** The provider refused the thread's account until `resetsAt` (Muse's
   *  quota stop): routing keeps the account out until then. */
  observeLimit?: (window: LimitWindow, resetsAt: number) => void
  /** What the harness says of a running call that is no transcript row
   *  (runWatch.ts, runOutput.ts): the task it started for the call, whose id
   *  names its output file (claude), or a piece of the call's live output
   *  (codex and muse stream it; the host keeps the end of it for a reader). */
  observeRun?: (signal: RunSignal) => void
  /** Host lines the driver took through `whisper` that never reached the
   *  model (the turn's result came first, the stream ended, the handle was
   *  put down): the registry holds them for the next real message. */
  returnWhispers?: (texts: string[]) => void
}

/** A harness's word on a running call (DriverCtx.observeRun). */
export type RunSignal = { callId: string; taskId: string } | { callId: string; output: string }

/** What a send carries besides its text. */
export interface SendOpts {
  /** A person's steer: the id its `steer` rows name (events.ts). */
  steerId?: string
  /** Called when a steer meant for the running turn could not enter it and goes as a turn of its own (the turn had
   *  ended, the harness lacks the call). A driver that calls it returns from `send` only once it knows which. */
  notInTurn?: () => void
  /** Data, never a command (a forward, forward.ts): no `/name` in it is expanded (slash.ts). */
  literal?: boolean
  /** The host's own send (a continue, a report drain): asked once more right before the text enters the harness's
   *  input, after whatever the driver awaited to prepare it. False sends nothing and the send throws `SendStoodDown`,
   *  so his Stop during that preparation is never followed by the text. Such a send says running only once its text is
   *  in, so a stand-down leaves the row as it was. */
  still?: () => boolean
  /** The send carries what the host counts as told only once the harness took it (held lines, reports, a master's
   *  news): a driver whose harness answers a start later (Codex's turn/start) returns only once it did, and throws
   *  when it was refused, so nothing is spent on a turn that never began. */
  receipt?: boolean
  /** What the host sends again if the turn this send opens comes back silent (the first-output watchdog): the driver
   *  keeps it only when this send arms its first-output timer, as the record of the input it handed the harness, drops
   *  it at the turn's first output, and gives it back while the timer's silence is told (`DriverHandle.watched`). A
   *  send that arms no timer (one into an open turn) never touches the record; one that arms it with none leaves none. */
  retry?: unknown
  /** A board order: handed to the harness at most once. The driver keeps no copy it could send again (an overflow's
   *  resend), and a steer of it whose outcome is unknown (a lost reply, a closed connection) is `SteerUncertain`,
   *  never sent another way. */
  order?: boolean
}

/** A host send (one with `SendOpts.still`) whose driver setup failed before its last check (Antigravity's model
 *  selection refused): nothing reached the provider and no turn opened. Its caller writes the reason on the row. */
export class SendRefused extends Error {}

/** A steer of a board order the harness may have taken: its reply was lost (a timeout) or its connection closed before
 *  it answered. The caller keeps the receipt it has and never hands the order over again; only a definite refusal does. */
export class SteerUncertain extends Error {
  constructor(why: string) {
    super(`the harness may have taken the order: ${why}`)
  }
}

/** A host send that stood down at the driver's point of enqueue (`SendOpts.still`): nothing reached the harness. */
export class SendStoodDown extends Error {
  constructor() {
    super('the send stood down before it reached the harness')
  }
}

export interface DriverHandle {
  /** The record of the send that armed the first-output timer now running (`SendOpts.retry`), read while its
   *  silence is told; none from a driver with no such timer, or when that send carried none. */
  watched?(): unknown
  /** Images should reach the model as native content where the harness
   *  supports it; other attachments ride along as path references. */
  send: (text: string, attachments?: Attachment[], opts?: SendOpts) => Promise<void>
  /** The driver emits `steer received` itself when the model reads a send
   *  that carried a `steerId` (claude's user_message_uuid, codex's
   *  userMessage clientId); without it the registry stamps received at the
   *  first output of the turn that carries the steer. */
  confirmsSteers?: boolean
  /** A steer the turn ended before reading runs as the next turn and is confirmed then (claude's afterResult): the
   *  registry waits for that receipt and never stamps it read at another turn's first output. */
  carriesSteers?: boolean
  /** A host line (a notes reminder, the notes block, a dev-server line, a
   *  master pin notice) added to the OPEN turn, only if the model will read
   *  it before that turn ends; it never starts a turn of its own. False
   *  when it cannot (no turn open, the harness refused): the registry then
   *  holds it for the next real message. Absent, the registry always holds.
   *  `untilRead` (a master's rules edit, which masterRules.ts keeps owed on
   *  disk): answer only once the model has the line, false when it comes
   *  back unread, and hand nothing back through `returnWhispers`. */
  whisper?: (text: string, opts?: { untilRead?: boolean }) => Promise<boolean>
  interrupt: () => void
  /** Nothing of the thread's own lives in the harness now: no turn open, no background task, no timer of its own.
   *  A watching thread whose harness is quiet waits only on the host (its batch, a subagent, a deploy watch), so
   *  the idle sweep may park it and native resume brings it back on the wake (sessions.ts `sweepIdle`). Absent:
   *  never parked. */
  quiet?: () => boolean
  /** Stop the turn and cancel every steer still waiting in the harness, so
   *  none runs into the turn after (claude: interrupt with cancel_queued).
   *  Resolves to the steer ids it cancelled; the registry sends them again
   *  as a fresh turn (stopSteer.ts). Absent: interrupt() alone. */
  interruptHeld?: () => Promise<string[]>
  /** Stop one background task by the CLI's id (claude's query.stopTask);
   *  its settle arrives as the usual task notification. */
  stopTask?: (taskId: string) => Promise<void>
  /** Send one running foreground call (a shell command, a subagent) to the
   *  background by its call id: the call returns at once, the turn goes on,
   *  the work runs to its end and the harness tells the model then (claude's
   *  query.backgroundTasks, muse's task/background). False when the harness
   *  moved nothing: the call had ended, or is no task of its own. Absent on
   *  a harness with no such call (codex and the rest). */
  backgroundCall?: (callId: string) => Promise<boolean>
  /** End one running foreground command that only waits (waitEnd.ts): the
   *  call returns at once with `result` as its whole result, the turn goes
   *  on, and what is left of the command is stopped. False when nothing was
   *  ended: the call had returned, or is no task of its own. Only on a
   *  harness that can move the call, rewrite its result and stop it (claude). */
  endWait?: (callId: string, result: string) => Promise<boolean>
  /** Answer a pending approval-request. Returns whether the request was
   *  still pending here — false lets the registry handle a stale one
   *  (asked by a previous process of this harness). A denial reason reaches
   *  the model when the harness wire supports text; other wires omit it. */
  approve?: (requestId: string, allow: boolean, reason?: string) => boolean
  /** Answer a pending question-request; null = dismissed without
   *  answering. Returns whether the request was still pending here. */
  answer?: (requestId: string, answers: string[][] | null) => boolean
  /** Context-window usage breakdown (claude: /context data). */
  contextUsage?: () => Promise<unknown>
  /** Set/replace the goal condition on the harness (claude /goal, codex
   *  thread/goal/set). Confirmation arrives as a goal event, never here. */
  setGoal?: (condition: string) => Promise<void>
  clearGoal?: () => Promise<void>
  /** Squeeze the conversation in place (claude /compact, codex
   *  thread/compact/start). Progress and the result arrive as compaction
   *  events; the status settles through the turn, never here. */
  compact?: (opts?: Pick<SendOpts, 'still'>) => Promise<void>
  /** Whether the harness process behind this handle is still there. A
   *  driver that cannot tell leaves it out; false lets the registry's
   *  liveness sweep (sessions.ts) read a running row as stopped. */
  alive?: () => boolean
  /** The harness process's pid, for the admission sampler's RSS reading
   *  (admission.ts); null or absent when the driver has no process of its own. */
  pid?: () => number | null
  /** Something of the thread's own still runs in the harness between turns (Claude's background tasks and crons;
   *  Codex's background exec session, a command the model left running to poll later): the idle sweep and the queue's
   *  reclaim leave the process up, whatever the row's status says. Absent: nothing. */
  holdsHarness?: () => boolean
  /** Asked at a turn start beside the model, effort and pin: a reason this
   *  process must be put down and the turn run on a fresh one (codex: a
   *  skill added to a home folder that its spawn-time disables miss), or null. */
  needsReboot?: () => string | null
  dispose: () => Promise<void>
}

export interface HarnessDriver {
  id: ProviderId
  start: (ctx: DriverCtx) => Promise<DriverHandle>
  /** Effort and speed ride each turn (Codex's turn/start takes `effort` and `serviceTier`): a change of either boots
   *  nothing, the next turn carries it. Absent: the harness takes them at spawn, and a change boots it again. */
  liveTune?: boolean
  /** How long an idle harness stays up before the sweep puts it down (sessions.ts `idleDisposeMsOf`);
   *  unset is IDLE_DISPOSE_MS, two minutes, for a harness that resumes its session. */
  idleDisposeMs?: number
}
