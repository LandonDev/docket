import { unwrapBashCommand } from './bashMarks'

/**
 * What a thread is running, in words a person reads at a glance
 * (docs/agents/background-work-and-watching.md "The words"). A busy thread
 * says what runs ("Running the whole suite"), what it waits on ("Waiting
 * for test.log", "Waiting on Review the payment flow") or where its
 * landing stands ("Landing, behind 2 in the queue"): never "Watching", and
 * never the loop a model wrote to wait when the thing it waits for can be
 * named. Pure: the host composes with these, every client draws the result.
 */

/** A shell command by its shape: what kind of work it is and which files it writes or reads. */
export interface CommandShape {
  /** It waits for something else: a loop that sleeps, or a bare sleep. */
  waiter: boolean
  /** It follows a file as it grows (`tail -f`). */
  follower: boolean
  /** Files it sends its output to (redirects, `tee`), as written; a relative one after a `cd` or `pushd` is written
   *  under that folder ("$OLDPWD/x.log" where the folder cannot be told, which names no file). */
  writes: string[]
  /** Of those, the ones it adds to rather than writes over (`>>`, `tee -a`): what was in them before is not its own. */
  appends: string[]
  /** Where its standard output is sent away from its own output (`>`, `1>`, `&>`), devices too ("/dev/null"), in
   *  the same form: its own output says nothing of its work when the host cannot read any of these. */
  stdout: string[]
  /** Files it reads to decide or to show (a waiter's `grep`, a follower's `tail`), as written. */
  watches: string[]
  /** A bare `sleep`: its seconds. */
  sleeps?: number
  /** The program it runs, cut at its first option: "bunx vitest run". */
  program?: string
}

const PATH_WORD = `(?:"[^"\\n]+"|'[^'\\n]+'|[^\\s;&|<>()"'\`]+)`
const REDIRECT = new RegExp(`(?:^|[\\s;&|(])([12]?>>?|&>>?)\\s*(${PATH_WORD})`, 'g')
const TEE = new RegExp(`\\btee\\s+(-a\\s+)?(${PATH_WORD})`, 'g')
/** A change of folder that later relative paths are under: `cd x`, `pushd x`, a bare `cd` (home). */
const CD = new RegExp(`(?:^|[\\s;&|(])(?:cd|pushd)(?:[ \\t]+(${PATH_WORD}))?(?=[ \\t]*(?:&&|\\|\\||;|\\n|$))`, 'g')
/** A word that reads as a file a wait could watch: a path, or a name with a log-like ending. */
const FILE_WORD = /^(?:~|\.{1,2})?(?:\/[\w.@%+$-]+)+$|^[\w.@%+$/-]+\.(?:log|txt|out|err|md|json|jsonl|status|done|lock|pid|output)$/
const BARE_SLEEP = /^\s*sleep\s+(\d+(?:\.\d+)?)([smh]?)\s*$/
/** Words in front of a program that are not the program: a queue, a clock, a priority, an environment. */
const WRAPPER = /^(?:time|nohup|exec|env|nice|ionice|command|sudo)$|\/heavy$|^heavy$/
/** Wrappers that take a value of their own before the program: `timeout 900`, `flock /tmp/x.lock`. */
const WRAPPER_WITH_VALUE = /^(?:timeout|flock)$/
/** Wrappers whose values ride on their options: `taskset -c 0-5`. */
const WRAPPER_WITH_OPTIONS = /^(?:taskset)$/

/**
 * The most of a command, and of a label, any reading here takes. These run on the host's main thread at every look
 * at a thread (its status line, what it runs): a command is read for its shape, which its first lines say, and a
 * label is a line. On 2026-12-07 the loop test below was a pattern that took 40 s on a 56 KB command and hours on a
 * few hundred: every reading is now linear in what it reads, and what it reads is cut to these.
 */
export const COMMAND_READ_MAX = 16_384
export const LABEL_READ_MAX = 1_024
const headOf = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text)

/** A loop keyword, then `do` after it, then `sleep` after that: a shell loop that waits. One pass over the text. */
function loopsWithSleep(command: string): boolean {
  const loop = /\b(?:until|while|for)\b/g
  if (!loop.exec(command)) return false
  const doWord = /\bdo\b/g
  doWord.lastIndex = loop.lastIndex
  if (!doWord.exec(command)) return false
  const sleep = /\bsleep\b/g
  sleep.lastIndex = doWord.lastIndex
  return sleep.test(command)
}

/** A `tail` with a follow flag (`-f`, `-F`, `-n 50 -f`) in one part of a pipeline or list. Each part is read once. */
function follows(command: string): boolean {
  for (const part of command.split(/[|;&\n]/)) {
    const at = part.search(/\btail\b/)
    if (at >= 0 && /\s-[A-Za-z0-9]*[fF]\b/.test(part.slice(at + 4))) return true
  }
  return false
}

/** The command as the model wrote it: the guard's marks cut, and a `bash -lc '…'` a harness wraps it in opened. */
export function plainCommand(raw: string): string {
  const command = unwrapBashCommand(headOf(raw, COMMAND_READ_MAX)).trim()
  const wrapped = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command)
  return wrapped ? wrapped[2].trim() : command
}

function bare(word: string): string {
  return word.replace(/^(["'])(.*)\1$/, '$2')
}

/** Whether a redirect target is a file a person could read: not a device, not a descriptor copy. */
function isFileTarget(path: string): boolean {
  return !!path && !path.startsWith('/dev/') && !path.startsWith('&') && !/^\d+$/.test(path)
}

/** Whether a stdout target takes the output away from the command's own: a file or a sink, not another descriptor. */
function sendsAway(path: string): boolean {
  return !!path && !path.startsWith('&') && !/^\d+$/.test(path) && !/^\/dev\/(?:stdout|stderr|fd\/[12])$/.test(path)
}

function unique(list: string[]): string[] {
  return [...new Set(list)]
}

/** The program a command runs, cut at its first option, redirect or joiner: "bunx vitest run"; undefined when it has none to name. */
function programOf(command: string): string | undefined {
  // The last simple command of a leading `cd x && …` chain is the work; the first of anything else.
  let line = command.split('\n').find((l) => l.trim() && !l.trim().startsWith('#'))?.trim() ?? ''
  for (let m = /^(?:cd|export|set|source|\.)\s[^;&|]*(?:&&|;)\s*/.exec(line); m; m = /^(?:cd|export|set|source|\.)\s[^;&|]*(?:&&|;)\s*/.exec(line)) line = line.slice(m[0].length)
  const words = line.replace(/^[({]\s*/, '').split(/\s+/)
  const out: string[] = []
  for (let i = 0; i < words.length && out.length < 3; i++) {
    const w = words[i]
    if (!out.length) {
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || WRAPPER.test(w)) continue
      if (WRAPPER_WITH_VALUE.test(w) || WRAPPER_WITH_OPTIONS.test(w)) {
        // Skip the wrapper, its options (a short one takes the word after it) and, for `timeout` and `flock`, its one value.
        while (i + 1 < words.length && words[i + 1].startsWith('-')) i += words[i + 1].length === 2 ? 2 : 1
        if (WRAPPER_WITH_VALUE.test(w)) i++
        continue
      }
      if (w.startsWith('-')) continue
    }
    if (!w || /^[-|&;<>(){}]/.test(w) || /^\d?>/.test(w) || w.includes('$(') || w.startsWith('"') || w.startsWith("'")) break
    out.push(out.length ? w : (w.split('/').pop() ?? w))
  }
  return out.length ? out.join(' ') : undefined
}

const WORD = new RegExp(PATH_WORD, 'g')
/** Words in front of a command in a loop or a condition: not the program. */
const LEAD_WORD = /^(?:until|while|if|then|do|else|elif|!|\[\[|time)$/
/** The search and read forms whose every option the host can tell from an operand: a known flag, or a known option
 *  with its value. Any other option (`--glob '*.log'`, `--include`, a program not listed) makes the part name no file:
 *  the wait shows its own Output rather than a guess. */
const SEARCHES = /^(?:grep|egrep|fgrep)$/
const SEARCH_FLAGS = /^-[qsiEFHhlLnvwxcrIaoz]+$|^--(?:quiet|silent|ignore-case|fixed-strings|extended-regexp|line-buffered|count|invert-match|word-regexp|line-regexp)$/
const SEARCH_VALUE = /^-m$|^--max-count$/
const SEARCH_JOINED = /^-m\d+$|^--max-count=\d+$/
const SEARCH_PATTERN = /^-e$|^--regexp$/
const READERS = /^(?:tail|head|cat)$/
const READER_FLAGS = /^-[fFq]+$|^--(?:follow|retry|quiet)$|^--follow=(?:name|descriptor)$|^-[nc]\+?\d+$|^--(?:lines|bytes)=\+?\d+$/
const READER_VALUE = /^-[nc]$|^--(?:lines|bytes)$/

/** The words a command reads as files: a search's files after its pattern, a test's operand (`[ -f F ]`), a reader's
 *  files (`tail -f F`, `cat F`), each only in a form whose every option is known. One pass over its parts. */
function fileOperands(command: string): string[] {
  const out: string[] = []
  for (const part of command.split(/[;|&\n()]/)) {
    const words = [...part.matchAll(WORD)].map((m) => bare(m[0]))
    let i = 0
    while (i < words.length && LEAD_WORD.test(words[i])) i++
    const program = words[i]?.split('/').pop() ?? ''
    const args = words.slice(i + 1)
    const found: string[] = []
    let known = true
    if (program === '[' || program === 'test') {
      for (let k = 0; k < args.length - 1; k++) if (/^-[efsrdwxLh]$/.test(args[k])) found.push(args[k + 1])
    } else if (SEARCHES.test(program)) {
      let pattern = false
      for (let k = 0; k < args.length && known; k++) {
        const a = args[k]
        if (SEARCH_PATTERN.test(a)) {
          pattern = true
          k++
        } else if (SEARCH_VALUE.test(a)) k++
        else if (SEARCH_FLAGS.test(a) || SEARCH_JOINED.test(a)) continue
        else if (a.startsWith('-')) known = false
        else if (!pattern) pattern = true
        else found.push(a)
      }
    } else if (READERS.test(program)) {
      for (let k = 0; k < args.length && known; k++) {
        const a = args[k]
        if (READER_VALUE.test(a)) k++
        else if (READER_FLAGS.test(a)) continue
        else if (a.startsWith('-')) known = false
        else found.push(a)
      }
    }
    if (known) out.push(...found)
  }
  return out
}

/** Read a command's shape. A heuristic: it never fails, and what it cannot read is plain work with no files. */
export function commandShape(raw: string): CommandShape {
  const command = plainCommand(raw)
  const sleep = BARE_SLEEP.exec(command)
  if (sleep) {
    const unit = sleep[2] === 'h' ? 3600 : sleep[2] === 'm' ? 60 : 1
    return { waiter: true, follower: false, writes: [], appends: [], stdout: [], watches: [], sleeps: Number(sleep[1]) * unit }
  }
  // Each redirect's target, under the folder the command moved to before it (one pass, the cds in order).
  const cds = [...command.matchAll(CD)].map((m) => ({ at: m.index ?? 0, to: m[1] === undefined ? '~' : bare(m[1]) }))
  let dir = ''
  let next = 0
  const under = (at: number, target: string): string => {
    for (; next < cds.length && cds[next].at < at; next++) {
      const to = cds[next].to === '-' ? '$OLDPWD' : cds[next].to
      dir = !dir || /^[/~$]/.test(to) ? to : `${dir}/${to}`
    }
    return !dir || /^[/~$&]/.test(target) || /^\d+$/.test(target) ? target : `${dir.replace(/\/+$/, '')}/${target}`
  }
  const targets = [
    ...[...command.matchAll(REDIRECT)].map((m) => ({ at: m.index ?? 0, op: m[1], path: bare(m[2]) })),
    ...[...command.matchAll(TEE)].map((m) => ({ at: m.index ?? 0, op: m[1] ? 'tee -a' : 'tee', path: bare(m[2]) }))
  ]
    .sort((a, b) => a.at - b.at)
    .map((t) => ({ ...t, path: under(t.at, t.path) }))
  const writes = unique(targets.map((t) => t.path).filter(isFileTarget))
  const appends = unique(targets.filter((t) => t.op.endsWith('>>') || t.op === 'tee -a').map((t) => t.path).filter(isFileTarget))
  const stdout = unique(targets.filter((t) => !t.op.startsWith('2') && !t.op.startsWith('tee') && sendsAway(t.path)).map((t) => t.path))
  const follower = follows(command)
  const waiter = !follower && loopsWithSleep(command)
  // Only a file the command reads as a file (a grep's files, a test's operand, a tail's file): a word of a search
  // pattern that looks like a file name is no file it watches.
  const watches =
    waiter || follower
      ? unique(fileOperands(command).filter((w) => FILE_WORD.test(w) && !writes.includes(w) && !/^(?:\/usr|\/bin|\/opt|\/dev)\//.test(w) && !/\/(?:bin|sbin)\/[^/]+$/.test(w)))
      : []
  const program = waiter || follower ? undefined : programOf(command)
  return { waiter, follower, writes, appends, stdout, watches, ...(program ? { program } : {}) }
}

/** A file's name as a row says it: the last part of its path. */
export function fileName(path: string): string {
  return path.split('/').pop() || path
}

/** Seconds as a short wait: "45s", "5m", "2h". */
function shortSpan(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  return `${Math.round(seconds / 3600)}h`
}

/** The longest name a command gets from its own text. */
const COMMAND_NAME_MAX = 48

function cut(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const head = t.slice(0, max)
  const space = head.lastIndexOf(' ')
  return `${(space > max / 2 ? head.slice(0, space) : head.slice(0, max - 1)).trimEnd()}…`
}

/**
 * A name for a command the model gave no label: the thing it waits for or
 * the program it runs, never the loop ("Waiting for test.log", "Following
 * local.log", "Waiting 45s", "Running bunx vitest run (suite10.log)").
 */
export function commandName(raw: string): string {
  const shape = commandShape(raw)
  if (shape.sleeps !== undefined) return `Waiting ${shortSpan(shape.sleeps)}`
  if (shape.follower) return shape.watches[0] ? `Following ${fileName(shape.watches[0])}` : 'Following a log'
  if (shape.waiter) {
    if (shape.watches[0]) return `Waiting for ${fileName(shape.watches[0])}`
    // A loop that asks an address until it answers waits for that address.
    const host = /\bhttps?:\/\/([A-Za-z0-9.-]+(?::\d+)?)/.exec(plainCommand(raw))?.[1]
    return host ? `Waiting for ${host}` : 'Waiting in a loop'
  }
  const log = shape.writes[0] ? ` (${fileName(shape.writes[0])})` : ''
  if (shape.program) return `Running ${shape.program}${log}`
  const line = plainCommand(raw).split('\n')[0] ?? ''
  return line ? `Running ${cut(line, COMMAND_NAME_MAX)}` : 'Running a command'
}

/** Whether a label is a command the CLI used for want of a description: wrapped by the guard, or the command itself. */
export function isCommandLabel(label: string, command?: string): boolean {
  const l = headOf(label.trim(), COMMAND_READ_MAX)
  if (!l) return true
  if (unwrapBashCommand(l) !== l) return true
  const c = command ? unwrapBashCommand(headOf(command, COMMAND_READ_MAX)).trim() : ''
  if (!c) return false
  const first = c.split('\n')[0]?.trim() ?? ''
  return l === c || l === first || (l.length >= 20 && c.startsWith(l.replace(/…$/, '')))
}

/** A label says in passing that it runs in the background: the row is already that. Read off a label whose end
 *  is trimmed first: a pattern that both starts and ends with a run of spaces is cubic on a label of spaces. */
const BACKGROUND_NOTE = /(?:\s*\((?:tracked )?background\)|,?\s+in (?:the )?background)$/i
const withoutNote = (label: string): string => headOf(label, LABEL_READ_MAX).trimEnd().replace(BACKGROUND_NOTE, '')

/** A task's label as a row reads it: the model's description, else a name from its command. */
export function runLabel(description: string | undefined, command: string | undefined): string {
  const given = description?.trim() ?? ''
  if (given && given !== 'background task' && !isCommandLabel(given, command)) return withoutNote(given) || given
  const text = command?.trim() || given
  return text && text !== 'background task' ? commandName(text) : 'background task'
}

/** An imperative first word and the form it takes in a status line. */
const TURNED: Record<string, string> = {
  run: 'Running',
  rerun: 'Running',
  start: 'Running',
  restart: 'Running',
  launch: 'Running',
  execute: 'Running',
  wait: 'Waiting',
  watch: 'Watching',
  build: 'Building',
  rebuild: 'Rebuilding',
  serve: 'Serving',
  poll: 'Polling',
  follow: 'Following',
  tail: 'Following',
  monitor: 'Monitoring',
  install: 'Installing',
  test: 'Testing',
  check: 'Checking',
  deploy: 'Deploying',
  push: 'Pushing',
  queue: 'Queueing',
  keep: 'Keeping',
  read: 'Reading',
  find: 'Finding',
  // The verbs a model's description of a command most often begins with. One not here keeps its label after
  // "Running": a word that is as often a name as a verb (release, bundle, format, time) is left out on purpose.
  count: 'Counting',
  print: 'Printing',
  sleep: 'Sleeping',
  compile: 'Compiling',
  generate: 'Generating',
  create: 'Creating',
  make: 'Making',
  download: 'Downloading',
  upload: 'Uploading',
  fetch: 'Fetching',
  pull: 'Pulling',
  clone: 'Cloning',
  copy: 'Copying',
  move: 'Moving',
  remove: 'Removing',
  delete: 'Deleting',
  clean: 'Cleaning',
  clear: 'Clearing',
  list: 'Listing',
  show: 'Showing',
  search: 'Searching',
  grep: 'Searching',
  verify: 'Verifying',
  validate: 'Validating',
  lint: 'Linting',
  typecheck: 'Typechecking',
  package: 'Packaging',
  publish: 'Publishing',
  sign: 'Signing',
  notarize: 'Notarizing',
  measure: 'Measuring',
  render: 'Rendering',
  capture: 'Capturing',
  sync: 'Syncing',
  update: 'Updating',
  upgrade: 'Upgrading',
  migrate: 'Migrating',
  seed: 'Seeding',
  apply: 'Applying',
  commit: 'Committing',
  merge: 'Merging',
  rebase: 'Rebasing',
  compare: 'Comparing',
  diff: 'Comparing',
  get: 'Getting',
  write: 'Writing',
  save: 'Saving',
  open: 'Opening',
  stop: 'Stopping',
  kill: 'Stopping',
  prove: 'Proving',
  try: 'Trying',
  probe: 'Probing',
  inspect: 'Inspecting',
  confirm: 'Confirming',
  ensure: 'Ensuring',
  extract: 'Extracting',
  unpack: 'Unpacking',
  unzip: 'Unpacking',
  convert: 'Converting',
  export: 'Exporting',
  import: 'Importing',
  load: 'Loading',
  boot: 'Booting',
  drive: 'Driving',
  reproduce: 'Reproducing',
  simulate: 'Simulating',
  scan: 'Scanning',
  collect: 'Collecting',
  gather: 'Gathering',
  parse: 'Parsing',
  query: 'Querying',
  ping: 'Pinging',
  connect: 'Connecting',
  send: 'Sending',
  call: 'Calling',
  trigger: 'Triggering',
  soak: 'Soaking',
  prepare: 'Preparing',
  set: 'Setting',
  add: 'Adding',
  fix: 'Fixing',
  edit: 'Editing',
  replace: 'Replacing',
  rename: 'Renaming',
  reset: 'Resetting',
  restore: 'Restoring',
  revert: 'Reverting',
  resolve: 'Resolving',
  review: 'Reviewing',
  retry: 'Retrying',
  repeat: 'Repeating',
  exercise: 'Exercising',
  kick: 'Kicking',
  spin: 'Spinning',
  bring: 'Bringing',
  tear: 'Tearing',
  shut: 'Shutting',
  drop: 'Dropping',
  cut: 'Cutting',
  look: 'Looking',
  sort: 'Sorting',
  tally: 'Tallying'
}

/** First words that mean the item waits for something else and does no work of its own. */
const WAITING_LEADS = new Set(['Waiting', 'Watching', 'Polling', 'Following', 'Monitoring'])

/** A status line in two parts: the lead word, and what it is about. */
export interface RunPhrase {
  lead: string
  about: string
}

/** A lead that already reads as one of ours: "Waiting for test.log", "Running bunx vitest run". */
const SAID = /^(Running|Waiting|Following|Serving|Monitoring|Landing)\s+(.+)$/

/**
 * A label as a status line: its first verb turned ("Run the commit-tier
 * gate" reads "Running" then "the commit-tier gate"; "Wait for M0's passed
 * line" reads "Waiting" then "for M0's passed line"), any other label kept
 * whole after "Running", its first letter lowered when it is a plain word.
 */
export function runPhrase(label: string): RunPhrase {
  const text = withoutNote(label).replace(/\s+/g, ' ').trim()
  if (!text) return { lead: 'Running', about: 'a command' }
  const said = SAID.exec(text)
  if (said) return { lead: said[1], about: said[2] }
  const space = text.indexOf(' ')
  const first = space < 0 ? text : text.slice(0, space)
  const rest = space < 0 ? '' : text.slice(space + 1)
  // "Watch" is said as what it does, never as the state word: a watch for something is a wait, any other a follow.
  if (/^watch(?:ing)?$/i.test(first) && rest) return /^for\b/i.test(rest) ? { lead: 'Waiting', about: rest } : { lead: 'Following', about: rest }
  const turned = TURNED[first.toLowerCase()]
  // "Build 6 server" names a build, it does not ask for one: a verb takes words after it, never a number.
  if (turned && rest && !/^[\d#]/.test(rest)) return { lead: turned, about: rest }
  const plain = /^[A-Z][a-z]+$/.test(first)
  return { lead: 'Running', about: plain ? text[0].toLowerCase() + text.slice(1) : text }
}

/** Whether an item waits for something else: by its command's shape, else by its label's first verb. */
export function isWaiter(item: { label: string; command?: string }): boolean {
  if (item.command) {
    const shape = commandShape(item.command)
    if (shape.waiter || shape.follower) return true
  }
  return WAITING_LEADS.has(runPhrase(item.label).lead)
}

/** Whether an item serves: it prints as it starts and then sits silent for as long as it is up. */
export function isServer(item: { label: string; command?: string }): boolean {
  // By its label: it serves, or it is a server on a port ("Run the tracker's fixture dev server on port 3137").
  // "Build the server" builds one and is no server.
  const label = headOf(item.label, LABEL_READ_MAX)
  if (runPhrase(label).lead === 'Serving' || (/\bserver\b/i.test(label) && /\bport\s+\d{2,5}\b|:\d{4,5}\b/i.test(label))) return true
  const command = item.command ? plainCommand(item.command) : ''
  return /\b(?:next|vite|astro|nuxt|remix)\s+(?:dev|start|preview)\b|\b(?:run|bun|npm|pnpm|yarn)\s+(?:run\s+)?(?:dev|serve|start|preview)\b|\bhttp\.server\b|\bserve\s+-/.test(command)
}

// ── alive or stuck ──────────────────────────────────────────────────────

/** The shortest silence that can be called quiet: builds, type checks and queues sit this long as a matter of course. */
export const QUIET_FLOOR_MS = 10 * 60_000
/** An item that never printed is quiet only past this. */
export const QUIET_NEVER_MS = 30 * 60_000
/** A command with no process this long after its call has not started. */
export const NOT_STARTED_MS = 60_000
/** How many of its own longest gap an item may sit silent before it is quiet. */
export const QUIET_GAP_FACTOR = 3
/** However long its gaps have been, an item silent this long is quiet: one long early gap never hides a later stop. */
export const QUIET_CEILING_MS = QUIET_NEVER_MS

/** What the host has seen of one item's output files. */
export interface RunSeen {
  startedAt: number
  /** It has a file whose growth says it is alive: its own output, or the file a waiter watches. */
  hasFile: boolean
  /** It waits for something else and has no file to watch: silence is its normal. */
  waiterAlone: boolean
  /** When its file last grew; absent when it never has. */
  lastGrowthAt?: number
  /** The longest silence between two growths so far. */
  longestGapMs: number
}

/**
 * Since when an item has been quiet past what is normal for it, or null:
 * its file has not grown for the longer of ten minutes and three times its
 * longest gap so far, thirty minutes at most (and thirty if it never
 * printed); a waiter with no file to watch is never quiet, only old.
 */
export function quietSince(seen: RunSeen, now: number): number | null {
  if (seen.waiterAlone || !seen.hasFile) return null
  if (seen.lastGrowthAt === undefined) return now - seen.startedAt >= QUIET_NEVER_MS ? seen.startedAt : null
  const allowed = Math.min(QUIET_CEILING_MS, Math.max(QUIET_FLOOR_MS, QUIET_GAP_FACTOR * seen.longestGapMs))
  return now - seen.lastGrowthAt >= allowed ? seen.lastGrowthAt : null
}

/** Whole minutes, as an Activity row counts ("<1m", "4m", "2h 5m"). */
function minutes(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000)
  if (m < 1) return '<1m'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
}

/** Output this young is "just now". Longer than the minute the wire holds a last-output time for while a command
 *  prints without a stop (runWatch.ts), so such a command never reads "1m ago" between two refreshes. */
export const FRESH_MS = 90_000

/** What an item's life is, as the wire carries it (events.ts `RunLife`). */
export interface LifeFacts {
  lastOutputAt?: number
  quietSince?: number
  notStarted?: boolean
  /** The file a waiter watches, by name. */
  watches?: string
}

/**
 * One fact about an item's life, for the line under its name: "Not
 * started", "No output for 11m" (quiet), "Last output just now", "Last
 * output 4m ago", "Watches gate.log" (a waiter whose file has not grown
 * yet), "No output yet"; null when there is nothing true to say (the host
 * sees no file of its output: it sends no life at all).
 */
export function lifeWords(life: LifeFacts | undefined, now: number): string | null {
  if (!life) return null
  if (life?.notStarted) return 'Not started'
  // A wait prints nothing of its own: its sign of life is the file it watches.
  if (life?.watches) {
    if (life.quietSince !== undefined) return `${life.watches} not written for ${minutes(now - life.quietSince)}`
    if (life.lastOutputAt === undefined) return `Watches ${life.watches}`
    const ago = now - life.lastOutputAt
    return ago < FRESH_MS ? `${life.watches} written just now` : `${life.watches} written ${minutes(ago)} ago`
  }
  if (life?.quietSince !== undefined) return life.lastOutputAt === undefined ? `No output in ${minutes(now - life.quietSince)}` : `No output for ${minutes(now - life.quietSince)}`
  if (life?.lastOutputAt !== undefined) {
    const ago = now - life.lastOutputAt
    return ago < FRESH_MS ? 'Last output just now' : `Last output ${minutes(ago)} ago`
  }
  return 'No output yet'
}

/** The quiet fact as the status line adds it after the age, in amber: "no output for 11m"; null while not quiet. */
export function quietWords(life: LifeFacts | undefined, now: number): string | null {
  if (life?.quietSince === undefined) return null
  return life.lastOutputAt === undefined ? `no output in ${minutes(now - life.quietSince)}` : `no output for ${minutes(now - life.quietSince)}`
}

/** The one fact a thread's line says after its age, and whether it is the alarm. */
export interface LineFact {
  text: string
  /** Quiet past what is normal: the one amber thing on the line. */
  warn: boolean
}

/**
 * What a thread's line says after its age of the thing it names (events.ts
 * `Busy`): whether it is alive, in one fact. Quiet past what is normal, in
 * amber ("no output for 11m"; a wait's file "not written for 11m"). Else,
 * with output in the last minute, the count its tool printed ("428 of
 * 1471") or "last output just now"; with older output, when ("last output
 * 4m ago", a wait's "written 4m ago"). Null when the host has seen no
 * output of it (a wait on agents, a landing, a command whose file it cannot
 * see), and for one that never started, whose lead says so.
 */
export function lineFact(
  busy: { quietSince?: number; neverPrinted?: boolean; notStarted?: boolean; lastOutputAt?: number; count?: { done: number; total: number }; watches?: string } | null | undefined,
  now: number
): LineFact | null {
  if (!busy || busy.notStarted || now <= 0) return null
  if (busy.quietSince !== undefined) {
    const span = minutes(now - busy.quietSince)
    if (busy.watches) return { text: `not written for ${span}`, warn: true }
    return { text: busy.neverPrinted ? `no output in ${span}` : `no output for ${span}`, warn: true }
  }
  if (busy.lastOutputAt === undefined) return null
  const ago = now - busy.lastOutputAt
  if (ago < FRESH_MS) {
    // A wait's sign of life is the file it watches: the count in that file is another command's, not its own.
    if (busy.watches) return { text: 'written just now', warn: false }
    if (busy.count) return { text: `${busy.count.done} of ${busy.count.total}`, warn: false }
    return { text: 'last output just now', warn: false }
  }
  return { text: busy.watches ? `written ${minutes(ago)} ago` : `last output ${minutes(ago)} ago`, warn: false }
}

/** How an item ended, for its row: "Finished 3m ago", "Failed 3m ago", "Stopped 3m ago". */
export function endedWords(outcome: 'finished' | 'failed' | 'stopped', endedAt: number, now: number): string {
  const word = outcome === 'failed' ? 'Failed' : outcome === 'stopped' ? 'Stopped' : 'Finished'
  const ago = now - endedAt
  return ago < FRESH_MS ? `${word} just now` : `${word} ${minutes(ago)} ago`
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
const COUNT = /(?:^|[\s[(])(\d{1,6})\s*(?:\/|of)\s*(\d{1,6})(?=$|[\s\]),.:;])/g

/**
 * The count a tool printed last ("[79 / 94]", "212 of 800"), read from the
 * end of its output: the last such pair on the last line that has one,
 * within the last few lines. Never a date, a path or a fraction: both
 * numbers whole, the total 2 or more, done no more than the total, and
 * nothing joined to them by a slash or a dot. Null when the tool printed none.
 */
export function countOf(tail: string): { done: number; total: number } | null {
  const lines = tail.replace(ANSI, '').split(/\r?\n|\r/).filter((l) => l.trim())
  for (const line of lines.slice(-6).reverse()) {
    let found: { done: number; total: number } | null = null
    for (const m of line.matchAll(COUNT)) {
      const at = (m.index ?? 0) + m[0].length
      const before = line[(m.index ?? 0) + m[0].indexOf(m[1]) - 1] ?? ''
      // 12/07/2026, src/3/4, 1.5/2: part of something longer.
      if (line[at] === '/' || before === '/' || before === '.' || before === ':') continue
      const done = Number(m[1])
      const total = Number(m[2])
      if (total >= 2 && done <= total) found = { done, total }
    }
    if (found) return found
  }
  return null
}

// ── the thread's one line ────────────────────────────────────────────────

/** One live item as the head line reads it. */
export interface HeadItem {
  id: string
  label: string
  command?: string
  startedAt: number
  quietSince?: number
  notStarted?: boolean
}

/** The item the thread's line names: a not-started or quiet one first (the news), else the oldest doing work, else the oldest. */
export function headItem<T extends HeadItem>(items: readonly T[]): T | null {
  if (!items.length) return null
  const oldest = (list: readonly T[]): T => list.reduce((a, b) => (b.startedAt < a.startedAt ? b : a))
  const alarmed = items.filter((i) => i.notStarted || i.quietSince !== undefined)
  if (alarmed.length) return oldest(alarmed)
  const working = items.filter((i) => !isWaiter(i))
  return oldest(working.length ? working : items)
}

/** A landing's stage as the thread's line says it, after "Landing": "in review", "behind 2 in the queue", "running the checks", "merging". */
export function landingWords(stage: { name: 'start' | 'review' | 'queue' | 'gate' | 'batch' | 'merge'; ahead?: number }): string {
  switch (stage.name) {
    case 'review':
      return 'Landing, in review'
    case 'queue':
      return stage.ahead && stage.ahead > 0 ? `Landing, behind ${stage.ahead} in the queue` : 'Landing, next in the queue'
    case 'gate':
      return 'Landing, running the checks'
    case 'batch':
      return 'Landing, waiting for its batch'
    case 'merge':
      return 'Landing, merging'
    default:
      return 'Landing'
  }
}

/** A busy line's lead and the rest ("Landing, behind 2 in the queue" gives "Landing" and "behind 2 in the queue": the
 *  lead's weight parts it, so its comma goes); a line with no lead of ours ("Blocked, A errored") has none. */
export function leadOf(line: string | null | undefined): { lead: string | null; about: string } {
  const text = line?.trim() ?? ''
  const lead = /^(Not started:?|[A-Z][a-z]+ing(?: on)?)(?=,?\s|$)/.exec(text)
  if (!lead) return { lead: null, about: text }
  return { lead: lead[1], about: text.slice(lead[1].length).replace(/^,?\s+/, '') }
}

/** A watching thread's line from a host that sends only what it waits on ("3 subagents", a label): "Waiting on" in
 *  front, unless it is a sentence of its own (a master's "Blocked, A errored", "Gate running"). */
export function olderWatchLine(subject: string | null | undefined): string {
  const text = subject?.trim() ?? ''
  if (!text) return 'Waiting on background work'
  return /^Blocked\b|\brunning\b/.test(text) || leadOf(text).lead ? text : `Waiting on ${text}`
}
