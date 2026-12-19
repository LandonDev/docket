import type { Modifier } from '@shared/computer/observation'
import { refuse } from './link'

/** Moved from the box service: the modifier bits and keys as DevTools dispatches them. */
export const MODIFIER_BITS: Record<Modifier, number> = { alt: 1, ctrl: 2, super: 4, shift: 8 }

/** A key as DevTools dispatches it. */
export function keyOf(name: string): { key: string; code: string; keyCode: number; text?: string } {
  const named: Record<string, [string, string, number, string?]> = {
    Return: ['Enter', 'Enter', 13, '\r'],
    Tab: ['Tab', 'Tab', 9],
    Escape: ['Escape', 'Escape', 27],
    BackSpace: ['Backspace', 'Backspace', 8],
    Delete: ['Delete', 'Delete', 46],
    space: [' ', 'Space', 32, ' '],
    Up: ['ArrowUp', 'ArrowUp', 38],
    Down: ['ArrowDown', 'ArrowDown', 40],
    Left: ['ArrowLeft', 'ArrowLeft', 37],
    Right: ['ArrowRight', 'ArrowRight', 39],
    Home: ['Home', 'Home', 36],
    End: ['End', 'End', 35],
    Page_Up: ['PageUp', 'PageUp', 33],
    Page_Down: ['PageDown', 'PageDown', 34]
  }
  const n = named[name]
  if (n) return { key: n[0], code: n[1], keyCode: n[2], ...(n[3] ? { text: n[3] } : {}) }
  if (/^F([1-9]|1[0-2])$/.test(name)) return { key: name, code: name, keyCode: 111 + Number(name.slice(1)) }
  if ([...name].length === 1) {
    const up = name.toUpperCase()
    const code = /[a-z]/i.test(name) ? `Key${up}` : /\d/.test(name) ? `Digit${name}` : ''
    return { key: name, code, keyCode: up.charCodeAt(0), text: name }
  }
  return refuse('invalid_key', `"${name}" is not a key this service knows`)
}
