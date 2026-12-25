import type { AgentEvent, BackgroundTask } from '@shared/events'
import { COMMAND_READ_MAX, commandShape, plainCommand } from '@shared/runWords'
import { SHELL_TOOL, detached, outcomeOf, shellInput } from './runItems'
import { STEER_MOVE_FLOOR_MS } from './steerMove'

/**
 * A waiting command ends when its work is done (docs/agents/background-work-and-watching.md "A wait ends with its
 * work"). A model often waits on its own background task in the foreground: `sleep 240; tail -3 x.log`, or a loop
 * that greps a log. The harness says when the task ends, but the model reads that only once the command returns.
 * This file is the rule: which commands are nothing but a wait, and which task's end ends them. The registry asks
 * the harness (sessions.ts `endWait`, `DriverHandle.endWait`).
 */

/** A loop gets this long after its task ended to see so itself: it then prints what the model asked for. */
export const LOOP_GRACE_MS = 6_000

// ── a command that only waits ───────────────────────────────────────────

/** Programs that change nothing whatever their arguments. Stopping one half way loses no work. */
const READS = new Set(
  'sleep tail head cat grep egrep fgrep ls wc test [ [[ echo printf stat ps pgrep true false : cut tr uniq jq seq break continue exit cd pwd du df basename dirname lsof'.split(' ')
)
/** Programs that only read when called this way. */
const READS_WHEN: Record<string, (args: string[]) => boolean> = {
  kill: (args) => args[0] === '-0',
  sed: (args) => args.length >= 2 && args[0] === '-n' && /^[\d,$ ]+p$/.test(args[1]) && !args.slice(2).some((a) => a.startsWith('-')),
  sort: (args) => !args.some((a) => /^-[A-Za-z]*o|^--output/.test(a)),
  date: (args) => args.every((a) => a.startsWith('+') || a === '-u'),
  git: (args) => /^(?:log|status|show|rev-parse)$/.test(args[0] ?? '') && !args.some((a) => a.startsWith('--output'))
}
const LEADS = new Set(['until', 'while', 'if', 'elif', 'then', 'else', 'do', '!', 'time'])

/** Where the bracket opened just before `from` closes, quotes kept whole; -1 where it never does. */
function closeOf(text: string, from: number): number {
  let depth = 1
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === "'" || c === '"') {
      i = text.indexOf(c, i + 1)
      if (i < 0) return -1
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

/** A shell text as its simple commands, each its words with the quotes off, those of every `$(…)` too. Null where it
 *  could do more than read: a write to a file, a job of its own (`&`), a here-document, or a form not read here. */
function commandsOf(text: string): string[][] | null {
  const out: string[][] = []
  let words: string[] = []
  let word: string | null = null
  const endWord = (): void => {
    if (word !== null) words.push(word)
    word = null
  }
  const end = (): void => {
    endWord()
    if (words.length) out.push(words)
    words = []
  }
  /** Reads a `$…` or a backtick at `i`; the index of its last character, or -1 where it is refused. */
  const expand = (i: number): number => {
    const tick = text[i] === '`'
    if (!tick && text[i + 1] !== '(') {
      word = (word ?? '') + text[i]
      return i
    }
    const from = tick ? i + 1 : i + 2
    const close = tick ? text.indexOf('`', from) : closeOf(text, from)
    if (close < 0) return -1
    word = `${word ?? ''}$()`
    // `$((…))` is arithmetic: it runs nothing.
    if (!tick && text[from] === '(') return /[$`]\(|`/.test(text.slice(from + 1, close)) ? -1 : close
    const inner = commandsOf(text.slice(from, close))
    if (!inner) return -1
    out.push(...inner)
    return close
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') {
      if (text[++i] !== '\n') word = (word ?? '') + (text[i] ?? '')
    } else if (c === "'") {
      const close = text.indexOf("'", i + 1)
      if (close < 0) return null
      word = (word ?? '') + text.slice(i + 1, close)
      i = close
    } else if (c === '"') {
      word ??= ''
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '\\') word += text[++i] ?? ''
        else if (text[i] === '$' || text[i] === '`') {
          if ((i = expand(i)) < 0) return null
        } else word += text[i]
      }
      if (i >= text.length) return null
    } else if (c === '$' || c === '`') {
      if ((i = expand(i)) < 0) return null
    } else if (c === ' ' || c === '\t') endWord()
    else if (c === '#' && word === null) i = (text.indexOf('\n', i) + 1 || text.length + 1) - 2
    else if (c === '>' || (c === '&' && text[i + 1] === '>')) {
      // Output may go to another descriptor or nowhere, never to a file.
      const to = /^&?>>?(?:[ \t]*\/dev\/null(?=$|[\s;&|)])|&\d)/.exec(text.slice(i, i + 64))
      if (!to) return null
      if (word !== null && /^\d$/.test(word)) word = null
      endWord()
      i += to[0].length - 1
    } else if (c === '<') {
      if (/[<(]/.test(text[i + 1] ?? '')) return null
      endWord()
    } else if (c === '&' && text[i + 1] !== '&') return null
    else if (/[;\n|&()]/.test(c)) {
      end()
      if (c === '&') i++
    } else word = (word ?? '') + c
  }
  end()
  return out
}

/** Whether a shell command does nothing but wait and read, and if so whether it waits in a loop. Null for any other,
 *  and for one not read whole: it is then left alone. */
export function readWait(raw: string): 'loop' | 'sleep' | null {
  if (raw.length > COMMAND_READ_MAX) return null
  const commands = commandsOf(plainCommand(raw))
  if (!commands) return null
  let sleeps = false
  let loops = false
  for (const all of commands) {
    let words = all
    if (words[0] === 'for') {
      loops = true
      continue
    }
    while (words.length && (LEADS.has(words[0]) || /^[A-Za-z_]\w*=/.test(words[0]))) {
      if (words[0] === 'until' || words[0] === 'while') loops = true
      words = words.slice(1)
    }
    if (words[0] === 'timeout' && /^\d+[smh]?$/.test(words[1] ?? '')) words = words.slice(2)
    if (!words.length || /^(?:done|fi|\{|\})$/.test(words[0])) {
      if (words.length > 1) return null
      continue
    }
    const [program, ...args] = words
    if (/^(?:ba|z)?sh$/.test(program) && args.length === 2 && /^-l?c$/.test(args[0])) {
      const inner = readWait(args[1])
      if (!inner) return null
      sleeps = true
      loops ||= inner === 'loop'
    } else if (!READS.has(program) && !READS_WHEN[program]?.(args)) return null
    if (program === 'sleep') sleeps = true
  }
  return sleeps ? (loops ? 'loop' : 'sleep') : null
}

// ── the task it waits for ───────────────────────────────────────────────

type TaskRef = Pick<BackgroundTask, 'id' | 'command'>

/** The files a task's command sends its output to, as written. Lenient: a wrong one only matters if a wait names it. */
function logsOf(command: string): string[] {
  const found = [...plainCommand(command).matchAll(/(?:>|\btee(?:[ \t]+-a)?[ \t])[ \t]*["']?([^\s"'`;|&<>()]+)/g)].map((m) => m[1])
  return [...new Set([...commandShape(command).writes, ...found])].filter((path) => /[./]/.test(path) && !path.startsWith('/dev/'))
}

const samePath = (a: string, b: string): boolean => a === b || a.endsWith(`/${b.replace(/^\.\//, '')}`) || b.endsWith(`/${a.replace(/^\.\//, '')}`)

/** Whether a wait names a task: its id, its output file (`…/<id>.output`), or a log its command writes. */
export function namesTask(wait: string, task: TaskRef): boolean {
  const words = plainCommand(wait).split(/[\s'"`;|&<>()=]+/).filter(Boolean)
  if (words.some((w) => w.split('/').some((part) => part === task.id || part === `${task.id}.output`))) return true
  const logs = task.command ? logsOf(task.command) : []
  return logs.some((log) => words.some((w) => samePath(w, log)))
}

/** Whether a task's end ends a wait: the wait names it and no task still running, or the wait is a plain sleep with
 *  reads after it and nothing else of the thread's runs in the background. */
export function endsWait(wait: { command: string; kind: 'loop' | 'sleep' }, ended: TaskRef, running: readonly TaskRef[]): boolean {
  if (running.some((t) => namesTask(wait.command, t))) return false
  return namesTask(wait.command, ended) || (wait.kind === 'sleep' && running.length === 0)
}

// ── the open turn's waits ───────────────────────────────────────────────

/** A task that ended, as the model is told of it. */
export interface EndedWork {
  task: BackgroundTask
  status: string
}

/** A wait to end, no sooner than `at`. */
export interface DueWait extends EndedWork {
  callId: string
  at: number
}

interface OpenWait {
  command: string
  kind: 'loop' | 'sleep'
  startedAt: number
}

interface ThreadWaits {
  turnOpen: boolean
  /** Shell commands by call: mid-turn a harness lists a background task without its command. */
  commands: Map<string, string>
  waits: Map<string, OpenWait>
  /** What ended since the last result the model was given: a wait it starts now was written without knowing. */
  news: EndedWork[]
}

const COMMANDS_KEPT = 64

/** The open turn's top-level waits, per thread, and the task ends that end them. */
export class WaitEnds {
  private readonly threads = new Map<string, ThreadWaits>()

  private of(threadId: string): ThreadWaits {
    let t = this.threads.get(threadId)
    if (!t) this.threads.set(threadId, (t = { turnOpen: false, commands: new Map(), waits: new Map(), news: [] }))
    return t
  }

  /** A thread's event, with its background tasks as listed now; the waits this event ends. */
  observe(threadId: string, event: AgentEvent, listed: readonly BackgroundTask[], now: number): DueWait[] {
    if (event.type === 'tool-call') {
      if (event.partial || event.parentCallId || !SHELL_TOOL.test(event.name)) return []
      const shell = shellInput(event.input)
      const t = this.of(threadId)
      if (!shell || t.commands.has(event.callId)) return []
      t.commands.set(event.callId, shell.command)
      if (t.commands.size > COMMANDS_KEPT) t.commands.delete(t.commands.keys().next().value as string)
      const kind = (event.input as { run_in_background?: unknown }).run_in_background === true ? null : readWait(shell.command)
      if (!kind) return []
      const wait = { command: shell.command, kind, startedAt: now }
      t.waits.set(event.callId, wait)
      return t.news.flatMap((ended) => this.due(t, event.callId, wait, ended, listed, now)).slice(0, 1)
    }
    const t = this.threads.get(threadId)
    if (event.type === 'tool-result' && !event.parentCallId) {
      if (!t) return []
      t.waits.delete(event.callId)
      t.news = []
      // Only a command that runs on is needed again.
      if (!detached(event.output) && !listed.some((x) => x.callId === event.callId)) t.commands.delete(event.callId)
    } else if (event.type === 'status') {
      const open = event.status === 'running' || event.status === 'waiting' || event.status === 'starting'
      if (!t && !open) return []
      const thread = this.of(threadId)
      if (open === thread.turnOpen) return []
      thread.turnOpen = open
      thread.news = []
      if (!open) thread.waits.clear()
    }
    return []
  }

  /** A background task of the thread ended; the waits that ends. */
  settled(threadId: string, ended: EndedWork, listed: readonly BackgroundTask[], now: number): DueWait[] {
    const t = this.threads.get(threadId)
    if (!t?.turnOpen) return []
    const known = { ...ended, task: this.withCommand(t, ended.task) }
    t.news.push(known)
    return [...t.waits].flatMap(([callId, wait]) => this.due(t, callId, wait, known, listed, now))
  }

  /** The wait is about to be ended: true once, while its call is still open. */
  take(threadId: string, callId: string): boolean {
    return this.threads.get(threadId)?.waits.delete(callId) ?? false
  }

  forget(threadId: string): void {
    this.threads.delete(threadId)
  }

  private withCommand(t: ThreadWaits, task: BackgroundTask): BackgroundTask {
    const command = task.command ?? (task.callId ? t.commands.get(task.callId) : undefined)
    return command ? { ...task, command } : task
  }

  private due(t: ThreadWaits, callId: string, wait: OpenWait, ended: EndedWork, listed: readonly BackgroundTask[], now: number): DueWait[] {
    // A session's timer (`cron:`) is no work a wait could be for, and a call of the open turn is no background task.
    const running = listed.filter((x) => x.id !== ended.task.id && !x.foreground && !x.id.startsWith('cron:') && x.callId !== callId).map((x) => this.withCommand(t, x))
    if (!endsWait(wait, ended.task, running)) return []
    // The harness lists a foreground command as a task only a few seconds in: it cannot be asked sooner.
    return [{ ...ended, callId, at: Math.max(wait.startedAt + STEER_MOVE_FLOOR_MS, wait.kind === 'loop' ? now + LOOP_GRACE_MS : now) }]
  }
}

// ── what the model reads ────────────────────────────────────────────────

const TAIL_LINES = 20
const TAIL_CHARS = 2_000

/** The wait's result: what ended and how, then the end of its output. */
export function waitEndedNote(ended: EndedWork, tail: string): string {
  const { task, status } = ended
  const how = { finished: 'finished', failed: 'failed', stopped: 'was stopped' }[outcomeOf(status)]
  const end = tail.trimEnd().split('\n').slice(-TAIL_LINES).join('\n').slice(-TAIL_CHARS)
  const line = `Docket ended this wait early: background task ${task.id} (${task.label}) ${how}. The rest of this command did not run.`
  return end.trim() ? `${line} The end of the task's output:\n${end}` : line
}
