import { writeFileSync } from 'node:fs'
import { attach, sleep, type Cdp } from '../../e2e-work-lib'
import { AppOpenProof } from './appOpen'

/** A file's name as Files shows it: TempCode's own endings (.tcdoc, .tcsheet) are never shown (shared/work/files.ts shownName). */
export const shown = (name: string): string => name.replace(/\.(tcdoc|tcsheet)$/i, '')

export async function until(label: string, ms: number, test: () => unknown | Promise<unknown>, signal?: AbortSignal): Promise<void> {
  const end = Date.now() + ms
  do {
    signal?.throwIfAborted()
    if (await test()) return
    await sleep(Math.min(200, Math.max(0, end - Date.now())))
  } while (Date.now() < end)
  throw new Error(`Timed out waiting for ${label}`)
}

type Point = { x: number; y: number }
const ROLES: Record<string, string> = {
  button: 'button, [role="button"]',
  link: 'a[href], [role="link"]',
  tab: '[role="tab"]',
  treeitem: '[role="treeitem"]',
  menuitem: '[role="menuitem"]',
  menuitemcheckbox: '[role="menuitemcheckbox"]'
}
const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }
const KEYS: Record<string, number> = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, F2: 113 }

const PUNCTUATION: Record<string, [string, number]> = {
  '.': ['Period', 190],
  ',': ['Comma', 188],
  ';': ['Semicolon', 186], ':': ['Semicolon', 186],
  "'": ['Quote', 222], '"': ['Quote', 222],
  '/': ['Slash', 191], '?': ['Slash', 191],
  '-': ['Minus', 189], '_': ['Minus', 189],
  '=': ['Equal', 187], '+': ['Equal', 187],
  '[': ['BracketLeft', 219], ']': ['BracketRight', 221]
}

export class Window {
  readonly hostErrors: string[] = []
  readonly appOpen = new AppOpenProof()
  private readonly taps: ((method: string, params: unknown) => void)[] = []

  private constructor(private readonly cdp: Cdp, private readonly signal: AbortSignal) {}

  static async attach(port: number, signal: AbortSignal, matchesPage?: (url: string) => boolean, width = 1280, height = 800, timeout = 120_000): Promise<Window> {
    const cdp = await attach(port, timeout, signal, matchesPage)
    const window = new Window(cdp, signal)
    try {
      cdp.onEvent((method, params) => {
        for (const tap of window.taps) tap(method, params)
        const sent = method === 'Network.webSocketFrameSent'
        if (!sent && method !== 'Network.webSocketFrameReceived') return
        const { requestId, response } = params as { requestId: string; response?: { payloadData?: string } }
        const payload = response?.payloadData
        if (!payload?.startsWith('{')) return
        try {
          const frame = JSON.parse(payload)
          window.appOpen.frame(requestId, sent, frame)
          if (!sent && frame.ok === false && typeof frame.error === 'string') window.hostErrors.push(frame.error)
        } catch {
          // A frame from a socket other than the app's request link.
        }
      })
      await cdp.send('Network.enable')
      await window.resize(width, height)
      return window
    } catch (error) {
      cdp.close()
      throw error
    }
  }

  eval<T>(expression: string): Promise<T> {
    return this.cdp.eval<T>(expression)
  }

  /** Every CDP event of the page, ahead of the window's own reading of it (the perf kit counts frames by socket). */
  tap(listener: (method: string, params: unknown) => void): void {
    this.taps.push(listener)
  }

  /** A CDP command the window has no verb for. */
  send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    this.signal.throwIfAborted()
    return this.cdp.send(method, params)
  }

  until(label: string, ms: number, test: () => unknown | Promise<unknown>): Promise<void> {
    return until(label, ms, test, this.signal)
  }

  close(): void {
    this.cdp.close()
  }

  /** The pointer over a point, pressing nothing: a control revealed on hover takes the pointer only after its delay. */
  async hover({ x, y }: Point): Promise<void> {
    this.signal.throwIfAborted()
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  }

  async click({ x, y }: Point, count = 1, button: 'left' | 'right' = 'left', modifiers?: number): Promise<void> {
    this.signal.throwIfAborted()
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    for (let c = 1; c <= count; c++) {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await this.cdp.send('Input.dispatchMouseEvent', { type, x, y, button, ...(modifiers === undefined ? {} : { modifiers }), clickCount: c })
      }
    }
  }

  async drag(from: Point, to: Point): Promise<void> {
    this.signal.throwIfAborted()
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from })
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 })
    for (let part = 1; part <= 8; part++) {
      await this.cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', buttons: 1,
        x: from.x + (to.x - from.x) * part / 8,
        y: from.y + (to.y - from.y) * part / 8
      })
    }
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', clickCount: 1 })
  }

  centre(selector: string, text?: string): Promise<Point | null> {
    return this.eval(`(() => {
      // A name drawn twice, whole for a screen reader and cut in its middle for the eye (TabName.tsx MiddleCut), is read
      // as a screen reader reads it: without its aria-hidden parts.
      const spoken = (el) => {
        const copy = el.cloneNode(true);
        for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
        return copy.textContent.trim() ? copy.textContent : el.textContent;
      };
      for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
        if (el.closest('[inert], [aria-hidden="true"]') || el.matches(':disabled, [aria-disabled="true"]')) continue;
        const label = el.getAttribute('aria-label') ?? el.querySelector('[data-menu-label]')?.textContent ?? spoken(el);
        // A row's spoken name may go on with what it is doing ("Perf 2zlLrP, working", workspaceRowAriaLabel): the name before the comma is its name.
        if (${text !== undefined} && label.trim() !== ${JSON.stringify(text ?? '')} && !label.trim().startsWith(${JSON.stringify((text ?? '') + ', ')})) continue;
        const r = el.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (r.width && r.height && el.contains(document.elementFromPoint(x, y))) return { x, y };
        // Out of view in a list that scrolls (the rail's third workspace at 800px of window): scrolled to, as he would, and found on the next look.
        if (r.width && r.height) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      return null;
    })()`)
  }

  async press(role: string, exactText: string): Promise<void> {
    const selector = ROLES[role]
    if (!selector) throw new Error(`Unknown role ${role}`)
    // A tab names its file as Files shows it.
    await this.clickOn(selector, role === 'tab' ? shown(exactText) : exactText)
  }

  async steadyPoint(label: string, read: () => Promise<Point | null>, timeout = 20_000): Promise<Point> {
    let at: Point | null = null
    // Move the pointer before the second hit test: hover can shift the control or reveal another one.
    await this.until(label, timeout, async () => {
      const first = await read()
      if (!first) return false
      await this.hover(first)
      await sleep(60)
      const then = await read()
      return then && then.x === first.x && then.y === first.y ? (at = then) : false
    })
    return at!
  }

  async clickOn(selector: string, text?: string): Promise<void> {
    await this.click(await this.steadyPoint(text ?? selector, () => this.centre(selector, text)))
  }

  async key(chord: string): Promise<void> {
    this.signal.throwIfAborted()
    const parts = chord.length === 1 ? [chord] : chord.split('+')
    const key = parts.pop()!
    const modifiers = parts.reduce((mask, part) => mask | MODIFIERS[part]!, 0)
    const punctuation = PUNCTUATION[key]
    const code = punctuation?.[0] ?? (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key === ' ' ? 'Space' : key.length > 1 ? key : '')
    const keys = { key, code, modifiers, windowsVirtualKeyCode: KEYS[key] ?? punctuation?.[1] ?? key.toUpperCase().charCodeAt(0) }
    const text = modifiers & ~MODIFIERS.Shift! ? undefined : key === 'Enter' ? '\r' : key.length === 1 ? key : undefined
    await this.cdp.send('Input.dispatchKeyEvent', { ...keys, type: 'keyDown', text })
    await this.cdp.send('Input.dispatchKeyEvent', { ...keys, type: 'keyUp' })
  }

  async typeKeys(text: string): Promise<void> {
    for (const char of text) await this.key(char === '\n' ? 'Enter' : char)
  }

  async dismissPopups(): Promise<void> {
    const visible = `[...document.querySelectorAll('[role="menu"], [role="dialog"], [role="alertdialog"]')].some((el) =>
      el.getClientRects().length && !el.closest('[inert], [aria-hidden="true"]') && !el.hasAttribute('data-ending-style'))`
    for (let tries = 0; tries < 3 && await this.eval(visible); tries++) await this.key('Escape')
  }

  async closePage(): Promise<void> {
    await this.cdp.send('Page.close')
  }

  async resize(width: number, height = 800): Promise<void> {
    await this.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  }

  async navigate(url: string): Promise<void> {
    await this.cdp.send('Page.navigate', { url })
  }

  /** Reloads and returns once the new document runs: `Page.reload` answers before the old page goes, and a check made
   *  then reads the old page (J52's reload step passed on it, 2026-11-24 02A16z). */
  async reload(): Promise<void> {
    this.signal.throwIfAborted()
    await this.eval('window.__journeyOldPage = true')
    await this.cdp.send('Page.reload')
    await this.until('the reloaded page', 30_000, () => this.eval('document.readyState !== "loading" && !window.__journeyOldPage').catch(() => false))
  }

  async pixelAt({ x, y }: Point): Promise<string> {
    const { data } = await this.cdp.send('Page.captureScreenshot', {
      format: 'png', clip: { x: Math.floor(x), y: Math.floor(y), width: 2, height: 2, scale: 1 }
    }) as { data: string }
    return data
  }

  async shot(path: string): Promise<void> {
    const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'png' }) as { data: string }
    writeFileSync(path, Buffer.from(data, 'base64'))
  }

  toasts(newOnly = false): Promise<string[]> {
    return this.eval(`[...document.querySelectorAll('[data-sonner-toast]')]
      .filter((t) => !${newOnly} || !window.__journeyOldToasts?.has(t))
      .map((t) => t.textContent.trim())`)
  }

  async watchToasts(): Promise<void> {
    await this.eval(`window.__journeyOldToasts = new Set(document.querySelectorAll('[data-sonner-toast]'))`)
  }

  tabClosed(name: string): Promise<boolean> {
    const selector = `[data-files-tab-close][aria-label=${JSON.stringify('Close ' + shown(name))}]`
    return this.eval(`!document.querySelector(${JSON.stringify(selector)})`)
  }

  saveLine(): Promise<string | null> {
    return this.eval(`[...document.querySelectorAll('[data-files-save-line]')].find((e) => e.getClientRects().length)?.textContent.trim() ?? null`)
  }

  async catchExports(): Promise<void> {
    await this.eval(`(() => {
      if (window.__journeyExports) return;
      const create = URL.createObjectURL.bind(URL);
      window.__journeyExports = new Map();
      window.__journeyDownloads = new Map();
      URL.createObjectURL = (blob) => {
        const url = create(blob);
        if (blob instanceof Blob) window.__journeyExports.set(url, blob);
        return url;
      };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        const blob = window.__journeyExports.get(this.href);
        if (this.download && blob) window.__journeyDownloads.set(this.download, blob);
        else click.call(this);
      };
    })()`)
    await this.eval('window.__journeyExports.clear(); window.__journeyDownloads.clear()')
  }

  async downloaded(name: string): Promise<Buffer> {
    let bytes: number[] | undefined
    await this.until(name + ' download bytes', 12_000, async () => {
      bytes = await this.eval(`(async () => {
        const blob = window.__journeyDownloads.get(${JSON.stringify(name)});
        return blob && Array.from(new Uint8Array(await blob.arrayBuffer()));
      })()`)
      return bytes
    })
    return Buffer.from(bytes!)
  }

  async exported(mime: string): Promise<Buffer> {
    let bytes: number[] | undefined
    await this.until(mime + ' export bytes', 30_000, async () => {
      bytes = await this.eval(`(async () => {
        const blob = [...window.__journeyExports.values()].find((b) => b.type === ${JSON.stringify(mime)});
        return blob && Array.from(new Uint8Array(await blob.arrayBuffer()));
      })()`)
      return bytes
    })
    return Buffer.from(bytes!)
  }
}
