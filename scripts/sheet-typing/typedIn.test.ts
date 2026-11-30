import { describe, expect, it } from 'vitest'
import { typedIn } from './typedIn'

describe('a letter typed after a double-click', () => {
  it('is right wherever the caret landed in the text', () => {
    expect(typedIn('Person 7Z', 'Person 7', 'Z')).toBe(true) // the box: past the text's end
    expect(typedIn('PersonZ 7', 'Person 7', 'Z')).toBe(true) // the Mac: inside it
    expect(typedIn('ZPerson 7', 'Person 7', 'Z')).toBe(true)
  })
  it('is wrong when the letter is missing, doubled, or the text was lost', () => {
    expect(typedIn('Person 7', 'Person 7', 'Z')).toBe(false) // the old pin: typing did nothing
    expect(typedIn('Z', 'Person 7', 'Z')).toBe(false) // typed over the text
    expect(typedIn('Person 7ZZ', 'Person 7', 'Z')).toBe(false)
    expect(typedIn('Perso 7Z', 'Person 7', 'Z')).toBe(false)
    expect(typedIn(null, 'Person 7', 'Z')).toBe(false)
  })
})
