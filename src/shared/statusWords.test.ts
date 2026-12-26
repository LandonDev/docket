import { describe, expect, it } from 'vitest'
import { heldLine, ordinal as bridgeOrdinal } from './contract-macbridge'
import {
  CLIPBOARD_WAIT_WORDS,
  leadDetail,
  legacyActivity,
  legacyDetail,
  sessionTurnWords,
  ordinal,
  plainStatus,
  noAnswerWords,
  retryWords} from './statusWords'

describe('statusWords', () => {
  it('writes a state as one string with a colon, the word alone with nothing to say', () => {
    expect(plainStatus('Queued', 'Waiting for memory')).toBe('Queued: Waiting for memory')
    expect(plainStatus('Needs you', '  Approve Bash. ')).toBe('Needs you: Approve Bash')
    expect(plainStatus('Watching', '3 subagents')).toBe('Watching: 3 subagents')
    expect(plainStatus('Queued')).toBe('Queued')
    expect(plainStatus('Queued', '')).toBe('Queued')
    expect(plainStatus('Queued', ' . ')).toBe('Queued')
    expect(plainStatus('Queued', null)).toBe('Queued')
  })

  it('keeps the legacy two-space activity string for old readers', () => {
    expect(legacyActivity('Queued', '120 of 120 running')).toBe('Queued  120 of 120 running')
    expect(legacyActivity('Queued', '  waiting for memory ')).toBe('Queued  waiting for memory')
    expect(legacyActivity('Queued')).toBe('Queued')
    expect(legacyActivity('Queued', '')).toBe('Queued')
    expect(legacyActivity('Queued', null)).toBe('Queued')
  })

  it('reads an old host activity past its lead and starts it with a capital', () => {
    expect(legacyDetail('Queued  waiting for memory', 'Queued')).toBe('Waiting for memory')
    expect(legacyDetail('Queued · waiting for Plan A19', 'Queued')).toBe('Waiting for Plan A19')
    expect(legacyDetail('Queued: 3rd in line', 'Queued')).toBe('3rd in line')
    expect(legacyDetail('Queued  120 of 120 running', 'Queued')).toBe('120 of 120 running')
    expect(legacyDetail('Waiting on 3 subagents, a monitor', 'Waiting on')).toBe('3 subagents, a monitor')
    expect(legacyDetail('Waiting for the Mac, load 12.3 of 8, 3rd in line', 'Waiting for the Mac')).toBe('Load 12.3 of 8, 3rd in line')
    expect(legacyDetail('Queued  rail.tsx.', 'Queued')).toBe('rail.tsx')
    expect(legacyDetail('Thinking', 'Queued')).toBeNull()
    expect(legacyDetail(null, 'Queued')).toBeNull()
  })

  it('reads the detail past a lead, the two spaces, the old dot, a colon, a comma or a sentence space alike', () => {
    expect(leadDetail('Queued  120 of 120 running', 'Queued')).toBe('120 of 120 running')
    expect(leadDetail('Queued · waiting for Plan A19', 'Queued')).toBe('waiting for Plan A19')
    expect(leadDetail('Queued: 3rd in line', 'Queued')).toBe('3rd in line')
    expect(leadDetail('Waiting for the Mac, load 12.3 of 8, 3rd in line', 'Waiting for the Mac')).toBe('load 12.3 of 8, 3rd in line')
    expect(leadDetail('Waiting on 3 subagents', 'Waiting on')).toBe('3 subagents')
    expect(leadDetail('  Queued  x  ', 'Queued ')).toBe('x')
    // Not the lead, or nothing past it.
    expect(leadDetail('Queued', 'Queued')).toBeNull()
    expect(leadDetail('Queued  ', 'Queued')).toBeNull()
    expect(leadDetail('Queuedx', 'Queued')).toBeNull()
    expect(leadDetail('Thinking', 'Queued')).toBeNull()
    expect(leadDetail(null, 'Queued')).toBeNull()
    expect(leadDetail('', 'Queued')).toBeNull()
  })

  it('words a retry with a comma: the wait, the count of tries, or neither', () => {
    expect(noAnswerWords(300_000)).toBe('No answer in 5 minutes, sending again')
    expect(retryWords({ why: 'rate-limited', attempt: 3, delayMs: 32_000 })).toBe('Rate limited, retry 3 in 32s')
    expect(retryWords({ why: 'overloaded', attempt: 2, delayMs: 8_000 })).toBe('Provider overloaded, retry 2 in 8s')
    expect(retryWords({ why: 'reconnecting', attempt: 2, of: 5 })).toBe('Reconnecting, retry 2 of 5')
    expect(retryWords({ why: 'reconnecting', attempt: 2, of: '5' })).toBe('Reconnecting, retry 2 of 5')
    expect(retryWords({ why: 'retrying', attempt: 4 })).toBe('Retrying, retry 4')
    expect(retryWords({ why: 'retrying', attempt: 1, delayMs: 400 })).toBe('Retrying, retry 1 in 1s')
  })

  it('writes a place in line as an ordinal, still re-exported for the Mac bridge', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '101st',
      '111th'
    ])
    expect(bridgeOrdinal).toBe(ordinal)
    const held = { reason: 'cap' as const, position: 3, running: 4, maxRunning: 4, load: 1, limit: 8, cores: 4 }
    expect(heldLine(held)).toBe('Waiting for the Mac, 4 of 4 running, 3rd in line')
  })

  it("says a computer step waits for another thread's turn or the clipboard, never for the Mac to be free", () => {
    expect(sessionTurnWords()).toBe("Waiting for another thread's turn on the Mac")
    expect(sessionTurnWords(1)).toBe("Waiting for another thread's turn on the Mac")
    expect(sessionTurnWords(2)).toBe("Waiting for another thread's turn on the Mac, 2nd in line")
    expect(sessionTurnWords(3)).toBe("Waiting for another thread's turn on the Mac, 3rd in line")
    expect(CLIPBOARD_WAIT_WORDS).toBe('Waiting for the clipboard')
  })
})
