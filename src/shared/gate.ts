import { z } from 'zod'

/**
 * The gate out of the children (CLAUDE.md "Master threads"). A thread lands
 * its branch through merge_branch; what runs before the fast-forward depends
 * on who calls: a batch child (a session with `masterId`) gets typecheck
 * alone, so a break is named to its thread; a thread outside any batch gets
 * the gate's commit tier as before. Both run on the host's one gate queue
 * (gateQueue.ts). The batch's end runs the commit tier once on the merged
 * tree and then the release train, through the master's `batch_gate` tool.
 * Every run lands as a `notice` row of kind `gate` carrying this payload.
 */
export const GateStepSchema = z.enum(['typecheck', 'gate', 'release'])
export type GateStep = z.infer<typeof GateStepSchema>

export const GateNoticeSchema = z.object({
  step: GateStepSchema,
  branch: z.string(),
  ok: z.boolean(),
  /** the run's last lines (gateRun.ts keeps GATE_LOG_TAIL of them) */
  log: z.string(),
  at: z.number().int(),
  /** a red run's one line: the failing step the gate named, if any, and
   *  its first error line (`gateFailureDetail`); the batch step's detail
   *  says the same */
  detail: z.string().optional()
})
export type GateNotice = z.infer<typeof GateNoticeSchema>

/** How many lines of a run's output the notice keeps. */
export const GATE_LOG_TAIL = 40
/** How many of them the tool's HELD answer quotes. */
export const GATE_TEXT_TAIL = 20

const STEP_LABEL: Record<GateStep, string> = { typecheck: 'Typecheck', gate: 'Gate', release: 'Release' }

/** tsc's error count from a typecheck log: its "Found N errors" line, else
 *  the `error TS` lines; 0 when neither appears. */
export function typecheckErrorCount(log: string): number {
  const found = /Found (\d+) errors?/.exec(log)
  if (found) return Number(found[1])
  return (log.match(/error TS\d+/g) ?? []).length
}

/** The failed gate step named in its own log: its `✗ vitest 12s failed` line, else the first step its last line
 *  names (`gate failed: vitest, build in 4m`), which a long tail of the step's output never pushes out of the lines
 *  a row keeps; else null. */
export function failedGateStep(log: string): string | null {
  const lines = log.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /✗ (\S+)/.exec(lines[i])
    if (m) return m[1]
  }
  return gateFailedSteps(log)[0] ?? null
}

/** Why a gate step failed, in a few words: the failed gate step ("at
 *  vitest"); null when the log names none (a script that never ran, a
 *  release's git error): a raw log line with its path never reaches the
 *  notice, it stays in the log behind the caret. */
export function gateReason(log: string): string | null {
  const step = failedGateStep(log)
  return step ? `at ${step}` : null
}

/** The row's one line: "Typecheck failed on <branch>, 3 errors", "Gate
 *  failed on master, at vitest" (statusWords.ts: a comma before the detail). */
export function gateLine(n: GateNotice): string {
  const label = STEP_LABEL[n.step]
  if (n.ok) return `${label} passed on ${n.branch}`
  if (n.step === 'typecheck') {
    const errors = typecheckErrorCount(n.log)
    return `${label} failed on ${n.branch}${errors ? `, ${errors} error${errors === 1 ? '' : 's'}` : ''}`
  }
  if (n.step === 'gate') {
    const step = failedGateStep(n.log)
    return `${label} failed on ${n.branch}${step ? `, at ${step}` : ''}`
  }
  return `${label} failed on ${n.branch}`
}

/** A line that names an error in a step's output: tsc's `error TS`, a test
 *  runner's FAIL or × line, a thrown `Error:`, a shell's `error:` or
 *  `fatal:`. The gate's own `✗ step` line is not one: the step is read from
 *  it, the error from the step's output. */
export function isErrorLine(line: string): boolean {
  return /\berror TS\d+|^\s*(?:FAIL|×|✖)\s|\w*Error:|^\s*(?:error|fatal):/i.test(line)
}

/** The steps the gate's final line names: `gate failed: vitest, build in 4m`. */
function gateFailedSteps(log: string): string[] {
  const m = /gate failed: (.+?) in \S+$/m.exec(log)
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : []
}

/** The lines the gate printed for a failed step, between its
 *  `--- <step> (last lines) ---` and `--- end <step> ---`; none when it did not. */
function stepTail(lines: readonly string[], step: string): string[] {
  const start = lines.findIndex((l) => l.trim() === `--- ${step} (last lines) ---`)
  if (start < 0) return []
  const end = lines.findIndex((l, i) => i > start && l.trim() === `--- end ${step} ---`)
  return lines.slice(start + 1, end < 0 ? undefined : end)
}

/** The line a red test row's tail lists its failed tests under (scripts/gate.ts `failedTests` writes it). */
export const FAILED_TESTS_HEAD = "failed tests (vitest's report):"

/** The failed tests a gate's log names from vitest's report, each "file > test name"; none when it lists none. */
export function failedTestsOf(log: string): string[] {
  const lines = log.split('\n').map((l) => l.replace(/\r/g, ''))
  const start = lines.findIndex((l) => l.trim() === FAILED_TESTS_HEAD)
  if (start < 0) return []
  const out: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (/^FAIL /.test(line)) out.push(line.slice(5).trim())
    else if (!/^\s+\S/.test(line)) break
  }
  return out
}

const MAX_DETAIL = 160

/** The gate's own lines, which say the step and its time, never the error:
 *  its header, a step's `› ` or mark line, its last `gate passed`/`gate failed:` line. */
function isGateOwnLine(line: string): boolean {
  return /^\s*[›✓✗■·–] \S/.test(line) || /^gate(?::| passed\b| failed\b)/.test(line.trim())
}

/** A red gate step's one line, for the step's detail and the notice: the
 *  step the gate names as failing and its first error line ("vitest:
 *  src/x.test.ts > name"), or the line alone when nothing finer than the
 *  row's own step failed ("src/x.ts(12,3): error TS2322 …" on Typecheck,
 *  "fatal: not a git repository" on Release): the row's name is never said
 *  again in its detail. The step is the gate's `✗ <step>` line, else its
 *  final `gate failed:` line; the line is the first error line of that
 *  step's printed tail, else `firstError` (what the runner saw first while
 *  the run streamed, kept past the tail), else the log's first error line,
 *  else its last line that is not the gate's own. Never a duration: the
 *  board's time column has it. */
export function gateFailureDetail(step: GateStep, log: string, firstError?: string | null): string {
  const lines = log
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.replace(/\r/g, ''))
  const named = step === 'gate' ? failedGateStep(log) : null
  const tail = named ? stepTail(lines, named) : []
  const line = (
    tail.find(isErrorLine) ??
    (firstError?.trim() || null) ??
    lines.find(isErrorLine) ??
    tail.find((l) => l.trim()) ??
    lines.findLast((l) => l.trim() && !isGateOwnLine(l)) ??
    ''
  ).trim()
  if (!line) return named ? `${named} failed` : 'failed'
  // A test runner's own mark ("FAIL", "×") and a test's time say what the
  // row's failed glyph and time column say already.
  const said = /^(?:FAIL|×|✖)\s/.test(line) ? line.replace(/^\S+\s+/, '').replace(/\s+\d+(?:\.\d+)?\s?m?s$/, '') : line
  const text = said.length > MAX_DETAIL ? `${said.slice(0, MAX_DETAIL - 1)}…` : said
  return named ? `${named}: ${text}` : text
}

/** The last `n` non-empty lines of a log. */
export function logTail(log: string, n: number): string {
  return log
    .split('\n')
    .filter((l) => l.trim())
    .slice(-n)
    .join('\n')
}

// ── the master's tool (apptools.ts; scripts/app-mcp-bridge.mjs copies these) ──

export const BATCH_GATE_TOOL_NAME = 'batch_gate'
export const BATCH_GATE_TOOL_DESCRIPTION =
  "Run the batch's gate once now on the merged tree, then its release. Master threads only, after children landed through merge_branch (unlanded ones are left out). The gate (`bun run gate --tier commit`) waits in the host's gate queue; when green, the release train tags release-N. It answers at once: end your turn, and a <batch-report> says how it ended (\"passed in 4m 12s, release-N tagged\", or \"FAILED at <step>\" with the log tail: fix on a child branch, land it, call again). A call while it runs answers where it stands. Refused when your steps name no gate."
export const BATCH_GATE_PARAMS = {
  notes: "The release's one-line notes. Defaults to this thread's title followed by the landed children's commit subjects.",
  release: 'Tag the release after a green gate. Default true; false runs the gate alone.'
}

export const DEPLOY_WATCH_TOOL_NAME = 'deploy_watch'
export const DEPLOY_WATCH_TOOL_DESCRIPTION =
  "Instead of polling host.deployStatus: answers at once where the box's deploy stands, and while one runs a <batch-report> tells you how it ended, across its restart too. Master threads only; call it once the deploy starts, then end your turn."

export const BATCH_RULES_TOOL_NAME = 'batch_rules'
export const BATCH_RULES_TOOL_DESCRIPTION =
  "Read or set what the app does when every thread of your batch is done. Only a master thread may call it. With no field it answers the rules as they stand; with fields it sets those and keeps the rest. Set them when you open a batch and state them to the person in one line. `steps` is the whole list, in order: the built-in kinds land, gate (bun run gate --tier commit on the project head), release (scripts/release.ts: the tag, pushed), publish (the Mac's release job) and deploy (the box's deploy trigger), and `shell` steps of your own (a build, a deploy to a dev server, a smoke test: `run` through the login shell in `cwd`, default the project checkout; exit 0 passes). Write the steps that fit the project: a Minecraft plugin wants build, deploy to the dev server, smoke test; this app wants gate, release, publish, deploy. Default: land, gate, release. The app runs them in order on the host's gate queue when the last thread is done (idle after a turn, done, archived or deleted; one that errored or stopped blocks the end and you are told); a red step stops the rest and you are told; a new landing runs them again."
export const BATCH_RULES_PARAMS = {
  land: "as-they-finish: merge_branch fast-forwards each thread's branch as it lands. all-at-once: merge_branch answers HELD and records the branch; the app merges them in landing order at the end.",
  steps: "The whole list in order. Each: { id (unique, letters/digits/dots/dashes), name (what the board shows), kind: land | gate | release | publish | deploy | shell, run (shell only: the command line), cwd (shell only: default the project checkout), when: all-done (default) | each-landing (shell only: run again after every landing) }. One step per built-in kind; a list without a land step gets one at the front.",
  then: "notify: a notice row on this thread and a wake. archive-children: the same, and every done thread of the batch archived.",
  summary: "One line in your words, e.g. \"Land all seven, gate once, release, then tell me\".",
  startAgainAfter: "Minutes (10 to 1440) a thread's computer may stay offline before the app starts it again elsewhere by itself, as restart_elsewhere does; null turns it off (the default). Set it only when he asks.",
  standing: "His standing rules; the app gives them to every batch thread, never copy them into a brief: { recipe: { planner|implementer|prototype|research|computer: { model, reasoning, context1m, provider? } }, review: { opus, sol: pass scores 0-10, rounds } (0: no reviews), tests: touched|suite, ask: never|interview, lines: [his words] }. Omitted fields and review parts stay; null lets a field follow the master above, or the default. Record a rule he states for the batch and say it back."
}

export const ADOPT_THREAD_TOOL_NAME = 'adopt_thread'
export const ADOPT_THREAD_TOOL_DESCRIPTION =
  "Bring an existing root thread of this host into your batch: it takes your id as its master, and you as its starter when it had none, so its settles reach you and it counts toward the batch's end. Refused for a master thread, a subagent, an archived thread or a thread of another batch."
export const ADOPT_THREAD_PARAMS = {
  threadId: "The thread to adopt (app_list_threads shows ids)."
}

export const NEEDS_YOU_TOOL_NAME = 'needs_you'
export const NEEDS_YOU_TOOL_DESCRIPTION =
  "Master only. Own each act only he can do. Use title to raise (five max), check when possible, clear as soon as met or moot and all by batch end. No args lists. Never for work you can do, nor a question or choice: decide those; a rule to ask him nothing holds."
export const NEEDS_YOU_PARAMS = {
  title: 'What he must do, 60 characters at most, starting with the verb: "Enter the code Apple sent to your phone".',
  detail: 'Where or by when, 80 characters at most.',
  expiresInMinutes: 'Drop the item on its own after this many minutes (a code that lapses).',
  check: 'Cheap read-only shell command in this folder every minute. Exit 0 clears. Unfenced full access only.',
  clear: 'The id of an item to clear, as the raise answered it.'
}

export const MOVE_THREAD_TOOL_NAME = 'move_thread'
export const MOVE_THREAD_TOOL_DESCRIPTION =
  'Move a thread of your batch, at rest, with its branch and changes to another of his computers; it stays in your batch.'
export const MOVE_THREAD_PARAMS = {
  threadId: 'Its id; `<host>:<id>` on another host.',
  to: "The computer's id, from list_hosts."
}

export const ARCHIVE_THREADS_TOOL_NAME = 'archive_threads'
export const ARCHIVE_THREADS_TOOL_DESCRIPTION =
  "Archive threads of your batch: they leave the board and the batch (a running one stops first, a queued one never starts) and stay restorable from the archive. Only a master thread may call it. Pass `which` (done: the finished ones; all: every one) or `threadIds` (batch threads by id, `<host>:<id>` on another host), not both. You cannot delete a thread: deleting is the person's, from the board or the rail; archive instead."
export const ARCHIVE_THREADS_PARAMS = {
  which: 'done: every finished thread of the batch (done, or idle after a completed turn). all: every thread of the batch.',
  threadIds: 'Batch threads to archive by id (list_agents shows them); a thread on another host goes by `<host>:<id>`.'
}

export const RESTART_ELSEWHERE_TOOL_NAME = 'restart_elsewhere'
export const RESTART_ELSEWHERE_TOOL_DESCRIPTION =
  "Start a thread of your batch again on another computer when its own has been offline 10 minutes or more. The new thread starts from the work the box kept at its last settle, uncommitted changes included, with its notes and brief; the old one leaves your batch and stops when its computer is back, its unsent work saved as a patch. Only a master may call it. Minutes since that settle are lost."
export const RESTART_ELSEWHERE_PARAMS = {
  threadId: 'The thread to start again, as `<host>:<id>`.',
  environmentId: 'Where: a host id, or `any` (default) for placement by need, his order and what is open.'
}
