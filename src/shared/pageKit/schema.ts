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
  /** A fact for a wide frame: a narrow one leaves the column out. */
  readonly wide?: boolean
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

/** A line's or a column's series: its name and a number a point of `x` (null where a line has none). */
export interface PlotSeries {
  readonly name: string
  readonly values: readonly (number | null)[]
}

/** One side of a compare. */
export type Side =
  | { readonly kind: 'pictures'; readonly pictures: readonly Picture[] }
  | { readonly kind: 'facts'; readonly facts: readonly (readonly [string, string])[] }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'code'; readonly code: string }

export interface Lane {
  readonly lane: string
  readonly items: ReadonlyArray<{ readonly title: string; readonly detail?: string }>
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
  | { readonly kind: 'table'; readonly columns: readonly Column[]; readonly rows: readonly (readonly Cell[])[]; readonly total?: readonly Cell[]; readonly caption?: string; readonly sort?: boolean; readonly filter?: boolean }
  | { readonly kind: 'facts'; readonly facts: readonly (readonly [string, string])[] }
  | { readonly kind: 'scores'; readonly scores: ReadonlyArray<{ readonly value: string; readonly label: string; readonly note?: string; readonly tone?: Tone }> }
  | { readonly kind: 'callout'; readonly callout: string; readonly text?: string; readonly tone: Tone }
  | { readonly kind: 'bars'; readonly rows: readonly Bar[]; readonly series: readonly Series[]; readonly share?: boolean; readonly unit?: string; readonly caption?: string }
  | { readonly kind: 'line' | 'columns'; readonly x: readonly string[]; readonly series: readonly PlotSeries[]; readonly unit?: string; readonly caption?: string }
  | { readonly kind: 'steps'; readonly steps: ReadonlyArray<{ readonly title: string; readonly detail?: string; readonly tone?: Tone }> }
  | { readonly kind: 'timeline'; readonly moments: ReadonlyArray<{ readonly time: string; readonly title: string; readonly detail?: string; readonly tone?: Tone }> }
  | { readonly kind: 'compare'; readonly before: Side; readonly after: Side; readonly labels: readonly [string, string] }
  | { readonly kind: 'checklist'; readonly lines: ReadonlyArray<{ readonly text: string; readonly done: boolean }> }
  | { readonly kind: 'board'; readonly lanes: readonly Lane[]; readonly filter?: boolean }
  | { readonly kind: 'code'; readonly code: string; readonly lang?: string; readonly file?: string }
  | { readonly kind: 'diff'; readonly file?: string; readonly lines: readonly DiffLine[] }
  | { readonly kind: 'fold'; readonly fold: string; readonly parts: readonly Part[]; readonly open: boolean }
  | { readonly kind: 'tabs'; readonly tabs: ReadonlyArray<{ readonly tab: string; readonly parts: readonly Part[] }> }
)

/** A line of a diff: kept, added or removed, with its number in the old or the new file; a hunk's head; a file's head. */
export type DiffLine =
  | { readonly kind: ' ' | '+' | '-'; readonly n?: number; readonly text: string }
  | { readonly kind: '@'; readonly text: string }
  | { readonly kind: 'file'; readonly text: string; readonly added: number; readonly removed: number }

export type PartKind = Part['kind']

/** The parts a thread may send today, as it names them. */
export const PART_KINDS = ['text', 'heading', 'pictures', 'table', 'facts', 'scores', 'callout', 'chart', 'steps', 'timeline', 'compare', 'checklist', 'board', 'code', 'diff', 'fold', 'tabs'] as const
/** Parts the plan has that a later kit draws: refused with a word on what to use now. */
const LATER = ['html']

const MAX_PARTS = 200
const MAX_ROWS = 500
const MAX_TEXT = 20_000
const MAX_CODE = 100_000
const MAX_DIFF_LINES = 3_000

export class PartError extends Error {}

const TONES: Record<string, Tone> = { ok: 'ok', success: 'ok', good: 'ok', done: 'ok', warn: 'warn', warning: 'warn', bad: 'bad', error: 'bad', danger: 'bad', failed: 'bad', info: 'info', note: 'info', now: 'info' }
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
  const name = (part: Bare<Part>, raw: unknown, index: number): Part => {
    const n = (counts.get(part.kind) ?? 0) + 1
    counts.set(part.kind, n)
    const asked = isObject(raw) && typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw.id) ? raw.id : undefined
    let id = asked ?? `${part.kind}-${n}`
    while (ids.has(id)) id = `${id}-${index + 1}`
    ids.add(id)
    // A fold's or a tab's own parts are named after it, in the page's order.
    if (part.kind === 'fold') return { ...part, id, parts: part.parts.map((inner, i) => name(inner, (raw as { parts: unknown[] }).parts[i], i)) }
    if (part.kind === 'tabs') {
      const tabs = (raw as { tabs: unknown[] }).tabs
      return { ...part, id, tabs: part.tabs.map((tab, t) => ({ ...tab, parts: tab.parts.map((inner, i) => name(inner, (tabs[t] as { parts: unknown[] }).parts[i], i)) })) }
    }
    return { ...part, id } as Part
  }
  const total = { n: 0 }
  return list.map((raw, index) => name(readPart(raw, `part ${index + 1}`, 0, total), raw, index))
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

function tone(value: unknown, where: string, names = '"ok", "warn", "bad" or "info"'): Tone | undefined {
  if (value === undefined || value === null) return undefined
  const known = typeof value === 'string' ? TONES[value.toLowerCase()] : undefined
  if (!known) throw new PartError(`${where} must be ${names}; got ${shown(value)}`)
  return known
}

/** A fold's or tabs' parts, read as a page's are; they may hold no fold or tabs of their own. */
function readInner(list: unknown, at: string, depth: number, total: { n: number }, example: string): Part[] {
  if (!Array.isArray(list) || list.length === 0) throw new PartError(`${at}: parts must be a list of parts, e.g. ${example}`)
  return list.map((raw, i) => readPart(raw, `${at}, part ${i + 1}`, depth + 1, total) as Part)
}

function readPart(raw: unknown, where: string, depth = 0, total = { n: 0 }): Bare<Part> {
  if (++total.n > MAX_PARTS) throw new PartError(`a page holds at most ${MAX_PARTS} parts, those in folds and tabs counted.`)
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
    case 'steps':
      return readSteps(raw.steps, at)
    case 'timeline':
      return readTimeline(raw.timeline, at)
    case 'compare':
      return readCompare(raw.compare, at)
    case 'checklist':
      return readChecklist(raw.checklist, at)
    case 'board':
      return readBoard(raw, at)
    case 'code': {
      const example = '{"code": "bun run gate", "lang"?: "sh", "file"?: "scripts/gate.ts"}'
      return { kind: 'code', code: words(raw.code, at, example, MAX_CODE), lang: optionalWords(raw.lang, `${at}: lang`, '"ts"'), file: optionalWords(raw.file, `${at}: file`, '"src/app.ts"') }
    }
    case 'diff':
      return readDiff(raw, at)
    case 'fold':
    case 'tabs': {
      if (depth > 0) throw new PartError(`${at}: a fold or tabs cannot hold another fold or tabs; put its parts in this one.`)
      if (kind === 'fold') {
        const example = '{"fold": "Every run", "parts": [{"table": {...}}], "open"?: false}'
        return { kind: 'fold', fold: words(raw.fold, at, example, 200), parts: readInner(raw.parts, at, depth, total, example), open: raw.open === true }
      }
      const example = '{"tabs": [{"tab": "Dark", "parts": ["…"]}, {"tab": "Light", "parts": ["…"]}]}'
      const tabs = raw.tabs
      if (!Array.isArray(tabs) || tabs.length < 2 || tabs.length > 8) throw new PartError(`${at} must be two to eight of {tab, parts}, e.g. ${example}`)
      return {
        kind: 'tabs',
        tabs: tabs.map((tab, i) => {
          if (!isObject(tab)) throw new PartError(`${at}: tab ${i + 1} must be {tab, parts}, e.g. ${example}; got ${shown(tab)}`)
          return { tab: words(tab.tab, `${at}: tab ${i + 1}'s name`, '"Dark"', 60), parts: readInner(tab.parts, `${at}: tab ${i + 1}`, depth, total, example) }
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
  if (table.sort !== undefined && typeof table.sort !== 'boolean') throw new PartError(`${at}: sort must be true or false; got ${shown(table.sort)}`)
  if (table.filter !== undefined && typeof table.filter !== 'boolean') throw new PartError(`${at}: filter must be true or false; got ${shown(table.filter)}`)
  if (!Array.isArray(columns) || columns.length === 0 || columns.length > 12) throw new PartError(`${at}: columns must be a list of 1 to 12 names, e.g. ${example}`)
  const cols = columns.map((column, i): Column => {
    if (typeof column === 'string' && column.trim()) return { name: column }
    if (isObject(column) && typeof column.name === 'string') return { name: column.name, end: column.end === true, wrap: column.wrap === true, wide: column.wide === true || undefined }
    throw new PartError(`${at}: column ${i + 1} must be a name or {name, end?, wrap?, wide?}, e.g. {"name": "Score", "end": true}; got ${shown(column)}`)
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
    caption: optionalWords(table.caption, `${at}: caption`, '"Sorted by wait"'),
    sort: table.sort === true || undefined,
    filter: table.filter === true || undefined
  }
}

function readChart(chart: unknown, at: string): Bare<Part> {
  const example = '{"chart": {"kind": "bars", "unit": "min", "rows": [["Waiting on reviews", 220], ["Building", 156]]}}'
  if (!isObject(chart)) throw new PartError(`${at} must be {kind: "bars", rows} or {kind: "line" or "columns", x, series}, e.g. ${example}`)
  const kind = chart.kind === undefined ? (chart.x !== undefined ? 'line' : 'bars') : chart.kind
  if (kind === 'line' || kind === 'columns') return readSeriesChart(chart, at, kind)
  if (kind !== 'bars') throw new PartError(`${at}: kind must be "bars", "columns" or "line"; got ${shown(kind)}`)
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

/** At most this many series a line or column chart draws; the rest fold into Other. */
export const MAX_SERIES = 4

function readSeriesChart(chart: Record<string, unknown>, at: string, kind: 'line' | 'columns'): Bare<Part> {
  const example = `{"chart": {"kind": "${kind}", "x": ["Mon", "Tue", "Wed"], "series": {"Claude": [12, 18, 16], "Codex": [4, 7, 14]}, "unit"?: "min"}}`
  const x = chart.x
  if (!Array.isArray(x) || x.length < (kind === 'line' ? 2 : 1) || x.length > 120) throw new PartError(`${at}: x must be a list of ${kind === 'line' ? 2 : 1} to 120 names, e.g. ${example}`)
  const names = x.map((name, i) => words(name, `${at}: x ${i + 1}`, '"Mon"', 40))
  const raw = chart.series
  const entries: [unknown, unknown][] = Array.isArray(raw)
    ? raw.map((s) => (isObject(s) ? [s.name, s.values] : Array.isArray(s) ? [s[0], s.slice(1)] : [undefined, s]))
    : isObject(raw)
      ? Object.entries(raw)
      : []
  if (entries.length === 0) throw new PartError(`${at}: series must name each line's numbers, one a point of x, e.g. ${example}`)
  const series = entries.map(([name, values], i): PlotSeries => {
    const where = `${at}: series ${quiet ? i + 1 : `"${String(name).slice(0, 40)}"`}`
    if (!Array.isArray(values) || values.length !== names.length)
      throw new PartError(`${where} must be ${names.length} numbers, one a point of x; got ${quiet ? kindOf(values) : Array.isArray(values) ? `${values.length}` : shown(values)}`)
    return {
      name: words(name, `${at}: series ${i + 1}'s name`, '"Claude"', 60),
      values: values.map((v, p) => {
        if (v === null && kind === 'line') return null
        if (typeof v !== 'number' || !Number.isFinite(v) || (kind === 'columns' && v < 0))
          throw new PartError(`${where}, point ${p + 1} must be a number${kind === 'columns' ? ' 0 or more' : ' or null'}; got ${shown(v)}`)
        return v
      })
    }
  })
  // A fifth series and on fold into one, so colour stays four hues in a fixed order.
  const kept = series.length > MAX_SERIES ? [...series.slice(0, MAX_SERIES - 1), { name: 'Other', values: names.map((_, p) => series.slice(MAX_SERIES - 1).reduce<number | null>((sum, s) => (s.values[p] === null ? sum : (sum ?? 0) + s.values[p]!), null)) }] : series
  return { kind, x: names, series: kept, unit: optionalWords(chart.unit, `${at}: unit`, '"min"'), caption: optionalWords(chart.caption, `${at}: caption`, '"Threads at work each day."') }
}

/** A row given as a list, or as an object with these keys, read in order. */
function fields(item: unknown, keys: readonly string[]): unknown[] | undefined {
  if (typeof item === 'string') return [item]
  if (Array.isArray(item)) return item
  if (isObject(item)) return keys.map((key) => item[key])
  return undefined
}

function readSteps(list: unknown, at: string): Bare<Part> {
  const example = '{"steps": [["Plan", "One planner"], ["Build", "In its own worktree", "now"], ["Land", null, "done"]]}'
  if (!Array.isArray(list) || list.length < 2 || list.length > 30) throw new PartError(`${at} must be 2 to 30 steps, each [title, detail?, state?], e.g. ${example}`)
  return {
    kind: 'steps',
    steps: list.map((item, i) => {
      const [title, detail, state] = fields(item, ['title', 'detail', 'state']) ?? []
      const where = `${at}: step ${i + 1}`
      return { title: words(title, `${where}'s title`, '"Build"', 200), detail: optionalWords(detail, `${where}'s detail`, '"In its own worktree"'), tone: tone(state, `${where}'s state`, '"done", "now", "warn" or "failed"') }
    })
  }
}

function readTimeline(list: unknown, at: string): Bare<Part> {
  const example = '{"timeline": [["9:02 AM", "Batch started", "Six threads"], ["11:40 AM", "Side column landed", null, "ok"]]}'
  if (!Array.isArray(list) || list.length === 0 || list.length > 200) throw new PartError(`${at} must be a list of [time, title, detail?, tone?], e.g. ${example}`)
  return {
    kind: 'timeline',
    moments: list.map((item, i) => {
      const [time, title, detail, toneOf] = fields(item, ['time', 'title', 'detail', 'tone']) ?? []
      const where = `${at}: moment ${i + 1}`
      if (title === undefined && time !== undefined) throw new PartError(`${where} must be [time, title, detail?, tone?], e.g. ["9:02 AM", "Batch started"]; got ${shown(item)}`)
      return { time: words(time, `${where}'s time`, '"9:02 AM"', 40), title: words(title, `${where}'s title`, '"Batch started"', 300), detail: optionalWords(detail, `${where}'s detail`, '"Six threads"'), tone: tone(toneOf, `${where}'s tone`) }
    })
  }
}

function readSide(side: unknown, where: string): Side {
  const example = '{"facts": [["Median wait", "48 min"]]}, {"pictures": ["/abs/before.png"]}, {"text": "…"} or {"code": "…"}'
  if (typeof side === 'string') return { kind: 'text', text: words(side, where, '"One at a time"') }
  if (!isObject(side)) throw new PartError(`${where} must be one of ${example}; got ${shown(side)}`)
  if (side.pictures !== undefined) {
    const read = readPictures(side, where) as { pictures: readonly Picture[] }
    return { kind: 'pictures', pictures: read.pictures }
  }
  if (side.facts !== undefined) {
    if (!Array.isArray(side.facts) || side.facts.length === 0) throw new PartError(`${where}: facts must be a list of [name, value], e.g. [["Median wait", "48 min"]]`)
    return { kind: 'facts', facts: side.facts.map((fact, i) => readFact(fact, `${where}: fact ${i + 1}`)) }
  }
  if (side.text !== undefined) return { kind: 'text', text: words(side.text, `${where}: text`, '"One at a time"') }
  if (side.code !== undefined) return { kind: 'code', code: words(side.code, `${where}: code`, '"return done / all"', MAX_CODE) }
  throw new PartError(`${where} must be one of ${example}`)
}

function readFact(fact: unknown, where: string): readonly [string, string] {
  if (!Array.isArray(fact) || fact.length !== 2) throw new PartError(`${where} must be [name, value], e.g. ["Waited", "42 min"]; got ${shown(fact)}`)
  return [words(fact[0], `${where}'s name`, '"Waited"', 200), words(fact[1], `${where}'s value`, '"42 min"', 2_000)] as const
}

function readCompare(compare: unknown, at: string): Bare<Part> {
  const example = '{"compare": {"before": {"facts": [["Median wait", "48 min"]]}, "after": {"facts": [["Median wait", "9 min"]]}, "labels"?: ["Before", "After"]}}'
  if (!isObject(compare) || compare.before === undefined || compare.after === undefined) throw new PartError(`${at} must be {before, after}, e.g. ${example}`)
  const labels = compare.labels
  if (labels !== undefined && (!Array.isArray(labels) || labels.length !== 2)) throw new PartError(`${at}: labels must be two names, e.g. ["Before", "After"]; got ${shown(labels)}`)
  return {
    kind: 'compare',
    before: readSide(compare.before, `${at}: before`),
    after: readSide(compare.after, `${at}: after`),
    labels: labels ? [words(labels[0], `${at}: label 1`, '"Before"', 60), words(labels[1], `${at}: label 2`, '"After"', 60)] : ['Before', 'After']
  }
}

function readChecklist(list: unknown, at: string): Bare<Part> {
  const example = '{"checklist": [["Land the side column", true], "Pick a look for Overview"]}'
  if (!Array.isArray(list) || list.length === 0 || list.length > 200) throw new PartError(`${at} must be a list of lines, each words or [words, done], e.g. ${example}`)
  return {
    kind: 'checklist',
    lines: list.map((item, i) => {
      const [text, done] = fields(item, ['text', 'done']) ?? []
      if (done !== undefined && done !== null && typeof done !== 'boolean') throw new PartError(`${at}: line ${i + 1}'s done must be true or false; got ${shown(done)}`)
      return { text: words(text, `${at}: line ${i + 1}`, '"Pick a look for Overview"', 500), done: done === true }
    })
  }
}

function readBoard(raw: Record<string, unknown>, at: string): Bare<Part> {
  const example = '{"board": [{"lane": "Waiting", "items": [["Overview", "Needs a pick"]]}, {"lane": "Landed", "items": ["Side column"]}], "filter"?: true}'
  const board = raw.board
  const lanes = isObject(board) ? board.lanes : board
  const filter = isObject(board) ? board.filter : raw.filter
  if (filter !== undefined && typeof filter !== 'boolean') throw new PartError(`${at}: filter must be true or false; got ${shown(filter)}`)
  if (!Array.isArray(lanes) || lanes.length === 0 || lanes.length > 8) throw new PartError(`${at} must be 1 to 8 lanes of {lane, items}, e.g. ${example}`)
  return {
    kind: 'board',
    filter: filter === true || undefined,
    lanes: lanes.map((lane, l) => {
      const where = `${at}: lane ${l + 1}`
      if (!isObject(lane) || !Array.isArray(lane.items)) throw new PartError(`${where} must be {lane, items}, e.g. {"lane": "Waiting", "items": [["Overview", "Needs a pick"]]}; got ${shown(lane)}`)
      if (lane.items.length > MAX_ROWS) throw new PartError(`${where} has ${lane.items.length} items; at most ${MAX_ROWS}.`)
      return {
        lane: words(lane.lane, `${where}'s name`, '"Waiting"', 60),
        items: lane.items.map((item, i) => {
          const [title, detail] = fields(item, ['title', 'detail']) ?? []
          return { title: words(title, `${where}: item ${i + 1}`, '"Overview"', 300), detail: optionalWords(detail, `${where}: item ${i + 1}'s detail`, '"Needs a pick"') }
        })
      }
    })
  }
}

function readDiff(raw: Record<string, unknown>, at: string): Bare<Part> {
  const example = '{"diff": "--- a/x.ts\\n+++ b/x.ts\\n@@ -1,2 +1,2 @@\\n-old\\n+new\\n same"} or {"diff": {"before": "…", "after": "…", "file"?: "x.ts"}}'
  const diff = raw.diff
  if (typeof diff === 'string') {
    const lines = parseUnified(words(diff, at, example, MAX_CODE))
    if (lines.length > MAX_DIFF_LINES) throw new PartError(`${at} has ${lines.length} lines; at most ${MAX_DIFF_LINES}.`)
    return { kind: 'diff', file: optionalWords(raw.file, `${at}: file`, '"src/app.ts"'), lines }
  }
  if (!isObject(diff) || typeof diff.before !== 'string' || typeof diff.after !== 'string') throw new PartError(`${at} must be a unified diff or {before, after}, e.g. ${example}`)
  const before = diff.before.split('\n')
  const after = diff.after.split('\n')
  if (before.length + after.length > MAX_DIFF_LINES || before.length * after.length > 1_000_000 || diff.before.length + diff.after.length > MAX_CODE) throw new PartError(`${at}: before and after hold at most ${MAX_DIFF_LINES} lines together.`)
  const file = optionalWords(diff.file ?? raw.file, `${at}: file`, '"src/app.ts"')
  const lines = lineDiff(before, after)
  const added = lines.filter((l) => l.kind === '+').length
  const removed = lines.filter((l) => l.kind === '-').length
  return { kind: 'diff', lines: file ? [{ kind: 'file', text: file, added, removed }, ...lines] : lines }
}

/** A unified diff as lines: each file's head with its counts, each hunk's head, and each line with its number. */
export function parseUnified(text: string): DiffLine[] {
  const out: DiffLine[] = []
  let file: { kind: 'file'; text: string; added: number; removed: number } | undefined
  let oldN = 0
  let newN = 0
  for (const line of text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')) {
    if (line.startsWith('diff --git ') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('new file') || line.startsWith('deleted file') || line.startsWith('\\ ')) continue
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).replace(/^b\//, '').replace(/\t.*$/, '')
      file = { kind: 'file', text: name === '/dev/null' ? 'removed file' : name, added: 0, removed: 0 }
      out.push(file)
      continue
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line)
    if (hunk) {
      oldN = Number(hunk[1])
      newN = Number(hunk[2])
      // A second hunk of a file is set off by its head; the first follows the file's own line.
      const last = out.at(-1)
      if (last && last.kind !== 'file' && last.kind !== '@') out.push({ kind: '@', text: hunk[3]!.trim() })
      continue
    }
    const mark = line[0]
    if (mark === '+') {
      out.push({ kind: '+', n: newN++, text: line.slice(1) })
      if (file) file.added++
    } else if (mark === '-') {
      out.push({ kind: '-', n: oldN++, text: line.slice(1) })
      if (file) file.removed++
    } else {
      out.push({ kind: ' ', n: newN++, text: mark === ' ' ? line.slice(1) : line })
      oldN++
    }
  }
  return out
}

/** The lines of a before and an after as a diff: the longest run they share is kept, the rest removed and added. */
export function lineDiff(before: readonly string[], after: readonly string[]): DiffLine[] {
  const n = before.length
  const m = after.length
  // Lengths of the longest shared run from each pair of lines on; small enough for a page's text.
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = before[i] === after[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) out.push({ kind: ' ', n: ++j, text: before[i++]! })
    // On a tie the removed line goes first, as a unified diff writes it.
    else if (j < m && (i === n || lcs[i]![j + 1]! > lcs[i + 1]![j]!)) out.push({ kind: '+', n: ++j, text: after[j - 1]! })
    else out.push({ kind: '-', n: ++i, text: before[i - 1]! })
  }
  return out
}
