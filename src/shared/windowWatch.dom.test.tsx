import { afterEach, describe, expect, it } from 'vitest'
import { PAGE_PROBE, safeWords } from './windowWatch'

/** The probe as the page runs it: main sends this text and nothing else. */
// eslint-disable-next-line no-eval
const probePage = (): string => (0, eval)(PAGE_PROBE) as string

afterEach(() => {
  document.body.innerHTML = ''
  document.body.removeAttribute('style')
})

describe('what a page says lies in and over it', () => {
  it('counts modals, inert parts, guests and frames, and reads the pointer lock, with no text of the page', () => {
    document.body.innerHTML = `
      <div id="root" inert aria-hidden="true"><p>Secret thread title</p><div aria-busy="true"></div></div>
      <div role="dialog" data-slot="dialog-content" title="Another secret">Words</div>
      <webview></webview><iframe></iframe><iframe></iframe>`
    document.body.style.pointerEvents = 'none'
    const said = probePage()
    expect(said).toContain('modal=1')
    expect(said).toContain('inert=1')
    expect(said).toContain('hidden=1')
    expect(said).toContain('pointer=none/')
    expect(said).toContain('busy=1')
    expect(said).toContain('webviews=1[')
    expect(said).toContain('iframes=2[')
    expect(said).toContain('focus=body')
    expect(said).not.toMatch(/[Ss]ecret|Words/)
  })

  it('names what is on top at five points of the window by tag, role, slot and box', () => {
    const cover = document.createElement('div')
    cover.setAttribute('role', 'presentation')
    cover.setAttribute('data-slot', 'dialog-backdrop')
    cover.style.position = 'fixed'
    cover.style.zIndex = '50'
    document.body.append(cover)
    const real = document.elementFromPoint
    document.elementFromPoint = () => cover
    try {
      expect(probePage()).toContain('top=div.role:presentation.slot:dialog-backdrop.fixed.z:50@0,0,0x0')
    } finally {
      document.elementFromPoint = real
    }
  })

  it('is plain text that needs nothing of the app, so a bundled main sends what the page can run', () => {
    expect(typeof PAGE_PROBE).toBe('string')
    // no helper of a bundler, no import, no name from outside the probe
    expect(PAGE_PROBE).not.toMatch(/__name|require\(|import\(/)
    expect(new Function(`return ${PAGE_PROBE}`)()).toContain('modal=0')
  })
})

describe('words for a log line', () => {
  it('keeps ids, methods and numbers and turns anything else to _', () => {
    expect(safeWords('front=tab-switch:abc_123@4s pending=batch.board,session.focus running=63')).toBe('front=tab-switch:abc_123@4s pending=batch.board,session.focus running=63')
    expect(safeWords('title "Fix the thing" <b>\n next')).toBe('title _Fix the thing_ _b_ next')
    expect(safeWords('x'.repeat(900))).toHaveLength(600)
    expect(safeWords(undefined)).toBe('')
  })
})
