import { readdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/**
 * What a test run does not prove, said on its result (drivers/claude.ts, PostToolUse on Bash). Threads chose their tests
 * by the names of what they wrote, passed skipped tests off as usual, and landed on it. A standing rule in the prompt
 * was read and not kept; a line on the result itself is. A command that fails carries none: the CLI reports it by
 * another hook. After a restart the host has forgotten a change until the next one.
 *
 * Read once at the start of a long turn it was forgotten by the landing, so it is said again after `SAID_AGAIN` calls. And
 * a review or landing sent in one message with the test run that carries it is held (`unreadNote`): the thread had asked
 * before it could read what its tests said.
 */

/** What the thread has been told about its tests since the last message to it. */
export interface TestNotes {
  /** It has changed something, now or in an earlier turn: until then its tests are not on the way to a landing. */
  changed?: boolean
  /** Its calls since the last message to it. */
  calls?: number
  /** `calls` when the tests it chose were last spoken of: once a message, and again once that is `SAID_AGAIN` calls back. */
  chosen?: number
  /** How many its last run skipped: said again only when the number changes. */
  skipped?: number
  /** The model message whose test run last carried a line: a later one has read it. */
  saidIn?: string
}

export const SAID_AGAIN = 30

export const TESTS_CHOSEN =
  'Those are the tests you chose. Before you land or ask for a review, search the tests for each class and method you changed and the whole repo, scripts and docs too, for each sentence and name you took out: run the tests you had left out, and mend what still says the old words.'
export const testsSkipped = (n: number): string => `${n} test${n === 1 ? ' was' : 's were'} skipped and checked nothing. First find out which, and why; only then land, or call this passed.`

export const HELD = "Not started: you sent this in one message with a test run, and that run's result says what to do first. Read it, do that, then call this again."
/** The calls a line on a test run stands before. */
export const LANDS = 'mcp__app__review_request|mcp__app__merge_branch'

/** What a test runner prints at its end: Maven, vitest, jest, bun, pytest, cargo, and counts of one's own making. */
const RAN = /\bTests?(?: run)?: +\d+, |^\s*Tests? +\d+ (?:pass|fail)|^\s*\d+ pass(?:ed)?$|\b\d+ passed(?:, | in |; )|\b(?:run|tests)\W{1,3}\d+\W+(?:errors|fail\w*)\W{1,3}\d+/im
/** A count of skipped tests, the word before its number or after it. */
const SKIPPED_AFTER = /\bskip(?:ped|s)?[ :="']{1,3}(\d+)/gi
const SKIPPED_BEFORE = /\b(\d+) skip(?:ped)?\b/gi
/** Any count on such a line, one way round and the other. */
const COUNTED = 'tests?|run|total|pass(?:ed)?|fail\\w*|err\\w*|todo|skip(?:ped|s)?'
const WORD_FIRST = new RegExp(`\\b(?:${COUNTED})[ :="']{1,3}\\d+`, 'gi')
const NUMBER_FIRST = new RegExp(`\\b\\d+ (?:${COUNTED})\\b`, 'gi')
/** A command that starts a test run or counts one. */
const STARTS = /-Dtest=|--tests\b|\b(?:vitest|jest|pytest|(?:bun|cargo|go|npm|gradle\w*|mvn\S*)(?: run)? test)\b|[-/_]tests?\.sh\b|Tests run/

/** A shell command that changes files or takes a change in. */
const CHANGES = /\bgit (?:-\S+ \S+ )*(?:commit|am|apply|cherry-pick|rebase|merge)\b|\bsed -i|\bperl -\S*i|\.write(?:_text)?\(|\bwriteFileSync\(|\b(?:cat|tee)\b[^|\n]*>/
/** Output thrown away or sent to another stream (`2>/dev/null`, `&>/dev/null`, `2>&1`): it writes no file. */
const NO_FILE = /(?:&|\d*)>>?\s*\/dev\/null\b|\d*>&(?:\d+|-)/g

/** Any call of the thread: whether it changes something. */
export function noteChange(tool: string, input: { command?: unknown } | null | undefined, notes: TestNotes): void {
  if (/^(?:Edit|Write|NotebookEdit)$/.test(tool) || (tool === 'Bash' && CHANGES.test(String(input?.command ?? '').replace(NO_FILE, '')))) notes.changed = true
}

/**
 * The tests one line says were skipped. "fail 0 skipped 3" can be read two ways: the last count on the line tells whether
 * the word stands first ("tests 12 fail 0 skipped 3") or the number ("3 skipped 12 passed").
 */
export function skippedOn(line: string): number {
  const counts = (re: RegExp): number[] => [...line.matchAll(re)].map((m) => Number(m[1]))
  const end = (re: RegExp): number => Math.max(-1, ...[...line.matchAll(re)].map((m) => m.index + m[0].length))
  const after = counts(SKIPPED_AFTER)
  const before = counts(SKIPPED_BEFORE)
  const wordFirst = !before.length || (after.length > 0 && end(WORD_FIRST) > end(NUMBER_FIRST))
  return Math.max(0, ...(wordFirst ? after : before))
}

/** The most tests one line of a run says it skipped; null where the text holds no test run. */
const skippedIn = (text: string): number | null => (RAN.test(text) ? text.split('\n').reduce((most, line) => Math.max(most, skippedOn(line)), 0) : null)

/** A runner's report files as a command names them: a path with no variable in it, a star in its last part at most. */
const REPORTS = /[^\s'"()`;|&<>=,]*(?:surefire|failsafe)-reports\/[^\s'"()`;|&<>,/]*\.(?:xml|txt)(?![\w.])/g
/** Reports read for one command: a whole suite's, and no more. */
const REPORTS_MAX = 5000

/**
 * The skipped tests in the report files a command names, for a thread that sums them itself and prints bare numbers: read
 * from the same files, in the runner's own field. null where it names none, or none the host can place without a guess.
 */
export async function skippedInReports(command: string, cwd: string): Promise<number | null> {
  // REPORTS walks a long unbroken word (a base64 file) once for each of its letters: seconds of the host's time.
  if (!command.includes('-reports/')) return null
  const files = new Set<string>()
  for (const m of command.matchAll(REPORTS)) {
    if (/[$~{}[\]?]/.test(m[0]) || dirname(m[0]).includes('*')) continue
    // A path of no root stands on the last `cd` before it.
    const cd = [...command.slice(0, m.index).matchAll(/(?:^|[\n;&|(]\s*)cd\s+(['"]?)([^\s'";&|)]+)\1/g)].at(-1)?.[2]
    if (!isAbsolute(m[0]) && cd && /[$~]|^-/.test(cd)) continue
    const at = isAbsolute(m[0]) ? m[0] : resolve(cwd, cd ?? '.', m[0])
    const name = new RegExp(`^${at.slice(dirname(at).length + 1).replace(/[.+^()|\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
    for (const f of await readdir(dirname(at)).catch(() => [])) if (name.test(f) && files.size < REPORTS_MAX) files.add(join(dirname(at), f))
  }
  let sum: number | null = null
  for (const f of files) {
    const text = await readFile(f, 'utf8').catch(() => '')
    const n = f.endsWith('.xml') ? /<testsuite\b[^>]*\bskipped="(\d+)"/.exec(text)?.[1] : /^Tests run: \d+, .*\bSkipped: (\d+)/m.exec(text)?.[1]
    if (n !== undefined) sum = (sum ?? 0) + Number(n)
  }
  return sum
}

/** Whether the test run this very message sent carries a line the thread has not read: what lands or asks for a review waits a call. */
export const unreadNote = (notes: TestNotes, message: string | undefined): boolean => !!message && notes.saidIn === message

/** The lines a shell call's result carries; `notes` is marked with what they say, and in which `message`. */
export async function testRunNote(command: string, output: string, cwd: string, notes: TestNotes, message?: string): Promise<string | null> {
  if (!notes.changed) return null
  const printed = skippedIn(output)
  const reported = await skippedInReports(command, cwd)
  // A sum that says 0 beside reports that say 9 has left something out: the larger.
  const skipped = printed === null ? reported : Math.max(printed, reported ?? 0)
  const lines: string[] = []
  if (skipped !== null) {
    if (skipped > 0 && notes.skipped !== skipped) lines.push(testsSkipped(skipped))
    notes.skipped = skipped
  }
  const calls = notes.calls ?? 0
  if ((skipped !== null || STARTS.test(command)) && (notes.chosen === undefined || calls - notes.chosen >= SAID_AGAIN)) {
    lines.push(TESTS_CHOSEN)
    notes.chosen = calls
  }
  if (!lines.length) return null
  notes.saidIn = message
  return lines.join('\n')
}
