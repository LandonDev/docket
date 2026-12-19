import type { RunningReason } from './running'

// Why a thing ended, read off the tail of its output (docs/agents/what-is-running.md
// "Why a thing ended"). The host is not the parent of what a thread runs, so it
// gets no exit code: a reason comes from the agent app's own word, Docket's own
// acts, or this small fixed table. A tail the table does not know names nothing,
// and the row says only when it ended.

const TABLE: [RegExp, (m: RegExpExecArray) => RunningReason][] = [
  // Node's EADDRINUSE, Vite's and Next's own words, Python's and Go's.
  [/EADDRINUSE[^\n]*?:(\d{2,5})\b/, (m) => ({ kind: 'port-taken', port: Number(m[1]) })],
  [/[Pp]ort (\d{2,5}) is (?:already )?in use/, (m) => ({ kind: 'port-taken', port: Number(m[1]) })],
  [/address already in use[^\n]*?:(\d{2,5})\b/i, (m) => ({ kind: 'port-taken', port: Number(m[1]) })],
  [/EADDRINUSE|[Aa]ddress already in use/, () => ({ kind: 'port-taken' })],
  [/JavaScript heap out of memory|MemoryError|OutOfMemoryError|Cannot allocate memory|out of memory/i, () => ({ kind: 'out-of-memory' })],
  [/ENOSPC|No space left on device/, () => ({ kind: 'disk-full' })],
  [/command not found|Cannot find module|ERR_MODULE_NOT_FOUND|No such file or directory \(os error 2\)/, () => ({ kind: 'not-found' })],
  [/\b(SIGKILL|SIGTERM|SIGSEGV|SIGABRT)\b/, (m) => ({ kind: 'signal', signal: m[1] })]
]

/** The reason a tail of output gives, the last that matches winning (a later line is nearer the end); null for none. */
export function endReason(tail: string): RunningReason | null {
  let best: { at: number; reason: RunningReason } | null = null
  for (const [re, make] of TABLE) {
    const global = new RegExp(re.source, `${re.flags.replace('g', '')}g`)
    for (let m = global.exec(tail); m; m = global.exec(tail)) {
      if (!best || m.index > best.at) best = { at: m.index, reason: make(m) }
      if (m[0] === '') global.lastIndex++
    }
  }
  return best?.reason ?? null
}
