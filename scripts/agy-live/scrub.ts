/**
 * What a recorded agy line may keep (docs/agents/antigravity.md, "Live
 * proof"): no email, no token, no account or project id. Emails become
 * `<email>`, a login link's one-time values `<state>` and `<challenge>`,
 * long opaque strings (tokens, account and project ids) `<redacted>`.
 * Session ids (UUIDs) and file paths stay: a fixture needs them to read.
 */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
const LINK_VALUES = /\b(state|code_challenge|login_hint)=[^&"\s]+/g
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+|\bya29\.[A-Za-z0-9._~+/=-]*/g
/** 32 or more characters of token alphabet with a digit and a letter, not a UUID or a path piece. */
const OPAQUE = /(?<![A-Za-z0-9_/.-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_/-])/g
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Keys whose values name the person or the account whatever they look like. */
const NAMED = /"(email|emailAddress|userEmail|account|accountId|projectId|cloudaicompanionProject|gcpProject|userId)"\s*:\s*"[^"]*"/g

export function scrub(line: string): string {
  return line
    .replace(NAMED, (_m, key: string) => `"${key}":"<redacted>"`)
    .replace(EMAIL, '<email>')
    .replace(LINK_VALUES, (_m, key: string) => `${key}=<${key === 'code_challenge' ? 'challenge' : key === 'state' ? 'state' : 'hint'}>`)
    .replace(BEARER, (m) => (m.startsWith('Bearer') ? 'Bearer <redacted>' : '<redacted>'))
    .replace(OPAQUE, (m) => (UUID.test(m) ? m : '<redacted>'))
}

/** Whether a line still holds something scrub would take: a fixture's last check. */
export function unscrubbed(line: string): boolean {
  return scrub(line) !== line
}
