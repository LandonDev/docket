import { describe, expect, it } from 'vitest'
import { answerParts, leadOf, leadParagraph } from './answer'
import { parsePage } from './page'

const page = JSON.stringify({ title: 'The week so far', parts: ['Thirty-one landed.', { scores: [{ value: 31, label: 'Landed' }] }, { bars: [['Mon', 4], ['Tue', 7]] }] })

describe('her answer in blocks', () => {
  it('keeps words, tables and code as markdown', () => {
    const text = 'Three landed.\n\n| Thread | Landed |\n|---|---|\n| A | 1 PM |\n\n```ts\nconst a = 1\n```'
    expect(answerParts(text)).toEqual({ blocks: [{ kind: 'words', text }], tell: null })
  })
  it('draws a ```page fence as a page between her words', () => {
    const { blocks } = answerParts(`Here is the week.\n\n\`\`\`page\n${page}\n\`\`\`\n\nTwo wait on you.`)
    expect(blocks.map((b) => b.kind)).toEqual(['words', 'page', 'words'])
    expect(blocks[1]).toMatchObject({ kind: 'page', page: { title: 'The week so far' } })
  })
  it('shows a page still streaming as one drawing block, and data that is no page as code', () => {
    expect(answerParts('Lead.\n```page\n{"title": "Th').blocks).toEqual([{ kind: 'words', text: 'Lead.' }, { kind: 'drawing' }])
    // An answer that ended with the fence still open draws what she left as code, never a page still coming.
    expect(answerParts('Lead.\n```page\n{"title": "Th', true).blocks).toEqual([{ kind: 'words', text: 'Lead.' }, { kind: 'words', text: '```json\n{"title": "Th\n```' }])
    const broken = answerParts('```page\n{"title": "x", "parts": [{"html": "<img src=x>"}]}\n```').blocks
    expect(broken).toEqual([{ kind: 'words', text: '```json\n{"title": "x", "parts": [{"html": "<img src=x>"}]}\n```' }])
  })
  it('takes a ```tell fence off the page as the words for the master', () => {
    const { blocks, tell } = answerParts('Review the captions went back.\n\n```tell\nSend Review the captions to round 3\nwith both findings fixed.\n```')
    expect(blocks).toEqual([{ kind: 'words', text: 'Review the captions went back.' }])
    expect(tell).toBe('Send Review the captions to round 3 with both findings fixed.')
    expect(answerParts('A.\n```tell\nSend it').tell).toBeNull()
  })
  it('leaves a page fence inside another code fence alone', () => {
    const text = '````md\n```page\n{}\n```\n````'
    expect(answerParts(text).blocks).toEqual([{ kind: 'words', text }])
  })
})

describe('a page', () => {
  it('takes the kit parts she may use', () => {
    expect(parsePage(page)?.parts).toHaveLength(3)
    expect(parsePage(JSON.stringify({ title: 't', parts: [{ heading: 'By day', detail: 'Mon to Thu' }, { facts: [['Model', 'Opus 5.5']] }, { timeline: [['2:04 PM', 'Fixes landed']] }, { table: { columns: ['A'], rows: [['1'], [2]] } }] }))).not.toBeNull()
  })
  it('refuses markup, pictures, addresses as parts and unknown fields', () => {
    for (const parts of [[{ html: '<b>x</b>' }], [{ pictures: [['/a.png']] }], [{ link: 'https://x' }], [{ heading: 'h', href: 'https://x' }], [{ bars: [['a', -1]] }]])
      expect(parsePage(JSON.stringify({ title: 't', parts }))).toBeNull()
    expect(parsePage('not json')).toBeNull()
  })
})

describe('her answer in one line', () => {
  it('is her first sentence, marks off', () => {
    expect(leadOf('**On review, round 2.** Opus scored it 8.')).toBe('On review, round 2.')
    expect(leadOf('| a | b |\n|---|---|\n| 1 | 2 |\n\nNothing failed.')).toBe('Nothing failed.')
    expect(leadOf(`\`\`\`page\n${page}\n\`\`\``)).toBe('The week so far')
  })
  it('the quote is her first paragraph, cut at a sentence', () => {
    expect(leadParagraph('First part. Second.\n\nMore.')).toBe('First part. Second.')
    const long = `${'One sentence here. '.repeat(30)}`
    expect(leadParagraph(long, 100).endsWith('here.')).toBe(true)
    expect(leadParagraph(long, 100).length).toBeLessThanOrEqual(100)
  })
})

describe('the page cap', async () => {
  const { capAt } = await import('./SisterPage')
  it('never ends just under a heading', () => {
    const part = (top: number, bottom: number, heading = false) => ({ top, bottom, heading })
    // A cut through a body part with room to read: the cap stands.
    expect(capAt([part(0, 200), part(216, 500)])).toBe(360)
    // The heading itself cut: end above it.
    expect(capAt([part(0, 340), part(350, 380, true), part(396, 600)])).toBe(350)
    // A heading whole, but under 40px of its part shown: end above the heading.
    expect(capAt([part(0, 280), part(296, 330, true), part(336, 600)])).toBe(296)
    // Enough of the part under it: the cap stands.
    expect(capAt([part(0, 200), part(216, 250, true), part(266, 600)])).toBe(360)
    // The cap falling in the gap under a heading, before its part begins: end above the heading.
    expect(capAt([part(0, 300), part(316, 345, true), part(361, 600)])).toBe(316)
    // A page shorter than the cap.
    expect(capAt([part(0, 120)])).toBe(360)
  })
})
