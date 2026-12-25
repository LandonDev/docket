import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({ net: {}, protocol: {}, app: {} }))

const { APP_SCHEME, appIndexUrl, handleAppRequest, mimeFor, resolveAppPath } = await import('./appScheme')

const ROOT = '/app/Contents/Resources/app/out/renderer'

describe('resolveAppPath', () => {
  it('serves files under the renderer root', () => {
    expect(resolveAppPath('tempcode-app://renderer/index.html', ROOT)).toBe(`${ROOT}/index.html`)
    // A window's address names the theme it last wore (windowFrame.ts `withScheme`): the same file.
    expect(resolveAppPath('tempcode-app://renderer/index.html?scheme=light', ROOT)).toBe(`${ROOT}/index.html`)
    expect(resolveAppPath('tempcode-app://renderer/assets/index-abc.js', ROOT)).toBe(
      `${ROOT}/assets/index-abc.js`
    )
  })
  it('serves the lazy chunks under assets/ as module scripts (the code cache keys on this origin)', () => {
    const chunk = `${APP_SCHEME}://renderer/assets/SettingsView-CPYL80is.js`
    expect(resolveAppPath(chunk, ROOT)).toBe(`${ROOT}/assets/SettingsView-CPYL80is.js`)
    expect(mimeFor(resolveAppPath(chunk, ROOT)!)).toBe('text/javascript; charset=utf-8')
    expect(mimeFor('/srv/out/renderer/assets/highlight.worker-abc.js')).toBe('text/javascript; charset=utf-8')
  })
  it('decodes the path and drops the query', () => {
    expect(resolveAppPath('tempcode-app://renderer/a%20b.css?v=1#x', ROOT)).toBe(`${ROOT}/a b.css`)
  })
  it('refuses traversal out of the root', () => {
    // The URL parser folds /../ and /%2e%2e/ before we see them (both land
    // inside the root); an encoded slash survives parsing and is caught
    // after decoding.
    expect(resolveAppPath('tempcode-app://renderer/../main/index.js', ROOT)).toBe(
      `${ROOT}/main/index.js`
    )
    expect(resolveAppPath('tempcode-app://renderer/%2e%2e/main/index.js', ROOT)).toBe(
      `${ROOT}/main/index.js`
    )
    expect(resolveAppPath('tempcode-app://renderer/..%2fmain/index.js', ROOT)).toBeNull()
    expect(resolveAppPath('tempcode-app://renderer/assets/..%2f..%2fx', ROOT)).toBeNull()
    expect(resolveAppPath('tempcode-app://renderer/%2e%2e%2f%2e%2e%2fetc/passwd', ROOT)).toBeNull()
  })
  it('refuses other hosts, schemes, the bare root and junk', () => {
    expect(resolveAppPath('tempcode-app://other/index.html', ROOT)).toBeNull()
    expect(resolveAppPath('tempcode-asset://renderer/index.html', ROOT)).toBeNull()
    expect(resolveAppPath('file:///etc/passwd', ROOT)).toBeNull()
    expect(resolveAppPath('tempcode-app://renderer/', ROOT)).toBeNull()
    expect(resolveAppPath('tempcode-app://renderer/%zz', ROOT)).toBeNull()
    expect(resolveAppPath('not a url', ROOT)).toBeNull()
  })
})

describe('appIndexUrl / mimeFor', () => {
  it('names the index on the renderer host', () => {
    expect(appIndexUrl()).toBe(`${APP_SCHEME}://renderer/index.html`)
  })
  it('types scripts, styles, fonts and html; leaves the rest to the file loader', () => {
    expect(mimeFor('/x/index-abc.js')).toBe('text/javascript; charset=utf-8')
    expect(mimeFor('/x/editor.worker-abc.JS')).toBe('text/javascript; charset=utf-8')
    expect(mimeFor('/x/index.css')).toBe('text/css; charset=utf-8')
    expect(mimeFor('/x/codicon.ttf')).toBe('font/ttf')
    expect(mimeFor('/x/index.html')).toBe('text/html; charset=utf-8')
    expect(mimeFor('/x/sample.png')).toBe('image/png')
    expect(mimeFor('/x/thing.unknown')).toBeUndefined()
  })
})

describe('handleAppRequest', () => {
  const root = mkdtempSync(join(tmpdir(), 'app-scheme-'))
  mkdirSync(join(root, 'assets'))
  writeFileSync(join(root, 'index.html'), '<meta http-equiv="Content-Security-Policy" content="connect-src \'self\'"><p>page</p>')
  writeFileSync(join(root, 'assets', 'index-abc.js'), 'export const x = 1')
  const get = (path: string) => handleAppRequest(new Request(`tempcode-app://renderer/${path}`), root)

  it('reads the page from disk as html', async () => {
    const res = await get('index.html')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    // main may read the page's JavaScript call stack when it stops answering (windowRescue.ts)
    expect(res.headers.get('Document-Policy')).toBe('include-js-call-stacks-in-crash-reports')
    expect(await res.text()).toContain('<p>page</p>')
  })
  it('serves a hashed chunk as a module script that never changes under its name', async () => {
    const res = await get('assets/index-abc.js')
    expect(res.headers.get('Content-Type')).toBe('text/javascript; charset=utf-8')
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')
    expect(await res.text()).toBe('export const x = 1')
  })
  it('answers 404 for a missing file or a path out of the root', async () => {
    expect((await get('assets/gone.js')).status).toBe(404)
    expect((await get('..%2fmain/index.js')).status).toBe(404)
  })
})
