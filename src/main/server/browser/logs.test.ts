import { describe, expect, it } from 'vitest'
import { consoleText, LOG_LIMITS, PageLog } from './logs'

describe("a page's log", () => {
  it('answers what is new since the last ask, by kind, errors with the requests that failed', () => {
    const log = new PageLog()
    log.push('console', 'ready')
    log.push('errors', 'TypeError: x is undefined (http://localhost:5173/src/cart.ts:14)')
    log.request({ method: 'GET', url: 'https://example.com/ok', status: 200 })
    log.request({ method: 'POST', url: 'https://example.com/api', status: 500 })
    log.request({ method: 'GET', url: 'https://example.com/gone', status: 0, error: 'net::ERR_ABORTED' })
    expect(log.take(['console', 'errors'], 'last').text).toBe('console: ready\nerror: TypeError: x is undefined (http://localhost:5173/src/cart.ts:14)\nrequest: POST 500 https://example.com/api')
    expect(log.take(['console', 'errors'], 'last').text).toBe('')
    expect(log.take(['network'], 'open').text).toBe('request: GET 200 https://example.com/ok\nrequest: POST 500 https://example.com/api')
  })

  it("keeps a request's origin and path, never its query or fragment, where a page's tokens ride", () => {
    const log = new PageLog()
    log.request({ method: 'GET', url: 'https://api.example.com/v1/me?access_token=sk-live-1234&x=1#id_token=abc', status: 401 })
    log.request({ method: 'POST', url: 'https://user:pw@example.com/login?next=/', status: 500 })
    log.request({ method: 'GET', url: 'data:text/plain,secret', status: 0, error: 'net::ERR_FAILED' })
    const text = log.take(['network'], 'open').text
    expect(text).toBe('request: GET 401 https://api.example.com/v1/me\nrequest: POST 500 https://example.com/login\nrequest: GET net::ERR_FAILED data:…')
  })

  it('is bounded: a page cannot make it large, in lines, in one line or in an answer', () => {
    const log = new PageLog()
    for (let i = 0; i < LOG_LIMITS.lines + 50; i++) log.push('console', `${i} ${'x'.repeat(1_000)}`)
    const all = log.take(['console'], 'open', 10_000_000)
    expect(all.text.split('\n')).toHaveLength(LOG_LIMITS.lines)
    expect(all.text.split('\n')[0]!.length).toBeLessThanOrEqual(LOG_LIMITS.lineChars + 'console: …'.length)
    const cut = log.take(['console'], 'open')
    expect(Buffer.byteLength(cut.text)).toBeLessThanOrEqual(LOG_LIMITS.answerBytes)
    expect(cut.left).toBeGreaterThan(0)
    // the newest lines are the ones kept
    expect(cut.text.split('\n').at(-1)).toContain(`${LOG_LIMITS.lines + 49} `)
  })

  it('masks a line before it cuts it, so a cut never leaves part of a hidden value', () => {
    const log = new PageLog()
    const secret = 'correct-horse-battery-staple'
    log.push('console', `${'x'.repeat(LOG_LIMITS.lineChars - 10)}${secret}`)
    const { text } = log.take(['console'], 'open', undefined, (line) => line.split(secret).join('••••••••'))
    expect(text).not.toContain('correct-ho')
  })

  it('prints a console call as its values, an object by its description', () => {
    expect(consoleText([{ type: 'string', value: 'total' }, { type: 'number', value: 64 }, { type: 'object', description: 'Object' }])).toBe('total 64 Object')
    expect(consoleText(undefined)).toBe('')
  })
})
