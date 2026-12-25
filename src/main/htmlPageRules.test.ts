import { describe, expect, it } from 'vitest'
import { outsideAddress, pageAddress, pageAt, pageNavigationAllowed, pagePermission, pageRequestAllowed, Presses, PRESS_MS, protocolRelative, walledPolicy } from './htmlPageRules'

const id = 'a'.repeat(32)
const facts = { own: (url: string) => url.includes('docket.example'), self: () => false, near: () => false }

describe('an address', () => {
  it('names one view and one file, whatever its name holds', () => {
    const url = pageAddress(id, 'a folder/100% # done?.html')
    expect(pageAt(url)).toEqual({ id, path: 'a folder/100% # done?.html' })
    expect(pageAt(`${url}?x=1#top`)?.path).toBe('a folder/100% # done?.html')
  })
  it('is no page of ours in any other shape', () => {
    for (const url of [`https://${id}/x`, 'docket-page://short/x', `docket-page://u:p@${id}/x`, 'nonsense', `docket-page://${id}/%E0%A4%A`]) expect(pageAt(url), url).toBeNull()
  })
  it('written as `//site` is the web over https', () => {
    expect(protocolRelative('docket-page://cdn.example.com/lib.js?v=2')).toBe('https://cdn.example.com/lib.js?v=2')
    expect(protocolRelative(pageAddress(id, 'a.js'))).toBeNull()
  })
})

describe('a request', () => {
  it('reaches its own files and the public web', () => {
    for (const url of [pageAddress(id, 'a.css'), 'https://cdn.example.com/x.js', 'wss://live.example.com/', 'http://example.com/', 'data:text/css,a{}', `blob:docket-page://${id}/x`, 'docket-page://cdn.example.com/x.js']) expect(pageRequestAllowed(url, true, facts), url).toBe(true)
  })
  it('never reaches this computer, his networks, Docket or a scheme of the app', () => {
    for (const url of [
      'http://127.0.0.1:8787/', 'http://localhost:5173/', 'ws://localhost:9000/', 'http://[::1]:80/', 'http://0.0.0.0/', 'http://2130706433/', 'http://192.168.1.1/', 'http://10.0.0.2/', 'http://100.100.1.1/', 'http://169.254.169.254/latest', 'https://docket.example/ui',
      'tempcode-app://app/index.html', 'tempcode-asset://file/x/y', 'file:///etc/passwd', 'chrome://settings', 'devtools://devtools', 'docket-page://10.0.0.2/x', 'ftp://example.com/'
    ])
      expect(pageRequestAllowed(url, true, facts), url).toBe(false)
  })
  it('of a page with no web reaches its own files alone', () => {
    expect(pageRequestAllowed(pageAddress(id, 'a.css'), false, facts)).toBe(true)
    for (const url of ['https://cdn.example.com/x.js', 'wss://live.example.com/', 'docket-page://cdn.example.com/x.js']) expect(pageRequestAllowed(url, false, facts), url).toBe(false)
    expect(walledPolicy(id)).toContain(`default-src docket-page://${id} data: blob:`)
  })
})

describe('leaving the page', () => {
  it('its frame goes to its own pages alone', () => {
    expect(pageNavigationAllowed(pageAddress(id, 'two.html'), id)).toBe(true)
    for (const url of [pageAddress('b'.repeat(32), 'two.html'), 'https://example.com/', 'about:blank', 'data:text/html,x', 'file:///x', 'tempcode-app://app/']) expect(pageNavigationAllowed(url, id), url).toBe(false)
  })
  it('a link out is a web or mail address, never this computer or another app', () => {
    expect(outsideAddress('https://example.com/a', facts)).toBe('https://example.com/a')
    expect(outsideAddress('mailto:a@example.com', facts)).toBe('mailto:a@example.com')
    for (const url of ['http://localhost:3000/', 'https://docket.example/', 'file:///x', 'vscode://file/x', 'tempcode://thread/x', 'javascript:alert(1)']) expect(outsideAddress(url, facts), url).toBeNull()
  })
})

describe('his press', () => {
  it('opens one thing, soon after it, and nothing opens without it', () => {
    let now = 0
    const presses = new Presses(() => now)
    expect(presses.take()).toBe(false)
    expect(presses.recent()).toBe(false)
    presses.pressed()
    expect(presses.take()).toBe(true)
    expect(presses.take()).toBe(false)
    presses.pressed()
    now += PRESS_MS
    expect(presses.take()).toBe(false)
  })
  it('lets the page write the clipboard and nothing else', () => {
    expect(pagePermission('clipboard-sanitized-write', true)).toBe(true)
    expect(pagePermission('clipboard-sanitized-write', false)).toBe(false)
    for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read', 'fullscreen', 'display-capture', 'midi', 'hid', 'usb', 'openExternal', 'fileSystem']) expect(pagePermission(permission, true), permission).toBe(false)
  })
})
