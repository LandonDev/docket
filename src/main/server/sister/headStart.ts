import type { LogEntry } from '@shared/contract-log'
import type { EventRow, SessionMeta } from '@shared/events'
import { isCompactCommand } from '@shared/compactCommand'
import { clockWords } from '@shared/etaWords'
import { parseForward } from '@shared/forward'
import { sectionBody } from '@shared/notes'
import type { Store } from '../db'
import { typedWords } from '../work/threads'
import { quoteWords } from './reads'

/**
 * What he and the master last said to each other, ahead of each question to the sister beside `<batch-now>`
 * (docs/agents/sister.md "Ahead of each question"): his own last messages word for word, the master's last closing
 * words, and from its notes the goal, the decisions and the newest entry of State. All of it is read from rows and
 * notes the host already holds; nothing here writes, sends or wakes anything.
 *
 * She is told each thing once. What a block held (or left out for room) is remembered per sister once her harness
 * took it, so the next block holds only what is new, and none goes when nothing is. A compaction, or a harness
 * session that is not the one that heard it, forgets it all and the next question carries the whole again.
 */

/** The most one block holds, tags and headings included, in characters. */
export const SISTER_HEAD_START_MAX = 10_000
/** How many of his messages one block may hold. */
export const HIS_MESSAGES = 10
/** The most of one message of his, of one reply and of one line of the notes: past it the middle is cut out. */
const HIS_MAX = 1_500
const REPLY_MAX = 2_000
const DECISION_MAX = 800
const NOTE_MAX = 1_500
/** Room kept for the tags, the headings and the marks that say what was cut. */
const FRAME = 600

/** His own rows: written at his window or with a key that acts as him. */
const HIS_ROWS_SQL = `json_extract(payload, '$.type') = 'user-text' AND (json_extract(payload, '$.by.kind') = 'owner' OR json_extract(payload, '$.by.owner') = 1)`

/** `key`: how it is remembered as told. */
interface Item {
  key: string
  text: string
}
type Part = 'his' | 'replies' | 'goal' | 'decisions' | 'state'
/** Each part's items, newest first. */
type Parts = Record<Part, Item[]>

export interface HeadStartDeps {
  store: Pick<Store, 'readRows' | 'logSaid' | 'eventAt'>
  /** The master's notes as its file holds them. */
  notes(masterId: string): string
  /** Read the master's older turns into its log, when they never were (batchLog.ts `fill`). */
  fill?(masterId: string): void
  timeZone?: string
}

/** A text inside `max` characters: its start and its end, with what was left out between them said. */
export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const room = Math.max(0, max - 40)
  // At a space where one is near, so no word (and no character of two units) is cut in half.
  const head = text.slice(0, Math.ceil(room * 0.6)).replace(/\s\S{0,40}$/, '')
  const tail = text.slice(text.length - Math.floor(room * 0.4)).replace(/^\S{0,40}\s/, '')
  return `${head} [… ${text.length - head.length - tail.length} characters cut …] ${tail}`.toWellFormed()
}

/** Our tags broken inside quoted words, which stay word for word otherwise. */
const unTagged = (text: string): string => text.replace(/<(\/?\s*(?:head-start|batch-now|sources|thread-words))/gi, '‹$1')

/** What he typed in a message: a forward is his line and where it came from, a chip's quoted words are left out. */
function hisWords(row: EventRow): string {
  if (row.event.type !== 'user-text' || isCompactCommand(row.event.text)) return ''
  const forward = parseForward(row.event.text)
  const words = (forward ? forward.words : typedWords(row.event.text)).trim()
  const beside = [
    ...(forward ? [`a message sent on from "${quoteWords(forward.from.title, 80)}"`] : []),
    ...(row.event.attachments ?? []).map((a) => quoteWords(a.name, 80))
  ]
  return [words, beside.length ? `[with ${beside.join(', ')}]` : ''].filter(Boolean).join(' ')
}

/** The newest entry of State: its last paragraph, since entries are added at its end. */
const newestEntry = (state: string): string => state.split(/\n\s*\n/).filter((p) => p.trim()).at(-1)?.trim() ?? ''

/** The newest items that fit `room`, oldest first, with a line saying how many older ones were left out. */
function fitted(items: readonly Item[], room: number): { lines: string[]; size: number } {
  const lines: string[] = []
  let size = 0
  for (const item of items) {
    const left = room - size - 1
    if (item.text.length > left) {
      // The newest is never left out whole: it is cut to the room.
      if (!lines.length && left > 80) lines.push(cutMiddle(item.text, left))
      break
    }
    lines.push(item.text)
    size += item.text.length + 1
  }
  const older = items.length - lines.length
  return { lines: [...(older ? [`[${older} older cut]`] : []), ...lines.reverse()], size }
}

/** The block of these parts: a fair share of the room each, what one leaves unused going to the others. */
export function headStartBlock(parts: Parts, again: boolean): string | null {
  const groups: Part[][] = [['his'], ['replies'], ['goal', 'state', 'decisions']]
  const sizeOf = (names: Part[]): number => names.reduce((n, p) => n + parts[p].reduce((m, i) => m + i.text.length + 1, 0), 0)
  const said = new Map<Part, string[]>()
  let room = SISTER_HEAD_START_MAX - FRAME
  // Smallest first, so what it leaves goes to the larger ones.
  const bySize = groups.map((names) => ({ names, size: sizeOf(names) })).filter((g) => g.size).sort((a, b) => a.size - b.size)
  bySize.forEach(({ names }, i) => {
    let share = Math.floor(room / (bySize.length - i))
    for (const name of names) {
      const got = fitted(parts[name], share)
      if (got.lines.length) said.set(name, got.lines)
      share -= got.size
      room -= got.size
    }
  })
  if (!said.size) return null
  const section = (name: Part, head: string): string[] => (said.has(name) ? [head, ...said.get(name)!, ''] : [])
  const body = [
    again ? 'New since the last <head-start>; what that one held still stands.\n' : '',
    ...section('his', 'His last messages to the master, word for word, oldest first:'),
    ...section('replies', "The master's last replies, oldest first:"),
    ...section('goal', "The goal, from the master's notes:"),
    ...section('decisions', "The decisions, from the master's notes, newest last:"),
    ...section('state', "The newest entry of State in the master's notes:")
  ]
  return `<head-start>\n${body.join('\n').trim()}\n</head-start>`
}

export class HeadStarts {
  /** What each sister has been told, by its items' keys, kept only while the harness session that heard it lasts. */
  private readonly told = new Map<string, Set<string>>()
  private readonly native = new Map<string, string>()

  constructor(private readonly deps: HeadStartDeps) {}

  /** Follow the sisters' own rows: a compaction, and a harness session lost or replaced, forget what was told. */
  attach(registry: { onSisterEvent(l: (row: EventRow) => void): () => void; onSisterMeta(l: (meta: SessionMeta) => void): () => void }): () => void {
    const offEvent = registry.onSisterEvent((row) => {
      if (row.event.type === 'compaction' && row.event.phase === 'done') this.told.delete(row.sessionId)
    })
    const offMeta = registry.onSisterMeta((meta) => {
      const had = this.native.get(meta.id)
      if (had && had !== meta.nativeId) this.told.delete(meta.id)
      if (meta.nativeId) this.native.set(meta.id, meta.nativeId)
      else this.native.delete(meta.id)
    })
    return () => {
      offEvent()
      offMeta()
    }
  }

  /** The block ahead of her next question, or null when she has heard it all; `heard` once her harness took it. */
  async of(sisterId: string, masterId: string): Promise<{ text: string; heard(): void } | null> {
    let keys = this.told.get(sisterId)
    if (!keys) this.told.set(sisterId, (keys = new Set()))
    const all = await this.parts(masterId)
    const told = keys
    const fresh = (items: Item[]): Item[] => items.filter((i) => !told.has(i.key))
    // A decision she was told that is gone from the notes: she is told them all as they stand now.
    const now = new Set(all.decisions.map((i) => i.key))
    const dropped = [...told].some((k) => k.startsWith('decision:') && !now.has(k))
    const text = headStartBlock({ his: fresh(all.his), replies: fresh(all.replies), goal: fresh(all.goal), decisions: dropped ? all.decisions : fresh(all.decisions), state: fresh(all.state) }, told.size > 0)
    if (!text) return null
    return {
      text,
      // A compaction since the block was built replaced `told`: what this marks is then nobody's.
      heard: () => {
        if (dropped) for (const k of [...told]) if (k.startsWith('decision:')) told.delete(k)
        for (const items of Object.values(all)) for (const item of items) told.add(item.key)
      }
    }
  }

  private async parts(masterId: string): Promise<Parts> {
    const { store } = this.deps
    // With its date whatever the day ("Dec 14, 9:15 AM"): she keeps the block, and a bare time would be another day's by then.
    const when = (at: number): string => clockWords(at, at + 30 * 86_400_000, this.deps.timeZone)
    const item = (key: string, text: string, max: number, lead = ''): Item => ({ key, text: `${lead}${cutMiddle(unTagged(text).replace(/\n(?=.)/g, lead ? '\n  ' : '\n'), max)}` })
    const rows = await store.readRows(masterId, { afterSeq: -1, limit: HIS_MESSAGES * 2, newest: true, whereSql: HIS_ROWS_SQL })
    const his = rows.map((row) => ({ row, words: hisWords(row) })).filter((m) => m.words).slice(0, HIS_MESSAGES)
    const notes = this.deps.notes(masterId)
    const decisions = sectionBody(notes, 'Decisions').split('\n').map((l) => l.trim()).filter(Boolean).reverse()
    const note = (key: string, text: string): Item[] => (text ? [item(`${key}:${text}`, text, NOTE_MAX)] : [])
    return {
      his: his.map(({ row, words }) => item(`his:${row.seq}`, words, HIS_MAX, `- ${when(row.ts)}: `)),
      replies: this.replies(masterId, his.map((m) => m.row.ts)).map((e) => item(`reply:${e.at}`, this.whole(masterId, e), REPLY_MAX, `- ${when(e.at)}: `)),
      goal: note('goal', sectionBody(notes, 'Goal')),
      decisions: decisions.map((line) => item(`decision:${line}`, line, DECISION_MAX)),
      state: note('state', newestEntry(sectionBody(notes, 'State')))
    }
  }

  /** The master's closing words, newest first: the last it wrote, and those that first followed his last messages (two at most). */
  private replies(masterId: string, asked: readonly number[]): LogEntry[] {
    const last = this.deps.store.logSaid(masterId)
    if (!last) {
      this.deps.fill?.(masterId)
      return []
    }
    const out = new Map([[last.at, last]])
    for (const at of asked.slice(0, HIS_MESSAGES)) {
      if (out.size >= 3) break
      const answer = this.deps.store.logSaid(masterId, at)
      if (answer) out.set(answer.at, answer)
    }
    return [...out.values()].sort((a, b) => b.at - a.at)
  }

  /** A closing line's words whole, from the master's own row; the log's short copy where the row holds a piece of them. */
  private whole(masterId: string, entry: LogEntry): string {
    const event = entry.more && entry.seq !== undefined ? this.deps.store.eventAt(masterId, entry.seq)?.event : null
    return event?.type === 'assistant-text' && !event.delta ? event.text : (entry.text ?? '')
  }
}
