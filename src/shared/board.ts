import { z } from 'zod'

// A board (`.tcboard`): boxes, arrows and notes that he and a thread both edit (docs/agents/resources.md "Boards").
// The host applies every op in the order it arrives, so each field keeps its last writer.
// Each side's Undo reverts its own ops, field by field; his also takes back a thread's removal or rewording of his
// items. Every word is plain text and never markup.

export const BOARD_LIMITS = { boxes: 400, arrows: 800, notes: 200, ops: 100, log: 500, name: 120, line: 200, label: 80, text: 2000, title: 200 }
const SPAN = 1_000_000
// Names an object's own keys would answer to are never ids, so no lookup by id can reach one.
const RESERVED = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'])
export const isItemId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && !RESERVED.has(v)
const itemId = z.string().refine(isItemId, 'an id is 1 to 64 letters, digits, - or _')
/** Who wrote an item or a change whose stored `by` is not one Docket writes: never him, never a thread. */
export const SOMEONE = '~'
const coord = z.number().finite().min(-SPAN).max(SPAN)
const side = z.number().finite().min(40).max(4000)
const words = (max: number) => z.string().max(max * 4)

export const BoardOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), id: itemId.optional(), x: coord, y: coord, w: side.optional(), h: side.optional(), name: words(BOARD_LIMITS.name), line: words(BOARD_LIMITS.line).optional() }).strict(),
  z.object({ op: z.literal('note'), id: itemId.optional(), x: coord, y: coord, w: side.optional(), text: words(BOARD_LIMITS.text) }).strict(),
  z.object({ op: z.literal('connect'), id: itemId.optional(), from: itemId, to: itemId, dashed: z.boolean().optional(), label: words(BOARD_LIMITS.label).optional() }).strict(),
  z.object({ op: z.literal('move'), id: itemId, x: coord, y: coord }).strict(),
  z.object({ op: z.literal('size'), id: itemId, w: side, h: side.optional() }).strict(),
  z
    .object({
      op: z.literal('rename'),
      id: itemId,
      name: words(BOARD_LIMITS.name).optional(),
      line: words(BOARD_LIMITS.line).optional(),
      text: words(BOARD_LIMITS.text).optional(),
      label: words(BOARD_LIMITS.label).optional(),
      dashed: z.boolean().optional()
    })
    .strict(),
  z.object({ op: z.literal('remove'), id: itemId }).strict()
])
export type BoardOp = z.infer<typeof BoardOp>
export const BoardOps = z.array(BoardOp).min(1).max(BOARD_LIMITS.ops)

/** `by` is the thread's id, or '' for him. `at` is when the item last changed. */
export interface BoardBox { id: string; x: number; y: number; w: number; h: number; name: string; line?: string; by: string; at: number }
export interface BoardArrow { id: string; from: string; to: string; dashed?: boolean; label?: string; by: string; at: number }
export interface BoardNote { id: string; x: number; y: number; w?: number; text: string; by: string; at: number }
export interface Board {
  format: 1
  title: string
  rev: number
  boxes: BoardBox[]
  arrows: BoardArrow[]
  notes: BoardNote[]
  view?: { x: number; y: number; zoom: number }
}
type Kind = 'boxes' | 'arrows' | 'notes'
type Fields = Record<string, unknown>
/**
 * One item's fields before and after an op: `before` null means the op made it, `after` null means it removed it.
 * `his` marks a thread's change to an item he wrote last, which his Undo may take back.
 */
export interface BoardChange { kind: Kind; id: string; before: Fields | null; after: Fields | null; his?: true }
export interface BoardLogEntry { rev: number; by: string; at: number; changes: BoardChange[]; undoes?: number; undone?: boolean }
export interface BoardEdit { board: Board; log: BoardLogEntry[]; refused: string[]; ids: string[] }

export const emptyBoard = (title: string): Board => ({ format: 1, title: plain(title, BOARD_LIMITS.title) || 'Untitled board', rev: 0, boxes: [], arrows: [], notes: [] })

const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu
const EMOJI_BEFORE = /\p{Extended_Pictographic}[\u{FE0F}\u{1F3FB}-\u{1F3FF}]?$/u
const EMOJI_AFTER = /^\p{Extended_Pictographic}/u
/**
 * Text only, as he sees it: no control, format or tag characters a model would read and he would not (a joiner
 * stays only inside an emoji). One line unless `lines`: a name, a line, a label or a title never breaks.
 */
export function plain(s: string, max: number, lines = false) {
  const t = s
    .normalize('NFC')
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
    .replace(lines ? /[^\S\n]/g : /\s/g, ' ')
    .replace(HIDDEN, (c, at: number, all: string) =>
      c === '\n' || (c === '\u200d' && EMOJI_BEFORE.test(all.slice(Math.max(0, at - 4), at)) && EMOJI_AFTER.test(all.slice(at + 1, at + 3))) ? c : ''
    )
  return Array.from(lines ? t : t.replace(/ {2,}/g, ' ')).slice(0, max).join('').trim()
}
/** What a log may hold: his newest 100 entries always, then the newest of the rest, within `max` count and bytes. */
export function trimLog(log: BoardLogEntry[], maxBytes = Infinity, size: (e: BoardLogEntry) => number = () => 0): BoardLogEntry[] {
  const sizes = log.map(size)
  let count = log.length
  let bytes = sizes.reduce((a, b) => a + b, 0)
  if (count <= BOARD_LIMITS.log && bytes <= maxBytes) return log
  const his = new Set(log.map((e, i) => (e.by === '' ? i : -1)).filter((i) => i >= 0).slice(-100))
  const drop = new Set<number>()
  for (const keepHis of [true, false])
    for (let i = 0; i < log.length && (count > BOARD_LIMITS.log || bytes > maxBytes); i++) {
      if (drop.has(i) || (keepHis && his.has(i))) continue
      drop.add(i)
      count--
      bytes -= sizes[i]
    }
  return log.filter((_, i) => !drop.has(i))
}
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)))

function find(b: Board, id: string): { kind: Kind; item: Fields } | undefined {
  for (const kind of ['boxes', 'notes', 'arrows'] as const) {
    const item = (b[kind] as unknown as Fields[]).find((i) => i.id === id)
    if (item) return { kind, item }
  }
  return undefined
}
function pick(item: Fields, keys: string[]) {
  return Object.fromEntries(keys.map((k) => [k, item[k]]))
}

/** Apply ops in order. A refused op leaves the board as it was and says why. */
export function applyOps(board: Board, log: BoardLogEntry[], ops: readonly BoardOp[], by: string, at: number, newId: () => string): BoardEdit {
  const b: Board = structuredClone(board)
  const refused: string[] = []
  const ids: string[] = []
  const changes: BoardChange[] = []
  const freshId = (want?: string) => {
    if (want && !find(b, want)) return want
    let id = newId()
    while (find(b, id)) id = newId()
    return id
  }
  const set = (kind: Kind, item: Fields, patch: Fields) => {
    const keys = Object.keys(patch).filter((k) => patch[k] !== item[k])
    if (!keys.length) return
    const before = pick(item, keys)
    const his = by !== '' && item.by === ''
    for (const k of keys) {
      if (patch[k] === undefined || patch[k] === '') delete item[k]
      else item[k] = patch[k]
    }
    item.by = by
    item.at = at
    changes.push({ kind, id: String(item.id), before, after: pick(item, keys), ...(his ? { his: true as const } : {}) })
  }
  ops.forEach((op, n) => {
    const no = (why: string) => refused.push(`Op ${n + 1} (${op.op}): ${why}`)
    if (op.op === 'add' || op.op === 'note') {
      const kind = op.op === 'add' ? 'boxes' : 'notes'
      if (b[kind].length >= BOARD_LIMITS[kind]) return no('the board is full.')
      const id = freshId(op.id)
      const item: Fields =
        op.op === 'add'
          ? { id, x: clamp(op.x, -SPAN, SPAN), y: clamp(op.y, -SPAN, SPAN), w: clamp(op.w ?? 200, 40, 4000), h: clamp(op.h ?? 72, 40, 4000), name: plain(op.name, BOARD_LIMITS.name), by, at }
          : { id, x: clamp(op.x, -SPAN, SPAN), y: clamp(op.y, -SPAN, SPAN), text: plain(op.text, BOARD_LIMITS.text, true), by, at }
      if (op.op === 'add' && op.line && plain(op.line, BOARD_LIMITS.line)) item.line = plain(op.line, BOARD_LIMITS.line)
      if (op.op === 'note' && op.w) item.w = clamp(op.w, 40, 4000)
      ;(b[kind] as unknown as Fields[]).push(item)
      ids.push(id)
      changes.push({ kind, id, before: null, after: { ...item } })
      return
    }
    if (op.op === 'connect') {
      if (b.arrows.length >= BOARD_LIMITS.arrows) return no('the board is full.')
      const ends = [op.from, op.to].map((e) => find(b, e))
      if (ends.some((e) => !e || e.kind === 'arrows')) return no('an arrow joins two boxes or notes on this board.')
      if (op.from === op.to) return no('an arrow joins two different items.')
      const id = freshId(op.id)
      const item: Fields = { id, from: op.from, to: op.to, by, at }
      if (op.dashed) item.dashed = true
      if (op.label && plain(op.label, BOARD_LIMITS.label)) item.label = plain(op.label, BOARD_LIMITS.label)
      ;(b.arrows as unknown as Fields[]).push(item)
      ids.push(id)
      changes.push({ kind: 'arrows', id, before: null, after: { ...item } })
      return
    }
    const found = find(b, op.id)
    if (!found) return no(`nothing on the board has id ${op.id}.`)
    const { kind, item } = found
    if (op.op === 'remove') {
      const gone = [found, ...(kind === 'arrows' ? [] : b.arrows.filter((a) => a.from === op.id || a.to === op.id).map((a) => ({ kind: 'arrows' as const, item: a as unknown as Fields })))]
      for (const g of gone) {
        ;(b[g.kind] as unknown as Fields[]).splice((b[g.kind] as unknown as Fields[]).indexOf(g.item), 1)
        changes.push({ kind: g.kind, id: String(g.item.id), before: { ...g.item }, after: null, ...(by !== '' && g.item.by === '' ? { his: true as const } : {}) })
      }
      return
    }
    if (op.op === 'move') {
      if (kind === 'arrows') return no('an arrow follows its ends.')
      return set(kind, item, { x: clamp(op.x, -SPAN, SPAN), y: clamp(op.y, -SPAN, SPAN) })
    }
    if (op.op === 'size') {
      if (kind === 'arrows') return no('an arrow has no size.')
      return set(kind, item, kind === 'boxes' ? { w: clamp(op.w, 40, 4000), h: clamp(op.h ?? Number(item.h), 40, 4000) } : { w: clamp(op.w, 40, 4000) })
    }
    const patch: Fields = {}
    if (kind === 'boxes') {
      if (op.name !== undefined) {
        const name = plain(op.name, BOARD_LIMITS.name)
        if (!name) return no('a box needs a name.')
        patch.name = name
      }
      if (op.line !== undefined) patch.line = plain(op.line, BOARD_LIMITS.line)
    } else if (kind === 'notes') {
      if (op.text !== undefined) patch.text = plain(op.text, BOARD_LIMITS.text, true)
    } else {
      if (op.label !== undefined) patch.label = plain(op.label, BOARD_LIMITS.label)
      if (op.dashed !== undefined) patch.dashed = op.dashed || undefined
    }
    if (!Object.keys(patch).length) return no('nothing to change on this kind of item.')
    set(kind, item, patch)
  })
  if (!changes.length) return { board, log, refused, ids }
  b.rev = board.rev + 1
  return { board: b, log: trimLog([...log, { rev: b.rev, by, at, changes }]), refused, ids }
}

const WORDS = new Set(['name', 'line', 'text', 'label'])
/** A thread's entry that removed or reworded something he wrote last: his Undo may take it back. */
const tookHis = (e: BoardLogEntry) => e.by !== '' && e.changes.some((c) => c.his && (c.after === null || Object.keys(c.after).some((k) => WORDS.has(k))))

/**
 * Revert `by`'s newest op that is not undone yet, field by field: a field someone else changed since stays theirs,
 * and so does an item it made that someone else changed or joined an arrow to since. His Undo ('') also takes back a
 * thread's newer removal or rewording of his items. An entry with nothing left to revert is marked, so the next press
 * reaches the one before it.
 */
export function undoOps(board: Board, log: BoardLogEntry[], by: string, at: number): BoardEdit | null {
  const n = log.findLastIndex((e) => !e.undone && e.undoes === undefined && (e.by === by || (by === '' && tookHis(e))))
  if (n < 0) return null
  const entry = log[n]
  const b: Board = structuredClone(board)
  const changes: BoardChange[] = []
  const take = (kind: Kind, item: Fields) => {
    const list = b[kind] as unknown as Fields[]
    list.splice(list.indexOf(item), 1)
    changes.push({ kind, id: String(item.id), before: { ...item }, after: null })
  }
  // In a thread's entry his Undo takes back only what touched his items, with the arrows that went with his boxes.
  const gone = new Set(entry.changes.filter((c) => c.his && c.after === null).map((c) => c.id))
  const mine = entry.by === by ? entry.changes : entry.changes.filter((c) => c.his || (c.kind === 'arrows' && c.after === null && (gone.has(String(c.before!.from)) || gone.has(String(c.before!.to)))))
  // Ends come back before the arrows between them.
  const order = [...mine].reverse()
  for (const c of [...order.filter((c) => !(c.kind === 'arrows' && c.after === null)), ...order.filter((c) => c.kind === 'arrows' && c.after === null)]) {
    const list = b[c.kind] as unknown as Fields[]
    const now = list.find((i) => i.id === c.id)
    if (c.before === null) {
      if (!now) continue
      const changed = now.by !== entry.by || Object.keys(c.after!).some((k) => k !== 'by' && k !== 'at' && now[k] !== c.after![k])
      const joined = b.arrows.filter((a) => a.from === c.id || a.to === c.id)
      if (changed || joined.some((a) => a.by !== entry.by)) continue
      for (const a of joined) take('arrows', a as unknown as Fields)
      take(c.kind, now)
    } else if (c.after === null) {
      if (now || find(b, c.id)) continue
      if (c.kind === 'arrows' && (!find(b, String(c.before.from)) || !find(b, String(c.before.to)))) continue
      const item = { ...c.before, by, at }
      list.push(item)
      changes.push({ kind: c.kind, id: c.id, before: null, after: { ...item } })
    } else if (now) {
      // Only fields still as this op left them go back.
      const keys = Object.keys(c.before).filter((k) => now[k] === c.after![k])
      if (!keys.length) continue
      const before = pick(now, keys)
      for (const k of keys) {
        if (c.before[k] === undefined) delete now[k]
        else now[k] = c.before[k]
      }
      now.by = by
      now.at = at
      changes.push({ kind: c.kind, id: c.id, before, after: pick(now, keys) })
    }
  }
  const marked = log.map((e, i) => (i === n ? { ...e, undone: true } : e))
  if (!changes.length) return { board, log: marked, refused: [entry.by === by ? 'Your last change was already replaced.' : 'That change was already replaced.'], ids: [] }
  b.rev = board.rev + 1
  return { board: b, log: trimLog([...marked, { rev: b.rev, by, at, changes, undoes: entry.rev }]), refused: [], ids: [] }
}

/** The board as words, for search, `resource_read` and a thread that needs to see his edits. */
export function boardText(b: Board, who: (by: string) => string = (by) => (by === '' ? 'The owner' : by === SOMEONE ? 'Someone' : 'A thread')) {
  // Every word on one line, whatever a stored board holds: no field can start a line of its own.
  const one = (s: string) => s.replace(/\s+/g, ' ').trim()
  const name = (id: string) => one(b.boxes.find((x) => x.id === id)?.name ?? (b.notes.some((x) => x.id === id) ? 'note ' + id : id))
  return [
    `# ${one(b.title)}`,
    `rev ${b.rev}`,
    ...(b.boxes.length ? ['', '## Boxes', ...b.boxes.map((x) => `- [${x.id}] ${one(x.name)}${x.line ? ' — ' + one(x.line) : ''} (at ${x.x},${x.y}, ${x.w}×${x.h})`)] : []),
    ...(b.arrows.length ? ['', '## Arrows', ...b.arrows.map((a) => `- [${a.id}] ${name(a.from)} → ${name(a.to)}${a.dashed ? ' (dashed)' : ''}${a.label ? ': ' + one(a.label) : ''}`)] : []),
    ...(b.notes.length ? ['', '## Notes', ...b.notes.map((x) => `- [${x.id}] ${one(who(x.by))}: ${one(x.text)} (at ${x.x},${x.y})`)] : [])
  ].join('\n')
}

/** Read a stored board strictly: anything malformed is dropped, never trusted. */
export function readBoard(raw: unknown, fallbackTitle: string): Board {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => x && typeof x === 'object') : [])
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
  const str = (v: unknown, max: number, lines = false) => (typeof v === 'string' ? plain(v, max, lines) : '')
  const seen = new Set<string>()
  const fresh = (v: unknown) => isItemId(v) && !seen.has(v) && !!seen.add(v)
  const boxes = arr(r.boxes)
    .filter((x) => fresh(x.id))
    .slice(0, BOARD_LIMITS.boxes)
    .map((x): BoardBox => ({ id: String(x.id), x: clamp(num(x.x, 0), -SPAN, SPAN), y: clamp(num(x.y, 0), -SPAN, SPAN), w: clamp(num(x.w, 200), 40, 4000), h: clamp(num(x.h, 72), 40, 4000), name: str(x.name, BOARD_LIMITS.name) || 'Box', ...(str(x.line, BOARD_LIMITS.line) ? { line: str(x.line, BOARD_LIMITS.line) } : {}), by: byOf(x.by), at: num(x.at, 0) }))
  const notes = arr(r.notes)
    .filter((x) => fresh(x.id))
    .slice(0, BOARD_LIMITS.notes)
    .map((x): BoardNote => ({ id: String(x.id), x: clamp(num(x.x, 0), -SPAN, SPAN), y: clamp(num(x.y, 0), -SPAN, SPAN), ...(typeof x.w === 'number' ? { w: clamp(num(x.w, 200), 40, 4000) } : {}), text: str(x.text, BOARD_LIMITS.text, true), by: byOf(x.by), at: num(x.at, 0) }))
  const ends = new Set([...boxes, ...notes].map((x) => x.id))
  const arrows = arr(r.arrows)
    .filter((a) => fresh(a.id) && ends.has(String(a.from)) && ends.has(String(a.to)) && a.from !== a.to)
    .slice(0, BOARD_LIMITS.arrows)
    .map((a): BoardArrow => ({ id: String(a.id), from: String(a.from), to: String(a.to), ...(a.dashed === true ? { dashed: true } : {}), ...(str(a.label, BOARD_LIMITS.label) ? { label: str(a.label, BOARD_LIMITS.label) } : {}), by: byOf(a.by), at: num(a.at, 0) }))
  const v = r.view as Record<string, unknown> | undefined
  return {
    format: 1,
    title: str(r.title, BOARD_LIMITS.title) || fallbackTitle,
    // A safe integer, so rev + 1 is always a newer rev.
    rev: Math.min(REV_MAX, Math.max(0, Math.floor(num(r.rev, 0)))),
    boxes,
    arrows,
    notes,
    ...(v && typeof v === 'object' ? { view: { x: num(v.x, 0), y: num(v.y, 0), zoom: Math.min(4, Math.max(0.1, num(v.zoom, 1))) } } : {})
  }
}

const REV_MAX = 2 ** 48
/** A stored writer: him (''), a thread's id, or else `SOMEONE`, so a damaged file never shows a thread's work as his. */
export const byOf = (v: unknown) => (v === '' || (typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v)) ? v : SOMEONE)
const SHAPES: Record<Kind, Record<string, 'n' | 's' | 'b'>> = {
  boxes: { id: 's', x: 'n', y: 'n', w: 'n', h: 'n', name: 's', line: 's', by: 's', at: 'n' },
  notes: { id: 's', x: 'n', y: 'n', w: 'n', text: 's', by: 's', at: 'n' },
  arrows: { id: 's', from: 's', to: 's', dashed: 'b', label: 's', by: 's', at: 'n' }
}
const TYPE = { n: 'number', s: 'string', b: 'boolean' } as const
/** One stored log line, held to its kind's fields with plain values, or null. */
export function readLogEntry(x: unknown): BoardLogEntry | null {
  const e = x as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || !Number.isSafeInteger(e.rev) || !Array.isArray(e.changes) || e.changes.length > BOARD_LIMITS.boxes + BOARD_LIMITS.arrows + BOARD_LIMITS.notes) return null
  const fields = (kind: Kind, f: unknown): Fields | null | undefined => {
    if (f === null) return null
    if (!f || typeof f !== 'object' || Array.isArray(f)) return undefined
    const out: Fields = {}
    for (const [k, v] of Object.entries(f)) {
      const want = SHAPES[kind][k]
      if (!want) return undefined
      if (v === undefined) continue
      if (typeof v !== TYPE[want] || (want === 'n' && !Number.isFinite(v)) || (want === 's' && (v as string).length > BOARD_LIMITS.text * 4)) return undefined
      out[k] = k === 'by' ? byOf(v) : v
    }
    return out
  }
  const changes: BoardChange[] = []
  for (const c of e.changes as Record<string, unknown>[]) {
    if (!c || typeof c !== 'object' || !(String(c.kind) in SHAPES) || !isItemId(c.id)) return null
    const kind = c.kind as Kind
    const before = fields(kind, c.before)
    const after = fields(kind, c.after)
    if (before === undefined || after === undefined || (before === null && after === null)) return null
    changes.push({ kind, id: c.id, before, after, ...(c.his === true ? { his: true as const } : {}) })
  }
  return {
    rev: e.rev as number,
    by: byOf(e.by),
    at: typeof e.at === 'number' && Number.isFinite(e.at) ? e.at : 0,
    changes,
    ...(Number.isSafeInteger(e.undoes) ? { undoes: e.undoes as number } : {}),
    ...(e.undone === true ? { undone: true } : {})
  }
}
