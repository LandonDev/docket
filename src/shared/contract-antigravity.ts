import { z } from 'zod'
import { AGY_CODE_MAX } from './antigravitySignIn'

// Antigravity's Google sign-in on a host (src/main/server/antigravitySignIn.ts,
// docs/agents/antigravity.md "Sign-in and sign-out"). A window or a thread asks
// the computer it names; the code goes back to that computer's agy alone.

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const AntigravityRequestSchemas = [
  /** → { installed, accounts }: this host's Google accounts and whether agy is signed in for each. */
  z.object({ id: z.string(), method: z.literal('antigravity.accounts'), params: z.object({}).optional() }),
  /** → AntigravityStartResult: agy's sign-in link for a new account, or again for `slot`. */
  request('antigravity.signIn.start', z.object({ slot: z.string().min(1).max(64).optional() })),
  /** → AntigravityCodeResult: the code to that login's agy; a new account takes its name here. */
  request(
    'antigravity.signIn.code',
    z.object({ loginId: z.string().uuid(), code: z.string().max(AGY_CODE_MAX), label: z.string().max(200).optional() })
  ),
  /** → null: agy stopped, and a new account's folder gone. */
  request('antigravity.signIn.cancel', z.object({ loginId: z.string().uuid() })),
  /** → null: ACP logout, the folder, then the row. */
  request('antigravity.signOut', z.object({ slot: z.string().min(1).max(64) })),
  /** → AntigravityAccountView: his name or colour for one account here; a refusal is an error in his words. */
  request('antigravity.account.set', z.object({ slot: z.string().min(1).max(64), label: z.string().max(200).optional(), color: z.string().max(16).optional() })),
  /** → AntigravityPathState: the path his setting names and the agy threads run. */
  z.object({ id: z.string(), method: z.literal('antigravity.path'), params: z.object({}).optional() }),
  /** → AntigravityPathState: the setting changed (null clears it), then agy looked for again. */
  request('antigravity.path.set', z.object({ path: z.string().max(1024).nullable() }))
] as const

export interface AntigravityAccountView {
  /** The Aliax row's name, `<slot>@<host>`. */
  name: string
  slot: string
  label: string
  email?: string
  /** The row's colour (aliax-core ACCOUNT_COLORS); absent on a row saved before colours were given. */
  color?: string
  /** null when agy could not say. */
  signedIn: boolean | null
}

export interface AntigravityAccountsResult {
  installed: boolean
  accounts: AntigravityAccountView[]
}

/** `antigravity.binaryPath` on a host: what his setting names, and the agy that passed the lookup, else why none did. */
export interface AntigravityPathState {
  setting: string | null
  using?: { path: string; version: string }
  error?: string
}

/** `url` null: agy ended signed in before it asked for a code. */
export type AntigravityStartResult = { loginId: string; url: string } | { loginId: string; url: null; account: AntigravityAccountView }

/** A refusal names the field it is about; `ended` when agy's login is over and only a new link signs in. */
export type AntigravityCodeResult =
  | { ok: true; account: AntigravityAccountView }
  | { ok: false; error: string; field: 'code' | 'label'; ended: boolean }
