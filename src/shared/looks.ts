import { z } from 'zod'

/**
 * A prototype thread's looks (docs/agents/prototype-threads.md). A prototype
 * shows several looks of one thing and never lands: the thread pins each
 * with `pin_look` (a title, one line on what sets it apart, a picture, a
 * live address when it has one, the scratch branch its code is on), in
 * rounds that stay. He picks one ("Build this", or his word to the thread
 * and its `build_look`), which starts the implementation thread that lands
 * it; a second pick starts a second build and the first stands. The host keeps a thread's looks in one row (src/main/server/looks.ts);
 * the pictures are files in the thread's attachment folder, read with
 * `attachment.read`.
 */

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

/** A look's title and its one line, at most. */
export const LOOK_TITLE_MAX = 60
export const LOOK_NOTE_MAX = 140
/** How many looks one round holds, and how many rounds a thread keeps. */
export const LOOKS_PER_ROUND_MAX = 12
export const LOOK_ROUNDS_MAX = 20
/** How many of the newest round's looks a board row carries as small pictures. */
export const DIGEST_LOOKS_MAX = 4
/** The longest edge of a look's small picture, in pixels. */
export const LOOK_THUMB_EDGE = 480
/** A look's picture, at most. */
export const LOOK_PICTURE_MAX_BYTES = 10 * 1024 * 1024
/** A look given as a page for the host to draw (html_preview's own cap), and the width it is drawn at. */
export const LOOK_HTML_MAX = 512_000
export const LOOK_HTML_WIDTH = 1280
/** What he may add when he picks a look. */
export const LOOK_BUILD_NOTES_MAX = 4_000
/** One of his notes on a look, and how many a thread keeps. */
export const LOOK_NOTE_TEXT_MAX = 2_000
export const LOOK_NOTES_MAX = 200
/** What a live page says is at a point: a tag and its words, cut here. */
export const LOOK_POINT_WHAT_MAX = 160

export const LookSchema = z.object({
  id: z.string(),
  /** 1 for the first looks; a later round does not replace an earlier one */
  round: z.number().int().min(1),
  title: z.string(),
  /** one line on what sets it apart */
  note: z.string(),
  /** the picture, a file on the thread's host (`attachment.read`) */
  picture: z.string().optional(),
  /** a small copy of the picture, at most LOOK_THUMB_EDGE on its longest edge; the picture itself when the host could not scale it */
  thumb: z.string().optional(),
  /** the picture's own size in pixels, where the host could read it: a frame takes its shape before the picture arrives */
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  /** the look running live, an address on the thread's host (a dev server's port reaches his Mac as a `port` row) */
  url: z.string().optional(),
  /** the scratch branch that holds its code */
  branch: z.string().optional(),
  /** when it was pinned, epoch ms */
  at: z.number().int()
})
export type Look = z.infer<typeof LookSchema>

/** The look he picked, and the implementation thread that builds it. */
export const LookPickSchema = z.object({ lookId: z.string(), threadId: z.string(), at: z.number().int() })
export type LookPick = z.infer<typeof LookPickSchema>

/** A point on a look: fractions of the frame from its top left, and what a live page says is there. */
export const LookPointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  what: z.string().max(LOOK_POINT_WHAT_MAX).optional()
})
export type LookPoint = z.infer<typeof LookPointSchema>

/**
 * A note of his on a look, or on a point of it. Kept with the look from the
 * moment he writes it; it reaches the thread when he sends his notes, all
 * the unsent ones as one message of his with each look named.
 */
export const LookNoteSchema = z.object({
  id: z.string(),
  lookId: z.string(),
  text: z.string(),
  point: LookPointSchema.optional(),
  /** the size and theme he was looking at ("Phone", "Dark"), where the look ran live */
  size: z.string().max(24).optional(),
  theme: z.string().max(24).optional(),
  at: z.number().int(),
  /** when it reached the thread; absent while it waits to be sent */
  sentAt: z.number().int().optional()
})
export type LookNote = z.infer<typeof LookNoteSchema>

/**
 * What `looks.get` answers and the `looks` push carries: a thread's looks in
 * the order pinned, his picks in the order made, one a look at most (a
 * look built again replaces its own pick), and his notes in the order
 * written (absent from a row kept before notes).
 */
export const ThreadLooksSchema = z.object({
  sessionId: z.string(),
  looks: z.array(LookSchema),
  picks: z.array(LookPickSchema),
  notes: z.array(LookNoteSchema).optional()
})
export type ThreadLooks = z.infer<typeof ThreadLooksSchema>
/** The part of a thread's looks its state is read from. */
export type LooksDoc = Pick<ThreadLooks, 'looks' | 'picks'>

export const noLooks = (sessionId: string): ThreadLooks => ({ sessionId, looks: [], picks: [] })

const NO_NOTES: readonly LookNote[] = []
/** His notes on a thread's looks, in the order written. */
export const notesOf = (doc: Pick<ThreadLooks, 'notes'> | null | undefined): readonly LookNote[] => doc?.notes ?? NO_NOTES
/** His notes on one look. */
export const notesOn = (doc: Pick<ThreadLooks, 'notes'> | null | undefined, lookId: string): LookNote[] => notesOf(doc).filter((note) => note.lookId === lookId)
/** The notes that have not reached the thread yet. */
export const unsentNotes = (doc: Pick<ThreadLooks, 'notes'> | null | undefined): LookNote[] => notesOf(doc).filter((note) => note.sentAt === undefined)

/** The settings row that keeps a thread's looks on its host. */
export const looksRowKey = (sessionId: string): string => `looks:${sessionId}`

/** His pick of one look, when he has made it. */
export const pickOf = (doc: { picks: readonly LookPick[] }, lookId: string): LookPick | undefined => doc.picks.find((pick) => pick.lookId === lookId)

/** What `looks.build` answers: the implementation thread it started (or the one already building that look). */
export const LookBuiltSchema = z.object({ threadId: z.string(), title: z.string() })
export type LookBuilt = z.infer<typeof LookBuiltSchema>

/**
 * What a board row carries of a prototype's looks (contract-batch.ts
 * `BoardDigest.looks`): the newest round's count, up to DIGEST_LOOKS_MAX of
 * its looks as small pictures, whether the thread is showing them (it has
 * stopped working and he has picked none of this round), and the title of
 * the look he picked last once he has.
 */
export const DigestLooksSchema = z.object({
  count: z.number().int(),
  round: z.number().int(),
  showing: z.boolean(),
  picked: z.string().optional(),
  thumbs: z.array(z.object({ id: z.string(), title: z.string(), thumb: z.string().optional() })).max(DIGEST_LOOKS_MAX)
})
export type DigestLooks = z.infer<typeof DigestLooksSchema>

/** The newest round's number; 0 with no looks. */
export const newestRound = (looks: readonly Look[]): number => looks.reduce((n, look) => Math.max(n, look.round), 0)

/** The looks of one round, in the order pinned. */
export const looksOfRound = (looks: readonly Look[], round: number): Look[] => looks.filter((look) => look.round === round)

/** The rounds, newest first, each with its looks in the order pinned. */
export function roundsOf(looks: readonly Look[]): { round: number; looks: Look[] }[] {
  const rounds = [...new Set(looks.map((look) => look.round))].sort((a, b) => b - a)
  return rounds.map((round) => ({ round, looks: looksOfRound(looks, round) }))
}

/** A look's letter within its round, as he and the thread say it ("build B"): A, B, … Z, then AA. */
export function lookLetter(index: number): string {
  let n = index
  let out = ''
  do {
    out = String.fromCharCode(65 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return out
}

/** The letter of one look among its thread's looks; '' when it is not there. */
export function letterOf(looks: readonly Look[], lookId: string): string {
  const look = looks.find((each) => each.id === lookId)
  if (!look) return ''
  return lookLetter(looksOfRound(looks, look.round).findIndex((each) => each.id === lookId))
}

/** The statuses a thread works in: it is not showing looks while in one. */
const AT_WORK: ReadonlySet<string> = new Set(['queued', 'starting', 'running', 'watching'])

/** A thread as the looks' rules read it: its status, and what it still waits on in the background (`SessionMeta.background`). */
export interface LooksThread {
  status: string
  background?: { agents: readonly string[]; tasks?: readonly { kind: string }[] } | null
}

/**
 * Whether what a thread watches is no more than a preview: no subagent out,
 * and no background task but shell tasks (a dev server is one). A monitor,
 * a workflow, a cron or a subagent is work it waits on.
 */
const previewOnly = (background: LooksThread['background']): boolean => !background?.agents.length && !(background?.tasks ?? []).some((task) => task.kind !== 'shell')

/**
 * Whether a prototype still works: it holds its batch open only then
 * (batch.ts), and shows no looks. A thread told to leave its dev server
 * running ends its turn `watching` that server for good, so a watch counts
 * as work before a look is pinned, while a subagent of it is out, and
 * while it waits on anything but shell tasks: with looks pinned and only
 * shell tasks left, what it watches is its own preview.
 */
export function looksAtWork(thread: LooksThread, pinned = 0): boolean {
  if (thread.status !== 'watching') return AT_WORK.has(thread.status)
  return pinned === 0 || !previewOnly(thread.background)
}

/**
 * For a client that does not hold a thread's looks (the rail, a project's
 * card, the Dock's count): a root prototype that watches no more than a
 * preview reads as settled, so its unread dot shows and its row does not
 * say it is at work.
 */
export function watchesPreview(thread: LooksThread & { threadType?: string | null; parentId?: string | null }): boolean {
  return thread.status === 'watching' && thread.threadType === 'prototype' && !thread.parentId && previewOnly(thread.background)
}

/**
 * How many looks the thread is showing him: the newest round's count while
 * the thread has stopped working and he has picked none of that round; 0
 * otherwise (no looks yet, still building, or a pick is made).
 */
export function showingCount(thread: LooksThread, doc: LooksDoc): number {
  if (looksAtWork(thread, doc.looks.length)) return 0
  const round = newestRound(doc.looks)
  if (!round) return 0
  const shown = looksOfRound(doc.looks, round)
  if (shown.some((look) => pickOf(doc, look.id))) return 0
  return shown.length
}

/** "Showing you 4 looks": a prototype's state once it has shown looks (the board files it under Needs you). */
export const showingWords = (count: number): string => `Showing you ${count} look${count === 1 ? '' : 's'}`

/** What a board row carries of a thread's looks; null with none. */
export function digestLooks(thread: LooksThread, doc: LooksDoc): DigestLooks | null {
  const round = newestRound(doc.looks)
  if (!round) return null
  const shown = looksOfRound(doc.looks, round)
  const last = doc.picks.at(-1)
  const picked = last ? doc.looks.find((look) => look.id === last.lookId) : undefined
  return {
    count: shown.length,
    round,
    showing: showingCount(thread, doc) > 0,
    ...(picked ? { picked: picked.title } : {}),
    thumbs: shown.slice(0, DIGEST_LOOKS_MAX).map((look) => ({ id: look.id, title: look.title, ...(look.thumb ? { thumb: look.thumb } : {}) }))
  }
}

// ── his notes ─────────────────────────────────────────────────────────

const percent = (n: number): string => `${Math.round(n * 100)}%`

/** Where a note points, in words: what is there on a live page, the view he had, and how far across and down. */
export function pointWords(note: Pick<LookNote, 'point' | 'size' | 'theme'>): string {
  if (!note.point) return ''
  const view = [note.size, note.theme].filter(Boolean).join(', ')
  const where = `${percent(note.point.x)} across, ${percent(note.point.y)} down${view ? ` of ${view}` : ''}`
  return note.point.what ? `at ${note.point.what} (${where})` : `at ${where}`
}

/** A look as a note names it: `look B, "Feed" (round 2)`; the round only past the first. */
export function lookNamed(looks: readonly Look[], look: Look): string {
  return `look ${letterOf(looks, look.id)}, "${look.title}"${newestRound(looks) > 1 ? ` (round ${look.round})` : ''}`
}

/** One note as a line of his message: the look named, the point where it has one, then his words. */
export function noteLine(looks: readonly Look[], note: LookNote): string {
  const look = looks.find((each) => each.id === note.lookId)
  const named = look ? lookNamed(looks, look) : 'a look no longer pinned'
  const point = pointWords(note)
  return `${named}${point ? `, ${point}` : ''}: ${note.text.trim()}`
}

/**
 * His notes as the one message the thread reads: each look named, in the
 * order of the looks and then of writing, so the next round answers them.
 */
export function notesMessage(looks: readonly Look[], notes: readonly LookNote[]): string {
  const order = new Map(looks.map((look, i) => [look.id, i]))
  const sorted = [...notes].sort((a, b) => (order.get(a.lookId) ?? looks.length) - (order.get(b.lookId) ?? looks.length) || a.at - b.at)
  if (sorted.length === 1) {
    const line = noteLine(looks, sorted[0])
    return `Note on ${line}`
  }
  return ['Notes on the looks:', ...sorted.map((note) => `- ${noteLine(looks, note).replace(/^l/, 'L').replace(/\n/g, '\n  ')}`)].join('\n')
}

// ── the tools ─────────────────────────────────────────────────────────

export const PIN_LOOK_TOOL_NAME = 'pin_look'
export const PIN_LOOK_TOOL_DESCRIPTION =
  'Pin one look of your prototype: it shows beside this thread\'s chat, where the person compares the looks and picks one. Prototype threads only. Give a picture (a file, or a page as html), a live address, or both. A look pinned again under the same title in the same round replaces the first. A look you did not pin was not shown.'
export const PIN_LOOK_PARAMS = {
  title: `What the look is called, ${LOOK_TITLE_MAX} characters at most: "Two modes".`,
  note: `One line on what sets it apart from the others, ${LOOK_NOTE_MAX} characters at most.`,
  picture: 'Absolute path of a picture of the look on this host (png, jpg, webp or gif); the app keeps its own copy.',
  html: 'In place of picture, where no file exists: the look as one self-contained HTML document. The app draws it 1280px wide and keeps that picture.',
  url: 'The look running live: an http(s) address on this host, such as a dev server page. It reaches his Mac as the dev server does.',
  branch: 'The scratch branch that holds this look\'s code. Kept for the looks that follow until you name another.',
  round: 'The round this look belongs to: the newest when left out. The next number starts a round ("round 2 mocks": round 2 on each of its looks); earlier rounds stay.'
}

export const BUILD_LOOK_TOOL_NAME = 'build_look'
export const BUILD_LOOK_TOOL_DESCRIPTION =
  "Start the implementation thread that builds the look the person picked, seeded with that look, its branch and his notes in this thread; its master is told which look won. Prototype threads only, and only on his word (\"build B\"): never pick for him."
export const BUILD_LOOK_PARAMS = {
  look: 'The look he picked: its letter in the newest round ("B"), its title, or its id.',
  notes: 'What he said about the pick that the build must know, in his words (optional).'
}

// ── the wire ──────────────────────────────────────────────────────────

export const LooksRequestSchemas = [
  // → ThreadLooks: a thread's looks and his pick; every change is the `looks` push.
  request('looks.get', z.object({ sessionId: z.string() })),
  // → LookBuilt: he picks a look ("Build this"): an implementation thread starts, seeded with the look, its branch
  //   and his notes in the thread, and the thread's master is told. A look already picked answers its build.
  request('looks.build', z.object({ sessionId: z.string(), lookId: z.string(), notes: z.string().max(LOOK_BUILD_NOTES_MAX).optional() })),
  // → ThreadLooks[]: the looks of every prototype thread of a project on this host that has pinned one (the
  //   Prototypes place); the threads themselves are the session list's.
  request('looks.list', z.object({ projectId: z.string() })),
  // → ThreadLooks: he writes a note on a look, or on a point of it. Kept with the look at once; it reaches the
  //   thread with `looks.notes.send`.
  request(
    'looks.note',
    z.object({
      sessionId: z.string(),
      lookId: z.string(),
      text: z.string().min(1).max(LOOK_NOTE_TEXT_MAX),
      point: LookPointSchema.optional(),
      size: z.string().max(24).optional(),
      theme: z.string().max(24).optional()
    })
  ),
  // → ThreadLooks: he takes back a note that has not been sent.
  request('looks.note.remove', z.object({ sessionId: z.string(), noteId: z.string() })),
  // → ThreadLooks: every unsent note reaches the thread as one message of his, each look named.
  request('looks.notes.send', z.object({ sessionId: z.string() })),
  // The bridge's pin_look and build_look (src/main/server/looks.ts), for Codex and Muse prototype threads.
  request(
    'app.pinLook',
    z.object({
      sessionId: z.string(),
      title: z.string().max(400),
      note: z.string().max(2_000),
      picture: z.string().max(4_000).optional(),
      html: z.string().max(LOOK_HTML_MAX).optional(),
      url: z.string().max(2_000).optional(),
      branch: z.string().max(400).optional(),
      // Its bounds are the tool's to refuse in words (looks.ts), the same on every harness.
      round: z.number().int().optional()
    })
  ),
  request('app.buildLook', z.object({ sessionId: z.string(), look: z.string().max(400), notes: z.string().max(LOOK_BUILD_NOTES_MAX).optional() }))
] as const
