import { describe, expect, it } from 'vitest'
import { resumeAskOf, withResumeAsk } from './resumeAsk'

const ask = (url: string) => resumeAskOf(new URL(url).searchParams)

describe('resumeAsk', () => {
  it('writes the ask onto a connect URL and reads it back, keeping what was there', () => {
    const url = withResumeAsk('wss://box.example/ws?ticket=abc', { sessionId: 's 1', afterSeq: 12, afterTs: 99 })
    expect(new URL(url).searchParams.get('ticket')).toBe('abc')
    expect(ask(url)).toEqual({ sessionId: 's 1', afterSeq: 12, afterTs: 99 })
    expect(ask(withResumeAsk('ws://h/ws', { sessionId: 's', afterSeq: 0 }))).toEqual({ sessionId: 's', afterSeq: 0 })
  })

  it('a URL that names none, or names one badly, is no ask', () => {
    expect(ask('ws://h/ws')).toBeNull()
    expect(ask('ws://h/ws?resumeSession=s')).toEqual({ sessionId: 's', afterSeq: 0 })
    expect(ask('ws://h/ws?resumeSession=s&resumeAfter=-1')).toBeNull()
    expect(ask('ws://h/ws?resumeSession=s&resumeAfter=1.5')).toBeNull()
    expect(ask('ws://h/ws?resumeSession=s&resumeAfter=x')).toBeNull()
    expect(ask('ws://h/ws?resumeSession=s&resumeAfter=3&resumeTs=x')).toBeNull()
    expect(ask(`ws://h/ws?resumeSession=${'a'.repeat(201)}&resumeAfter=3`)).toBeNull()
  })
})
