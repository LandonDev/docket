import type { RunningReason } from './running'

// Why a thing ended, read off the end of its output (docs/agents/what-is-running.md
// "Why a thing ended"). The host is not the parent of what a thread runs, so it
// gets no exit code: a reason comes from the agent app's own word, Docket's own
// acts, or this small fixed table. The table reads only the last few lines that
// are not a test runner's report, and only words the shell or a runtime prints
// itself when it stops a program, so a test named for a signal or a port names
// nothing. A tail the table does not know names nothing, and the row says only
// when it ended.

/** How many lines from the end are read: where a shell or runtime says why it stopped. */
export const END_LINES = 5

/** A test runner's own report lines (vitest, jest, bun, mocha, pytest): a title in them is no reason. */
const RUNNER_LINE = /^\s*(?:FAIL|PASS|✓|✔|×|✗|✘|❯|›|→|●|⎯|\d+\)|(?:Test Files|Tests|Suites?|Snapshots|Start at|Duration)\b|=+ .* =+$|(?:FAILED|PASSED|ERROR) \S+::)/

/** What a runtime prints after its error: stack frames, the error's fields, its version. Read past to the error itself. */
const TRAILER_LINE = /^\s+at\s|^\s+[\w$]+:\s|^\s*[{}[\]],?$|^Node\.js v\d|^Emitted '[^']*' event|^Require stack:|^- \/|^\s*\^+\s*$/

const SIGNALS: Record<string, string> = { '9': 'SIGKILL', '15': 'SIGTERM', '6': 'SIGABRT', '11': 'SIGSEGV', '137': 'SIGKILL', '143': 'SIGTERM', '134': 'SIGABRT', '139': 'SIGSEGV' }

/** Each rule reads one line, and the line nearest the end that a rule knows wins. */
const RULES: [RegExp, (m: RegExpExecArray) => RunningReason][] = [
  // Node's own listen error, Vite's and Next's own words, Python's.
  [/^(?:Error: )?listen EADDRINUSE: address already in use \S*?:(\d{2,5})$/, (m) => ({ kind: 'port-taken', port: Number(m[1]) })],
  [/^(?:\S+ )?(?:Error: )?Port (\d{2,5}) is (?:already )?in use\b/, (m) => ({ kind: 'port-taken', port: Number(m[1]) })],
  [/^OSError: \[Errno (?:48|98)\] Address already in use$/, () => ({ kind: 'port-taken' })],
  // V8's own last words, Java's and Python's.
  [/^FATAL ERROR: .*JavaScript heap out of memory$/, () => ({ kind: 'out-of-memory' })],
  [/^(?:Exception in thread "[^"]*" )?java\.lang\.OutOfMemoryError\b/, () => ({ kind: 'out-of-memory' })],
  [/^MemoryError\b/, () => ({ kind: 'out-of-memory' })],
  // A write the disk refused.
  [/^(?:\S+: )*(?:Error: )?ENOSPC: no space left on device\b/, () => ({ kind: 'disk-full' })],
  [/: No space left on device$/, () => ({ kind: 'disk-full' })],
  // The shell's own words for a command it could not find.
  [/^(?:\S+: )?(?:line \d+: )?[^\s:]+: command not found$/, () => ({ kind: 'not-found' })],
  [/^zsh: command not found: \S+$/, () => ({ kind: 'not-found' })],
  // The shell's own words for a program a signal stopped, and the exit codes of one.
  [/^(?:(?:\S+: )?line \d+: +\d+ (Killed|Terminated)\s+.*|(Killed|Terminated))$/, (m) => ({ kind: 'signal', signal: (m[1] ?? m[2]) === 'Killed' ? 'SIGKILL' : 'SIGTERM' })],
  // A tool's own line, whole: never one that quotes (an assertion's expected text) or an error type's message.
  [/^(?!\w*Error\b)[^'"`]*\bterminated by signal (SIG[A-Z]+|\d+)$/, (m) => ({ kind: 'signal', signal: SIGNALS[m[1]] ?? m[1] })],
  [/^(?!\w*Error\b)[^'"`]*\bexit(?:ed with)? (?:code|status) (137|143)$/, (m) => ({ kind: 'signal', signal: SIGNALS[m[1]] })]
]

/** The reason the end of an output gives; null for none. */
export function endReason(output: string): RunningReason | null {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '' && !RUNNER_LINE.test(line) && !TRAILER_LINE.test(line))
    .slice(-END_LINES)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    for (const [re, make] of RULES) {
      const m = re.exec(line)
      if (m) return make(m)
    }
  }
  // Node's top-level error for a module that is not there, when it is the last error the output printed.
  const lastError = [...lines].reverse().find((line) => /^\s*(?:\w*Error|Error)\b/.test(line))
  if (lastError && /^\s*Error: Cannot find module '[^']+'/.test(lastError)) return { kind: 'not-found' }
  return null
}
