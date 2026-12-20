/**
 * Draws a page's parts as markup (round seven, part K, slice 2). Pure: no DOM, no Electron, so the Mac, the box
 * and the tests run it alike. Every word goes through `inline` or `escapeHtml`; nothing a part holds becomes
 * markup. Each part carries `data-part` with its id, the name a note or a later change points at.
 */
import { endLabels, formatNumber, sortKey, span, ticks, withUnit } from './chart'
import { escapeHtml, inline } from './inline'
import { KIT_CSS } from './kit.css'
import { KIT_SCRIPT, KIT_SCRIPT_HASH } from './runtime'
import { KIT, type Cell, type DiffLine, type Part, type Side, type Tone } from './schema'

/** The rule a kit page carries in its head, so it goes wherever the file goes: it reaches nothing. Pictures come
 *  inlined; the host's bootstrap runs before the rule is read, and after it the only script that may run is the
 *  kit's own (runtime.ts), named by its hash. */
export const KIT_PAGE_POLICY = `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src '${KIT_SCRIPT_HASH}'; base-uri 'none'; form-action 'none'`

const attr = escapeHtml
const PICTURE_HEIGHT = { s: 160, m: 240, l: 360 } as const
/** A score value this short keeps three to a row in a narrow frame; a longer one goes two and one. */
const SHORT_SCORE = 4
/** A drawn mark: its own box, round ends, the ink of its text. */
const icon = (box: number, body: string, cls = '') =>
  `<svg viewBox="0 0 ${box} ${box}" fill="none" stroke="currentColor" stroke-width="${box === 24 ? 2 : 1.5}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls ? ` class="${cls}"` : ''}>${body}</svg>`
const SORT = '<path d="M3 7.5 6 4.5l3 3"/>'
const CHEVRON = '<path d="m9 18 6-6-6-6"/>'
const CHECK = '<path d="m5 8.2 2 2 4-4.4"/>'
const BOX = '<rect x="2.5" y="2.5" width="11" height="11" rx="3"/>'
const FILTER = `<label class="k-filter">${icon(24, '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>')}<input type="search" placeholder="Filter" aria-label="Filter" autocomplete="off"></label>`
const NONE = '<p class="k-none" role="status" hidden>Nothing matches.</p>'
const COPY = `<button type="button" class="k-copy" aria-label="Copy">${icon(24, '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>', 'k-copy-idle')}${icon(24, '<path d="M20 6 9 17l-5-5"/>', 'k-copy-done')}</button>`
const STEP_MARKS = { warn: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>', bad: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>' }
const SR = (words: string) => `<span class="k-sr">${words}</span>`
const MARKS: Record<Tone, string> = {
  // Lucide's circle-check, circle-alert and info, drawn in the tone's colour.
  ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  warn: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  bad: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'
}

/** A text part: paragraphs split by a blank line, `- ` lines a list, `## ` a heading. */
function text(source: string, id: string, lead: boolean): string {
  const blocks = source.trim().split(/\n\s*\n/)
  const out: string[] = []
  const flush = (body: string[]) => body.length && out.push(`<div class="k-text${lead && out.length === 0 ? ' k-lead' : ''}" data-part="${attr(id)}">${body.join('')}</div>`)
  let body: string[] = []
  for (const block of blocks) {
    const heading = /^(#{1,3})\s+(.+)$/.exec(block.trim())
    if (heading && !block.trim().includes('\n')) {
      flush(body)
      body = []
      out.push(headingMarkup(heading[2]!, undefined, heading[1]!.length === 3 ? 2 : 1, id))
      continue
    }
    const lines = block.split('\n').map((line) => line.trim())
    if (lines.every((line) => /^[-*]\s+/.test(line))) body.push(`<ul>${lines.map((line) => `<li>${inline(line.replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`)
    else body.push(`<p>${lines.map(inline).join('<br>')}</p>`)
  }
  flush(body)
  return out.join('')
}

function headingMarkup(words: string, detail: string | undefined, level: 1 | 2, id: string): string {
  const tag = level === 1 ? 'h2' : 'h3'
  return `<${tag} class="k-h${level}" data-part="${attr(id)}">${inline(words)}${detail ? `<span class="k-detail">${inline(detail)}</span>` : ''}</${tag}>`
}

function cellText(cell: Cell): string {
  if (cell === null) return ''
  if (typeof cell === 'number') return escapeHtml(formatNumber(cell))
  if (typeof cell === 'string') return inline(cell)
  const words = typeof cell.text === 'number' ? escapeHtml(formatNumber(cell.text)) : inline(cell.text)
  return cell.detail ? `${words}<span class="k-sub">${inline(cell.detail)}</span>` : words
}

const cellTone = (cell: Cell) => (cell && typeof cell === 'object' && cell.tone ? cell.tone : undefined)

function table(part: Extract<Part, { kind: 'table' }>): string {
  // A table stacks into records in a narrow frame when its columns cannot stand side by side there: more than
  // three, or one that holds running text. A row that runs past one line starts every cell on its first line.
  const wraps = part.columns.some((column) => column.wrap)
  const stack = part.columns.filter((column) => !column.wide).length > 3 || wraps
  const long = wraps || [...part.rows, ...(part.total ? [part.total] : [])].some((row) => row.some((cell) => cell !== null && typeof cell === 'object' && cell.detail))
  const classes = (c: number, cell?: Cell) => {
    const column = part.columns[c]!
    const tone = cell === undefined ? undefined : cellTone(cell)
    const list = [column.end && 'k-end', column.wrap && 'k-wrap', column.wide && 'k-wide', tone && `k-${tone}`].filter(Boolean)
    return list.length ? ` class="${list.join(' ')}"` : ''
  }
  // A sortable table keeps each cell's key where its words would sort wrong: a number, a share, a length of time.
  const key = (cell: Cell) => {
    if (!part.sort || cell === null) return ''
    const value = typeof cell === 'object' ? cell.text : cell
    const k = typeof value === 'number' ? value : sortKey(value)
    return k === undefined ? '' : ` data-v="${k}"`
  }
  const row = (cells: readonly Cell[]) =>
    `<tr>${cells.map((cell, c) => `<td${classes(c, cell)}${key(cell)} data-h="${attr(part.columns[c]!.name)}">${cellText(cell)}</td>`).join('')}</tr>`
  const head = (name: string) => (part.sort ? `<button type="button">${escapeHtml(name)}${icon(12, SORT)}</button>` : escapeHtml(name))
  const body =
    `<div class="k-scroll"${part.filter ? '' : ` data-part="${attr(part.id)}"`}><table class="k-table${stack ? ' k-stack' : ''}${long ? ' k-long' : ''}${part.sort ? ' k-sort' : ''}">` +
    `<thead><tr>${part.columns.map((column, c) => `<th scope="col"${classes(c)}>${head(column.name)}</th>`).join('')}</tr></thead>` +
    `<tbody>${part.rows.map(row).join('')}</tbody>` +
    (part.total ? `<tfoot>${row(part.total)}</tfoot>` : '') +
    `</table>${part.caption ? `<p class="k-cap">${inline(part.caption)}</p>` : ''}</div>`
  return part.filter ? `<div class="k-filtered" data-part="${attr(part.id)}">${FILTER}${body}${NONE}</div>` : body
}

function bars(part: Extract<Part, { kind: 'bars' }>): string {
  const totals = part.rows.map((row) => row.values.reduce((sum, v) => sum + v, 0))
  const many = part.series.length > 1
  // `share`: each row is its own split of 100%, for a chart that sets a total beside its parts. Else one scale
  // from 0 to a round top for every row.
  const share = part.share === true
  const scale = share ? [0, 25, 50, 75, 100] : ticks(Math.max(...totals))
  const top = scale.at(-1)!
  const tick = (t: number) => (share ? `${t}%` : withUnit(t, part.unit))
  const toneColour = (tone: Tone) => `var(--${tone === 'ok' ? 'success' : tone === 'warn' ? 'warning' : tone === 'bad' ? 'destructive' : 'info'})`
  // One series: its bars are neutral, and a toned row's bar takes the tone. More than one: a segment is its
  // series' colour (the series' own tone when it has one, so "Failed" is never green), which keeps the split and
  // the legend true; a row's tone then marks its name.
  const colour = (i: number, rowTone?: Tone) => {
    if (!many) return rowTone ? toneColour(rowTone) : 'var(--chart-neutral)'
    const tone = part.series[i]!.tone
    return tone ? toneColour(tone) : `var(--chart-${i + 1})`
  }
  const legend = many ? `<ul class="k-legend">${part.series.map((one, i) => `<li><i style="--c:${colour(i)}"></i>${escapeHtml(one.name)}</li>`).join('')}</ul>` : ''
  const rows = part.rows
    .map((row, r) => {
      const label = `${row.name}: ${many ? row.values.map((v, i) => `${part.series[i]!.name} ${withUnit(v, part.unit)}`).join(', ') : withUnit(row.values[0]!, part.unit)}`
      const segments = row.values.map((v, i) => (v > 0 ? `<i style="--f:${v};--c:${colour(i, row.tone)}"></i>` : '')).join('')
      const named = many && row.tone ? ` k-${row.tone}` : ''
      const width = share ? (totals[r]! > 0 ? 100 : 0) : (totals[r]! / top) * 100
      return (
        `<span class="k-bar-name${named}" style="grid-row:${r + 1}" title="${attr(row.name)}">${escapeHtml(row.name)}</span>` +
        `<span class="k-bar-plot" style="grid-row:${r + 1}"><span class="k-bar" role="img" aria-label="${attr(label)}" title="${attr(label)}" style="--w:${width.toFixed(2)}%">${segments}</span></span>` +
        `<span class="k-bar-val" style="grid-row:${r + 1}" aria-hidden="true">${escapeHtml(withUnit(totals[r]!, part.unit))}</span>`
      )
    })
    .join('')
  const grid = `<span class="k-grid" aria-hidden="true" style="--end:${part.rows.length + 1}">${scale.map((t) => `<i style="--x:${((t / top) * 100).toFixed(2)}%"></i>`).join('')}</span>`
  const axis = `<span class="k-axis" aria-hidden="true" style="grid-row:${part.rows.length + 1}">${scale.map((t) => `<span style="--x:${((t / top) * 100).toFixed(2)}%">${escapeHtml(tick(t))}</span>`).join('')}</span>`
  return (
    `<figure class="k-chart" data-part="${attr(part.id)}">${legend}<div class="k-bars${share ? ' k-share' : ''}">${grid}${rows}${axis}</div>` +
    `${part.caption ? `<figcaption class="k-cap">${inline(part.caption)}</figcaption>` : ''}</figure>`
  )
}

function pictures(part: Extract<Part, { kind: 'pictures' }>): string {
  const one = part.pictures.length === 1
  const items = part.pictures
    .map((picture, i) => {
      const caption = one ? (picture.caption ? inline(picture.caption) : '') : `<b>${i + 1}</b>${picture.caption ? `<span>${inline(picture.caption)}</span>` : ''}`
      return `<li><figure data-item="${i + 1}"><img src="${attr(picture.src)}" alt="${attr(picture.caption ?? '')}">${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure></li>`
    })
    .join('')
  return `<ul class="k-pics${one ? ' k-one' : ''}" data-part="${attr(part.id)}" style="--h:${PICTURE_HEIGHT[part.size]}px">${items}</ul>`
}


/** Steps in order: five or fewer as a row of regions with a chevron between; more as a numbered list down the page. */
function steps(part: Extract<Part, { kind: 'steps' }>): string {
  const STATE: Record<Tone, string> = { ok: 'Done', warn: 'Needs attention', bad: 'Failed', info: 'Now' }
  const items = part.steps
    .map((step, i) => {
      // Done is a check; a step that needs him or failed is the callout's mark, so its state is never colour alone.
      const n = step.tone === 'ok' ? icon(12, '<path d="M2.5 6.5 5 9l4.5-5.5"/>') : step.tone === 'warn' || step.tone === 'bad' ? icon(24, STEP_MARKS[step.tone]) : `${i + 1}`
      return (
        `<li data-item="${i + 1}"><span class="k-n${step.tone ? ` k-${step.tone}` : ''}">${n}</span>` +
        `<span class="k-t">${step.tone ? SR(`${STATE[step.tone]}: `) : ''}${inline(step.title)}</span>${step.detail ? `<span class="k-d">${inline(step.detail)}</span>` : ''}</li>`
      )
    })
    .join('')
  return `<ol class="k-steps${part.steps.length > 5 ? ' k-down' : ''}" data-part="${attr(part.id)}">${items}</ol>`
}

function timeline(part: Extract<Part, { kind: 'timeline' }>): string {
  return (
    `<ol class="k-time" data-part="${attr(part.id)}">` +
    part.moments
      .map(
        (m, i) =>
          `<li data-item="${i + 1}"><span class="k-when">${inline(m.time)}</span><span class="k-dot${m.tone ? ` k-${m.tone}` : ''}" aria-hidden="true"></span>` +
          `<span class="k-what"><span class="k-t">${inline(m.title)}</span>${m.detail ? `<span class="k-d">${inline(m.detail)}</span>` : ''}</span></li>`
      )
      .join('') +
    '</ol>'
  )
}

function facts(list: readonly (readonly [string, string])[], id?: string): string {
  return `<dl class="k-facts"${id ? ` data-part="${attr(id)}"` : ''}>${list.map(([name, value]) => `<dt>${inline(name)}</dt><dd>${inline(value)}</dd>`).join('')}</dl>`
}

function side(s: Side, id: string): string {
  switch (s.kind) {
    case 'facts':
      return facts(s.facts)
    case 'text':
      return text(s.text, id, false).replace(/ data-part="[^"]*"/g, '')
    case 'code':
      return `<pre class="k-code">${escapeHtml(s.code)}</pre>`
    case 'pictures':
      return pictures({ kind: 'pictures', id, size: 'm', pictures: s.pictures }).replace(/ data-part="[^"]*"/, '')
  }
}

/** A before and an after: two columns with a hairline between, or, for one picture each, one picture with a line to
 *  drag across it. */
function compare(part: Extract<Part, { kind: 'compare' }>): string {
  const [first, second] = part.labels
  const { before, after } = part
  if (before.kind === 'pictures' && after.kind === 'pictures' && before.pictures.length === 1 && after.pictures.length === 1) {
    const b = before.pictures[0]!
    const a = after.pictures[0]!
    return (
      `<figure class="k-slide" data-part="${attr(part.id)}"><div class="k-stage" style="--at:50%">` +
      `<img src="${attr(b.src)}" alt="${attr(`${first}${b.caption ? `: ${b.caption}` : ''}`)}">` +
      `<img class="k-after" src="${attr(a.src)}" alt="${attr(`${second}${a.caption ? `: ${a.caption}` : ''}`)}">` +
      `<span class="k-handle" aria-hidden="true">${icon(24, '<path d="m9 7-5 5 5 5"/><path d="m15 7 5 5-5 5"/>')}</span>` +
      `<input type="range" min="0" max="100" value="50" aria-label="${attr(`${first} and ${second}`)}"></div>` +
      `<figcaption><span>${escapeHtml(first)}</span><span>${escapeHtml(second)}</span></figcaption></figure>`
    )
  }
  return (
    `<div class="k-pair" data-part="${attr(part.id)}">` +
    `<div><h3 class="k-label">${escapeHtml(first)}</h3>${side(before, part.id)}</div>` +
    `<div><h3 class="k-label">${escapeHtml(second)}</h3>${side(after, part.id)}</div></div>`
  )
}

function checklist(part: Extract<Part, { kind: 'checklist' }>): string {
  return (
    `<ul class="k-check" data-part="${attr(part.id)}">` +
    part.lines.map((line, i) => `<li data-item="${i + 1}"${line.done ? ' class="k-done"' : ''}>${icon(16, line.done ? BOX + CHECK : BOX)}<span>${line.done ? SR('Done: ') : ''}${inline(line.text)}</span></li>`).join('') +
    '</ul>'
  )
}

function board(part: Extract<Part, { kind: 'board' }>): string {
  const lanes = part.lanes
    .map(
      (lane) =>
        `<section><h3 class="k-label">${escapeHtml(lane.lane)}<span class="k-count">${lane.items.length}</span></h3><ul>` +
        lane.items.map((item, i) => `<li data-item="${i + 1}"><span class="k-t">${inline(item.title)}</span>${item.detail ? `<span class="k-d">${inline(item.detail)}</span>` : ''}</li>`).join('') +
        '</ul></section>'
    )
    .join('')
  const body = `<div class="k-board"${part.filter ? '' : ` data-part="${attr(part.id)}"`}>${lanes}</div>`
  return part.filter ? `<div class="k-filtered" data-part="${attr(part.id)}">${FILTER}${body}${NONE}</div>` : body
}

function fileHead(name: string, counts?: { added: number; removed: number }): string {
  return `<div class="k-file"><span class="k-path">${escapeHtml(name)}</span>${counts ? `<span class="k-counts"><span class="k-ok">+${counts.added}</span><span class="k-bad">−${counts.removed}</span></span>` : ''}</div>`
}

function code(part: Extract<Part, { kind: 'code' }>): string {
  return `<div class="k-box k-codebox" data-part="${attr(part.id)}">${part.file ? fileHead(part.file) : ''}<pre class="k-code"${part.lang ? ` data-lang="${attr(part.lang)}"` : ''}>${escapeHtml(part.code)}</pre>${COPY}</div>`
}

/** A diff as the transcript draws one: a box a file, its counts on its head, a number column, a mark column. */
function diff(part: Extract<Part, { kind: 'diff' }>): string {
  const files: { head?: Extract<DiffLine, { kind: 'file' }>; lines: DiffLine[] }[] = []
  for (const line of part.lines) {
    if (line.kind === 'file') files.push({ head: line, lines: [] })
    else (files.at(-1) ?? files[files.push({ lines: [] }) - 1]!).lines.push(line)
  }
  const row = (line: DiffLine) => {
    if (line.kind === 'file') return ''
    if (line.kind === '@') return `<div class="k-hunk"><span></span><span></span><span>${escapeHtml(line.text)}</span></div>`
    const cls = line.kind === '+' ? ' class="k-add"' : line.kind === '-' ? ' class="k-del"' : ''
    const mark = line.kind === '+' ? '+' : line.kind === '-' ? '−' : ''
    return `<div${cls}><span>${line.n ?? ''}</span><span>${mark}</span><span>${escapeHtml(line.text)}</span></div>`
  }
  const boxes = files.map((file) => `<div class="k-box">${file.head ? fileHead(part.file && files.length === 1 ? part.file : file.head.text, file.head) : part.file ? fileHead(part.file) : ''}<div class="k-diff">${file.lines.map(row).join('')}</div></div>`)
  return boxes.length === 1 ? boxes[0]!.replace('<div class="k-box">', `<div class="k-box" data-part="${attr(part.id)}">`) : `<div class="k-diffs" data-part="${attr(part.id)}">${boxes.join('')}</div>`
}

function fold(part: Extract<Part, { kind: 'fold' }>): string {
  return `<details class="k-fold" data-part="${attr(part.id)}"${part.open ? ' open' : ''}><summary>${icon(24, CHEVRON)}${inline(part.fold)}</summary><div class="k-body">${part.parts.map((inner) => partMarkup(inner, 1)).join('')}</div></details>`
}

/** Tabs that keep one panel open: the app's line of tabs. Without the script the first panel shows. */
function tabs(part: Extract<Part, { kind: 'tabs' }>): string {
  const id = attr(part.id)
  const list = part.tabs
    .map((tab, i) => `<button type="button" role="tab" id="${id}-t${i}" aria-controls="${id}-p${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${escapeHtml(tab.tab)}</button>`)
    .join('')
  const panels = part.tabs
    .map((tab, i) => `<div class="k-panel" role="tabpanel" id="${id}-p${i}" aria-labelledby="${id}-t${i}" tabindex="0"${i === 0 ? '' : ' hidden'}>${tab.parts.map((inner) => partMarkup(inner, 1)).join('')}</div>`)
    .join('')
  return `<div class="k-tabs" data-part="${id}"><div class="k-tablist" role="tablist">${list}</div>${panels}</div>`
}

const pct = (n: number) => `${Number(n.toFixed(2))}%`

/** A line or column chart: a y scale of three hairlines, x names under the plot (every other one when they would
 *  touch), a hover band at each point with its figures, the figures again as a table for a screen reader. Lines end
 *  in their name and last figure when the ends sit apart; else a legend names them. Columns carry their figure on
 *  the cap while there is room. */
function seriesChart(part: Extract<Part, { kind: 'line' | 'columns' }>): string {
  const n = part.x.length
  const line = part.kind === 'line'
  const many = part.series.length > 1
  const totals = part.x.map((_, p) => part.series.reduce((sum, s) => sum + (s.values[p] ?? 0), 0))
  const all = part.series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const scale = span(line ? Math.min(...all) : 0, Math.max(...(line ? all : totals)))
  const lo = scale[0]!
  const hi = scale.at(-1)!
  const y = (v: number) => ((hi - v) / (hi - lo || 1)) * 100
  const xAt = (p: number) => (line ? (n === 1 ? 50 : (p / (n - 1)) * 100) : ((p + 0.5) / n) * 100)
  const colour = (i: number) => `var(--chart-${i + 1})`
  const unit = (v: number) => withUnit(v, part.unit)
  const figures = (p: number) => `${part.x[p]}: ${many ? part.series.map((s) => `${s.name} ${s.values[p] === null ? 'none' : unit(s.values[p]!)}`).join(', ') : unit(part.series[0]!.values[p] ?? 0)}`
  // Ends of lines, labelled where they sit apart: 16px of 160 between labels, no label more than 10px off its line.
  const lasts = part.series.map((s) => {
    const p = s.values.findLastIndex((v) => v !== null)
    return { p, v: s.values[p]! }
  })
  const ends = line ? endLabels(lasts.map((l) => y(l.v) / 100), 0.1, 0.0625) : undefined
  // More than one series always has a legend: where the lines are named at their ends it shows only in a narrow
  // frame, where the end names give way and the ends keep their dot and figure.
  const legend = many ? `<ul class="k-legend${ends ? ' k-narrow' : ''}">${part.series.map((s, i) => `<li><i style="--c:${colour(i)}"></i>${escapeHtml(s.name)}</li>`).join('')}</ul>` : ''
  const grid = scale.map((t) => `<i style="--y:${pct(y(t))}"></i>`).join('')
  const yAxis = `<div class="k-y" aria-hidden="true">${scale.map((t) => `<span style="--y:${pct(y(t))}">${escapeHtml(unit(t))}</span>`).join('')}</div>`
  const wide = Math.ceil(n / 12)
  const narrow = Math.ceil(n / 4)
  const xAxis =
    `<div class="k-x${line ? ' k-x-line' : ' k-x-cols'}" aria-hidden="true">` +
    // A column's name has the room of the columns it stands for (its own, and those whose names are thinned out),
    // inside the plot and cut with an ellipsis, so none runs out of the frame.
    part.x
      .map((name, p) => {
        // Its box starts at its own column and runs over the ones it stands for; one column's name is centred on it.
        const room = (step: number) => Math.min(step, n - p)
        const box = line ? '' : `;--l:${pct((p * 100) / n)};--ww:${pct((room(wide) * 100) / n)};--wn:${pct((room(narrow) * 100) / n)};--aw:${room(wide) > 1 ? 'start' : 'center'};--an:${room(narrow) > 1 ? 'start' : 'center'}`
        return `<span${p % wide ? ' class="k-xh"' : p % narrow ? ' class="k-xn"' : ''} style="--x:${pct(xAt(p))}${box}">${escapeHtml(name)}</span>`
      })
      .join('') +
    '</div>'
  let plot: string
  if (line) {
    const band = 100 / Math.max(1, n - 1)
    const bands = part.x.map((_, p) => `<rect x="${Number(Math.max(0, xAt(p) - band / 2).toFixed(3))}" y="0" width="${Number((Math.min(100, xAt(p) + band / 2) - Math.max(0, xAt(p) - band / 2)).toFixed(3))}" height="100"><title>${escapeHtml(figures(p))}</title></rect>`).join('')
    // A null breaks a line in two.
    const lines = part.series
      .map((s, i) => {
        const runs: string[][] = [[]]
        s.values.forEach((v, p) => (v === null ? runs.push([]) : runs.at(-1)!.push(`${Number(xAt(p).toFixed(3))},${Number(y(v).toFixed(3))}`)))
        return runs.filter((r) => r.length > 1).map((r) => `<polyline points="${r.join(' ')}" style="stroke:${colour(i)}"/>`).join('')
      })
      .join('')
    plot = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g class="k-bands">${bands}</g>${lines}</svg>`
  } else {
    const label = n <= 12
    plot =
      `<div class="k-cols${n > 6 ? ' k-cols-many' : ''}">` +
      part.x
        .map((_, p) => {
          const segments = part.series.map((s, i) => (s.values[p]! > 0 ? `<i style="--f:${s.values[p]};--c:${many ? colour(i) : 'var(--chart-1)'}"></i>` : '')).join('')
          return `<span class="k-col" title="${attr(figures(p))}"><span class="k-colbar" style="--h:${pct(100 - y(totals[p]!))}">${label ? `<b>${escapeHtml(formatNumber(totals[p]!))}</b>` : ''}${segments}</span></span>`
        })
        .join('') +
      '</div>'
  }
  const endMarkup = ends
    ? `<div class="k-ends" aria-hidden="true">${part.series.map((s, i) => `<span style="--y:${pct(ends[i]! * 100)}">${many ? `<i style="--c:${colour(i)}"></i><span>${escapeHtml(s.name)}</span>` : ''}<b>${escapeHtml(unit(lasts[i]!.v))}</b></span>`).join('')}</div>`
    : ''
  const table =
    `<table class="k-sr"><thead><tr><th></th>${part.series.map((s) => `<th>${escapeHtml(s.name)}</th>`).join('')}</tr></thead><tbody>` +
    part.x.map((name, p) => `<tr><th>${escapeHtml(name)}</th>${part.series.map((s) => `<td>${s.values[p] === null ? '' : escapeHtml(unit(s.values[p]!))}</td>`).join('')}</tr>`).join('') +
    '</tbody></table>'
  return (
    `<figure class="k-chart" data-part="${attr(part.id)}">${legend}<div class="k-xy${ends ? ' k-xy-ends' : ''}">${yAxis}<div class="k-plot">${grid}${plot}</div>${endMarkup}${xAxis}</div>${table}` +
    `${part.caption ? `<figcaption class="k-cap">${inline(part.caption)}</figcaption>` : ''}</figure>`
  )
}

function partMarkup(part: Part, index: number): string {
  switch (part.kind) {
    case 'text':
      return text(part.text, part.id, index === 0)
    case 'heading':
      return headingMarkup(part.heading, part.detail, part.level, part.id)
    case 'table':
      return table(part)
    case 'facts':
      return facts(part.facts, part.id)
    case 'scores':
      return (
        `<dl class="k-scores" data-part="${attr(part.id)}" data-n="${part.scores.length}"${part.scores.length === 3 && part.scores.every((score) => score.value.length <= SHORT_SCORE) ? ' data-short' : ''}>` +
        part.scores
          .map((s) => `<div><dd class="k-score${s.tone ? ` k-${s.tone}` : ''}">${escapeHtml(s.value)}</dd><dt>${inline(s.label)}</dt>${s.note ? `<dd class="k-note">${inline(s.note)}</dd>` : ''}</div>`)
          .join('') +
        '</dl>'
      )
    case 'callout':
      return (
        `<div class="k-callout k-${part.tone}" role="note" data-part="${attr(part.id)}">` +
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="k-${part.tone}">${MARKS[part.tone]}</svg>` +
        `<div class="k-callout-title">${inline(part.callout)}</div>${part.text ? `<div class="k-callout-text">${inline(part.text)}</div>` : ''}</div>`
      )
    case 'bars':
      return bars(part)
    case 'pictures':
      return pictures(part)
    case 'line':
    case 'columns':
      return seriesChart(part)
    case 'steps':
      return steps(part)
    case 'timeline':
      return timeline(part)
    case 'compare':
      return compare(part)
    case 'checklist':
      return checklist(part)
    case 'board':
      return board(part)
    case 'code':
      return code(part)
    case 'diff':
      return diff(part)
    case 'fold':
      return fold(part)
    case 'tabs':
      return tabs(part)
  }
}

/** The page's body: its parts in one column. */
export function renderParts(parts: readonly Part[]): string {
  return `<main class="k-page">${parts.map(partMarkup).join('')}</main>`
}

/** A kit page as one self-contained document: its rule, its title, the kit's styles and its parts. The host
 *  adds the bootstrap ahead of all of it and inlines its pictures. */
export function renderKitDocument(parts: readonly Part[], title: string): string {
  return (
    `<!doctype html><html lang="en" data-kit="${KIT}"><head>` +
    `<meta http-equiv="Content-Security-Policy" content="${KIT_PAGE_POLICY}">` +
    `<title>${escapeHtml(title)}</title><style id="tc-kit">${KIT_CSS}</style></head>` +
    `<body>${renderParts(parts)}<script>${KIT_SCRIPT}</script></body></html>`
  )
}
