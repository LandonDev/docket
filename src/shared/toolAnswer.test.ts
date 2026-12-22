import { describe, expect, it } from 'vitest'
import { forModel, inWords, unsaid } from './toolAnswer'

const T = (text: string) => ({ type: 'text' as const, text })
const shown = (words: string, data?: unknown): string[] =>
  forModel({ content: [T(words)], ...(data !== undefined ? { structuredContent: data } : {}) }).content.map((p) => p.text)

describe('what the model is shown of an answer', () => {
  it('is its words, with no data beside them for a harness to show in their place', () => {
    const answer = { content: [T('Held as item 4: a private change.')], structuredContent: { held: 4 }, isError: false }
    expect(forModel(answer)).toEqual({ content: answer.content, isError: false })
    expect(answer.structuredContent).toEqual({ held: 4 }) // the app's own callers read theirs from the answer itself
    expect(inWords(answer)).toBe(answer)
  })

  it('says once what words and data both say', () => {
    expect(shown('Made Plan as item 9d8d-1.', { item: '9d8d-1' })).toEqual(['Made Plan as item 9d8d-1.'])
    // The words are the data as JSON, however it is spaced, ordered or wrapped.
    expect(shown('{\n "found": [{"file": "A", "size": 3}]\n}', { found: [{ size: 3, file: 'A' }] })).toHaveLength(1)
    expect(shown('[{"id":1,"on":true}]', { repos: [{ id: 1, on: true }] })).toHaveLength(1)
    expect(shown('{"card":{"id":"a","ask":2},"message":"It waits."}', { card: { id: 'a', ask: 2 } })).toHaveLength(1)
    // A server that wraps its one text in the data (FastMCP's `result`), line breaks and quotes included.
    expect(shown('He said "yes".\nThen left.', { result: 'He said "yes".\nThen left.' })).toHaveLength(1)
  })

  it('puts after the words what only the data holds, and nothing else of it', () => {
    expect(shown('Made Plan as item 9d8d-1.', { item: '9d8d-1', source: { at: 'file', path: '/w/Plan.tcdoc' } })).toEqual(['Made Plan as item 9d8d-1.', '{"source":{"at":"file","path":"/w/Plan.tcdoc"}}'])
    expect(shown('{"entries":[]}', { entries: [], next: 'c2' })).toEqual(['{"entries":[]}', '{"next":"c2"}'])
    // A yes or no is never taken as said.
    expect(shown('Changed 2 slides.', { direct: false })).toEqual(['Changed 2 slides.', '{"direct":false}'])
  })

  it('a part of a longer word or number does not say a value', () => {
    expect(unsaid({ content: [T('See s12, at 3.5 of 41.')], structuredContent: { a: 's1', b: 3, c: 4, d: 41 } })).toEqual({ a: 's1', b: 3, c: 4 })
    expect(unsaid({ content: [T('Rows 3. That is all: s1.')], structuredContent: { a: 's1', b: 3 } })).toBeUndefined()
  })

  it('an answer of data alone is shown whole, its empty text gone and its picture kept', () => {
    const picture = { type: 'image' as const, data: 'AAAA', mimeType: 'image/png' }
    expect(forModel({ content: [T(''), picture], structuredContent: { rows: [] } })).toEqual({ content: [picture, T('{"rows":[]}')] })
    expect(forModel({ content: [], structuredContent: {} })).toEqual({ content: [] })
    expect(forModel({ content: [], structuredContent: [1, 2] })).toEqual({ content: [T('[1,2]')] })
  })

  it('nothing said is lost: every value of the data is in what is shown, at any size', () => {
    const rows = Array.from({ length: 6_000 }, (_, i) => ({ id: `r${i}`, n: i, done: i % 2 === 0 }))
    const text = shown('6000 rows.', { rows, note: 'cut' }).join('\n')
    expect(JSON.parse(text.split('\n')[1]!)).toEqual({ rows, note: 'cut' })
  })
})
