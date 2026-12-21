/**
 * Her answer as markdown the pane may draw (docs/agents/sister.md "What she cannot leak"): a picture is never
 * fetched and a web address is never a link. An image becomes its words and address as plain code; a link to the
 * web becomes its words, then the address as code; a bare address, with a scheme or `www.`, becomes code. What she
 * read could have put any of them in her words, and a fetch or a press would carry what she read out of the app. This
 * is the first wall; the second is her face's `LinksOutContext` off, which draws every link but a thread's as words.
 *
 * And one rule of the page's type: his question is the page's 16px title, so a `#` heading of hers, which the prose
 * would draw at the same 16px, is drawn as her `##` (15px): nothing in an answer reads at the level of his question.
 */
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g
const WEB = /\b(?:(?:https?|ftp|wss?):\/\/|www\.)[^\s<>()`]+/gi

export function sisterMarkdown(text: string): string {
  const out: string[] = []
  // Code stays as it is: nothing in a fence or a span is drawn as a picture or a link.
  const parts = text.split(CODE)
  for (const part of parts) {
    if (part.startsWith('`')) {
      out.push(part)
      continue
    }
    out.push(
      part
        // ![words](address) and ![words][ref]
        .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (_m, alt: string, url: string) => `${alt ? `${alt} ` : ''}\`${url.trim().split(/\s+/)[0] ?? ''}\``)
        .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, (_m, alt: string) => alt)
        // [words](address): the words stay, the address is shown and never followed
        .replace(/\[([^\]]+)\]\(([^)]*)\)/g, (_m, words: string, url: string) => `${words} (\`${url.trim().split(/\s+/)[0] ?? ''}\`)`)
        // a reference definition: [ref]: address
        .replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, '')
        // <https://…> autolinks and raw tags
        .replace(/<((?:https?|ftp|wss?):[^>\s]+)>/gi, (_m, url: string) => `\`${url}\``)
        .replace(/<\/?[a-z][^>]*>/gi, (tag) => `\`${tag}\``)
        // her h1 reads as an h2: `# Title` at a line's start, under any quote marks
        .replace(/^((?:[ \t]*>)*[ \t]{0,3})#(?=[ \t])/gm, '$1##')
    )
  }
  // Then every bare address outside code, the spans made above included, becomes code.
  return out
    .join('')
    .split(CODE)
    .map((part) => (part.startsWith('`') ? part : part.replace(WEB, (url) => `\`${url}\``)))
    .join('')
}
