import { describe, expect, it } from 'vitest'
import { hostname } from 'node:os'
import { matchSite, onThisComputer, ownHosts, siteMatches, siteOf } from './site'

const ok = (page: string, saved: string): boolean => siteMatches(siteOf(page)!, siteOf(saved)!)

describe('the site check', () => {
  it('takes the saved host and the names under it', () => {
    expect(ok('https://example.com/login', 'https://example.com')).toBe(true)
    expect(ok('https://login.example.com', 'example.com')).toBe(true)
    expect(ok('https://a.b.example.com', 'https://example.com/anything')).toBe(true)
  })

  it('refuses a parent, a neighbour that ends the same, and a name that only starts with it', () => {
    expect(ok('https://example.com', 'https://login.example.com')).toBe(false)
    expect(ok('https://badexample.com', 'https://example.com')).toBe(false)
    expect(ok('https://example.com.evil.io', 'https://example.com')).toBe(false)
  })

  it('drops a trailing dot and compares case-blind', () => {
    expect(ok('https://EXAMPLE.com./x', 'https://example.com')).toBe(true)
    expect(ok('https://example.com', 'https://example.com.')).toBe(true)
  })

  it('reads a Unicode host as its punycode, so a look-alike is another site', () => {
    // Cyrillic а (U+0430) in place of Latin a
    expect(ok('https://\u0430pple.com', 'https://apple.com')).toBe(false)
    expect(ok('https://bücher.example', 'https://xn--bcher-kva.example')).toBe(true)
  })

  it('never fills plain http off this computer, nor http for an https item', () => {
    expect(ok('http://example.com', 'http://example.com')).toBe(false)
    expect(ok('http://localhost:5173', 'https://localhost')).toBe(false)
    expect(ok('http://localhost:5173/login', 'http://localhost:5173')).toBe(false)
  })

  it('never fills a page on this computer, even its exact saved origin: a thread can listen there when his server is not running', () => {
    expect(ok('http://localhost:3000', 'http://localhost:3000')).toBe(false)
    expect(matchSite('http://localhost:3000', ['http://localhost:3000'], 'Dev')).toEqual({ refusal: 'http://localhost:3000 is on this computer, where any thread could be serving it, so nothing is typed' })
    for (const host of ['localhost', 'app.localhost', '127.0.0.1', '127.8.9.1', '[::1]', '0.0.0.0', '[::]', '[::ffff:127.0.0.1]']) expect(onThisComputer(host, new Set()), host).toBe(true)
    // its own addresses and its own name, bare and as .local
    expect(onThisComputer('192.168.1.40', new Set(['192.168.1.40']))).toBe(true)
    const name = hostname().toLowerCase()
    expect(ownHosts().has(name)).toBe(true)
    expect(ownHosts().has(name.endsWith('.local') ? name.slice(0, -6) : `${name}.local`)).toBe(true)
    expect(siteMatches(siteOf('https://192.168.1.40:8443')!, siteOf('https://192.168.1.40:8443')!, new Set(['192.168.1.40']))).toBe(false)
  })

  it('takes only the exact origin, its port written out, on his networks', () => {
    expect(ok('https://192.168.1.5', 'https://192.168.1.5')).toBe(false)
    expect(ok('https://192.168.1.5:8443', 'https://192.168.1.5:8443')).toBe(true)
    expect(ok('https://nas.local', 'https://nas.local')).toBe(false)
    expect(ok('https://10.0.0.5:443', 'https://10.0.0.5')).toBe(false)
  })

  it('fills nothing for an item saved for a shared hosting or country suffix', () => {
    expect(ok('https://evil.github.io', 'https://github.io')).toBe(false)
    expect(ok('https://x.co.uk', 'https://co.uk')).toBe(false)
    expect(ok('https://me.github.io', 'https://me.github.io')).toBe(true)
    expect(ok('https://evil.github.io', 'https://me.github.io')).toBe(false)
  })

  it('holds a saved port, and the scheme\'s own port when none is saved', () => {
    expect(ok('https://example.com:8443', 'https://example.com')).toBe(false)
    expect(ok('https://example.com:8443', 'https://example.com:8443')).toBe(true)
    expect(ok('https://example.com', 'https://example.com:8443')).toBe(false)
  })

  it('matches an IP address exactly, and a one-label host only for localhost', () => {
    expect(ok('https://8.8.4.4', 'https://8.8.4.4')).toBe(true)
    expect(ok('https://18.8.4.4', 'https://8.8.4.4')).toBe(false)
    expect(ok('https://example.com', 'https://com')).toBe(false)
  })

  it('refuses what is not a web address, or carries a user in it', () => {
    expect(siteOf('javascript:alert(1)')).toBeNull()
    expect(siteOf('file:///etc/passwd')).toBeNull()
    expect(siteOf('https://user:pw@example.com')).toBeNull()
    expect(siteOf('')).toBeNull()
  })

  it('names the page and the saved sites in a refusal, never filling an item with none', () => {
    expect(matchSite('https://admin.fernhill.example', ['https://admin.fernhill.example'], 'Fernhill Admin')).toEqual({ site: 'https://admin.fernhill.example' })
    const other = matchSite('https://fernhill-login.example', ['https://admin.fernhill.example'], 'Fernhill Admin')
    expect('refusal' in other && other.refusal).toMatch(/saved for admin\.fernhill\.example, and this page is https:\/\/fernhill-login\.example/)
    expect(matchSite('https://x.example', [], 'Bare')).toEqual({ refusal: '"Bare" has no saved website, so it signs in nowhere' })
    expect(matchSite('about:blank', ['https://x.example'], 'X')).toHaveProperty('refusal')
    expect(matchSite('http://x.example', ['http://x.example'], 'X')).toEqual({ refusal: 'http://x.example is not https, so nothing is typed' })
  })
})
