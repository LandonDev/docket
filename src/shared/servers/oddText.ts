/**
 * What an agent asks to run, cut so nothing in it can hide from him who reads it (docs/agents/servers.md "Access"):
 * control characters, marks that turn the reading order, spaces of no width or of an odd kind, and a letter of another
 * alphabet inside a word of ours. Pure; the card draws each `odd` piece as its name.
 */
export type Piece = { text: string; odd?: undefined } | { text: string; odd: string }

const NAMED: Record<number, string> = { 0x07: 'Bell', 0x08: 'Backspace', 0x09: 'Tab', 0x0d: 'Return', 0x1b: 'Escape', 0x7f: 'Delete', 0xa0: 'No-break space', 0xad: 'Soft hyphen', 0x200b: 'Zero-width space', 0x200c: 'Zero-width non-joiner', 0x200d: 'Zero-width joiner', 0x202e: 'Right-to-left override', 0x2060: 'Word joiner', 0xfeff: 'Zero-width no-break space' }
const code = (c: number): string => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`
const nameOf = (c: number): string => NAMED[c] ?? (c < 0x20 ? `Ctrl+${String.fromCharCode(c + 64)}` : code(c))

/** Cc but a new line, Cf, private use, lone surrogates, unassigned, spaces that are not the space, and marks that change the glyph before them. */
const HIDDEN = /^[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zs}\p{Zl}\p{Zp}\u034f\u115f\u1160\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]$/u
const plain = (ch: string, typed: boolean): boolean => ch === '\n' || ch === ' ' || (ch === '\t' && !typed)

/** The letters of a word that are not Latin, in a word that also has Latin ones: `sуstemctl` with a Cyrillic `у`. */
function strangers(word: string): Set<number> {
  const at = new Set<number>()
  if (!/\p{Script=Latin}/u.test(word)) return at
  for (let i = 0; i < word.length; ) {
    const ch = String.fromCodePoint(word.codePointAt(i)!)
    if (/^\p{L}$/u.test(ch) && !/^\p{Script=Latin}$/u.test(ch)) at.add(i)
    i += ch.length
  }
  return at
}

/** `typed`: keys for a terminal, where a Return is a press of Enter and stands for itself. */
export function pieces(text: string, typed = false): Piece[] {
  const odd = new Set<number>()
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) for (const i of strangers(m[0])) odd.add(m.index + i)
  const out: Piece[] = []
  let run = ''
  const flush = (): void => {
    if (run) out.push({ text: run })
    run = ''
  }
  for (let i = 0; i < text.length; ) {
    const c = text.codePointAt(i)!
    const ch = String.fromCodePoint(c)
    if (typed && (ch === '\r' || ch === '\n')) {
      flush()
      out.push({ text: ch, odd: 'Enter' })
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else if (!plain(ch, typed) && (HIDDEN.test(ch) || odd.has(i))) {
      flush()
      out.push({ text: ch, odd: odd.has(i) ? `${ch} ${code(c)}` : nameOf(c) })
    } else run += ch
    i += ch.length
  }
  flush()
  return out
}

/** Whether there is something in it he would not see, Enter and a tab apart. */
export const hides = (all: readonly Piece[]): boolean => all.some((p) => p.odd && p.odd !== 'Enter' && p.odd !== 'Tab')
