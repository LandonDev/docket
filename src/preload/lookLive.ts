import { contextBridge, ipcRenderer } from 'electron'
import { LOOK_SCROLL_CHANNEL, LOOK_SCROLL_TO_CHANNEL, LOOK_WHAT_CHANNEL, fractionsOf, isFileInput, offsetsFor, refuseFilePickers, scrollAtOf, whatOf, type ScrollAt } from '../shared/lookPage'

/**
 * A live look's one preload (src/main/lookLive.ts registers it on each look session). It tells the view that holds
 * the guest how far the page has scrolled, moves the page when a look beside it scrolls, and says what stands at a
 * point he pressed. It exposes nothing to the page and reads no word of it but the element at that point.
 *
 * It also keeps his files from the page, in every frame of it: no file chooser opens from a look (a press on a file
 * input does nothing, the page's own picker calls refuse), and a file dropped on a look is not handed to it. A look
 * is a picture of an interface, never a place a file of this computer goes.
 */

// The page's own ways to a file picker, refused in its world before its scripts run.
contextBridge.executeInMainWorld({ func: refuseFilePickers })
// A press on a file input, his or the page's own `click()`, opens nothing; a dropped file stays his.
window.addEventListener(
  'click',
  (event) => {
    if (isFileInput(event.target)) event.preventDefault()
  },
  { capture: true }
)
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(
    type,
    (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true }
  )
}

if (window === window.top) {
  /** The scrolls this preload made itself are not told back: two looks would chase each other. */
  let quietUntil = 0
  let frame = 0
  let last: Element | Document | null = null

  const pathOf = (el: Element): number[] | null => {
    const path: number[] = []
    let at: Element | null = el
    while (at && at !== document.body) {
      const parent: Element | null = at.parentElement
      if (!parent) return null
      path.unshift(Array.prototype.indexOf.call(parent.children, at))
      at = parent
    }
    return at ? path : null
  }

  const find = (path: number[]): Element | null => {
    let at: Element | null = document.body
    for (const index of path) at = at?.children[index] ?? null
    return at
  }

  const page = (): Element => document.scrollingElement ?? document.documentElement

  const tell = (): void => {
    frame = 0
    const target = last
    last = null
    if (!target || performance.now() < quietUntil) return
    const own = target === document || target === page() || target === document.body
    const el = own ? page() : (target as Element)
    const path = own ? null : pathOf(el)
    if (!own && !path) return
    ipcRenderer.sendToHost(LOOK_SCROLL_CHANNEL, { path, ...fractionsOf(el) } satisfies ScrollAt)
  }

  window.addEventListener(
    'scroll',
    (event) => {
      last = event.target as Element | Document
      if (!frame) frame = requestAnimationFrame(tell)
    },
    { capture: true, passive: true }
  )

  ipcRenderer.on(LOOK_SCROLL_TO_CHANNEL, (_event, value: unknown) => {
    const at = scrollAtOf(value)
    if (!at) return
    // The same scroller where this page has one in that place; the page itself otherwise.
    const named = at.path ? find(at.path) : null
    const el = named && (named.scrollHeight > named.clientHeight || named.scrollWidth > named.clientWidth) ? named : page()
    quietUntil = performance.now() + 120
    el.scrollTo(offsetsFor(el, at))
  })

  ipcRenderer.on(LOOK_WHAT_CHANNEL, (_event, id: unknown, x: unknown, y: unknown) => {
    if (typeof id !== 'number' || typeof x !== 'number' || typeof y !== 'number') return
    const el = document.elementFromPoint(Math.min(1, Math.max(0, x)) * window.innerWidth, Math.min(1, Math.max(0, y)) * window.innerHeight)
    ipcRenderer.sendToHost(LOOK_WHAT_CHANNEL, id, whatOf(el))
  })
}
