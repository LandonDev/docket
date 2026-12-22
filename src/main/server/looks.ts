import { nanoid } from 'nanoid'
import { mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, sep } from 'node:path'
import { clampReasoning, modelInfo, resolveModel, supportsContext1m, type ProviderId, type Reasoning } from '@shared/catalog'
import type { CreateSessionInput } from '@shared/contract'
import { writtenByOwner, type Attachment, type SessionMeta, type UserTextBy } from '@shared/events'
import {
  LOOK_BUILD_NOTES_MAX,
  LOOK_HTML_MAX,
  LOOK_NOTE_MAX,
  LOOK_NOTE_TEXT_MAX,
  LOOK_NOTES_MAX,
  LOOK_PAGE_MAX_HEIGHT,
  LOOK_PICTURE_MAX_BYTES,
  LOOK_ROUNDS_MAX,
  LOOK_THUMB_EDGE,
  LOOK_TITLE_MAX,
  LOOKS_PER_ROUND_MAX,
  LookPointSchema,
  ThreadLooksSchema,
  letterOf,
  lookLetter,
  looksOfRound,
  looksRowKey,
  newestRound,
  noLooks,
  notesMessage,
  notesOf,
  notesOn,
  pickOf,
  withRevisions,
  notePointWords,
  unsentNotes,
  type Look,
  type LookBuilt,
  type LookNote,
  type LookPick,
  type LookPoint,
  type LooksDoc,
  type ThreadLooks
} from '@shared/looks'
import type { RolePick } from '@shared/standingRules'
import { attachmentFor } from './attachments'
import { openChecked } from './taskLog'
import type { EventRow } from '@shared/events'

/**
 * A prototype thread's looks on its host (docs/agents/prototype-threads.md):
 * the row that keeps them, the pin, and the pick that starts the build.
 *
 * One settings row per thread (`looks:<sessionId>`), its pictures copied
 * into `<the thread's attachment folder>/looks/`, so a look outlives the
 * scratch worktree it was pictured from and goes when the thread's
 * attachments do. Every change is told to the listeners (the `looks` push,
 * the board's digest).
 *
 * "Build this" (`build`) starts an implementation thread as the prototype's
 * sibling: same project, on the implementer row of its master's recipe
 * where there is one, else the prototype's own model and effort
 * (`buildRunOf`), in its master's batch when it has one, its first message the look, its branch and what he wrote in the
 * prototype thread, with the picture and the thread itself attached. His
 * press starts a new thread of his, at his New threads access; the thread's
 * own `build_look` starts an agent's child, at the prototype's access and no
 * more (docs/agents/new-thread-access.md). The pick is kept, one a look: a
 * second look he picks starts a second build and the first stands. Whoever
 * started the prototype hears which look he picked.
 */

const PICTURE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
/** How many of his messages a build's brief carries, and how much of each. */
export const HIS_NOTES_MAX = 12
export const HIS_NOTE_CHARS = 1_500

export interface PinLookArgs {
  title: string
  note: string
  picture?: string
  /** the look as a page, drawn by the host where no picture file exists */
  html?: string
  url?: string
  branch?: string
  /** the round the look belongs to: the newest when left out; the next number starts a round */
  round?: number
}

/** A look's kept files, and the picture's size where the host could read it. */
interface Kept {
  picture: string
  thumb: string
  page?: string
  width?: number
  height?: number
}

/** Whether these bytes start as one of the four kinds of picture a look may be. */
export function isPicture(head: Buffer): boolean {
  if (head.length < 12) return false
  const png = head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const jpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
  const gif = ['GIF87a', 'GIF89a'].includes(head.toString('latin1', 0, 6))
  const webp = head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP'
  return png || jpg || gif || webp
}

/** An opened file's bytes, read once and never past `max` + 1, then closed: what was checked is what is kept. */
export async function readOpened(fh: import('node:fs/promises').FileHandle, size: number, max: number): Promise<Buffer | null> {
  try {
    const bytes = Buffer.alloc(Math.min(size, max + 1))
    const { bytesRead } = await fh.read(bytes, 0, bytes.length, 0)
    return bytes.subarray(0, bytesRead)
  } catch {
    return null
  } finally {
    await fh.close().catch(() => undefined)
  }
}

/**
 * Why a press on Build this is refused by who pressed, or null. The press
 * is the person's: his window, or a key that could act as him. A thread
 * that reaches the socket (a shell's tc-local) picks through its own
 * `build_look`, which answers for the calling thread alone and gives the
 * build that thread's access; over the press it would name any prototype
 * and take that one's.
 */
export function pressRefusal(by: UserTextBy): string | null {
  if (by.kind === 'owner' || by.kind === 'key') return null
  return 'a thread picks a look with its own build_look tool, on his word; Build this is his press'
}

/** His note on a look (`looks.note`): the look, his words, and where on it he pointed. */
export interface LookNoteArgs {
  lookId: string
  text: string
  point?: LookPoint
  /** the revision the point was placed on; absent, the look's own now */
  rev?: string
  size?: string
  theme?: string
}

export interface BuildLookArgs {
  /** the look: its id, its letter in the newest round, or its title */
  look: string
  /** the revision he saw (his press): a look pinned again since is refused */
  rev?: string
  notes?: string
}

export interface LooksDeps {
  registry: {
    get(sessionId: string): SessionMeta | null
    startWith(
      input: CreateSessionInput,
      text: string,
      opts?: { attachments?: Attachment[]; by?: UserTextBy; ceiling?: SessionMeta['permission']; before?: (created: SessionMeta) => Promise<void> }
    ): Promise<SessionMeta>
    deliverAgentReport?(sessionId: string, report: { agentId: string; title: string; status: string; text: string }): void
    onRemoved?(listener: (sessionIds: string[]) => void): () => void
    /** Every row as it is written: his own rows are his word to a prototype (`heard`). */
    onEvent?(listener: (row: EventRow) => void): () => void
    /** His message into a thread (sessions.ts `send`): a build's first message, sent again after a host exited before it. */
    send?(sessionId: string, text: string, opts?: { attachments?: Attachment[]; by?: UserTextBy }): Promise<unknown>
    /** Whether a thread's log holds a message: a build's first message is on it. */
    hasUserText?(sessionId: string): boolean
    /** The threads on this host (the Prototypes place reads a project's): `archived: undefined` is every one. */
    list?(opts: { archived?: boolean; projectId?: string }): SessionMeta[]
  }
  /**
   * His message into a thread, on its record or not sent at all (forward.ts `deliverOnRecord`): the next turn of a
   * thread at rest, a steer into an open turn. Null when the thread could take none now (it is paused, or the host
   * could only have queued it, and its queue does not outlive a restart): nothing was sent and nothing waits.
   */
  deliver?(thread: SessionMeta, text: string, by: UserTextBy): Promise<'sent' | 'steered' | null>
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
    /** The rows under a prefix: the builds whose first message a boot finds still owed. */
    settingsWithPrefix?(prefix: string): Map<string, string>
  }
  /** Where the thread's attachments land (attachmentDir.ts); the looks go in `looks/` under it. */
  attachmentDir(session: SessionMeta): string
  /** A picture's own size, and its bytes scaled to fit `edge` as a PNG (`small` null when it already fits); null when the host cannot read it (no Electron, an unreadable image). */
  scale?(bytes: Buffer, edge: number): Promise<Scaled | null>
  /** A page drawn as a PNG (html_preview's window, `LOOK_HTML_WIDTH` wide), with its own height and the height drawn; absent where the host has no window to draw in. */
  drawPage?(html: string): Promise<DrawnPage>
  /**
   * His newest rows on the thread's own log, newest first, read back from the store (which lands what is waiting
   * first): the receipt a send of his notes is stamped on. Absent where the host has no log to read (a unit test).
   */
  hisRows?(sessionId: string): Promise<HisRow[]>
  /** What he wrote in the thread after its first message, oldest first, the newest HIS_NOTES_MAX at most (his notes on the looks). */
  hisNotes?(sessionId: string): Promise<string[]>
  /** The batch a thread started from this one joins (orchestration.ts batchMembershipOf). */
  membership?(starter: SessionMeta): { masterId: string } | {}
  /** The implementer row of the recipe the prototype's master holds (masterRules.ts `pickFor`); none outside a batch or where the master names none. */
  implementer?(proto: SessionMeta): RolePick | undefined
  /** The worktrees the host recorded the thread making (its ledger's `worktree` rows) and the repos open to it: a pin's picture may come from them. */
  ownWorktrees?(sessionId: string): string[]
  /** Every folder the thread's attachments may sit in (attachmentDir.ts `attachmentDirsOf`: where they land now, and
   *  the fallback a draft's uploads took before its project was known); absent, `attachmentDir` alone. */
  attachmentDirs?(session: SessionMeta): string[]
  /** A build was made for a prototype (its first row, before its message): a far owner's prototype hands it its owner (crossHostThreads.ts `carryOwner`). */
  onBuilt?(proto: SessionMeta, built: SessionMeta): void
  /** The shell calls that opened the thread's live dev servers (its `port` rows' `callId`): its preview, and no other task. */
  previews?(sessionId: string): ReadonlySet<string>
  now?: () => number
}

/** A page as html_preview's window drew it: the picture, the page's own height, and how much of it the picture holds. */
export interface DrawnPage {
  png: Buffer
  contentHeight: number
  capturedHeight: number
}

/** What the host read of a picture: its size, and a small copy when it is larger than the edge asked for. */
export interface Scaled {
  width: number
  height: number
  small: Buffer | null
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const USER_TEXT = `json_extract(payload, '$.type') = 'user-text'`
/** `writtenByOwner` as the store reads it: his rows are picked before the limit, so a long run of reports never hides his last word. */
const HIS_TEXT = `${USER_TEXT} AND (json_extract(payload, '$.by.kind') = 'owner' OR (json_extract(payload, '$.by.kind') = 'key' AND json_extract(payload, '$.by.owner')))`

/**
 * What he wrote in a thread after its first message, oldest first: the
 * newest `max` of his own rows, read from the thread's end, so a long
 * thread's latest word is never the one left out.
 */
export async function hisNotesOf(
  read: (opts: { afterSeq: number; limit: number; whereSql: string; newest?: boolean }) => Promise<Pick<EventRow, 'seq' | 'event'>[]>,
  his: (by: UserTextBy) => boolean,
  max = HIS_NOTES_MAX
): Promise<string[]> {
  const [first] = await read({ afterSeq: 0, limit: 1, whereSql: USER_TEXT })
  if (!first) return []
  const rows = await read({ afterSeq: first.seq, limit: max * 4, whereSql: HIS_TEXT, newest: true })
  return [...rows]
    .sort((a, b) => b.seq - a.seq)
    .flatMap((row) => (row.event.type === 'user-text' && row.event.by && his(row.event.by) && row.event.text.trim() ? [row.event.text] : []))
    .slice(0, max)
    .reverse()
}

/** One of his rows on a thread's log: its place in it, its words, and when it was written. */
export interface HisRow {
  seq: number
  text: string
  at: number
}

/** How many of his newest rows a receipt reads: the one just written is the newest of them. */
export const HIS_ROWS = 8

/** His newest rows on a thread's log, newest first, with their place in it (`LooksDeps.hisRows`). */
export async function hisRowsOf(
  read: (opts: { afterSeq: number; limit: number; whereSql: string; newest?: boolean }) => Promise<Pick<EventRow, 'seq' | 'ts' | 'event'>[]>,
  his: (by: UserTextBy) => boolean,
  max = HIS_ROWS
): Promise<HisRow[]> {
  const rows = await read({ afterSeq: 0, limit: max, whereSql: HIS_TEXT, newest: true })
  return [...rows].sort((a, b) => b.seq - a.seq).flatMap((row) => (row.event.type === 'user-text' && row.event.by && his(row.event.by) ? [{ seq: row.seq, text: row.event.text, at: row.ts }] : []))
}

/** The calls that opened a thread's live dev servers, from its ledger rows (`LooksDeps.previews`). */
export function previewCallsOf(rows: readonly { kind: string; callId?: string | null; callSure?: boolean }[]): Set<string> {
  // Only a call the host tied to its listener by an identity it verified: a guessed call (the latest one, a time)
  // could be a build, and a build is work.
  return new Set(rows.flatMap((row) => (row.kind === 'port' && row.callId && row.callSure ? [row.callId] : [])))
}

const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
const real = (path: string): Promise<string | null> => realpath(path).catch(() => null)

/** Electron's nativeImage, where this process has it (the app; never a unit test). */
export async function electronScale(bytes: Buffer, edge: number): Promise<Scaled | null> {
  try {
    const electron = (await import('electron')) as unknown as { nativeImage?: typeof import('electron').nativeImage }
    const native = electron.nativeImage
    if (!native) return null
    const img = native.createFromBuffer(bytes)
    if (img.isEmpty()) return null
    const { width, height } = img.getSize()
    const k = Math.min(1, edge / Math.max(width, height))
    const small = k >= 1 ? null : img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'good' }).toPNG()
    return { width, height, small }
  } catch {
    return null
  }
}

/** What a build runs on. */
export interface BuildRun {
  provider: ProviderId
  model: string
  reasoning: Reasoning
  context1m: boolean
}

/**
 * The model a picked look is built on: the implementer row of the master's
 * recipe where the prototype is in a batch whose master names one this host
 * serves (the row's effort and window where its model takes them), else the
 * prototype's own model, effort and window.
 */
export function buildRunOf(proto: Pick<SessionMeta, 'provider' | 'model' | 'reasoning' | 'context1m'>, row?: RolePick): BuildRun {
  const own: BuildRun = { provider: proto.provider, model: proto.model, reasoning: proto.reasoning, context1m: !!proto.context1m && supportsContext1m(proto.provider, proto.model) }
  if (!row) return own
  const routed = resolveModel(row.provider ?? proto.provider, row.model)
  const info = modelInfo(routed.provider, routed.model)
  if (!info) return own
  return {
    provider: routed.provider,
    model: routed.model,
    reasoning: clampReasoning(routed.provider, routed.model, row.reasoning ?? info.defaultReasoning ?? proto.reasoning, info),
    context1m: !!row.context1m && supportsContext1m(routed.provider, routed.model, info)
  }
}

/** The first message of the thread that builds a picked look. */
export function buildBrief(proto: Pick<SessionMeta, 'id' | 'title'>, doc: ThreadLooks, look: Look, hisNotes: readonly string[], notes?: string, byThread = false): string {
  const letter = letterOf(doc.looks, look.id)
  const rounds = newestRound(doc.looks)
  const where = `look ${letter}${rounds > 1 ? ` of round ${look.round}` : ''}`
  const lines = [
    `Build the look ${byThread ? 'the prototype thread started on his word' : 'he picked'} from the prototype thread "${proto.title}" (${proto.id}): ${where}, "${look.title}".`,
    `What sets it apart: ${look.note}`,
    look.branch
      ? `Its code is on the scratch branch ${look.branch}${doc.looks.some((each) => each.id !== look.id && each.branch === look.branch) ? ', beside the other looks: take this one\'s alone' : ''}. That branch is a prototype and never merges: read it, take what is right from it, and build the real thing on the project branch.`
      : look.page
        ? 'The look was shown as a page, with no branch: its code is the page below.'
        : 'The look was shown as a picture alone: there is no code to start from.',
    look.picture ? `Picture: ${look.picture} (attached)${look.pageHeight ? `, the page's first ${LOOK_PAGE_MAX_HEIGHT.toLocaleString('en-US')}px of ${look.pageHeight.toLocaleString('en-US')}px` : ''}` : null,
    look.page ? `The page itself, self-contained HTML: ${look.page} (attached)` : null,
    look.url ? `It ran live at ${look.url} while the prototype thread's server was up.` : null
  ].filter((line): line is string => line !== null)
  const onIt = notesOn(doc, look.id).filter((note) => note.text.trim())
  if (onIt.length)
    lines.push(
      '',
      'His notes on this look:',
      ...onIt.map((note) => {
        const point = notePointWords(note, look)
        return `> ${point ? `${point}: ` : ''}${note.text.trim().replace(/\n/g, '\n> ')}`
      })
    )
  const said = hisNotes.map((note) => note.trim()).filter(Boolean)
  if (said.length) lines.push('', 'What he wrote in the prototype thread, oldest first:', ...said.map((note) => `> ${note.replace(/\n/g, '\n> ')}`))
  const extra = notes?.trim()
  if (extra) lines.push('', `With the pick he said: ${extra}`)
  lines.push('', 'The prototype thread is attached: read it for the other looks and why this one won.')
  return lines.join('\n')
}

export class Looks {
  private readonly listeners = new Set<(doc: ThreadLooks) => void>()
  private readonly rows = new Map<string, ThreadLooks>()
  /** the notes being sent now, per thread: a second Send joins it */
  private readonly sending = new Map<string, Promise<ThreadLooks | string>>()
  /** the build starting now, per thread, and the look and revision it is for: a second press on that picture joins it */
  private readonly building = new Map<string, { lookId: string; rev?: string; run: Promise<LookBuilt | string> }>()
  private readonly now: () => number
  private detach: (() => void) | null = null

  constructor(private readonly deps: LooksDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Follow the registry: a deleted thread's row goes (its pictures go with its attachments). */
  attach(): () => void {
    if (this.detach) return this.detach
    // His rows as they land: a message of his, taken, is his word to a prototype, as of when he submitted it.
    const offRows = this.deps.registry.onEvent?.((row) => {
      const ev = row.event
      if (ev.type !== 'user-text' || !ev.by || ev.forward || this.ownTexts.get(row.sessionId)?.has(ev.text)) return
      this.heard(row.sessionId, ev.by, ev.submittedAt ?? row.ts)
    })
    const off = this.deps.registry.onRemoved?.((ids) => {
      for (const id of ids) {
        this.rows.delete(id)
        if (this.deps.store.getSetting(looksRowKey(id)) !== null) this.deps.store.setSetting(looksRowKey(id), null)
      }
    })
    this.detach = () => {
      off?.()
      offRows?.()
      this.detach = null
    }
    this.finishBuilds()
    return this.detach
  }

  onChange(listener: (doc: ThreadLooks) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** A thread's looks; none for a thread that pinned nothing. */
  get(sessionId: string): ThreadLooks {
    const held = this.rows.get(sessionId)
    if (held) return held
    let doc = noLooks(sessionId)
    const raw = this.deps.store.getSetting(looksRowKey(sessionId))
    if (raw) {
      try {
        const parsed = ThreadLooksSchema.safeParse(JSON.parse(raw))
        // A row from before revisions: each picture takes its own lasting one, and its pick that picture's.
        if (parsed.success) doc = withRevisions({ ...parsed.data, sessionId })
      } catch {
        // an unreadable row reads as no looks
      }
    }
    this.rows.set(sessionId, doc)
    return doc
  }

  /** A thread's looks as its state is read on this host (batch.ts, the board's digest, the settle report): with the calls that opened its preview. */
  held(sessionId: string): LooksDoc {
    const doc = this.get(sessionId)
    return this.deps.previews ? { ...doc, previews: this.deps.previews(sessionId) } : doc
  }

  private save(doc: ThreadLooks): void {
    this.rows.set(doc.sessionId, doc)
    this.deps.store.setSetting(looksRowKey(doc.sessionId), JSON.stringify(doc))
    for (const l of this.listeners) l(doc)
  }

  /** Why this thread pins and builds no looks, or null. */
  private refusal(session: SessionMeta, tool: 'pin_look' | 'build_look'): string | null {
    if (session.threadType === 'prototype' && !session.parentId) return null
    const pin = tool === 'pin_look'
    const instead = session.parentId
      ? pin
        ? 'Send the look to the prototype thread that spawned you; it pins it.'
        : 'Tell the prototype thread that spawned you which look he picked; it starts the build.'
      : pin
        ? 'Show a picture with html_render, or ask the person for a prototype thread.'
        : 'Start the build yourself with app_start_thread.'
    return `refused: ${tool} is a prototype thread's tool, and this is ${session.parentId ? 'a subagent' : `a ${session.threadType ?? 'plain'} thread`}. ${instead}`
  }

  /** Pins of one thread run one at a time, each on the row the one before it wrote (a harness may call the tool several times at once). */
  private readonly pinning = new Map<string, Promise<void>>()

  /** `pin_look`: pin one look, or replace the one of that title in its round. Never throws. */
  pin(caller: SessionMeta, args: PinLookArgs): Promise<string> {
    const before = this.pinning.get(caller.id) ?? Promise.resolve()
    const run = before.then(() => this.pinNow(caller, args)).catch((err) => `refused: the look could not be pinned (${err instanceof Error ? err.message : String(err)}).`)
    const tail = run.then(() => {})
    this.pinning.set(caller.id, tail)
    void tail.then(() => {
      if (this.pinning.get(caller.id) === tail) this.pinning.delete(caller.id)
    })
    return run
  }

  private async pinNow(caller: SessionMeta, args: PinLookArgs): Promise<string> {
    const session = this.deps.registry.get(caller.id) ?? caller
    const no = this.refusal(session, 'pin_look')
    if (no) return no
    const title = oneLine(args.title ?? '')
    const note = oneLine(args.note ?? '')
    if (!title) return 'refused: a look needs a title.'
    if (title.length > LOOK_TITLE_MAX) return `refused: the title is ${title.length} characters; ${LOOK_TITLE_MAX} at most.`
    if (!note) return 'refused: a look needs one line on what sets it apart (note).'
    if (note.length > LOOK_NOTE_MAX) return `refused: the note is ${note.length} characters; ${LOOK_NOTE_MAX} at most. One line: what sets this look apart.`
    const url = args.url?.trim() || undefined
    const picture = args.picture?.trim() || undefined
    const html = args.html?.trim() ? args.html : undefined
    if (!url && !picture && !html) return 'refused: a look needs a picture (a file, or a page as html), a live address (url), or both.'
    if (picture && html) return 'refused: give picture or html, not both.'
    if (url && !/^https?:\/\/\S+$/i.test(url)) return `refused: url must be an http(s) address, not "${url.slice(0, 80)}".`
    let bytes: Buffer | null = null
    /** the page's own height, where its picture holds only its top */
    let pageHeight: number | undefined
    if (html) {
      if (html.length > LOOK_HTML_MAX) return `refused: the page is ${html.length} characters; ${LOOK_HTML_MAX} at most.`
      if (!this.deps.drawPage) return 'refused: this host cannot draw a page. Save a picture of the look as a file and pass its path as picture.'
      try {
        const drawn = await this.deps.drawPage(html)
        bytes = drawn.png
        if (drawn.contentHeight > drawn.capturedHeight) pageHeight = Math.round(drawn.contentHeight)
      } catch (err) {
        return `refused: the page could not be drawn (${err instanceof Error ? err.message : String(err)}).`
      }
      if (!isPicture(bytes) || bytes.length > LOOK_PICTURE_MAX_BYTES) return 'refused: the page drew no picture the app can keep. Save a picture of the look as a file and pass its path as picture.'
    }
    if (picture) {
      if (!isAbsolute(picture)) return `refused: picture must be an absolute path, not "${picture.slice(0, 120)}".`
      if (!PICTURE_EXTS.has(extname(picture).toLowerCase())) return `refused: picture must be a png, jpg, webp or gif file, not "${extname(picture) || 'a file with no extension'}".`
      // Only the thread's own files: a picture another thread or workspace kept would reach this thread's readers and
      // its build. One checked open (taskLog.ts openChecked): resolved, judged, opened without following a last link,
      // and the file as opened judged again where it really is; the bytes are read from that open file.
      const source = await real(picture)
      if (!source) return `refused: no picture at ${picture}.`
      const opened = await openChecked(source, (at) => this.ownFile(session, at))
      if (!opened) return (await this.ownFile(session, source)) ? `refused: no picture at ${picture}.` : `refused: ${picture} is not one of this thread's files. Save the picture in your scratch worktree or this thread's folder (${session.cwd}) and pin that.`
      bytes = await readOpened(opened.fh, opened.st.size, LOOK_PICTURE_MAX_BYTES)
      if (!bytes) return `refused: no picture at ${picture}.`
      if (bytes.length > LOOK_PICTURE_MAX_BYTES) return `refused: the picture is over ${LOOK_PICTURE_MAX_BYTES / 1024 / 1024} MiB; ${LOOK_PICTURE_MAX_BYTES / 1024 / 1024} at most.`
      // The app keeps the file where a window may read it: only a picture is kept, whatever the name says or links to.
      if (!isPicture(bytes)) return `refused: ${picture} is not a png, jpg, webp or gif picture.`
    }

    const doc = this.get(session.id)
    const latest = newestRound(doc.looks)
    const round = args.round ?? Math.max(latest, 1)
    if (!Number.isInteger(round) || round < 1) return 'refused: round is a whole number from 1.'
    if (round > latest + 1) return `refused: round ${round} does not follow round ${latest}; the next round is ${latest + 1}.`
    if (round > LOOK_ROUNDS_MAX) return `refused: a thread keeps ${LOOK_ROUNDS_MAX} rounds at most.`
    const inRound = looksOfRound(doc.looks, round)
    const had = inRound.find((look) => look.title.toLowerCase() === title.toLowerCase())
    if (!had && inRound.length >= LOOKS_PER_ROUND_MAX) return `refused: a round holds ${LOOKS_PER_ROUND_MAX} looks at most. Start round ${latest + 1}, or pin again under a title already there to replace it.`
    // The branch holds for the looks that follow until the thread names another.
    const branch = args.branch?.trim() || had?.branch || doc.looks.at(-1)?.branch
    const id = had?.id ?? nanoid(10)
    // Each pin is a revision of its own: a pick names the picture he saw, never one pinned over it later.
    const rev = nanoid(6)

    let kept: Kept | null = null
    if (bytes) {
      try {
        kept = await this.keep(session, `${id}-${rev}`, bytes, picture ? extname(picture).toLowerCase() : '.png', html)
      } catch (err) {
        return `refused: the picture could not be kept (${err instanceof Error ? err.message : String(err)}).`
      }
    }
    // The thread was deleted while the picture was copied: its row stays gone, and the copy goes too.
    if (!this.deps.registry.get(session.id)) {
      await this.drop(kept)
      return 'refused: this thread is gone.'
    }
    const look: Look = {
      id,
      round,
      title,
      note,
      ...(kept ? kept : {}),
      ...(pageHeight ? { pageHeight } : {}),
      ...(url ? { url } : {}),
      ...(branch ? { branch } : {}),
      rev,
      at: this.now()
    }
    const looks = had ? doc.looks.map((each) => (each.id === id ? look : each)) : [...doc.looks, look]
    // A replaced look's files stay on disk until the thread's attachments go: a build that picked the look a
    // moment ago still reads the picture it named.
    this.save({ ...this.get(session.id), looks })
    const shown = looksOfRound(looks, round)
    const letter = lookLetter(shown.findIndex((each) => each.id === id))
    const rounds = round > 1 ? ` of round ${round}` : ''
    const cut = pageHeight ? ` Its picture holds the page's first ${LOOK_PAGE_MAX_HEIGHT.toLocaleString('en-US')}px of ${pageHeight.toLocaleString('en-US')}px; the page itself is kept for the build.` : ''
    return `${had ? 'Replaced' : 'Pinned'} look ${letter}${rounds}: "${title}" (${id}); round ${round} has ${shown.length} look${shown.length === 1 ? '' : 's'}.${cut}`
  }

  /**
   * Whether a resolved path is the thread's own: in its attachments, in a
   * worktree of its repo that has its scratch branch out, or in its folder,
   * though never in another worktree there nor in another thread's
   * attachments.
   */
  async ownFile(session: SessionMeta, path: string): Promise<boolean> {
    // Its attachments, wherever they may sit.
    for (const dir of this.deps.attachmentDirs?.(session) ?? [this.deps.attachmentDir(session)]) {
      const mine = await real(dir)
      if (mine && within(path, mine)) return true
    }
    // A worktree the host recorded it making, or a repo it opened: the host's own record, never a branch the pin names.
    for (const tree of this.deps.ownWorktrees?.(session.id) ?? []) {
      const at = await real(tree)
      if (at && within(path, at)) return true
    }
    const folder = session.cwd ? await real(session.cwd) : null
    if (!folder || !within(path, folder)) return false
    // Its folder, less every thread's attachments but its own and any checkout nested in it (a worktree or a clone,
    // listed or not, is found by its `.git` on the way up).
    const attachments = await real(dirname(this.deps.attachmentDir(session)))
    if (attachments && within(path, attachments)) return false
    for (let dir = dirname(path); dir !== folder && within(dir, folder); dir = dirname(dir)) {
      if (await stat(join(dir, '.git')).then(() => true, () => false)) return false
    }
    return true
  }

  /**
   * The app's own copy of a look's picture, and its small one, under names
   * of their own each time: a replaced picture never shares a path with the
   * one before it, so no reader holds the old bytes under the new look. The
   * folder must be the thread's own `looks` folder and no link elsewhere.
   */
  private async keep(session: SessionMeta, stem: string, bytes: Buffer, ext: string, html?: string): Promise<Kept> {
    const home = this.deps.attachmentDir(session)
    const dir = join(home, 'looks')
    await mkdir(dir, { recursive: true })
    if ((await realpath(dir)) !== join(await realpath(home), 'looks')) throw new Error("the thread's looks folder is a link to another place")
    const picture = join(dir, `${stem}${ext}`)
    // `wx`: a name of its own is never an existing file's.
    await writeFile(picture, bytes, { flag: 'wx' })
    // A look pinned as a page keeps the page: the build reads its code, where the picture is all a file pin leaves.
    const page = html ? join(dir, `${stem}.html`) : undefined
    if (page) await writeFile(page, html!, { flag: 'wx' })
    const withPage = page ? { page } : {}
    const read = await (this.deps.scale ?? (async () => null))(bytes, LOOK_THUMB_EDGE).catch(() => null)
    const size = read && read.width > 0 && read.height > 0 ? { width: read.width, height: read.height } : {}
    if (!read?.small) return { picture, thumb: picture, ...withPage, ...size }
    const thumb = join(dir, `${stem}.thumb.png`)
    // A small copy that cannot be written is no reason to lose the look: the picture stands in for it, and what the
    // failed write left goes.
    const wrote = await writeFile(thumb, read.small, { flag: 'wx' }).then(
      () => true,
      () => false
    )
    if (!wrote) await rm(thumb, { force: true }).catch(() => {})
    return { picture, thumb: wrote ? thumb : picture, ...withPage, ...size }
  }

  /** Remove a look's kept files. */
  private async drop(kept: Pick<Kept, 'picture' | 'thumb' | 'page'> | null): Promise<void> {
    if (!kept) return
    for (const path of new Set([kept.picture, kept.thumb, kept.page].filter((each): each is string => !!each))) await rm(path, { force: true }).catch(() => {})
  }

  /** The Prototypes place: the looks of every root prototype of a project on this host that has pinned one, archived ones included. */
  list(projectId: string): ThreadLooks[] {
    const threads = this.deps.registry.list?.({ archived: undefined, projectId }) ?? []
    return threads
      .filter((thread) => thread.projectId === projectId && thread.threadType === 'prototype' && !thread.parentId)
      .map((thread) => this.get(thread.id))
      .filter((doc) => doc.looks.length > 0)
  }

  /** Why a note on this thread is refused, or null: the press is his, on a root prototype. */
  private noteRefusal(sessionId: string, by: UserTextBy): string | null {
    // A note goes to the thread as his own message and is read back as his: his window, or a key of his own.
    if (!writtenByOwner(by)) return 'refused: a note on a look is his to write, from his own window.'
    const thread = this.deps.registry.get(sessionId)
    if (!thread) return 'refused: this thread is gone.'
    if (thread.threadType !== 'prototype' || thread.parentId) return 'refused: notes are on the looks of a prototype thread, and this is not one.'
    return null
  }

  /**
   * `looks.note`: his note on a look, or on a point of it, kept at once and
   * sent with `sendNotes`. When the thread keeps LOOK_NOTES_MAX, the oldest
   * sent note makes room; with none sent the note is refused.
   */
  note(sessionId: string, args: LookNoteArgs, by: UserTextBy): ThreadLooks | string {
    const no = this.noteRefusal(sessionId, by)
    if (no) return no
    const doc = this.get(sessionId)
    const onLook = doc.looks.find((look) => look.id === args.lookId)
    if (!onLook) return 'refused: that look is not one of this thread\'s looks.'
    const text = (args.text ?? '').trim()
    if (!text) return 'refused: a note needs words.'
    if (text.length > LOOK_NOTE_TEXT_MAX) return `refused: the note is ${text.length} characters; ${LOOK_NOTE_TEXT_MAX} at most.`
    const point = args.point ? LookPointSchema.safeParse(args.point) : null
    if (point && !point.success) return 'refused: a point is two fractions of the look, from 0 to 1 across and down.'
    let notes = [...notesOf(doc)]
    if (notes.length >= LOOK_NOTES_MAX) {
      const oldestSent = notes.findIndex((each) => each.sentAt !== undefined)
      if (oldestSent < 0) return `refused: this thread keeps ${LOOK_NOTES_MAX} notes at most. Send them, or remove some.`
      notes.splice(oldestSent, 1)
    }
    const size = oneLine(args.size ?? '').slice(0, 24)
    const theme = oneLine(args.theme ?? '').slice(0, 24)
    const kept: LookNote = {
      id: nanoid(10),
      lookId: args.lookId,
      text,
      // A point is of the picture it was placed on: pinned again since, it is words about that one (`notePointWords`).
      // One sent with no revision (an older window) could be of any picture the look has had: its words are kept alone.
      ...(point?.success && args.rev ? { point: point.data, rev: args.rev } : {}),
      ...(size ? { size } : {}),
      ...(theme ? { theme } : {}),
      at: this.now()
    }
    notes = [...notes, kept]
    const next = { ...doc, notes }
    this.save(next)
    return next
  }

  /** `looks.note.remove`: he takes back a note that has not reached the thread. */
  removeNote(sessionId: string, noteId: string, by: UserTextBy): ThreadLooks | string {
    const no = this.noteRefusal(sessionId, by)
    if (no) return no
    const doc = this.get(sessionId)
    const note = notesOf(doc).find((each) => each.id === noteId)
    if (!note) return 'refused: no such note on this thread.'
    if (note.sentAt !== undefined) return 'refused: that note has reached the thread already, so it stays.'
    // A send in flight holds the notes it read: removed now, it would still carry his words to the thread.
    if (this.reserved.get(sessionId)?.has(noteId)) return 'refused: that note is being sent now. Once the send ends, remove it if it did not go.'
    const next = { ...doc, notes: notesOf(doc).filter((each) => each.id !== noteId) }
    this.save(next)
    return next
  }

  /**
   * `looks.notes.send`: every unsent note reaches the thread as one message
   * of his, each look named, by the path his own Send takes. The notes are
   * stamped sent only once the send has gone; a failed send stamps nothing.
   * Two calls at once send once.
   */
  sendNotes(sessionId: string, by: UserTextBy): Promise<ThreadLooks | string> {
    const no = this.noteRefusal(sessionId, by)
    if (no) return Promise.resolve(no)
    const flying = this.sending.get(sessionId)
    if (flying) return flying
    const run = this.sendNow(sessionId, by).finally(() => this.sending.delete(sessionId))
    this.sending.set(sessionId, run)
    return run
  }

  /** The notes messages the host is sending now, per thread: their rows are his notes, never his word to build. */
  private readonly ownTexts = new Map<string, Set<string>>()

  /** The notes a send in flight carries, per thread, held from its first line until it ends: Remove waits for them. */
  private readonly reserved = new Map<string, ReadonlySet<string>>()

  private async sendNow(sessionId: string, by: UserTextBy): Promise<ThreadLooks | string> {
    const doc = this.get(sessionId)
    const unsent = unsentNotes(doc)
    if (!unsent.length) return 'refused: no notes wait to be sent.'
    // The exact notes this send carries are held before its first wait, and given back however it ends.
    this.reserved.set(sessionId, new Set(unsent.map((note) => note.id)))
    try {
      return await this.sendReserved(sessionId, doc, unsent, by)
    } finally {
      this.reserved.delete(sessionId)
    }
  }

  private async sendReserved(sessionId: string, doc: ThreadLooks, unsent: LookNote[], by: UserTextBy): Promise<ThreadLooks | string> {
    const thread = this.deps.registry.get(sessionId)
    if (!thread) return 'refused: this thread is gone.'
    // A send would bring an archived thread back; he restores it himself.
    if (thread.archived) return `refused: "${thread.title}" is archived. Restore it, then send the notes.`
    // A paused thread would only queue them, and the queue is lost with the host: the notes wait here, unsent.
    if (thread.status === 'paused') return `refused: "${thread.title}" is paused. Resume it, then send the notes.`
    const deliver = this.deps.deliver
    if (!deliver) return 'refused: this host cannot send his notes.'
    const message = notesMessage(doc.looks, unsent)
    // The receipt is the thread's own log: a row of his with these words, written after this point. A send that
    // fails after its row is written is still sent (a second press would write the words twice), and one that
    // answers well with no row is not.
    const hisRows = this.deps.hisRows
    const last = hisRows ? ((await hisRows(sessionId))[0]?.seq ?? 0) : 0
    let went: 'sent' | 'steered' | null = null
    let failed = ''
    // The message the host itself writes from his notes is his, but no word to build: its row is not heard.
    const own = this.ownTexts.get(sessionId) ?? new Set<string>()
    own.add(message)
    this.ownTexts.set(sessionId, own)
    let onRecord = false
    try {
      try {
        went = await deliver(thread, message, by)
      } catch (err) {
        failed = err instanceof Error ? err.message : String(err)
      }
      onRecord = hisRows ? (await hisRows(sessionId)).some((row) => row.seq > last && row.text === message) : went !== null
    } finally {
      own.delete(message)
      if (!own.size) this.ownTexts.delete(sessionId)
    }
    if (!onRecord) return failed ? `refused: the notes were not sent (${failed}).` : `refused: "${thread.title}" could not take the notes just now. They are kept: send them again in a moment.`
    // The thread went while the message was sent: no row comes back for it.
    if (!this.deps.registry.get(sessionId)) return 'refused: this thread is gone.'
    const sent = new Set(unsent.map((note) => note.id))
    const at = this.now()
    const now = this.get(sessionId)
    const next = { ...now, notes: notesOf(now).map((note) => (sent.has(note.id) ? { ...note, sentAt: at } : note)) }
    this.save(next)
    return next
  }

  /** The look a thread's word names: an id, a letter of the newest round, or a title. */
  find(doc: ThreadLooks, named: string): Look | null {
    const want = oneLine(named)
    if (!want) return null
    const byId = doc.looks.find((look) => look.id === want)
    if (byId) return byId
    const shown = looksOfRound(doc.looks, newestRound(doc.looks))
    const letter = want.replace(/^look\s+/i, '').toUpperCase()
    const byLetter = shown.find((_, i) => lookLetter(i) === letter)
    if (byLetter) return byLetter
    const lower = want.toLowerCase()
    return [...shown, ...doc.looks].find((look) => look.title.toLowerCase() === lower) ?? null
  }

  /**
   * "Build this": start the implementation thread for a look, keep the pick,
   * tell whoever started the prototype. A look already picked answers its
   * own build while that thread is there, whatever else he has picked since;
   * a string is a refusal in words. A second ask for the same look while its
   * build starts joins the first; one for another look is refused until the
   * first has started.
   */
  build(caller: SessionMeta, args: BuildLookArgs, by: UserTextBy, ceiling?: SessionMeta['permission']): Promise<LookBuilt | string> {
    const proto = this.deps.registry.get(caller.id) ?? caller
    const no = this.refusal(proto, 'build_look')
    if (no) return Promise.resolve(no)
    const doc = this.get(proto.id)
    if (!doc.looks.length) return Promise.resolve('refused: this thread has pinned no looks yet; pin them with pin_look first.')
    const look = this.find(doc, args.look)
    if (!look) {
      const shown = looksOfRound(doc.looks, newestRound(doc.looks))
      return Promise.resolve(`refused: no look "${oneLine(args.look).slice(0, 80)}". The newest round has ${shown.map((each, i) => `${lookLetter(i)} "${each.title}"`).join(', ')}.`)
    }
    if (args.rev && look.rev && args.rev !== look.rev) return Promise.resolve(`refused: "${look.title}" was pinned again since you saw it. Look at it again, then pick it.`)
    // His press names the picture he saw; one that names none (an older app) could build a picture pinned over it.
    if (by.kind !== 'thread' && look.rev && !args.rev) return Promise.resolve(`refused: this press does not say which picture of "${look.title}" you saw. Look at it again, then pick it.`)
    // His press is his pick. The thread's own call is his word passed on: it starts a build only once he has written
    // in the thread since the look was pinned as it stands, so a thread never builds its own recommendation.
    if (by.kind === 'thread') return this.spokeSince(proto.id, look).then((no) => (no ? no : this.startBuild(proto, look, args, by, ceiling)))
    return this.startBuild(proto, look, args, by, ceiling)
  }

  /**
   * He wrote in a thread, or answered its card, himself, and it was taken: a row of his on its log (`attach` hears
   * it, at the time he submitted it, a queued message's `submittedAt`, never the time it came off the queue), or an
   * answer its card settled (`session.answer`). A queued message he took back, a declined answer, a forward, his
   * notes sent from the looks and any master's or thread's message never come here. Kept for a root prototype;
   * the host keeps when, never what.
   */
  heard(sessionId: string, by: UserTextBy, at = this.now()): void {
    if (!writtenByOwner(by)) return
    const thread = this.deps.registry.get(sessionId)
    if (!thread || thread.threadType !== 'prototype' || thread.parentId) return
    const key = `${HEARD_PREFIX}${sessionId}`
    const was = Number(this.deps.store.getSetting(key) ?? 0)
    if (at > was) this.deps.store.setSetting(key, String(at))
  }

  /** Why the thread's own build_look is refused for a look, or null: he wrote in the thread, or answered its card, after the picture as it stands was pinned. */
  private async spokeSince(sessionId: string, look: Look): Promise<string | null> {
    const last = Number(this.deps.store.getSetting(`${HEARD_PREFIX}${sessionId}`) ?? 0)
    if (last > look.at) return null
    return `refused: he has written nothing in this thread since "${look.title}" was pinned as it stands, so he has not picked it. Show him the looks, say which you would pick, and wait for his word; his Build this starts the build itself.`
  }

  private startBuild(proto: SessionMeta, look: Look, args: BuildLookArgs, by: UserTextBy, ceiling?: SessionMeta['permission']): Promise<LookBuilt | string> {
    const flying = this.building.get(proto.id)
    // Only a press on the same picture joins the build starting: one on another look, or another picture of this
    // look, is refused until it has started.
    if (flying)
      return flying.lookId === look.id && (flying.rev ?? '') === (look.rev ?? '')
        ? flying.run
        : Promise.resolve(`refused: the build of another ${flying.lookId === look.id ? 'picture of this look' : 'look of this thread'} is starting. Once it has started, pick "${look.title}" again if he wants that one built too.`)
    const run = this.buildNow(proto, this.get(proto.id), look, args, by, ceiling).finally(() => this.building.delete(proto.id))
    this.building.set(proto.id, { lookId: look.id, ...(look.rev ? { rev: look.rev } : {}), run })
    return run
  }

  private async buildNow(proto: SessionMeta, doc: ThreadLooks, look: Look, args: BuildLookArgs, by: UserTextBy, ceiling?: SessionMeta['permission']): Promise<LookBuilt | string> {
    const standing = this.pickedBuild(proto.id, look) ?? this.owedBuild(proto.id, look)
    if (standing) {
      // One whose first message a host exit left unsent gets it now, once.
      const owed = await this.finishBuild(standing.id).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
      if (owed) return `refused: the build thread "${standing.title}" (${standing.id}) has not had its first message (${owed}). Press Build this again in a moment.`
      return { threadId: standing.id, title: standing.title }
    }
    const notes = args.notes?.trim().slice(0, LOOK_BUILD_NOTES_MAX)
    const hisNotes = (await this.deps.hisNotes?.(proto.id).catch(() => [])) ?? []
    const text = buildBrief(proto, doc, look, hisNotes.slice(-HIS_NOTES_MAX).map((note) => (note.length > HIS_NOTE_CHARS ? `${note.slice(0, HIS_NOTE_CHARS)}…` : note)), notes, by.kind === 'thread')
    const attachments: Attachment[] = [
      { path: `thread:${proto.id}`, name: proto.title, kind: 'thread', sessionId: proto.id },
      // The picture as the harness takes one: its kind and its mime (attachments.ts).
      ...(look.picture ? [{ ...attachmentFor(look.picture), name: `${look.title}${extname(look.picture)}` }] : []),
      ...(look.page ? [{ ...attachmentFor(look.page), name: `${look.title}.html`, mime: 'text/html' }] : [])
    ]
    const run = buildRunOf(proto, this.deps.implementer?.(proto))
    // The build's id and its first message are kept together before its row is written, until that message is on
    // its log: a host that exits in between leaves what the next press or boot needs to send it once.
    const buildId = nanoid(12)
    const pending: PendingBuild = { protoId: proto.id, lookId: look.id, ...(look.rev ? { rev: look.rev } : {}), text, attachments, by }
    this.deps.store.setSetting(`${PENDING_BUILD}${buildId}`, JSON.stringify(pending))
    let built: SessionMeta
    try {
      built = await this.deps.registry.startWith(
        {
          id: buildId,
          provider: run.provider,
          model: run.model,
          reasoning: run.reasoning,
          ...(run.context1m ? { context1m: true } : {}),
          // The thread's own call starts an agent's child: the prototype's access and no more. His press
          // starts a new thread of his: no access is named, so the host gives his New threads set's.
          ...(by.kind === 'thread' ? { permission: proto.permission } : {}),
          projectId: proto.projectId,
          workspaceId: proto.workspaceId,
          ...(proto.projectId ? {} : { cwd: proto.cwd }),
          threadType: 'implementation',
          title: `Build ${look.title}`.slice(0, 80),
          parentId: null,
          startedBy: proto.id,
          // The build joins the prototype's batch, so its master's board holds it and it lands with the rest.
          ...(this.deps.membership?.(proto) ?? {})
        } as CreateSessionInput,
        text,
        // The pick is kept on the build's first durable row, before its message goes: a send that fails after the
        // row stands, or a host that exits there, leaves a pick naming the build, and the next press finds it.
        {
          attachments,
          by,
          ...(ceiling ? { ceiling } : {}),
          before: async (created) => this.adoptBuild(proto.id, look, created, by)
        }
      )
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      // No row was made: nothing is owed. A row with no message keeps what it is owed for the next press.
      if (!this.deps.registry.get(buildId)) this.deps.store.setSetting(`${PENDING_BUILD}${buildId}`, null)
      const made = this.pickedBuild(proto.id, look)
      if (made) return `refused: the build thread "${made.title}" (${made.id}) was made but did not start (${why}). It is ${made.status}: open it and send it its first message, or archive it and pick again.`
      return `refused: the build did not start (${why}).`
    }
    this.deps.store.setSetting(`${PENDING_BUILD}${buildId}`, null)
    // The prototype was deleted while its build started: the build stands, and no row comes back for a thread that is gone.
    if (!this.deps.registry.get(proto.id)) return { threadId: built.id, title: built.title }
    this.tellStarter(proto, this.get(proto.id), look, built, by)
    return { threadId: built.id, title: built.title }
  }

  /** One pick a look's revision: a revision built again (its first build archived or gone) replaces its own pick; any other stands. */
  private keepPick(sessionId: string, look: Look, threadId: string, who: 'him' | 'thread'): void {
    if (!this.deps.registry.get(sessionId)) return
    const now = this.get(sessionId)
    // The pick is of this revision: an earlier revision's build stays named, and reachable, beside it.
    const same = (pick: LookPick): boolean => pick.lookId === look.id && (pick.rev ?? '') === (look.rev ?? '')
    this.save({ ...now, picks: [...now.picks.filter((pick) => !same(pick)), { lookId: look.id, threadId, at: this.now(), ...(look.rev ? { rev: look.rev } : {}), by: who }] })
  }

  /**
   * A build whose first message a host exit left unsent (`PENDING_BUILD`): its pick kept (a row made before the pick
   * was written), and the original brief stored once, by his own send path. Nothing when the build is gone or its
   * log already holds a message. A string is why the send failed; what is owed stays for the next try.
   */
  private async finishBuild(buildId: string): Promise<string | null> {
    const key = `${PENDING_BUILD}${buildId}`
    const raw = this.deps.store.getSetting(key)
    if (!raw) return null
    let pending: PendingBuild
    try {
      pending = JSON.parse(raw) as PendingBuild
    } catch {
      this.deps.store.setSetting(key, null)
      return null
    }
    const built = this.deps.registry.get(buildId)
    if (!built || built.archived || this.deps.registry.hasUserText?.(buildId) !== false || !this.deps.registry.send) {
      if (!built || this.deps.registry.hasUserText?.(buildId)) this.deps.store.setSetting(key, null)
      return null
    }
    const look = this.get(pending.protoId).looks.find((each) => each.id === pending.lookId && (each.rev ?? '') === (pending.rev ?? ''))
    // The same step the start's own hook takes, before this first send as before that one.
    this.adoptBuild(pending.protoId, look ?? null, built, pending.by)
    try {
      await this.deps.registry.send(buildId, pending.text, { attachments: pending.attachments, by: pending.by })
    } catch (err) {
      // Stored and then failed (a harness that would not start) is sent all the same: the log is the receipt.
      if (!this.deps.registry.hasUserText?.(buildId)) return err instanceof Error ? err.message : String(err)
    }
    this.deps.store.setSetting(key, null)
    return null
  }

  /**
   * What a build is to its prototype, set before its first message on every path (the start's hook, a press or a
   * boot that finds it owed): the pick of its look's revision names it, replacing one of an archived or gone build,
   * and a prototype another host owns hands it its owner (`onBuilt`). Idempotent: done twice it is done once.
   */
  private adoptBuild(protoId: string, look: Look | null, build: SessionMeta, by: UserTextBy): void {
    if (look && pickOf(this.get(protoId), look)?.threadId !== build.id) this.keepPick(protoId, look, build.id, by.kind === 'thread' ? 'thread' : 'him')
    const proto = this.deps.registry.get(protoId)
    if (proto) this.deps.onBuilt?.(proto, build)
  }

  /** A build of this picture still owed its first message (its row made, the host stopped before the message): the
   *  press finds it and finishes it, never starting another. */
  private owedBuild(protoId: string, look: Look): SessionMeta | null {
    for (const [key, raw] of this.deps.store.settingsWithPrefix?.(PENDING_BUILD) ?? []) {
      try {
        const pending = JSON.parse(raw) as PendingBuild
        if (pending.protoId !== protoId || pending.lookId !== look.id || (pending.rev ?? '') !== (look.rev ?? '')) continue
        const built = this.deps.registry.get(key.slice(PENDING_BUILD.length))
        if (built && !built.archived) return built
      } catch {
        // an unreadable row owes nothing
      }
    }
    return null
  }

  /** Every build a boot finds still owed its first message gets it, once. */
  private finishBuilds(): void {
    for (const key of this.deps.store.settingsWithPrefix?.(PENDING_BUILD).keys() ?? []) void this.finishBuild(key.slice(PENDING_BUILD.length)).catch(() => undefined)
  }

  /** The build a look's pick names, while that thread is there and not archived. */
  private pickedBuild(sessionId: string, look: Look): SessionMeta | null {
    const picked = pickOf(this.get(sessionId), look)
    const built = picked ? this.deps.registry.get(picked.threadId) : null
    return built && !built.archived ? built : null
  }

  /**
   * The prototype's master, else whoever started it, hears which look he
   * picked, and which builds of earlier picks still stand: a second pick is
   * a second build, never a changed mind the first build should stop for.
   */
  private tellStarter(proto: SessionMeta, doc: ThreadLooks, look: Look, built: SessionMeta, by: UserTextBy): void {
    const targetId = proto.masterId ?? proto.startedBy ?? proto.parentId
    if (!targetId || targetId === proto.id) return
    const target = this.deps.registry.get(targetId)
    if (!target || target.archived) return
    const letter = letterOf(doc.looks, look.id)
    const inBatch = built.masterId && built.masterId === targetId
    const earlier = doc.picks.flatMap((pick) => {
      const thread = pick.lookId === look.id && (pick.rev ?? '') === (look.rev ?? '') ? null : this.deps.registry.get(pick.threadId)
      const other = doc.looks.find((each) => each.id === pick.lookId)
      // Who started each: his press, or the thread on his word, as the pick keeps it.
      const named = `${other?.id === look.id ? 'an earlier picture of ' : ''}look ${other ? letterOf(doc.looks, other.id) : ''}, "${other?.title}" (${thread?.id})`
      return thread && !thread.archived && other ? [pick.by === 'thread' ? `the thread started ${named} on his word` : `he picked ${named}`] : []
    })
    const stands = earlier.length ? ` Before it, ${earlier.join(' and ')}; ${earlier.length === 1 ? 'that build stands' : 'those builds stand'} until he says otherwise.` : ''
    this.deps.registry.deliverAgentReport?.(targetId, {
      agentId: proto.id,
      title: proto.title,
      status: 'done',
      // Who picked: his press is his pick; the thread's own call followed a message of his, which it read as one.
      text: `<subagent-report>\nAutomatic notification: ${by.kind === 'thread' ? 'the prototype thread started the build of a look, after a message of his,' : 'he picked a look'} from prototype thread "${proto.title}" (${proto.id}): look ${letter}, "${look.title}" (${look.note}). Implementation thread "${built.title}" (${built.id}) is building it${inBatch ? ' in your batch' : ''}${look.branch ? `, from the scratch branch ${look.branch}` : ''}.${stands} Continue your work accordingly — do not reply to this notification itself.\n</subagent-report>`
    })
  }
}

/**
 * A build whose first message is not yet on its log (`lookBuild:<buildId>`): its prototype, look and revision, and
 * the message itself. Written before the build's row and gone once the message is stored, so a host that exits
 * between the two finds it at the next press or boot and stores the original brief once (`finishBuild`).
 */
/** A build owed its first message, kept for the next press or boot to send (`finishBuilds`); sessions.ts reads it too. */
export const PENDING_BUILD = 'lookBuild:'
/** When he last wrote in a prototype, or answered its card, himself (`Looks.heard`): epoch ms, kept per thread. */
const HEARD_PREFIX = 'looksHeard:'
interface PendingBuild {
  protoId: string
  lookId: string
  rev?: string
  text: string
  attachments: Attachment[]
  by: UserTextBy
}

/** Set by server/index.ts at boot; the app tools read it. */
let current: Looks | null = null
export function setLooks(looks: Looks | null): void {
  current = looks
}
export function looks(): Looks | null {
  return current
}

/** The tool's answer for a build: where the pick went, or the refusal. */
export function buildAnswer(result: LookBuilt | string): string {
  return typeof result === 'string' ? result : `Started implementation thread "${result.title}" (${result.threadId}) for that look. It builds the pick; this thread builds nothing more of it.`
}
