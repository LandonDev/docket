import { describe, expect, it } from 'vitest'
import { clock, digitsOf, EXPIRED_CODE, LOCKED_CODE, RESEND_MS, wrongCode } from './words'

describe('the words of a mailed code', () => {
  it('say a wrong code with the tries left, and that the code is dead once none are', () => {
    expect(wrongCode()).toEqual({ words: 'That code is not right.' })
    expect(wrongCode(3)).toEqual({ words: 'That code is not right. 3 tries left.' })
    expect(wrongCode(1)).toEqual({ words: 'That code is not right. 1 try left.' })
    expect(wrongCode(0)).toEqual({ words: 'That code is not right, and no tries are left.', stuck: true })
  })

  it('say an expired and a locked code, both dead', () => {
    expect(EXPIRED_CODE).toEqual({ words: 'That code has expired.', stuck: true })
    expect(LOCKED_CODE).toEqual({ words: 'Too many wrong codes.', stuck: true })
  })

  it('read six digits out of what was typed or pasted', () => {
    expect(digitsOf('418 203')).toBe('418203')
    expect(digitsOf('Your code: 418203.')).toBe('418203')
    expect(digitsOf('4182039')).toBe('418203')
    expect(digitsOf('abc')).toBe('')
  })

  it('show a wait as a clock, and another code may be asked for after half a minute', () => {
    expect(clock(RESEND_MS)).toBe('0:30')
    expect(clock(61_000)).toBe('1:01')
    expect(clock(400)).toBe('0:01')
    expect(clock(-5)).toBe('0:00')
  })
})
