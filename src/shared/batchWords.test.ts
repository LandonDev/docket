import { describe, expect, it } from 'vitest'
import { blockedReason, blockedWords, waitWords } from './batchWords'

describe('blockedWords', () => {
  it('says every reason in words', () => {
    const say = (why: Parameters<typeof blockedWords>[0]['why'], host?: string) =>
      blockedWords({ sessionId: 's', why }, 'Inbox', host)
    expect(say('errored')).toBe('Blocked: Inbox errored')
    expect(say('stopped')).toBe('Blocked: Inbox stopped')
    expect(say('failed')).toBe('Blocked: Inbox failed')
    expect(say('paused')).toBe('Blocked: Inbox paused')
    expect(say('no-turn')).toBe('Blocked: Inbox ended its turn without completing')
    expect(say('interrupted')).toBe('Blocked: Inbox was stopped')
    expect(blockedReason('interrupted')).toBe('was stopped')
    expect(say('unreachable', 'box')).toBe('Blocked: Inbox is out of reach on box')
    expect(say('unreachable')).toBe('Blocked: Inbox is out of reach on another host')
  })

  it('names an untitled thread "a thread"', () => {
    expect(blockedWords({ sessionId: 's', why: 'errored' }, '  ')).toBe('Blocked: a thread errored')
    expect(blockedWords({ sessionId: 's', why: 'errored' }, null)).toBe('Blocked: a thread errored')
  })
})

describe('blockedDetail', () => {
  it('says the block after the word Watching with a comma, never a colon', async () => {
    const { blockedDetail } = await import('./batchWords')
    expect(blockedDetail({ sessionId: 'a', why: 'errored' }, 'A')).toBe('Blocked, A errored')
    expect(blockedDetail({ sessionId: 'a', why: 'no-turn' }, null)).toBe('Blocked, a thread ended its turn without completing')
  })
})

describe('waitWords', () => {
  it('says why a row only waits', () => {
    const time = (ms: number) => `t${ms}`
    expect(waitWords({ kind: 'gate-queue', ahead: 2 }, time)).toBe('Waiting to merge, 2 ahead')
    // Behind a batch's gate or its release (one turn at the queue), the row says which; the count only when more wait.
    expect(waitWords({ kind: 'gate-queue', ahead: 1, behind: 'release' }, time)).toBe('Waiting to merge behind a release')
    expect(waitWords({ kind: 'gate-queue', ahead: 3, behind: 'gate' }, time)).toBe('Waiting to merge behind a gate, 3 ahead')
    expect(waitWords({ kind: 'sibling', sessionId: 's', title: 'Inbox' }, time)).toBe('Waiting for Inbox')
    expect(waitWords({ kind: 'slot' }, time)).toBe('Waiting for a free slot')
    expect(waitWords({ kind: 'limit', until: 5 }, time)).toBe('Stopped on a usage limit until t5')
    expect(waitWords({ kind: 'limit' }, time)).toBe('Stopped on a usage limit')
    expect(waitWords({ kind: 'host-link', host: 'the Mac' }, time)).toBe('Waiting on the link to the Mac')
  })
})
