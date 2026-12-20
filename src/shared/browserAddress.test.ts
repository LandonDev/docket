import { describe, expect, it } from 'vitest'
import { parseTarget } from './browserAddress'

describe('an address typed into the browser', () => {
  it("is one of the thread's servers by its port, however it is written", () => {
    for (const t of ['5173/checkout', ':5173/checkout', 'localhost:5173/checkout', 'http://localhost:5173/checkout', 'http://127.0.0.1:5173/checkout', '[::1]:5173/checkout']) expect(parseTarget(t, []), t).toEqual({ kind: 'server', port: 5173, path: '/checkout' })
    expect(parseTarget('5173', [])).toEqual({ kind: 'server', port: 5173, path: '/' })
    expect(parseTarget('/checkout', [5173])).toEqual({ kind: 'server', port: 5173, path: '/checkout' })
    // a bare path with several servers, or none, names no page
    expect(parseTarget('/checkout', [5173, 6006])).toBeNull()
    expect(parseTarget('/checkout', [])).toBeNull()
    expect(parseTarget('99999', [])).toBeNull()
  })

  it('is a web address when it names a site: https unless it says http', () => {
    expect(parseTarget('example.com/docs?q=1', [])).toEqual({ kind: 'web', url: 'https://example.com/docs?q=1' })
    expect(parseTarget('http://example.com', [])).toEqual({ kind: 'web', url: 'http://example.com/' })
    expect(parseTarget('  https://example.com/a b ', [])).toBeNull()
    expect(parseTarget('93.184.216.34', [])).toEqual({ kind: 'web', url: 'https://93.184.216.34/' })
  })

  it('is never a file, an app page or a script', () => {
    for (const t of ['file:///etc/passwd', 'tempcode-app://app/index.html', 'javascript:alert(1)', 'data:text/html,x', 'chrome://gpu', 'about:blank']) expect(parseTarget(t, [5173]), t).toBeNull()
    expect(parseTarget('x'.repeat(2_001), [])).toBeNull()
  })

  it('makes his plain words a search, and never the thread\'s', () => {
    expect(parseTarget('vite proxy config', [])).toBeNull()
    expect(parseTarget('docs', [])).toBeNull()
    expect(parseTarget('vite proxy config', [], { search: true })).toEqual({ kind: 'web', url: 'https://duckduckgo.com/?q=vite%20proxy%20config' })
    // a scheme that is not the web is searched for as words, never opened
    expect(parseTarget('file:///etc/passwd', [], { search: true })).toEqual({ kind: 'web', url: 'https://duckduckgo.com/?q=file%3A%2F%2F%2Fetc%2Fpasswd' })
  })
})
