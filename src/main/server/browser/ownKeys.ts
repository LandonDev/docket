import { parseKeyCombo } from '@shared/computer/observation'
import { keyOf } from './reader/keys'

/**
 * Whose a key is, between a page and Docket's window. A page is its own `webContents`, so main hears its keys first:
 * his own chords are stopped at the page and played to the window, and an agent's key is the page's alone, never his.
 */

export interface KeyInput {
  type: string
  key: string
  code: string
  meta: boolean
  control: boolean
  alt: boolean
  shift: boolean
}

/**
 * A key of Docket's own that he pressed in a page: stopped there and played to the window. The chords a live Office
 * file forwards (src/main/officeLive.ts `forwardedKey`: ⌘W, ⌃Tab, ⌘1–9, ⌘⇧K, ⌘,) and ⌘L for the pane's address.
 */
export function windowKey(input: KeyInput, platform: NodeJS.Platform): boolean {
  if (input.type !== 'keyDown') return false
  if (input.code === 'Tab' || input.key === 'Tab') return input.control && !input.meta && !input.alt
  const mod = platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
  if (!mod || input.alt) return false
  const key = input.key.toLowerCase()
  if (input.code === 'KeyW' || key === 'w') return !input.shift
  if (/^Digit[1-9]$/.test(input.code)) return !input.shift
  if (input.code === 'KeyK' || key === 'k') return input.shift
  if (input.code === 'Comma' || input.key === ',') return !input.shift
  if (input.code === 'KeyL' || key === 'l') return !input.shift
  return false
}

/** ⌃⌥ alone: he sends the keyboard from the page back to Docket (DESIGN.md "Live browser"). */
export const leaveKey = (input: KeyInput): boolean => input.type === 'keyDown' && input.control && input.alt && (input.key === 'Control' || input.key === 'Alt')

/**
 * Why an agent's `press` is not sent, or null. His chords are never an agent's: anything with the command key (⌘ on a
 * Mac, Ctrl elsewhere, and the Windows key anywhere) is Docket's menu or his clipboard (⌘V would paste what he copied
 * into a page the thread then reads), and ⌃Tab and ⌃` are Docket's on every platform. Every accelerator of the menu
 * (src/shared/menuTree.ts) carries one of these, so a pressed key can open, close or change nothing of his.
 */
export function agentPressRefusal(combo: string, platform: NodeJS.Platform): string | null {
  const { modifiers, key } = parseKeyCombo(combo)
  const has = (m: string): boolean => (modifiers as string[]).includes(m)
  const k = keyOf(key)
  const asInput: KeyInput = { type: 'keyDown', key: k.key, code: k.code, meta: has('super'), control: has('ctrl'), alt: has('alt'), shift: has('shift') }
  const command = has('super') || (platform !== 'darwin' && has('ctrl'))
  const docket = has('ctrl') && (key === 'Tab' || key === '`' || key === 'grave')
  if (!command && !docket && !windowKey(asInput, platform)) return null
  return `${combo} is one of his own keys (Docket's menu, his clipboard), so a page is never sent it; use fill, type or a click`
}
