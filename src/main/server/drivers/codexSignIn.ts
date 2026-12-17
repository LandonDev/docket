import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Codex on a computer nobody signed in to by hand (docs/agents/provider-traffic.md "Codex's sign-in mode").
 *
 * Codex honours `chatgpt_base_url`, the thread's gateway port, only in ChatGPT sign-in mode. With no sign-in it is in
 * API-key mode with no key, calls api.openai.com directly and gets 401 "Missing bearer or basic authentication". A
 * given or own computer reaches the box's Codex account through the gateway, which swaps the real token into every
 * request, so Codex only needs to believe it is signed in.
 *
 * It is told so in memory, never on disk: app-server's `account/login/start {type: 'chatgptAuthTokens'}` (codex-rs
 * app-server-protocol v2/account.rs, the same shape from 0.158.0 to 0.178.0; experimental, so `initialize` opts in)
 * keeps an external access token in its ephemeral store and writes no auth.json. Codex never refreshes such a token
 * itself: on a 401 it asks the client (`account/chatgptAuthTokens/refresh`), and the driver refuses, since the gateway
 * already replayed that 401 under every account it could. The placeholder tokens below are no credential: the gateway
 * replaces the Authorization header on every request and drops the placeholder account header.
 *
 * Only a process whose Codex home holds no auth.json takes this path, and only when `account/read` then finds no
 * account (a keyring sign-in is left alone). An auth.json that exists is never read, written or replaced here.
 */

/** The account id Codex is told; the gateway drops a `chatgpt-account-id` header carrying it (`dropRoutedPlaceholder`). */
export const CODEX_ROUTED_ACCOUNT = 'docket-routed'

const b64url = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** A JWT in shape only (Codex reads its claims, never its signature): no exp, so nothing in Codex refreshes it on a clock. */
export const CODEX_ROUTED_TOKEN = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ 'https://api.openai.com/auth': { chatgpt_account_id: CODEX_ROUTED_ACCOUNT } })}.docket`

/** The owner's words when no Codex account reaches this computer: the thread's refusal and the Agent apps row. */
export const CODEX_NO_ACCOUNT = 'No Codex account reaches this computer. Give it His accounts from the computer that set it up, or add a ChatGPT account in Settings → Accounts.'

/** The owner's words when Codex would not take Docket's sign-in (a CLI that dropped the call). */
export const CODEX_SIGN_IN_REFUSED = 'Codex would not take the sign-in Docket gives it on this computer. Update Codex in Settings → Agent apps, or sign in to Codex here.'

/** The person's Codex home: $CODEX_HOME, else ~/.codex (on Windows %USERPROFILE%\.codex). */
export const personCodexHome = (env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string => env.CODEX_HOME || join(home, '.codex')

/** A test's answer in place of the disk's. Under vitest it starts as signed in, so no other test hangs on this machine's ~/.codex. */
let fileOverride: boolean | null = process.env.VITEST ? true : null
export function setCodexSignInFile(value: boolean | null): void {
  fileOverride = value
}

/** Whether the home holds a sign-in file. Only its presence is asked; it is never opened. */
export function codexSignInFile(home: string = personCodexHome(), exists: (path: string) => boolean = existsSync): boolean {
  return fileOverride ?? exists(join(home, 'auth.json'))
}

/** The `initialize` params: the experimental opt-in only where the in-memory sign-in may be needed. */
export function codexInitParams(clientInfo: Record<string, string>, routedSignIn: boolean): Record<string, unknown> {
  return routedSignIn ? { clientInfo, capabilities: { experimentalApi: true } } : { clientInfo }
}

/**
 * What a routed process takes before its thread: the gateway's origin for every ChatGPT call, model/list and the
 * usage reads included, not only the thread's (a thread's config reaches the sampling call alone).
 */
export const codexRoutedArgs = (url: string): string[] => ['-c', `chatgpt_base_url=${JSON.stringify(url)}`]

/** A refusal in the owner's words: the driver passes it on as it is, never as a handshake failure. */
export class CodexSignInError extends Error {}

interface Requester {
  request(method: string, params?: unknown): Promise<unknown>
}

/**
 * Put the app-server in ChatGPT mode when it holds no sign-in: 'own' when it has one (left as it is), 'routed' once
 * the placeholder took. Throws `CODEX_SIGN_IN_REFUSED` when Codex refused it; the tokens are in no message.
 */
export async function ensureCodexSignIn(conn: Requester): Promise<'own' | 'routed'> {
  const read = (await conn.request('account/read', {}).catch(() => null)) as { account?: unknown } | null
  if (read?.account) return 'own'
  try {
    await conn.request('account/login/start', { type: 'chatgptAuthTokens', accessToken: CODEX_ROUTED_TOKEN, chatgptAccountId: CODEX_ROUTED_ACCOUNT, chatgptPlanType: null })
  } catch {
    throw new CodexSignInError(CODEX_SIGN_IN_REFUSED)
  }
  return 'routed'
}

/** Codex's ask for fresh tokens after a 401 it was handed: the gateway already tried every account, so it is refused. */
export const CODEX_REFRESH_METHOD = 'account/chatgptAuthTokens/refresh'

/** A scoped codex request's headers without the placeholder account id, so it never leaves the machine. */
export function dropRoutedPlaceholder(headers: Record<string, string | string[] | undefined>): void {
  if (headers['chatgpt-account-id'] === CODEX_ROUTED_ACCOUNT) delete headers['chatgpt-account-id']
}

/** Codex in API-key mode with no key, gone straight to OpenAI: it never reached the gateway. */
export const CODEX_DIRECT_401 = /missing bearer or basic authentication|api\.openai\.com\/v1\/responses/i

/** The Agent apps row's warning for Codex: installed, no sign-in of its own and no account Docket can route it to. */
export function codexRowWarning(row: { found: boolean; error?: string }, signInFile: boolean, routedAccounts: number): string | null {
  if (!row.found || row.error || signInFile || routedAccounts > 0) return null
  return CODEX_NO_ACCOUNT
}
