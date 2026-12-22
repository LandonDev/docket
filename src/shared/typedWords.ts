/** A chip's head as the composer writes it into a message (renderer work/canvas/chips.ts `chipLine`). */
export const CHIP_HEAD = /^About this (task|mail|event|selection|conversation|file): /

/**
 * What the owner typed in a message, without the chips Ask put in it: a chip's head line and the
 * `> ` lines of the selection quoted under it are words of a mail, a task or the document itself,
 * which he selected and did not write. A `> ` line he typed himself, not under a chip, stays.
 */
export function typedWords(text: string): string {
  const kept: string[] = []
  let inChip = false
  for (const line of text.split('\n')) {
    if (CHIP_HEAD.test(line)) {
      inChip = true
      continue
    }
    if (inChip && line.startsWith('> ')) continue
    inChip = false
    kept.push(line)
  }
  return kept.join('\n')
}
