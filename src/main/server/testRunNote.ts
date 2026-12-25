/**
 * What a test run does not prove, said on its result (drivers/claude.ts, PostToolUse on Bash). Threads chose their tests
 * by the names of what they wrote, passed skipped tests off as usual, and landed on it. A standing rule in the prompt
 * was read and not kept; a line on the result itself is. A command that fails carries none: the CLI reports it by
 * another hook. After a restart the host has forgotten a change until the next one.
 */

/** What the thread has been told about its tests since the last message to it. */
export interface TestNotes {
  /** It has changed something, now or in an earlier turn: until then its tests are not on the way to a landing. */
  changed?: boolean
  /** The tests it chose were spoken of: once a message. */
  chosen?: boolean
  /** How many its last run skipped: said again only when the number changes. */
  skipped?: number
}

export const TESTS_CHOSEN =
  'Those are the tests you chose. Before you land or ask for a review, search the tests for each class and method you changed and the whole repo, scripts and docs too, for each sentence and name you took out: run the tests you had left out, and mend what still says the old words.'
export const testsSkipped = (n: number): string => `${n} test${n === 1 ? ' was' : 's were'} skipped and checked nothing. First find out which, and why; only then land, or call this passed.`

/** What a test runner prints at its end: Maven, vitest, jest, bun, pytest, cargo, and counts of one's own making. */
const RAN = /\bTests?(?: run)?: +\d+, |^\s*Tests? +\d+ (?:pass|fail)|^\s*\d+ pass(?:ed)?$|\b\d+ passed(?:, | in |; )|\b(?:run|tests)\W{1,3}\d+\W+(?:errors|fail\w*)\W{1,3}\d+/im
const SKIPPED = /\b(\d+) skip(?:ped)?\b|\bskip(?:ped|s)?\W{1,3}(\d+)/gi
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

/** The most tests one line of a run says it skipped; null where the text holds no test run. */
const skippedIn = (text: string): number | null => (RAN.test(text) ? Math.max(0, ...[...text.matchAll(SKIPPED)].map((m) => Number(m[1] ?? m[2]))) : null)

/** The lines a shell call's result carries; `notes` is marked with what they say. */
export function testRunNote(command: string, output: string, notes: TestNotes): string | null {
  if (!notes.changed) return null
  const skipped = skippedIn(output)
  const lines: string[] = []
  if (skipped !== null) {
    if (skipped > 0 && notes.skipped !== skipped) lines.push(testsSkipped(skipped))
    notes.skipped = skipped
  }
  if ((skipped !== null || STARTS.test(command)) && !notes.chosen) {
    lines.push(TESTS_CHOSEN)
    notes.chosen = true
  }
  return lines.length ? lines.join('\n') : null
}
