/**
 * What Docket reads of `agy acp --login`'s words (docs/agents/antigravity.md,
 * "Sign-in and sign-out"). Signed out and with no display, agy 1.5.26 prints
 * the accounts.google.com link, then waits on stdin for the code; a refused
 * code ends it with exit 1. These read only the text agy prints, never a file
 * agy writes, and never hold the code.
 */

/** The longest code or callback URL the dialog sends on; Google's codes are far shorter. */
export const AGY_CODE_MAX = 2048

/**
 * The first Google sign-in link in agy's output, or null. The checks are T3
 * Code's: accounts.google.com, the OAuth path, `response_type=code` and one
 * `state`, so a stray URL in the text is never offered as the sign-in.
 */
export function parseAgyLoginLink(text: string): string | null {
  for (const raw of text.match(/https:\/\/accounts\.google\.com\/\S+/g) ?? []) {
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      continue
    }
    if (url.origin !== 'https://accounts.google.com') continue
    if (url.pathname !== '/o/oauth2/auth' && url.pathname !== '/o/oauth2/v2/auth') continue
    if (url.searchParams.get('response_type') !== 'code') continue
    if (url.searchParams.getAll('state').length !== 1) continue
    return url.toString()
  }
  return null
}

/** The code as agy takes it: one trimmed line, or null when it is empty, too long or more than one line. */
export function agyCodeLine(code: string): string | null {
  const line = code.trim()
  if (!line || line.length > AGY_CODE_MAX || /[\r\n]/.test(line)) return null
  return line
}

/** What the dialog says when agy's login ends without signing in. */
export function agyLoginRefusal(output: string): string {
  if (/invalid_grant|token exchange failed/i.test(output)) return 'Google refused that code. Get a new link and try again.'
  if (/login cancelled/i.test(output)) return 'Sign-in was cancelled.'
  return 'agy could not sign in. Get a new link and try again.'
}

/**
 * The account's email as agy reports it when a sign-in ends, or undefined.
 * agy 1.5.26 gives none: not on a signed-out run, not in a signed-in
 * `authenticate` (its `_meta` names the tier alone), not in `agy usage --json`
 * (G8's live proof, 2026-12-09). The row's label reads alone.
 */
export function agyLoginEmail(_output: string): string | undefined {
  return undefined
}

/** `<slot>@<host>`, the Aliax row's name (G3), split back; null when it is not one. */
export function antigravityRowSlot(name: string): { slot: string; host: string } | null {
  const at = name.lastIndexOf('@')
  if (at <= 0 || at === name.length - 1) return null
  return { slot: name.slice(0, at), host: name.slice(at + 1) }
}
