/**
 * The mailed code of a gated guest link, as main, the Work service and the guest's page all read it
 * (docs/agents/work-guests.md "The code"). Docket owns the code: main makes six digits, keeps their hash and the
 * hash of the asking browser's handle, and judges a typed one. Types and numbers only: no code runs here.
 *
 * The three calls a page makes, each a POST of JSON carrying the link's secret:
 *
 *  - `/g/<id>/who/code` `{secret, email, name, handle, website}` → `GuestCodeAsked`
 *  - `/g/<id>/who/code/check` `{secret, email, code, handle, name?}` → `GuestCodeChecked`
 *  - `/g/<id>/who/code/state` `{secret, handle}` → `GuestCodeState`
 *
 * A wrong secret, a link that is over and a link with no rule all answer 403 `{error: 'gone'}`, as every guest
 * call does; a caller past its limit 429 `{error}`; a host still starting 503 `{error: 'starting'}`, which a page
 * asks again. An ask or a check the host took and did not answer is 504: it may have been done, so no page sends
 * it twice by itself.
 */

/** How long a code works. */
export const CODE_MS = 10 * 60_000
/** Wrong tries a code takes before it is dead. */
export const CODE_TRIES = 5
/** How long after an ask before the page offers another. */
export const CODE_RESEND_MS = 30_000

/** What the page's handle must look like: made by the page at the ask, kept in `sessionStorage`. */
export const CODE_HANDLE = /^[A-Za-z0-9_-]{22,64}$/

/**
 * The answer to an ask for a code.
 *
 *  - `sent`: a code is on its way. Under a named rule this is the answer for every address, named or not: "If this
 *    address can open the link, a code is on its way."
 *  - `domain`: the rule names domains and the address is at none of them ("Use an address at purdue.edu.").
 *  - `email`: what was typed is no address.
 *  - `noname`: no name was typed; `name`: the name is the owner's.
 *  - `unavailable`: no code can be mailed now; the gate stays shut.
 *  - `capped`: too many codes were asked for; later.
 */
export type GuestCodeAsked = { state: 'sent' | 'domain' | 'email' | 'noname' | 'name' | 'unavailable' | 'capped' }

/**
 * The answer to a typed code.
 *
 *  - `ok`: the address is proven; `pass` is the device's proof, kept by the page and sent with every open.
 *  - `wrong`: not the code; `left` tries remain (0: the code is dead, a new one is needed).
 *  - `expired`: no code stands for this address (never asked, ten minutes gone, or used).
 *  - `locked`: too many wrong codes; a new one is needed, or the address waits a day.
 *  - `replaced`: the code was asked for from another window or browser; only that one may use it.
 *  - `name`: the code is right, but the name is in use on this link; `noname`: none was given. The code still
 *    stands: the page asks for another name and checks again with it.
 *  - `full`: every seat on the link is taken; `removed`: this address may not open it any more.
 */
export type GuestCodeChecked =
  | { state: 'ok'; pass: string }
  | { state: 'wrong'; left: number }
  | { state: 'expired' | 'locked' | 'replaced' | 'name' | 'noname' | 'full' | 'removed' }

/**
 * Where an asked code stands, by its handle. `code`: `live` while it can be typed, `none` when nothing stands for
 * the handle: the ten minutes are over, it was used, or a newer ask for the same address took its place (a page
 * that sees `none` before its own ten minutes are up says the last). `mail` is told only under a domain rule (a
 * named rule answers every address alike, so it says nothing of a mail): `queued`, `sent`, or `failed` when it
 * will not arrive.
 */
export interface GuestCodeState {
  code: 'live' | 'none'
  mail?: 'queued' | 'sent' | 'failed'
}
