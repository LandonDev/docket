import { randomBytes } from 'node:crypto'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { extname, isAbsolute, join, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  ASK_THREAD_EVENTS_PER_HOUR,
  ASK_THREAD_SHARE,
  askLine,
  askRoots,
  askTimeline,
  foldAsks,
  HIS_ASK_KINDS,
  isOpenAsk,
  keptAskEvents,
  parseAskEvents,
  repeatOf,
  THREAD_ASK_STATES,
  timesWords,
  type Ask,
  type AskEvent,
  type AskPicture,
  type AskPlace,
  type AskThread
} from '@shared/askList'
import type { Principal } from '@shared/capabilities'
import type { AskPress, NoteAsks } from '@shared/contract-askList'
import type { SessionMeta } from '@shared/events'
import { isPicture, readOpened } from './looks'
import { needClearRefusal } from './needClear'
import { openChecked } from './taskLog'

/**
 * The list of what he asked for, on this host (docs/agents/asks-list.md): the events it holds (@shared/askList),
 * in one table of the app database. Nothing is ever edited: a write adds events, and a computer of his that links
 * adds the ones this host lacks (remote/askListSync.ts), so every computer folds the same list.
 *
 * Three ways in, each with its own writer:
 *  - a thread's `note_asks` tool (`noteAsks`): record what he asked, move an ask, or list them. Never required of
 *    a thread, and refused nothing a thread could not also leave undone.
 *  - his own window (`pressAsk`, behind `askWindowRefusal`): Still wrong, reword, merge, delete, and his yes or no
 *    to a thread's proposal to drop.
 *  - the host itself (`landed`, `released`): what it saw happen to the thread that has an ask.
 * And one door for a note made by pointing at the screen (`pointed`): capture hands it his words and a picture.
 */

type Listener = (added: AskEvent[]) => void
type Of<K extends AskEvent['kind']> = Extract<AskEvent, { kind: K }>

export const ASKS_REFUSED = 'forbidden: the list of what he asked for is private to the owner’s computers'
export const ASK_PRESS_NOT_HIM = 'forbidden: only the owner deletes, merges, rewords, drops or reopens an ask, from his own window on this computer; a thread, a tool, a key or a computer cannot'
/** An event dated further ahead than this is not taken: the keeping rule reads the newest event as "now", and one bad clock must not age the list. */
export const ASK_CLOCK_LEAD_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/**
 * Whether this socket is his own window on this computer, for a press on the list and for a local read of it.
 * Null when it is. A local socket must carry the window's mark (needClear.ts `needClearRefusal`: this boot's
 * window secret, on a computer with his desktop): the port alone proves nothing, since a thread's shell can open
 * it. Every key is refused, his phone's too: the phone has no Asks screen until its plan. A computer's link is
 * host code, never a press.
 */
export function askWindowRefusal(principal: Principal, at: { desktop: boolean; peer: boolean }): string | null {
  if (at.peer || principal.kind !== 'local') return ASK_PRESS_NOT_HIM
  return needClearRefusal(principal, at) === null ? null : ASK_PRESS_NOT_HIM
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const randomId = (length: number): string => Array.from(randomBytes(length), (byte) => ALPHABET[byte % ALPHABET.length]).join('')

export class AskBook {
  private readonly listeners = new Set<Listener>()
  private events: AskEvent[] | null = null
  private asks: Ask[] | null = null
  private last = 0
  private readonly wrote = new Map<string, number[]>()

  /** The sources whose future-dated events this host has already logged: once each, so a wrong clock is found, not flooded. */
  private readonly aheadLogged = new Set<string>()

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
    private readonly log: (line: string) => void = (line) => console.log(`[asks] ${line}`)
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS ask_events (
      id TEXT PRIMARY KEY, ask TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL
    ) STRICT`)
    this.trim()
  }

  /** Every event this host keeps, oldest first: what a computer of his is given whole when it links. */
  get(): AskEvent[] {
    this.events ??= parseAskEvents(
      this.db
        .prepare('SELECT body FROM ask_events ORDER BY at, id')
        .all()
        .flatMap((row) => {
          try {
            return [JSON.parse(String(row.body))]
          } catch {
            return []
          }
        })
    )
    return this.events
  }

  /** The list as it stands. */
  list(): Ask[] {
    this.asks ??= foldAsks(this.get())
    return this.asks
  }

  /**
   * Events from a computer of his, or this host's own: the ones it lacks are kept and told on. What the keeping
   * rule would drop of the whole (`keptAskEvents` over what is held and what came) is not taken, and what it no
   * longer keeps of what is held goes in the same write: a deleted ask's events never come back, and past the
   * cap the closed lines longest quiet make the room, so his press and the host's own word are never the ones
   * refused.
   */
  take(incoming: unknown, from = 'this computer'): AskEvent[] {
    const held = this.get()
    const have = new Set(held.map((event) => event.id))
    const lead = this.now() + ASK_CLOCK_LEAD_MS
    const parsed = parseAskEvents(incoming)
    const ahead = parsed.filter((event) => event.at > lead)
    // A day ahead of this clock: one of the two clocks is wrong. Not taken, and said once per source, so it is found.
    if (ahead.length && !this.aheadLogged.has(from)) {
      this.aheadLogged.add(from)
      const by = Math.round((Math.max(...ahead.map((event) => event.at)) - this.now()) / 3_600_000)
      this.log(`refused ${ahead.length} event${ahead.length === 1 ? '' : 's'} from ${from} dated ${by} hours ahead of this computer's clock; one of the two clocks is wrong`)
    }
    const fresh = parsed.filter((event) => event.at <= lead && !have.has(event.id) && have.add(event.id))
    if (!fresh.length) return []
    const keep = new Set(keptAskEvents([...held, ...fresh]).map((event) => event.id))
    const added = fresh.filter((event) => keep.has(event.id))
    const gone = held.filter((event) => !keep.has(event.id))
    if (!added.length && !gone.length) return []
    const insert = this.db.prepare('INSERT OR IGNORE INTO ask_events VALUES (?, ?, ?, ?)')
    const drop = this.db.prepare('DELETE FROM ask_events WHERE id = ?')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const event of added) insert.run(event.id, event.ask, event.at, JSON.stringify(event))
      for (const event of gone) drop.run(event.id)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    this.events = null
    this.asks = null
    if (added.length) for (const listener of this.listeners) listener(added)
    return added
  }

  /** Drop what the keeping rule no longer keeps of what is held, at start. */
  private trim(): void {
    const all = this.get()
    const kept = new Set(keptAskEvents(all).map((event) => event.id))
    if (kept.size === all.length) return
    const drop = this.db.prepare('DELETE FROM ask_events WHERE id = ?')
    for (const event of all) if (!kept.has(event.id)) drop.run(event.id)
    this.events = null
    this.asks = null
  }

  /**
   * Why a thread may not write `count` more events now, or null: threads together hold a share of the book and
   * one thread a number an hour, so no thread can fill the list or crowd out his presses. Counted here, in
   * memory: a restart forgets the hour, never the share.
   */
  threadRefusal(thread: AskThread, count: number): string | null {
    const written = this.get().reduce((sum, event) => sum + Number(event.by === 'thread'), 0)
    if (written + count > ASK_THREAD_SHARE) return 'refused: the list holds all that threads may write. Nothing was recorded; tell the person.'
    const key = `${thread.host}\u0000${thread.sessionId}`
    const since = this.now() - HOUR_MS
    const recent = (this.wrote.get(key) ?? []).filter((at) => at > since)
    if (recent.length + count > ASK_THREAD_EVENTS_PER_HOUR) return `refused: this thread has written ${recent.length} asks and moves in the last hour, and ${ASK_THREAD_EVENTS_PER_HOUR} is the most. Nothing was recorded; try later.`
    this.wrote.set(key, [...recent, ...Array.from({ length: count }, () => this.now())])
    return null
  }

  /** Every ask whose events read as this line's: the line itself and what was merged into it. */
  members(id: string): string[] {
    const events = this.get()
    const root = askRoots(events)
    return [...new Set(events.filter((event) => root(event.ask) === id).map((event) => event.ask))]
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * One new event of this host's own writing. Its time is after every event this host holds of the same ask and
   * after the last one it wrote: two written in one millisecond, or after a computer whose clock runs ahead, still
   * fold in the order they happened.
   */
  event<E extends AskEvent>(event: Omit<E, 'id' | 'at'> & { at?: number }): E {
    let at = Math.max(event.at ?? this.now(), this.last + 1)
    for (const held of this.get()) if (held.ask === event.ask && held.at >= at) at = held.at + 1
    this.last = at
    return { ...event, id: randomId(12), at } as E
  }

  newAskId(): string {
    const taken = new Set(this.get().map((event) => event.ask))
    let id = randomId(6)
    while (taken.has(id)) id = randomId(6)
    return id
  }

  /** The ask an id names now: its own line, or the line it was merged into. */
  find(id: string): Ask | undefined {
    const root = askRoots(this.get())(id.trim())
    return this.list().find((ask) => ask.id === root)
  }
}

/** Who calls the tool: the thread, where it belongs, and whether it is a batch's thread (it has a master). */
export interface AskCaller {
  thread: AskThread
  place?: AskPlace
  batch: boolean
}

export interface NoteAsksDeps {
  /** A thread another names by id (`<session>`, or `<host>:<session>` for one on another computer); null when unknown. */
  threadOf(id: string): AskThread | null
  /** Keep a picture among the caller's files where a window may read it; a string is the refusal. */
  keep(path: string, kind: AskPicture['kind']): Promise<AskPicture | string>
}

const sameThread = (a: AskThread | undefined, b: AskThread): boolean => !!a && a.host === b.host && a.sessionId === b.sessionId

/** The workspace's asks as a thread reads them: what is not out yet, then the newest of what is. */
function listing(book: AskBook, caller: AskCaller): string {
  const mine = book.list().filter((ask) => ask.place?.key === caller.place?.key)
  if (!mine.length) return 'No asks recorded here yet.'
  const page = askTimeline(mine)
  const shipped = page.releases.flatMap((release) => release.asks).slice(0, 12)
  return [...page.open, ...shipped, ...page.dropped.slice(0, 6)].map(askLine).join('\n')
}

/**
 * note_asks: what he asked for, recorded and moved by a thread. Each item answers with its own line, and one that
 * cannot be taken (an unknown id, a picture that is not the thread's) is said and skipped: the rest still stand.
 * A thread reaches only its own workspace's asks. It says heard, building, review or dropped: landed and shipped
 * are the host's to say, a shipped ask is his to reopen, and dropped is a proposal he confirms.
 */
export async function noteAsks(book: AskBook, caller: AskCaller, args: NoteAsks, deps: NoteAsksDeps): Promise<string> {
  const notes = args.asks ?? []
  const moves = args.moves ?? []
  if (!notes.length && !moves.length) return listing(book, caller)
  const lines: string[] = []
  const events: AskEvent[] = []
  const here = (ask: Ask): boolean => ask.place?.key === caller.place?.key
  // Each note sees the ones before it in this call: two that say the same thing are one line.
  let asks = book.list().filter(here)
  /** The ask an id names among this workspace's: its own line, or the line it was merged into. */
  const named = (id: string): Ask | undefined => {
    const root = askRoots([...book.get(), ...events])(id.trim())
    return asks.find((ask) => ask.id === root)
  }
  const picture = async (path: string | undefined, kind: AskPicture['kind']): Promise<AskPicture | string | undefined> => (path ? deps.keep(path, kind) : undefined)

  for (const note of notes) {
    const joins = note.id ? named(note.id) : undefined
    if (note.id && !joins) {
      lines.push(`no ask ${note.id} here: "${note.words}" was not recorded. Call with no arguments to list the asks of this workspace.`)
      continue
    }
    const kept = await picture(note.picture, 'pointed')
    if (typeof kept === 'string') lines.push(`${kept} "${note.words}" is recorded without it.`)
    const repeats = joins ?? repeatOf(asks, note.words, caller.place?.key)
    const said = book.event<Of<'said'>>({
      ask: repeats?.id ?? book.newAskId(),
      by: 'thread',
      kind: 'said',
      words: note.words,
      ...(note.said && note.said !== note.words ? { said: note.said } : {}),
      thread: caller.thread,
      ...(caller.place ? { place: caller.place } : {}),
      ...(kept && typeof kept !== 'string' ? { picture: kept } : {})
    })
    events.push(said)
    asks = foldAsks([...book.get(), ...events]).filter(here)
    const times = repeats ? repeats.times + 1 : 1
    lines.push(repeats ? `joined ${said.ask} (${timesWords(times).toLowerCase() || 'once'}): ${repeats.words}` : `recorded ${said.ask}: ${note.words}`)
  }

  for (const move of moves) {
    const ask = named(move.id)
    if (!ask) {
      lines.push(`no ask ${move.id} here: nothing moved. Call with no arguments to list the asks of this workspace.`)
      continue
    }
    if (!(THREAD_ASK_STATES as readonly string[]).includes(move.state)) {
      lines.push(`${ask.id} was not moved: the app marks landed and shipped itself, when your branch lands and the batch releases. Say heard, building, review or dropped.`)
      continue
    }
    if (ask.state === 'shipped') {
      lines.push(`${ask.id} was not moved: it shipped${ask.release ? ` in ${ask.release}` : ''}, and only the person reopens it (Still wrong, on their Asks page). If they asked for it again, record it in asks.`)
      continue
    }
    const has = move.thread ? deps.threadOf(move.thread) : undefined
    if (move.thread && !has) {
      lines.push(`no thread ${move.thread}: ${ask.id} was not moved.`)
      continue
    }
    const kept = await picture(move.picture, 'proof')
    if (typeof kept === 'string') lines.push(`${kept} ${ask.id} is moved without it.`)
    // A batch's thread that moves an ask has it; a master or a lone thread takes only one nobody has.
    const thread = has ?? (caller.batch || !ask.thread || sameThread(ask.thread, caller.thread) ? caller.thread : undefined)
    events.push(
      book.event<Of<'state'>>({
        ask: ask.id,
        by: 'thread',
        kind: 'state',
        state: move.state,
        ...(thread ? { thread } : {}),
        ...(move.why ? { why: move.why } : {}),
        ...(move.score !== undefined ? { score: move.score } : {}),
        ...(kept && typeof kept !== 'string' ? { picture: kept } : {})
      })
    )
    lines.push(move.state === 'dropped' ? `${ask.id} is proposed to drop; the person confirms it on their Asks page: ${ask.words}` : `${ask.id} is ${move.state}: ${ask.words}`)
  }
  if (!events.length) return lines.join('\n')
  const refusal = book.threadRefusal(caller.thread, events.length)
  if (refusal) return refusal
  book.take(events)
  return lines.join('\n')
}

/**
 * His press, from his own window (index.ts checks that with `askWindowRefusal`): the events it makes. It throws
 * with words for him when the ask is gone or nothing could be written, so his window says so.
 */
export function pressAsk(book: AskBook, press: AskPress): AskEvent[] {
  const ask = book.find(press.id)
  if (!ask) throw new Error('That ask is gone.')
  const his = { ask: ask.id, by: 'him' as const }
  let events: AskEvent[]
  if (press.press === 'wrong') events = [book.event<Of<'wrong'>>({ ...his, kind: 'wrong', ...(press.said ? { said: press.said } : {}) })]
  else if (press.press === 'note') events = [book.event<Of<'note'>>({ ...his, kind: 'note', said: press.said })]
  else if (press.press === 'words') events = [book.event<Of<'words'>>({ ...his, kind: 'words', words: press.words })]
  // The whole line goes: the ask and every ask merged into it, so none comes back as a line of its own.
  else if (press.press === 'remove') events = book.members(ask.id).map((member) => book.event<Of<'removed'>>({ ask: member, by: 'him', kind: 'removed' }))
  // A thread said to drop it: his yes makes it so, with the thread's reason.
  else if (press.press === 'drop') events = [book.event<Of<'state'>>({ ...his, kind: 'state', state: 'dropped', ...(ask.proposal?.why ? { why: ask.proposal.why } : {}) })]
  // His no: it stands where it stood, and the proposal is gone.
  else if (press.press === 'keep') events = [book.event<Of<'state'>>({ ...his, kind: 'state', state: ask.state })]
  else {
    const into = book.find(press.into)
    if (!into) throw new Error('The ask to merge into is gone.')
    if (into.id === ask.id) throw new Error('An ask cannot be merged into itself.')
    events = [book.event<Of<'joined'>>({ ...his, kind: 'joined', into: into.id })]
  }
  const written = book.take(events)
  if (written.length !== events.length) throw new Error('That could not be saved on this computer. Nothing changed.')
  return written
}

/** Events a thread's tool or another host's code may not write as his: the kinds only his window makes. */
export const isHisKind = (event: AskEvent): boolean => HIS_ASK_KINDS.includes(event.kind)

/**
 * The host saw a thread's branch land (mergeReview.ts `onLanded`): every ask that thread has, asked and not yet
 * merged, is landed. A thread that recorded nothing has no asks, and nothing is written.
 */
export function askLanded(book: AskBook, thread: AskThread, at?: number): AskEvent[] {
  const events = book
    .list()
    .filter((ask) => sameThread(ask.thread, thread) && isOpenAsk(ask.state) && ask.state !== 'landed')
    .map((ask) => book.event<Of<'state'>>({ ask: ask.id, by: 'host', kind: 'state', state: 'landed', ...(at ? { at } : {}) }))
  return book.take(events)
}

/** The host cut a release of a batch (batch.ts): every landed ask of the threads it landed shipped in it. */
export function askReleased(book: AskBook, threads: readonly AskThread[], release: string, at?: number): AskEvent[] {
  const events = book
    .list()
    .filter((ask) => ask.state === 'landed' && threads.some((thread) => sameThread(ask.thread, thread)))
    .map((ask) => book.event<Of<'state'>>({ ask: ask.id, by: 'host', kind: 'state', state: 'shipped', release, ...(at ? { at } : {}) }))
  return book.take(events)
}

/**
 * The door for a note he made by pointing at the screen (capture): his words and the picture of what he pointed
 * at, already kept in a thread's attachment folder on this host. It joins the line it repeats like any other.
 */
export function askPointed(book: AskBook, note: { words: string; said?: string; picture: AskPicture; thread?: AskThread; place?: AskPlace }): AskEvent {
  const repeats = repeatOf(book.list(), note.words, note.place?.key)
  const event = book.event<Of<'said'>>({
    ask: repeats?.id ?? book.newAskId(),
    by: 'him',
    kind: 'said',
    words: note.words,
    ...(note.said ? { said: note.said } : {}),
    ...(note.thread ? { thread: note.thread } : {}),
    ...(note.place ? { place: note.place } : {}),
    picture: { ...note.picture, kind: 'pointed' }
  })
  book.take([event])
  return event
}

const PICTURE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
export const ASK_PICTURE_MAX_BYTES = 10 * 1024 * 1024

const within = (path: string, dir: string): boolean => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep)

/**
 * Keep a thread's picture for an ask: a png, jpg, webp or gif among the thread's own files (its folder and its
 * attachments), copied into its attachment folder where `attachment.read` serves it. One checked open
 * (taskLog.ts `openChecked`), as a look's picture is read; anything else is refused in words the thread can act on.
 */
export async function keepAskPicture(
  from: { host: string; roots: readonly string[]; attachments: string },
  path: string,
  kind: AskPicture['kind']
): Promise<AskPicture | string> {
  if (!isAbsolute(path)) return `refused: picture must be an absolute path, not "${path.slice(0, 120)}".`
  const ext = extname(path).toLowerCase()
  if (!PICTURE_EXTS.has(ext)) return 'refused: picture must be a png, jpg, webp or gif file.'
  const roots = (await Promise.all(from.roots.map((root) => realpath(root).catch(() => null)))).filter((root): root is string => !!root)
  const opened = await openChecked(path, (at) => roots.some((root) => within(at, root)))
  if (!opened) return `refused: no picture of this thread's at ${path}.`
  // readOpened closes the file.
  const bytes = await readOpened(opened.fh, opened.st.size, ASK_PICTURE_MAX_BYTES)
  if (!bytes || bytes.length > ASK_PICTURE_MAX_BYTES || !isPicture(bytes)) return `refused: ${path} is not a picture of at most ${ASK_PICTURE_MAX_BYTES / 1024 / 1024} MiB.`
  const dir = join(from.attachments, 'asks')
  const kept = join(dir, `${randomId(10)}${ext}`)
  try {
    await mkdir(dir, { recursive: true })
    // The bytes that were checked are the bytes kept: the file is never opened a second time.
    await writeFile(kept, bytes, { mode: 0o600 })
  } catch (error) {
    return `refused: the picture could not be kept (${error instanceof Error ? error.message : String(error)}).`
  }
  return { kind, host: from.host, picture: kept }
}

/** The tool as apptools.ts and the bridge call it; index.ts sets it once the book is up. */
export interface AskTools {
  /** The call's arguments as the thread gave them: checked first (`readNoteAsks`), refused in words it can act on. */
  note(session: SessionMeta, args: unknown): Promise<string>
}
let tools: AskTools | null = null
export const setAskTools = (next: AskTools | null): void => void (tools = next)
export const askTools = (): AskTools | null => tools
