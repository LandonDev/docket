/**
 * A guest link's chip (docs/agents/work-guests.md "A thread's link"): `[[guest:<id>]]`, what a Work thread writes
 * wherever one of its links should go: a reply, a mail draft, a chat reply, a document. The id is the link's own, which
 * opens nothing; the secret that does never reaches a thread. Wherever the owner reads a chip it is drawn as the link,
 * and at his Send the host puts each chip's address in its place. Plain text on purpose: it survives a mail's html and
 * text, a chat message, markdown and a model's copying.
 */

const ID = '[A-Za-z0-9_-]{8,40}'

/** `[[guest:<id>]]`, every one in a text. */
export const GUEST_CHIP_RE = new RegExp(`\\[\\[guest:(${ID})\\]\\]`, 'g')

export const chipOf = (id: string): string => `[[guest:${id}]]`

/** The link ids a text's chips name, once each, in the order they first appear. */
export function chipIds(text: string | null | undefined): string[] {
  if (!text) return []
  return [...new Set([...text.matchAll(GUEST_CHIP_RE)].map((m) => m[1]!))]
}

/** A chip begun but not one a send can fill (`[[guest:` with no well-formed id): a send that holds one is refused. */
export const looseChip = (text: string | null | undefined): boolean => !!text && text.replace(GUEST_CHIP_RE, '').includes('[[guest:')

/**
 * A guest address's core with its secret (`/g/<id>#k=<secret>`), plain, URL-encoded or HTML-escaped, on any origin.
 * What a thread reads never holds one: every read a thread makes passes `maskGuestAddresses`. The core alone is
 * matched, so a long text costs one pass; the scheme and host before it are taken back by hand.
 */
const SLASH = '(?:/|%2F|&#0*47;|&#x0*2f;|&sol;)'
const HASH = '(?:#|%23|&#0*35;|&#x0*23;|&num;)'
const EQ = '(?:=|%3D|&#0*61;|&#x0*3d;|&equals;)'
export const GUEST_ADDRESS_RE = new RegExp(`${SLASH}g${SLASH}(${ID})${HASH}k${EQ}[A-Za-z0-9_-]+`, 'gi')

/** How far back an address's scheme and host may reach before its `/g/`, and what ends them. */
const HOST_MAX = 300
const ENDS = new Set([' ', '\t', '\n', '\r', '"', "'", '<', '>', '(', ')', '[', ']', '`'])

/** Every guest address in a text put back to its chip, the scheme and host before it with it. */
export function maskGuestAddresses(text: string): string {
  let out = ''
  let last = 0
  for (const m of text.matchAll(GUEST_ADDRESS_RE)) {
    let from = m.index
    while (from > last && m.index - from < HOST_MAX && !ENDS.has(text[from - 1]!)) from--
    out += text.slice(last, from) + chipOf(m[1]!)
    last = m.index + m[0].length
  }
  return last ? out + text.slice(last) : text
}

/** `maskGuestAddresses` through a JSON-like value: every string in it, keys left as they are. */
export function maskDeep<T>(value: T): T {
  if (typeof value === 'string') return maskGuestAddresses(value) as T
  if (Array.isArray(value)) return value.map((v) => maskDeep(v)) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [maskGuestAddresses(k), maskDeep(v)])) as T
  return value
}

/** Whether any string in a value names a guest link: a chip, a broken chip or an address. What carries one goes only on his press. */
export function holdsGuest(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('[[guest:') || new RegExp(GUEST_ADDRESS_RE.source, 'i').test(value)
  if (Array.isArray(value)) return value.some(holdsGuest)
  if (value && typeof value === 'object') return Object.values(value).some(holdsGuest)
  return false
}
