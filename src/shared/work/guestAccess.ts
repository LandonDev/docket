/**
 * Who may open a guest link (docs/agents/work-guests.md "Who can open"), with no zod: the host, the window, the
 * hosted guest page and the tests share this one rule.
 *
 * A link with no rule opens for whoever holds its address, as one principal `guest:<link>`. A link with a rule asks
 * its visitor to prove an email; a proven email that fits becomes a person under the link, `guest:<link>.<person>`.
 */

export type GuestAccess =
  /** whoever holds the address; stored as null */
  | { kind: 'anyone' }
  /** these mailboxes, lower-cased, matched exactly as typed */
  | { kind: 'emails'; emails: string[] }
  /** any mailbox at one of these domains, lower-cased ASCII, matched exactly */
  | { kind: 'domain'; domains: string[] }

/** A rule that asks for a proof. */
export type GuestGate = Exclude<GuestAccess, { kind: 'anyone' }>

/**
 * A rule nobody fits: a named list with no name left on it (he removed the last person it named), and what a kept
 * rule that cannot be read is taken for. Never "anyone": a gate that cannot be read stays shut.
 */
export const NOBODY: GuestGate = { kind: 'emails', emails: [] }

/** The people one link holds at most; past it a new proof is refused. */
export const PEOPLE_MAX = 50
export const EMAILS_MAX = 50
export const DOMAINS_MAX = 5
/** A thread's link names fewer: his press covers every address it names. */
export const THREAD_EMAILS_MAX = 20

const LOCAL = /^[a-z0-9._%+-]{1,64}$/
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * A domain read strictly: lower-cased ASCII labels with a dot between, 253 at most. Null for anything else, so a
 * look-alike in another script is no domain at all.
 */
export function readDomain(text: string): string | null {
  const d = text.trim().replace(/^@/, '').toLowerCase()
  if (d.length < 3 || d.length > 253 || !d.includes('.')) return null
  return d.split('.').every((label) => LABEL.test(label)) ? d : null
}

/**
 * An email read strictly: one `@`, a plain local part, an ASCII domain, 254 at most. Null for anything else (a quoted
 * local part, a domain in another script), before any match and before any mail.
 */
export function readEmail(text: string): string | null {
  const e = text.trim().toLowerCase()
  if (e.length > 254) return null
  const at = e.indexOf('@')
  if (at < 1 || at !== e.lastIndexOf('@')) return null
  const domain = readDomain(e.slice(at + 1))
  if (!domain || e.slice(at + 1) !== domain || !LOCAL.test(e.slice(0, at))) return null
  return e
}

/** The part after the `@` of an address `readEmail` passed. */
export const domainOf = (email: string): string => email.slice(email.indexOf('@') + 1)

/**
 * A person's key under a link: the address with any `+tag` dropped. One mailbox is one person however it is
 * spelled, so plus-addresses cannot fill a link's seats.
 */
export function personKey(email: string): string {
  const at = email.indexOf('@')
  const local = email.slice(0, at)
  const plus = local.indexOf('+')
  return (plus > 0 ? local.slice(0, plus) : local) + email.slice(at)
}

/**
 * Mailbox domains anyone can get an address at: no organisation stands behind one, so a domain rule naming it would
 * be "anyone" under another word.
 */
export const PUBLIC_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'fastmail.com',
  'hey.com',
  'qq.com',
  '163.com'
])

/** Whether the rule asks for a proof. */
export const gated = (access: GuestAccess | null | undefined): access is GuestGate => !!access && access.kind !== 'anyone'

/**
 * A rule as it is kept: addresses and domains read strictly, lower-cased, each once, in the order given. Null for
 * "anyone". What cannot be read stays as typed, for `accessRefusal` to name.
 */
export function tidyAccess(access: GuestAccess | null | undefined): GuestGate | null {
  if (!gated(access)) return null
  const once = (list: readonly string[], read: (text: string) => string | null): string[] => [...new Set(list.map((x) => read(x) ?? x.trim()).filter(Boolean))]
  return access.kind === 'emails' ? { kind: 'emails', emails: once(access.emails, readEmail) } : { kind: 'domain', domains: once(access.domains, readDomain) }
}

/** Why a rule cannot stand as asked, in words a screen shows; null when it can. `thread`: a thread's own link. */
export function accessRefusal(access: GuestAccess | null | undefined, o: { thread?: boolean } = {}): string | null {
  const rule = tidyAccess(access)
  if (!rule) return null
  if (rule.kind === 'emails') {
    if (!rule.emails.length) return 'Name at least one email.'
    const bad = rule.emails.find((e) => !readEmail(e))
    if (bad !== undefined) return `${bad.slice(0, 80)} is not an email address.`
    const max = o.thread ? THREAD_EMAILS_MAX : EMAILS_MAX
    if (rule.emails.length > max) return `A link names ${max} addresses at most.`
    return null
  }
  if (!rule.domains.length) return 'Name a domain.'
  const bad = rule.domains.find((d) => !readDomain(d))
  if (bad !== undefined) return `${bad.slice(0, 80)} is not a domain.`
  if (rule.domains.some((d) => PUBLIC_DOMAINS.has(d))) return 'A domain rule needs an organisation’s domain.'
  if (rule.domains.length > DOMAINS_MAX) return `A link names ${DOMAINS_MAX} domains at most.`
  return null
}

/** A rule read back from where it is kept (a column's JSON, a wire value): null unless it is a whole, valid gate. */
export function accessOf(raw: unknown): GuestGate | null {
  let v = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return null
    }
  }
  if (!v || typeof v !== 'object') return null
  const o = v as { kind?: unknown; emails?: unknown; domains?: unknown }
  const strings = (x: unknown): string[] | null => (Array.isArray(x) && x.every((s) => typeof s === 'string') ? (x as string[]) : null)
  const rule: GuestAccess | null = o.kind === 'emails' && strings(o.emails) ? { kind: 'emails', emails: strings(o.emails)! } : o.kind === 'domain' && strings(o.domains) ? { kind: 'domain', domains: strings(o.domains)! } : null
  const tidy = tidyAccess(rule)
  return tidy && !accessRefusal(tidy) ? tidy : null
}

/**
 * Whether a proven address may open under the rule as it stands. A named address matches exactly as typed
 * (`ken+x@a.com` is not `ken@a.com`); a domain matches the whole part after the `@` (`mail.purdue.edu` and
 * `purdue.edu.evil.com` are not `purdue.edu`). False for "anyone": that rule asks for no proof and makes no person.
 */
export function fits(access: GuestAccess | null | undefined, email: string): boolean {
  if (!gated(access)) return false
  const e = readEmail(email)
  if (!e) return false
  return access.kind === 'emails' ? access.emails.includes(e) : access.domains.includes(domainOf(e))
}

/** Whether two rules are the same rule. */
export function sameAccess(a: GuestAccess | null | undefined, b: GuestAccess | null | undefined): boolean {
  const [x, y] = [tidyAccess(a), tidyAccess(b)]
  if (!x || !y) return !x && !y
  const list = (r: GuestGate): string => [...(r.kind === 'emails' ? r.emails : r.domains)].sort().join(' ')
  return x.kind === y.kind && list(x) === list(y)
}

const LINK = /^[A-Za-z0-9_-]{1,40}$/
const PERSON = /^[A-Za-z0-9_-]{1,64}$/

/**
 * A guest principal read: `guest:<link>`, or `guest:<link>.<person>` for a person under a gated link. Link ids hold
 * no dot, so the split is exact. Null for anything else. Every place that asks whose a principal is reads it here.
 */
export function guestOf(principal: string | null | undefined): { link: string; person?: string } | null {
  if (!principal?.startsWith('guest:')) return null
  const rest = principal.slice('guest:'.length)
  const dot = rest.indexOf('.')
  const link = dot < 0 ? rest : rest.slice(0, dot)
  if (!LINK.test(link)) return null
  if (dot < 0) return { link }
  const person = rest.slice(dot + 1)
  return PERSON.test(person) ? { link, person } : null
}

/** The principal of a link's one guest, or of one person under it. */
export const guestPrincipal = (link: string, person?: string | null): string => (person ? `guest:${link}.${person}` : `guest:${link}`)

/**
 * Letters drawn like Latin ones, folded to what they pass for: the Cyrillic and Greek twins of Latin capitals, and
 * the strokes that read as one another (i, l, 1). The common ones, not every one: a name is words on a page, and
 * this only keeps a guest from passing for him or for another guest with a letter swapped.
 */
const ALIKE: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', і: 'l', ј: 'j', ԁ: 'd', һ: 'h', ԛ: 'q', ԝ: 'w', ӏ: 'l',
  α: 'a', β: 'b', ε: 'e', ζ: 'z', η: 'h', ι: 'l', κ: 'k', μ: 'm', ν: 'n', ο: 'o', ρ: 'p', τ: 't', υ: 'y', χ: 'x',
  i: 'l', '1': 'l', '|': 'l', '0': 'o'
}

/**
 * A name as it is compared, never as it is shown: case, accents, spacing, marks nobody sees and look-alike letters
 * aside. Two names that fold alike read alike.
 */
export const foldName = (name: string): string =>
  [...name.normalize('NFKC').normalize('NFD').replace(/[\p{M}\p{Cf}]/gu, '').trim().replace(/\s+/g, ' ').toLowerCase()].map((c) => ALIKE[c] ?? c).join('')

/** What a gated link tells a visitor who holds its address but has proved nothing: the rule's kind, and a domain rule's domains. Never the named emails. */
export interface GuestGateFacts {
  kind: 'emails' | 'domain'
  domains?: string[]
}
export const gateFacts = (access: GuestGate): GuestGateFacts => (access.kind === 'domain' ? { kind: 'domain', domains: access.domains } : { kind: 'emails' })

const listed = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`)

/** The rule as a clause for a link's line: "anyone with the link", "anyone at purdue.edu", "3 people", "ken@acme.com". */
export function accessWords(access: GuestAccess | null | undefined): string {
  if (!gated(access)) return 'anyone with the link'
  if (access.kind === 'domain') return `anyone at ${listed(access.domains)}`
  if (!access.emails.length) return 'nobody'
  return access.emails.length === 1 ? access.emails[0] : `${access.emails.length} people`
}

/** What the gate and the host say, in one place. */
export const GATE_WORDS = {
  full: (owner: string) => `This link is full. Ask ${owner}.`,
  nameTaken: 'That name is in use here.',
  noWay: 'This computer cannot mail a code yet.',
  removed: 'You no longer have access to this'
} as const

/** Purdue's job, as LifeOS names its sector. */
export const PURDUE_SECTOR = 'purdue'
/** Purdue's own domain: a Purdue job's new link starts on it. */
export const PURDUE_DOMAIN = 'purdue.edu'

/**
 * The line a Purdue job's link carries (docs/agents/work-guests.md "Purdue"), beside Create link, on the phone and
 * in a thread's answer. A rule that keeps to purdue.edu mailboxes says what a mailed code proves and what it does
 * not; any other rule shares Purdue's data outside Purdue. It gets no softer until a link can require Purdue's own
 * sign-in.
 */
export function purdueLine(access: GuestAccess | null | undefined): string {
  const rule = tidyAccess(access)
  if (!rule || accessRefusal(rule)) return "Purdue's data: this shares it outside Purdue."
  const domains = rule.kind === 'domain' ? rule.domains : rule.emails.map(domainOf)
  if (!domains.every((d) => d === PURDUE_DOMAIN)) return "Purdue's data: this shares it outside Purdue."
  const who = rule.kind === 'domain' ? 'a purdue.edu mailbox' : 'one of these purdue.edu mailboxes'
  return `Purdue's data: anyone who can read ${who} can open this. A mailed code is not Purdue's sign-in.`
}
