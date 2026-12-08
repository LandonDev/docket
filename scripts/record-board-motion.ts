/**
 * Run from the repo root: bun scripts/record-board-motion.ts [--out <dir>] [--only new-update,burst]
 *
 * Records the master board's motion (surfaces/threads/master/boardMotion.ts) as frames a reviewer can open: the
 * live scene src/renderer/src/surfaces/threads/master/boardMotion.preview.tsx (the app's own MasterView over a
 * stand-in host) is bundled for the browser, served on 127.0.0.1, and opened in the headless Chrome ui-preview
 * uses (`chromePath`), with animations on. For each case, in dark and light, with motion full and with
 * `prefers-reduced-motion: reduce`, at 864px: `__reset(case)`, `__play(case)`, then screenshots over the Chrome
 * DevTools Protocol as fast as they come for 1.2 s and every 200 ms to 2.6 s, while the page reads every
 * animation frame's boxes, opacities and running animations into samples.json. Each run writes, under --out:
 * <case>/<variant>/NNN-TTTTms.png, <case>/<variant>/samples.json, <case>/<variant>.sheet.png (the frames side by
 * side, each time under it, cut to what moved), and README.md (the ruling beside what the samples measure).
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromePath, freshStylesheet } from './ui-preview'
import { checkCase, CASES, readme, type Check, type Sample } from './lib/boardMotionReport'

const root = resolve(import.meta.dirname, '..')
const SCENE = join(root, 'src/renderer/src/surfaces/threads/master/boardMotion.preview.tsx')
const FONTS = join(root, 'src/renderer/src/assets/fonts')
const WIDTH = 864
const HEIGHT = 1000
/** As fast as frames come until FAST_MS, then every COARSE_STEP to END_MS (the wash's hold and fade). */
const FAST_MS = 1200
const COARSE_STEP = 200
const END_MS = 2600

// The renderer's aliases live in tsconfig.web.json, which Bun's bundler reads only as the run's tsconfig
// (ui-preview.ts does the same).
const CHILD = 'RECORD_MOTION_CHILD'
if (import.meta.main && !process.env[CHILD]) {
  const child = spawnSync(process.execPath, ['--tsconfig-override', join(root, 'tsconfig.web.json'), process.argv[1], ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, [CHILD]: '1' },
  })
  process.exit(child.status ?? 1)
}

/** The scene and the app it mounts, as one browser bundle: stylesheets are the page's, a Vite `?worker`/`?url`
 *  import a stand-in (nothing here starts a worker or plays a sound), `import.meta.glob` expanded as ui-preview does. */
async function bundle(dir: string): Promise<void> {
  const entry = join(dir, 'entry.tsx')
  await writeFile(entry, `import { mountMotionScene } from ${JSON.stringify(SCENE)};\nmountMotionScene(document.getElementById("root")!);\n`)
  const built = await Bun.build({
    entrypoints: [entry],
    outdir: join(dir, 'out'),
    target: 'browser',
    format: 'esm',
    splitting: true,
    throw: false,
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.TEMP_CODE_PROFILE': '""', 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'board-motion-scene',
        setup(build) {
          build.onResolve({ filter: /\?[a-z]+$/ }, (args) => ({ path: args.path, namespace: 'vite-query' }))
          build.onLoad({ filter: /.*/, namespace: 'vite-query' }, (args) => ({ contents: args.path.endsWith('?worker') ? 'export default class Worker {}' : 'export default ""', loader: 'js' }))
          build.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }))
        },
      },
    ],
  })
  if (!built.success) throw new Error(`The scene did not bundle:\n${built.logs.map(String).join('\n')}`)
}

function page(css: string, light: boolean): string {
  return `<!doctype html><html lang="en"${light ? ' class="theme-light"' : ''}><head><meta charset="utf-8"><title>Board motion</title>
<style>${css}</style>
<style>html, body { margin: 0; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: var(--background); color: var(--foreground); color-scheme: ${light ? 'light' : 'dark'}; }
#root { display: flex; width: ${WIDTH}px; height: ${HEIGHT}px; }</style>
</head><body><div id="root"></div><script type="module" src="/out/entry.js"></script></body></html>`
}

/** One DevTools session on a page, over the global WebSocket. */
class Cdp {
  private next = 0
  private waiting = new Map<number, { done: (value: unknown) => void; fail: (error: Error) => void }>()
  /** Every event the page sends (Runtime.exceptionThrown, …). */
  onEvent?: (method: string, params: unknown) => void
  private constructor(private ws: WebSocket) {
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message: string } }
      if (message.method) this.onEvent?.(message.method, message.params)
      const wait = message.id === undefined ? undefined : this.waiting.get(message.id)
      if (!wait) return
      this.waiting.delete(message.id!)
      if (message.error) wait.fail(new Error(message.error.message))
      else wait.done(message.result)
    }
  }
  static open(url: string): Promise<Cdp> {
    const ws = new WebSocket(url)
    return new Promise((done, fail) => {
      ws.onopen = () => done(new Cdp(ws))
      ws.onerror = () => fail(new Error(`DevTools refused ${url}`))
    })
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.next
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((done, fail) => this.waiting.set(id, { done: done as (value: unknown) => void, fail }))
  }
  async eval<T>(expression: string): Promise<T> {
    const { result, exceptionDetails } = await this.send<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  close(): void {
    this.ws.close()
  }
}

/** The page's own reader: every animation frame from `start` to `stop`, the boxes and the running animations. */
const SAMPLER = `(() => {
  const ty = (el) => { const m = getComputedStyle(el).transform; if (!m || m === 'none') return 0; const v = m.match(/matrix(3d)?\\(([^)]+)\\)/); if (!v) return 0; const n = v[2].split(',').map(Number); return v[1] ? n[13] : n[5]; };
  const name = (el) => {
    if (!el || !el.closest) return '';
    const item = el.closest('[data-item-key]');
    const attrs = [...el.attributes].filter((a) => a.name.startsWith('data-') && a.name !== 'data-item-key').map((a) => a.name.slice(5)).slice(0, 3).join(',');
    const where = el.closest('[data-status-head]') ? 'head' : item ? 'item:' + item.dataset.itemKey : 'page';
    return where + ' ' + el.tagName.toLowerCase() + (attrs ? '[' + attrs + ']' : '') + ' "' + (el.textContent || '').trim().slice(0, 40) + '"';
  };
  let frames = [], t0 = 0, on = false;
  const read = () => {
    const scroller = document.querySelector('[data-board-scroller]');
    const top = scroller ? scroller.getBoundingClientRect().top : 0;
    const head = document.querySelector('[data-status-head]');
    const words = document.querySelector('[data-status-words]');
    const mark = document.querySelector('[data-arrival]');
    const items = [...document.querySelectorAll('[data-board-scroller] [data-item-key]')].map((el) => {
      const r = el.getBoundingClientRect();
      const inner = el.firstElementChild;
      return { key: el.dataset.itemKey, top: Math.round((r.top - top) * 100) / 100, height: Math.round(r.height), ty: ty(el), opacity: inner ? Number(getComputedStyle(inner).opacity) : 1, innerTy: inner ? ty(inner) : 0, moving: el.hasAttribute('data-moving') };
    });
    const animations = document.getAnimations().map((a) => {
      const target = a.effect && a.effect.target;
      const box = target && target.getBoundingClientRect ? target.getBoundingClientRect() : null;
      return { kind: a.constructor.name, property: a.transitionProperty || '', target: name(target), time: a.currentTime == null ? null : Math.round(a.currentTime), duration: a.effect ? a.effect.getTiming().duration : null, iterations: a.effect ? a.effect.getTiming().iterations : 1, state: a.playState, opacity: target ? Number(getComputedStyle(target).opacity) : null, ty: target ? ty(target) : 0, box: box ? [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)] : null };
    });
    return {
      t: Math.round((performance.now() - t0) * 10) / 10,
      listTop: Math.round(top),
      head: head ? { top: head.getBoundingClientRect().top, height: head.getBoundingClientRect().height } : null,
      words: words ? { text: words.textContent.trim().slice(0, 60), opacity: Number(getComputedStyle(words).opacity), ty: ty(words) } : null,
      mark: mark ? { opacity: Number(getComputedStyle(mark).opacity), box: (() => { const b = mark.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; })() } : null,
      items, animations,
    };
  };
  const loop = () => { if (!on) return; frames.push(read()); requestAnimationFrame(loop); };
  window.__sampler = {
    start(playName) { frames = []; on = true; t0 = performance.now(); frames.push(read()); if (playName) window.__play(playName); requestAnimationFrame(loop); return t0; },
    now() { return performance.now() - t0; },
    stop() { on = false; return frames; },
  };
})()`

type Variant = { theme: 'dark' | 'light'; reduced: boolean }
const VARIANTS: Variant[] = [
  { theme: 'dark', reduced: false },
  { theme: 'dark', reduced: true },
  { theme: 'light', reduced: false },
  { theme: 'light', reduced: true },
]
const variantName = (v: Variant): string => `${v.theme}${v.reduced ? '-reduced' : ''}`

type Frame = { t: number; file: string }

async function launch(chrome: string, profile: string): Promise<{ port: number; stop: () => void }> {
  const proc = spawn(chrome, ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${WIDTH},${HEIGHT}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const port = await new Promise<number>((done, fail) => {
    let text = ''
    const timer = setTimeout(() => fail(new Error('Chrome gave no DevTools port in 20 s')), 20_000)
    proc.stderr!.on('data', (chunk: Buffer) => {
      text += chunk.toString()
      const found = text.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//)
      if (found) {
        clearTimeout(timer)
        done(Number(found[1]))
      }
    })
    proc.on('exit', () => fail(new Error(`Chrome left: ${text.trim().split('\n').at(-1) ?? ''}`)))
  })
  return { port, stop: () => void proc.kill('SIGTERM') }
}

async function pageSocket(port: number): Promise<string> {
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
  const target = list.find((t) => t.type === 'page')
  if (!target) throw new Error('Chrome has no page')
  return target.webSocketDebuggerUrl
}

/** One case in one variant: reset, play, frames and samples. */
async function record(cdp: Cdp, name: string, dir: string): Promise<{ frames: Frame[]; samples: Sample[] }> {
  await cdp.eval(`window.__reset(${JSON.stringify(name)})`)
  // The board stood still a moment before the change: what moves after it is the change's.
  await Bun.sleep(300)
  await mkdir(dir, { recursive: true })
  if (name === 'own-press') {
    // His own press, a real one, on the head's bottom padding (nothing there answers a click), just before the change.
    const at = await cdp.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-status-head]').getBoundingClientRect(); return { x: r.left + 6, y: r.bottom - 3 }; })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 })
  }
  await cdp.eval(`window.__sampler.start(${JSON.stringify(name)})`)
  const frames: Frame[] = []
  const shoot = async (): Promise<void> => {
    const t = await cdp.eval<number>('window.__sampler.now()')
    const { data } = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
    const file = `${String(frames.length).padStart(3, '0')}-${String(Math.round(t)).padStart(4, '0')}ms.png`
    await writeFile(join(dir, file), Buffer.from(data, 'base64'))
    frames.push({ t: Math.round(t), file })
  }
  const started = performance.now()
  const since = (): number => performance.now() - started
  while (since() < FAST_MS) await shoot()
  for (let at = FAST_MS + COARSE_STEP; at <= END_MS; at += COARSE_STEP) {
    const wait = at - since()
    if (wait > 0) await Bun.sleep(wait)
    await shoot()
  }
  const samples = await cdp.eval<Sample[]>('window.__sampler.stop()')
  await writeFile(join(dir, 'samples.json'), JSON.stringify({ case: name, frames, samples }, null, 1))
  return { frames, samples }
}

/** The frames side by side, each one's time under it, cut to the part of the board that changed. */
function sheetHtml(dir: string, frames: Frame[], clip: { x: number; y: number; w: number; h: number }, title: string): { html: string; width: number } {
  const columns = Math.max(1, Math.min(8, Math.floor(1800 / (clip.w + 8))))
  const width = columns * (clip.w + 8) + 16
  const cells = frames
    .map((f) => `<figure><div style="width:${clip.w}px;height:${clip.h}px;background:url('/sheet/${dir}/${f.file}') -${clip.x}px -${clip.y}px no-repeat"></div><figcaption>${f.t} ms</figcaption></figure>`)
    .join('')
  return {
    width,
    html: `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin: 0; padding: 8px; width: ${width - 16}px; background: #808080; font: 12px system-ui, sans-serif; color: #fff; }
h1 { margin: 0 0 8px; font-size: 13px; font-weight: 600; }
main { display: grid; grid-template-columns: repeat(${columns}, ${clip.w}px); gap: 8px; }
figure { margin: 0; } figure div { outline: 1px solid #0006; } figcaption { padding-top: 2px; font-variant-numeric: tabular-nums; }
</style></head><body><h1>${title}</h1><main>${cells}</main></body></html>`,
  }
}

/** Wait for the scene to mount after a navigation. */
async function sceneUp(cdp: Cdp): Promise<void> {
  for (let i = 0; !(await cdp.eval<boolean>('typeof window.__reset === "function"').catch(() => false)); i++) {
    if (i > 300) throw new Error('The scene never mounted (no window.__reset after 30 s)')
    await Bun.sleep(100)
  }
  await cdp.eval(SAMPLER)
}

async function main(): Promise<void> {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: 'string' }, only: { type: 'string' }, sheets: { type: 'boolean', default: false } } })
  const out = resolve(values.out ?? join(root, '.temp-code/plans/docket-philosophy/r1/shots/G-motion'))
  const only = values.only?.split(',')
  const wanted = (name: string): boolean => !only || only.includes(name)
  const chrome = chromePath()
  if (!chrome) throw new Error("No headless Chrome: set TEMP_CODE_CHROME or install Playwright's chrome-headless-shell")
  const work = await mkdtemp(join(tmpdir(), 'board-motion-'))
  let sheet = ''
  let css = ''
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/') return new Response(page(css, url.searchParams.get('theme') === 'light'), { headers: { 'content-type': 'text/html' } })
      if (url.pathname === '/sheet.html') return new Response(sheet, { headers: { 'content-type': 'text/html' } })
      const [base, path] = url.pathname.startsWith('/out/') ? [join(work, 'out'), url.pathname.slice(5)] : url.pathname.startsWith('/fonts/') ? [FONTS, url.pathname.slice(7)] : url.pathname.startsWith('/sheet/') ? [out, url.pathname.slice(7)] : ['', '']
      const file = base && resolve(base, decodeURIComponent(path))
      if (!file || !file.startsWith(base) || !existsSync(file)) return new Response('not found', { status: 404 })
      return new Response(Bun.file(file))
    },
  })
  const profile = await mkdtemp(join(tmpdir(), 'board-motion-chrome-'))
  const browser = await launch(chrome, profile)
  // A stopped run takes its Chrome with it.
  const stop = (): void => {
    browser.stop()
    process.exit(130)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const cdp = await Cdp.open(await pageSocket(browser.port))
  const board = (): Promise<unknown> => cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false })
  /** The case's contact sheet, shot by the same Chrome; the board's page is left, so the caller opens it again. */
  const shootSheet = async (name: string, variant: string, frames: Frame[], check: Check): Promise<void> => {
    const made = sheetHtml(`${name}/${variant}`, frames, check.clip, `${name} · ${variant} · ${frames.length} frames · y ${check.clip.y}–${check.clip.y + check.clip.h}px of the 864 × ${HEIGHT} page`)
    sheet = made.html
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: made.width, height: 800, deviceScaleFactor: 1, mobile: false })
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.port}/sheet.html` })
    await cdp.eval(`new Promise((done) => { const wait = () => (document.readyState === 'complete' ? done() : setTimeout(wait, 50)); wait(); })`)
    const height = await cdp.eval<number>('document.fonts.ready.then(() => Math.ceil(document.documentElement.scrollHeight))')
    const { data } = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: made.width, height, scale: 1 } })
    await writeFile(join(out, name, `${variant}.sheet.png`), Buffer.from(data, 'base64'))
  }
  const results: Record<string, Record<string, Check>> = {}
  try {
    // The page's own failures, said as they happen: a scene that throws is no recording.
    cdp.onEvent = (method, params) => {
      if (method === 'Runtime.exceptionThrown') console.error('page:', (params as { exceptionDetails: { exception?: { description?: string }; text: string } }).exceptionDetails.exception?.description ?? '')
      if (method === 'Runtime.consoleAPICalled' && (params as { type: string }).type === 'error') console.error('page console:', JSON.stringify((params as { args: { value?: unknown; description?: string }[] }).args.map((a) => a.value ?? a.description)).slice(0, 400))
    }
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    if (values.sheets) {
      // Sheets and README again from the samples on disk: no recording.
      for (const rule of CASES) {
        if (!wanted(rule.name)) continue
        for (const variant of VARIANTS.map(variantName)) {
          const path = join(out, rule.name, variant, 'samples.json')
          if (!existsSync(path)) continue
          const { frames, samples } = JSON.parse(await readFile(path, 'utf8')) as { frames: Frame[]; samples: Sample[] }
          const check = checkCase(rule.name, variant.endsWith('reduced'), samples)
          ;(results[rule.name] ??= {})[variant] = check
          console.log(`${rule.name} · ${variant}`)
          await shootSheet(rule.name, variant, frames, check)
        }
      }
    } else {
      console.log('bundling the scene…')
      await bundle(work)
      css = (await freshStylesheet()).replaceAll(pathToFileURL(FONTS).href, '/fonts')
      for (const variant of VARIANTS) {
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: variant.reduced ? 'reduce' : 'no-preference' }, { name: 'prefers-color-scheme', value: variant.theme }] })
        const open = async (): Promise<void> => {
          await board()
          await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.port}/?theme=${variant.theme}` })
          await sceneUp(cdp)
        }
        await open()
        for (const name of (await cdp.eval<string[]>('window.__cases')).filter(wanted)) {
          const dir = join(out, name, variantName(variant))
          await rm(dir, { recursive: true, force: true })
          console.log(`${name} · ${variantName(variant)}`)
          const { frames, samples } = await record(cdp, name, dir)
          const check = checkCase(name, variant.reduced, samples)
          ;(results[name] ??= {})[variantName(variant)] = check
          await shootSheet(name, variantName(variant), frames, check)
          await open()
        }
      }
    }
    await writeFile(join(out, 'README.md'), readme(results, CASES))
    console.log(join(out, 'README.md'))
  } finally {
    cdp.close()
    browser.stop()
    server.stop(true)
    await rm(profile, { recursive: true, force: true }).catch(() => {})
    await rm(work, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.stack ?? error.message : String(error))
      process.exit(1)
    },
  )
}
