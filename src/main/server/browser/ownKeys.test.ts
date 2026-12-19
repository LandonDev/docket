import { describe, expect, it } from 'vitest'
import { agentPressRefusal, leaveKey, windowKey, type KeyInput } from './ownKeys'

const key = (more: Partial<KeyInput>): KeyInput => ({ type: 'keyDown', key: '', code: '', meta: false, control: false, alt: false, shift: false, ...more })

describe('whose a key is', () => {
  it("plays his Docket chords from a page to the window: ⌘W, ⌘1–9, ⌘⇧K, ⌘, and ⌘L, and ⌃Tab", () => {
    expect(windowKey(key({ key: 'w', code: 'KeyW', meta: true }), 'darwin')).toBe(true)
    expect(windowKey(key({ key: 'w', code: 'KeyW', control: true }), 'linux')).toBe(true)
    expect(windowKey(key({ key: '3', code: 'Digit3', meta: true }), 'darwin')).toBe(true)
    expect(windowKey(key({ key: 'K', code: 'KeyK', meta: true, shift: true }), 'darwin')).toBe(true)
    expect(windowKey(key({ key: ',', code: 'Comma', meta: true }), 'darwin')).toBe(true)
    expect(windowKey(key({ key: 'l', code: 'KeyL', meta: true }), 'darwin')).toBe(true)
    expect(windowKey(key({ key: 'Tab', code: 'Tab', control: true }), 'darwin')).toBe(true)
    // the page's own: a plain key, ⌘F, ⌘K with no shift, a key going up
    expect(windowKey(key({ key: 'w', code: 'KeyW' }), 'darwin')).toBe(false)
    expect(windowKey(key({ key: 'f', code: 'KeyF', meta: true }), 'darwin')).toBe(false)
    expect(windowKey(key({ key: 'k', code: 'KeyK', meta: true }), 'darwin')).toBe(false)
    expect(windowKey(key({ type: 'keyUp', key: 'w', code: 'KeyW', meta: true }), 'darwin')).toBe(false)
  })

  it('takes ⌃⌥ alone as his way out of the page', () => {
    expect(leaveKey(key({ key: 'Alt', control: true, alt: true }))).toBe(true)
    expect(leaveKey(key({ key: 'x', control: true, alt: true }))).toBe(false)
  })

  it("never sends an agent's press of his own chords: every one the window would be played, his clipboard, Docket's menu", () => {
    for (const combo of ['super+w', 'super+1', 'super+shift+k', 'super+,', 'super+l', 'ctrl+Tab', 'ctrl+shift+Tab', 'super+v', 'super+c', 'super+q', 'super+shift+w', 'ctrl+`'])
      expect(agentPressRefusal(combo, 'darwin'), combo).toMatch(/his own keys/)
    for (const combo of ['ctrl+w', 'ctrl+1', 'ctrl+shift+k', 'ctrl+,', 'ctrl+l', 'ctrl+Tab', 'ctrl+v', 'ctrl+a', 'super+r']) expect(agentPressRefusal(combo, 'linux'), combo).toMatch(/his own keys/)
    expect(agentPressRefusal('ctrl+w', 'win32')).toMatch(/his own keys/)
  })

  it("sends a page's own keys", () => {
    for (const combo of ['Return', 'Tab', 'shift+Tab', 'Escape', 'Down', 'a', 'alt+Left', 'shift+a']) expect(agentPressRefusal(combo, 'darwin'), combo).toBeNull()
    // a Mac's ⌃A and ⌃E move in a line; Docket binds neither
    expect(agentPressRefusal('ctrl+a', 'darwin')).toBeNull()
    expect(agentPressRefusal('Return', 'linux')).toBeNull()
  })
})
