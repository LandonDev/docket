/**
 * Google's and Microsoft's sign-in at the gate of a guest link, as main, the Work service, the guest's page and his
 * Settings all read it (docs/agents/work-guests.md "Sign-in"). Types, fixed addresses and words only.
 *
 * A way is on only once he has pasted a client id and a secret for it in Settings → Files → Guest sign-in, on the
 * computer that serves the links, and guest pages have an origin of their own. Until then nothing of it shows.
 *
 * The page's calls, each a POST of JSON carrying the link's secret:
 *
 *  - `/g/<id>/who/start` `{secret, way}` → `GuestSigninStarted`: the provider's address to go to, and the `state`
 *    the page stashes what it was doing under.
 *  - `/g/<id>/who/finish` `{secret, state, code}` → `GuestSigninDone`, once the provider sent the browser back to
 *    `/g/auth/callback`; or `{secret, ticket, name}` when the proof stood and only a name was missing.
 *
 * A wrong secret, a link that is over and a link with no rule answer 403 `{error: 'gone'}`, as every guest call
 * does; a caller past its limit 429; a host still starting 503.
 */

/** The ways that are a sign-in somewhere else. */
export const SIGNIN_WAYS = ['google', 'microsoft'] as const
export type SigninWay = (typeof SIGNIN_WAYS)[number]
export const isSigninWay = (way: unknown): way is SigninWay => way === 'google' || way === 'microsoft'

/** The one address every provider sends a browser back to, on the guest origin. A link id is 16 characters: it is none. */
export const SIGNIN_CALLBACK = '/g/auth/callback'
export const signinRedirect = (guestOrigin: string): string => `${guestOrigin}${SIGNIN_CALLBACK}`

/** How long a started sign-in may take to come back; a name asked after it has as long again. */
export const SIGNIN_MS = 10 * 60_000
/** What is asked of a provider: who this is and their address. Nothing of their files, mail or contacts. */
export const SIGNIN_SCOPE = 'openid email profile'
/** A `state`, a held proof's `ticket`: 32 random bytes, base64url. */
export const SIGNIN_STATE = /^[A-Za-z0-9_-]{43}$/

/** Where each provider's sign-in page is. Fixed: nothing a page or a setting says changes where a browser is sent. */
export const SIGNIN_AUTHORIZE: Record<SigninWay, string> = {
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
  microsoft: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
}

/** The provider's address for one sign-in: authorization code with PKCE (S256), a state and a nonce. */
export function authorizeUrl(way: SigninWay, o: { clientId: string; redirect: string; state: string; nonce: string; challenge: string }): string {
  const url = new URL(SIGNIN_AUTHORIZE[way])
  url.search = new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirect,
    response_type: 'code',
    scope: SIGNIN_SCOPE,
    state: o.state,
    nonce: o.nonce,
    code_challenge: o.challenge,
    code_challenge_method: 'S256',
    // Always asked which account: a guest on a shared computer is not signed in as whoever used it last.
    prompt: 'select_account'
  }).toString()
  return url.toString()
}

/** What the link's facts tell the Work service of sign-in: where a browser comes back to, and each way's client id (public; never its secret). */
export interface GuestSigninFacts {
  redirect: string
  clients: Partial<Record<SigninWay, string>>
}

/** The answer to `/who/start`. */
export interface GuestSigninStarted {
  url: string
  state: string
}

/**
 * The answer to `/who/finish`.
 *
 *  - `ok`: the address is proven; `pass` is the device's proof, as a mailed code's.
 *  - `name`: the proof stands, but the account's name is in use on this link; `noname`: the account gave none. The
 *    proof is held under `ticket` for ten minutes: the page asks for a name and finishes again with it.
 *  - `unverified`: the account does not prove its address (Google without a verified address, a personal Google
 *    account on a work address, Microsoft without the tenant's word for the domain). "Use a code instead."
 *  - `rule`: the account's address may not open this link.
 *  - `full`: every seat is taken; `removed`: he took this address off the link.
 *  - `expired`: the sign-in was not started here, was already used, or took more than ten minutes.
 *  - `failed`: the provider did not answer, or what it answered did not check.
 */
export type GuestSigninDone =
  | { state: 'ok'; pass: string }
  | { state: 'name' | 'noname'; ticket: string }
  | { state: 'unverified' | 'rule' | 'full' | 'removed' | 'expired' | 'failed' }

/** One way as his Settings read it: the client id, and whether a secret is kept. The secret itself is never read back. */
export interface GuestSigninWay {
  clientId: string
  secretSet: boolean
}

/**
 * `work.guests.signin.get`: what Settings → Files → Guest sign-in shows. `redirect`: the address to give each
 * provider's registration; null on a computer whose guest pages have no origin of their own, where no way can be on.
 */
export interface GuestSigninSettings {
  redirect: string | null
  google: GuestSigninWay
  microsoft: GuestSigninWay
}

/** A client id as a provider hands one out: Google's `…apps.googleusercontent.com`, Microsoft's GUID. */
export const SIGNIN_CLIENT_ID = /^[A-Za-z0-9._-]{8,200}$/
/** A client secret: printable, no spaces. */
export const SIGNIN_SECRET = /^[\x21-\x7e]{8,500}$/

export const SIGNIN_WORDS = {
  google: 'Google',
  microsoft: 'Microsoft',
  badId: 'That is not a client ID.',
  badSecret: 'That is not a client secret.',
  noSecret: 'Paste the client secret too.',
  noOrigin: 'Guest pages have no address of their own on this computer.'
} as const
