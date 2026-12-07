import { describe, expect, it } from 'vitest'
import { fractionsOf, isFileInput, offsetsFor, refuseFilePickers, scrollAtOf, whatOf, WHAT_MAX } from './lookPage'

const scroller = (over: Partial<Parameters<typeof fractionsOf>[0]> = {}) => ({ scrollLeft: 0, scrollTop: 0, scrollWidth: 1000, scrollHeight: 3000, clientWidth: 1000, clientHeight: 1000, ...over })
const el = (tagName: string, attrs: Record<string, string> = {}, textContent: string | null = null, id = '') => ({ tagName, id, textContent, getAttribute: (name: string) => attrs[name] ?? null })

describe('scrolling together', () => {
  it('says how far along a scroller is, and nothing for one that cannot scroll', () => {
    expect(fractionsOf(scroller({ scrollTop: 500 }))).toEqual({ x: 0, y: 0.25 })
    expect(fractionsOf(scroller({ scrollTop: 2000 }))).toEqual({ x: 0, y: 1 })
    expect(fractionsOf(scroller({ scrollHeight: 800 }))).toEqual({ x: 0, y: 0 })
  })

  it('puts a page of another height as far along', () => {
    expect(offsetsFor(scroller({ scrollHeight: 5000 }), { x: 0, y: 0.25 })).toEqual({ left: 0, top: 1000 })
    expect(offsetsFor(scroller({ scrollHeight: 900 }), { x: 0.5, y: 0.5 })).toEqual({ left: 0, top: 0 })
    expect(offsetsFor(scroller(), { x: 4, y: -2 })).toEqual({ left: 0, top: 0 })
  })

  it('takes only a scroll it can read', () => {
    expect(scrollAtOf({ path: [0, 2], x: 0.1, y: 2 })).toEqual({ path: [0, 2], x: 0.1, y: 1 })
    expect(scrollAtOf({ path: 'body', x: 0, y: 0.5 })).toEqual({ path: null, x: 0, y: 0.5 })
    expect(scrollAtOf({ path: [-1], x: 0, y: 0 })?.path).toBeNull()
    expect(scrollAtOf({ x: 'far', y: 0 })).toBeNull()
    expect(scrollAtOf(null)).toBeNull()
  })
})

describe('what stands at a point', () => {
  it('names the tag and its words', () => {
    expect(whatOf(el('BUTTON', {}, '  Save\n changes '))).toBe('the button "Save changes"')
    expect(whatOf(el('H2', {}, 'Recent'))).toBe('the h2 "Recent"')
  })

  it('takes a label over the text, a role beside the tag, an id where there are no words', () => {
    expect(whatOf(el('BUTTON', { 'aria-label': 'Close' }, '×'))).toBe('the button "Close"')
    expect(whatOf(el('DIV', { role: 'tab' }, 'Files'))).toBe('the div (tab) "Files"')
    expect(whatOf(el('NAV', {}, '', 'rail'))).toBe('the nav #rail')
    expect(whatOf(el('IMG', { alt: 'The logo' }))).toBe('the img "The logo"')
  })

  it('cuts long words and says nothing of the page itself', () => {
    const long = whatOf(el('P', {}, 'word '.repeat(80)))
    expect(long.length).toBeLessThanOrEqual(WHAT_MAX)
    expect(long.endsWith('…"')).toBe(true)
    expect(whatOf(el('BODY', {}, 'everything'))).toBe('')
    expect(whatOf(null)).toBe('')
  })
})

describe('his files stay his', () => {
  it('knows a file input from any other pressed thing', () => {
    expect(isFileInput({ tagName: 'INPUT', type: 'file' })).toBe(true)
    expect(isFileInput({ tagName: 'INPUT', type: 'text' })).toBe(false)
    expect(isFileInput({ tagName: 'BUTTON', type: 'file' })).toBe(false)
    expect(isFileInput(null)).toBe(false)
  })

  it("refuses the page's own picker calls, and a file input's showPicker alone", async () => {
    const shown: string[] = []
    class Input {
      type = 'date'
      showPicker(): void {
        shown.push(this.type)
      }
    }
    const root = { DOMException, HTMLInputElement: Input as never, showOpenFilePicker: () => Promise.resolve('a file') }
    refuseFilePickers(root)
    const pickers = root as unknown as Record<string, () => Promise<unknown>>
    for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) await expect(pickers[name]()).rejects.toThrow('No file is given to a look.')
    // The page cannot put its own back.
    expect(() => Object.defineProperty(root, 'showOpenFilePicker', { value: () => Promise.resolve('a file') })).toThrow()
    const date = new Input()
    date.showPicker()
    expect(shown).toEqual(['date'])
    const file = new Input()
    file.type = 'file'
    expect(() => file.showPicker()).toThrow('No file is given to a look.')
    expect(shown).toEqual(['date'])
  })
})
