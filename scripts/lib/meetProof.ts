/**
 * What the meeting pickers' end-to-end proofs share (scripts/e2e-meet.ts, scripts/e2e-meet-public.ts): a LifeOS that
 * runs the REAL meet functions on a scratch in-memory database (LifeOS's own stand-in, `bun run standin` in a LifeOS
 * checkout: convex-test behind Convex's HTTP API), the real Work service in this process, and one headless Chromium
 * driven over CDP as a visitor would drive it: real pointer, touch and key events.
 *
 * Nothing here names the owner's LifeOS, his calendars or the box's live host. Dummy people only, at example.com.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findChromium } from '../../src/main/server/work/browser/box/chromium'

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// ── LifeOS, the stand-in ─────────────────────────────────────────────────

export interface Standin {
  url: string
  /** a public function as the owner; `fence`: a sector (his renderer's session) or `bot:<sector>` */
  call<T>(kind: 'query' | 'mutation' | 'action', path: string, args: Record<string, unknown>, fence?: string): Promise<T>
  /** the stand-in's own routes: seed, table, run, tick */
  own<T>(route: 'seed' | 'table' | 'run' | 'tick', body?: Record<string, unknown>): Promise<T>
  stop(): Promise<void>
}

/** Starts LifeOS's stand-in from a LifeOS checkout and waits for it; `stop` ends it by its own route, then by pid. */
export async function startStandin(checkout: string, scratch: string): Promise<Standin> {
  const ready = join(scratch, 'standin.ready')
  const child: ChildProcess = spawn('/srv/agents/home/.bun/bin/bun', ['run', 'standin'], {
    cwd: checkout,
    env: { ...process.env, PATH: `/srv/agents/home/.bun/bin:${process.env.PATH ?? ''}`, LIFEOS_STANDIN_PORT: '0', LIFEOS_STANDIN_READY_FILE: ready },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let out = ''
  child.stdout!.on('data', (b: Buffer) => (out = (out + b.toString()).slice(-4000)))
  child.stderr!.on('data', (b: Buffer) => (out = (out + b.toString()).slice(-4000)))
  const began = Date.now()
  while (!existsSync(ready)) {
    if (child.exitCode !== null || Date.now() - began > 90_000) {
      child.kill()
      throw new Error(`LifeOS's stand-in did not start: ${out.slice(-600)}`)
    }
    await sleep(150)
  }
  const url = `http://127.0.0.1:${Number(readFileSync(ready, 'utf8').trim())}`
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status?: string; value?: unknown; errorMessage?: string; errorData?: unknown }> =>
    (await (await fetch(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer proof', ...headers }, body: JSON.stringify(body) })).json()) as never
  const value = <T>(what: string, got: { status?: string; value?: unknown; errorMessage?: string; errorData?: unknown }): T => {
    if (got.status !== 'success') throw Object.assign(new Error(`${what}: ${got.errorMessage ?? 'no answer'}`), { data: got.errorData })
    return got.value as T
  }
  return {
    url,
    call: async (kind, path, args, fence) => value(path, await post(`/api/${kind}`, { path, args, format: 'json' }, fence ? { 'X-Standin-Fence': fence } : {})),
    own: async (route, body = {}) => value(route, await post(`/standin/${route}`, body)),
    async stop() {
      await post('/standin/stop', {}).catch(() => {})
      await Promise.race([new Promise((r) => child.once('exit', r)), sleep(4000)])
      if (child.exitCode === null) child.kill()
    }
  }
}

// ── a visitor's browser ──────────────────────────────────────────────────

/** One tab of the proof's Chromium, driven as a person would. */
export class Tab {
  private n = 0
  private readonly waiting = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>()
  readonly errors: string[] = []
  private constructor(private readonly ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: { exceptionDetails?: { exception?: { description?: string } } } }
      if (m.id !== undefined) this.waiting.get(m.id)?.(m)
      else if (m.method === 'Runtime.exceptionThrown') this.errors.push(String(m.params?.exceptionDetails?.exception?.description ?? 'exception').slice(0, 400))
    }
  }
  static async open(debug: number): Promise<Tab> {
    const t = (await (await fetch(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }
    const ws = new WebSocket(t.webSocketDebuggerUrl)
    await new Promise((r) => (ws.onopen = r))
    const tab = new Tab(ws)
    await tab.send('Runtime.enable')
    await tab.send('Page.enable')
    await tab.send('Network.enable')
    return tab
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.n
    // TC_PROOF_TRACE=1: every call, so a call the browser never answers is the last line.
    if (process.env.TC_PROOF_TRACE) console.log(`  cdp ${method}${method === 'Runtime.evaluate' ? ` ${String(params.expression).slice(0, 90)}` : ''}`)
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((ok, fail) =>
      this.waiting.set(id, (m) => {
        this.waiting.delete(id)
        if (m.error) fail(new Error(`${method}: ${m.error.message}`))
        else ok(m.result as T)
      })
    )
  }
  async eval<T>(expr: string): Promise<T> {
    const got = await this.send<{ result: { value?: T }; exceptionDetails?: { text?: string } }>('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (got.exceptionDetails) throw new Error(`eval failed: ${JSON.stringify(got.exceptionDetails).slice(0, 300)}`)
    return got.result.value as T
  }
  async until(what: string, expr: string, ms = 15_000): Promise<void> {
    const end = Date.now() + ms
    while (!(await this.eval<boolean>(expr).catch(() => false))) {
      if (Date.now() > end) throw new Error(`timed out: ${what}${this.errors.length ? `; the page threw ${this.errors.slice(-2).join(' | ')}` : ''}`)
      await sleep(80)
    }
  }
  /** A phone (390, touch) or a desktop (1280, a mouse), a theme, the visitor's zone, and the address the tunnel would give them. */
  async size(width: number, scheme: 'light' | 'dark', o: { zone?: string; caller?: string } = {}): Promise<void> {
    const phone = width < 600
    await this.send('Emulation.setDeviceMetricsOverride', { width, height: phone ? 844 : 860, deviceScaleFactor: phone ? 2 : 1, mobile: phone })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: phone ? 5 : 1 })
    await this.send('Emulation.setEmitTouchEventsForMouse', { enabled: false })
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await this.send('Emulation.setTimezoneOverride', { timezoneId: o.zone ?? 'America/New_York' }).catch(() => {})
    await this.send('Emulation.setLocaleOverride', { locale: 'en-US' }).catch(() => {})
    if (o.caller) await this.send('Network.setExtraHTTPHeaders', { headers: { 'CF-Connecting-IP': o.caller } })
  }
  async go(url: string): Promise<void> {
    await this.send('Page.navigate', { url })
    await this.until('the page', `document.readyState === 'complete' && !!document.querySelector('#root')?.firstElementChild`)
  }
  /** A tab behind another draws no frames and takes no touch: a picture or a finger there waits for ever. Each brings its tab forward first. */
  private front(): Promise<unknown> {
    return this.send('Page.bringToFront')
  }
  async box(selector: string): Promise<{ x: number; y: number; w: number; h: number }> {
    await this.front()
    await this.until(`${selector} on screen`, `!!document.querySelector(${JSON.stringify(selector)})`)
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`)
    await sleep(60)
    return this.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
  }
  async click(selector: string): Promise<void> {
    const box = await this.box(selector)
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: box.x + box.w / 2, y: box.y + box.h / 2, button: 'left', clickCount: 1 })
  }
  async tap(selector: string): Promise<void> {
    const box = await this.box(selector)
    const p = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
    await sleep(40)
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  press(selector: string, phone: boolean): Promise<void> {
    return phone ? this.tap(selector) : this.click(selector)
  }
  async type(selector: string, text: string): Promise<void> {
    await this.until(`${selector} on screen`, `!!document.querySelector(${JSON.stringify(selector)})`)
    await this.front()
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`)
    await this.send('Input.insertText', { text })
  }
  async key(key: string, o: { shift?: boolean } = {}): Promise<void> {
    const codes: Record<string, [string, number, string?]> = { ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], ' ': ['Space', 32, ' '], Enter: ['Enter', 13, '\r'], Tab: ['Tab', 9], Escape: ['Escape', 27] }
    const [code, vk, text] = codes[key]!
    await this.front()
    const modifiers = o.shift ? 8 : 0
    await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers })
  }
  /** A drag across a rectangle of tiles: a mouse drag, or a finger held still first and then moved. */
  async sweep(from: string, to: string, phone: boolean): Promise<void> {
    const a = await this.box(from)
    const b = await this.eval<{ x: number; y: number; w: number; h: number }>(`(() => { const r = document.querySelector(${JSON.stringify(to)}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
    const p0 = { x: a.x + a.w / 2, y: a.y + a.h / 2 }
    const p1 = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
    const steps = 8
    if (phone) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p0] })
      await sleep(220)
      for (let k = 1; k <= steps; k++) await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p0.x + ((p1.x - p0.x) * k) / steps, y: p0.y + ((p1.y - p0.y) * k) / steps }] })
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p0.x, y: p0.y })
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p0.x, y: p0.y, button: 'left', buttons: 1, clickCount: 1 })
      for (let k = 1; k <= steps; k++) await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p0.x + ((p1.x - p0.x) * k) / steps, y: p0.y + ((p1.y - p0.y) * k) / steps, button: 'left', buttons: 1 })
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p1.x, y: p1.y, button: 'left', buttons: 0, clickCount: 1 })
    }
  }
  /** The whole page as a picture: the window made as tall as the page, then put back. */
  async shot(file: string): Promise<void> {
    await this.front()
    const m = await this.eval<{ w: number; h: number; vh: number; dpr: number; mobile: boolean }>(`({ w: innerWidth, h: document.documentElement.scrollHeight, vh: innerHeight, dpr: devicePixelRatio, mobile: matchMedia('(pointer: coarse)').matches })`)
    const tall = Math.min(Math.max(m.h, m.vh), 4000)
    if (tall > m.vh) {
      await this.send('Emulation.setDeviceMetricsOverride', { width: m.w, height: tall, deviceScaleFactor: m.dpr, mobile: m.mobile })
      await sleep(250)
    }
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
    writeFileSync(file, Buffer.from(data, 'base64'))
    if (tall > m.vh) await this.send('Emulation.setDeviceMetricsOverride', { width: m.w, height: m.vh, deviceScaleFactor: m.dpr, mobile: m.mobile })
  }
  close(): void {
    this.ws.close()
  }
}

/** The box's Playwright Chromium, headless, with a profile of its own that goes once the browser has stopped. */
export async function startChromium(): Promise<{ debug: number; stop: () => Promise<void> }> {
  const bin = findChromium()
  if (!bin) throw new Error("no Chromium: the box's Playwright build (bunx playwright install chromium)")
  const profile = mkdtempSync(join(tmpdir(), 'meet-proof-chromium-'))
  const proc: ChildProcess = spawn(bin, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--font-render-hinting=none', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, HOME: profile } })
  const exit = new Promise<void>((done) => proc.once('exit', () => done()))
  const debug = await new Promise<number>((ok, fail) => {
    let err = ''
    const timer = setTimeout(() => fail(new Error(`Chromium gave no debug port: ${err.slice(-300)}`)), 30_000)
    proc.stderr!.on('data', (c: Buffer) => {
      err += c.toString()
      const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(err)
      if (m) {
        clearTimeout(timer)
        ok(Number(m[1]))
      }
    })
    void exit.then(() => fail(new Error(`Chromium exited: ${err.slice(-300)}`)))
  })
  return {
    debug,
    stop: async () => {
      if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGTERM')
      if (!(await Promise.race([exit.then(() => true), sleep(5000).then(() => false)]))) {
        proc.kill('SIGKILL')
        await exit
      }
      // Chromium writes its profile for a moment after it ends: removed only once it has.
      await sleep(300)
      rmSync(profile, { recursive: true, force: true })
    }
  }
}

// ── the record ───────────────────────────────────────────────────────────

export interface Proof {
  step(name: string, ok: boolean, detail?: string): void
  failed(): number
  /** `report.md` in the proof's folder: counts and states only */
  write(dir: string, title: string, notes?: string[]): void
}

export function proof(): Proof {
  const rows: { name: string; ok: boolean; detail: string }[] = []
  return {
    step(name, ok, detail = '') {
      rows.push({ name, ok, detail })
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
    },
    failed: () => rows.filter((r) => !r.ok).length,
    write(dir, title, notes = []) {
      mkdirSync(dir, { recursive: true })
      const bad = rows.filter((r) => !r.ok).length
      writeFileSync(join(dir, 'report.md'), [`# ${title}`, '', `${rows.length - bad} of ${rows.length} steps passed.`, '', ...rows.map((r) => `- ${r.ok ? 'ok' : 'FAIL'}: ${r.name}${r.detail ? ` (${r.detail})` : ''}`), ...(notes.length ? ['', ...notes] : []), ''].join('\n'))
    }
  }
}
