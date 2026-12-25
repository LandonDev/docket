import type { DatabaseSync } from 'node:sqlite'
import type { AgentEvent, EventRow } from '@shared/events'
import { writtenByOwner } from '@shared/events'
import { ABOUT_LINE_MAX, type MadeRow } from '@shared/contract-resources-made'
import { plainWords } from '../../batchLog'
import { titlesIn } from '../../resources/pageTitles'
import { isSummaryOrder } from '../../statusSummary'

/**
 * The pages a master showed in its own transcript (docs/agents/resources.md "A master's pages"): when each was shown,
 * the row it stands at, and what it was about, so the list answers from one small table. What a page was about is
 * read from the master's own rows, by one rule (`Reading`), never by a model.
 */
export function ensureShown(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_pages(
      id TEXT PRIMARY KEY,session_id TEXT NOT NULL,page_id TEXT NOT NULL,title TEXT,at INTEGER NOT NULL,
      seq INTEGER,about TEXT,tries INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS resource_pages_session ON resource_pages(session_id);
    CREATE TABLE IF NOT EXISTS resource_page_reads(session_id TEXT PRIMARY KEY,seq INTEGER NOT NULL)
  `)
}

export type Shown = { id: string; session: string; page: string; title: string | null; at: number; seq: number | null; about: string | null; tries: number }
export const pageKey = (session: string, page: string) => 'page:' + session + ':' + page

/** How much of his message is kept; the row carries its first ABOUT_LINE_MAX characters on one line. */
const ABOUT_MAX = 8000

const cut = (text: string, max: number) => (text.length <= max ? text : text.slice(0, max - 1).replace(/\s+\S*$/, '') + '…')

/** Where a path stood: its last name between two marks, so a line of nothing but paths can still be told as empty. */
const NAMED = /\u0001[^\u0002]*\u0002/g
const named = (path: string) => '\u0001' + (path.replace(/\\ /g, ' ').split(/[\\/]/).filter(Boolean).at(-1) ?? '') + '\u0002'

/**
 * Words as he reads them: no notice or report block, no picture's stand-in, no markdown marks, and a file by its name,
 * never its path. Empty when nothing else was there.
 */
export function wordsOf(text: string): string {
  let plain = text.replace(/[\u0001-\u0003]/g, '')
  // A block may hold others: take out the innermost until none is left.
  for (let before = ''; before !== plain; ) {
    before = plain
    plain = plain.replace(/<([a-z][\w-]*)\b[^<>]*>(?:(?!<\1\b)[\s\S])*?<\/\1\s*>/gi, ' ')
  }
  plain = plain
    // An opened block with no end runs to the end: a report cut short.
    .replace(/<[a-z]+-[a-z-]+\b[^<>]*>[\s\S]*$/i, ' ')
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/\[(?:image|picture|file|attachment|pasted)\b[^\]\n]*\]/gi, ' ')
    // Quoted, a path may hold spaces; bare, it ends at one.
    .replace(/(["'`])(?:file:\/\/)?((?:~?\/[^"'`\n/]+\/|[a-z]:\\)[^"'`\n]*)\1/gi, (_, __, path: string) => named(path))
    .replace(/file:\/\/([^\s)\]]+)/gi, (_, path: string) => named(path))
  // A list he numbered keeps its numbers.
  plain = plainWords(plain.replace(/^([ \t]*\d+)([.)])[ \t]+/gm, '$1\u0003$2 '))
    .replace(/\u0003/g, '')
    .replace(/(^|[\s:,;(])((?:~|\.{1,2})?(?:\/(?:\\ |[^\s/\\,;:)])+){2,}\/?|~\/[^\s,;:)]+|[a-z]:\\[^\s,;)]+)/gi, (_, lead: string, path: string) => lead + named(path))
    .replace(/(^|[\s(])((?![a-z]+:)[^\s/(]+(?:\/[^\s/]+)+\.[a-z][a-z0-9]{0,5})(?=[\s.,;:)]|$)/gi, (_, lead: string, path: string) => lead + named(path))
  const spoken = (line: string) => /[\p{L}\p{N}]/u.test(line.replace(NAMED, ''))
  if (!spoken(plain)) return ''
  return plain
    .split('\n')
    .map((line) => line.replace(/[\u0001\u0002]/g, '').replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .join('\n')
}

/** The first sentence of the master's own words; a very short one ("Done.") takes the next with it. */
export function firstSentence(text: string): string {
  const line = wordsOf(text).replace(/\n+/g, ' ')
  const ends = [...line.matchAll(/[.!?…](?=\s|$)/g)].map((m) => m.index + 1)
  return line.slice(0, ends.find((end) => end >= 16) ?? line.length).trim()
}

export const aboutLine = (about: string) => cut(about.replace(/\s+/g, ' ').trim(), ABOUT_LINE_MAX)

/** The rows the rule reads, and what of each: a page's answer, the words around it, whose message the turn answers. */
export const SHOWN_ROWS_SQL = `json_extract(payload, '$.parentCallId') IS NULL AND (json_extract(payload, '$.type') IN ('user-text', 'assistant-text', 'turn-complete') OR (json_extract(payload, '$.type') = 'tool-result' AND instr(payload, 'pageId') > 0 AND json_extract(payload, '$.isError') IS NOT 1))`
export const SHOWN_PAYLOAD_SQL = `CASE json_extract(payload, '$.type') WHEN 'tool-result' THEN json_object('type', 'tool-result', 'output', substr(json_extract(payload, '$.output'), 1, 4000)) ELSE json_object('type', json_extract(payload, '$.type'), 'text', substr(json_extract(payload, '$.text'), 1, ${ABOUT_MAX * 2}), 'delta', json_extract(payload, '$.delta'), 'by', json_extract(payload, '$.by'), 'order', json_extract(payload, '$.order'), 'forward', json_extract(payload, '$.forward')) END`

type Row = Pick<EventRow, 'seq' | 'ts'> & { event: unknown }
type Fact = Pick<Shown, 'page' | 'title' | 'at' | 'seq' | 'about'>

/** Whether he wrote this row himself. A row from before rows named their writer counts unless it opens as a report. */
function his(e: Extract<AgentEvent, { type: 'user-text' }>): boolean {
  if (e.order || e.forward || isSummaryOrder(e.text)) return false
  return e.by ? writtenByOwner(e.by) : !/^\s*</.test(e.text)
}

/**
 * One pass over a master's rows, in order. A page is about his newest message of the turn it was shown in; a turn no
 * message of his is in (a report started it) leaves the first sentence of the master's words after the page, else the
 * last before it. `open` pages wait for their turn's end.
 */
export class Reading {
  private message = ''
  private words: { text: string; streaming: boolean } | null = null
  private open: (Fact & { before: string })[] = []
  readonly done: Fact[] = []
  private readonly seen = new Set<string>()
  /** The row the next read may start after: the last turn's end. */
  settled: number

  private readonly mine: RegExp

  constructor(session: string, from: number) {
    this.settled = from
    // A reference as its answer holds it, under any layers of escaping, and of this thread: an answer that quotes
    // another thread's page names that thread.
    this.mine = new RegExp(String.raw`sessionId\\*"\s*:\s*\\*"${session.replace(/[^\w-]/g, '')}\\*"\s*,\s*\\*"pageId\\*"\s*:\s*\\*"([\w-]{1,64})\\*"`, 'g')
  }
  private say() {
    const text = this.words?.text.trim() ? firstSentence(this.words.text) : ''
    if (!text) return
    for (const page of this.open) page.about ??= text
  }
  /** Every page read so far, those of a turn still open with what is known of them. */
  facts(): Fact[] {
    return [...this.done, ...this.open.map(({ before: _, ...page }) => page)]
  }
  row({ seq, ts, event }: Row) {
    const e = event as AgentEvent
    if (e.type === 'assistant-text') {
      const joins = !!e.delta && !!this.words?.streaming
      // A streamed block's whole text comes after its pieces and replaces them.
      const replaces = !e.delta && !!this.words?.streaming
      if (this.words && !joins && !replaces) this.say()
      this.words = { text: joins ? this.words!.text + e.text : e.text, streaming: !!e.delta }
    } else if (e.type === 'user-text') {
      if (!his(e)) return
      const text = wordsOf(e.text)
      if (text) this.message = cut(text, ABOUT_MAX)
    } else if (e.type === 'tool-result') {
      const before = this.words ? firstSentence(this.words.text) : ''
      this.say()
      this.words = null
      const titles = new Map(titlesIn(e.output))
      for (const [, page] of e.output.matchAll(this.mine))
        if (!this.seen.has(page!)) {
          this.seen.add(page!)
          this.open.push({ page: page!, title: titles.get(page!) ?? null, at: ts, seq, about: this.message || null, before })
        }
    } else if (e.type === 'turn-complete') {
      this.say()
      for (const { before, ...page } of this.open) this.done.push({ ...page, about: page.about ?? (before || null) })
      this.open = []
      this.message = ''
      this.words = null
      this.settled = seq
    }
  }
}

/** How many of a master's rows one read spans, on the reader worker. */
const SPAN = 20_000
export type ReadRows = (session: string, opts: { afterSeq: number; throughSeq?: number; limit: number; whereSql: string; payloadSql: string }) => Promise<Row[]>

export class ShownPages {
  private readonly reads = new Map<string, Promise<void>>()
  constructor(
    private readonly db: DatabaseSync,
    private readonly rows?: ReadRows,
    private readonly lastSeq: (session: string) => number = () => 0
  ) {}
  private of(sql: string, ...args: string[]): Shown[] {
    return this.db
      .prepare(`SELECT id,session_id AS session,page_id AS page,title,at,seq,about,tries FROM resource_pages WHERE ${sql}`)
      .all(...args) as unknown as Shown[]
  }
  get(id: string): Shown | undefined {
    return this.of('id=?', id)[0]
  }
  /** A master's pages by the id their filed row has. */
  by(session: string): Map<string, Shown> {
    return new Map(this.of('session_id=?', session).map((p) => [p.id, p]))
  }
  add(session: string, page: string, at: number, title?: string) {
    this.db.prepare('INSERT OR IGNORE INTO resource_pages(id,session_id,page_id,title,at) VALUES(?,?,?,?,?)').run(pageKey(session, page), session, page, title ?? null, Math.round(at))
  }
  tried(id: string) {
    this.db.prepare('UPDATE resource_pages SET tries=tries+1 WHERE id=?').run(id)
  }
  /** Read what the master wrote since the last read, off the host's loop; the place kept is the last turn's end. */
  read(session: string): Promise<void> {
    const busy = this.reads.get(session)
    if (busy) return busy
    const run = this.catchUp(session)
      .catch(() => {})
      .finally(() => this.reads.delete(session))
    this.reads.set(session, run)
    return run
  }
  private async catchUp(session: string) {
    if (!this.rows) return
    const from = Number(this.db.prepare('SELECT seq FROM resource_page_reads WHERE session_id=?').get(session)?.seq ?? -1)
    const last = this.lastSeq(session)
    const reading = new Reading(session, from)
    for (let at = from; at < last; at += SPAN)
      for (const row of await this.rows(session, { afterSeq: at, throughSeq: Math.min(last, at + SPAN), limit: -1, whereSql: SHOWN_ROWS_SQL, payloadSql: SHOWN_PAYLOAD_SQL })) reading.row(row)
    const put = this.db.prepare(
      `INSERT INTO resource_pages(id,session_id,page_id,title,at,seq,about) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=coalesce(excluded.title,title),at=CASE WHEN seq IS NULL THEN excluded.at ELSE at END,
      seq=coalesce(seq,excluded.seq),about=coalesce(about,excluded.about)`
    )
    for (const f of reading.facts()) put.run(pageKey(session, f.page), session, f.page, f.title, f.at, f.seq, f.about)
    this.db.prepare('INSERT OR REPLACE INTO resource_page_reads VALUES(?,?)').run(session, reading.settled)
  }
}

/**
 * A page shown again under the same title, by the same thread in the same house, is one row: the newest stands and
 * carries the earlier ones. One he pinned stands by itself. `rows` come newest first.
 */
export function stackVersions(rows: readonly MadeRow[]): MadeRow[] {
  const heads = new Map<string, MadeRow>()
  const out: MadeRow[] = []
  for (const row of rows) {
    if (!row.shown || row.pinned) {
      out.push(row)
      continue
    }
    const key = JSON.stringify([row.by.sessionId, row.house.masterId, row.house.projectId, row.title.trim().toLowerCase()])
    const head = heads.get(key)
    if (!head) {
      const first = { ...row }
      heads.set(key, first)
      out.push(first)
      continue
    }
    const { id, title, madeAt, changedAt, open, shown, about } = row
    ;(head.earlier ??= []).push({ id, title, madeAt, changedAt, open, shown, ...(about ? { about } : {}) })
  }
  return out
}
