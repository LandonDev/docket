import { isTempCodeOrigin, TEMPCODE_ORIGIN_REFUSAL, type TempCodeOrigins } from '../../../remote/tempcodeOrigins'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { arch, release } from 'node:os'
import { join } from 'node:path'
import { PassThrough, type Readable, type Writable } from 'node:stream'
import { createInterface } from 'node:readline'
import type { spawn as nodeSpawn } from 'node:child_process'
import {
  COMPUTER_METHODS,
  COMPUTER_PROTOCOL,
  RPC_ERROR,
  type ComputerAction,
  type ComputerError,
  type ComputerMethod,
  type ComputerParams,
  type ComputerResult,
  type Observation,
  type Shot,
  type StepResult,
  type Tier,
  type WaitOptions,
  type WaitReport
} from '@shared/computer/protocol'
import { hasRoleDefault, parseKeyCombo, parseModifiers, type LineFrame, type Modifier } from '@shared/computer/observation'
import { isFormsHost } from '@shared/work/msforms'
import { ADDRESS_NAME, IndexBook, observationText, readTree, withChrome, type AxNode, type ReadTree } from './ax'
import { Cdp } from './cdp'
import { PAGE_HEIGHT, PAGE_WIDTH } from './display'

/**
 * The Linux computer-use service (docs/computer-protocol.md §28): the wire
 * of `tc-computer` (newline JSON-RPC 2.0, every method of §3, the
 * observation grammar of §4), answered for the box's Chromium over the
 * DevTools protocol. It runs in the host's process behind a stdio pair, so
 * the host's `ComputerService`, sessions, tools and the hold (run.ts) drive
 * it exactly as they drive the Mac's service.
 *
 * One app, "Chromium", whose windows are its pages. Input goes into the
 * page by DevTools (`process` tier): it never touches a person's pointer
 * or keyboard, and the box has none. Only http and https pages open.
 */

export const BOX_BROWSER_APP = { name: 'Chromium', bundleId: 'org.chromium.Chromium' } as const

export interface BrowserLink {
  endpoint(): Promise<string>
  pid(): number | null
  touch(): void
  /** The browser runs headed on its private display (stage.ts): each page is its own full-screen window, and nothing here raises one. */
  headed?(): boolean
  /** One new page and its target: the stage's own way, so a headed page is a window in its place. Absent: a plain tab. */
  open?(url: string): Promise<string>
  /** The browser's windows are in their places (the stage took in the one it started with). */
  ready?(): Promise<unknown>
  /** The display's pixels for each of a page's (the headed browser draws at this scale); 1 when absent. */
  scale?(): number
}

class Refused extends Error {
  constructor(readonly error: ComputerError) {
    super(error.message)
  }
}
const refuse = (kind: ComputerError['kind'], message: string, more: Partial<ComputerError> = {}): never => {
  throw new Refused({ kind, message, ...more })
}

interface Page {
  targetId: string
  window: number
  title: string
  url: string
  /** the page that opened this one (Chromium's openerId), for a popup */
  opener?: string
}

interface SessionState {
  book: IndexBook
  seq: number
  pointer: [number, number] | null
  /** the address bar: focused, and what was typed into it */
  address: { focused: boolean; draft: string | null; page: string | null }
  shots: number
  /** the controls of the last read by name: what a `named` target finds */
  names: { name: string; index: number }[]
  /** the page this session last used: its main window */
  main: string | null
}

const SAFE_URL = /^(https?:\/\/|about:blank$)/i

/** Pages the host keeps for itself (the Outlook on the web carrier's tab): no thread sees or drives them. */
export const RESERVED_TARGETS = new Set<string>()
/** The address a reserved tab is made at, so no thread takes it in the moment before it is listed. */
export const RESERVED_URL = 'about:blank#tc-reserved'

/**
 * His mailbox is reached through the Office tools, never driven: the
 * imported sign-in serves every tab, and Outlook on the web acts on bare
 * keys (Delete, E) that no hold can read as outward.
 */
export const AGENT_CLOSED_HOSTS = ['outlook.office.com', 'outlook.office365.com', 'outlook.live.com', 'outlook.cloud.microsoft']
export function closedToAgents(url: string): boolean {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
  return AGENT_CLOSED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
}
const CLOSED = 'his mailbox is not driven in the browser: use the office_* tools for his mail and calendar'

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return null
  }
}

/**
 * Microsoft Forms is driven only by the msforms carrier (docs/agents/work-msforms.md), through sessions the host
 * marks with `carrierSession()`: every other session is refused an open, a navigation, a read and an act on these
 * hosts (and their subdomains) before the request leaves, and is never shown a window whose page is on one.
 */
export const CARRIER_ONLY_HOSTS = ['forms.office.com', 'forms.cloud.microsoft', 'forms.microsoft.com'] as const
/** A test's own list in place of Forms' (the local test site stands in for the host); null is Forms' again. */
let carrierHostsForTest: readonly string[] | null = null
export function setCarrierOnlyHostsForTest(hosts: readonly string[] | null): void {
  carrierHostsForTest = hosts
}
export function carrierOnly(url: string): boolean {
  const host = hostOf(url)
  if (!host) return false
  return carrierHostsForTest ? carrierHostsForTest.some((h) => host === h || host.endsWith(`.${h}`)) : isFormsHost(host)
}
export const FORMS_OPEN = 'refused: Microsoft Forms pages are reached only through the msform tools; nothing was opened.'
/** What a picture asked on a carrier session answers (review 21): no image of a page the carrier drives is made. */
const CARRIER_NO_PICTURE = 'the carrier takes no pictures of the pages it drives'
const FORMS_SEEN = 'refused: Microsoft Forms pages are reached only through the msform tools; nothing on that page was read or done.'

/** Service sessions the host made for the carrier. Only host code adds one: a tool call never names its session. */
const CARRIER_SESSIONS = new Set<string>()
/**
 * A new service session id marked as the carrier's, until `endCarrierSession`. Its id passes `serviceSessionId`
 * unchanged, so a thread id of this name is the service session of the same name.
 */
export function carrierSession(): string {
  const id = `tc-carrier-${randomUUID()}`
  CARRIER_SESSIONS.add(id)
  return id
}
export function endCarrierSession(id: string): void {
  CARRIER_SESSIONS.delete(id)
}
export const isCarrierSession = (session: string | undefined): boolean => session !== undefined && CARRIER_SESSIONS.has(session)

/** What the carrier's cleanup answers: a fixed word, so a failure shows without the page's own words. */
export type CarrierClearStatus = 'closed' | 'kept' | 'gone'

/** What a carrier's in-page request may carry. `body` and `digest` go only with the one POST it may make (`carrierPostAllowed`). */
export interface CarrierFetchOptions {
  bytes?: boolean
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  /** the request's body: only with a POST */
  body?: string
  /** sends the page's own request digest (SharePoint's `X-RequestDigest`): only with a POST */
  digest?: boolean
}

/** The one SharePoint request the carrier may POST: a file moved by MoveCopyUtil, on a site's own address. */
const MOVE_ENDPOINT = /^(\/(?:sites|teams|personal)\/[^/]+)\/_api\/SP\.MoveCopyUtil\.MoveFileByPath\(\)$/i

/**
 * The carrier POSTs one thing alone (msforms "Moving a form"): SharePoint's MoveFileByPath at the site the page is on,
 * with no query. Every other POST, on any address, is refused before the page is asked. Answers the site's own path
 * (`/sites/<site>`), from which the page's digest is asked, or null.
 */
export function carrierPostAllowed(url: string, pageUrl: string): string | null {
  let u: URL
  let page: URL
  try {
    u = new URL(url)
    page = new URL(pageUrl)
  } catch {
    return null
  }
  if (u.search || u.hash || u.origin !== page.origin) return null
  const site = MOVE_ENDPOINT.exec(u.pathname)?.[1]
  if (!site) return null
  const at = decodeURIComponent(page.pathname).toLowerCase()
  const own = decodeURIComponent(site).toLowerCase()
  return at === own || at.startsWith(`${own}/`) ? site : null
}

/**
 * The in-page request the carrier makes (review 24): it runs only while the page's live origin is still the one the
 * host checked, follows no redirect (`redirect: 'error'`, and a response that says it was redirected answers 0), and
 * answers a fixed shape. Status -1: the page is somewhere else now; 0: the request failed or was redirected. With
 * `digest`, the page's own request digest goes with it: the one the page holds, else the one its site's
 * `/_api/contextinfo` issues (`digestUrl`), a request that changes nothing.
 */
export function carrierFetchExpression(url: string, origin: string, o: CarrierFetchOptions = {}, digestUrl?: string): string {
  const digest = o.digest && digestUrl
    ? `let digest = (globalThis._spPageContextInfo && globalThis._spPageContextInfo.formDigestValue) || null
    if (!digest) {
      const c = await fetch(${JSON.stringify(digestUrl)}, { method: 'POST', credentials: 'include', redirect: 'error', headers: { Accept: 'application/json;odata=nometadata' } })
      if (c.redirected || c.type === 'opaqueredirect' || new URL(c.url).origin !== ${JSON.stringify(origin)} || c.status !== 200) return { status: 0 }
      digest = JSON.parse(await c.text()).FormDigestValue || null
      if (!digest) return { status: 0 }
    }
    headers['X-RequestDigest'] = digest`
    : ''
  return `(async () => {
    if (location.origin !== ${JSON.stringify(origin)}) return { status: -1 }
    const headers = ${JSON.stringify(o.headers ?? {})}
    ${digest}
    const r = await fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(o.method ?? 'GET')}, credentials: 'include', redirect: 'error', headers${o.body !== undefined ? `, body: ${JSON.stringify(o.body)}` : ''} })
    if (r.redirected || r.type === 'opaqueredirect' || new URL(r.url).origin !== ${JSON.stringify(origin)}) return { status: 0 }
    if (!${o.bytes ? 'true' : 'false'}) return { status: r.status, text: await r.text() }
    const b = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000))
    return { status: r.status, base64: btoa(s) }
  })()`
}

/**
 * Pages a carrier session owns, by Chromium's target id (review 2): every page it opens, reserved before it loads
 * anything, and every page opened from one of them (a popup, by its `openerId`, at any depth). No other session lists,
 * reads, pictures, watches or acts on one; the carrier closes them all at its end (`carrierRelease`). An entry outlives
 * its session until its page is gone: a page that could not be closed stays reserved.
 */
export const CARRIER_TARGETS = new Map<string, string>()

/** The carrier session that owns a page, if one does. */
export const carrierOwnerOf = (targetId: string): string | undefined => CARRIER_TARGETS.get(targetId)

/**
 * Takes every page opened from an owned one for its opener's carrier, through any depth of openers, and forgets the
 * owners of pages that are gone. `targets` is Chromium's whole list (`Target.getTargets`).
 */
export function inheritCarrierTargets(targets: readonly { targetId: string; openerId?: string }[], owned: Map<string, string> = CARRIER_TARGETS): void {
  const live = new Set(targets.map((t) => t.targetId))
  for (const id of [...owned.keys()]) if (!live.has(id)) owned.delete(id)
  for (let changed = true; changed; ) {
    changed = false
    for (const t of targets) {
      const owner = t.openerId ? owned.get(t.openerId) : undefined
      if (owner && !owned.has(t.targetId)) {
        owned.set(t.targetId, owner)
        changed = true
      }
    }
  }
}

/** Whether a session may see a page: one no carrier owns, or one its own carrier session owns. */
export const carrierLets = (targetId: string, session: string | undefined, owned: ReadonlyMap<string, string> = CARRIER_TARGETS): boolean => {
  const owner = owned.get(targetId)
  return owner === undefined || owner === session
}

export const MODIFIER_BITS: Record<Modifier, number> = { alt: 1, ctrl: 2, super: 4, shift: 8 }

/** A key as DevTools dispatches it. */
export function keyOf(name: string): { key: string; code: string; keyCode: number; text?: string } {
  const named: Record<string, [string, string, number, string?]> = {
    Return: ['Enter', 'Enter', 13, '\r'],
    Tab: ['Tab', 'Tab', 9],
    Escape: ['Escape', 'Escape', 27],
    BackSpace: ['Backspace', 'Backspace', 8],
    Delete: ['Delete', 'Delete', 46],
    space: [' ', 'Space', 32, ' '],
    Up: ['ArrowUp', 'ArrowUp', 38],
    Down: ['ArrowDown', 'ArrowDown', 40],
    Left: ['ArrowLeft', 'ArrowLeft', 37],
    Right: ['ArrowRight', 'ArrowRight', 39],
    Home: ['Home', 'Home', 36],
    End: ['End', 'End', 35],
    Page_Up: ['PageUp', 'PageUp', 33],
    Page_Down: ['PageDown', 'PageDown', 34]
  }
  const n = named[name]
  if (n) return { key: n[0], code: n[1], keyCode: n[2], ...(n[3] ? { text: n[3] } : {}) }
  if (/^F([1-9]|1[0-2])$/.test(name)) return { key: name, code: name, keyCode: 111 + Number(name.slice(1)) }
  if ([...name].length === 1) {
    const up = name.toUpperCase()
    const code = /[a-z]/i.test(name) ? `Key${up}` : /\d/.test(name) ? `Digit${name}` : ''
    return { key: name, code, keyCode: up.charCodeAt(0), text: name }
  }
  return refuse('invalid_key', `"${name}" is not a key this service knows`)
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

export interface BoxServiceOptions {
  origins?: () => TempCodeOrigins
  refusedRequests?: () => number
  refreshOriginFence?: () => void
  browser: BrowserLink
  /** told the page a session last used, each time it uses one: what a stream of that thread's pane shows after its session stops */
  onPage?: (session: string, targetId: string) => void
  /** run on every use of the browser, after its connection is up: the login import's check */
  use?: (cdp: Cdp) => Promise<unknown>
  now?: () => number
  log?: (line: string) => void
}

export class BoxComputerService {
  readonly epoch = randomUUID()
  private cdp: Cdp | null = null
  private connecting: Promise<Cdp> | null = null
  private readonly attached = new Map<string, string>()
  /** frames drawn in a process of their own (out-of-process iframes), by frame id: their DevTools session */
  private readonly oopifs = new Map<string, string>()
  private readonly windows = new Map<string, number>()
  private nextWindow = 1
  private mainTarget: string | null = null
  private readonly sessions = new Map<string, SessionState>()
  private initialized = false
  private dataDir = ''
  private readonly startedAt: number
  private readonly running = new Map<number, AbortController>()
  /** the browser's pid at the last connection: a new one is told as `apps/changed` */
  private lastPid: number | null = null

  constructor(private readonly opts: BoxServiceOptions) {
    this.startedAt = this.now()
  }

  private now(): number {
    return (this.opts.now ?? Date.now)()
  }

  /** Device pixels for each of a page's CSS pixels: what Chromium's pictures are in. */
  private scale(): number {
    return this.opts.browser.scale?.() ?? 1
  }

  // ── the wire ─────────────────────────────────────────────────────────

  /** Reads frames from `input` and answers on `output` until EOF or `shutdown`. */
  serve(input: Readable, output: Writable): Promise<void> {
    const write = (frame: object) => output.write(`${JSON.stringify(frame)}\n`)
    this.notify = (method, params) => write({ jsonrpc: '2.0', method, params })
    return new Promise((resolve) => {
      const lines = createInterface({ input })
      const end = () => {
        lines.close()
        this.close()
        resolve()
      }
      lines.on('close', end)
      lines.on('line', (line) => {
        let frame: { id?: number; method?: string; params?: Record<string, unknown> }
        try {
          frame = JSON.parse(line)
        } catch {
          return void write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
        }
        if (frame.method === '$/cancel') return void this.running.get(Number(frame.params?.id))?.abort()
        if (frame.method === 'capture.stream.ack') return void this.acked(String(frame.params?.stream ?? ''))
        if (frame.id === undefined || !frame.method) return
        const id = frame.id
        void this.answer(frame.method, frame.params ?? {}, id).then((reply) => {
          write({ jsonrpc: '2.0', id, ...reply })
          if (frame.method === 'shutdown' && 'result' in reply) setImmediate(end)
        })
      })
    })
  }

  private async answer(method: string, raw: unknown, id: number): Promise<{ result: unknown } | { error: { code: number; message: string; data?: ComputerError } }> {
    if (!(method in COMPUTER_METHODS)) return { error: { code: -32601, message: `no method ${method}` } }
    const m = method as ComputerMethod
    const parsed = COMPUTER_METHODS[m].params.safeParse(raw)
    if (!parsed.success) return { error: { code: -32602, message: `invalid params: ${parsed.error.issues[0]?.message ?? 'bad shape'}` } }
    if (m !== 'initialize' && !this.initialized)
      return { error: { code: RPC_ERROR.computer, message: 'initialize first', data: { kind: 'not_initialized', message: 'initialize first' } } }
    const abort = new AbortController()
    this.running.set(id, abort)
    const before = m === 'apps.launch' || m === 'action.run' || m === 'action.batch' ? this.opts.refusedRequests?.() : undefined
    const blocked = (): boolean => before !== undefined && before !== this.opts.refusedRequests?.()
    try {
      this.opts.refreshOriginFence?.()
      const result = await this.handle(m, parsed.data as never, abort.signal)
      if (blocked()) refuse('browser_refused', TEMPCODE_ORIGIN_REFUSAL)
      return { result }
    } catch (err) {
      const data: ComputerError =
        err instanceof Refused ? err.error : blocked() ? { kind: 'browser_refused', message: TEMPCODE_ORIGIN_REFUSAL } : abort.signal.aborted ? { kind: 'cancelled', message: 'cancelled' } : { kind: 'timeout', message: `the browser did not answer: ${(err as Error).message}` }
      return { error: { code: RPC_ERROR.computer, message: data.message, data } }
    } finally {
      this.running.delete(id)
    }
  }

  private async handle<M extends ComputerMethod>(method: M, p: ComputerParams<M>, signal: AbortSignal): Promise<ComputerResult<M>> {
    const params = p as Record<string, unknown> & ComputerParams<M>
    switch (method) {
      case 'initialize': {
        const q = params as ComputerParams<'initialize'>
        if (q.protocol !== COMPUTER_PROTOCOL) refuse('protocol_mismatch', `this service speaks protocol ${COMPUTER_PROTOCOL}`)
        this.initialized = true
        this.dataDir = q.dataDir
        return {
          protocol: COMPUTER_PROTOCOL,
          service: { version: '1', build: 'box-cdp' },
          epoch: this.epoch,
          os: { version: `Linux ${release()}`, arch: arch() },
          permissions: { accessibility: true, screenRecording: true },
          displays: [{ id: 1, frame: { x: 0, y: 0, w: PAGE_WIDTH, h: PAGE_HEIGHT }, scale: this.scale() }],
          features: []
        } as ComputerResult<M>
      }
      case 'shutdown':
      case 'escape.watch':
        return {} as ComputerResult<M>
      case 'capture.stream.stop':
        await this.stopStream(String(params.stream))
        return {} as ComputerResult<M>
      case 'permissions.get':
      case 'permissions.request':
        return { accessibility: true, screenRecording: true } as ComputerResult<M>
      case 'session.open':
        this.session(String(params.session))
        return {} as ComputerResult<M>
      case 'session.close':
        this.sessions.delete(String(params.session))
        return {} as ComputerResult<M>
      case 'clipboard.state':
        return { changeCount: 0, foreignChangeAt: null, watchingSince: this.startedAt } as ComputerResult<M>
      case 'input.restoreSession':
        return { frontmost: 'nothing', pointer: 'nothing', held: null } as ComputerResult<M>
      case 'input.probe': {
        const q = params as ComputerParams<'input.probe'>
        this.appOf(q.app)
        return {
          pid: this.pid(),
          bundleId: BOX_BROWSER_APP.bundleId,
          keyWindow: 'target',
          results: (q.classes ?? ['scroll', 'key', 'click']).map((c) => ({ class: c, outcome: 'honoured' as const, restored: true, ms: 0 }))
        } as ComputerResult<M>
      }
      case 'capture.stream.start':
        return (await this.startStream(params as ComputerParams<'capture.stream.start'>)) as ComputerResult<M>
      case 'apps.list': {
        // no session names this call: a carrier-only page is listed to no one
        const pages = this.seenBy(await this.pages(), undefined)
        return { apps: [this.appInfo(pages, (params as ComputerParams<'apps.list'>).windows === true)] } as ComputerResult<M>
      }
      case 'apps.launch':
        return (await this.launch(params as ComputerParams<'apps.launch'>)) as ComputerResult<M>
      case 'state.get':
        return (await this.stateGet(params as ComputerParams<'state.get'>, signal)) as ComputerResult<M>
      case 'action.run': {
        const q = params as ComputerParams<'action.run'>
        const r = await this.runSteps(q, [q.action], q.wait, q.wait, signal)
        return { step: r.steps[0]!, ...r.closing } as ComputerResult<M>
      }
      case 'action.batch': {
        const q = params as ComputerParams<'action.batch'>
        const r = await this.runSteps(q, q.actions, q.stepWait, q.wait, signal)
        return { steps: r.steps, waited: r.waited, ...r.closing } as ComputerResult<M>
      }
      case 'capture.screenshot': {
        const q = params as ComputerParams<'capture.screenshot'>
        this.appOf(q.app)
        const page = await this.pageOf(q.window, q.session)
        return (await this.shot(q.session, page, { maxEdge: q.maxEdge, region: q.region, format: q.format })) as ComputerResult<M>
      }
    }
    return refuse('action_unsupported', `${method} is not served on the box`)
  }

  close(): void {
    for (const id of [...this.streams.keys()]) void this.stopStream(id)
    for (const a of this.running.values()) a.abort()
    this.cdp?.close()
    this.cdp = null
  }

  // ── the live picture (§6, the host's preview relay) ──────────────────

  private notify: (method: string, params: object) => void = () => {}
  private readonly streams = new Map<string, { cdp: Cdp; sid: string; off: () => void; unacked: number; seq: number }>()

  /**
   * A page's live picture: Chromium's screencast, a frame forwarded at most
   * `fps` a second and never more than two ahead of the host's acks; every
   * frame of Chromium's is acked at once, so it keeps drawing.
   */
  private async startStream(q: ComputerParams<'capture.stream.start'>): Promise<{ stream: string; width: number; height: number }> {
    this.appOf(q.app)
    await this.stopStream(q.stream)
    if (isCarrierSession(q.session)) refuse('capture_failed', CARRIER_NO_PICTURE)
    const page = await this.pageOf(q.window, q.session)
    this.fence(page.url, q.session, FORMS_SEEN)
    const { cdp, sid } = await this.on(page)
    const edge = q.maxEdge ?? 960
    const gap = 1000 / (q.fps ?? 4)
    const m = await cdp.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics', {}, sid)
    // the screencast's frames are the page's device pixels, cut down to the edge; its sizes are the page's own units
    const dsf = this.scale()
    const size = (cssW: number, cssH: number) => {
      const [w, h] = [cssW * dsf, cssH * dsf]
      const k = Math.min(1, edge / Math.max(w, h, 1))
      return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) }
    }
    let last = 0
    const s = { cdp, sid, off: () => {}, unacked: 0, seq: 0 }
    s.off = cdp.on('Page.screencastFrame', (p, from) => {
      if (from !== sid) return
      void cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }, sid).catch(() => {})
      const now = this.now()
      if (now - last < gap || s.unacked >= 2) return
      last = now
      s.unacked++
      const meta = p.metadata as { deviceWidth: number; deviceHeight: number }
      this.notify('capture/frame', { stream: q.stream, seq: ++s.seq, ts: now, ...size(meta.deviceWidth, meta.deviceHeight), format: 'jpeg', data: p.data })
    })
    this.streams.set(q.stream, s)
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: edge, maxHeight: edge, everyNthFrame: 1 }, sid)
    return { stream: q.stream, ...size(m.cssVisualViewport.clientWidth, m.cssVisualViewport.clientHeight) }
  }

  private acked(stream: string): void {
    const s = this.streams.get(stream)
    if (s && s.unacked > 0) s.unacked--
  }

  private async stopStream(stream: string): Promise<void> {
    const s = this.streams.get(stream)
    if (!s) return
    this.streams.delete(stream)
    s.off()
    if ([...this.streams.values()].some((o) => o.sid === s.sid)) return
    await s.cdp.send('Page.stopScreencast', {}, s.sid).catch(() => {})
  }

  // ── the browser ──────────────────────────────────────────────────────

  private async browser(): Promise<Cdp> {
    const cdp = await this.connect()
    await this.opts.use?.(cdp).catch((err) => this.opts.log?.(`box browser: ${(err as Error).message}`))
    return cdp
  }

  private async connect(): Promise<Cdp> {
    this.opts.browser.touch()
    if (this.cdp?.alive) return this.cdp
    this.connecting ??= (async () => {
      const cdp = await Cdp.open(await this.opts.browser.endpoint())
      this.attached.clear()
      cdp.onClose(() => {
        if (this.cdp === cdp) this.cdp = null
        this.attached.clear()
      })
      cdp.on('Target.detachedFromTarget', (p) => {
        for (const [t, s] of this.attached) if (s === p.sessionId) this.attached.delete(t)
        for (const [f, s] of this.oopifs) if (s === p.sessionId) this.oopifs.delete(f)
      })
      // A frame of another site runs in its own process: auto-attach hands it over as a session of its own.
      cdp.on('Target.attachedToTarget', (p) => {
        const info = p.targetInfo as { type: string; targetId: string }
        if (info.type !== 'iframe') return
        const child = String(p.sessionId)
        this.oopifs.set(info.targetId, child)
        void Promise.all(['DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, child)))
          .then(() => cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, child))
          .catch(() => {})
      })
      this.cdp = cdp
      // A browser started again has a new pid: the host's sessions cached the old one by name, and would find no
      // "Chromium" until told (P2: every carrier call after a restart missed the app).
      const pid = this.pid()
      if (this.lastPid !== null && this.lastPid !== pid) this.notify('apps/changed', { pid, bundleId: BOX_BROWSER_APP.bundleId, name: BOX_BROWSER_APP.name, change: 'launched' })
      this.lastPid = pid
      // the stage's own connection failing is not this one failing: the page is still read and acted on
      await this.opts.browser.ready?.().catch((err) => this.opts.log?.(`box browser: its windows were not placed: ${(err as Error).message}`))
      return cdp
    })().finally(() => (this.connecting = null))
    return this.connecting
  }

  // ── the msforms carrier's own page calls (no tool reaches these; carrier.ts in msforms) ──────────

  /**
   * Every page this carrier session may see, with its window id and address: its own, the popups they opened, and the
   * pages no carrier owns. The carrier follows the window a press opened by its id.
   */
  async carrierPages(session?: string): Promise<{ window: number; url: string; target: string; opener?: string }[]> {
    return (await this.pages()).filter((p) => carrierLets(p.targetId, session)).map((p) => ({ window: p.window, url: p.url, target: p.targetId, ...(p.opener ? { opener: p.opener } : {}) }))
  }

  /**
   * A carrier session's end (review 2): every page it owns, and every page opened from one, closed. The browser's last
   * page is emptied instead and let go, as `carrierClose` does. A page that would not close stays reserved, so it is
   * never shown to another session; the answer says how many did not.
   */
  async carrierRelease(session: string): Promise<{ closed: number; kept: number }> {
    let closed = 0
    let kept = 0
    let pages: Page[]
    try {
      pages = await this.pages()
    } catch {
      return { closed, kept: [...CARRIER_TARGETS.values()].filter((s) => s === session).length }
    }
    for (const page of pages.filter((p) => CARRIER_TARGETS.get(p.targetId) === session)) {
      try {
        const emptied = (await this.pages()).length <= 1
        await this.carrierClose(page.window)
        // A closed page stays reserved until Chromium no longer lists it (a close answers before the page is gone):
        // its entry goes in the next list (`inheritCarrierTargets`). An emptied last page holds nothing of the carrier's.
        if (emptied) CARRIER_TARGETS.delete(page.targetId)
        closed++
      } catch {
        kept++
      }
    }
    // entries whose pages are already gone
    const live = new Set(pages.map((p) => p.targetId))
    for (const [id, s] of [...CARRIER_TARGETS]) if (s === session && !live.has(id)) CARRIER_TARGETS.delete(id)
    return { closed, kept }
  }

  /**
   * Closes one page by its window id. The browser's last page is emptied instead: a headed Chromium quits with its
   * last window, and the next request would meet a browser that is gone (P1, 2026-11-24).
   */
  async carrierClose(window: number): Promise<void> {
    const pages = await this.pages()
    const page = pages.find((p) => p.window === window)
    if (!page) return
    if (pages.length > 1) return void (await (await this.browser()).send('Target.closeTarget', { targetId: page.targetId }))
    const { cdp, sid } = await this.on(page)
    await cdp.send('Page.navigate', { url: 'about:blank' }, sid)
  }

  /**
   * A carrier session's own page loaded again at its own address (msforms carrier/wire.ts: a form's builder kept
   * between operations shows the form as it was then, so it is loaded again before it is driven). Only a page that
   * session owns; the answer comes once the new document is committed.
   */
  async carrierReload(window: number, session: string): Promise<void> {
    const page = (await this.pages()).find((p) => p.window === window && CARRIER_TARGETS.get(p.targetId) === session)
    if (!page) throw new Error('no such window in the box browser')
    const { cdp, sid } = await this.on(page)
    await cdp.send('Page.navigate', { url: page.url }, sid)
  }

  /**
   * A request from inside one page, as the signed-in page itself would make it: only to the page's own origin and never
   * to a Forms host (the carrier reads SharePoint from the folder's site page). The body comes back as bytes or JSON.
   */
  async carrierFetch(window: number, url: string, o: CarrierFetchOptions = {}, session?: string): Promise<{ status: number; json?: unknown; bytes?: Uint8Array }> {
    // only a page this carrier session may see: its own, or one no carrier owns
    const page = (await this.pages()).find((p) => p.window === window && carrierLets(p.targetId, session))
    if (!page) throw new Error('no such window in the box browser')
    const target = new URL(url)
    if (isFormsHost(target.hostname) || new URL(page.url).origin !== target.origin) throw new Error('the carrier asks only the page\'s own origin')
    // a GET reads; the one POST is a move of a form's workbook on the page's own site, and only it carries a body or digest
    const post = (o.method ?? 'GET') === 'POST'
    const site = post ? carrierPostAllowed(url, page.url) : null
    if (post && !site) throw new Error('the carrier posts only a move of a form\'s workbook, on the page\'s own site')
    if (!post && (o.body !== undefined || o.digest)) throw new Error('the carrier sends a body only with its one POST')
    const { cdp, sid } = await this.on(page)
    const expression = carrierFetchExpression(url, target.origin, o, site ? `${target.origin}${site}/_api/contextinfo` : undefined)
    const { result, exceptionDetails } = await cdp.send<{ result: { value?: { status: number; text?: string; base64?: string } }; exceptionDetails?: unknown }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sid)
    // a fetch that failed (a refused redirect, the network) answers status 0, never the error's own words
    const v = !exceptionDetails && typeof result.value?.status === 'number' ? result.value : { status: 0 }
    if (v.base64 !== undefined) return { status: v.status, bytes: new Uint8Array(Buffer.from(v.base64, 'base64')) }
    let json: unknown
    try {
      json = v.text ? JSON.parse(v.text) : undefined
    } catch {
      json = undefined
    }
    return { status: v.status, json }
  }

  /**
   * The carrier's cleanup (review 24): its own pages closed (`carrierRelease`), and nothing else. The storage of a named
   * origin is not cleared: in the shared profile `Storage.clearDataForOrigin` would clear it for his own pages of that
   * origin too (his SharePoint and Excel tabs), and no call limits it to the carrier's pages. A fixed status, never the
   * browser's words: `closed`, `kept` (a page would not close and stays reserved), or `gone` (no browser to ask).
   */
  async carrierClear(session: string): Promise<CarrierClearStatus> {
    try {
      const { kept } = await this.carrierRelease(session)
      return kept ? 'kept' : 'closed'
    } catch {
      return 'gone'
    }
  }

  /** One new page: the stage's window when the browser is headed, else a tab. */
  private async newPage(url: string): Promise<string> {
    if (this.opts.browser.open) return this.opts.browser.open(url)
    return (await (await this.browser()).send<{ targetId: string }>('Target.createTarget', { url })).targetId
  }

  /**
   * A headless tab behind another is never drawn, and keys reach only the tab
   * in front, so a capture and an act bring theirs forward first. A headed
   * page is the front tab of its own window and keeps painting when covered:
   * nothing raises it but the watcher (stage.ts), or an act on one page would
   * put it over the page he watches.
   */
  private async toFront(cdp: Cdp, sid: string): Promise<void> {
    if (this.opts.browser.headed?.()) return
    await cdp.send('Page.bringToFront', {}, sid).catch(() => {})
  }

  private pid(): number {
    return this.opts.browser.pid() ?? 1
  }

  /** An address this session may not open: his mailbox for every session, Forms for all but the carrier's. */
  private fence(url: string, session: string | undefined, line = FORMS_OPEN): void {
    if (this.tempCodePage(url)) refuse('browser_refused', TEMPCODE_ORIGIN_REFUSAL)
    if (closedToAgents(url)) refuse('open_refused', CLOSED)
    if (!isCarrierSession(session) && carrierOnly(url)) refuse('open_refused', line)
  }

  private tempCodePage(url: string): boolean {
    return this.opts.origins !== undefined && isTempCodeOrigin(url, this.opts.origins())
  }

  /** The pages a session sees: a carrier-only page is the carrier's alone, and a page a carrier owns is that carrier's alone. */
  private seenBy(pages: Page[], session: string | undefined): Page[] {
    const own = pages.filter((p) => !this.tempCodePage(p.url) && carrierLets(p.targetId, session))
    return isCarrierSession(session) ? own : own.filter((p) => !carrierOnly(p.url))
  }

  private async pages(): Promise<Page[]> {
    const cdp = await this.browser()
    const { targetInfos } = await cdp.send<{ targetInfos: { targetId: string; type: string; title: string; url: string; openerId?: string }[] }>('Target.getTargets')
    // a page opened from a carrier's page is that carrier's, before anyone is shown it
    inheritCarrierTargets(targetInfos)
    const pages = targetInfos.filter((t) => t.type === 'page' && !RESERVED_TARGETS.has(t.targetId) && t.url !== RESERVED_URL)
    for (const id of [...this.windows.keys()]) if (!pages.some((t) => t.targetId === id)) this.forgetPage(id)
    return pages.map((t) => {
      if (!this.windows.has(t.targetId)) this.windows.set(t.targetId, this.nextWindow++)
      return { targetId: t.targetId, window: this.windows.get(t.targetId)!, title: t.title, url: t.url, ...(t.openerId ? { opener: t.openerId } : {}) }
    })
  }

  private forgetPage(targetId: string): void {
    this.windows.delete(targetId)
    this.attached.delete(targetId)
    if (this.mainTarget === targetId) this.mainTarget = null
    for (const s of this.sessions.values()) s.book.forget(`${targetId}:`)
  }

  private appInfo(pages: Page[], windows: boolean) {
    const main = this.mainOf(pages)
    return {
      pid: this.pid(),
      bundleId: BOX_BROWSER_APP.bundleId,
      name: BOX_BROWSER_APP.name,
      active: true,
      hidden: false,
      ...(windows
        ? {
            windows: pages.map((p) => ({
              id: p.window,
              title: p.title,
              frame: { x: 0, y: 0, w: PAGE_WIDTH, h: PAGE_HEIGHT },
              main: p === main,
              focused: p === main,
              minimized: false,
              onScreen: true,
              space: 'current' as const
            }))
          }
        : {})
    }
  }

  /** The session's own page, even one it may no longer see (pageOf refuses it); else the last page used, if it sees it. */
  private mainOf(pages: Page[], session?: string): Page | undefined {
    const mine = session ? this.sessions.get(session)?.main : null
    const seen = this.seenBy(pages, session)
    return pages.find((p) => p.targetId === mine) ?? seen.find((p) => p.targetId === this.mainTarget) ?? seen[0]
  }

  /** Only the box's Chromium answers, by its name, its bundle id, a prefix of its name or its pid. */
  private appOf(ref: { app?: string; pid?: number }): void {
    if (ref.pid !== undefined) {
      if (ref.pid !== this.pid()) refuse('app_not_found', `no app with pid ${ref.pid} on the box`, { candidates: [BOX_BROWSER_APP.name] })
      return
    }
    const q = (ref.app ?? '').trim().toLowerCase()
    const names = [BOX_BROWSER_APP.name.toLowerCase(), BOX_BROWSER_APP.bundleId.toLowerCase(), 'chrome', 'google chrome', 'browser']
    if (!q || !(names.includes(q) || BOX_BROWSER_APP.name.toLowerCase().startsWith(q))) refuse('app_not_found', `the box has one app, its browser: "${BOX_BROWSER_APP.name}"`, { candidates: [BOX_BROWSER_APP.name] })
  }

  /**
   * A window by its id, by its title (`#<id>` is its id: the tools' `window` is words), or the session's own. A window
   * keeps its id for as long as its page lives, whatever its title becomes.
   */
  private async pageOf(ref: { id?: number; title?: string } | undefined, session?: string): Promise<Page> {
    let all = await this.pages()
    if (!this.seenBy(all, session).length) {
      await this.newPage('about:blank')
      all = await this.pages()
    }
    const pages = this.seenBy(all, session)
    const id = ref?.id ?? (ref?.title !== undefined && !pages.some((p) => p.title === ref.title) && /^#\d+$/.test(ref.title) ? Number(ref.title.slice(1)) : undefined)
    let page: Page | undefined
    if (id !== undefined) page = all.find((p) => p.window === id)
    else if (ref?.title !== undefined) {
      page = pages.find((p) => p.title === ref.title) ?? pages.find((p) => p.title.includes(ref.title!))
      if (!page && all.some((p) => p.title === ref.title && this.tempCodePage(p.url) && carrierLets(p.targetId, session))) {
        refuse('browser_refused', TEMPCODE_ORIGIN_REFUSAL)
      }
    }
    else page = this.mainOf(all, session)
    // a carrier's page is, to every other session, a window that is not there
    if (!page || !carrierLets(page.targetId, session)) return refuse('window_not_found', 'no such window in the box browser', { candidates: pages.map((p) => p.title) })
    this.fence(page.url, session, FORMS_SEEN)
    // the carrier's page is no one else's "last used"
    if (!isCarrierSession(session)) this.mainTarget = page.targetId
    if (session) {
      this.session(session).main = page.targetId
      this.opts.onPage?.(session, page.targetId)
    }
    return page
  }

  /** A flat DevTools session on the page, its domains on. */
  private async on(page: Page): Promise<{ cdp: Cdp; sid: string }> {
    const cdp = await this.browser()
    let sid = this.attached.get(page.targetId)
    if (!sid) {
      sid = (await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId
      this.attached.set(page.targetId, sid)
      await Promise.all(['Page.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, sid)))
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid)
      if (this.opts.browser.headed?.()) {
        // A covered page still acts focused, so keys and text sent through DevTools land in it; and a file
        // chooser is never drawn on the display, where it would sit in the picture and wait for nobody.
        await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sid).catch(() => {})
        await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }, sid).catch(() => {})
      }
    }
    return { cdp, sid }
  }

  /**
   * Every frame of the page, the page's own first: where its nodes are
   * served (a frame of the page's process through the page's session, one
   * of another site through its own), which element owns it, and where its
   * pixels sit on the page (an out-of-process frame's boxes are its own
   * viewport's). Password fields of every frame, keyed `<frame>:<backend>`,
   * and each node's parent in its frame by the same key (a shadow root's is
   * its host, a pseudo-element's its element).
   */
  private async pageFrames(page: Page): Promise<{ frames: FrameCtx[]; passwords: Set<string>; parents: Map<string, number> }> {
    const { cdp, sid } = await this.on(page)
    const frames: FrameCtx[] = []
    const passwords = new Set<string>()
    const parents = new Map<string, number>()
    const visit = async (session: string, key: string, parent: string | null, owner: number | null, offset: [number, number], depth: number): Promise<void> => {
      frames.push({ key, sid: session, parent, owner, offset })
      const { root } = await cdp.send<{ root: DomNode }>('DOM.getDocument', { depth: -1, pierce: true }, session)
      const remote: { frame: string; owner: number; parent: string }[] = []
      const walk = (n: DomNode, at: string, up: number | null) => {
        if (up !== null) parents.set(`${at}:${n.backendNodeId}`, up)
        if (n.nodeName === 'INPUT' && attr(n, 'type')?.toLowerCase() === 'password') passwords.add(`${at}:${n.backendNodeId}`)
        if (n.frameId && (n.nodeName === 'IFRAME' || n.nodeName === 'FRAME')) {
          if (n.contentDocument) {
            frames.push({ key: n.frameId, sid: session, axFrame: n.frameId, parent: at, owner: n.backendNodeId, offset })
            walk(n.contentDocument, n.frameId, null)
          } else if (this.oopifs.has(n.frameId)) remote.push({ frame: n.frameId, owner: n.backendNodeId, parent: at })
        }
        for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? []), ...(n.pseudoElements ?? [])]) walk(c, at, n.backendNodeId)
      }
      walk(root, key, null)
      if (depth >= 3) return
      for (const r of remote) {
        const box = await cdp.send<{ model: { content: number[] } }>('DOM.getBoxModel', { backendNodeId: r.owner }, session).catch(() => null)
        if (box) await visit(this.oopifs.get(r.frame)!, r.frame, r.parent, r.owner, [offset[0] + box.model.content[0]!, offset[1] + box.model.content[1]!], depth + 1).catch(() => {})
      }
    }
    await visit(sid, '', null, null, [0, 0], 0)
    return { frames, passwords, parents }
  }

  /** The page's tree with each frame's own read in under the element that owns it. */
  private async frameNodes(cdp: Cdp, frames: FrameCtx[]): Promise<AxNode[]> {
    const all: AxNode[] = []
    const reads = await Promise.all(frames.map((f) => cdp.send<{ nodes: AxNode[] }>('Accessibility.getFullAXTree', f.axFrame ? { frameId: f.axFrame } : {}, f.sid).catch(() => ({ nodes: [] as AxNode[] }))))
    for (const [i, f] of frames.entries()) {
      const id = (n: string) => (f.key ? `${f.key}|${n}` : n)
      const nodes = reads[i]!.nodes.map((n) => ({ ...n, nodeId: id(n.nodeId), childIds: (n.childIds ?? []).map(id), frame: f.key }))
      if (f.owner !== null) {
        const inner = new Set(nodes.flatMap((n) => n.childIds))
        const owner = all.find((n) => n.frame === f.parent && n.backendDOMNodeId === f.owner)
        if (owner) owner.childIds = [...(owner.childIds ?? []), ...nodes.filter((n) => !inner.has(n.nodeId)).map((n) => n.nodeId)]
      }
      all.push(...nodes)
    }
    return all
  }

  private session(id: string): SessionState {
    let s = this.sessions.get(id)
    if (!s) {
      s = { book: new IndexBook(), seq: 0, pointer: null, address: { focused: false, draft: null, page: null }, shots: 0, names: [], main: null }
      this.sessions.set(id, s)
    }
    return s
  }

  private async launch(q: ComputerParams<'apps.launch'>): Promise<ComputerResult<'apps.launch'>> {
    this.appOf({ app: q.app })
    if (q.refuse?.includes(BOX_BROWSER_APP.bundleId)) refuse('open_refused', 'that app is off limits to this call')
    const before = this.seenBy(await this.pages(), q.session)
    const launched = !this.opts.browser.pid()
    const open = q.open ?? []
    const bad = open.find((u) => !SAFE_URL.test(u))
    if (bad) refuse('open_refused', 'the box browser opens only http and https pages', { reason: 'scheme' })
    for (const url of open) this.fence(url, q.session)
    await this.browser()
    let window: { id: number; title: string } | undefined
    const carrier = isCarrierSession(q.session) ? q.session! : null
    for (const url of open) {
      // a carrier takes only a blank page it owns: another session's blank page is that session's
      const blank = before.find((p) => p.url === 'about:blank' && (!carrier || carrierOwnerOf(p.targetId) === carrier))
      if (blank && !window) {
        const { cdp: c, sid } = await this.on(blank)
        await c.send('Page.navigate', { url }, sid)
        window = { id: blank.window, title: blank.title }
      } else if (carrier || this.opts.origins) {
        // A carrier's page is made blank and reserved before it loads anything: nothing it shows is ever another's to list.
        const targetId = await this.newPage('about:blank')
        if (carrier) CARRIER_TARGETS.set(targetId, carrier)
        const p = (await this.pages()).find((x) => x.targetId === targetId)
        if (p) {
          const { cdp: c, sid } = await this.on(p)
          await c.send('Page.navigate', { url }, sid)
          if (!window) window = { id: p.window, title: p.title }
        }
      } else {
        const targetId = await this.newPage(url)
        const pages = await this.pages()
        const p = pages.find((x) => x.targetId === targetId)
        if (p && !window) window = { id: p.window, title: p.title }
      }
    }
    if (window) {
      const opened = [...this.windows].find(([, w]) => w === window!.id)?.[0] ?? null
      if (!isCarrierSession(q.session) && opened) this.mainTarget = opened
      if (q.session && opened) this.session(q.session).main = opened
    }
    return { pid: this.pid(), launched, ...(window ? { window } : {}) }
  }

  // ── reading ──────────────────────────────────────────────────────────

  private async read(sessionId: string, page: Page, o: { root?: number; geometry: boolean; screenshot: 'auto' | 'always' | 'never'; maxEdge?: number; budget?: number; full: boolean }): Promise<Observation> {
    const started = this.now()
    const s = this.session(sessionId)
    const { cdp, sid } = await this.on(page)
    const { frames: inPage, passwords } = await this.pageFrames(page)
    const [nodes, metrics, state] = await Promise.all([
      this.frameNodes(cdp, inPage),
      cdp.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics', {}, sid),
      cdp.send<{ result: { value?: { ready: string; title: string; url: string } } }>('Runtime.evaluate', { expression: '({ready: document.readyState, title: document.title, url: location.href})', returnByValue: true }, sid)
    ])
    const facts = state.result.value ?? { ready: 'complete', title: page.title, url: page.url }
    this.fence(facts.url, sessionId, FORMS_SEEN)
    const addressHere = s.address.focused && s.address.page === page.targetId
    let tree: ReadTree = readTree(nodes, s.book, { page: page.targetId, passwords, ...(o.root !== undefined ? { root: o.root } : {}) })
    const subtree = o.root !== undefined
    if (subtree && !tree.kept.length) {
      if (!s.book.nodes.has(o.root!)) refuse('no_such_element', `there is no element ${o.root}`, { element: o.root })
      if (!this.isChrome(s, o.root!, page)) refuse('stale_element', `element ${o.root} is gone`, { element: o.root, reason: 'gone' })
    }
    if (!subtree) tree = withChrome(tree, s.book, page.targetId, facts.title, facts.url, addressHere)
    if (!subtree) {
      // Only a control is a `named` target: a name inside one (an icon's label in a Send button) would act on a control the hold never judged by that name.
      s.names = tree.kept.filter((k) => k.line.name && hasRoleDefault(k.line.role) && !['window', 'web area'].includes(k.line.role)).map((k) => ({ name: k.line.name!.toLowerCase(), index: k.line.index }))
    }
    const width = Math.max(1, Math.round(metrics.cssVisualViewport.clientWidth))
    const height = Math.max(1, Math.round(metrics.cssVisualViewport.clientHeight))
    const pre = observationText({ app: BOX_BROWSER_APP.name, window: facts.title, width, height, loading: facts.ready !== 'complete', others: [] }, tree, null, o.budget)
    // a carrier's page is never pictured, asked for or not (review 21): Forms answers may be all a thin read leaves
    const picture = !isCarrierSession(sessionId) && (o.screenshot === 'always' || (o.screenshot === 'auto' && pre.thin))
    const frames = o.geometry || picture ? await this.frames(cdp, inPage, tree, width, height) : null
    const pages = this.seenBy(await this.pages(), sessionId)
    const others = pages.filter((p) => p.targetId !== page.targetId).map((p) => p.title || p.url)
    const t = observationText({ app: BOX_BROWSER_APP.name, window: facts.title, width, height, loading: facts.ready !== 'complete', others }, tree, frames, o.budget)
    let shot: Shot | undefined
    let shotError: ComputerError | undefined
    if (picture)
      try {
        shot = await this.shot(sessionId, page, { maxEdge: o.maxEdge })
      } catch (err) {
        shotError = err instanceof Refused ? err.error : { kind: 'capture_failed', message: (err as Error).message }
      }
    if (!subtree) s.seq += 1
    return {
      epoch: this.epoch,
      session: sessionId,
      app: { pid: this.pid(), bundleId: BOX_BROWSER_APP.bundleId, name: BOX_BROWSER_APP.name },
      window: { id: page.window, title: facts.title, frame: { x: 0, y: 0, w: width, h: height } },
      kind: subtree ? 'subtree' : 'full',
      seq: s.seq,
      text: t.text,
      space: { width, height, scale: 1 },
      stats: { elements: tree.kept.length, lines: t.lines, bytes: Buffer.byteLength(t.text), omitted: t.omitted, thin: t.thin, partial: false, readMs: Math.max(0, Math.round(this.now() - started)) },
      ...(shot ? { shot } : {}),
      ...(shotError ? { shotError } : {})
    }
  }

  private isChrome(s: SessionState, index: number, page: Page): boolean {
    const k = s.book.nodes.get(index)?.key
    return k === `${page.targetId}:window` || k === `${page.targetId}:address`
  }

  /** Each kept element's box in the page's pixels; the window and the address bar sit over the whole page and its top. */
  private async frames(cdp: Cdp, inPage: FrameCtx[], tree: ReadTree, width: number, height: number): Promise<Map<number, LineFrame>> {
    const out = new Map<number, LineFrame>()
    const nodes = tree.kept.filter((k) => k.backend !== null).slice(0, 600)
    await Promise.all(
      nodes.map(async (k) => {
        const f = inPage.find((c) => c.key === k.frame)
        if (!f) return
        try {
          const { model } = await cdp.send<{ model: { border: number[] } }>('DOM.getBoxModel', { backendNodeId: k.backend }, f.sid)
          const xs = model.border.filter((_, i) => i % 2 === 0)
          const ys = model.border.filter((_, i) => i % 2 === 1)
          const x = Math.round(Math.min(...xs) + f.offset[0])
          const y = Math.round(Math.min(...ys) + f.offset[1])
          out.set(k.line.index, { x, y, w: Math.max(0, Math.round(Math.max(...xs) + f.offset[0]) - x), h: Math.max(0, Math.round(Math.max(...ys) + f.offset[1]) - y) })
        } catch {
          // not laid out: no frame
        }
      })
    )
    for (const k of tree.kept) if (k.backend === null && k.line.role === 'window') out.set(k.line.index, { x: 0, y: 0, w: width, h: height })
    return out
  }

  private async stateGet(q: ComputerParams<'state.get'>, signal: AbortSignal): Promise<Observation> {
    this.appOf(q.app)
    this.checkEpoch(q.epoch, q.element !== undefined ? [q.element] : [])
    const page = await this.pageOf(q.window, q.session)
    if (q.wait) await this.settle(page, q.wait, signal)
    return this.read(q.session, page, { ...(q.element !== undefined ? { root: q.element } : {}), geometry: q.geometry === true, screenshot: q.screenshot ?? 'auto', maxEdge: q.maxEdge, budget: q.budget?.bytes, full: true })
  }

  private checkEpoch(epoch: string | undefined, elements: number[]): void {
    if (elements.length && epoch !== undefined && epoch !== this.epoch)
      refuse('stale_element', 'the service restarted since that read; read the window again', { element: elements[0], reason: 'service-restarted' })
  }

  /** The smart wait (§7), for a page: until the document is complete and nothing moved for `quietMs`, at most `maxMs`. */
  private async settle(page: Page, w: WaitOptions, signal?: AbortSignal): Promise<WaitReport> {
    const start = this.now()
    await sleep(w.minMs, signal)
    if (signal?.aborted) return { waitedMs: Math.round(this.now() - start), settled: false, busy: false, reason: 'cancelled' }
    const { cdp, sid } = await this.on(page)
    let quietSince = this.now()
    let last = ''
    while (this.now() - start < w.maxMs) {
      if (signal?.aborted) return { waitedMs: Math.round(this.now() - start), settled: false, busy: false, reason: 'cancelled' }
      const r = await cdp
        .send<{ result: { value?: string } }>('Runtime.evaluate', { expression: 'document.readyState + "|" + location.href + "|" + document.getElementsByTagName("*").length', returnByValue: true }, sid)
        .catch(() => ({ result: { value: 'loading' } }))
      const now = r.result.value ?? ''
      if (now !== last) {
        last = now
        quietSince = this.now()
      }
      if (now.startsWith('complete') && this.now() - quietSince >= w.quietMs) return { waitedMs: Math.round(this.now() - start), settled: true, busy: false, reason: 'quiet' }
      await sleep(50, signal)
    }
    return { waitedMs: Math.round(this.now() - start), settled: false, busy: false, reason: 'max' }
  }

  private async shot(sessionId: string, page: Page, o: { maxEdge?: number; region?: number[]; format?: 'jpeg' | 'png' }): Promise<Shot> {
    if (isCarrierSession(sessionId)) refuse('capture_failed', CARRIER_NO_PICTURE)
    const { cdp, sid } = await this.on(page)
    // A tab behind another is never drawn: its capture would wait for a frame that does not come.
    await this.toFront(cdp, sid)
    const m = await cdp.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics', {}, sid)
    const vw = Math.round(m.cssVisualViewport.clientWidth)
    const vh = Math.round(m.cssVisualViewport.clientHeight)
    const [x0, y0, x1, y1] = o.region ?? [0, 0, vw, vh]
    const w = Math.max(1, x1! - x0!)
    const h = Math.max(1, y1! - y0!)
    const scale = Math.min(1, (o.maxEdge ?? 1568) / Math.max(w, h))
    const format = o.format ?? 'jpeg'
    let data: string
    try {
      // a clip's scale is times the page's device pixels: divided by them, the picture is in the page's units, as its width and height say
      const clip = { x: x0, y: y0, width: w, height: h, scale: scale / this.scale() }
      ;({ data } = await cdp.send<{ data: string }>('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 80 } : {}), clip }, sid))
    } catch (err) {
      return refuse('capture_failed', `the page could not be captured: ${(err as Error).message}`)
    }
    const s = this.session(sessionId)
    const dir = join(this.dataDir, 'shots', sessionId)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, `${++s.shots}.${format === 'jpeg' ? 'jpg' : 'png'}`)
    const bytes = Buffer.from(data, 'base64')
    writeFileSync(path, bytes)
    return {
      path,
      format,
      width: Math.max(1, Math.round(w * scale)),
      height: Math.max(1, Math.round(h * scale)),
      bytes: bytes.length,
      scale,
      window: { id: page.window, frame: { x: 0, y: 0, w: vw, h: vh } },
      ...(o.region ? { region: o.region } : {}),
      blank: false,
      capturedAt: Math.round(this.now())
    }
  }

  // ── acting ───────────────────────────────────────────────────────────

  private async runSteps(
    q: ComputerParams<'action.run'> | ComputerParams<'action.batch'>,
    actions: ComputerAction[],
    stepWait: WaitOptions | undefined,
    wait: WaitOptions | undefined,
    signal: AbortSignal
  ): Promise<{ steps: StepResult[]; waited: WaitReport; closing: { observation?: Observation; observationError?: ComputerError } }> {
    this.appOf(q.app)
    const named = actions.flatMap((a) => [a.element, a.start_element].filter((e): e is number => e !== undefined))
    this.checkEpoch(q.epoch, named)
    const page = await this.pageOf(q.window, q.session)
    const s = this.session(q.session)
    for (const i of named) if (!s.book.nodes.has(i)) refuse('no_such_element', `there is no element ${i}; read the window`, { element: i })
    // Keys and text reach only the tab in front: another's capture may have left this one behind.
    const { cdp: front, sid: frontSid } = await this.on(page)
    await this.toFront(front, frontSid)
    const tier: Tier = q.tiers.includes('process') ? 'process' : (q.tiers[0] ?? 'ax')
    const steps: StepResult[] = []
    let stopped = false
    for (const [index, a] of actions.entries()) {
      if (stopped) {
        steps.push({ index, action: a.action, status: 'not-run' })
        continue
      }
      if (signal.aborted) {
        steps.push({ index, action: a.action, status: 'failed', error: { kind: 'cancelled', message: 'cancelled' } })
        stopped = true
        continue
      }
      try {
        // The focus the host judged the call's keys by must be where they go (§25.9).
        if (index === 0 && q.expectFocus !== undefined && actions.some(sendsKeys)) await this.checkFocus(s, page, q.expectFocus)
        // a step before it may have taken the page somewhere this session may not act
        if (index > 0) await this.stillOpen(page, q.session)
        const extra = await this.step(q.session, page, a, signal)
        const input = ['ax', 'process', 'session'].includes(tier) && !['screenshot', 'zoom', 'cursor_position', 'wait'].includes(a.action)
        steps.push({ index, action: a.action, status: 'ok', tier: input ? tier : null, effect: 'unknown', ...extra })
        if (stepWait && index < actions.length - 1 && !['screenshot', 'zoom', 'cursor_position', 'wait'].includes(a.action)) await this.settle(page, stepWait, signal)
      } catch (err) {
        const error: ComputerError = err instanceof Refused ? err.error : signal.aborted ? { kind: 'cancelled', message: 'cancelled' } : { kind: 'timeout', message: (err as Error).message }
        steps.push({ index, action: a.action, status: 'failed', error })
        stopped = true
      }
    }
    const waited: WaitReport = wait && !signal.aborted ? await this.settle(await this.pageOf({ id: page.window }).catch(() => page), wait, signal) : { waitedMs: 0, settled: true, busy: false, reason: 'skipped' }
    const observe = q.observe ?? {}
    if (observe.mode === 'none') return { steps, waited, closing: {} }
    if (signal.aborted) return { steps, waited, closing: { observationError: { kind: 'cancelled', message: 'cancelled' } } }
    try {
      const now = await this.pageOf(undefined, q.session)
      const observation = await this.read(q.session, now, { geometry: observe.geometry === true, screenshot: observe.screenshot ?? 'auto', maxEdge: observe.maxEdge, budget: observe.budget?.bytes, full: true })
      return { steps, waited, closing: { observation } }
    } catch (err) {
      return { steps, waited, closing: { observationError: err instanceof Refused ? err.error : { kind: 'window_not_found', message: (err as Error).message } } }
    }
  }

  /** Where an element is, in the page: its box's centre, scrolled into view first. */
  private async pointOf(s: SessionState, page: Page, index: number): Promise<[number, number]> {
    if (this.isChrome(s, index, page)) return [640, 0]
    const node = s.book.nodes.get(index)
    if (!node) return refuse('no_such_element', `there is no element ${index}; read the window`, { element: index })
    if (node.backend === null || !node.key.startsWith(`${page.targetId}:`)) return refuse('stale_element', `element ${index} is not in this window`, { element: index, reason: 'gone' })
    const { cdp } = await this.on(page)
    try {
      // A frame's owner comes into view first, then the element inside it; the offsets are read after the scrolls.
      let inPage = (await this.pageFrames(page)).frames
      for (let f = inPage.find((c) => c.key === node.frame); f && f.owner !== null; f = inPage.find((c) => c.key === f!.parent)) {
        const parent = inPage.find((c) => c.key === f!.parent)
        if (parent) await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: f.owner }, parent.sid)
      }
      const at = inPage.find((c) => c.key === node.frame)
      if (!at) throw new Error('frame gone')
      await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node.backend }, at.sid)
      inPage = (await this.pageFrames(page)).frames
      const f = inPage.find((c) => c.key === node.frame)!
      const { model } = await cdp.send<{ model: { border: number[] } }>('DOM.getBoxModel', { backendNodeId: node.backend }, f.sid)
      const xs = model.border.filter((_, i) => i % 2 === 0)
      const ys = model.border.filter((_, i) => i % 2 === 1)
      return [Math.round((Math.min(...xs) + Math.max(...xs)) / 2 + f.offset[0]), Math.round((Math.min(...ys) + Math.max(...ys)) / 2 + f.offset[1])]
    } catch {
      return refuse('stale_element', `element ${index} is gone; read the window again`, { element: index, reason: 'gone' })
    }
  }

  /**
   * What a click at this point would land on must be what the hold judged.
   * The page's own hit test is the truth (as `elementFromPoint` answers it:
   * a layer that takes no pointer events is clicked through, and a node in a
   * user-agent shadow tree is its control's): the node hit must be the
   * element, inside it, or an element that holds it (a card laid over its
   * own input), never a control laid over its centre from beside it. The
   * hit test follows the point into each frame the read shows; a frame it
   * cannot follow (a plugin, one not attached yet) is refused.
   */
  private async landsOn(page: Page, [x, y]: [number, number], node: { backend: number | null; frame: string } | null, index?: number): Promise<void> {
    const { cdp } = await this.on(page)
    const { frames: inPage, parents } = await this.pageFrames(page)
    let at = inPage[0]!
    let hit: { backendNodeId: number; frameId?: string } | null = null
    let where = at
    let pseudo = false
    for (let depth = 0; depth < 4; depth++) {
      try {
        // The box model, the click and the frame offsets are in the window's coordinates; the hit test reads the page's,
        // so the frame's own scroll is added (live, 2026-11-29: Forms' builder scrolls its document 33 px, and every
        // small button low in it, "Text" in the picker of types, read as covered by what lay 33 px above it).
        const { cssLayoutViewport: scroll } = await cdp.send<{ cssLayoutViewport: { pageX: number; pageY: number } }>('Page.getLayoutMetrics', {}, at.sid)
        hit = await cdp.send<{ backendNodeId: number; frameId?: string }>('DOM.getNodeForLocation', { x: Math.round(x - at.offset[0] + scroll.pageX), y: Math.round(y - at.offset[1] + scroll.pageY), includeUserAgentShadowDOM: true, ignorePointerEventsNone: false }, at.sid)
      } catch {
        return refuse('out_of_bounds', `nothing on the page is at ${x},${y}`, { coordinate: [x, y] })
      }
      // a frame of this session's process is reached by the hit test itself; its nodes say which
      where = inPage.find((c) => c.sid === at.sid && c.axFrame !== undefined && c.axFrame === hit!.frameId) ?? at
      const { node: under } = await cdp.send<{ node: { nodeName: string; pseudoType?: string } }>('DOM.describeNode', { backendNodeId: hit.backendNodeId }, at.sid)
      pseudo = under.pseudoType !== undefined
      if (['OBJECT', 'EMBED'].includes(under.nodeName)) refuse('action_unsupported', 'that point is on an embedded plugin, which the box browser does not read')
      if (under.nodeName !== 'IFRAME' && under.nodeName !== 'FRAME') break
      const next = inPage.find((c) => c.owner === hit!.backendNodeId && c.parent === where.key && c.sid !== at.sid)
      if (!next) refuse('action_unsupported', 'that point is inside an embedded frame the box browser has not read; read the window again')
      at = next!
    }
    if (!node || node.backend === null || !hit) return
    // a pseudo-element (a card's ::after laid over its input) is its element's own box, as elementFromPoint answers
    const struck = pseudo ? parents.get(`${where.key}:${hit.backendNodeId}`) : hit.backendNodeId
    /** whether `b` is `a` or holds it, in the target's frame */
    const holds = (b: number, a: number): boolean => {
      for (let n: number | undefined = a, hops = 0; n !== undefined && hops < 4096; n = parents.get(`${node.frame}:${n}`), hops++) if (n === b) return true
      return false
    }
    const linked = where.key === node.frame && struck !== undefined && (holds(node.backend, struck) || holds(struck, node.backend))
    if (!linked) refuse('action_unsupported', `something else covers ${index !== undefined ? `[${index}]` : 'that element'} at its centre; read the window again`, index !== undefined ? { element: index } : {})
  }

  /** The focus is still on the element the host judged a call's keys by, or nothing runs. */
  private async checkFocus(s: SessionState, page: Page, expect: number): Promise<void> {
    if (s.address.focused && s.address.page === page.targetId) {
      if (s.book.nodes.get(expect)?.key !== `${page.targetId}:address`) refuse('focus_moved', 'the focus is in the address bar now; read the window again', { element: expect })
      return
    }
    const { cdp } = await this.on(page)
    const want = s.book.nodes.get(expect)
    const { frames: inPage } = await this.pageFrames(page)
    // The focus, followed into the frame that holds it.
    let at = inPage[0]!
    let key = ''
    let expression = 'document.activeElement'
    let now: number | null = null
    for (let depth = 0; depth < 6; depth++) {
      const { result } = await cdp.send<{ result: { objectId?: string } }>('Runtime.evaluate', { expression }, at.sid)
      if (!result.objectId) break
      const { node } = await cdp.send<{ node: { backendNodeId: number; nodeName: string } }>('DOM.describeNode', { objectId: result.objectId }, at.sid)
      const inner = inPage.find((c) => c.owner === node.backendNodeId && c.parent === key)
      if (!inner || (node.nodeName !== 'IFRAME' && node.nodeName !== 'FRAME')) {
        now = node.backendNodeId
        // Nothing focused: the body stands in, and the read names the page itself (its web area is the document).
        if (node.nodeName === 'BODY' || node.nodeName === 'HTML') {
          const doc = await cdp.send<{ result: { objectId?: string } }>('Runtime.evaluate', { expression: expression.replace(/\.activeElement$/, '') }, at.sid)
          if (doc.result.objectId) now = (await cdp.send<{ node: { backendNodeId: number } }>('DOM.describeNode', { objectId: doc.result.objectId }, at.sid)).node.backendNodeId
        }
        break
      }
      key = inner.key
      if (inner.sid !== at.sid) {
        at = inner
        expression = 'document.activeElement'
      } else expression = `${expression}.contentDocument.activeElement`
    }
    if (!want || want.backend === null || want.frame !== key || now !== want.backend) refuse('focus_moved', 'the focus moved since the window was read; read it again', { element: expect })
  }

  /** A target by its words (§27.9): the first element of the last read whose name is that, a control first. */
  private namedIndex(s: SessionState, named: string): number {
    const want = named.trim().toLowerCase()
    const hit = s.names.find((n) => n.name === want)
    return hit ? hit.index : refuse('named_target', `nothing named "${named}" in the window; read it`)
  }

  private async step(sessionId: string, page: Page, a: ComputerAction, signal: AbortSignal): Promise<Partial<Extract<StepResult, { status: 'ok' }>>> {
    const s = this.session(sessionId)
    // The box browser has no menu bar: a step by menu path would act wherever the pointer was, which the hold never read.
    if (a.menu !== undefined) return refuse('action_unsupported', 'the box browser has no menu bar; act on the page')
    const { cdp, sid } = await this.on(page)
    const isAddress = (i: number | undefined) => i !== undefined && s.book.nodes.get(i)?.key === `${page.targetId}:address`
    const inAddress = () => s.address.focused && s.address.page === page.targetId
    /** the DevTools session that serves an element's node: its frame's */
    const sidOf = async (i: number): Promise<string> => {
      const frame = s.book.nodes.get(i)?.frame ?? ''
      if (!frame) return sid
      const f = (await this.pageFrames(page)).frames.find((c) => c.key === frame)
      return f ? f.sid : refuse('stale_element', `element ${i}'s frame is gone; read the window again`, { element: i, reason: 'gone' })
    }
    let element = a.element
    let resolved: number | undefined
    if (a.named !== undefined) {
      await this.read(sessionId, page, { geometry: false, screenshot: 'never', full: true })
      element = resolved = this.namedIndex(s, a.named)
    }
    const mods = a.text && ['left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'scroll', 'left_click_drag'].includes(a.action) ? bits(parseModifiers(a.text)) : 0
    /** Where a pointer step lands, checked to be what the hold judged. A step with no target lands where the last one left the pointer, as the hold reads it (outward.ts `pointerAfter`). */
    const at = async (): Promise<[number, number]> => {
      let p: [number, number]
      let node: { backend: number | null; frame: string } | null = null
      if (element !== undefined) {
        p = await this.pointOf(s, page, element)
        node = s.book.nodes.get(element) ?? null
        if (isAddress(element) || node?.backend == null) return p
      } else if (a.coordinate) p = [a.coordinate[0]!, a.coordinate[1]!]
      else if (s.pointer) p = s.pointer
      else return refuse('out_of_bounds', 'name an element or a point')
      await this.landsOn(page, p, node, element)
      return p
    }
    const mouse = (type: string, [x, y]: [number, number], more: Record<string, unknown> = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, modifiers: mods, ...more }, sid)
    const click = async (button: 'left' | 'right' | 'middle', count: number) => {
      if (isAddress(element)) {
        s.address = { focused: true, draft: null, page: page.targetId }
        return
      }
      s.address.focused = false
      const p = await at()
      s.pointer = p
      await mouse('mouseMoved', p)
      for (let c = 1; c <= count; c++) {
        await mouse('mousePressed', p, { button, clickCount: c })
        await mouse('mouseReleased', p, { button, clickCount: c })
      }
    }
    const key = async (name: string, modifiers: Modifier[]) => {
      // The address bar takes Return, BackSpace and Escape; any other key would reach the page, which the hold judged as not focused.
      if (inAddress()) {
        if (!modifiers.length && name === 'Return') return this.navigate(sessionId, s, page)
        if (!modifiers.length && name === 'BackSpace') return void (s.address.draft = (s.address.draft ?? '').slice(0, -1))
        if (!modifiers.length && name === 'Escape') return void (s.address = { focused: false, draft: null, page: null })
        const bar = s.book.indexOf(`${page.targetId}:address`, null)
        return refuse('focus_moved', 'the address bar has the focus; that key would not reach the page', { reason: 'browser-field', element: bar })
      }
      const k = keyOf(name)
      const m = bits(modifiers)
      const text = m & (MODIFIER_BITS.ctrl | MODIFIER_BITS.super | MODIFIER_BITS.alt) ? undefined : k.text
      await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, modifiers: m, ...(text ? { text, unmodifiedText: text } : {}) }, sid)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, modifiers: m }, sid)
    }
    const focusOn = async (i: number) => {
      if (isAddress(i)) {
        s.address = { focused: true, draft: s.address.page === page.targetId && s.address.focused ? s.address.draft : null, page: page.targetId }
        return
      }
      s.address.focused = false
      const node = s.book.nodes.get(i)
      if (node?.backend == null) return refuse('stale_element', `element ${i} is gone`, { element: i, reason: 'gone' })
      // Never a click in its place: a click on a control that takes no focus is one the hold never judged.
      await cdp.send('DOM.focus', { backendNodeId: node.backend }, await sidOf(i)).catch(() => refuse('action_unsupported', `[${i}] can't take keyboard focus; click it instead`, { element: i }))
    }
    const type = async (text: string) => {
      if (element !== undefined) await focusOn(element)
      if (inAddress()) {
        const [line, ...rest] = text.split('\n')
        s.address.draft = (s.address.draft ?? '') + line
        if (rest.length) await this.navigate(sessionId, s, page)
        return
      }
      const parts = text.split('\n')
      for (const [i, part] of parts.entries()) {
        if (part) await cdp.send('Input.insertText', { text: part }, sid)
        if (i < parts.length - 1) await key('Return', [])
      }
    }
    /** A paste puts the text in whole and presses nothing, as the hold reads `paste`. */
    const paste = async (text: string) => {
      if (element !== undefined) await focusOn(element)
      if (inAddress()) return void (s.address.draft = (s.address.draft ?? '') + text.replace(/[\r\n]+/g, ' '))
      if (text) await cdp.send('Input.insertText', { text }, sid)
    }
    switch (a.action) {
      case 'left_click':
        await click('left', 1)
        break
      case 'double_click':
        await click('left', 2)
        break
      case 'triple_click':
        await click('left', 3)
        break
      case 'right_click':
        await click('right', 1)
        break
      case 'middle_click':
        await click('middle', 1)
        break
      case 'mouse_move': {
        const p = await at()
        s.pointer = p
        await mouse('mouseMoved', p)
        break
      }
      case 'left_mouse_down':
      case 'left_mouse_up': {
        const p = await at()
        s.pointer = p
        await mouse(a.action === 'left_mouse_down' ? 'mousePressed' : 'mouseReleased', p, { button: 'left', clickCount: 1 })
        break
      }
      case 'left_click_drag': {
        const from = a.start_element !== undefined ? await this.pointOf(s, page, a.start_element) : a.start_coordinate ? ([a.start_coordinate[0]!, a.start_coordinate[1]!] as [number, number]) : (s.pointer ?? refuse('out_of_bounds', 'name where the drag starts'))
        const to = await at()
        await mouse('mouseMoved', from)
        await mouse('mousePressed', from, { button: 'left', clickCount: 1 })
        await mouse('mouseMoved', to, { button: 'left' })
        await mouse('mouseReleased', to, { button: 'left', clickCount: 1 })
        s.pointer = to
        break
      }
      case 'scroll': {
        const targeted = element !== undefined || !!a.coordinate
        const p = targeted ? await at() : ([640, 400] as [number, number])
        if (targeted) s.pointer = p
        const n = (a.scroll_amount ?? 3) * 100
        const d = a.scroll_direction ?? 'down'
        await mouse('mouseWheel', p, { deltaX: d === 'left' ? -n : d === 'right' ? n : 0, deltaY: d === 'up' ? -n : d === 'down' ? n : 0 })
        break
      }
      case 'type':
        await type(a.text ?? '')
        return { input: { via: 'keys' }, ...(resolved ? { resolved } : {}) }
      case 'paste':
        await paste(a.text ?? '')
        return { input: { via: 'ax-insert' }, ...(resolved ? { resolved } : {}) }
      case 'key':
      case 'hold_key': {
        let combo
        try {
          combo = parseKeyCombo(a.text ?? '')
        } catch (err) {
          return refuse('invalid_key', (err as Error).message)
        }
        // A key step's element takes the focus first; the key goes there and nowhere else.
        if (element !== undefined) await focusOn(element)
        const times = a.action === 'key' ? (a.repeat ?? 1) : 1
        for (let i = 0; i < times; i++) await key(combo.key, combo.modifiers)
        if (a.action === 'hold_key') await sleep((a.duration ?? 0) * 1000, signal)
        break
      }
      case 'set_value': {
        if (element === undefined) return refuse('no_such_element', 'set_value needs an element')
        if (isAddress(element)) {
          s.address = { focused: true, draft: a.value ?? '', page: page.targetId }
          break
        }
        const node = s.book.nodes.get(element)!
        if (node.backend === null) return refuse('action_unsupported', 'that element takes no value')
        const nodeSid = await sidOf(element)
        const { object } = await cdp.send<{ object: { objectId: string } }>('DOM.resolveNode', { backendNodeId: node.backend }, nodeSid).catch(() => refuse('stale_element', `element ${element} is gone`, { element, reason: 'gone' }))
        await cdp.send(
          'Runtime.callFunctionOn',
          {
            objectId: object.objectId,
            functionDeclaration:
              'function (v) { this.focus(); const p = Object.getPrototypeOf(this); const d = Object.getOwnPropertyDescriptor(p, "value"); if (d && d.set) d.set.call(this, v); else this.value = v; this.dispatchEvent(new Event("input", { bubbles: true })); this.dispatchEvent(new Event("change", { bubbles: true })) }',
            arguments: [{ value: a.value ?? '' }]
          },
          nodeSid
        )
        return { input: { via: 'ax-value' }, ...(resolved ? { resolved } : {}) }
      }
      case 'perform': {
        const name = a.name ?? 'press'
        if (name === 'press') await click('left', 1)
        else if (name === 'confirm') {
          if (element !== undefined) await focusOn(element)
          await key('Return', [])
        } else if (name === 'show menu') await click('right', 1)
        else if (name === 'scroll to visible') {
          if (element !== undefined) await this.pointOf(s, page, element)
        } else return refuse('action_unsupported', `"${name}" is not served on the box`)
        break
      }
      case 'wait':
        await sleep((a.duration ?? 1) * 1000, signal)
        break
      case 'cursor_position': {
        const [x, y] = s.pointer ?? [0, 0]
        return { text: `X=${x}, Y=${y}` }
      }
      case 'screenshot':
        return { shot: await this.shot(sessionId, page, {}) }
      case 'zoom':
        return { shot: await this.shot(sessionId, page, { ...(a.region ? { region: a.region } : {}) }) }
      default:
        return refuse('action_unsupported', `${a.action} is not served on the box`)
    }
    return { ...(s.pointer ? { cursor: [...s.pointer] } : {}), ...(resolved ? { resolved } : {}) }
  }

  /** The page, where it is now, is still one the session may act on. */
  private async stillOpen(page: Page, session: string): Promise<void> {
    const cdp = await this.browser()
    const info = await cdp.send<{ targetInfo: { url: string } }>('Target.getTargetInfo', { targetId: page.targetId }).catch(() => null)
    if (info) this.fence(info.targetInfo.url, session, FORMS_SEEN)
  }

  /** Return in the address bar: the page goes where it says, if that is a web page. */
  private async navigate(sessionId: string, s: SessionState, page: Page): Promise<void> {
    const draft = (s.address.draft ?? '').trim()
    s.address = { focused: false, draft: null, page: null }
    if (!draft) return
    const url = /^[a-z][a-z0-9+.-]*:/i.test(draft) ? draft : `https://${draft}`
    if (!SAFE_URL.test(url)) refuse('open_refused', 'the box browser opens only http and https pages')
    this.fence(url, sessionId)
    const { cdp, sid } = await this.on(page)
    await cdp.send('Page.navigate', { url }, sid)
  }
}

/** One frame of a page (`pageFrames`): '' is the page's own. */
interface FrameCtx {
  key: string
  /** the DevTools session that serves its nodes */
  sid: string
  /** a frame of the page's process: its id, for reading its own tree through the page's session */
  axFrame?: string
  /** the frame its owner element is in, and that element */
  parent: string | null
  owner: number | null
  /** where its viewport's (0, 0) is on the page */
  offset: [number, number]
}

interface DomNode {
  nodeName: string
  backendNodeId: number
  frameId?: string
  attributes?: string[]
  children?: DomNode[]
  shadowRoots?: DomNode[]
  pseudoElements?: DomNode[]
  contentDocument?: DomNode
}
const attr = (n: DomNode, name: string): string | undefined => {
  const a = n.attributes ?? []
  for (let i = 0; i < a.length; i += 2) if (a[i] === name) return a[i + 1]
  return undefined
}
/** A step that sends keys to wherever the focus is. */
const sendsKeys = (a: ComputerAction): boolean => ['type', 'paste', 'key', 'hold_key'].includes(a.action) || (a.action === 'perform' && a.name === 'confirm')
const bits = (mods: readonly Modifier[]): number => mods.reduce((n, m) => n | MODIFIER_BITS[m], 0)

/**
 * A `spawn` for `ComputerService` that runs the service in this process
 * behind a stdio pair: the host's connection reads and checks every frame
 * against the wire's zod as it would a child's.
 */
export function inProcessSpawn(make: () => BoxComputerService): typeof nodeSpawn {
  return (() => {
    const child = new EventEmitter() as EventEmitter & {
      stdin: PassThrough
      stdout: PassThrough
      stderr: PassThrough
      pid: number
      exitCode: number | null
      signalCode: NodeJS.Signals | null
      kill(sig?: NodeJS.Signals): boolean
    }
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
    child.pid = process.pid
    child.exitCode = null
    child.signalCode = null
    const service = make()
    let done = false
    const exit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (done) return
      done = true
      child.exitCode = code
      child.signalCode = signal
      child.stdout.end()
      child.stderr.end()
      setImmediate(() => child.emit('exit', code, signal))
    }
    child.kill = (sig: NodeJS.Signals = 'SIGTERM') => {
      service.close()
      child.stdin.end()
      exit(null, sig)
      return true
    }
    setImmediate(() => {
      child.emit('spawn')
      void service.serve(child.stdin, child.stdout).then(() => exit(0, null))
    })
    return child
  }) as unknown as typeof nodeSpawn
}

export { ADDRESS_NAME }
