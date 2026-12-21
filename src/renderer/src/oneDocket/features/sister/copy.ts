import type { AnswerBlock } from './answer'
import { cellWords, type PageCell, type SisterPage, type SisterPagePart } from './page'

/**
 * What a copy of her answer takes (docs/agents/sister.md "Select, copy and the menu"): her words as the markdown she
 * wrote, as a thread's message copies (surfaces/transcript/TranscriptBlock.tsx), and a page of hers as the markdown
 * that says the same, since its JSON is how she drew it and not what he read. Her ```tell fence is no part of it:
 * `answerParts` keeps that off the page, and a copy takes what the page shows. A page still on its way is left out.
 */
export function answerCopy(blocks: readonly AnswerBlock[]): string {
  return blocks
    .map((b) => (b.kind === 'words' ? b.text : b.kind === 'page' ? pageMarkdown(b.page) : ''))
    .filter(Boolean)
    .join('\n\n')
}

/** One table cell: a bar would end it and a line break would end the row. */
const inCell = (c: PageCell | undefined): string => cellWords(c).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')

const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`

function partMarkdown(part: SisterPagePart): string {
  if (typeof part === 'string') return part
  if ('heading' in part) return part.detail ? `### ${part.heading}\n\n${part.detail}` : `### ${part.heading}`
  if ('table' in part) {
    const { columns, rows } = part.table
    return [row(columns.map(inCell)), row(columns.map(() => '---')), ...rows.map((r) => row(columns.map((_, c) => inCell(r[c]))))].join('\n')
  }
  if ('facts' in part) return part.facts.map(([name, value]) => `- ${name}: ${cellWords(value)}`).join('\n')
  if ('scores' in part) return part.scores.map((s) => `- ${s.label}: ${cellWords(s.value)}${s.note ? ` (${s.note})` : ''}`).join('\n')
  if ('bars' in part) return part.bars.map(([name, n]) => `- ${name}: ${n.toLocaleString()}${part.unit ? ` ${part.unit}` : ''}`).join('\n')
  return part.timeline.map(([time, title, detail]) => `- ${time}: ${title}${detail ? ` (${detail})` : ''}`).join('\n')
}

/** Her page as markdown: its title a heading, then each part in the form a reader would have typed it. */
export function pageMarkdown(page: SisterPage): string {
  return [`## ${page.title}`, ...page.parts.map(partMarkdown)].join('\n\n')
}
