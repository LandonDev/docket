/**
 * The one client of the public routes (the wire's section 2): same origin, no
 * cookies, a 10 s deadline. Every answer is a value: what the service gave,
 * or a `Refused` with a sentence a visitor may read, never a thrown string.
 * The page's credentials ride `Authorization`: `s:` a session past the gate,
 * `r:` a respondent's return key, `k:` a booking's own key.
 */
import type { Booked, BookingFront, EnterBody, Entered, Hold, PageFront, PollFront, PollGrid, Saved, Slots } from './wire'

export const DEADLINE_MS = 10_000

export type Refused = {
  ok: false
  /** the service's code (`gone`, `down` and `nonce` among them), or the page's own: `network` (no answer), `gone` (a 404 with no code), `server` (any other failure with no code: the wrapper's 403, 413, 415, 504) */
  code: string
  message: string
  field?: string
  status: number
  left?: number
  next?: number[]
  until?: number
}

export type Result<T> = { ok: true; value: T } | Refused

/** `s` a session past the gate, `r` a respondent's return key, `k` a booking's key, `t` his Preview's ticket (first reads only). */
export type Auth = { kind: 's' | 'r' | 'k' | 't'; value: string }

const WORDS = {
  network: 'The page could not be reached. Check the connection and try again.',
  gone: 'There is nothing here.',
  server: 'Something went wrong on our side. Try again in a moment.'
} as const

/** A refusal's body as the service writes it, else null. */
function refusalOf(body: unknown, status: number): Refused | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (b.ok !== false || typeof b.code !== 'string' || typeof b.message !== 'string') return null
  const out: Refused = { ok: false, code: b.code, message: b.message, status }
  if (typeof b.field === 'string') out.field = b.field
  if (typeof b.left === 'number') out.left = b.left
  if (typeof b.until === 'number') out.until = b.until
  if (Array.isArray(b.next) && b.next.every((n) => typeof n === 'number')) out.next = b.next as number[]
  return out
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>

/**
 * One call. A GET that gets no answer is asked once more before it says so
 * (`retry`); a write never is, since its caller decides.
 */
export async function call<T>(method: 'GET' | 'POST', path: string, o: { body?: unknown; auth?: Auth | null; fetch?: Fetch; deadline?: number; retry?: boolean } = {}): Promise<Result<T>> {
  const run = o.fetch ?? ((input: string, init: RequestInit) => fetch(input, init))
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (o.body !== undefined) headers['Content-Type'] = 'application/json'
  if (o.auth) headers.Authorization = `Bearer ${o.auth.kind}:${o.auth.value}`
  const once = async (): Promise<Result<T>> => {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), o.deadline ?? DEADLINE_MS)
    let res: Response
    try {
      res = await run(path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), credentials: 'omit', cache: 'no-store', signal: abort.signal })
    } catch {
      return { ok: false, code: 'network', message: WORDS.network, status: 0 }
    } finally {
      clearTimeout(timer)
    }
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      body = null
    }
    const refused = refusalOf(body, res.status)
    if (refused) return refused
    if (res.status === 404) return { ok: false, code: 'gone', message: WORDS.gone, status: 404 }
    if (!res.ok || body === null) return { ok: false, code: 'server', message: WORDS.server, status: res.status }
    return { ok: true, value: body as T }
  }
  const first = await once()
  if (first.ok || first.code !== 'network' || !o.retry || method !== 'GET') return first
  return once()
}

/** The code step's routes, for a poll's session or a page's alike. */
export function codeApi(f?: Fetch) {
  return {
    code: (auth: Auth, code: string) => call<{ ok: true }>('POST', '/m/code', { auth, body: { code }, fetch: f }),
    codeAgain: (auth: Auth) => call<{ ok: true; confirm: 'sent' | 'capped' | 'unavailable' }>('POST', '/m/code/again', { auth, body: {}, fetch: f }),
    /** whether the code's mail left, and whether the visitor may go on without it (20 s after it was made) */
    codeState: (auth: Auth) => call<{ sent: boolean; canSkip: boolean }>('GET', '/m/code/state', { auth, fetch: f }),
    codeSkip: (auth: Auth) => call<{ ok: true }>('POST', '/m/code/skip', { auth, body: {}, fetch: f })
  }
}

/** The poll's routes, for one poll. */
export function pollApi(id: string, f?: Fetch) {
  const at = `/m/poll/${encodeURIComponent(id)}`
  return {
    ...codeApi(f),
    /** The first read; his Preview's ticket (`#t=`) rides it, so a draft reads as it will once published. */
    front: (ticket?: string | null) => call<PollFront>('GET', at, { fetch: f, retry: true, auth: ticket ? { kind: 't', value: ticket } : null }),
    enter: (body: EnterBody) => call<Entered>('POST', `${at}/enter`, { body, fetch: f }),
    grid: (auth: Auth) => call<PollGrid>('GET', `${at}/grid`, { auth, fetch: f, retry: true }),
    answer: (auth: Auth, cells: string) => call<Saved>('POST', `${at}/answer`, { auth, body: { cells }, fetch: f }),
    forget: (auth: Auth) => call<{ ok: true }>('POST', `${at}/forget`, { auth, body: {}, fetch: f })
  }
}

export type PollApi = ReturnType<typeof pollApi>

/** A booking page's routes, for one slug. */
export function pageApi(slug: string, f?: Fetch) {
  const at = `/m/page/${encodeURIComponent(slug)}`
  return {
    ...codeApi(f),
    /** The first read; his Preview's ticket (`#t=`) rides it, so a draft reads as it will once published. */
    front: (ticket?: string | null) => call<PageFront>('GET', at, { fetch: f, retry: true, auth: ticket ? { kind: 't', value: ticket } : null }),
    enter: (body: EnterBody) => call<Entered>('POST', `${at}/enter`, { body, fetch: f }),
    /** A length's open starts in [from, to): 31 days a call at most. */
    slots: (auth: Auth, type: string, from: number, to: number) => call<Slots>('GET', `${at}/slots?type=${encodeURIComponent(type)}&from=${from}&to=${to}`, { auth, fetch: f, retry: true }),
    hold: (auth: Auth, type: string, start: number) => call<Hold>('POST', `${at}/hold`, { auth, body: { type, start }, fetch: f }),
    release: (auth: Auth, hold: string) => call<{ ok: true }>('POST', `${at}/release`, { auth, body: { hold }, fetch: f }),
    /** `idem` is made once per confirm and sent again on a retry, so a repeat books once. */
    book: (auth: Auth, hold: string, idem: string, answers?: Record<string, string>) =>
      call<Booked>('POST', `${at}/book`, { auth, body: { hold, idem, ...(answers && Object.keys(answers).length ? { answers } : {}) }, fetch: f })
  }
}

export type PageApi = ReturnType<typeof pageApi>

/** A booking's own routes, with its key. */
export function bookingApi(id: string, key: string, f?: Fetch) {
  const at = `/m/booking/${encodeURIComponent(id)}`
  const auth: Auth = { kind: 'k', value: key }
  return {
    read: () => call<BookingFront>('GET', at, { auth, fetch: f, retry: true }),
    cancel: () => call<{ ok: true }>('POST', `${at}/cancel`, { auth, body: {}, fetch: f }),
    /** open starts for a move, its own time set aside */
    slots: (from: number, to: number) => call<Slots>('GET', `${at}/slots?from=${from}&to=${to}`, { auth, fetch: f, retry: true }),
    move: (start: number) => call<{ ok: true }>('POST', `${at}/move`, { auth, body: { start }, fetch: f }),
    /** the calendar file, as bytes and the name the service gave it */
    ics: () => download(`${at}/ics`, auth, f)
  }
}

export type BookingApi = ReturnType<typeof bookingApi>

/** A file's name from `Content-Disposition`, else the one given. */
export function fileNameOf(disposition: string | null, fallback: string): string {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition ?? '')
  const name = m ? decodeURIComponent(m[1]!).replace(/[\\/]/g, '').trim() : ''
  return name || fallback
}

/** A file the service serves to a credential: its bytes and its name, or a refusal. */
export async function download(path: string, auth: Auth, f?: Fetch): Promise<Result<{ blob: Blob; name: string }>> {
  const run = f ?? ((input: string, init: RequestInit) => fetch(input, init))
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), DEADLINE_MS)
  try {
    const res = await run(path, { method: 'GET', headers: { Authorization: `Bearer ${auth.kind}:${auth.value}` }, credentials: 'omit', cache: 'no-store', signal: abort.signal })
    if (!res.ok) {
      let body: unknown = null
      try {
        body = await res.json()
      } catch {
        body = null
      }
      return refusalOf(body, res.status) ?? { ok: false, code: res.status === 404 ? 'gone' : 'server', message: res.status === 404 ? WORDS.gone : WORDS.server, status: res.status }
    }
    return { ok: true, value: { blob: await res.blob(), name: fileNameOf(res.headers.get('Content-Disposition'), 'meeting.ics') } }
  } catch {
    return { ok: false, code: 'network', message: WORDS.network, status: 0 }
  } finally {
    clearTimeout(timer)
  }
}

/** The calendar is writing the meeting this moment (`wait`): the words a change says while it waits. */
export const WAIT_WORDS = 'One moment: the calendar is still writing this meeting.'
/** How long between tries while the calendar writes, and how many tries more. */
export const WAIT_GAP_MS = 2_000
export const WAIT_TRIES = 5

/**
 * A change (a cancel, a move) asked again by itself while the calendar is writing its meeting: two seconds apart,
 * five times more at most; `onWait` hears when it is waiting. The last answer is handed back, a `wait` among them.
 */
export async function patiently<T>(
  run: () => Promise<Result<T>>,
  o: { onWait?: (waiting: boolean) => void; onGap?: (between: boolean) => void; gap?: number; tries?: number; stopped?: () => boolean } = {}
): Promise<Result<T>> {
  let r = await run()
  // a change of mind stops the tries after an answer as well as between them
  for (let k = 0; !r.ok && r.code === 'wait' && k < (o.tries ?? WAIT_TRIES) && !o.stopped?.(); k++) {
    o.onWait?.(true)
    // `onGap`: true while nothing is in flight, the one time a visitor's change of mind can still stop it
    o.onGap?.(true)
    await new Promise((ok) => setTimeout(ok, o.gap ?? WAIT_GAP_MS))
    o.onGap?.(false)
    // the visitor changed their mind while it waited: nothing more is sent
    if (o.stopped?.()) break
    r = await run()
  }
  o.onWait?.(false)
  return r
}

/** His face as the service serves it for a poll (`p`), a booking page (`b`, by its slug) or a booking (`d`). */
export const faceUrl = (kind: 'p' | 'b' | 'd', id: string) => `/m/face/${kind}/${encodeURIComponent(id)}`
