/** What a key is to the guest's `before-input-event` (Electron's `Input`, the fields read here). */
export interface LiveInput {
  type: string
  key: string
  code: string
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
  isAutoRepeat?: boolean
}

/**
 * The guest's keys that are TempCode's, not Word's (docs/agents/work-office-live.md "Keys and menus"): Close Tab,
 * the tab chords (⌃Tab, ⌃⇧Tab, ⌘1 to ⌘9), Search Work, Settings, and Escape while the tab fills the window. Each is
 * stopped at the guest and played to the window's page as the same keydown. Every other key is Word's: ⌘S, ⌘F, ⌘P,
 * ⌘Z, ⌘B, ⌘K and the arrows among them.
 */
export function forwardedKey(input: LiveInput, platform: NodeJS.Platform, fullWindow: boolean): boolean {
  if (input.type !== 'keyDown') return false
  const mod = platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
  if (input.key === 'Escape') return fullWindow && !input.meta && !input.control && !input.alt && !input.shift
  if (input.code === 'Tab' || input.key === 'Tab') return input.control && !input.meta && !input.alt
  if (!mod || input.alt) return false
  if (input.code === 'KeyW' || input.key.toLowerCase() === 'w') return !input.shift
  if (/^Digit[1-9]$/.test(input.code)) return !input.shift
  if (input.code === 'KeyK' || input.key.toLowerCase() === 'k') return input.shift
  if (input.code === 'Comma' || input.key === ',') return !input.shift
  return false
}

/** The keydown the page is played for a forwarded key. */
export function keyInit(input: LiveInput): { key: string; code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean } {
  return { key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt }
}
