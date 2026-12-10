import MagicString from 'magic-string'
import type { Plugin } from 'vite'

/** Every character past ASCII in a chunk as a `\uXXXX` escape (a surrogate pair past the BMP), after the
 *  minifier. esbuild's `charset: 'ascii'` escapes strings, templates and names but leaves a regex literal as
 *  written (`/✗ (\S+)/`, `[̀-ͯ]`), and one such character makes V8 hold the whole script two bytes a
 *  character (MAIN_ESBUILD, electron.vite.config.ts). The escape means the same in a string, a template, a
 *  regex (with or without `u`, in a class or out) and a comment. A character already escaped by an odd run of
 *  backslashes (`\×`, the character itself) takes that backslash into its escape. */
export function asciiOnly(code: string): { code: string; map: ReturnType<MagicString['generateMap']> } | null {
  const pattern = /(\\*)([^\x00-\x7f])/gu
  if (!/[^\x00-\x7f]/.test(code)) return null
  const out = new MagicString(code)
  for (const match of code.matchAll(pattern)) {
    const [, slashes, char] = match
    const odd = slashes.length % 2 === 1
    const start = match.index + slashes.length - (odd ? 1 : 0)
    out.overwrite(start, match.index + match[0].length, escapeOf(char))
  }
  return { code: out.toString(), map: out.generateMap({ hires: true }) }
}

function escapeOf(char: string): string {
  let escaped = ''
  for (let i = 0; i < char.length; i++) escaped += `\\u${char.charCodeAt(i).toString(16).padStart(4, '0')}`
  return escaped
}

/** asciiOnly over every chunk, ordered after Vite's esbuild minify (its renderChunk takes no order). */
export function asciiOutput(): Plugin {
  return {
    name: 'temp-code-ascii-output',
    apply: 'build',
    renderChunk: { order: 'post', handler: (code) => asciiOnly(code) }
  }
}
