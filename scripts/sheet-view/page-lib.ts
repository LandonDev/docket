// The sheet-view page in real Chromium for a proof: built once into `out`, served, and driven over CDP.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { freePort, sleep } from '../e2e-work-lib'
import { Window } from '../journeys/lib/window'
import { guardChromium } from '../sheet-typing-guard'
import { freshStylesheet } from '../ui-preview'

const root = resolve(import.meta.dirname, '../..')

export async function withSheetPage<T>(out: string, query: string, width: number, height: number, run: (page: Window) => Promise<T>): Promise<T> {
  mkdirSync(out, { recursive: true })
  const built = await Bun.build({ entrypoints: [join(root, 'scripts/sheet-view/page.tsx')], outdir: out, target: 'browser', minify: true, define: { 'process.env.NODE_ENV': '"production"' } })
  if (!built.success) throw new AggregateError(built.logs, 'the page did not build')
  if (!existsSync(join(out, 'host.css'))) writeFileSync(join(out, 'host.css'), await freshStylesheet())
  writeFileSync(join(out, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="./host.css"><link rel="stylesheet" href="./page.css"><style>html,body,#root{margin:0;height:100%}</style></head><body class="bg-background text-foreground"><div id="root"></div><script type="module" src="./page.js"></script></body></html>\n')
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (r) => { const p = join(out, new URL(r.url).pathname); return existsSync(p) ? new Response(Bun.file(p)) : new Response('', { status: 404 }) } })
  const port = await freePort()
  const proc = spawn(guardChromium()!, ['--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'sv-'))}`, 'about:blank'], { stdio: 'ignore' })
  const abort = new AbortController()
  try {
    const page = await Window.attach(port, abort.signal, (u) => u === 'about:blank', width, height, 30_000)
    await page.send('Browser.grantPermissions', { origin: `http://127.0.0.1:${server.port}`, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => {})
    await page.navigate(`http://127.0.0.1:${server.port}/index.html?${query}`)
    await page.until('the grid', 60_000, () => page.eval('!!window.__sheet?.store.get().active'))
    await sleep(800)
    return await run(page)
  } finally {
    abort.abort()
    proc.kill()
    server.stop(true)
  }
}
