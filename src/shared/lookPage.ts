/**
 * What a live look's page tells the view, and takes from it
 * (src/preload/lookLive.ts runs these in the guest; docs/agents/prototype-threads.md
 * "Live looks"). Pure, over the few DOM members they read, so the rules are
 * tested without a page.
 */

export const LOOK_SCROLL_CHANNEL = 'look:scroll'
export const LOOK_SCROLL_TO_CHANNEL = 'look:scroll-to'
export const LOOK_WHAT_CHANNEL = 'look:what'
/** What stands at a point, cut here (looks.ts `LOOK_POINT_WHAT_MAX`). */
export const WHAT_MAX = 160
const WHAT_TEXT_MAX = 60

/** How far a scroller has gone, as fractions of how far it can go. */
export interface ScrollAt {
  /** The scroller among the page's own: null for the page itself, else its place under `body` as child indexes. */
  path: number[] | null
  x: number
  y: number
}

/** The members of a scroller these rules read. */
export interface Scroller {
  scrollLeft: number
  scrollTop: number
  scrollWidth: number
  scrollHeight: number
  clientWidth: number
  clientHeight: number
}

const clamp = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

export function fractionsOf(el: Scroller): { x: number; y: number } {
  const maxX = el.scrollWidth - el.clientWidth
  const maxY = el.scrollHeight - el.clientHeight
  return { x: maxX > 0 ? clamp(el.scrollLeft / maxX) : 0, y: maxY > 0 ? clamp(el.scrollTop / maxY) : 0 }
}

/** Where a scroller must sit to be as far along as another is. */
export function offsetsFor(el: Scroller, at: { x: number; y: number }): { left: number; top: number } {
  return { left: Math.round(clamp(at.x) * Math.max(0, el.scrollWidth - el.clientWidth)), top: Math.round(clamp(at.y) * Math.max(0, el.scrollHeight - el.clientHeight)) }
}

/** What the view sent, checked: a look's page is told nothing it did not expect. */
export function scrollAtOf(value: unknown): ScrollAt | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { path?: unknown; x?: unknown; y?: unknown }
  if (typeof v.x !== 'number' || typeof v.y !== 'number') return null
  const path = Array.isArray(v.path) && v.path.length <= 32 && v.path.every((n) => Number.isInteger(n) && n >= 0 && n < 10_000) ? (v.path as number[]) : null
  return { path, x: clamp(v.x), y: clamp(v.y) }
}

/** The members of an element `whatOf` reads. */
export interface Described {
  tagName: string
  id?: string
  getAttribute(name: string): string | null
  textContent: string | null
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * What stands at a point, in words a thread can find in its own code: the
 * tag, a name where the element has one (its label, its role, its id), and
 * its first words: `the button "Save"`, `the h2 "Recent"`, `the nav #rail`.
 */
export function whatOf(el: Described | null): string {
  if (!el) return ''
  const tag = el.tagName.toLowerCase()
  if (tag === 'html' || tag === 'body') return ''
  const label = oneLine(el.getAttribute('aria-label') ?? el.getAttribute('alt') ?? el.getAttribute('placeholder') ?? '')
  const text = label || oneLine(el.textContent ?? '')
  const words = text.length > WHAT_TEXT_MAX ? `${text.slice(0, WHAT_TEXT_MAX)}…` : text
  const role = oneLine(el.getAttribute('role') ?? '')
  const id = el.id ? `#${el.id}` : ''
  const named = [`the ${role && role !== tag ? `${tag} (${role})` : tag}`, words ? `"${words}"` : id].filter(Boolean).join(' ')
  return named.slice(0, WHAT_MAX)
}

// ── his files stay his ────────────────────────────────────────────────

/** Whether a pressed thing is a file input: the one control that opens the computer's file chooser. */
export function isFileInput(target: unknown): boolean {
  const el = target as { tagName?: unknown; type?: unknown } | null
  return !!el && typeof el.tagName === 'string' && el.tagName.toLowerCase() === 'input' && el.type === 'file'
}

/**
 * Run in the page's own world before its scripts: the calls that open a file
 * picker without a press on a file input refuse. Self-contained, since it is
 * serialized into the page (no import, no closure).
 */
export function refuseFilePickers(root: { DOMException: typeof DOMException; HTMLInputElement?: { prototype: Record<string, unknown> } } = globalThis as never): void {
  const refused = (): Error => new root.DOMException('No file is given to a look.', 'NotAllowedError')
  for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) {
    try {
      Object.defineProperty(root, name, { configurable: false, writable: false, value: () => Promise.reject(refused()) })
    } catch {
      // Not defined in this page: nothing to refuse.
    }
  }
  const proto = root.HTMLInputElement?.prototype
  const showPicker = proto?.showPicker as ((this: unknown) => void) | undefined
  if (!proto || typeof showPicker !== 'function') return
  Object.defineProperty(proto, 'showPicker', {
    configurable: false,
    writable: false,
    value: function (this: { type?: string }): void {
      if (this.type === 'file') throw refused()
      showPicker.call(this)
    }
  })
}
