// @vitest-environment jsdom
/**
 * The kit page's script on a page of parts, in a DOM: sort, filter, tabs and the compare line. The page is not
 * framed here, so it copies by itself and opens no picture.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { renderParts } from './render'
import { KIT_SCRIPT } from './runtime'
import { readParts } from './schema'

let listeners: (() => void)[] = []
function mount(parts: unknown) {
  document.body.innerHTML = renderParts(readParts(parts))
  // The script listens on the document; take those listeners off after each test.
  const add = document.addEventListener.bind(document)
  document.addEventListener = ((type: string, fn: EventListener, opts?: boolean) => {
    add(type, fn, opts)
    listeners.push(() => document.removeEventListener(type, fn, opts))
  }) as typeof document.addEventListener
  new Function(KIT_SCRIPT)()
  document.addEventListener = add
}
afterEach(() => {
  for (const off of listeners) off()
  listeners = []
  document.body.innerHTML = ''
})

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as unknown as T
const $$ = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll(s)] as unknown as T[]
const type = (input: HTMLInputElement, value: string) => {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const TABLE = {
  table: {
    columns: ['Build', 'State', { name: 'Waited', end: true }, { name: 'Score', end: true }],
    rows: [
      ['Side column', 'Landed', '42 min', 9.5],
      ['Progress line', 'Landed', '1 hr 5 min', 9],
      ['Overview', 'Needs a pick', '1 hr 53 min', 8.5],
      ['Usage at the side foot', 'Failed', '12 min', null]
    ],
    sort: true,
    filter: true
  }
}
const order = () => $$<HTMLTableRowElement>('tbody tr').map((row) => row.cells[0]!.textContent)

describe('the kit page script', () => {
  it('sorts by a column on a press, turns on a second, by the time a cell says and not its words; empty cells last', () => {
    mount([TABLE])
    const [, state, waited, score] = $$<HTMLButtonElement>('th button')
    waited!.click()
    expect(order()).toEqual(['Usage at the side foot', 'Side column', 'Progress line', 'Overview'])
    expect(waited!.parentElement!.getAttribute('aria-sort')).toBe('ascending')
    waited!.click()
    expect(order()).toEqual(['Overview', 'Progress line', 'Side column', 'Usage at the side foot'])
    expect(waited!.parentElement!.getAttribute('aria-sort')).toBe('descending')
    score!.click()
    expect(order()).toEqual(['Overview', 'Progress line', 'Side column', 'Usage at the side foot'])
    expect(waited!.parentElement!.hasAttribute('aria-sort')).toBe(false)
    score!.click()
    expect(order()).toEqual(['Side column', 'Progress line', 'Overview', 'Usage at the side foot'])
    state!.click()
    expect(order()).toEqual(['Usage at the side foot', 'Side column', 'Progress line', 'Overview'])
  })

  it('filters rows by their words, says when nothing matches, and shows all again', () => {
    mount([TABLE])
    const field = $<HTMLInputElement>('.k-filter input')
    type(field, 'LAND')
    expect($$<HTMLTableRowElement>('tbody tr').filter((row) => !row.hidden).map((row) => row.cells[0]!.textContent)).toEqual(['Side column', 'Progress line'])
    expect($('.k-none').hidden).toBe(true)
    type(field, 'nothing like it')
    expect($('.k-none').hidden).toBe(false)
    type(field, '')
    expect($$<HTMLTableRowElement>('tbody tr').every((row) => !row.hidden)).toBe(true)
    expect($('.k-none').hidden).toBe(true)
  })

  it("filters a board's items and counts what each lane still shows", () => {
    mount([{ board: { filter: true, lanes: [{ lane: 'Waiting', items: [['Overview', 'Needs a pick']] }, { lane: 'Landed', items: ['Side column', 'Progress line'] }] } }])
    type($<HTMLInputElement>('.k-filter input'), 'side')
    expect($$('.k-count').map((count) => count.textContent)).toEqual(['0', '1'])
    expect($$('.k-board li').map((item) => item.hidden)).toEqual([true, false, true])
  })

  it('keeps one panel open: a press or an arrow key opens its own and closes the rest', () => {
    mount([{ tabs: [{ tab: 'Dark', parts: ['One'] }, { tab: 'Light', parts: ['Two'] }, { tab: 'Phone', parts: ['Three'] }] }])
    const tabs = $$<HTMLButtonElement>('[role="tab"]')
    const open = () => $$('[role="tabpanel"]').map((panel) => (panel.hidden ? 0 : 1)).join('')
    expect(open()).toBe('100')
    tabs[1]!.click()
    expect(open()).toBe('010')
    expect(tabs.map((tab) => [tab.getAttribute('aria-selected'), tab.tabIndex])).toEqual([['false', -1], ['true', 0], ['false', -1]])
    tabs[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(open()).toBe('001')
    expect(document.activeElement).toBe(tabs[2])
    tabs[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(open()).toBe('100')
    tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    expect(open()).toBe('001')
  })

  it('moves the line of a picture compare with its range', () => {
    mount([{ compare: { before: { pictures: ['/a/b.png'] }, after: { pictures: ['/a/c.png'] } } }])
    type($<HTMLInputElement>('.k-stage input'), '30')
    expect($('.k-stage').style.getPropertyValue('--at')).toBe('30%')
  })
})
