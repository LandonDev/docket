/**
 * Draws a page's parts as markup (round seven, part K, slice 2). Pure: no DOM, no Electron, so the Mac, the box
 * and the tests run it alike. Every word goes through `inline` or `escapeHtml`; nothing a part holds becomes
 * markup. Each part carries `data-part` with its id, the name a note or a later change points at.
 */
import { formatNumber, ticks, withUnit } from './chart'
import { escapeHtml, inline } from './inline'
import { KIT_CSS } from './kit.css'
import { KIT, type Cell, type Part, type Tone } from './schema'

/** The rule a kit page carries in its head, so it goes wherever the file goes: it reaches nothing. Pictures come
 *  inlined; the page's only script (the host's bootstrap) runs before the rule is read. */
export const KIT_PAGE_POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'; base-uri 'none'; form-action 'none'"

const attr = escapeHtml
const PICTURE_HEIGHT = { s: 160, m: 240, l: 360 } as const
/** A score value this short keeps three to a row in a narrow frame; a longer one goes two and one. */
const SHORT_SCORE = 4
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
  const stack = part.columns.length > 3 || wraps
  const long = wraps || [...part.rows, ...(part.total ? [part.total] : [])].some((row) => row.some((cell) => cell !== null && typeof cell === 'object' && cell.detail))
  const classes = (c: number, cell?: Cell) => {
    const column = part.columns[c]!
    const tone = cell === undefined ? undefined : cellTone(cell)
    const list = [column.end && 'k-end', column.wrap && 'k-wrap', tone && `k-${tone}`].filter(Boolean)
    return list.length ? ` class="${list.join(' ')}"` : ''
  }
  const row = (cells: readonly Cell[]) =>
    `<tr>${cells.map((cell, c) => `<td${classes(c, cell)} data-h="${attr(part.columns[c]!.name)}">${cellText(cell)}</td>`).join('')}</tr>`
  return (
    `<div class="k-scroll" data-part="${attr(part.id)}"><table class="k-table${stack ? ' k-stack' : ''}${long ? ' k-long' : ''}">` +
    `<thead><tr>${part.columns.map((column, c) => `<th scope="col"${classes(c)}>${escapeHtml(column.name)}</th>`).join('')}</tr></thead>` +
    `<tbody>${part.rows.map(row).join('')}</tbody>` +
    (part.total ? `<tfoot>${row(part.total)}</tfoot>` : '') +
    `</table>${part.caption ? `<p class="k-cap">${inline(part.caption)}</p>` : ''}</div>`
  )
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

function partMarkup(part: Part, index: number): string {
  switch (part.kind) {
    case 'text':
      return text(part.text, part.id, index === 0)
    case 'heading':
      return headingMarkup(part.heading, part.detail, part.level, part.id)
    case 'table':
      return table(part)
    case 'facts':
      return `<dl class="k-facts" data-part="${attr(part.id)}">${part.facts.map(([name, value]) => `<dt>${inline(name)}</dt><dd>${inline(value)}</dd>`).join('')}</dl>`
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
    `<body>${renderParts(parts)}</body></html>`
  )
}
