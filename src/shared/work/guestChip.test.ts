import { describe, expect, it } from 'vitest'
import { chipIds, chipOf, holdsGuest, looseChip, maskDeep, maskGuestAddresses } from './guestChip'

/* A guest link's chip and the mask every thread's read passes (docs/agents/work-guests.md "A thread's link"). */

const ID = 'Ab3_d-Ef9hIjKlMn'
const URL = `https://share.landonhale.com/g/${ID}#k=s3cr3t_Secret-0123456789abcdefABCDEF`

describe('the chip', () => {
  it('names its link once, in order, and tells a broken chip', () => {
    expect(chipOf(ID)).toBe(`[[guest:${ID}]]`)
    expect(chipIds(`a [[guest:${ID}]] b [[guest:zzzzzzzz]] [[guest:${ID}]]`)).toEqual([ID, 'zzzzzzzz'])
    expect(chipIds('[[guest:short]]')).toEqual([])
    expect(looseChip('[[guest:short]]')).toBe(true)
    expect(looseChip(`ok [[guest:${ID}]]`)).toBe(false)
  })
})

describe('the mask', () => {
  it('puts an address back to its chip on any origin, plain, URL-encoded or HTML-escaped', () => {
    expect(maskGuestAddresses(`Open ${URL} now`)).toBe(`Open [[guest:${ID}]] now`)
    expect(maskGuestAddresses(`<a href="${URL}">${URL}</a>`)).toBe(`<a href="[[guest:${ID}]]">[[guest:${ID}]]</a>`)
    expect(maskGuestAddresses(`http://127.0.0.1:4100/g/${ID}#k=abc`)).toBe(`[[guest:${ID}]]`)
    expect(maskGuestAddresses(`see share.landonhale.com/g/${ID}#k=abc.`)).toBe(`see [[guest:${ID}]].`)
    expect(maskGuestAddresses(`https%3A%2F%2Fshare.landonhale.com%2Fg%2F${ID}%23k%3Dabc`)).toBe(`[[guest:${ID}]]`)
    expect(maskGuestAddresses(`https://docket.landonhale.com/g/${ID}&#35;k&#61;abc`)).toBe(`[[guest:${ID}]]`)
    // A link with no secret opens nothing and is left as it is.
    expect(maskGuestAddresses(`https://share.landonhale.com/g/${ID}`)).toBe(`https://share.landonhale.com/g/${ID}`)
  })

  it('reads the separators as HTML may name them', () => {
    expect(maskGuestAddresses(`https://share.landonhale.com&sol;g&sol;${ID}&num;k&equals;abc`)).toBe(`[[guest:${ID}]]`)
    expect(maskGuestAddresses(`https://share.landonhale.com/g/${ID}&#x00023;k&#0061;abc`)).toBe(`[[guest:${ID}]]`)
  })

  it('tells what names a guest link anywhere in a value', () => {
    expect(holdsGuest({ message: { text: 'hi' }, quote: `<p>${URL}</p>` })).toBe(true)
    expect(holdsGuest({ message: { html: '[[guest:short' } })).toBe(true)
    expect(holdsGuest({ message: { text: 'no link', to: ['a@b.c'] } })).toBe(false)
  })

  it('reaches every string in a tool answer', () => {
    expect(maskDeep({ content: [{ type: 'text', text: URL }], structuredContent: { body: [URL], [URL]: 1 }, n: 3 })).toEqual({ content: [{ type: 'text', text: `[[guest:${ID}]]` }], structuredContent: { body: [`[[guest:${ID}]]`], [`[[guest:${ID}]]`]: 1 }, n: 3 })
  })
})

describe('the mask on a long answer', () => {
  it('takes one pass over 12 MB with no address, and finds one at its end', () => {
    const long = 'x'.repeat(12 * 1024 * 1024)
    const at = performance.now()
    expect(maskGuestAddresses(long)).toBe(long)
    expect(maskGuestAddresses(`${long} ${URL}`).endsWith(` [[guest:${ID}]]`)).toBe(true)
    expect(performance.now() - at).toBeLessThan(5_000)
  })
})
