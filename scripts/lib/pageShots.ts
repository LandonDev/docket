/**
 * Draws agent pages in headless Chrome as the transcript's frame would: at a frame width, in a theme handed over
 * by the `#tc-theme` fragment, and reads them back as a picture and as the host's page check. The house kit's
 * proofs (scripts/page-shots.ts) and the check's browser test (src/shared/pageKit/lint.proof.test.ts) use it.
 * Chrome is Playwright's chrome-headless-shell, or TEMP_CODE_CHROME.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { HtmlRenderTheme } from '../../src/shared/htmlRender'
import { LINT_SCRIPT, type PageFacts } from '../../src/shared/pageKit/lint'

export function chromePath(): string | null {
  if (process.env.TEMP_CODE_CHROME) return existsSync(process.env.TEMP_CODE_CHROME) ? process.env.TEMP_CODE_CHROME : null
  // Playwright's cache: ~/.cache on Linux, ~/Library/Caches on a Mac.
  const cache = [join(homedir(), '.cache/ms-playwright'), join(homedir(), 'Library/Caches/ms-playwright')].find((dir) => existsSync(dir))
  if (!cache) return null
  for (const build of readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse()) {
    for (const os of ['linux64', 'mac-arm64', 'mac-x64']) {
      const binary = join(cache, build, `chrome-headless-shell-${os}/chrome-headless-shell`)
      if (existsSync(binary)) return binary
    }
  }
  return null
}

export type Send = <T>(method: string, params?: Record<string, unknown>) => Promise<T>

export interface PageBrowser {
  /** Loads `html` at `width` in `theme` and waits for it to settle. */
  load(html: string, width: number, theme: HtmlRenderTheme): Promise<void>
  /** The settled page's content height, as main measures it. */
  height(): Promise<number>
  /** A PNG of the whole page at its content height (2× pixels). */
  shot(): Promise<Buffer>
  /** The check's facts in the loaded page. */
  lint(mode: 'full' | 'contrast' | 'width'): Promise<PageFacts>
  /** The http(s) hosts the page asked for since its last load. */
  reach(): string[]
  /** Runs an expression in the page. */
  eval<T>(expression: string): Promise<T>
  /** Any call of the browser's own protocol, for a proof that types or loads a page of its own. */
  send: Send
  close(): Promise<void>
}

const SETTLE =
  'document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))'
const MEASURE =
  '(() => { const root = document.documentElement; return root.scrollHeight > root.clientHeight ? root.scrollHeight : root.getBoundingClientRect().height; })()'

export async function openPageBrowser(chrome = chromePath()): Promise<PageBrowser> {
  if (!chrome) throw new Error("no headless Chrome: set TEMP_CODE_CHROME or install Playwright's chrome-headless-shell")
  const profile = mkdtempSync(join(tmpdir(), 'page-shots-'))
  const proc: ChildProcess = spawn(
    chrome,
    ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--allow-file-access-from-files', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  )
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 200 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 50))
  if (!existsSync(portFile)) throw new Error('Chrome did not open its debugging port')
  const port = readFileSync(portFile, 'utf8').split('\n')[0]
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>
  const ws = new WebSocket(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl)
  await new Promise((done, fail) => ((ws.onopen = done), (ws.onerror = fail)))
  let id = 0
  const waiting = new Map<number, { done(v: unknown): void; fail(e: Error): void }>()
  // The web hosts a page asked for, less what the browser stopped before sending (the page's own rule).
  const asked = new Map<string, string>()
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: { requestId?: string; blockedReason?: string; request?: { url: string } } }
    if (msg.method === 'Network.requestWillBeSent') {
      const url = msg.params?.request?.url ?? ''
      if (/^https?:/.test(url)) asked.set(msg.params!.requestId!, new URL(url).host)
    }
    if (msg.method === 'Network.loadingFailed' && msg.params?.blockedReason) asked.delete(msg.params.requestId!)
    if (msg.id === undefined) return
    const w = waiting.get(msg.id)
    waiting.delete(msg.id)
    if (msg.error) w?.fail(new Error(msg.error.message))
    else w?.done(msg.result)
  }
  const send: Send = (method, params = {}) =>
    new Promise((done, fail) => {
      waiting.set(++id, { done: done as (v: unknown) => void, fail })
      ws.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async <T>(expression: string): Promise<T> => {
    const got = await send<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (got.exceptionDetails) throw new Error(got.exceptionDetails.exception?.description ?? got.exceptionDetails.text)
    return got.result.value
  }
  await send('Page.enable')
  await send('Network.enable')
  const file = join(profile, 'page.html')
  let width = 768
  const height = async () => Math.ceil(Number(await evaluate(MEASURE)) || 0)
  return {
    async load(html, w, theme) {
      width = w
      asked.clear()
      writeFileSync(file, html)
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 2, mobile: false })
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme.appearance }] })
      const url = `${pathToFileURL(file).href}?v=${Date.now()}#tc-theme=${encodeURIComponent(JSON.stringify(theme))}`
      const loaded = new Promise<void>((done) => {
        const previous = ws.onmessage
        ws.onmessage = (event) => {
          previous?.call(ws, event)
          if (JSON.parse(String(event.data)).method === 'Page.loadEventFired') {
            ws.onmessage = previous
            done()
          }
        }
      })
      await send('Page.navigate', { url })
      await Promise.race([loaded, new Promise((r) => setTimeout(r, 8000))])
      await evaluate(SETTLE)
    },
    height,
    async shot() {
      const tall = Math.min(6000, Math.max(1, await height()))
      await send('Emulation.setDeviceMetricsOverride', { width, height: tall, deviceScaleFactor: 2, mobile: false })
      await evaluate(SETTLE)
      const { data } = await send<{ data: string }>('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height: tall, scale: 1 } })
      await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 2, mobile: false })
      return Buffer.from(data, 'base64')
    },
    lint: (mode) => evaluate<PageFacts>(`${LINT_SCRIPT}(${JSON.stringify(mode)})`),
    reach: () => [...asked.values()],
    eval: evaluate,
    send,
    async close() {
      ws.close()
      // Chrome writes its profile as it quits: the folder goes once it has.
      const exited = new Promise((done) => proc.once('exit', done))
      proc.kill()
      await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))])
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  }
}
