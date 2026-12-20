import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { declarations, resolve, themes } from '../renderer/src/lib/colourMath'
import { FREE_PAGE_GUIDE } from './pageKit/guide'
import {
  readHtmlRenderCopyRequest,
  readHtmlRenderPictureRequest,
  DEFAULT_TOKENS,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_THEME_VARIABLES,
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderPageUrl,
  htmlRenderReferencesEqual,
  htmlRenderTheme,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  injectHtmlRenderBootstrap,
  readHtmlRenderContentHeight,
  readHtmlRenderEscape,
  readHtmlRenderLinkRequest,
  readHtmlRenderReference, ESCAPE_SCRIPT, withEscapeRelay } from './htmlRender'

const reference = { sessionId: 'thread-abc', pageId: 'page123', title: 'Chart', height: 420 }

describe('injectHtmlRenderBootstrap', () => {
  it("puts the theme ahead of the page's own head content", () => {
    const html =
      '<!doctype html><html><head><style>:root{--background:red}</style></head><body>x</body></html>'
    const injected = injectHtmlRenderBootstrap(html)
    const themeAt = injected.indexOf('<style id="tc-theme">')
    expect(themeAt).toBeGreaterThan(injected.indexOf('<head>'))
    expect(themeAt).toBeLessThan(injected.indexOf(':root{--background:red}'))
    expect(injected).toContain('<meta charset="utf-8">')
    expect(injected).toContain('name="viewport"')
  })

  it('wraps a document with <html> but no head, and one with only a doctype', () => {
    expect(injectHtmlRenderBootstrap('<html><body>x</body></html>')).toMatch(
      /^<html><head><meta charset="utf-8">.*<\/head><body>x<\/body><\/html>$/s
    )
    expect(injectHtmlRenderBootstrap('<!doctype html><p>x</p>')).toMatch(
      /^<!doctype html><head>.*<\/head><p>x<\/p>$/s
    )
  })

  it('wraps fragments without a head and keeps existing meta tags', () => {
    const fragment =
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><p>hi</p>'
    const injected = injectHtmlRenderBootstrap(fragment)
    expect(injected.startsWith('<!doctype html><head>')).toBe(true)
    expect(injected.match(/charset/g)).toHaveLength(1)
    expect(injected.match(/name="viewport"/g)).toHaveLength(1)
    expect(injected.endsWith('<p>hi</p>')).toBe(true)
  })

  it.each(['textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext'])(
    'keeps the bootstrap outside %s content',
    (tag) => {
      const fragment = `<${tag}><head><meta name="viewport"></head></${tag}>`
      const injected = injectHtmlRenderBootstrap(fragment)
      expect(injected.startsWith('<!doctype html><head>')).toBe(true)
      expect(injected.indexOf('<style id="tc-theme">')).toBeLessThan(injected.indexOf(`<${tag}>`))
      expect(injected).toContain('<meta name="viewport" content="width=device-width')
      expect(injected.endsWith(fragment)).toBe(true)
    }
  )

  it.each([
    '<template><head><meta name="viewport"></head></template>',
    '<template><template>inner</template><head><meta name="viewport"></head></template>'
  ])('keeps the bootstrap outside inert template content: %s', (fragment) => {
    const injected = injectHtmlRenderBootstrap(fragment)
    expect(injected.startsWith('<!doctype html><head>')).toBe(true)
    expect(injected.indexOf('<style id="tc-theme">')).toBeLessThan(injected.indexOf('<template>'))
    expect(injected).toContain('<meta name="viewport" content="width=device-width')
    expect(injected.endsWith(fragment)).toBe(true)
  })

  it('ignores tags written inside comments and scripts', () => {
    const html =
      '<!-- copy <head> and <meta name="viewport"> here --><html><head>' +
      '<script>const tag = \'<meta name="viewport">\';</script></head><body>x</body></html>'
    const injected = injectHtmlRenderBootstrap(html)
    expect(injected.indexOf('<style id="tc-theme">')).toBeGreaterThan(
      injected.indexOf('<html><head>')
    )
    expect(injected).toContain('<meta name="viewport" content="width=device-width')
  })
})

describe('readHtmlRenderLinkRequest', () => {
  it('accepts only http(s) URLs in an MCP Apps ui/open-link request', () => {
    const link = (url: unknown) => ({
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/open-link',
      params: { url }
    })
    expect(readHtmlRenderLinkRequest(link('https://example.com/a'))).toEqual({
      id: 1,
      url: 'https://example.com/a'
    })
    expect(readHtmlRenderLinkRequest(link('javascript:alert(1)'))).toBeUndefined()
    expect(readHtmlRenderLinkRequest(link('file:///etc/passwd'))).toBeUndefined()
    expect(
      readHtmlRenderLinkRequest({
        jsonrpc: '2.0',
        method: 'ui/open-link',
        params: { url: 'https://example.com' }
      })
    ).toBeUndefined()
  })
})

describe('readHtmlRenderEscape', () => {
  it('reads only a tc/escape notification', () => {
    expect(readHtmlRenderEscape({ jsonrpc: '2.0', method: 'tc/escape' })).toBe(true)
    expect(readHtmlRenderEscape({ method: 'tc/escape' })).toBe(false)
    expect(readHtmlRenderEscape({ jsonrpc: '2.0', method: 'ui/open-link' })).toBe(false)
    expect(readHtmlRenderEscape('tc/escape')).toBe(false)
    expect(readHtmlRenderEscape(null)).toBe(false)
  })
})

describe('the bootstrap passes Escape up', () => {
  /** Runs the injected script against a framed page's stand-in window and returns its keydown handler. */
  const framed = () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(injectHtmlRenderBootstrap('<p>x</p>'))![1]!
    const keydown: ((e: unknown) => void)[] = []
    const posted: unknown[] = []
    const win = {
      parent: { postMessage: (data: unknown) => posted.push(data) },
      addEventListener: (type: string, f: (e: unknown) => void, capture?: boolean) => {
        // Capture phase: a page control's stopPropagation cannot keep Escape from the relay.
        if (type === 'keydown' && capture === true) keydown.push(f)
      }
    }
    const doc = { getElementById: () => ({ textContent: '' }), addEventListener: () => {} }
    new Function('window', 'document', 'location', 'history', script)(win, doc, { hash: '' }, {})
    return { keydown, posted }
  }

  it('posts tc/escape for an Escape the page left alone, and nothing for one it took or another key', () => {
    vi.useFakeTimers()
    try {
      const { keydown, posted } = framed()
      expect(keydown).toHaveLength(1)
      keydown[0]!({ key: 'Escape', defaultPrevented: false })
      keydown[0]!({ key: 'Escape', defaultPrevented: true })
      keydown[0]!({ key: 'Enter', defaultPrevented: false })
      vi.runAllTimers()
      expect(posted).toEqual([{ jsonrpc: '2.0', method: 'tc/escape' }])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('withEscapeRelay', () => {
  it('gives a page saved before the bootstrap the Escape relay once, before </head>, else </body>, else first; never inside a comment or a script', () => {
    const old = '<!doctype html><html><head><title>t</title></head><body><p>x</p></body></html>'
    const relayed = withEscapeRelay(old)
    expect(relayed).toBe(`<!doctype html><html><head><title>t</title>${ESCAPE_SCRIPT}</head><body><p>x</p></body></html>`)
    expect(withEscapeRelay(relayed)).toBe(relayed)
    expect(withEscapeRelay('<html><body><p>x</p></body></html>')).toBe(`<html><body><p>x</p>${ESCAPE_SCRIPT}</body></html>`)
    expect(withEscapeRelay('<p>bare</p>')).toBe(`${ESCAPE_SCRIPT}<p>bare</p>`)
    expect(withEscapeRelay('<!-- </head> --><script>var s = "</head>"</script><p>y</p></body>')).toBe(
      `<!-- </head> --><script>var s = "</head>"</script><p>y</p>${ESCAPE_SCRIPT}</body>`
    )
    // A page the bootstrap already relays is left as it is.
    const fresh = injectHtmlRenderBootstrap('<p>x</p>')
    expect(withEscapeRelay(fresh)).toBe(fresh)
  })

  it('posts tc/escape from the relay alone for an Escape the page left alone, nothing when it took it or outside a frame', () => {
    vi.useFakeTimers()
    try {
      const script = /<script id="tc-escape">([\s\S]*?)<\/script>/.exec(ESCAPE_SCRIPT)![1]!
      const keydown: ((e: unknown) => void)[] = []
      const posted: unknown[] = []
      const win = {
        parent: { postMessage: (data: unknown) => posted.push(data) },
        addEventListener: (type: string, f: (e: unknown) => void, capture?: boolean) => {
          if (type === 'keydown' && capture === true) keydown.push(f)
        }
      }
      new Function('window', script)(win)
      expect(keydown).toHaveLength(1)
      keydown[0]!({ key: 'Escape', defaultPrevented: false })
      keydown[0]!({ key: 'Escape', defaultPrevented: true })
      keydown[0]!({ key: 'Enter', defaultPrevented: false })
      vi.runAllTimers()
      expect(posted).toEqual([{ jsonrpc: '2.0', method: 'tc/escape' }])
      const top = { addEventListener: () => keydown.push(() => {}) }
      ;(top as { parent?: unknown }).parent = top
      new Function('window', script)(top)
      expect(keydown).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('readHtmlRenderContentHeight', () => {
  it('reads only the height of an MCP Apps size-changed notification', () => {
    const notification = (params: unknown) => ({
      jsonrpc: '2.0',
      method: 'ui/notifications/size-changed',
      params
    })
    expect(readHtmlRenderContentHeight(notification({ height: 412 }))).toBe(412)
    expect(readHtmlRenderContentHeight(notification({ height: '412' }))).toBe(undefined)
    expect(readHtmlRenderContentHeight(notification({ height: 0 }))).toBe(undefined)
    expect(readHtmlRenderContentHeight({ ...notification({ height: 412 }), method: 'x' })).toBe(
      undefined
    )
  })
})

describe('htmlRenderTheme', () => {
  it('yields every documented variable with values the bootstrap keeps whole', () => {
    const theme = htmlRenderTheme(DEFAULT_TOKENS.dark, 'dark')
    for (const name of HTML_RENDER_THEME_VARIABLES) expect(theme.variables[name]).toMatch(/^[^;{}<>]+$/)
    // Every variable the free page's guide names is one the page has.
    for (const [name] of FREE_PAGE_GUIDE.matchAll(/--[a-z0-9-]+[a-z0-9]/g))
      expect(HTML_RENDER_THEME_VARIABLES.some((variable) => variable.startsWith(name))).toBe(true)
    expect(theme.variables['--background']).toBe(DEFAULT_TOKENS.dark.background)
    // The app's own surfaces and chart series, not mixes of the foreground.
    expect(theme.variables['--card']).toBe(DEFAULT_TOKENS.dark.card)
    expect(theme.variables['--muted']).toBe(DEFAULT_TOKENS.dark.muted)
    expect(theme.variables['--chart-1']).toBe(DEFAULT_TOKENS.dark.chart1)
    expect(theme.variables['--radius']).toBe('8px')
    expect(theme.variables['--text-sm']).toBe('13px')
    expect(theme.variables['--leading-sm']).toBe('20px')
  })

  it('keeps every name an older page used', () => {
    const old = ['--background', '--foreground', '--muted', '--muted-foreground', '--card', '--card-foreground', '--border', '--input', '--ring', '--primary', '--primary-foreground', '--accent', '--accent-foreground', '--link', '--destructive', '--warning', '--success', '--info', '--code-background', '--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6', '--radius', '--font-sans', '--font-mono']
    for (const name of old) expect(HTML_RENDER_THEME_VARIABLES).toContain(name)
  })

  it('falls back to the app\'s own tokens in both themes', () => {
    const css = readFileSync(join(__dirname, '../renderer/src/index.css'), 'utf8')
    const app = themes(css)
    const fonts = declarations(css, '@theme')
    const TOKEN = {
      background: '--background',
      foreground: '--foreground',
      accent: '--accent',
      link: '--link-color',
      success: '--thread-success',
      warning: '--thread-warning',
      danger: '--thread-danger',
      info: '--thread-info',
      violet: '--thread-violet',
      cyan: '--thread-cyan',
      card: '--card',
      muted: '--muted',
      border: '--border',
      input: '--input',
      mutedForeground: '--muted-foreground',
      faintForeground: '--faint-foreground',
      imageOutline: '--image-outline',
      chart1: '--chart-1',
      chart2: '--chart-2',
      chart3: '--chart-3',
      chart4: '--chart-4',
      chartNeutral: '--chart-neutral'
    } as const
    for (const appearance of ['dark', 'light'] as const) {
      for (const [name, token] of Object.entries(TOKEN))
        expect([appearance, name, DEFAULT_TOKENS[appearance][name as keyof typeof TOKEN]]).toEqual([
          appearance,
          name,
          resolve(app[appearance], `var(${token})`)
        ])
      expect(DEFAULT_TOKENS[appearance].fontSans).toBe(fonts.get('--font-sans')?.replace(/\s+/g, ' '))
      expect(DEFAULT_TOKENS[appearance].fontMono).toBe(fonts.get('--font-mono')?.replace(/\s+/g, ' '))
    }
  })

  it('is an MCP Apps host-context-changed notification and a decodable fragment', () => {
    const theme = htmlRenderTheme(DEFAULT_TOKENS.light, 'light')
    expect(htmlRenderThemeMessage(theme)).toEqual({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { theme: 'light', styles: { variables: theme.variables } }
    })
    const fragment = htmlRenderThemeFragment(theme)
    expect(JSON.parse(decodeURIComponent(fragment.slice('#tc-theme='.length)))).toEqual(theme)
    expect(fragment).not.toContain('&')
  })
})

describe('readHtmlRenderReference', () => {
  it('clamps height, trims titles and rejects malformed references', () => {
    expect(readHtmlRenderReference({ ...reference, height: 99_999 })?.height).toBe(2000)
    expect(readHtmlRenderReference({ ...reference, title: '  ' })?.title).toBe('HTML')
    expect(readHtmlRenderReference({ ...reference, title: ' x '.repeat(200) })?.title).toHaveLength(
      200
    )
    expect(readHtmlRenderReference({ ...reference, pageId: 4 })).toBeUndefined()
    expect(readHtmlRenderReference({ ...reference, pageId: '../x' })).toBeUndefined()
    expect(readHtmlRenderReference({ ...reference, height: Number.NaN })).toBeUndefined()
    expect(readHtmlRenderReference(null)).toBeUndefined()
  })

  it('names the stored page and a download file', () => {
    expect(htmlRenderPageUrl(reference)).toBe('tempcode-asset://page/thread-abc/page123.html')
    expect(htmlRenderPageUrl(reference, 'env_box')).toBe(
      'tempcode-asset://page/thread-abc/page123.html?host=env_box'
    )
    expect(htmlRenderFileName(' Q3: revenue / costs? ')).toBe('Q3 revenue costs.html')
    expect(htmlRenderFileName('')).toBe('Page.html')
  })
})

describe('htmlRenderFrameHeight', () => {
  const measured = readHtmlRenderReference({
    ...reference,
    height: 1500,
    heights: [
      [864, 1403],
      [400, 1290],
      [1000, 1660]
    ]
  })!

  it('takes the taller neighbour between measured widths and holds the ends', () => {
    expect(measured.heights?.map(([width]) => width)).toEqual([400, 864, 1000])
    expect(htmlRenderFrameHeight(measured, 864)).toBe(1403)
    expect(htmlRenderFrameHeight(measured, 559)).toBe(1403)
    expect(htmlRenderFrameHeight(measured, 320)).toBe(1290)
  })

  it('takes the taller layout when a breakpoint falls between measured widths', () => {
    const responsive = readHtmlRenderReference({
      ...reference,
      height: 2000,
      heights: [
        [520, 900],
        [640, 450]
      ]
    })!
    expect(htmlRenderFrameHeight(responsive, 590)).toBe(900)
    expect(htmlRenderFrameHeight(responsive, 640)).toBe(450)
  })

  it('fits a page the frame lays out taller than main measured', () => {
    const fitted = { ...measured, height: 1403 }
    expect(htmlRenderFrameHeight(fitted, 864, 1415)).toBe(1415)
    expect(htmlRenderFrameHeight(fitted, 1400)).toBe(1660)
    expect(htmlRenderFrameHeight(fitted, 864, 5000)).toBe(HTML_RENDER_MAX_HEIGHT)
  })

  it("keeps the agent's height when it asked for a scrolling frame or the page is unmeasured", () => {
    const scrolling = { ...measured, height: 600 }
    expect(htmlRenderFrameHeight(scrolling, 864, 1415)).toBe(600)
    expect(htmlRenderFrameHeight(scrolling, 1400)).toBe(600)
    expect(htmlRenderFrameHeight(reference, 864)).toBe(reference.height)
    expect(htmlRenderFrameHeight(reference, 864, 900)).toBe(reference.height)
    expect(htmlRenderFrameHeight(reference, 864, 300)).toBe(300)
  })

  it('drops a malformed table and compares tables by value', () => {
    expect(readHtmlRenderReference({ ...reference, heights: [[864, 'x']] })?.heights).toBe(
      undefined
    )
    const copy = readHtmlRenderReference(JSON.parse(JSON.stringify(measured)))!
    expect(htmlRenderReferencesEqual(measured, copy)).toBe(true)
    expect(htmlRenderReferencesEqual(measured, { ...copy, heights: [[400, 1290]] })).toBe(false)
  })
})

describe('the bootstrap lays a sent theme over its own', () => {
  const run = (hash: string) => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(injectHtmlRenderBootstrap('<p>x</p>'))![1]!
    const style = { textContent: '' }
    const win = { parent: null as unknown, addEventListener: () => {} }
    win.parent = win
    const doc = { getElementById: () => style, addEventListener: () => {} }
    new Function('window', 'document', 'location', 'history', script)(
      win,
      doc,
      { hash, pathname: '/p.html', search: '' },
      { replaceState: () => {} }
    )
    return style.textContent
  }

  it('keeps its built-in values for a variable an older sender does not know', () => {
    // An older app sends only the names it had, and its own --card.
    const css = run(`#tc-theme=${encodeURIComponent(JSON.stringify({ appearance: 'light', variables: { '--card': 'red' } }))}`)
    expect(css).toContain('color-scheme:light')
    expect(css).toContain('--card:red;')
    expect(css).toContain(`--faint-foreground:${DEFAULT_TOKENS.light.faintForeground};`)
    expect(css).toContain('--text-sm:13px;')
    expect(css).not.toContain(`--card:${DEFAULT_TOKENS.light.card};`)
  })
})

describe('the house styles', () => {
  it('come after the theme, in one layer, weightless, and off under data-kit (a mock or a kit page)', () => {
    const injected = injectHtmlRenderBootstrap('<html><head><style>h1{color:red}</style></head><body><h1>x</h1></body></html>')
    const house = /<style id="tc-house">([\s\S]*?)<\/style>/.exec(injected)![1]!
    expect(injected.indexOf('id="tc-house"')).toBeGreaterThan(injected.indexOf('id="tc-theme"'))
    expect(injected.indexOf('id="tc-house"')).toBeLessThan(injected.indexOf('h1{color:red}'))
    expect(house.startsWith('@layer tc-house{')).toBe(true)
    // Every selector hangs from the scope that data-kit="off" switches off, inside :where().
    const body = house.slice('@layer tc-house{'.length, -1)
    for (const [, selectors] of body.matchAll(/([^{}]+)\{[^{}]*\}/g))
      for (const selector of selectors!.split(/,(?![^()]*\))/))
        expect(selector).toMatch(/^:where\(:root:not\(\[data-kit\]\)\) (?::where\([^]*\))?(?:::[a-z-]+)?$/)
  })

  it('stay on the type scale', () => {
    const house = /<style id="tc-house">([\s\S]*?)<\/style>/.exec(injectHtmlRenderBootstrap('<p>x</p>'))![1]!
    for (const [, px] of house.matchAll(/font-size:var\(--text-[a-z]+,(\d+)px\)/g))
      expect([12, 13, 14, 15, 16]).toContain(Number(px))
    expect(house).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|box-shadow|gradient/i)
  })
})

describe('a kit page asking its frame', () => {
  const ask = (method: string, params: unknown) => ({ jsonrpc: '2.0', id: 'tc-kit-1', method, params })
  it('reads a copy with its words, and nothing else', () => {
    expect(readHtmlRenderCopyRequest(ask('tc/copy', { text: 'bun run gate' }))).toEqual({ id: 'tc-kit-1', text: 'bun run gate' })
    expect(readHtmlRenderCopyRequest(ask('tc/copy', { text: '' }))).toBeUndefined()
    expect(readHtmlRenderCopyRequest(ask('tc/copy', { text: 'x'.repeat(1_000_001) }))).toBeUndefined()
    expect(readHtmlRenderCopyRequest(ask('tc/open-picture', { text: 'x' }))).toBeUndefined()
    expect(readHtmlRenderCopyRequest({ method: 'tc/copy', params: { text: 'x' } })).toBeUndefined()
  })

  it("reads a page's own pictures as data, the one pressed and its box; a picture from anywhere else is refused", () => {
    const pictures = [{ src: 'data:image/png;base64,AAAA', name: 'At rest' }, { src: 'data:image/svg+xml,%3Csvg%3E', extra: 1 }]
    expect(readHtmlRenderPictureRequest(ask('tc/open-picture', { pictures, index: 1, rect: { x: 1, y: 2, width: 3, height: 4 } }))).toEqual({
      id: 'tc-kit-1',
      pictures: [{ src: 'data:image/png;base64,AAAA', name: 'At rest' }, { src: 'data:image/svg+xml,%3Csvg%3E', name: 'Picture' }],
      index: 1,
      rect: { x: 1, y: 2, width: 3, height: 4 }
    })
    expect(readHtmlRenderPictureRequest(ask('tc/open-picture', { pictures, index: 9 }))?.index).toBe(0)
    for (const src of ['https://example.com/x.png', 'file:///etc/passwd', 'data:text/html,<script>', 'javascript:alert(1)'])
      expect(readHtmlRenderPictureRequest(ask('tc/open-picture', { pictures: [{ src }], index: 0 }))).toBeUndefined()
  })
})
