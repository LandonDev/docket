import { describe, expect, it } from 'vitest'
import { MASKED_VALUE } from '../server/browser/mask'
import { scrub, SecretBook, secretForms } from './scrub'

const SECRET = `pl4nted s3cret/+?é!'()*~&<"`

/** Every way the tests carry the value: each must come out dotted. */
const carried = (v: string): string[] => {
  const bytes = Buffer.from(v, 'utf8')
  return [
    v,
    JSON.stringify(v).slice(1, -1),
    encodeURIComponent(v),
    encodeURIComponent(v).replace(/%20/g, '+'),
    // a form posted, or a GET form's address: application/x-www-form-urlencoded
    new URLSearchParams({ v }).toString().slice(2),
    encodeURI(v),
    // an address inside another address
    encodeURIComponent(encodeURIComponent(v)),
    encodeURIComponent(new URLSearchParams({ v }).toString().slice(2)),
    // HTML-escaped into an attribute
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    bytes.toString('base64'),
    bytes.toString('base64url'),
    bytes.toString('hex'),
    bytes.toString('hex').toUpperCase(),
    // inside a longer encoded run, at each byte offset
    Buffer.concat([Buffer.from('a'), bytes]).toString('base64'),
    Buffer.concat([Buffer.from('ab'), bytes]).toString('base64'),
    Buffer.concat([Buffer.from('abc'), bytes, Buffer.from('xyz')]).toString('base64'),
    Buffer.from(`Basic user:${v}`).toString('base64')
  ]
}

describe('scrub', () => {
  it('dots out the value in every form a page or log carries it', () => {
    for (const form of carried(SECRET)) {
      const out = scrub(`before ${form} after`, [SECRET])
      expect(out, form).toContain(MASKED_VALUE)
      for (const f of secretForms(SECRET)) expect(out.includes(f), `${form} still holds ${f}`).toBe(false)
    }
  })

  it('dots out the stand-in password as a form posts it', () => {
    expect(scrub('x=stand-in+fern+7Qz%21w&', ['stand-in fern 7Qz!w'])).toBe(`x=${MASKED_VALUE}&`)
  })

  it("dots out a long piece of the value: the field read back a character short, or from its other end", () => {
    const pw = 'stand-in fern 7Qz!w'
    for (const piece of ['stand-in fern 7Qz!', 'tand-in fern 7Qz!w', 'in fern 7', 'ern 7Q'])
      expect(scrub(`value="${piece}"`, [pw]), piece).toBe(`value="${MASKED_VALUE}"`)
    // five characters in a row are not a piece; a short value is not cut up at all
    expect(scrub('stand is fine', [pw])).toBe('stand is fine')
    expect(scrub('abcdef', ['abcdefg'])).toBe('abcdef')
  })

  it('leaves text without the value alone, and a short value only as a word', () => {
    expect(scrub('nothing here', [SECRET])).toBe('nothing here')
    expect(scrub('cat concat', ['cat'])).toBe(`${MASKED_VALUE} concat`)
  })

  it('keeps values per thread, for an hour, at most 32, and scrubs every thread of all of them', () => {
    let t = 0
    const book = new SecretBook(() => t)
    book.keep('t1', [SECRET])
    expect(book.scrub('t1', `x ${SECRET}`)).toBe(`x ${MASKED_VALUE}`)
    // another thread of the workspace may read the site t1 signed in to
    expect(book.scrub('t2', `x ${SECRET}`)).toBe(`x ${MASKED_VALUE}`)
    for (let i = 0; i < 40; i++) book.keep('t1', [`value-${i}`])
    expect(book.of('t1')).toHaveLength(32)
    t = 61 * 60_000
    expect(book.of('t1')).toEqual([])
  })
})
