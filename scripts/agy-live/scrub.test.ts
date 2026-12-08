import { describe, expect, it } from 'vitest'
import { scrub, unscrubbed } from './scrub'

describe("the live proof's scrub", () => {
  it('takes emails, tokens, account ids and the login link’s one-time values', () => {
    expect(scrub('Signed in as someone.else+x@gmail.com.')).toBe('Signed in as <email>.')
    expect(scrub('{"email":"a@b.co","projectId":"proud-lake-12345","tier":"free"}')).toBe('{"email":"<redacted>","projectId":"<redacted>","tier":"free"}')
    expect(scrub('Authorization: Bearer abc.DEF-123_xyz')).toBe('Authorization: Bearer <redacted>')
    expect(scrub('token ya29.a0AfB_byC-long_value')).toBe('token <redacted>')
    expect(scrub('auth?code_challenge=Zx9_abc-1&state=s1t2&x=1')).toBe('auth?code_challenge=<challenge>&state=<state>&x=1')
    expect(scrub('id 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b end')).toBe('id <redacted> end')
  })

  it('keeps what a fixture reads by: session ids, paths, words and option ids', () => {
    for (const line of [
      '{"sessionId":"0b5f6a8e-2c1d-4e3f-9a7b-1c2d3e4f5a6b","cwd":"/srv/agents/home/agy-proof/work"}',
      '{"optionId":"proceed_always","name":"Allow always","kind":"allow_always"}',
      '{"modelId":"gemini-3-pro-preview","name":"Gemini 3 Pro"}',
      '/srv/agents/home/agy-proof/antigravity-acp/conversations/0123456789abcdef0123456789abcdef01234567.db'
    ])
      expect(scrub(line)).toBe(line)
  })

  it('is done after one pass', () => {
    const once = scrub('Bearer tok123 me@x.io {"accountId":"42"} state=abc')
    expect(scrub(once)).toBe(once)
    expect(unscrubbed(once)).toBe(false)
  })
})
