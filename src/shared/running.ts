import { z } from 'zod'

// What is running on a computer, thing by thing (docs/agents/what-is-running.md):
// one read a client asks of any host it is linked to, `running.get`. A thing is
// what a person would name (a dev server, a build, a test run, a window, a
// browser, a simulator, a virtual machine, a background command, the agent app
// itself), never a pid, and it carries its cost on its computer and its thread.
// The host's book (src/main/server/running/) makes it from the same look at the
// machine `load.get` takes. No command line crosses whole: a thing's words are
// a fixed name, the model's own description, and a scrubbed head
// (commandScrub.ts). The words of a row are made by runningWords.ts from the
// parts here, so every screen says the same.

/**
 * What a thing is:
 * - `server`: something that listens on a port (a dev server)
 * - `command`: a build, a test run, a typecheck, any other command
 * - `window`: an app window a thread opened (a dev instance, a preview, a proof window)
 * - `browser`: a browser a thread opened, or a page of the box's browser
 * - `simulator`: a phone simulator
 * - `vm`: a virtual machine
 * - `computer`: a computer-use session
 * - `agent`: the thread's agent app itself, its MCP servers summed into it
 */
export const RUNNING_KINDS = ['server', 'command', 'window', 'browser', 'simulator', 'vm', 'computer', 'agent'] as const
export type RunningKind = (typeof RUNNING_KINDS)[number]

/** Cores busy (1.8 is one core and four fifths of another); null where it is not known yet (a thing first seen, Windows). */
const Cpu = z.number().nullable()

/** The parts of a thing's one detail line (`detailWords`). Every part is optional: a line says what it has. */
export const RunningDetailSchema = z.object({
  /** What it runs, scrubbed: the program and at most two words ("bun run build"). Never arguments. */
  head: z.string().optional(),
  /** The port it listens on. */
  port: z.number().int().optional(),
  /** Where that port is forwarded: a Mac's own number for it. Filled from the ledger's row. */
  forward: z.array(z.object({ environmentId: z.string(), port: z.number().int() })).optional(),
  /** What it is, when the name is the plain kind: "Vite dev server", "Xcode", "Claude Code". */
  what: z.string().optional(),
  /** What it shows or is of: a dev copy's folder, a simulator's device. */
  of: z.string().optional(),
  /** An agent app's MCP servers, summed into its cost. */
  helpers: z.number().int().optional(),
  /** A browser's pages. */
  pages: z.number().int().optional(),
  /** Bytes of its memory moved out to disk; a service's only. */
  swap: z.number().optional(),
  /** Process slots it holds (threads count, not only processes); a service's only. */
  slots: z.number().int().optional()
})
export type RunningDetail = z.infer<typeof RunningDetailSchema>

/** How a thing ended. Only `failed`, `swept` and `capped` are bad news; any other end leaves quietly. */
export const RUNNING_ENDS = ['finished', 'failed', 'stopped', 'swept', 'capped', 'gone'] as const
export type RunningEnd = (typeof RUNNING_ENDS)[number]

/** Why, as parts a sentence is made from (`endedWords`). */
export const RunningReasonSchema = z.object({
  /**
   * - `port-taken`: its port was in use; `heldBy` names who holds it now
   * - `out-of-memory`, `disk-full`, `not-found` (a command or module that is not there), `signal`: read off its output
   * - `lost-parent`: the guard swept it a minute after its shell went
   * - `memory-cap`: the guard killed its call for passing the cap per call
   */
  kind: z.enum(['port-taken', 'out-of-memory', 'disk-full', 'not-found', 'signal', 'lost-parent', 'memory-cap']),
  port: z.number().int().optional(),
  /** The thing that holds the port now, and its thread; absent when nothing of a thread's does. */
  heldBy: z.object({ name: z.string(), threadId: z.string(), threadTitle: z.string() }).optional(),
  signal: z.string().optional()
})
export type RunningReason = z.infer<typeof RunningReasonSchema>

export const RunningThingSchema = z.object({
  /**
   * Stable across looks, opaque to a reader: a process thing's is its top process and when that began (a reused pid
   * is another thing), a hosted thing's is its own (`vm:windows`, `browser:<pane>`, `computer:<thread>`, `sim:<udid>`),
   * a thing known only by its call's bad end is `call:<id>`. A later Stop names it.
   */
  id: z.string(),
  kind: z.enum(RUNNING_KINDS),
  /** What it truly is, from its processes or its own record: "Typecheck", "Vite dev server", "Windows VM". */
  name: z.string(),
  /** The model's own words for the call or task that started it, when one is known: why it runs. */
  said: z.string().optional(),
  detail: RunningDetailSchema,
  /** The thread whose agent app is above it (a subagent's own id for a subagent's thing). */
  threadId: z.string(),
  /** That thread's top-level thread. */
  rootId: z.string(),
  /** Its batch's master, when the top-level thread is one of a batch. */
  masterId: z.string().optional(),
  threadTitle: z.string(),
  /** The thread's status as the host has it ("running", "idle", "watching", "archived", "gone"). */
  threadState: z.string(),
  /** The master's title, when it is one of a batch whose master is this host's. */
  batch: z.string().optional(),
  state: z.enum(['running', 'stopping', 'ended']),
  /** Only on an ended thing. `bad` is what a row may colour by. */
  ended: z.object({ at: z.number(), how: z.enum(RUNNING_ENDS), bad: z.boolean(), reason: RunningReasonSchema.optional() }).optional(),
  /** When it began, epoch ms on the host's clock: its top process's start, a hosted thing's own. */
  since: z.number(),
  cpu: Cpu,
  /** Bytes resident, summed over its processes: shared pages count in each, so rows can add up to more than the whole. */
  memory: z.number(),
  /** Bytes its live processes have written to disk, at least (Linux); absent where the computer does not say. */
  written: z.number().optional(),
  processes: z.number().int(),
  /** Its folder, from the project or `~`, never the whole path. */
  cwd: z.string().optional(),
  /** The tool call that started it; `callSure` false when the tie is a guess by time. */
  callId: z.string().optional(),
  callSure: z.boolean().optional(),
  /** The agent app's own id for it as a background task (`background.tasks[].id`). */
  taskId: z.string().optional(),
  /** It has output to read (a later `running.tail`). */
  tail: z.boolean(),
  /** How it can be watched, when it can: live video, the Computer section, a still. Wired with the acts. */
  see: z.enum(['video', 'computer', 'picture']).optional(),
  /** Whether a Stop may be offered: never for an agent app or an ended thing. The act lands with slice 3. */
  stop: z.boolean(),
  /** Why not, in words, where the row should say ("Stop the thread to end its agent app"). */
  stopNote: z.string().optional(),
  /** Its worst since the book first saw it. */
  peak: z.object({ cpu: Cpu, memory: z.number() }).optional(),
  /** A thing its thread can no longer stop by itself (slice 4 fills it). */
  leftover: z.object({ why: z.enum(['archived', 'ended', 'unknown', 'instance']), since: z.number() }).optional()
})
export type RunningThing = z.infer<typeof RunningThingSchema>

/**
 * One of this user's own services (`systemd --user`; Linux only): what a thread started to outlive it. No thread
 * holds it, so it carries none; `running.stop` takes its id, from a computer's scope alone.
 */
export const RunningServiceSchema = RunningThingSchema.pick({ id: true, kind: true, name: true, detail: true, state: true, since: true, cpu: true, memory: true, processes: true, tail: true, stop: true })
export type RunningService = z.infer<typeof RunningServiceSchema>

/** One line of what is no thread's: a part of Docket itself, or another program. */
export const RunningLineSchema = z.object({ name: z.string(), cpu: Cpu, memory: z.number(), processes: z.number().int() })
export type RunningLine = z.infer<typeof RunningLineSchema>

export const RunningReportSchema = z.object({
  /** When it was read, epoch ms on the host's clock. */
  at: z.number(),
  /** The computer the things are on. */
  host: z.object({ id: z.string(), name: z.string(), platform: z.string() }),
  /** Whether the process table was read: when false only hosted things are listed, with no cost. */
  complete: z.boolean(),
  /** Running things heaviest first, then ended ones newest first; an agent app after its thread's other things. */
  things: z.array(RunningThingSchema),
  machine: z.object({
    cores: z.number(),
    cpu: Cpu,
    /** The memory whole the host's meter is drawn against: its limit where it has one, else the machine. */
    memUsed: z.number(),
    memTotal: z.number(),
    /** What is tight, worst first, and for memory the one thing that holds a fifth of the whole or more. */
    tight: z
      .object({
        what: z.enum(['memory', 'pids', 'load', 'cpu']),
        culprit: z.object({ thing: z.string(), name: z.string(), threadId: z.string(), threadTitle: z.string(), memory: z.number() }).optional()
      })
      .optional()
  }),
  /** The scope's own total, over running things: "This thread 11.2 cores". */
  sum: z.object({ cpu: Cpu, memory: z.number(), things: z.number().int(), threads: z.number().int() }),
  /** Docket itself, part by part; a computer's scope only. */
  docket: z.array(RunningLineSchema),
  /** Other programs of this user, by program; a computer's scope only. */
  others: z.array(RunningLineSchema),
  /** This user's services, the one that holds the most first; a computer's scope only, absent with none. */
  services: z.array(RunningServiceSchema).optional()
})
export type RunningReport = z.infer<typeof RunningReportSchema>

/**
 * Whose things: one thread's with its subagents', a master's with its batch's on this host, or the whole computer's
 * (the default).
 */
export const RunningScopeSchema = z.union([z.object({ thread: z.string() }), z.object({ batch: z.string() }), z.object({ host: z.literal(true) })])
export type RunningScope = z.infer<typeof RunningScopeSchema>

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })

export const RunningRequestSchemas = [
  /** → RunningReport. */
  request('running.get', z.object({ scope: RunningScopeSchema.optional() }).optional()),
  /**
   * → RunningStopAnswer. Stops one thing by its id alone (running/stop.ts). `scope` is the place he pressed in:
   * a thread's section names its thread, and the host refuses a thing outside it.
   */
  request('running.stop', z.object({ thing: z.string(), scope: RunningScopeSchema.optional() }))
] as const

/** What a Stop did: it was asked to end (or had already gone), or why not. */
export type RunningStopAnswer = { stopped: true } | { stopped: false; why: string }

/** How many lines of Docket itself and of other programs an answer carries at most. */
export const RUNNING_LINES = 12
/** An ended thing is kept this long, unless its thread starts one of the same name again first. */
export const ENDED_KEEP_MS = 30 * 60_000
/** A thing is named beside "Memory nearly full" only when it holds this share of the whole. */
export const CULPRIT_SHARE = 0.2
