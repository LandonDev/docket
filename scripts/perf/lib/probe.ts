/**
 * What the perf kit reads from a window, without touching the product:
 *
 *  - In the page (`PROBE`, put there over CDP): "pressed" is stamped by a capture-phase listener on the first
 *    pointer or key event after a row arms it; "first sign" is the first DOM change inside the row's region after
 *    that; "usable" is the row's own predicate, tried on every animation frame. The longest task between pressed
 *    and usable comes from a PerformanceObserver. All three are the page's own clock, so the driver's polling
 *    adds nothing to them.
 *  - From CDP's Network domain (`Counter`): every WebSocket frame the window sends or gets, by socket. A frame
 *    with a `method` on the link to `box` is one round trip to the host (T), counted by method; a frame the
 *    window sends on LifeOS's socket is one round trip to LifeOS (C); bytes are counted both ways. These are the
 *    frames' own bytes, before the socket deflates them: the shaped link (scripts/lib/slowLink.ts) counts the wire.
 */
interface ProbePage {
  eval<T>(source: string): Promise<T>
  tap(listener: (method: string, params: unknown) => void): void
  until(label: string, ms: number, test: () => unknown | Promise<unknown>): Promise<void>
}

export const RAIL = 'nav [data-rail-path] button'
export const region = (label: string): string => `[role="region"][aria-label=${JSON.stringify(label)}]`
/** The rail's current row is `name` (its words, or its spoken name before a comma). */
export const current = (name: string): string => `[...document.querySelectorAll(${JSON.stringify(RAIL + '[aria-current="true"]')})].some((b) => {
  const label = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
  return b.textContent.trim() === ${JSON.stringify(name)} || label === ${JSON.stringify(name)} || label.startsWith(${JSON.stringify(name + ',')});
})`
export const visible = (selector: string): string => `[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.getClientRects().length && e.checkVisibility() && !e.closest('[inert], [aria-hidden="true"]'))`

/** A thread's pane with rows he can read: mounted, on screen, not loading, rows drawn. */
export const paneReady = (id: string): string => `(() => {
  const pane = document.querySelector('[data-session-drop=${JSON.stringify(id)}]');
  // A parked tab keeps its box under content-visibility: hidden, which checkVisibility sees.
  return !!pane && pane.getClientRects().length > 0 && pane.checkVisibility() && !pane.closest('[inert], [aria-hidden="true"]')
    && !pane.querySelector('[data-transcript-loading], [data-transcript-empty]') && pane.querySelectorAll('[data-row]').length > 0;
})()`

/** What draws while a view has no rows yet: any of these inside a region means it is not usable. */
export const BONES = [
  '[aria-busy="true"]', '[data-slot="skeleton"]', '[data-canvas-skeleton]', '[data-files-skeleton]', '[data-slides-skeleton]',
  '[data-files-bar-bones]', '[data-tasks-bones]', '[data-agenda-bones]', '[data-pdf-bones]', '[data-today-bone]', '[data-money-bone]', '[data-media-loading]'
].join(', ')

export const PROBE = `(() => {
  if (window.__perf) return;
  const p = window.__perf = { armed: false, region: 'body', usableIf: null, pressed: 0, first: 0, usable: 0, longest: 0, longestAfter: 0, tasksAfter: 0, stop: null };
  const stamp = () => { if (p.armed && !p.pressed) p.pressed = performance.now(); };
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, stamp, true);
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (p.pressed && !p.usable && entry.startTime + entry.duration >= p.pressed) p.longest = Math.max(p.longest, entry.duration);
        else if (p.usable && entry.startTime >= p.usable) { p.longestAfter = Math.max(p.longestAfter, entry.duration); if (entry.duration > 100) p.tasksAfter++; }
      }
    }).observe({ entryTypes: ['longtask'] });
  } catch {}
  p.arm = (region, usableIf) => {
    p.stop?.();
    Object.assign(p, { armed: true, region, usableIf, pressed: 0, first: 0, usable: 0, longest: 0, longestAfter: 0, tasksAfter: 0 });
    const inside = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest(region);
    const seen = new MutationObserver((changes) => {
      if (p.pressed && !p.first && changes.some((change) => inside(change.target))) p.first = performance.now();
    });
    seen.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    let live = true;
    p.stop = () => { live = false; seen.disconnect(); };
    const tick = () => {
      if (!live) return;
      if (p.pressed && !p.usable) {
        let ok = false;
        try { ok = !!usableIf(); } catch {}
        if (ok) { p.usable = performance.now(); if (!p.first) p.first = p.usable; p.armed = false; p.stop(); return; }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  p.read = () => ({ pressed: p.pressed, first: p.first ? p.first - p.pressed : null, usable: p.usable ? p.usable - p.pressed : null, longest: p.longest, longestAfter: p.longestAfter, tasksAfter: p.tasksAfter });
  // A region is usable once it is drawn, holds words, and draws no bones.
  p.settled = (selector) => {
    const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length && !e.closest('[inert], [aria-hidden="true"]'));
    return !!el && !el.matches(${JSON.stringify(BONES)}) && !el.querySelector(${JSON.stringify(BONES)}) && (el.innerText ?? '').trim().length > 0;
  };
})()`

/**
 * In the page: when the window's ask of a method on its link to box came back answered. `WebSocket.prototype.send`
 * is wrapped once to note the ids of the asks of `window.__perfWatch` and hear their answers; `window.__perfAnswered`
 * is the page's time of the last one answered ok, and 0 until then. A save line that never leaves "Saved" (it says
 * Saving… only past 600 ms) is timed by the answer to the write behind it.
 */
export const watchAsks = (method: string): string => `(() => {
  window.__perfWatch = ${JSON.stringify(method)};
  window.__perfAnswered = 0;
  if (WebSocket.prototype.__perfSend) return;
  const send = WebSocket.prototype.__perfSend = WebSocket.prototype.send;
  const asked = new Set();
  WebSocket.prototype.send = function (data) {
    try {
      if (typeof data === 'string' && data.includes(window.__perfWatch)) {
        const frame = JSON.parse(data);
        if (frame.method === window.__perfWatch) {
          asked.add(String(frame.id));
          if (!this.__perfHeard) {
            this.__perfHeard = true;
            this.addEventListener('message', (event) => {
              if (typeof event.data !== 'string' || !event.data.startsWith('{')) return;
              try {
                const answer = JSON.parse(event.data);
                if (!asked.delete(String(answer.id))) return;
                if (answer.ok) window.__perfAnswered = performance.now();
              } catch {}
            });
          }
        }
      }
    } catch {}
    return send.call(this, data);
  };
})()`

export type SocketKind = 'box' | 'lifeos' | 'own' | 'other'

/**
 * Which of the window's sockets a URL is, by its port: the link to box (the shaped hop's, and box's own behind it),
 * LifeOS (the front hop the run puts before the sandbox, the backend behind it and its site), the window's own host.
 * The window reaches LifeOS at the address its host hands it, the front hop's (`TEMP_CODE_LIFEOS_URL`); the backend's
 * own port counts too, so a socket that went round the hop is still LifeOS's. Pure.
 */
export function socketKind(url: string, ports: { box: number[]; lifeos: number[]; own: number[] }): SocketKind {
  let port: number
  try {
    const parsed = new URL(url)
    port = Number(parsed.port || (parsed.protocol === 'wss:' ? 443 : 80))
  } catch {
    return 'other'
  }
  return ports.box.includes(port) ? 'box' : ports.lifeos.includes(port) ? 'lifeos' : ports.own.includes(port) ? 'own' : 'other'
}
export interface Counts {
  /** round trips to the host over the link, by method */
  t: Record<string, number>
  tAll: number
  /** frames the window sent LifeOS */
  c: number
  /** the frames' own bytes, window to box and box to window */
  up: number
  down: number
}

const zero = (): Counts => ({ t: {}, tAll: 0, c: 0, up: 0, down: 0 })

/** Convex's keep-alives and transition acks are not asks of his. */
const LIFEOS_ASKS = new Set(['ModifyQuerySet', 'Mutation', 'Action', 'Authenticate', 'Connect'])

/** One ask's key for the twice-asked detector: its method and its params, the request id left out. */
export const askKey = (method: string, params: unknown): string => params === undefined ? method : `${method} ${JSON.stringify(params)}`

/** The asks a press made more than once with the same params (D03: none twice), each with its count. Pure. */
export function askedTwice(asks: ReadonlyMap<string, number>): string[] {
  return [...asks].filter(([, n]) => n > 1).map(([key, n]) => `${n}× ${key}`)
}

/**
 * One frame, counted. `asks`, where given, counts each request by method and params (askKey). Pure:
 * scripts/perf/perf.test.ts drives it.
 */
export function countFrame(counts: Counts, kind: SocketKind, sent: boolean, payload: string, asks?: Map<string, number>): void {
  if (kind === 'box') {
    if (sent) counts.up += payload.length
    else counts.down += payload.length
    if (!sent || !payload.startsWith('{')) return
    try {
      const frame = JSON.parse(payload) as { method?: unknown; params?: unknown }
      const method = frame.method
      if (typeof method !== 'string') return
      counts.t[method] = (counts.t[method] ?? 0) + 1
      counts.tAll += 1
      if (asks) {
        const key = askKey(method, frame.params)
        asks.set(key, (asks.get(key) ?? 0) + 1)
      }
    } catch {
      // not a request frame
    }
  } else if (kind === 'lifeos' && sent && payload.startsWith('{')) {
    try {
      if (LIFEOS_ASKS.has(String((JSON.parse(payload) as { type?: unknown }).type))) counts.c += 1
    } catch {
      // not a Convex message
    }
  }
}

/** Counts a window's frames by socket. `kindOf` reads a socket's URL: the link to box, LifeOS, the window's own host. */
export class Counter {
  private readonly sockets = new Map<string, SocketKind>()
  private counts = zero()
  /** Each ask by method and params since the last take; `twice()` reads the one taken last. */
  private asks = new Map<string, number>()
  private taken = new Map<string, number>()

  constructor(page: Pick<ProbePage, 'tap'>, kindOf: (url: string) => SocketKind) {
    page.tap((method, params) => {
      if (method === 'Network.webSocketCreated') {
        const { requestId, url } = params as { requestId: string; url: string }
        this.sockets.set(requestId, kindOf(url))
      } else if (method === 'Network.webSocketClosed') {
        this.sockets.delete((params as { requestId: string }).requestId)
      } else if (method === 'Network.webSocketFrameSent' || method === 'Network.webSocketFrameReceived') {
        const { requestId, response } = params as { requestId: string; response?: { payloadData?: string } }
        countFrame(this.counts, this.sockets.get(requestId) ?? 'other', method.endsWith('Sent'), response?.payloadData ?? '', this.asks)
      }
    })
  }

  /** The counts since the last take, then zero. */
  take(): Counts {
    const was = this.counts
    this.counts = zero()
    this.taken = this.asks
    this.asks = new Map()
    return was
  }

  /** The asks of the counts taken last that went out more than once with the same params. */
  twice(): string[] {
    return askedTwice(this.taken)
  }

  /** The counts so far, kept counting. */
  peek(): Counts {
    return { ...this.counts, t: { ...this.counts.t } }
  }
}

export interface Sample {
  /** Navigation stamps in ms from accepted input. Older rows and saved runs can lack them. */
  accepted?: number | null
  commit?: number | null
  firstFrame?: number | null
  settled?: number | null
  recalcs?: number | null
  nodesBuilt?: number
  elementsBefore?: number
  asksSent?: number
  /** Replies near the first frame, an estimate from socket timing. */
  asksAwaited?: number
  case?: string
  warm?: 'no warm'

  /** pressed to the first change in the region, ms */
  first: number | null
  /** pressed to usable, ms; null when the row never became usable in its wait */
  usable: number | null
  /** the longest task between the two, ms */
  longest: number
  /** the longest task in the watch after usable (a row's `settle`), ms, and how many passed 100 ms: a freeze that follows an open */
  longestAfter?: number
  tasksAfter?: number
  /** asks up to usable */
  counts: Counts
  /** the asks up to usable sent more than once with the same params, as `<n>× <method> <params>` (D03: none twice) */
  twice?: string[]
  /** pressed to the shown thread's `session.events` ask leaving the page, ms (D07) */
  askAt?: number
  /** a picker's typing phase: each key to its rows, ms (null: its rows never changed), and the host asks each key sent */
  keyMs?: (number | null)[]
  asksPerKey?: number[]
  /** asks in the second after usable: what goes on behind the paint */
  after: Counts
  /** the wire's own bytes and round trips, where the link is shaped */
  wire?: { up: number; down: number; turns: number }
  /** bytes the window sent box a second while it ran (a typing row) */
  upPerSecond?: number
  /** round trips to LifeOS up to usable, by who asked, where the sandbox sits behind its hop: the window, and the host on its own */
  lifeos?: { window: number; host: number }
  error?: string
}

export interface MeasureOptions {
  /** the selector whose first change is the first sign */
  region: string
  /** a JavaScript expression, true once he can use it; `settled(sel)` is the usual one */
  usable: string
  /** the press itself: one click or key through CDP */
  press: () => Promise<void>
  /** how long to wait for usable */
  wait?: number
  /** how long to keep watching after usable, ms (1000): the asks and the long tasks behind the paint */
  settle?: number
}

export const settled = (selector: string): string => `window.__perf.settled(${JSON.stringify(selector)})`

/** One timed press. */
export async function measure(
  page: ProbePage, counter: Counter, link: { reset(): { up: number; down: number; turns: number } } | undefined, options: MeasureOptions,
  lifeosLink?: { resetClasses(): Record<string, { turns: number }> }
): Promise<Sample> {
  await page.eval(PROBE)
  await page.eval(`window.__perf.arm(${JSON.stringify(options.region)}, () => (${options.usable}))`)
  counter.take()
  link?.reset()
  lifeosLink?.resetClasses()
  let error: string | undefined
  try {
    await options.press()
    await page.until('usable', options.wait ?? 30_000, () => page.eval('window.__perf.usable > 0'))
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  const counts = counter.take()
  const twice = counter.twice()
  const wire = link?.reset()
  const asked = lifeosLink?.resetClasses()
  await new Promise((resolve) => setTimeout(resolve, options.settle ?? 1000))
  const after = counter.take()
  const read = await page.eval<{ first: number | null; usable: number | null; longest: number; longestAfter: number; tasksAfter: number }>('window.__perf.read()')
  await page.eval('window.__perf.stop?.()')
  return { first: read.first, usable: read.usable, longest: Math.round(read.longest), ...(twice.length ? { twice } : {}), ...(options.settle ? { longestAfter: Math.round(read.longestAfter), tasksAfter: read.tasksAfter } : {}), counts, after, ...(wire ? { wire: { up: wire.up, down: wire.down, turns: wire.turns } } : {}), ...(asked ? { lifeos: { window: asked.window?.turns ?? 0, host: asked.host?.turns ?? 0 } } : {}), ...(error ? { error } : {}) }
}

/** The middle of three (or of however many ran): by usable time, an unfinished press last. */
export function middle(samples: Sample[]): Sample | undefined {
  const order = [...samples].sort((a, b) => (a.usable ?? Infinity) - (b.usable ?? Infinity))
  return order[Math.floor((order.length - 1) / 2)]
}

export const NAV_PROBE = `(() => {
  if (window.__nav) return;
  const now = () => performance.now();
  const n = window.__nav = { armed: false, done: true };
  try { performance.setResourceTimingBufferSize(10000); } catch {}
  const root = document.documentElement;
  // The view transition, wrapped in the page.
  const original = Document.prototype.startViewTransition;
  if (original) {
    const instrumented = function (arg) {
      const rec = { call: now() };
      if (n.armed && n.pressed) n.vt.push(rec);
      const update = typeof arg === 'function' ? arg : arg?.update;
      const wrapped = () => { rec.cb = now(); performance.mark('nav-vt-cb'); try { return update?.(); } finally { rec.cbEnd = now(); performance.mark('nav-vt-cb-end'); } };
      const t = original.call(document, typeof arg === 'function' || !arg ? wrapped : { ...arg, update: wrapped });
      const skip = t.skipTransition;
      t.skipTransition = function () { rec.skipped = now(); return skip.call(this); };
      t.updateCallbackDone.then(() => { rec.updated = now(); }, () => { rec.updated = now(); });
      t.ready.then(() => {
        rec.ready = now(); performance.mark('nav-vt-ready');
        // Every animation the dissolve runs, with its timing, read once it starts.
        rec.anims = document.getAnimations().filter((a) => a.effect?.pseudoElement?.includes('view-transition')).map((a) => {
          const timing = a.effect.getComputedTiming();
          return { name: a.animationName || a.constructor.name, on: a.effect.pseudoElement, duration: timing.duration, delay: timing.delay, easing: a.effect.getTiming().easing, fill: timing.fill };
        });
      }, (e) => { rec.readyFailed = now(); rec.why = String(e && e.name); });
      t.finished.then(() => { rec.finished = now(); performance.mark('nav-vt-finished'); }, () => { rec.finished = now(); performance.mark('nav-vt-finished'); });
      return t;
    };
    // Each row can choose the instant control, even when it reuses a document.
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true, get: () => window.__navNoVT ? undefined : instrumented
    });
  }
  const count = (nodes) => { let c = 0; for (const x of nodes) if (x.nodeType === 1) c += 1 + x.getElementsByTagName('*').length; return c; };
  new MutationObserver((list) => {
    if (!n.armed || !n.pressed) return;
    const t = now();
    for (const m of list) {
      if (m.target === root && m.type === 'attributes') continue;
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      n.lastAny = t;
      if (!n.firstAny) n.firstAny = t;
      const inMain = !!el?.closest('main'), inNav = !!el?.closest('nav');
      const relevant = !!el?.closest(n.watch) && (!n.ignore || !el.closest(n.ignore));
      if (relevant) {
        n.lastPlace = t;
        if (n.recent.length === 6) n.recent.shift();
        n.recent.push({ at: Math.round(t - n.pressed), kind: m.type + (m.attributeName ? ':' + m.attributeName : ''), where: el.tagName.toLowerCase() });
      }
      if ((relevant && !inNav) || (inNav && m.attributeName === 'aria-current')) n.lastCommit = t;
      if (inMain && !n.firstMain) n.firstMain = t;
      if (inNav && m.type === 'attributes' && m.attributeName === 'aria-current' && !n.firstRail) n.firstRail = t;
      if (m.type === 'childList') {
        const a = count(m.addedNodes), r = count(m.removedNodes);
        n.added += a; n.removed += r; n.mutations++;
        if (!n.usable) { n.addedU += a; n.removedU += r; }
      }
    }
  }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
  // The theme's two classes, each change in order.
  new MutationObserver((list) => {
    if (!n.armed || !n.pressed) return;
    const t = now();
    const states = list.map((m) => m.oldValue ?? '').concat(root.className);
    for (let i = 1; i < states.length; i++) {
      const was = ' ' + states[i - 1] + ' ', is = ' ' + states[i] + ' ';
      if (was.includes(' theme-light ') !== is.includes(' theme-light ')) n.light.push({ t, light: is.includes(' theme-light ') });
      if (was.includes(' theme-switching ') !== is.includes(' theme-switching ')) n.switching.push({ t, on: is.includes(' theme-switching ') });
    }
  }).observe(root, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (n.armed && n.pressed && e.startTime + e.duration >= n.pressed) n.tasks.push({ start: e.startTime, ms: e.duration });
    }).observe({ entryTypes: ['longtask'] });
  } catch {}
  // Asks on the page's sockets: box's by method with their answers, LifeOS's by Convex type.
  const LIFEOS = ['ModifyQuerySet', 'Mutation', 'Action', 'Authenticate', 'Connect'];
  const send = WebSocket.prototype.send;
  const pending = new WeakMap();
  WebSocket.prototype.send = function (data) {
    try {
      if (n.armed && n.pressed && typeof data === 'string') {
        const port = Number(new URL(this.url).port);
        let requests = pending.get(this);
        if (!requests) { requests = new Map(); pending.set(this, requests); }
        const head = data.slice(0, 400);
        if (n.ports.box.includes(port)) {
          const method = head.match(/"method"\\s*:\\s*"([^"]+)"/)?.[1];
          const id = head.match(/"id"\\s*:\\s*"?([^",}]+)/)?.[1];
          if (method) { const rec = { k: 'box', m: method, t: now(), id, url: this.url }; n.asks.push(rec); if (id) requests.set(id, rec); }
        } else if (n.ports.lifeos.includes(port)) {
          const type = head.match(/"type"\\s*:\\s*"([^"]+)"/)?.[1];
          if (type && LIFEOS.includes(type)) n.asks.push({ k: 'lifeos', m: type, t: now() });
        }
        if (!this.__navHeard) {
          this.__navHeard = true;
          this.addEventListener('message', (e) => {
            if (!requests.size || typeof e.data !== 'string') return;
            const id = e.data.slice(0, 200).match(/"id"\\s*:\\s*"?([^",}]+)/)?.[1];
            const rec = id && requests.get(id);
            if (rec && rec.t >= n.pressed) { requests.delete(id); rec.a = now(); rec.bytes = e.data.length; }
          });
        }
      }
    } catch {}
    return send.call(this, data);
  };
  for (const type of ['pointerdown', 'click', 'keydown']) addEventListener(type, (event) => {
    if (!n.armed || n.pressed || event.repeat || (type === 'keydown' && ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key))) return;
    if (type === 'pointerdown' && !n.onDown) return;
    n.pressed = now();
    performance.mark('nav-press');
  }, true);
  const ok = (fn) => { try { return !!fn(); } catch { return false; } };
  n.arm = (ports, frameIf, usableIf, options) => {
    try { performance.clearResourceTimings(); } catch {}
    const run = Symbol();
    Object.assign(n, {
      armed: true, armedAt: now(), done: false, run, ports, frameIf, usableIf,
      ignore: undefined, lightTarget: undefined, afterMs: 0, onDown: false, ...options, pressed: 0, commit: 0, arrived: 0, activations: 0, destination: false, skeleton: false, lastCommit: 0, addedU: 0, removedU: 0, recent: [], firstAny: 0, firstMain: 0, firstRail: 0, firstFrame: 0, usable: 0,
      lastAny: 0, lastPlace: 0, lastAnim: 0, lastSwitch: 0, settled: 0, frames: 0, added: 0, removed: 0, mutations: 0,
      vt: [], light: [], switching: [], tasks: [], asks: [], anims: {}, animOn: {}, before: document.querySelectorAll('*').length, after: 0,
      lightBefore: root.classList.contains('theme-light')
    });
    const tick = () => {
      if (!n.armed || n.run !== run) return;
      const t = now();
      if (!n.pressed && t - n.armedAt > n.cap) { n.armed = false; n.done = true; return; }
      if (n.pressed) {
        n.frames++;
        const destination = !!n.lastCommit && ok(n.frameIf);
        if (destination && !n.destination) n.activations++;
        n.destination = destination;
        if (!n.arrived && destination) {
          n.commit = n.lastCommit;
          n.arrived = t;
          performance.mark('nav-commit-observed');
        }
        if (destination && !n.usable) {
          n.skeleton ||= [...document.querySelectorAll(${JSON.stringify(BONES + ', [data-surface-skeleton], [data-transcript-loading]')})]
            .some((el) => !el.closest('[inert], [aria-hidden="true"]') && el.checkVisibility());
        }
        const themed = n.lightTarget === undefined || (root.classList.contains('theme-light') === n.lightTarget &&
          n.vt.every((v) => v.ready || v.readyFailed));
        if (!n.firstFrame && n.arrived && themed) { n.firstFrame = t; performance.mark('nav-firstframe'); }
        if (!n.usable && n.firstFrame && ok(n.usableIf)) { n.usable = t; performance.mark('nav-usable'); }
        for (const a of document.getAnimations()) {
          if (a.playState !== 'running') continue;
          const timing = a.effect?.getTiming?.();
          if (timing && timing.iterations === Infinity) continue;
          if (a.startTime !== null && a.startTime < n.pressed - 1) continue;
          if (n.ignore && a.effect?.target?.closest?.(n.ignore)) continue;
          n.lastAnim = t;
          const name = a.animationName || a.transitionProperty || a.constructor.name;
          const pseudo = a.effect?.pseudoElement || '';
          n.anims[name + pseudo] = (n.anims[name + pseudo] ?? 0) + 1;
          // Which element a finite animation runs on, and from when to when (the settled line's cause).
          const el = a.effect?.target;
          if (el?.tagName && !pseudo) {
            const what = name + ' on ' + el.tagName.toLowerCase() + [...el.attributes].filter((x) => x.name.startsWith('data-') || x.name === 'role' || x.name === 'aria-label').slice(0, 3).map((x) => '[' + x.name + (x.value ? '=' + x.value.slice(0, 24) : '') + ']').join('') + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ').slice(0, 3).join('.') : '');
            const seen = n.animOn[what] ?? (n.animOn[what] = { from: t, to: t, frames: 0 });
            seen.to = t; seen.frames++;
          }
        }
        if (root.classList.contains('theme-switching')) n.lastSwitch = t;
        const last = Math.max(n.lastPlace, n.lastAnim, n.lastSwitch, ...n.light.map((x) => x.t), n.usable, n.pressed);
        if ((n.usable && t - last >= 500 && t - n.usable >= (n.afterMs ?? 0)) || t - n.pressed > n.cap) {
          n.settled = t - n.pressed > n.cap ? 0 : last;
          n.after = document.querySelectorAll('*').length;
          performance.mark(n.settled ? 'nav-settled' : 'nav-done');
          n.armed = false; n.done = true;
          return;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  n.stop = () => { n.armed = false; };
  n.read = () => {
    const p = n.pressed, rel = (t) => (t ? Math.round((t - p) * 10) / 10 : null);
    const scripts = performance.getEntriesByType('resource').filter((e) => /\\.(m?js|css)(\\?|$)/.test(e.name) && p && e.startTime >= p && (!n.settled || e.startTime <= n.settled))
      .map((e) => ({ name: e.name.split('/').pop(), at: rel(e.startTime), end: rel(e.responseEnd), bytes: e.encodedBodySize || e.transferSize || 0, decoded: e.decodedBodySize || 0, ms: Math.round(e.duration), transfer: e.transferSize, body: e.decodedBodySize, url: e.name }));
    return {
      pressed: p, accepted: p ? 0 : null, commit: rel(n.commit), done: n.done, movingAtCap: !n.settled && n.lastAnim > 0, lastChanges: n.recent, first: { any: rel(n.firstAny), main: rel(n.firstMain), rail: rel(n.firstRail) },
      firstFrame: rel(n.firstFrame), usable: rel(n.usable), settled: rel(n.settled), skeleton: n.skeleton, activations: n.activations, lastAny: rel(n.lastAny), frames: n.frames,
      light: n.light.map((x) => ({ at: rel(x.t), light: x.light })), switching: n.switching.map((x) => ({ at: rel(x.t), on: x.on })),
      lightBefore: n.lightBefore, lightAfter: root.classList.contains('theme-light'),
      scheme: (window.__navScheme?.calls ?? []).filter((c) => c.t >= p).map((c) => ({ name: c.name, src: c.src, at: rel(c.t), ms: Math.round(c.ms * 10) / 10, getComputedStyle: c.gcs })),
      vt: n.vt.map((v) => ({ anims: v.anims, cbEnd: rel(v.cbEnd), call: rel(v.call), cb: rel(v.cb), updated: rel(v.updated), ready: rel(v.ready), readyFailed: rel(v.readyFailed), skipped: rel(v.skipped), why: v.why, finished: rel(v.finished) })),
      tasks: n.tasks.map((x) => ({ at: rel(x.start), ms: Math.round(x.ms) })),
      asks: n.asks.filter((a) => a.k === 'box').map((a) => ({ method: a.m, id: a.id, url: a.url, at: rel(a.t), back: rel(a.a), bytes: a.bytes })),
      lifeos: n.asks.filter((a) => a.k === 'lifeos').map((a) => ({ type: a.m, at: rel(a.t) })),
      scripts, anims: n.anims, animOn: Object.fromEntries(Object.entries(n.animOn).map(([k, v]) => [k, { from: rel(v.from), to: rel(v.to), frames: v.frames }])), nodes: { before: n.before, after: n.after, added: n.added, removed: n.removed, addedToUsable: n.addedU, removedToUsable: n.removedU, mutations: n.mutations }
    };
  };
})()`


/**
 * Put in every new document before the app's code (Page.addScriptToEvaluateOnNewDocument): each listener of the scheme
 * event (`docket:schemechange`) is wrapped to time its call and count its getComputedStyle calls, so a press can name
 * what the flip runs. Measurement only.
 */
export const SCHEME_TAP = `(() => {
  if (window.__navScheme) return;
  const EV = 'docket:schemechange';
  const tap = window.__navScheme = { calls: [], added: [] };
  const add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener;
  const wraps = new WeakMap();
  const gcs = window.getComputedStyle;
  let inside = null;
  window.getComputedStyle = function (...args) { if (inside) inside.gcs++; return gcs.apply(this, args); };
  EventTarget.prototype.addEventListener = function (type, fn, options) {
    if (type === EV && typeof fn === 'function') {
      let w = wraps.get(fn);
      if (!w) {
        w = function (event) {
          const rec = { name: fn.name || '(anonymous)', src: String(fn).slice(0, 120), t: performance.now(), gcs: 0, ms: 0 };
          const before = inside; inside = rec;
          try { return fn.call(this, event); } finally { rec.ms = performance.now() - rec.t; inside = before; tap.calls.push(rec); if (tap.calls.length > 2000) tap.calls.splice(0, 1000); }
        };
        wraps.set(fn, w);
      }
      tap.added.push(fn.name || String(fn).slice(0, 60));
      return add.call(this, type, w, options);
    }
    return add.call(this, type, fn, options);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, options) {
    return remove.call(this, type, type === EV && wraps.has(fn) ? wraps.get(fn) : fn, options);
  };
})()`

export interface NavAsk { method: string; id: string; url: string; at: number; back: number | null }
export interface NavRead {
  pressed: number
  skeleton: boolean
  activations: number
  accepted: number | null
  commit: number | null
  first: { rail: number | null; main: number | null; any: number | null }
  lightBefore: boolean
  lightAfter: boolean
  switching: { at: number; on: boolean }[]
  scheme: { name: string; ms: number }[]
  vt: { call: number; cb: number | null; cbEnd: number | null; ready: number | null; readyFailed: number | null; skipped: number | null; finished: number | null }[]
  firstFrame: number | null
  usable: number | null
  settled: number | null
  done: boolean
  movingAtCap: boolean
  tasks: { at: number; ms: number }[]
  asks: NavAsk[]
  lifeos: { type: string; at: number }[]
  scripts: { name: string; at: number; end: number; bytes: number; decoded: number; url: string; cdpBytes?: number | null }[]
  nodes: { before: number; after: number; addedToUsable: number; removedToUsable: number; added: number; removed: number; mutations: number }
  lastChanges: { at: number; kind: string; where: string }[]
}

/** The page's asks grouped: before first frame, before usable, in the second after usable; and the answer the paint likely waited on. Pure. */
export function askSummary(read: NavRead, kindOf: (url: string) => string) {
  const by = (list: NavAsk[]): Record<string, number> => {
    const out: Record<string, number> = {}
    for (const a of list) out[`${kindOf(a.url)}:${a.method}`] = (out[`${kindOf(a.url)}:${a.method}`] ?? 0) + 1
    return out
  }
  const first = read.firstFrame ?? Infinity
  const usable = read.usable ?? Infinity
  const beforeFirst = read.asks.filter((a) => a.at <= first)
  const beforeUsable = read.asks.filter((a) => a.at <= usable)
  const afterUsable = read.asks.filter((a) => a.at > usable && a.at <= usable + 1000)
  // An answer that came back before a stamp and within 40 ms of it (two frames) is one that stamp waited on.
  const waited = (stamp: number | null) => stamp === null ? [] : beforeUsable
    .filter((a) => a.at <= stamp && a.back !== null && a.back <= stamp && stamp - a.back <= 40)
    .map((a) => `${kindOf(a.url)}:${a.method} sent +${a.at} back +${a.back}`)
  const lifeos = (to: number) => read.lifeos.filter((l) => l.at <= to).length
  return {
    beforeFirst: by(beforeFirst), beforeUsable: by(beforeUsable), afterUsable: by(afterUsable),
    lifeosBeforeFirst: lifeos(first), lifeosBeforeUsable: lifeos(usable),
    firstWaitedOn: waited(read.firstFrame), usableWaitedOn: waited(read.usable),
    timeline: beforeUsable.map((a) => `${kindOf(a.url)}:${a.method} +${a.at}→${a.back === null ? 'open' : '+' + a.back}`)
  }
}


export type NavPorts = { box: number[]; lifeos: number[] }
export interface NavOptions {
  watch: string
  ignore?: string
  cap: number
  afterMs?: number
  lightTarget?: boolean
  onDown?: boolean
}

export function armNav(ports: NavPorts, frame: string, usable: string, options: NavOptions): string {
  return `window.__nav.arm(${JSON.stringify(ports)}, () => (${frame}), () => (${usable}), ${JSON.stringify(options)})`
}

export function navigationSample(
  read: NavRead | null, recalcs: number | null, counts = zero(), after = zero(), error?: string
): Sample {
  const summary = read && askSummary(read, () => 'box')
  return {
    first: read?.commit ?? null, accepted: read?.accepted ?? null, commit: read?.commit ?? null,
    firstFrame: read?.firstFrame ?? null, usable: read?.usable ?? null, settled: read?.settled ?? null,
    longest: Math.max(0, ...(read?.tasks ?? []).map((task) => task.ms)),
    recalcs, nodesBuilt: read?.nodes.added, elementsBefore: read?.nodes.before,
    asksSent: read ? read.asks.length + read.lifeos.length : undefined,
    asksAwaited: summary?.firstWaitedOn.length,
    counts, after, ...(error ? { error } : {})
  }
}

export function navigationSampleFailure(sample: Sample): string | undefined {
  if (sample.error) return sample.error
  const stamps = [sample.accepted, sample.commit, sample.firstFrame, sample.usable, sample.settled]
  if (stamps.some((stamp, i) => stamp == null || !Number.isFinite(stamp) || stamp < (stamps[i - 1] ?? 0))) {
    return 'missing or cut-short navigation stamps'
  }
  if ([sample.recalcs, sample.nodesBuilt, sample.asksSent, sample.asksAwaited].some((count) => count == null || !Number.isInteger(count) || count < 0)) {
    return 'missing navigation counts'
  }
  return undefined
}

export function navigationRowFailure(samples: Sample[]): string | undefined {
  if (!samples.length) return 'no navigation samples'
  for (const [i, sample] of samples.entries()) {
    const error = navigationSampleFailure(sample)
    if (error) return `${sample.case ?? 'press ' + (i + 1)}: ${error}`
  }
  return undefined
}
