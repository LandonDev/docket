/**
 * A row's digest: FNV-1a over the text, twice with different seeds, plus
 * its length. What the worker's cache and the in-flight table key on; the
 * hast cache itself keys on the block text. Its own module so the window's
 * parse client (lib/markdownParse.ts) needs none of the pipeline.
 */
export function digestOf(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}:${text.length}`;
}
