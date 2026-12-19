/**
 * The marks a kit page's words may carry: **bold**, *italic* (or _italic_), `code` and a [link](https://…).
 * Everything else is text: every piece is escaped, so a part's words can never become markup, whatever mail a
 * thread read them from. A link goes only to http(s); anything else stays as its words.
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Text made safe for an element's body or a quoted attribute. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!)

// One pass, leftmost first: code, a link, bold, italic. Nothing inside code is marked.
const MARK = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\n]+)\*(?!\w)|(?<![\w_])_([^_\n]+)_(?![\w_])/g

/** One line of words with its marks drawn; the result is safe markup. */
export function inline(text: string): string {
  let out = ''
  let at = 0
  for (const m of text.matchAll(MARK)) {
    out += escapeHtml(text.slice(at, m.index))
    at = m.index + m[0].length
    if (m[1] !== undefined) out += `<code>${escapeHtml(m[1])}</code>`
    else if (m[2] !== undefined) {
      const url = m[3]!
      out += /^https?:\/\/[^\s"'<>]+$/i.test(url) ? `<a href="${escapeHtml(url)}">${inline(m[2])}</a>` : escapeHtml(m[0])
    } else if (m[4] !== undefined) out += `<strong>${inline(m[4])}</strong>`
    else out += `<em>${inline((m[5] ?? m[6])!)}</em>`
  }
  return out + escapeHtml(text.slice(at))
}
