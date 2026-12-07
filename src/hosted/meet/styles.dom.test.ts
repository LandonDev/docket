// @vitest-environment jsdom
/**
 * The stylesheet's check before the page is drawn (styles.ts): a stylesheet that applied draws the page; one that did
 * not is asked for once more past any cache; still absent, the page is one plain line with Reload.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentStyles, ensureStyles, showStyleFailure } from './styles'

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.documentElement.style.removeProperty('--meet-css')
})

describe('the stylesheet’s check', () => {
  it('draws at once when the stylesheet applied, and asks nothing more', async () => {
    const again = vi.fn(async () => {})
    expect(await ensureStyles({ applied: () => true, again })).toBe('ok')
    expect(again).not.toHaveBeenCalled()
  })

  it('asks once more when it did not, and says whether that applied', async () => {
    let ok = false
    const again = vi.fn(async () => void (ok = true))
    expect(await ensureStyles({ applied: () => ok, again })).toBe('again')
    expect(again).toHaveBeenCalledTimes(1)
    expect(await ensureStyles({ applied: () => false, again: async () => {} })).toBe('failed')
  })

  it('reads the stylesheet’s own mark', () => {
    expect(documentStyles().applied()).toBe(false)
    document.documentElement.style.setProperty('--meet-css', '1')
    expect(documentStyles().applied()).toBe(true)
  })

  it('asks for each stylesheet again past any cache, and settles once each loaded or failed', async () => {
    document.head.innerHTML = '<link rel="stylesheet" crossorigin href="/w/hosted/assets/meet-abc.css"><link rel="stylesheet" href="/w/hosted/assets/more-def.css?v=1">'
    let settled = false
    const done = documentStyles().again().then(() => void (settled = true))
    const fresh = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].slice(-2)
    expect(document.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(4)
    const hrefs = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((l) => new URL(l.href))
    expect(hrefs.filter((u) => u.searchParams.has('r'))).toHaveLength(2)
    expect(hrefs.find((u) => u.pathname.endsWith('more-def.css') && u.searchParams.has('r'))!.searchParams.get('v')).toBe('1')
    const again = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter((l) => new URL(l.href).searchParams.has('r'))
    expect(again.find((l) => l.href.includes('meet-abc'))!.crossOrigin).toBe('')
    again[0]!.dispatchEvent(new Event('load'))
    await Promise.resolve()
    expect(settled).toBe(false)
    again[1]!.dispatchEvent(new Event('error'))
    await done
    expect(settled).toBe(true)
    expect(fresh).toHaveLength(2)
  })

  it('gives up on a try that never answers', async () => {
    vi.useFakeTimers()
    try {
      document.head.innerHTML = '<link rel="stylesheet" href="/w/hosted/assets/meet-abc.css">'
      const done = documentStyles(document, 50).again()
      await vi.advanceTimersByTimeAsync(60)
      await expect(done).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says the page did not load, with Reload, when it never applied', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>half a page</p>'
    document.body.append(root)
    showStyleFailure(root)
    expect(root.querySelector('[role="alert"]')!.textContent).toBe('This page did not load properly.Reload')
    expect(root.querySelector('button')!.textContent).toBe('Reload')
    expect(root.querySelector('button')!.style.minHeight).toBe('44px')
  })
})
