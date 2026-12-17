import { describe, expect, it } from 'vitest'
import { matched, saidBy, underMine, withTheirs, type PlainBlock } from './theirs'

let n = 0
const p = (text: string, id = `x${n++}`): PlainBlock => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] })
const h = (text: string, id = `x${n++}`): PlainBlock => ({ ...p(text, id), type: 'heading' })
const words = (blocks: readonly PlainBlock[]): string[] => blocks.map((b) => (b.content as { text: string }[])[0]!.text)
/** A second read of the same file: the same words under other ids. */
const read = (...texts: string[]): PlainBlock[] => texts.map((t) => p(t))

describe('a changed Word file against his document', () => {
  it('reads two blocks as the same by what they say, whatever their ids', () => {
    expect(saidBy(p('one', 'a'))).toBe(saidBy(p('one', 'b')))
    expect(saidBy(p('one'))).not.toBe(saidBy(p('two')))
    expect(saidBy(p('one'))).not.toBe(saidBy(h('one')))
    expect(matched(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd'])).toEqual([[0, 0], [2, 2], [3, 3]])
  })

  it('puts their document under his ids: an unchanged block is his own, a changed paragraph keeps his id', () => {
    const mine = [p('one', 'a'), p('two', 'b'), p('three', 'c')]
    const out = underMine(mine, read('one', 'two, edited', 'three', 'four'))
    expect(words(out)).toEqual(['one', 'two, edited', 'three', 'four'])
    expect(out.slice(0, 3).map((b) => b.id)).toEqual(['a', 'b', 'c'])
    expect(out[0]).toBe(mine[0])
  })

  it('with the file as he opened it known, brings only what they changed: his own edits stay and never read as theirs', () => {
    const base = read('one', 'two', 'three', 'four')
    // He rewrote "one" and added a line at the end; they changed "three", took "four" out and added "five".
    const mine = [p('one, mine', 'a'), p('two', 'b'), p('three', 'c'), p('four', 'd'), p('my last', 'e')]
    const out = withTheirs(mine, base, read('one', 'two', 'three, theirs', 'five'))
    expect(words(out)).toEqual(['one, mine', 'two', 'three, theirs', 'five', 'my last'])
    expect(out.map((b) => b.id).slice(0, 3)).toEqual(['a', 'b', 'c'])
  })

  it('where both changed the same paragraph, theirs goes after his and his words stay', () => {
    const base = read('one', 'two', 'three')
    const mine = [p('one', 'a'), p('two, mine', 'b'), p('three', 'c')]
    expect(words(withTheirs(mine, base, read('one', 'two, theirs', 'three')))).toEqual(['one', 'two, mine', 'two, theirs', 'three'])
  })

  it('does not bring a change he already has: taken in before, or the same edit on both sides', () => {
    const base = read('one', 'two', 'three')
    const mine = [p('one', 'a'), p('two, theirs', 'b'), p('three', 'c')]
    const out = withTheirs(mine, base, read('one', 'two, theirs', 'three'))
    expect(out).toEqual(mine)
  })

  it('a paragraph they took out goes only where he still has it as it was', () => {
    const base = read('one', 'two', 'three')
    expect(words(withTheirs([p('one'), p('two'), p('three')], base, read('one', 'three')))).toEqual(['one', 'three'])
    expect(words(withTheirs([p('one'), p('two, mine'), p('three')], base, read('one', 'three')))).toEqual(['one', 'two, mine', 'three'])
  })

  it('with no base, the answer is their document', () => {
    const mine = [p('mine only', 'a'), p('shared', 'b')]
    const out = withTheirs(mine, null, read('shared', 'theirs only'))
    expect(words(out)).toEqual(['shared', 'theirs only'])
    expect(out[0]!.id).toBe('b')
  })

  it('a file that says what his document says changes nothing', () => {
    const mine = [p('one', 'a'), h('two', 'b')]
    expect(withTheirs(mine, read('one'), [p('one'), h('two')])).toEqual(mine)
    expect(underMine(mine, [p('one'), h('two')])).toEqual(mine)
  })
})
