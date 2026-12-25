/**
 * What jsdom lacks and the renderer uses unguarded. Loaded as the `dom`
 * project's setup file (vitest.config.ts), so every *.dom.test.tsx gets it.
 *
 * None of these do anything: `matchMedia` never matches, observers never
 * fire, `animate` finishes at once, highlights are a plain Map. A test
 * that needs one of them to behave must drive it itself — this file only
 * keeps a mount from throwing.
 */

import { configure } from '@testing-library/react'
import { afterEach, beforeAll } from 'vitest'

// How long `findBy…` and `waitFor` look for a thing before they call it missing. They end the moment it is there, so this
// costs a passing test nothing; the library's own second is less than a page's first draw on a busy computer.
configure({ asyncUtilTimeout: 5_000 })

// The app's own modules are imported in this hook, never at the top. bones.tsx and markdownBody.ts ask for their chunks as
// they load, and an import still under way when the test file's `vi.mock`s are read registers those mocks a second time:
// vitest drops the first mock of each, so the test holds one `vi.fn()` and the module under test calls another. A busy
// computer lost nine files to it in one run. The hook runs once the test file is read, its mocks in place.
//
// Skullet rides a chunk of its own (components/bones.tsx): in hand before a file's first test, as it is in the window
// before any bones are due, so a region draws its bones in the commit that mounts it. The markdown renderer too
// (surfaces/markdownBody.ts), so a row draws its markdown in the commit that mounts it.
let forgetReturnWindow: (newWindow?: boolean) => void = () => {}
beforeAll(async () => {
  const [bones, markdown, record] = await Promise.all([import('../components/bones'), import('../surfaces/markdownBody'), import('../work/shell/returnRecord')])
  if ('forgetReturnWindow' in record) forgetReturnWindow = record.forgetReturnWindow
  // A test may mock one of them whole, with no chunk to wait for.
  await Promise.all(['bonesReady' in bones && bones.bonesReady(), 'markdownBodyReady' in markdown && markdown.markdownBodyReady()])
  // Reading the modules is the time here, as a test file's own imports are, which no limit holds.
}, 120_000)

type Listener = (event: Event) => void

if (typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false
    }) as MediaQueryList
}

// A custom property (`--ring`) read off a computed style. jsdom asks every ancestor, and each of them every one of its own
// again: twice the work a level, 75 of the 99 s of one file's tests. Where no sheet on the page names it, the answer is
// the nearest style attribute's.
const computed = window.getComputedStyle.bind(window)
window.getComputedStyle = (element, pseudo) => {
  const style = computed(element, pseudo)
  const read = style.getPropertyValue.bind(style)
  style.getPropertyValue = (name) => {
    if (!name.startsWith('--') || [...document.styleSheets].some((sheet) => sheet.ownerNode?.textContent?.includes(name))) return read(name)
    for (let at: Element | null = element; at; at = at.parentElement) {
      const own = (at as HTMLElement).style?.getPropertyValue(name)
      if (own) return own.includes('var(') ? read(name) : own
    }
    return ''
  }
  return style
}

// Base UI's popups read their running animations; jsdom has none. The flag keeps every popup's exit as immediate as it was without
// getAnimations (Base UI's own switch for tests).
if (typeof Element.prototype.getAnimations !== 'function') {
  Element.prototype.getAnimations = () => []
}
;(globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true

if (typeof Element.prototype.animate !== 'function') {
  Element.prototype.animate = function animate(): Animation {
    const listeners = new Map<string, Set<Listener>>()
    const anim = {
      playState: 'finished',
      currentTime: 0,
      playbackRate: 1,
      onfinish: null as Listener | null,
      oncancel: null as Listener | null,
      finished: Promise.resolve(),
      ready: Promise.resolve(),
      play: () => {},
      pause: () => {},
      cancel: () => {},
      finish: () => {},
      reverse: () => {},
      commitStyles: () => {},
      persist: () => {},
      updatePlaybackRate: () => {},
      addEventListener: (type: string, fn: Listener) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: Listener) => {
        listeners.get(type)?.delete(fn)
      },
      dispatchEvent: () => false
    }
    return anim as unknown as Animation
  }
}

class NoopObserver {
  /** Tells nothing, ever: a reader that waits for an observer's first word reads at once instead (components/tip.tsx). */
  static readonly inert = true
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): never[] {
    return []
  }
}

if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = NoopObserver as unknown as typeof ResizeObserver
}
if (typeof globalThis.IntersectionObserver !== 'function') {
  globalThis.IntersectionObserver = NoopObserver as unknown as typeof IntersectionObserver
}

// CSS.highlights: the composer paints `/skill` and `@file` runs through it.
// A Map keyed by name is enough for tests to see what would be painted.
if (typeof globalThis.Highlight !== 'function') {
  class Highlight {
    readonly ranges: Range[]
    constructor(...ranges: Range[]) {
      this.ranges = ranges
    }
  }
  globalThis.Highlight = Highlight as unknown as typeof globalThis.Highlight
}
const css = (globalThis.CSS ?? (globalThis.CSS = {} as typeof CSS)) as unknown as {
  highlights?: Map<string, Highlight>
}
if (!css.highlights) css.highlights = new Map()

// The dom suite is the desktop window: preload has set `window.api` there,
// and lib/native.ts switches to the browser stand-in (lib/nativeWeb.ts)
// only when it is absent. Tests that need the bridge mock its members
// themselves; web mode is covered by lib/nativeWeb.test.ts.
if (!("api" in window)) {
  Object.defineProperty(window, "api", { value: {}, configurable: true, writable: true });
}
// Every rail mounts the Masters mark (lib/masters.ts): here, as at /ui (lib/nativeWeb.ts), its feed answers nothing.
// A test of the Masters page sets its own.
;(window as unknown as { api: Record<string, unknown> }).api.masters ??= { watch: () => undefined, ack: () => undefined }

// Where he was in each Work workspace is kept in storage (lib/workReturn.ts): one test's moves are never the next one's start.
afterEach(() => {
  globalThis.localStorage?.removeItem('work.return.v1')
  forgetReturnWindow(true)
})
