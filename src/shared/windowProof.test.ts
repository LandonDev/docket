import { describe, expect, it } from 'vitest'
import { PARTS_HELLO, readAck } from './answerParts'
import { readWindow, windowText } from './windowProof'

describe('the window frame', () => {
  it('carries the secret whole and is read back', () => {
    expect(windowText('aB-_9')).toBe('#window aB-_9')
    expect(readWindow(windowText('aB-_9'))).toBe('aB-_9')
    expect(readWindow('#window ')).toBe('')
  })

  it('is no other word, and no other word is it', () => {
    for (const other of ['#window', '#windows s', ' #window s', PARTS_HELLO, '#ack 12', '{"id":"1","method":"session.list"}'])
      expect(readWindow(other), other).toBeNull()
    // A host that reads parts and acks alone takes it for neither: it drops the frame.
    expect(windowText('12')).not.toBe(PARTS_HELLO)
    expect(readAck(windowText('12'))).toBeNull()
  })
})
