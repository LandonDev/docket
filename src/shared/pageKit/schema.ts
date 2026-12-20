/**
 * A page as data (round seven, part K, slice 2): a list of parts, each an object with one key, its kind, or a
 * bare string for text. The host checks the list here and draws it (render.ts). A part that is wrong is refused
 * with one line that names the part, the field and the shape wanted, with an example: the error is the guide.
 */

/** The shape of the data. A file of a newer format still opens: known parts draw, others say they need a newer app. */
export const PAGE_FORMAT = 1
/** The major version of the kit's class names and markup. */
export const KIT = 1

export type Tone = 'ok' | 'warn' | 'bad' | 'info'

/** A table cell: words, a number, nothing, or words with a tone and a line under them. */
export type Cell = string | number | null | { readonly text: string | number; readonly tone?: Tone; readonly detail?: string }

export interface Column {
  readonly name: string
  /** Numbers and times: on the right edge. */
  readonly end?: boolean
  /** Long words that may wrap. */
  readonly wrap?: boolean
}

export interface Picture {
  readonly src: string
  readonly caption?: string
}

/** One series of a chart: its name, and a tone when the series itself means good, his, or bad. */
export interface Series {
  readonly name: string
  readonly tone?: Tone
}

export interface Bar {
  readonly name: string
  readonly values: readonly number[]
  readonly tone?: Tone
}

export type Part = { readonly id: string } & (
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'heading'; readonly heading: string; readonly detail?: string; readonly level: 1 | 2 }
  | { readonly kind: 'pictures'; readonly pictures: readonly Picture[]; readonly size: 's' | 'm' | 'l' }
  | { readonly kind: 'table'; readonly columns: readonly Column[]; readonly rows: readonly (readonly Cell[])[]; readonly total?: readonly Cell[]; readonly caption?: string }
  | { readonly kind: 'facts'; readonly facts: readonly (readonly [string, string])[] }
  | { readonly kind: 'scores'; readonly scores: ReadonlyArray<{ readonly value: string; readonly label: string; readonly note?: string; readonly tone?: Tone }> }
  | { readonly kind: 'callout'; readonly callout: string; readonly text?: string; readonly tone: Tone }
  | { readonly kind: 'bars'; readonly rows: readonly Bar[]; readonly series: readonly Series[]; readonly share?: boolean; readonly unit?: string; readonly caption?: string }
)

export type PartKind = Part['kind']

/** The parts a thread may send today, as it names them. */
export const PART_KINDS = ['text', 'heading', 'pictures', 'table', 'facts', 'scores', 'callout', 'chart'] as const
/** Parts the plan has that a later kit draws: refused with a word on what to use now. */
const LATER = ['steps', 'timeline', 'compare', 'checklist', 'board', 'code', 'diff', 'fold', 'tabs', 'html']

const MAX_PARTS = 200
const MAX_ROWS = 500
const MAX_TEXT = 20_000

export class PartError extends Error {}

const TONES: Record<string, Tone> = { ok: 'ok', success: 'ok', good: 'ok', warn: 'warn', warning: 'warn', bad: 'bad', error: 'bad', danger: 'bad', info: 'info', note: 'info' }
const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp)$/i
const ABSOLUTE = /^(?:\/(?!\/)|[a-z]:[\\/])/i

// Parts read from a file: an error then names the field and the kind of thing found there, never the file's
// own text, so a file that is not a page (another thread's, another job's) says nothing of what it holds.
let quiet = false

const kindOf = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'an object' : typeof value === 'string' ? 'words' : `a ${typeof value}`)

const shown = (value: unknown) => {
  if (quiet) return kindOf(value)
  const text = JSON.stringify(value) ?? String(value)
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

/** Reads a thread's parts, or throws a `PartError` that teaches the shape. `fromFile` keeps what the error repeats
 *  to field names. */
export function readParts(input: unknown, options: { fromFile?: boolean } = {}): Part[] {
  quiet = options.fromFile === true
  try {
    return read(input)
  } finally {
    quiet = false
  }
}

function read(input: unknown): Part[] {
  const list = Array.isArray(input) ? input : isObject(input) && Array.isArray(input.parts) ? input.parts : undefined
  if (!list) throw new PartError('parts must be a list, e.g. ["The finding first.", {"table": {"columns": ["Build", "State"], "rows": [["Side column", "Landed"]]}}]')
  if (list.length === 0) throw new PartError('parts is empty: send at least one, e.g. ["The finding first."]')
  if (list.length > MAX_PARTS) throw new PartError(`parts has ${list.length}; a page holds at most ${MAX_PARTS}.`)
  const counts = new Map<string, number>()
  const ids = new Set<string>()
  return list.map((raw, index) => {
    const part = readPart(raw, `part ${index + 1}`)
    const n = (counts.get(part.kind) ?? 0) + 1
    counts.set(part.kind, n)
    const asked = isObject(raw) && typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw.id) ? raw.id : undefined
    let id = asked ?? `${part.kind}-${n}`
    while (ids.has(id)) id = `${id}-${index + 1}`
    ids.add(id)
    return { ...part, id } as Part
  })
}

type Bare<T> = T extends unknown ? Omit<T, 'id'> : never

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function words(value: unknown, where: string, example: string, max = MAX_TEXT): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string' || !value.trim()) throw new PartError(`${where} must be words, e.g. ${example}; got ${shown(value)}`)
  if (value.length > max) throw new PartError(`${where} is ${value.length} characters; at most ${max}.`)
  return value
}

const optionalWords = (value: unknown, where: string, example: string) => (value === undefined || value === null ? undefined : words(value, where, example, 2_000))

function tone(value: unknown, where: string): Tone | undefined {
  if (value === undefined || value === null) return undefined
  const known = typeof value === 'string' ? TONES[value.toLowerCase()] : undefined
  if (!known) throw new PartError(`${where} must be "ok", "warn", "bad" or "info"; got ${shown(value)}`)
  return known
}

function readPart(raw: unknown, where: string): Bare<Part> {
  if (typeof raw === 'string') return { kind: 'text', text: words(raw, where, '"The finding first."') }
  if (!isObject(raw)) throw new PartError(`${where} must be words or an object with one kind, e.g. {"heading": "Each build"}; got ${shown(raw)}`)
  const kinds = Object.keys(raw).filter((key) => key !== 'id')
  const kind = kinds.find((key) => (PART_KINDS as readonly string[]).includes(key))
  if (!kind) {
    const later = kinds.find((key) => LATER.includes(key))
    if (later) throw new PartError(`${where}: "${later}" comes in a later kit; draw it as a table or text for now. Parts now: ${PART_KINDS.join(', ')}.`)
    throw new PartError(`${where} names no part${quiet ? '' : ` (${kinds.map((k) => `"${k}"`).join(', ') || 'nothing'})`}. Parts: ${PART_KINDS.join(', ')}; e.g. {"facts": [["Waited", "42 min"]]}`)
  }
  const at = `${where} (${kind})`
  switch (kind) {
    case 'text':
      return { kind: 'text', text: words(raw.text, at, '{"text": "A paragraph."}') }
    case 'heading': {
      const level = raw.level === undefined ? 1 : raw.level
      if (level !== 1 && level !== 2) throw new PartError(`${at}: level must be 1 or 2; got ${shown(level)}`)
      return { kind: 'heading', heading: words(raw.heading, at, '{"heading": "Each build", "detail": "Sorted by wait"}', 200), detail: optionalWords(raw.detail, `${at}: detail`, '"Sorted by wait"'), level }
    }
    case 'pictures':
      return readPictures(raw, at)
    case 'table':
      return readTable(raw.table, at)
    case 'facts': {
      const facts = raw.facts
      if (!Array.isArray(facts) || facts.length === 0) throw new PartError(`${at} must be a list of [name, value], e.g. {"facts": [["Waited", "42 min"]]}`)
      return {
        kind: 'facts',
        facts: facts.map((fact, i) => {
          if (!Array.isArray(fact) || fact.length !== 2) throw new PartError(`${at}: fact ${i + 1} must be [name, value], e.g. ["Waited", "42 min"]; got ${shown(fact)}`)
          return [words(fact[0], `${at}: fact ${i + 1}'s name`, '"Waited"', 200), words(fact[1], `${at}: fact ${i + 1}'s value`, '"42 min"', 2_000)] as const
        })
      }
    }
    case 'scores': {
      const scores = raw.scores
      if (!Array.isArray(scores) || scores.length < 2 || scores.length > 4)
        throw new PartError(`${at} must be two to four of {value, label, note?, tone?}, e.g. {"scores": [{"value": "4 of 6", "label": "Landed"}, {"value": "1", "label": "Need you", "tone": "warn"}]}`)
      return {
        kind: 'scores',
        scores: scores.map((score, i) => {
          if (!isObject(score)) throw new PartError(`${at}: score ${i + 1} must be {value, label}, e.g. {"value": "9.2", "label": "Median score"}; got ${shown(score)}`)
          return { value: words(score.value, `${at}: score ${i + 1}'s value`, '"9.2"', 40), label: words(score.label, `${at}: score ${i + 1}'s label`, '"Median score"', 200), note: optionalWords(score.note, `${at}: score ${i + 1}'s note`, '"out of 10"'), tone: tone(score.tone, `${at}: score ${i + 1}'s tone`) }
        })
      }
    }
    case 'callout':
      return { kind: 'callout', callout: words(raw.callout, at, '{"callout": "Overview waits on your pick", "tone": "warn"}', 500), text: optionalWords(raw.text, `${at}: text`, '"Two looks are pinned."'), tone: tone(raw.tone, `${at}: tone`) ?? 'info' }
    default:
      return readChart(raw.chart, at)
  }
}

function readPictures(raw: Record<string, unknown>, at: string): Bare<Part> {
  const list = raw.pictures
  const example = '{"pictures": [["/abs/shot-1.png", "At rest"], ["/abs/shot-2.png", "Open"]]}'
  if (!Array.isArray(list) || list.length === 0) throw new PartError(`${at} must be a list of [path, caption?], e.g. ${example}`)
  const size = raw.size === undefined ? 'm' : raw.size
  if (size !== 's' && size !== 'm' && size !== 'l') throw new PartError(`${at}: size must be "s", "m" or "l"; got ${shown(size)}`)
  return {
    kind: 'pictures',
    size,
    pictures: list.map((item, i) => {
      const [src, caption] = typeof item === 'string' ? [item, undefined] : Array.isArray(item) ? item : isObject(item) ? [item.src ?? item.path, item.caption] : [undefined, undefined]
      if (typeof src !== 'string' || !ABSOLUTE.test(src) || !IMAGE.test(src))
        throw new PartError(`${at}: picture ${i + 1} must be the absolute path of a picture file (.png, .jpg, .webp, .gif, .svg), e.g. ${example}; got ${shown(src ?? item)}`)
      return { src, caption: optionalWords(caption, `${at}: picture ${i + 1}'s caption`, '"At rest"') }
    })
  }
}

function readCell(value: unknown, where: string): Cell {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return value
  if (isObject(value) && (typeof value.text === 'string' || typeof value.text === 'number'))
    return { text: value.text, tone: tone(value.tone, `${where}'s tone`), detail: optionalWords(value.detail, `${where}'s detail`, '"after two rounds"') }
  throw new PartError(`${where} must be words, a number, null or {text, tone?, detail?}, e.g. {"text": "Landed", "tone": "ok"}; got ${shown(value)}`)
}

function readTable(table: unknown, at: string): Bare<Part> {
  const example = '{"table": {"columns": ["Build", {"name": "Score", "end": true}], "rows": [["Side column", 9.5]]}}'
  if (!isObject(table)) throw new PartError(`${at} must be {columns, rows}, e.g. ${example}`)
  const { columns, rows } = table
  if (!Array.isArray(columns) || columns.length === 0 || columns.length > 12) throw new PartError(`${at}: columns must be a list of 1 to 12 names, e.g. ${example}`)
  const cols = columns.map((column, i): Column => {
    if (typeof column === 'string' && column.trim()) return { name: column }
    if (isObject(column) && typeof column.name === 'string') return { name: column.name, end: column.end === true, wrap: column.wrap === true }
    throw new PartError(`${at}: column ${i + 1} must be a name or {name, end?, wrap?}, e.g. {"name": "Score", "end": true}; got ${shown(column)}`)
  })
  if (!Array.isArray(rows) || rows.length === 0) throw new PartError(`${at}: rows must be a list of rows, each a list of cells, e.g. ${example}`)
  if (rows.length > MAX_ROWS) throw new PartError(`${at}: ${rows.length} rows; a table holds at most ${MAX_ROWS}.`)
  const readRow = (row: unknown, where: string) => {
    if (!Array.isArray(row)) throw new PartError(`${where} must be a list of cells, e.g. ["Side column", 9.5]; got ${shown(row)}`)
    if (row.length > cols.length) throw new PartError(`${where} has ${row.length} cells for ${cols.length} columns.`)
    return cols.map((_, c) => readCell(row[c], `${where}, cell ${c + 1}`))
  }
  return {
    kind: 'table',
    columns: cols,
    rows: rows.map((row, r) => readRow(row, `${at}: row ${r + 1}`)),
    total: table.total === undefined ? undefined : readRow(table.total, `${at}: total`),
    caption: optionalWords(table.caption, `${at}: caption`, '"Sorted by wait"')
  }
}

function readChart(chart: unknown, at: string): Bare<Part> {
  const example = '{"chart": {"kind": "bars", "unit": "min", "rows": [["Waiting on reviews", 220], ["Building", 156]]}}'
  if (!isObject(chart)) throw new PartError(`${at} must be {kind: "bars", rows}, e.g. ${example}`)
  const kind = chart.kind === undefined ? 'bars' : chart.kind
  if (kind !== 'bars') throw new PartError(`${at}: kind ${quiet ? 'named' : `"${String(kind)}"`} comes in a later kit; "bars" is drawn now, e.g. ${example}`)
  const named = chart.series === undefined ? [] : chart.series
  const seriesExample = '"series": ["Solved", {"name": "Failed", "tone": "bad"}]'
  if (!Array.isArray(named) || named.length > 4)
    throw new PartError(`${at}: series must be up to four names of the numbers in each row, each a name or {name, tone?}, e.g. ${seriesExample}`)
  const series = named.map((one, i): Series => {
    if (typeof one === 'string' && one.trim()) return { name: one }
    if (isObject(one) && typeof one.name === 'string' && one.name.trim()) return { name: one.name, tone: tone(one.tone, `${at}: series ${i + 1}'s tone`) }
    throw new PartError(`${at}: series ${i + 1} must be a name or {name, tone?}, e.g. ${seriesExample}; got ${shown(one)}`)
  })
  if (chart.share !== undefined && typeof chart.share !== 'boolean') throw new PartError(`${at}: share must be true or false; got ${shown(chart.share)}`)
  if (chart.share === true && series.length < 2) throw new PartError(`${at}: share draws each row as its split of 100%, so it needs two or more series, e.g. ${seriesExample}`)
  const width = Math.max(1, series.length)
  const rows = chart.rows
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 60) throw new PartError(`${at}: rows must be a list of 1 to 60 [name, number], e.g. ${example}`)
  return {
    kind: 'bars',
    series,
    ...(chart.share === true ? { share: true } : {}),
    unit: optionalWords(chart.unit, `${at}: unit`, '"min"'),
    caption: optionalWords(chart.caption, `${at}: caption`, '"Hours for one chapter."'),
    rows: rows.map((row, r) => {
      const where = `${at}: row ${r + 1}`
      const [name, ...rest] = Array.isArray(row) ? row : isObject(row) ? [row.name, ...(Array.isArray(row.values) ? row.values : [row.value])] : []
      const toneOf = isObject(row) ? row.tone : undefined
      const values = rest.filter((v) => typeof v === 'number')
      if (values.length !== width || values.some((v) => !Number.isFinite(v) || v < 0))
        throw new PartError(`${where} must be [name, ${series.length > 1 ? series.map((s) => `${s.name} number`).join(', ') : 'number'}] with numbers 0 or more; got ${shown(row)}`)
      return { name: words(name, `${where}'s name`, '"Building"', 200), values, tone: tone(toneOf ?? rest.find((v) => typeof v === 'string'), `${where}'s tone`) }
    })
  }
}
