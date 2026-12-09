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
  /** The whole line is one of the forms the host recognises end to end (`acceptedForm`): only then are the files
   *  below filled, and only then may a named file be shown, timed or judged quiet for it. */
  accepted: boolean
  /** Not accepted, yet it sends output somewhere (a redirect or a pipe the host did not read): where its work prints
   *  cannot be seen, so it is never judged quiet from files. */
  blind: boolean
  /** Files it sends its output to (redirects, every file of a `tee`), as written. */
  writes: string[]
  /** Where its standard output ends up away from its own output (a file, or a sink such as /dev/null), as written. */
  stdout: string[]
  /** Where its standard error ends up away from its own output, as written. */
  stderr: string[]
  /** The file a wait or a follow reads, as written. */
  watches: string[]
  /** A bare `sleep`: its seconds. */
  sleeps?: number
  /** The program it runs, cut at its first option: "bunx vitest run". */
  program?: string
}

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

/** A shell line read strictly: words (complete quotes taken off) and operators. Null where any part of it is
 *  uncertain: a variable, a substitution, a glob, a home, an escape, a group, a comment, an unclosed quote. */
type Token = { word: string } | { op: string }
export function shellTokens(line: string): Token[] | null {
  const out: Token[] = []
  let word: string | null = null
  const end = (): void => {
    if (word !== null) out.push({ word })
    word = null
  }
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === ' ' || c === '\t') {
      end()
      continue
    }
    if (c === "'" || c === '"') {
      const close = line.indexOf(c, i + 1)
      if (close < 0) return null
      const inner = line.slice(i + 1, close)
      if (c === '"' && /[$`\\]/.test(inner)) return null
      word = (word ?? '') + inner
      i = close
      continue
    }
    if (/[$`\\*?(){}#]/.test(c) || (c === '~' && word === null)) return null
    if (c === '[' || c === ']') {
      // Only the test brackets, standing alone: anywhere else a bracket is a glob.
      const alone = word === null && (i + 1 === line.length || /[ \t;]/.test(line[i + 1]))
      if (!alone) return null
      out.push({ word: c })
      continue
    }
    if (c === '\n' || c === ';') {
      end()
      out.push({ op: ';' })
      continue
    }
    if (c === '|' || c === '&' || c === '<' || c === '>') {
      // A descriptor in front of a redirect is the redirect's: `2>`, `1>>`, `2>&1`.
      let op = ''
      if (c === '>' && (word === '1' || word === '2')) {
        op = word
        word = null
      }
      // Another descriptor redirected (`3>/tmp/x.lock`) is not the command's output: a form the host does not read.
      if (c === '>' && word !== null && /^\d+$/.test(word)) return null
      end()
      let j = i
      while (j < line.length && /[|&<>]/.test(line[j]) && op.length < 4) op += line[j++]
      if (op.endsWith('&') && /\d/.test(line[j] ?? '')) op += line[j++]
      out.push({ op })
      i = j - 1
      continue
    }
    word = (word ?? '') + c
  }
  end()
  while (out.length && 'op' in out[out.length - 1] && (out[out.length - 1] as { op: string }).op === ';') out.pop()
  return out
}

const isWord = (t: Token | undefined): t is { word: string } => !!t && 'word' in t
const isOp = (t: Token | undefined, op: string): boolean => !!t && 'op' in t && t.op === op
/** The word at a place, null where there is an operator or nothing. */
const wordAt = (tokens: Token[], at: number): string | null => {
  const t = tokens[at]
  return isWord(t) ? t.word : null
}
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
const GREPS = /^(?:grep|egrep|fgrep)$/
const GREP_FLAGS = /^-[qsiEFHhlLnvwxcrIaoz]+$|^--(?:quiet|silent|ignore-case|fixed-strings|extended-regexp|line-buffered|count|invert-match|word-regexp|line-regexp)$|^-m\d+$|^--max-count=\d+$/
const TAIL_FLAGS = /^-[fFq]+$|^--(?:follow|retry|quiet)$|^--follow=(?:name|descriptor)$|^-[nc]\+?\d+$|^--(?:lines|bytes)=\+?\d+$/
const TEST_FLAG = /^-[efsrdwxLh]$/
const SLEEP_SPAN = /^\d+(?:\.\d+)?[smh]?$/
/** Programs that change where a later path resolves, or replace the shell: never part of an accepted form. */
const NOT_A_FORM = /^(?:cd|pushd|popd|eval|source|\.|exec|bash|sh|zsh)$/

type Form = { writes: string[]; stdout: string[]; stderr: string[]; watches: string[] }

/** A grep the host can read end to end: known flags (`-m` with its count, `-e` with its pattern), one pattern, then
 *  its files. The files, or null for any other form. */
function grepFiles(args: string[]): string[] | null {
  let pattern = false
  const files: string[] = []
  for (let k = 0; k < args.length; k++) {
    const a = args[k]
    if (a === '-e' || a === '--regexp') {
      if (pattern || k + 1 >= args.length) return null
      pattern = true
      k++
    } else if (a === '-m' || a === '--max-count') {
      if (!/^\d+$/.test(args[k + 1] ?? '')) return null
      k++
    } else if (GREP_FLAGS.test(a)) continue
    else if (a.startsWith('-')) return null
    else if (!pattern) pattern = true
    else files.push(a)
  }
  return pattern && files.length ? files : null
}

/** A condition a wait tests, read end to end: a grep of its files, or a test of one file. The files, or null. */
function conditionFiles(words: string[]): string[] | null {
  const [program, ...args] = words
  if (program && GREPS.test(program.split('/').pop() ?? '')) return grepFiles(args)
  if (program === 'test' && args.length === 2 && TEST_FLAG.test(args[0])) return [args[1]]
  if (program === '[' && args.length === 3 && TEST_FLAG.test(args[0]) && args[2] === ']') return [args[1]]
  return null
}

/** The words up to the next operator, and where that is. */
function wordsFrom(tokens: Token[], at: number): { words: string[]; next: number } {
  const words: string[] = []
  let i = at
  for (; i < tokens.length && isWord(tokens[i]); i++) words.push((tokens[i] as { word: string }).word)
  return { words, next: i }
}

/** A wait's condition: its words, and a `2>/dev/null` after them (the condition's own complaints, sent nowhere). */
function quietCondition(tokens: Token[], at: number): { words: string[]; next: number } {
  const cond = wordsFrom(tokens, at)
  return isOp(tokens[cond.next], '2>') && wordAt(tokens, cond.next + 1) === '/dev/null' ? { words: cond.words, next: cond.next + 2 } : cond
}

/** A wait, end to end: `until COND; do sleep N; done`, `while ! COND; do sleep N; done`, or
 *  `while true; do COND && break; sleep N; done`. */
function waitForm(tokens: Token[]): Form | null {
  const first = tokens[0]
  if (!isWord(first) || (first.word !== 'until' && first.word !== 'while')) return null
  let i = 1
  let files: string[] | null
  if (first.word === 'while' && isWord(tokens[1]) && tokens[1].word === 'true') {
    if (!isOp(tokens[2], ';') || wordAt(tokens, 3) !== 'do') return null
    const cond = quietCondition(tokens, 4)
    files = conditionFiles(cond.words)
    if (!isOp(tokens[cond.next], '&&') || wordAt(tokens, cond.next + 1) !== 'break' || !isOp(tokens[cond.next + 2], ';')) return null
    i = cond.next + 3
  } else {
    if (first.word === 'while') {
      if (wordAt(tokens, 1) !== '!') return null
      i = 2
    }
    const cond = quietCondition(tokens, i)
    files = conditionFiles(cond.words)
    if (!isOp(tokens[cond.next], ';') || wordAt(tokens, cond.next + 1) !== 'do') return null
    i = cond.next + 2
  }
  const sleep = wordsFrom(tokens, i)
  if (sleep.words.length !== 2 || sleep.words[0] !== 'sleep' || !SLEEP_SPAN.test(sleep.words[1])) return null
  if (!isOp(tokens[sleep.next], ';') || wordAt(tokens, sleep.next + 1) !== 'done' || sleep.next + 2 !== tokens.length) return null
  // A wait names one file: on two (`grep -q READY linux.log mac.log`) either may end it, and the one gone still says
  // nothing of the other, so it shows its own Output.
  return files?.length === 1 ? { writes: [], stdout: [], stderr: [], watches: files } : null
}

/** A follow, end to end: `tail` with known flags, `-f` or `-F` among them, and one file. */
function followForm(tokens: Token[]): Form | null {
  if (!tokens.every(isWord)) return null
  const [program, ...args] = tokens.map((t) => (t as { word: string }).word)
  if (program !== 'tail') return null
  const files: string[] = []
  let follows = false
  for (let k = 0; k < args.length; k++) {
    const a = args[k]
    if (a === '-n' || a === '-c') {
      if (!/^\+?\d+$/.test(args[k + 1] ?? '')) return null
      k++
    } else if (TAIL_FLAGS.test(a)) follows ||= /^-[fFq]*[fF]|^--follow/.test(a)
    else if (a.startsWith('-')) return null
    else files.push(a)
  }
  return follows && files.length === 1 ? { writes: [], stdout: [], stderr: [], watches: files } : null
}

/** A writer, end to end: one simple command (environment assignments in front allowed) with redirects to literal
 *  paths in any order, optionally piped into `tee [-a]` and its files. */
function writerForm(tokens: Token[]): Form | null {
  const pipe = tokens.findIndex((t) => isOp(t, '|'))
  const head = pipe < 0 ? tokens : tokens.slice(0, pipe)
  const words: string[] = []
  const writes: string[] = []
  // Where each descriptor ends up: its own output, or a file as written.
  let out: string | null = null
  let err: string | null = null
  for (let i = 0; i < head.length; i++) {
    const t = head[i]
    if (isWord(t)) {
      words.push(t.word)
      continue
    }
    const op = (t as { op: string }).op
    if (op === '2>&1') {
      err = out
      continue
    }
    if (op === '>&2' || op === '1>&2') {
      out = err
      continue
    }
    const redirect = /^(1|2|&)?(>>?)$/.exec(op)
    const target = head[i + 1]
    if (!redirect || !isWord(target)) return null
    i++
    const path = target.word
    if (!path.startsWith('/dev/')) writes.push(path)
    if (redirect[1] !== '2') out = path
    if (redirect[1] === '2' || redirect[1] === '&') err = path
  }
  const program = words.find((w) => !ASSIGNMENT.test(w))
  if (!program || NOT_A_FORM.test(program)) return null
  if (pipe >= 0) {
    // Its output goes down the pipe, not to its own output or a file of its own.
    if (out !== null) return null
    const tee = tokens.slice(pipe + 1)
    if (!tee.every(isWord)) return null
    const [name, ...args] = tee.map((x) => (x as { word: string }).word)
    const add = args[0] === '-a'
    const files = add ? args.slice(1) : args
    if (name !== 'tee' || !files.length || files.some((f) => f.startsWith('-'))) return null
    writes.push(...files)
  }
  const uniq = (list: string[]): string[] => [...new Set(list)]
  return { writes: uniq(writes), stdout: out ? [out] : [], stderr: err ? [err] : [], watches: [] }
}

/**
 * The forms the host recognises end to end (docs/agents/background-work-and-watching.md "Accepted forms"): the whole
 * line must be one of them, read strictly, or it names no file at all and the run's own Output stands. Strict to
 * accept, lenient to refuse: no parser of shell text is complete, so anything it cannot read whole is refused.
 */
export function acceptedForm(command: string): Form | null {
  return readWork(command)?.form ?? null
}

/** Where a top-level joiner (`;`, `&&`, `||`, a background `&`, a newline) ends the text from `from`, quotes kept
 *  whole; the text's length where there is none. One pass. */
function joinerAt(text: string, from: number): { at: number; width: number } {
  let quote: string | null = null
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"') quote = c
    else if (c === ';' || c === '\n') return { at: i, width: 1 }
    else if ((c === '&' && text[i + 1] === '&') || (c === '|' && text[i + 1] === '|')) return { at: i, width: 2 }
    else if (c === '&' && text[i - 1] !== '>' && text[i + 1] !== '>') return { at: i, width: 1 }
  }
  return { at: text.length, width: 0 }
}

/** Where a wait's own text ends: just after its top-level `done` that closes a command list (after a `;` or a
 *  newline), never a `done` the condition searches for (`grep -q done log`). */
function doneAt(text: string): number | null {
  let quote: string | null = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"') quote = c
    else if (text.startsWith('done', i) && /[;\n][ \t]*$/.test(text.slice(0, i)) && (i + 4 === text.length || /[\s;&|)]/.test(text[i + 4]))) return i + 4
  }
  return null
}

/** Where the group opened by the `(` at the text's start closes, quotes kept whole; -1 where it never does. */
function groupEnd(text: string): number {
  let depth = 0
  let quote: string | null = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"') quote = c
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

/** A shell variable's value as a prelude's `export` may hold it: `$NAME` or `${NAME}`, never a substitution. */
const VAR = String.raw`\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})`
/** `export NAME=value…`, ending where the prelude's `&&` or `;` comes: a value is one plain word, a single-quoted
 *  one, or a double-quoted one, any of which may hold `$NAME`, never `$(`, a backtick or an escape. It moves no
 *  output and names no file (`export PATH="/srv/agents/home/.bun/bin:$PATH" &&`). */
const EXPORT = new RegExp(
  String.raw`^export(?:[ \t]+[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"(?:[^"\\$\`]|${VAR})*"|(?:[^\s;&|<>()$\`'"\\]|${VAR})+)?)+[ \t]*(&&|;)`
)

/** A redirect in what follows the work, and where it goes: `>&N` (a descriptor) goes nowhere new. */
const AFTER_REDIRECT = /\d*&?>>?[ \t]*(&\d+|"[^"$`\\]*"|'[^']*'|[^\s;&|<>()'"`$\\]*)/g

/**
 * A line as the host reads it: a prelude of harmless steps, each closed by `&&` or `;` (`cd <absolute word>`, the
 * folder later relative paths are under when it is joined by `&&`; `export NAME=value`), then the work, its first
 * command, read strictly (a writer, a follow, or a wait through its `done`). After `cd <absolute> ;` the folder is
 * not sure (a failed cd leaves the shell where it was), so a relative path names nothing; a relative cd refuses the
 * line. What follows the work runs once it ended and cannot move its output: it is scanned only for blindness (a
 * pipe, or a redirect to a file the work does not name, means output goes where the host did not read). Null where
 * the line names no file.
 */
function readWork(command: string): { form: Form; kind: 'wait' | 'follow' | 'write'; blind: boolean } | null {
  let text = command.trim()
  let dir: string | null = null
  let sure = true
  let grouped = false
  for (;;) {
    const exported = EXPORT.exec(text)
    if (exported) {
      // A `;` after a chain that changed folder runs what follows even where that cd failed: the folder is not sure.
      if (exported[1] === ';' && dir !== null) sure = false
      text = text.slice(exported[0].length).trim()
      continue
    }
    if (!/^cd[ \t]/.test(text)) {
      // One balanced `( … )` that fills the rest of the line is read inside, by the same rules; nothing else about a
      // group is (one that leaves text after it, or a second inside, names no file).
      if (grouped || !text.startsWith('(')) break
      if (groupEnd(text) !== text.length - 1) return null
      grouped = true
      text = text.slice(1, -1).trim()
      continue
    }
    const end = joinerAt(text, 0)
    const joiner = text.slice(end.at, end.at + end.width)
    if (joiner !== '&&' && joiner !== ';') return null
    const words = shellTokens(text.slice(0, end.at).trim())
    const to = words?.length === 2 && isWord(words[1]) ? words[1].word : null
    if (!to || !to.startsWith('/')) return null
    dir = to
    sure = joiner === '&&'
    text = text.slice(end.at + end.width).trim()
  }
  const isWait = /^(?:until|while)\b/.test(text)
  const end = isWait ? doneAt(text) : joinerAt(text, 0).at
  if (end === null) return null
  const tokens = shellTokens(text.slice(0, end).trim())
  if (!tokens?.length) return null
  const wait = waitForm(tokens)
  const follow = wait ? null : followForm(tokens)
  const form = wait ?? follow ?? writerForm(tokens)
  if (!form) return null
  const all = [...form.writes, ...form.stdout, ...form.stderr, ...form.watches]
  if (!sure && all.some((path) => !path.startsWith('/'))) return null
  const under = (path: string): string => (dir && sure && !path.startsWith('/') ? `${dir.replace(/\/+$/, '')}/${path}` : path)
  const placed: Form = {
    writes: form.writes.map(under),
    stdout: form.stdout.map(under),
    stderr: form.stderr.map(under),
    watches: form.watches.map(under)
  }
  // A list's joiners (`;`, `&&`, `||`, `&`) move no output; a pipe after the work does, and so does a redirect to any
  // file but one the work names (`; echo "exit: $?" >> its.log` adds to the log the host already reads).
  const after = text.slice(end)
  const own = new Set(placed.writes)
  const elsewhere = [...after.matchAll(AFTER_REDIRECT)].some((m) => {
    const to = m[1]
    if (to.startsWith('&')) return false
    // Only a whole literal operand: `>> /tmp/gate.log$SUFFIX` is another file, whatever it starts with.
    const next = after[(m.index ?? 0) + m[0].length]
    if (next !== undefined && !/[\s;&|<>()]/.test(next)) return true
    const path = to.replace(/^(["'])(.*)\1$/, '$2')
    return !path || !own.has(under(path))
  })
  const kind = wait ? 'wait' : follow ? 'follow' : 'write'
  return { form: placed, kind, blind: elsewhere || /(?<!\|)\|(?!\|)/.test(after) }
}
/** Read a command's shape. A heuristic: it never fails, and what it cannot read is plain work with no files. */
export function commandShape(raw: string): CommandShape {
  const command = plainCommand(raw)
  const none = { writes: [], stdout: [], stderr: [], watches: [] }
  const sleep = BARE_SLEEP.exec(command)
  if (sleep) {
    const unit = sleep[2] === 'h' ? 3600 : sleep[2] === 'm' ? 60 : 1
    return { waiter: true, follower: false, accepted: true, blind: false, ...none, sleeps: Number(sleep[1]) * unit }
  }
  // Which files are its: read strictly, the whole line one of the forms the host knows, or none. A line longer than
  // the host reads is never whole: what lies past the cut may send its output anywhere.
  const clipped = raw.length > COMMAND_READ_MAX
  const read = clipped ? null : readWork(command)
  // What kind of work it is, for its words: the kind of an accepted form that names a file (a build then `tail -F`
  // of its log is the build), else read leniently (a wrong guess costs a word, never a file).
  const kind = read && (read.form.writes.length || read.form.watches.length) ? read.kind : null
  const follower = kind ? kind === 'follow' : follows(command)
  const waiter = kind ? kind === 'wait' : !follower && loopsWithSleep(command)
  const program = waiter || follower ? undefined : programOf(command)
  return {
    waiter,
    follower,
    accepted: !!read,
    blind: clipped || (read ? read.blind : /[>|]/.test(command)),
    ...(read?.form ?? none),
    ...(program ? { program } : {})
  }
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
  // A wait's file may have been written last before the wait began: Quiet still waits its delay from the start.
  return now - Math.max(seen.lastGrowthAt, seen.startedAt) >= allowed ? seen.lastGrowthAt : null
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
