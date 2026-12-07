/**
 * What the page keeps in this tab, and only here: the gate's session token
 * for two hours and cells painted but not yet saved, in `sessionStorage`,
 * never a cookie, never the address. A return key or a booking's key lives in
 * the address fragment alone, which no request carries.
 */

export const SESSION_MS = 2 * 60 * 60 * 1000

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const store = (): Store | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

function read<T>(key: string, s: Store | null): T | null {
  try {
    const raw = s?.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}
function write(key: string, value: unknown, s: Store | null): void {
  try {
    if (value === null) s?.removeItem(key)
    else s?.setItem(key, JSON.stringify(value))
  } catch {
    // private browsing, or full: the page works on from memory
  }
}

/** The session token for one poll or page, while it is younger than two hours. */
export function tokenFor(id: string, now: number, s: Store | null = store()): string | null {
  const kept = read<{ token: string; at: number }>(`tc-meet:s:${id}`, s)
  if (!kept || typeof kept.token !== 'string' || !(now - kept.at < SESSION_MS)) return null
  return kept.token
}
export const keepToken = (id: string, token: string | null, now: number, s: Store | null = store()) => write(`tc-meet:s:${id}`, token ? { token, at: now } : null, s)

/** The address the gate sent, so a reload in the code step still says where the code went. */
export const sentTo = (id: string, s: Store | null = store()): string | null => {
  const v = read<string>(`tc-meet:e:${id}`, s)
  return typeof v === 'string' ? v : null
}
export const keepSentTo = (id: string, email: string | null, s: Store | null = store()) => write(`tc-meet:e:${id}`, email, s)

/** Who passed a booking page's gate in this tab, for the confirm sheet's "Booking as". */
export const enteredAs = (id: string, s: Store | null = store()): { name: string; email?: string } | null => {
  const v = read<{ name: string; email?: string }>(`tc-meet:who:${id}`, s)
  return v && typeof v.name === 'string' ? v : null
}
export const keepEnteredAs = (id: string, who: { name: string; email?: string } | null, s: Store | null = store()) => write(`tc-meet:who:${id}`, who, s)

/** `?t=<instant>` in a booking page's address: open on that time. */
export function timeParamOf(search: string): number | null {
  const raw = new URLSearchParams(search).get('t')
  return raw && /^\d{10,16}$/.test(raw) ? Number(raw) : null
}

/** Cells painted and not yet saved, as an answer string. */
export const unsavedCells = (id: string, s: Store | null = store()): string | null => {
  const v = read<string>(`tc-meet:cells:${id}`, s)
  return typeof v === 'string' ? v : null
}
export const keepCells = (id: string, cells: string | null, s: Store | null = store()) => write(`tc-meet:cells:${id}`, cells, s)

/** The address fragment's keys: `r` a return key, `t` his Preview's ticket, `k` a booking's key, `i` a personal link. */
export function fragmentOf(hash: string): { r?: string; t?: string; k?: string; i?: string } {
  const p = new URLSearchParams(hash.replace(/^#/, ''))
  const out: { r?: string; t?: string; k?: string; i?: string } = {}
  for (const key of ['r', 't', 'k', 'i'] as const) {
    const v = p.get(key)
    if (v && /^[A-Za-z0-9_-]{8,128}$/.test(v)) out[key] = v
  }
  return out
}

/** The fragment with `r` set (or dropped), the rest kept. */
export function withReturn(hash: string, key: string | null): string {
  const p = new URLSearchParams(hash.replace(/^#/, ''))
  if (key) p.set('r', key)
  else p.delete('r')
  const s = p.toString()
  return s ? `#${s}` : ''
}

/** The path's place: a poll, a booking page (and a length), a booking's details, or nothing. */
export type Place = { kind: 'poll'; id: string } | { kind: 'page'; slug: string; type?: string } | { kind: 'details'; id: string } | { kind: 'none' }

export function placeOf(pathname: string): Place {
  let m = /^\/p\/([A-Za-z0-9_-]{16})\/?$/.exec(pathname)
  if (m) return { kind: 'poll', id: m[1]! }
  // a slug as the service holds it (MEET_SLUG): lower case, digits and inner hyphens, 40 at most
  m = /^\/b\/([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)(?:\/([A-Za-z0-9_-]{1,40}))?\/?$/.exec(pathname)
  if (m) return m[2] ? { kind: 'page', slug: m[1]!, type: m[2] } : { kind: 'page', slug: m[1]! }
  m = /^\/d\/([A-Za-z0-9_-]{16})\/?$/.exec(pathname)
  if (m) return { kind: 'details', id: m[1]! }
  return { kind: 'none' }
}
