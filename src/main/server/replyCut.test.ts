import { describe, expect, it } from 'vitest'
import { cutWords } from './replyCut'

describe('cutWords', () => {
  it('leaves words that fit as they are', () => {
    expect(cutWords([], 10)).toBe('')
    expect(cutWords(['one', 'two'], 7)).toBe('one\ntwo')
  })

  it('keeps the start and the end of a long last message, and says how much is gone and who has it', () => {
    const last = `The conclusion.${'x'.repeat(2_000)}The last line.`
    const cut = cutWords(['Looking.', last], 1_000, 'kid-1')
    expect(cut.startsWith('The conclusion.')).toBe(true)
    expect(cut.endsWith('The last line.')).toBe(true)
    expect(cut).toContain('\n[… 1,029 characters cut here; app_read_thread kid-1 has the whole reply …]\n')
    expect(cut).not.toContain('Looking.')
    expect(cut.replace(/\n\[….*…\]\n/, '')).toHaveLength(1_000)
  })

  it('keeps a short last message whole, with the end of what came before it', () => {
    const cut = cutWords(['a'.repeat(2_000), 'Done: it works.'], 1_000)
    expect(cut.startsWith('[… 1,016 characters cut here; app_read_thread has the whole reply …]\n')).toBe(true)
    expect(cut.endsWith('a\nDone: it works.')).toBe(true)
  })

  it('never cuts inside a character, wherever the cut falls', () => {
    const family = '\u{1f469}\u200d\u{1f469}\u200d\u{1f467}'
    for (const lead of ['', 'x', 'xx', 'xxx'])
      for (const char of ['\u{1f600}', family, 'e\u0301', '\u{1f44d}\u{1f3fd}']) {
        const last = lead + char.repeat(600)
        for (const said of [[last], [last, 'Done.']]) {
          const cut = cutWords(said, 500)
          const [head, tail] = cut.split(/\n?\[….*…\]\n/)
          expect((lead + char.repeat(600)).startsWith(head)).toBe(true)
          expect(head.length === 0 || (head.length - lead.length) % char.length === 0).toBe(true)
          expect(tail.startsWith(char)).toBe(true)
        }
      }
  })
})
