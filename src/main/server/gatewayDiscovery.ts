/**
 * Codex's workspace routing discovery, answered for the account Codex itself selected.
 *
 * Before a turn's first sampling call Codex 0.177 reads `GET <base>/api/codex/accounts/check` (upstream
 * `/backend-api/wham/accounts/check`) and looks in the answer for the account it is signed in as: the id in its own
 * `chatgpt-account-id` header. The gateway sends the request under the account the thread is routed to, so the answer
 * lists that account's workspace alone. A thread routed to any account but Codex's own sign-in then failed every turn
 * with "selected workspace missing from routing discovery" (measured 2026-12-18 on the box). A computer with no Codex
 * sign-in is told a placeholder id (`CODEX_ROUTED_ACCOUNT`), which no real answer names either.
 *
 * So the answer's default workspace is given the id Codex selected, every other field kept: its backend origin and
 * routing override are the routed account's, which is where the turn goes. Where Codex's sign-in is the routed
 * account the id is already there and nothing changes. Sampling calls are not touched: core sets the routed account's
 * id on each one.
 */

/** Whether a path, with or without a query, is the accounts check under any of its prefixes. */
export function isAccountsCheck(path: string): boolean {
  return path.split('?', 1)[0]!.endsWith('/accounts/check')
}

/** The account id a request's own header names, read before the placeholder is dropped; '' for none. */
export function selectedAccount(headers: Record<string, string | string[] | undefined>): string {
  const id = headers['chatgpt-account-id']
  return typeof id === 'string' ? id.trim() : ''
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function parsed(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

/**
 * The accounts check's answer with `selected` as the id of its default workspace, or null to leave the answer as it
 * came: no selected id, a body that is not the expected JSON, no accounts, or `selected` already among them.
 */
export function nameSelected(body: string, selected: string): string | null {
  if (!selected) return null
  const answer = parsed(body)
  if (!isRecord(answer) || !Array.isArray(answer.accounts) || answer.accounts.length === 0) return null
  const accounts: unknown[] = answer.accounts
  if (!accounts.every((a): a is Record<string, unknown> & { id: string } => isRecord(a) && typeof a.id === 'string')) return null
  if (accounts.some((a) => a.id === selected)) return null
  const named = accounts.find((a) => a.id === answer.default_account_id) ?? accounts.find((a) => a.is_deactivated !== true) ?? accounts[0]!
  const was = named.id
  // Assigning a key that exists keeps its place, so the answer reads as it came but for the id.
  const out: Record<string, unknown> = { ...answer, accounts: accounts.map((a) => (a === named ? { ...a, id: selected } : a)) }
  if (out.default_account_id === was) out.default_account_id = selected
  const ordering = out.account_ordering
  if (Array.isArray(ordering) && ordering.every((id): id is string => typeof id === 'string')) {
    out.account_ordering = ordering.filter((id) => id !== selected).map((id) => (id === was ? selected : id))
  }
  return JSON.stringify(out)
}
