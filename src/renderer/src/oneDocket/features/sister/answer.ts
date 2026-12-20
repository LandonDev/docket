import { parsePage, type SisterPage } from './page'

/**
 * Her answer read for the living page (docs/agents/sister.md "Her answers"): her markdown in blocks, so a ```page
 * fence draws as a page of the app's parts and a ```tell fence (the words she would have him send the master) leaves
 * the page and waits for Tell the master. Every other fence, a table, a list and prose stay markdown.
 */
export type AnswerBlock =
  | { kind: 'words'; text: string }
  | { kind: 'page'; page: SisterPage }
  /** A page still streaming in: its data is not whole yet. */
  | { kind: 'drawing' }

export type AnswerParts = { blocks: AnswerBlock[]; tell: string | null }

const OPEN = /^```(page|tell)\s*$/
const FENCE = /^(```|~~~)/

/** `ended`: her answer is done, stopped or failed, so a page fence still open is no page coming but words cut short. */
export function answerParts(text: string, ended = false): AnswerParts {
  const blocks: AnswerBlock[] = []
  let tell: string | null = null
  let words: string[] = []
  const flush = () => {
    const joined = words.join('\n').trim()
    if (joined) blocks.push({ kind: 'words', text: joined })
    words = []
  }
  const lines = text.split('\n')
  let i = 0
  let inCode: string | null = null
  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (inCode) {
      words.push(line)
      if (trimmed.startsWith(inCode) && trimmed.replace(/[`~]/g, '') === '') inCode = null
      i++
      continue
    }
    const open = OPEN.exec(trimmed)
    if (!open) {
      const fence = FENCE.exec(trimmed)
      if (fence) inCode = fence[1]!
      words.push(line)
      i++
      continue
    }
    flush()
    const body: string[] = []
    i++
    let closed = false
    while (i < lines.length) {
      if (lines[i]!.trim() === '```') {
        closed = true
        i++
        break
      }
      body.push(lines[i]!)
      i++
    }
    const raw = body.join('\n').trim()
    if (open[1] === 'tell') {
      if (closed && raw) tell = raw.replace(/\s+/g, ' ').slice(0, 600)
      continue
    }
    if (!closed) {
      // While she writes, the page is on its way; once she has ended, what she left is shown as code.
      blocks.push(ended ? { kind: 'words', text: `\`\`\`json\n${raw}\n\`\`\`` } : { kind: 'drawing' })
      continue
    }
    const page = parsePage(raw)
    // Data that is no page she may draw is shown as what it is: code, never run, never a link.
    blocks.push(page ? { kind: 'page', page } : { kind: 'words', text: `\`\`\`json\n${raw}\n\`\`\`` })
  }
  flush()
  return { blocks, tell }
}

/** Markdown's marks off one line of her words: what a folded row, the list of questions and a quote read. */
function plain(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^>\s?/, '')
    .replace(/\*\*|__|`/g, '')
    .trim()
}

/** Cut at a sentence's end within `max`, else at a word, with an ellipsis. */
export function cutWords(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, max)
  const sentence = head.search(/[.!?](?=\s)[^.!?]*$/)
  if (sentence > max * 0.4) return head.slice(0, sentence + 1)
  const space = head.lastIndexOf(' ')
  return `${(space > max * 0.4 ? head.slice(0, space) : head).replace(/[,;:\s]+$/, '')}…`
}

/** Her answer in one line: the first sentence of her words (her prompt asks her to lead with the answer), else a page's title. */
export function leadOf(answer: string, max = 160): string {
  const { blocks } = answerParts(answer)
  for (const b of blocks) {
    if (b.kind === 'page') return b.page.title
    if (b.kind !== 'words') continue
    const first = b.text.split('\n').map(plain).find((l) => l && !l.startsWith('|') && !/^[-=:|\s]+$/.test(l) && !l.startsWith('```'))
    if (!first) continue
    const end = first.search(/[.!?](\s|$)/)
    return cutWords(end > 0 ? first.slice(0, end + 1) : first, max)
  }
  return ''
}

/** The first paragraph of her words, for a quote: a table or list keeps its lines; long prose is cut at a sentence. */
export function leadParagraph(answer: string, max = 400): string {
  const { blocks } = answerParts(answer)
  for (const b of blocks) {
    if (b.kind === 'page') return b.page.title
    if (b.kind !== 'words') continue
    const para = b.text.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('```'))
    if (!para) continue
    if (para.length <= max) return para
    const lines = para.split('\n')
    if (lines.length > 1) {
      // A table or a list: whole lines while they fit.
      const kept: string[] = []
      for (const l of lines) {
        if ([...kept, l].join('\n').length > max) break
        kept.push(l)
      }
      if (kept.length) return `${kept.join('\n')}\n…`
    }
    return cutWords(para.replace(/\s+/g, ' '), max)
  }
  return ''
}
