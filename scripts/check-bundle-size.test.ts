import { describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { badJsxTags, checkBundle, scanAssets } from './check-bundle-size'
import { build } from 'vite'
import { loadBundleMap, type BundleMap } from './bundle-map'
import { RENDERER_BUILD, RENDERER_ESBUILD, bundleMap } from '../electron.vite.config'

describe('badJsxTags', () => {
  it('names a lowercase component binding inlined into a JSX tag', () => {
    expect(badJsxTags('jsx("current", { ...props })')).toEqual(['current'])
    expect(badJsxTags('jsxs("current", {})')).toEqual(['current'])
    expect(badJsxTags('React.createElement("current", null)')).toEqual(['current'])
  })

  it('passes HTML, SVG in any case, custom elements and component references', () => {
    const source = [
      'jsx("div", {})',
      'jsxs("svg", {})',
      'jsx("foreignObject", {})',
      'jsx("linearGradient", {})',
      'jsx("my-widget", {})',
      'jsx(Current, {})',
      'createElement("documentmock", NS.HTML, [])',
    ].join(';')
    expect(badJsxTags(source)).toEqual([])
  })

  it("passes Electron's guest tag, which a live Office file's layer makes by document.createElement", () => {
    expect(badJsxTags('const el = doc.createElement("webview");')).toEqual([])
    expect(badJsxTags('jsx("webviewer", {})')).toEqual(['webviewer'])
  })

  it("passes a namespaced name, which only a DOM factory's call has (pdf.js's svg:line)", () => {
    expect(badJsxTags('svgFactory.createElement("svg:line");svgFactory.createElement("svg:g")')).toEqual([])
  })

  it('names each bad tag once', () => {
    expect(badJsxTags('jsx("current");jsx("current");jsx("lazy")')).toEqual(['current', 'lazy'])
  })
})

describe('checkBundle', () => {
  const map: BundleMap = {
    chunks: {
      'assets/index-a.js': { type: 'chunk', entry: true, bytes: 1024, imports: [], dynamicImports: [], modules: {} },
    },
  }

  it('fails a bundle whose chunk renders a bad tag', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-bundle-'))
    try {
      writeFileSync(join(dir, 'index-a.js'), 'jsx("current", {})')
      writeFileSync(join(dir, 'other-b.js'), 'jsx("div", {})')
      const verdict = checkBundle(map, 4096, scanAssets(dir))
      expect(verdict.ok).toBe(false)
      expect(verdict.badTags).toEqual(['index-a.js: current'])
      expect(verdict.lines.at(-1)).toContain('renders "current" as a DOM tag')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  describe("pdf.js's own svgFactory calls", () => {
    const PDFJS = '/repo/node_modules/pdfjs-dist/build/pdf.mjs'
    const CANVAS = '/repo/src/renderer/src/work/pdf/Column.tsx'
    const chunk = (modules: string[]) => ({ type: 'chunk' as const, entry: false, bytes: 10, imports: [], dynamicImports: [], modules: Object.fromEntries(modules.map((id) => [id, 10])) })
    const withChunks = (extra: Record<string, string[]>): BundleMap => ({ chunks: { ...map.chunks, ...Object.fromEntries(Object.entries(extra).map(([file, modules]) => [`assets/${file}`, chunk(modules)])) } })
    const PDFJS_SOURCE = 'this.svgFactory.createElement("svg:rect");svgFactory.createElement("svg:line")'

    it('pass a chunk that is pdf.js alone', () => {
      expect(checkBundle(withChunks({ 'pdf-a.js': [PDFJS] }), 4096, [{ file: 'pdf-a.js', tags: badJsxTags(PDFJS_SOURCE) }]).ok).toBe(true)
      // the legacy build, which the app loads
      expect(checkBundle(withChunks({ 'pdf-l.js': ['/repo/node_modules/pdfjs-dist/legacy/build/pdf.mjs'] }), 4096, [{ file: 'pdf-l.js', tags: badJsxTags(PDFJS_SOURCE) }]).ok).toBe(true)
    })

    it('still read our PDF canvas chunk, and a chunk where our code sits beside pdf.js', () => {
      const ours = checkBundle(withChunks({ 'PdfCanvas-b.js': [CANVAS] }), 4096, [{ file: 'PdfCanvas-b.js', tags: ['current'] }])
      expect(ours.badTags).toEqual(['PdfCanvas-b.js: current'])
      const mixed = checkBundle(withChunks({ 'pdf-c.js': [PDFJS, CANVAS] }), 4096, [{ file: 'pdf-c.js', tags: badJsxTags(PDFJS_SOURCE + ';jsx("current")') }])
      expect(mixed.ok).toBe(false)
      expect(mixed.badTags).toContain('pdf-c.js: current')
    })
  })

  it("reads a chunk's tags from the map, which the minifier cannot hide", () => {
    const tagged: BundleMap = { chunks: { 'assets/index-a.js': { ...map.chunks['assets/index-a.js'], badTags: ['current'] } as BundleMap['chunks'][string] } }
    // The built file is minified: `jsx` is `n`, and a scan finds nothing.
    expect(checkBundle(tagged, 4096, [{ file: 'index-a.js', tags: badJsxTags('n("current",{})') }]).badTags).toEqual(['index-a.js: current'])
    // A map that read the chunk clean wins over the scan of the built file.
    const clean: BundleMap = { chunks: { 'assets/index-a.js': { ...map.chunks['assets/index-a.js'], badTags: [] } as BundleMap['chunks'][string] } }
    expect(checkBundle(clean, 4096, [{ file: 'index-a.js', tags: ['current'] }]).ok).toBe(true)
  })

  it('fails a minified renderer build that renders a bad tag', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-bundle-min-'))
    try {
      writeFileSync(join(dir, 'index.js'), 'function jsx(type, props) { return { type, props } }\nglobalThis.view = jsx("current", {})\n')
      const mapPath = join(dir, 'bundle-map.json')
      await build({
        configFile: false,
        root: dir,
        logLevel: 'silent',
        esbuild: RENDERER_ESBUILD,
        plugins: [bundleMap(mapPath)],
        build: { ...RENDERER_BUILD, outDir: join(dir, 'out'), rollupOptions: { input: { index: join(dir, 'index.js') } } },
      })
      const assets = join(dir, 'out/assets')
      const [file] = readdirSync(assets)
      expect(readFileSync(join(assets, file), 'utf8')).not.toContain('jsx(')
      expect(scanAssets(assets)).toEqual([])
      const verdict = checkBundle(loadBundleMap(mapPath), 4096, scanAssets(assets))
      expect(verdict.ok).toBe(false)
      expect(verdict.badTags).toEqual([`${file}: current`])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('passes a clean bundle', () => {
    expect(checkBundle(map, 4096, []).ok).toBe(true)
  })

  const withModule = (id: string): BundleMap => ({
    chunks: { 'assets/index-a.js': { type: 'chunk', entry: true, bytes: 1024, imports: ['assets/shared-b.js'], dynamicImports: ['assets/work-canvas-c.js'], modules: {} }, 'assets/shared-b.js': { type: 'chunk', entry: false, bytes: 10, imports: [], dynamicImports: [], modules: { [id]: 10 } } },
  })

  it('fails when a lazy surface is in the first paint', () => {
    const verdict = checkBundle(withModule('/repo/src/renderer/src/surfaces/SettingsView.tsx'), 4096, [])
    expect(verdict.ok).toBe(false)
    expect(verdict.leaked).toEqual(['src/renderer/src/surfaces/SettingsView.tsx (in assets/shared-b.js)'])
  })

  it('fails when anything of Work is in the first paint', () => {
    for (const id of [
      '/repo/src/renderer/src/work/canvas/CanvasPane.tsx',
      '/repo/src/shared/work/canvas.ts',
      '/repo/src/shared/contract-work.ts',
      '/repo/src/shared/contract-work-mail.ts',
      '/repo/node_modules/work-kit/src/ui/button.tsx',
    ]) {
      const verdict = checkBundle(withModule(id), 4096, [])
      expect(verdict.ok, id).toBe(false)
      expect(verdict.leaked[0], id).toContain(id.slice('/repo/'.length))
    }
  })

  it('lets Work ride a lazy chunk', () => {
    const map = withModule('/repo/src/renderer/src/lib/session.ts')
    map.chunks['assets/work-canvas-c.js'] = { type: 'chunk', entry: false, bytes: 10, imports: [], dynamicImports: [], modules: { '/repo/src/renderer/src/work/canvas/CanvasPane.tsx': 10 } }
    expect(checkBundle(map, 4096, []).ok).toBe(true)
  })
})
