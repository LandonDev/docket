/**
 * What a thread is told about pages, kept out of the tool descriptions (they load in every thread's first
 * request) and handed over when a thread needs it: once per thread with the first page it writes by hand,
 * and from `page_guide`.
 */

/** The rules for a free page (one written as HTML), about 1 KB. */
export const FREE_PAGE_GUIDE = [
  'A free page sits in a reply: 768px wide at most, 320px at least, on the thread\'s own background.',
  'Write bare tags: the host styles h1 to h3, p, ul, ol, table, pre, code, dl, details, figure, blockquote and hr in Docket\'s look. Add CSS only for what they lack.',
  'Sizes: 12, 13, 14, 15 and 16px only, as var(--text-xs) var(--text-sm) var(--text-base) var(--text-lead) var(--text-title), each with its var(--leading-…); two sizes in one block.',
  'Space: steps of 4px; 16px between blocks, 24px above a heading.',
  'Colour: only the variables (--foreground, --muted-foreground, --faint-foreground, --card, --muted, --border, --accent, --link, --success, --warning, --destructive, --info, --chart-1 to --chart-4, --chart-neutral); no hex, no font of your own (var(--font-sans), var(--font-mono)), no background on html or body.',
  'Corners: var(--radius), or var(--radius-xl) for a box that stands alone. No box inside a box, no shadow, no gradient, no glow, no colour bar down a side.',
  'Say each fact once. Nothing wider than the frame: wrap it or let it scroll inside its own block. A chart gets a fixed height in px, never 100vh.',
  'Local pictures written as absolute paths are inlined.',
  '<html data-kit="off"> turns the tag styles off for a mock of a screen.'
].join(' ')

/** Each part's line: what it takes, with an example a thread can copy. */
export const PART_GUIDES: Readonly<Record<string, string>> = {
  text: 'text: a string. **bold**, *italic*, `code`, [a link](https://…). A blank line starts a paragraph, "- " a list, "## " a section heading. A page that opens with text opens with its finding.',
  heading: 'heading: {"heading": "Each build", "detail"?: "Sorted by wait", "level"?: 1 or 2}',
  pictures: 'pictures: {"pictures": [["/abs/shot-1.png", "At rest"], ["/abs/shot-2.png", "Open"]], "size"?: "s"|"m"|"l"}: one row at one height that scrolls, numbered; one picture takes the column.',
  table: 'table: {"table": {"columns": ["Build", {"name": "Score", "end": true}, {"name": "Notes", "wrap": true}], "rows": [["Side column", 9.5, "…"]], "total"?: [...], "caption"?: "…"}}. A cell is words, a number, null or {"text", "tone"?, "detail"?}. Over three columns it stacks into records when narrow.',
  facts: 'facts: {"facts": [["Waited", "42 min"], ["Rounds", "2"]]}',
  scores: 'scores: {"scores": [{"value": "4 of 6", "label": "Landed", "note"?: "…"}, {"value": "1", "label": "Needs you", "tone"?: "warn"}]}: two to four numbers that carry the page.',
  callout: 'callout: {"callout": "The one sentence not to miss", "text"?: "…", "tone": "warn"|"info"|"bad"|"ok"}: warn for a call that is his.',
  chart: 'chart: {"chart": {"kind": "bars", "rows": [["Building", 156], ["Waiting on him", 84, "warn"]], "unit"?: "min", "caption"?: "…"}}. "series": ["Solved", {"name": "Failed", "tone": "bad"}] stacks a number per series in each row; a series that means good, his or bad takes a tone. "share": true: each row as its split of 100%.'
}

/** The part list, about 1.6 KB: what `page_guide` answers with nothing asked. */
export const PARTS_GUIDE = [
  'A page is a list of parts in one column, drawn by the host in Docket\'s look, light and dark, 320 to 768px wide. A part is an object with one key, its kind; a bare string is text. Add "id" to name a part.',
  ...Object.values(PART_GUIDES).map((line) => `- ${line}`),
  'Tones: ok, warn, bad, info. Say each fact once; colour only where it means something. A wrong part is refused with its shape.',
  'Later kits add steps, timeline, compare, checklist, board, code, diff, fold, tabs and line charts; until then draw them as a table or text, or write the page as html (page_guide with free: true).'
].join('\n')

/** What `page_guide` answers. */
export function pageGuide(input: { part?: string; free?: boolean }): string {
  if (input.free) return FREE_PAGE_GUIDE
  if (input.part) return PART_GUIDES[input.part] ?? `No part "${input.part}". ${PARTS_GUIDE}`
  return PARTS_GUIDE
}
