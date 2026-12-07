/**
 * The page's stylesheet, checked before the page is drawn. A phone on a poor link once got the page with no styles at
 * all (serif words, no layout, the grid one column), and a load minutes later was styled: the stylesheet's request
 * had failed. A module script runs after the stylesheets before it have loaded or failed, so at the entry the
 * stylesheet's own mark (`--meet-css: 1` on :root, meet.css) says whether it applied. Absent, it is asked for once more
 * with a query that skips any cache; still absent, the page says so in one plain line with Reload, drawn with inline
 * styles alone (the CSP allows them), rather than a page that looks broken.
 */

/** The custom property meet.css sets on :root. */
export const STYLE_MARK = '--meet-css'
/** How long one more try of the stylesheet may take before the page gives up on it. */
export const STYLE_RETRY_MS = 8_000

export type Styles = {
  /** whether the stylesheet applied */
  applied: () => boolean
  /** asks for every stylesheet once more, past any cache; settles once each loaded or failed (or the wait ran out) */
  again: () => Promise<void>
}

/** `ok` the stylesheet applied; `again` it applied on the second try; `failed` it did not. */
export async function ensureStyles(s: Styles): Promise<'ok' | 'again' | 'failed'> {
  if (s.applied()) return 'ok'
  await s.again()
  return s.applied() ? 'again' : 'failed'
}

/** The document's stylesheets, read and asked for again. */
export function documentStyles(doc: Document = document, wait = STYLE_RETRY_MS): Styles {
  return {
    applied: () => getComputedStyle(doc.documentElement).getPropertyValue(STYLE_MARK).trim() === '1',
    again: () =>
      new Promise<void>((done) => {
        const links = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
        let left = links.length
        if (!left) return done()
        for (const old of links) {
          const url = new URL(old.href, doc.baseURI)
          url.searchParams.set('r', String(Date.now()))
          const fresh = doc.createElement('link')
          fresh.rel = 'stylesheet'
          if (old.crossOrigin !== null) fresh.crossOrigin = old.crossOrigin
          let settled = false
          const settle = () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            if (--left === 0) done()
          }
          const timer = setTimeout(settle, wait)
          fresh.addEventListener('load', settle, { once: true })
          fresh.addEventListener('error', settle, { once: true })
          fresh.href = url.href
          old.after(fresh)
        }
      })
  }
}

/** The one line a page with no stylesheet shows: what happened, and Reload. Inline styles alone, in the system's colours. */
export function showStyleFailure(root: HTMLElement): void {
  const doc = root.ownerDocument
  const box = doc.createElement('div')
  box.setAttribute('role', 'alert')
  Object.assign(box.style, { maxWidth: '30rem', margin: '20vh auto 0', padding: '0 16px', font: '16px/1.5 system-ui, -apple-system, sans-serif', color: 'CanvasText' })
  const line = doc.createElement('p')
  line.textContent = 'This page did not load properly.'
  Object.assign(line.style, { margin: '0 0 16px' })
  const press = doc.createElement('button')
  press.type = 'button'
  press.textContent = 'Reload'
  Object.assign(press.style, { font: 'inherit', minHeight: '44px', padding: '0 20px', borderRadius: '8px', border: '1px solid CanvasText', background: 'Canvas', color: 'CanvasText', cursor: 'pointer' })
  press.addEventListener('click', () => doc.defaultView?.location.reload())
  box.append(line, press)
  root.replaceChildren(box)
}
