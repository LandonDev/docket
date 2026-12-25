import { describe, expect, it } from 'vitest'
import { asServersError, SERVERS_ERROR_CODES, ServersError, serversErrorOf, serversWords } from './words'

describe('what went wrong', () => {
  it('is a plain sentence for every code, with and without the facts', () => {
    for (const code of SERVERS_ERROR_CODES)
      for (const facts of [{}, { on: 'web-1', what: 'notes.txt', detail: 'No route to host' }]) {
        const words = serversWords(code, facts)
        expect([code, words]).toEqual([code, expect.stringMatching(/^\S[^\n]*\.$/)])
        expect(words).not.toMatch(/undefined|null|ECONN|errno|exception/i)
      }
  })

  it('crosses the socket as one line and reads back', () => {
    const err = new ServersError('unreachable', { on: 'web-1', detail: 'No route\nto host' })
    expect(err.message).toBe('servers/unreachable: Could not reach web-1: No route to host.')
    expect(serversErrorOf(err.message)).toEqual({ code: 'unreachable', words: err.words })
    expect(serversErrorOf('forbidden: no')).toBeNull()
    expect(serversErrorOf('servers/from-the-future: Words.')).toEqual({ code: 'failed', words: 'Words.' })
  })

  it("keeps Servers' own errors and shortens a stranger's", () => {
    const own = new ServersError('ended')
    expect(asServersError(own)).toBe(own)
    expect(asServersError(new Error(own.message)).code).toBe('ended')
    expect(asServersError(new Error('x'.repeat(5000) + '\u001b[31m')).message.length).toBeLessThan(260)
  })
})
