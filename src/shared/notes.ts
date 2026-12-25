/**
 * A thread's working notes, the text side (pure: the renderer's Notes
 * panel, the bridge test and the server share it; the storage lives in
 * src/main/server/threadNotes.ts).
 *
 * One markdown file the thread keeps current so
 * the next context window (after a compaction) and a successor thread
 * (seeded from a digest) start from what the thread KNOWS, not from a
 * lossy transcript. The file lives beside the thread's attachments
 * (`attachmentDir(session)/notes.md`, attachmentDir.ts), where the harness
 * can read and write it with its own tools; the `session_notes` table
 * mirrors it for the renderer, search and archived threads.
 *
 * The headings are fixed (NOTE_SECTIONS): `update_notes` (apptools.ts)
 * replaces or appends one section at a time, the person edits the whole
 * text from the Notes panel, and both land in the same file. A write from
 * either side is the truth the other reads next: the panel follows the
 * `notes` push, the harness reads the file on its next tool call.
 */

export const NOTE_SECTIONS = ['Goal', 'Decisions', 'State', 'Pointers', 'Open questions'] as const
export type NoteSection = (typeof NOTE_SECTIONS)[number]
/** Where post_status keeps the thread's status: first in the file, there only once one is posted, never one of the
 *  headings a thread is told to fill. It stood as State's first line until 2026-12-24, where a long State was refused
 *  and a post could replace a fact. */
export const STATUS_SECTION = 'Status'

export const NOTES_FILE = 'notes.md'

export const UPDATE_NOTES_TOOL_NAME = 'update_notes'
export const UPDATE_NOTES_DESCRIPTION =
  "Update this thread's working notes, the one document that survives a compaction and seeds a successor thread: replace or append ONE section (Goal, Decisions, State, Pointers, Open questions). Update a section when it changes for real, not as a habit or in place of the task."
/** How many update_notes calls may follow one another with no other tool
 *  call between: five lets a thread rewrite every fixed section once. */
export const NOTES_STREAK_LIMIT = 5
/** The answer past the limit; nothing is written. */
export const NOTES_STREAK_STOP =
  'refused: the notes were saved 5 times in a row with nothing else between; they are current. Do the task now, or end the turn if it is done. update_notes works again after your next other tool call.'
export const UPDATE_NOTES_PARAMS = {
  section: 'The heading (a new one is allowed, after the fixed ones).',
  mode: 'replace (default) swaps the section body; append adds a paragraph under it.',
  content: 'Markdown for the section: short lines, concrete names, no transcript.'
} as const

/**
 * post_status (apptools.ts, the bridge's copy in scripts/app-mcp-bridge.mjs): a thread says where it stands as a
 * thing happens. The line becomes the notes' Status section and one `status-update` row, the thread's entry in its
 * master's feed. The description is where every harness reads how a status is worded.
 */
export const POST_STATUS_TOOL_NAME = 'post_status'
export const POST_STATUS_DESCRIPTION =
  "Post your status when something happens toward the goal (a part is done, something broke, you need the person; a master: nearly every reply, what it does now and why): one plain sentence that tells someone who has not read the code where things stand and what is left. No lane codes, shas, counts of threads, review rounds, 'landed', 'gate', 'green', 'rebase'. Good: 'Sign-in works on the phone; left: the slow first load.' Bad: 'M4 landed 6d56832, gate green.'"
/** Asked for at 80, taken to STATUS_MAX_CHARS (100): a model aims at a number and passes it by a little, so the
 *  one it is told is the shorter. */
export const POST_STATUS_PARAMS = {
  status: 'One sentence, 80 characters at most.',
  summary: 'Only when asked to summarize: the order id.'
} as const

export interface NoteEdit {
  section: string
  mode?: 'replace' | 'append'
  content: string
}

interface Parsed {
  preamble: string
  sections: { heading: string; body: string }[]
}

const HEADING_RE = /^##\s+(.+?)\s*$/

/** The canonical heading for a name the model or person typed (`state`, `Open Questions`). */
export function canonicalSection(name: string): string {
  const key = name.trim().toLowerCase()
  return [STATUS_SECTION, ...NOTE_SECTIONS].find((s) => s.toLowerCase() === key) ?? name.trim()
}

export function parseNotes(text: string): Parsed {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const sections: Parsed['sections'] = []
  const pre: string[] = []
  let cur: { heading: string; body: string[] } | null = null
  for (const line of lines) {
    const m = HEADING_RE.exec(line)
    if (m) {
      if (cur) sections.push({ heading: cur.heading, body: cur.body.join('\n').trim() })
      cur = { heading: canonicalSection(m[1]), body: [] }
    } else if (cur) cur.body.push(line)
    else pre.push(line)
  }
  if (cur) sections.push({ heading: cur.heading, body: cur.body.join('\n').trim() })
  return { preamble: pre.join('\n').trim(), sections }
}

/** The status where one stands, the fixed headings in their order (duplicates merged), then any the thread added. */
function orderSections(sections: Parsed['sections']): Parsed['sections'] {
  const byHeading = new Map<string, string>()
  const extras: Parsed['sections'] = []
  const status = sections.find((s) => s.heading === STATUS_SECTION && s.body)
  for (const s of sections) {
    if (s.heading === STATUS_SECTION) continue
    if ((NOTE_SECTIONS as readonly string[]).includes(s.heading)) {
      const prev = byHeading.get(s.heading)
      byHeading.set(s.heading, prev ? `${prev}\n\n${s.body}`.trim() : s.body)
    } else extras.push(s)
  }
  return [...(status ? [status] : []), ...NOTE_SECTIONS.map((h) => ({ heading: h, body: byHeading.get(h) ?? '' })), ...extras]
}

/** Serialize with the fixed headings first, in their order, then any the
 *  thread added; every fixed heading is present even when empty, so a
 *  reader always sees the shape. */
export function renderNotes(parsed: Parsed): string {
  const parts: string[] = []
  if (parsed.preamble) parts.push(parsed.preamble)
  for (const s of orderSections(parsed.sections)) parts.push(s.body ? `## ${s.heading}\n\n${s.body}` : `## ${s.heading}`)
  return `${parts.join('\n\n')}\n`
}

export const emptyNotes = (): string => renderNotes({ preamble: '', sections: [] })

/** True when nothing has been written under any heading. */
export function notesEmpty(text: string): boolean {
  const p = parseNotes(text)
  return !p.preamble && p.sections.every((s) => !s.body)
}

/** Apply one section edit; a heading the file lacks is created in its
 *  canonical place. `append` adds a paragraph under the heading, `replace`
 *  (the default) swaps the whole body. */
export function applyNoteEdit(text: string, edit: NoteEdit): string {
  const parsed = parseNotes(text)
  const heading = canonicalSection(edit.section)
  const content = edit.content.replace(/\r\n/g, '\n').trim()
  const existing = parsed.sections.find((s) => s.heading === heading)
  if (existing) {
    existing.body =
      edit.mode === 'append' ? (existing.body ? `${existing.body}\n\n${content}` : content) : content
  } else parsed.sections.push({ heading, body: content })
  return renderNotes(parsed)
}

export function sectionBody(text: string, section: string): string {
  const heading = canonicalSection(section)
  return parseNotes(text).sections.find((s) => s.heading === heading)?.body ?? ''
}

/** The thread's new status when an edit moved it: the status line of `next`
 *  when it differs from `previous`'s, '' when the line was cleared; null when
 *  it stayed. */
export function statusChange(previous: string | null | undefined, next: string): string | null {
  const line = stateLine(next) ?? ''
  return line !== (stateLine(previous ?? '') ?? '') ? line : null
}

/** A posted status as it is kept: one line, with no list, quote or heading marker to lead it (a marker would be
 *  stripped when the line is read back, or start a section). */
export function statusText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:[#>*+-]+|\d+[.)]|\[[ xX]\])\s+)+/, '')
}

/** The notes with `line` as the thread's status, in the section of its own: State and the rest stand as they were. */
export function withStatus(text: string, line: string): string {
  const parsed = parseNotes(text)
  return renderNotes({ ...parsed, sections: [{ heading: STATUS_SECTION, body: line }, ...parsed.sections.filter((s) => s.heading !== STATUS_SECTION)] })
}

/** The thread's status: the line it posted, else the first line under State (a thread that posted none, notes from
 *  before a status had its own section), stripped of list and checkbox markers. */
export function stateLine(text: string): string | null {
  for (const section of [STATUS_SECTION, 'State'])
    for (const raw of sectionBody(text, section).split('\n')) {
      const line = cleanLine(raw)
      if (line) return line
    }
  return null
}

/** One line of a section without its list, checkbox and bold-label markers; '' when nothing is left. */
function cleanLine(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^\[[ xX]\]\s*/, '')
    .replace(/^\*\*(.+?)\*\*:?\s*/, '$1: ')
    .trim()
}

/** The notes without their empty headings: what a prompt or a digest
 *  embeds (the file keeps every heading so the thread sees the shape). */
export function compactNotes(text: string): string {
  const p = parseNotes(text)
  const parts: string[] = []
  if (p.preamble) parts.push(p.preamble)
  for (const s of orderSections(p.sections)) if (s.body) parts.push(`## ${s.heading}\n\n${s.body}`)
  return parts.join('\n\n')
}

/**
 * The most the notes block after a compaction carries, in bytes (sessions.ts sends it into the fresh window). Nine
 * notes files in ten on the box were under 4.1 KB on 2026-12-19 and go whole; a master's had reached 196 KB and 490 KB,
 * which went back whole after every compaction, 55k and 140k tokens of a window just emptied
 * (docs/agents/prompt-overhead.md "Notes after a compaction"). The file is never cut: `boundNotes` names its path.
 */
export const NOTES_AFTER_COMPACTION_MAX = 16_384

const utf8 = new TextEncoder()
const bytesOf = (s: string): number => utf8.encode(s).length

/** The start (or the end) of a text within a byte count, cut at a line where one fits, else inside the line. */
function clip(text: string, max: number, fromEnd: boolean): string {
  if (max <= 0) return ''
  if (bytesOf(text) <= max) return text
  const lines = text.split('\n')
  const kept: string[] = []
  let used = 0
  for (const line of fromEnd ? [...lines].reverse() : lines) {
    const n = bytesOf(line) + 1
    if (used + n > max) break
    kept.push(line)
    used += n
  }
  if (kept.length) return (fromEnd ? kept.reverse() : kept).join('\n')
  // One line longer than the room: its characters, whole ones.
  // The one line that does not fit: the last line from the end, else the first.
  const chars = Array.from(fromEnd ? lines[lines.length - 1] : lines[0])
  let out = ''
  for (const ch of fromEnd ? chars.reverse() : chars) {
    if (bytesOf(out) + bytesOf(ch) > max) break
    out = fromEnd ? ch + out : out + ch
  }
  return out
}

/**
 * The notes inside `max` bytes for a prompt: unchanged when they fit. Otherwise every section keeps its heading
 * and an equal share of the room (a short section's unused share goes to the long ones), and a section over its
 * share keeps its first lines and its last (the newest, since sections grow at the
 * end), with a line between saying how much is left out. The last line names the file, which holds everything.
 */
export function boundNotes(text: string, max: number = NOTES_AFTER_COMPACTION_MAX, path: string | null = null): string {
  if (bytesOf(text) <= max) return text
  const p = parseNotes(text)
  const sections = [...(p.preamble ? [{ heading: '', body: p.preamble }] : []), ...orderSections(p.sections).filter((s) => s.body)]
  const close = `[These notes are cut to fit. The whole file: ${path ?? NOTES_FILE}. Read it for what is left out.]`
  const head = (s: { heading: string }): string => (s.heading ? `## ${s.heading}\n\n` : '')
  const gap = (n: number): string => `[… ${n.toLocaleString('en-US')} bytes of this section are left out here …]`
  let room = max - bytesOf(close) - 2 - sections.reduce((n, s) => n + bytesOf(head(s)) + 2, 0)
  // Shares, smallest section first: one under its share gives the rest of it to those after.
  const share = new Map<number, number>()
  const bySize = sections.map((s, i) => ({ i, size: bytesOf(s.body) })).sort((a, b) => a.size - b.size)
  bySize.forEach(({ i, size }, n) => {
    const each = Math.max(0, Math.floor(room / (bySize.length - n)))
    const take = Math.min(size, each)
    share.set(i, take)
    room -= take
  })
  const parts = sections.map((s, i) => {
    const mine = share.get(i) ?? 0
    const size = bytesOf(s.body)
    if (size <= mine) return `${head(s)}${s.body}`
    const inside = mine - bytesOf(gap(size)) - 2
    const first = clip(s.body, Math.floor(inside * 0.3), false)
    const last = clip(s.body, inside - bytesOf(first), true)
    // What is left out is the middle alone: the line breaks that joined it to its neighbours are not counted.
    const left = size - bytesOf(first) - bytesOf(last) - (first ? 1 : 0) - (last ? 1 : 0)
    return `${head(s)}${[first, gap(left), last].filter(Boolean).join('\n')}`
  })
  return [...parts, close].join('\n\n')
}

/** Notes rendered inside a larger document (a digest, a brief): the
 *  section headings step down one level so the host document's own `##`
 *  structure stays the outline. */
export function demoteHeadings(text: string): string {
  return text.replace(/^##\s+/gm, '### ').trim()
}

/** The notes as the first message of a successor thread. */
export function notesAsBrief(text: string, title: string): string {
  const p = parseNotes(text)
  const lines: string[] = [`Continue the work of thread "${title}". Its notes, kept by that thread:`, '']
  if (p.preamble) lines.push(p.preamble, '')
  for (const s of p.sections) {
    if (!s.body) continue
    lines.push(`**${s.heading}**`, '', s.body, '')
  }
  const filled = new Set(p.sections.filter((s) => s.body).map((s) => s.heading))
  const from = (['State', 'Open questions'] as const).filter((h) => filled.has(h))
  // The closing line names only sections the brief carries.
  const clauses = [
    from.length ? `Start from ${from.join(' and ')}` : '',
    filled.has('Pointers') ? 'the Pointers name the files and commands that matter' : ''
  ].filter(Boolean)
  if (clauses.length) {
    const line = clauses.join('; ')
    lines.push(`${line[0].toUpperCase()}${line.slice(1)}.`)
  }
  return lines.join('\n').trim()
}

