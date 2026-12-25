import { fileOf, shownCommand, wordsOf } from './commandScrub'
import { sizeWords } from './hostLoad'
import type { RunningThing } from './running'

// The words of what is running (docs/agents/what-is-running.md "Names"): what
// a command line runs, the fixed names a job is known by, and the lines a row
// reads, made from a thing's parts so the desktop and the phone say the same.
// The load roll-up (src/main/server/load/rollup.ts) names its costs by the
// first half; the book (src/main/server/running/) by all of it.

export const SHELL = /^(?:\S*\/)?(?:ba|z|da|k|fi)?sh(?:\s|$)/
export const VM = /(?:^|[\\/])qemu-system-[\w.-]+(?:\.exe)?(?:\s|$)/
export const INSTANCE = /(?:^|[\\/])(?:electron|chrome|chromium|chrome-headless-shell|headless_shell|Xvfb)(?:\.exe)?(?:\s|$)/i
const ELECTRON = /(?:^|[\\/])electron(?:\.exe)?(?:\s|$)/i
const XVFB = /(?:^|\/)Xvfb(?:\s|$)/
/** An agent app's own process by its command line: one kept warm has no thread yet. */
export const HARNESS = /(?:^|[\\/])claude(?:\.exe)?(?:\s.*)?\s--output-format\s+stream-json|(?:^|[\\/])codex(?:\.exe)?(?:\s.*)?\sapp-server(?:\s|$)|(?:^|[\\/])muse(?:\.exe)?(?:\s.*)?\sserve(?:\s|$)/
/** Programs that run a script or a package named after them: what they run is the next words, not the program. */
const RUNNERS = new Set(['node', 'bun', 'bunx', 'npx', 'npm', 'pnpm', 'yarn', 'deno', 'python', 'python3', 'uv', 'uvx', 'java'])
/** Programs that only carry another: what a thing is is read off what runs under them. */
const CARRIERS = new Set(['timeout', 'nice', 'ionice', 'env', 'nohup', 'stdbuf', 'time', 'xvfb-run', 'dbus-run-session', 'dbus-daemon', 'taskset', 'setsid', 'unshare', 'sudo', 'script', 'caffeinate', 'tee', 'cat', 'head', 'sort', 'uniq', 'cut', 'sed', 'awk', 'wc', 'tr', 'xargs'])
/** Programs a wait is made of: a loop that sleeps, a file followed. */
const WAITS = new Set(['sleep', 'tail', 'inotifywait', 'watch'])
/** Searches: an agent app's own Grep straight under it is its cost, no thing; under a shell, the model searched. */
const TOOL_HELPERS = new Set(['rg', 'ugrep', 'grep', 'fd', 'find'])

const programName = (args: string): string => fileOf(wordsOf(args)[0] ?? '').replace(/\.exe$/i, '')

/** A shell, or a program that only carries another (`timeout`, `xvfb-run`), waits or searches: it names nothing. */
export const isCarrier = (args: string): boolean => SHELL.test(args) || CARRIERS.has(programName(args)) || WAITS.has(programName(args)) || TOOL_HELPERS.has(programName(args))

/** A search an agent app's own tool runs (ripgrep under Grep). */
export const isToolHelper = (args: string): boolean => TOOL_HELPERS.has(programName(args))

/**
 * What a command line runs, in its own words: the program, and for a runner (node, npx, java…) the next two words
 * that are no flag, which name the script or package. Never the rest, so a file it reads (`tail typecheck.log`) or a
 * folder it works in names nothing.
 */
export function headOf(args: string): string[] {
  const [first = '', ...rest] = wordsOf(args)
  const program = fileOf(first).replace(/\.exe$/i, '')
  if (!RUNNERS.has(program.toLowerCase())) return [program]
  return [program, ...rest.filter((word) => !word.startsWith('-')).slice(0, 2)]
}

/** An MCP server, by what it runs: a program or package named for MCP, or a command whose own word is `mcp` (`convex mcp start`). */
export function isMcpServer(args: string): boolean {
  if (headOf(args).some((word) => /mcp|modelcontextprotocol/i.test(word))) return true
  return wordsOf(args).slice(0, 4).some((word) => word === 'mcp')
}

/** What a process is doing, by its command line; the first that matches names its job. */
const JOBS: [string, RegExp][] = [
  ['Tests', /\bvitest\b|tinypool|\bjest\b|\bbun test\b|\bswift(?:pm)?-test|\bxctest\b/],
  ['Typecheck', /(?:^|[\s/])tsc(?:\s|$)|scripts\/typecheck\.ts|\btypecheck\b/],
  ['Gate', /scripts\/gate\.ts|\brun gate\b/],
  ['Proof', /scripts\/e2e-|\bjourneys\b|docket-walk|\bplaywright\b/],
  ['Previews', /ui[-:]preview/],
  ['Build', /electron-vite build|electron-builder|\bvite build\b|\besbuild\b|\bxcodebuild\b|\bswift-build\b|\bswift-frontend\b|\bcargo\b|\brustc\b/],
  ['Java build', /\bgradle\w*\b|\bmaven\b|(?:^|[\s/])mvn(?:\s|$)|\bjavac\b/],
  ['Java', /(?:^|\/)java(?:\s|$)/],
  ['LibreOffice', /\bsoffice\b/]
]

/** A job's name from what one of its processes runs, or null. */
export function jobName(args: string): string | null {
  const head = headOf(args).join(' ')
  for (const [name, re] of JOBS) if (re.test(head)) return name
  return null
}

/** The program a command line runs, as its file's name: "/usr/bin/java -jar x" is "java". */
export function programOf(args: string): string {
  return fileOf(wordsOf(args)[0] ?? '') || 'unknown'
}

/** A virtual machine's name: the rig's Windows machines by what they are for, any other by kind alone (its own name may say anything). */
export function vmName(args: string): string {
  const name = /\s-name\s+(?:guest=)?([^,\s]+)/.exec(args)?.[1] ?? ''
  if (!/^tc-win/.test(name)) return 'Virtual machine'
  return /standing/.test(name) ? "Work's Windows VM" : 'Windows VM'
}

/** The load list's word for a dev instance or browser. */
export const instanceName = (args: string): string => (ELECTRON.test(args) ? 'Dev instance' : XVFB.test(args) ? 'Xvfb' : 'Browser')

/** What a window is, from the command lines of its group: a proof's, a dev copy, a preview, else an app window. */
export function windowName(members: readonly string[]): string {
  if (members.some((args) => /one-docket-proof|scripts\/e2e-|\bjourneys\b|docket-walk|\bplaywright\b/.test(args))) return 'Proof window'
  if (members.some((args) => /electron-vite(?:\.js)?\s+preview|ui[-:]preview/.test(args))) return 'Preview window'
  if (members.some((args) => /electron-vite(?:\.js)?\s+dev|\brun dev\b/.test(args))) return 'Dev instance'
  return members.some((args) => ELECTRON.test(args)) ? 'App window' : 'Virtual display'
}

/** An agent app by its command line: "Claude Code", "Codex", "Muse"; "Agent app" for one this does not know. */
export function agentWords(args: string): string {
  const program = programName(args).toLowerCase()
  if (program === 'claude') return 'Claude Code'
  if (program === 'codex') return 'Codex'
  if (program === 'muse') return 'Muse'
  if (program === 'cursor-agent') return 'Cursor'
  if (program === 'agy') return 'Antigravity'
  return 'Agent app'
}

/** Programs whose first word is a file they run: `node x/vite build`, `bash wait.sh`. */
const SCRIPT_RUNNERS = new Set(['node', 'nodejs', 'bun', 'deno', 'tsx', 'ts-node', 'python', 'python3', 'ruby', 'perl', 'php', 'sh', 'bash', 'zsh', 'dash'])
const SCRIPT_FILE = /[\\/]|\.(?:[cm]?[jt]sx?|py|rb|pl|php|sh)$/i

/**
 * A command's head with the word that says what it is first (`shownCommand`'s words, scrubbed the same): a runner
 * that runs a file gives way to the file, so "node electron-vite build" reads "electron-vite build" and a cut line
 * still says something. `bun run build` and `bunx vitest run` keep their runner: the next word is no file.
 */
export function headWords(args: string): string {
  const shown = shownCommand(args, 3).split(' ').filter(Boolean)
  if (shown.length < 2 || !SCRIPT_RUNNERS.has(shown[0])) return shown.slice(0, 3).join(' ')
  const words = wordsOf(args)
  let at = 0
  while (at < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[at]) || fileOf(words[at]) === 'env')) at++
  // The first word after the program that is no flag: the file it runs, when it is a file and the one shown second.
  const next = words.slice(at + 1).find((word) => !word.startsWith('-'))
  const runsFile = next !== undefined && SCRIPT_FILE.test(next) && fileOf(next) === shown[1]
  return (runsFile ? shown.slice(1) : shown.slice(0, 3)).join(' ')
}

/**
 * What a group of processes is called and what it runs, read off its command lines, heaviest first. The name is the
 * first job pattern any process that is no carrier matches; with none, null (the caller says what the tool said, else
 * `head`). `head` is the scrubbed words of the first process from the top that is no carrier: what was started.
 */
export function groupWords(heaviestFirst: readonly string[], topDown: readonly string[]): { name: string | null; head: string } {
  const real = heaviestFirst.filter((args) => !isCarrier(args))
  const named = real.find((args) => jobName(args) !== null)
  if (named) return { name: jobName(named), head: headWords(topDown.find((args) => !isCarrier(args) && jobName(args) === jobName(named)) ?? named) }
  const started = topDown.find((args) => !isCarrier(args))
  if (started) return { name: null, head: headWords(started) }
  // Nothing but a shell and what carries: a loop that waits, or a search the model ran.
  const programs = topDown.filter((args) => !SHELL.test(args)).map(programName)
  // A wait says what waits: the script a shell runs (`bash wait-for-slot.sh …`), else what it waits with (`sleep`, `tail gate.log`).
  if (programs.some((p) => WAITS.has(p))) {
    const script = topDown.map((args) => (SHELL.test(args) ? headWords(args) : '')).find((head) => head.includes(' ') || SCRIPT_FILE.test(head))
    return { name: 'Wait', head: script ?? headWords(topDown.find((args) => WAITS.has(programName(args))) ?? '') }
  }
  if (programs.some((p) => TOOL_HELPERS.has(p))) return { name: 'Search', head: '' }
  return { name: null, head: shownCommand(topDown.find((args) => !SHELL.test(args)) ?? topDown[0] ?? '') }
}

/** How long a thing has been up: "<1m", "42m", "3h", "2d". */
export function upWords(since: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000)
  if (minutes < 1) return '<1m'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / (24 * 60))}d`
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** What a service holds that no other row shows: "7.9 GB in swap", "1,489 process slots". */
export function heldWords(detail: Pick<RunningThing['detail'], 'swap' | 'slots'>): string[] {
  // Under a megabyte would read "0 MB".
  return [...(detail.swap && detail.swap >= 1024 ** 2 ? [`${sizeWords(detail.swap)} in swap`] : []), ...(detail.slots ? [`${detail.slots.toLocaleString('en-US')} process ${detail.slots === 1 ? 'slot' : 'slots'}`] : [])]
}

/**
 * A thing's one detail line, from its parts: where or what it is, then how long it has been up. "localhost:5173, 42m",
 * "bun run build, 3m", "Shop, a dev copy, 12m", "2 pages, 12m", "Claude Code, 3 MCP servers". A part that only
 * repeats the name is left out; an ended thing says no age (its sentence does, `endedWords`).
 */
export function detailWords(thing: Pick<RunningThing, 'kind' | 'name' | 'detail' | 'since' | 'state'> & Partial<Pick<RunningThing, 'said' | 'callSure'>>, now: number): string {
  const { detail } = thing
  const parts: string[] = []
  if (detail.port !== undefined) parts.push(`localhost:${detail.port}`)
  const what = detail.what ?? (detail.port === undefined ? detail.head : undefined)
  if (what && what.toLowerCase() !== thing.name.toLowerCase()) parts.push(what)
  // With nothing of its own to say (a wait, a search), the model's words for the call say what it is for: never a guessed tie's.
  else if (parts.length === 0 && thing.said && thing.callSure !== false) parts.push(thing.said)
  if (detail.of) parts.push(detail.of)
  if (detail.pages) parts.push(count(detail.pages, 'page', 'pages'))
  if (detail.helpers) parts.push(count(detail.helpers, 'MCP server', 'MCP servers'))
  parts.push(...heldWords(detail))
  if (thing.state !== 'ended' && thing.kind !== 'agent') parts.push(upWords(thing.since, now))
  return parts.join(', ')
}

/** The sentence of a thing that ended: its reason when one is known, else how and how long ago. "" for one that runs. */
export function endedWords(thing: Pick<RunningThing, 'ended'>, now: number): string {
  const ended = thing.ended
  if (!ended) return ''
  const reason = ended.reason
  if (reason?.kind === 'port-taken') {
    const port = reason.port === undefined ? 'Its port' : `Port ${reason.port}`
    return reason.heldBy ? `${port} is taken by ${reason.heldBy.name} in ${reason.heldBy.threadTitle}` : `${port} is taken`
  }
  if (reason?.kind === 'out-of-memory') return 'Ran out of memory'
  if (reason?.kind === 'disk-full') return 'The disk is full'
  if (reason?.kind === 'not-found') return 'A command it needs was not found'
  if (reason?.kind === 'signal') return reason.signal ? `Killed by ${reason.signal}` : 'Killed'
  if (reason?.kind === 'lost-parent') return 'Swept: lost its parent'
  if (reason?.kind === 'memory-cap') return 'Stopped by the host: over the memory cap for one command'
  const ago = `${upWords(ended.at, now)} ago`
  const how = { finished: 'Finished', failed: 'Failed', stopped: 'Stopped', swept: 'Swept', capped: 'Stopped by the host', gone: 'Ended' }[ended.how]
  return `${how} ${ago}`
}

/**
 * An ended row's one line, when it ended and why (look A): "Ended 2m ago: port 5173 is taken by Vite dev server in
 * Lodge booking", "Swept 2m ago: it lost its parent", "Failed 2m ago" where no reason is known.
 */
export function endedLine(thing: Pick<RunningThing, 'ended'>, now: number): string {
  const ended = thing.ended
  if (!ended) return ''
  const ago = `${upWords(ended.at, now)} ago`.replace('<1m ago', 'just now')
  const reason = ended.reason
  if (reason?.kind === 'lost-parent') return `Swept ${ago}: it lost its parent`
  if (reason?.kind === 'memory-cap') return `Stopped by the host ${ago}: over the memory cap for one command`
  if (!reason) return endedWords(thing, now).replace('<1m ago', 'just now')
  const why = endedWords(thing, now)
  return `Ended ${ago}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`
}

/** A folder as a list may show it: from the project's folder or `~`, never the whole path. */
export function shownFolder(cwd: string, roots: { project?: string | null; home?: string | null }): string {
  const under = (root: string | null | undefined): string | null => (root && (cwd === root || cwd.startsWith(`${root}/`)) ? cwd.slice(root.length + 1) : null)
  const inProject = under(roots.project)
  if (inProject !== null) return inProject || '.'
  const inHome = under(roots.home)
  if (inHome !== null) return inHome ? `~/${inHome}` : '~'
  return fileOf(cwd) || cwd
}
