import { describe, expect, it } from 'vitest'
import { accessOf, accessRefusal, accessWords, fits, foldName, gateFacts, gated, guestOf, guestPrincipal, NOBODY, personKey, purdueLine, readDomain, readEmail, sameAccess, tidyAccess, type GuestAccess } from './guestAccess'

describe('reading an email', () => {
  it('takes a plain address, lower-cased', () => {
    expect(readEmail(' Ken.Ito+Q3@Acme.COM ')).toBe('ken.ito+q3@acme.com')
  })

  it.each([
    ['no at', 'ken.acme.com'],
    ['two ats', 'ken@acme@evil.com'],
    ['a quoted local part', '"ken ito"@acme.com'],
    ['a space', 'ken ito@acme.com'],
    ['a name with the address', 'Ken <ken@acme.com>'],
    ['no dot in the domain', 'ken@localhost'],
    ['an empty label', 'ken@acme..com'],
    ['a domain that starts with a dash', 'ken@-acme.com'],
    ['a Cyrillic е in the domain', 'ken@purduе.edu'],
    ['a Cyrillic а in the local part', 'kаn@purdue.edu'],
    ['a full-width dot', 'ken@purdue．edu'],
    ['a trailing dot', 'ken@purdue.edu.'],
    ['a newline that would start a header', 'ken@acme.com\nbcc: x@evil.com'],
    ['a local part past 64', `${'a'.repeat(65)}@acme.com`],
    ['an address past 254', `ken@${'a'.repeat(62)}.${'b'.repeat(62)}.${'c'.repeat(62)}.${'d'.repeat(62)}.com`]
  ])('refuses %s', (_what, text) => {
    expect(readEmail(text)).toBeNull()
  })

  it('reads a domain with or without its @', () => {
    expect(readDomain('@Purdue.EDU')).toBe('purdue.edu')
    expect(readDomain('purdue')).toBeNull()
    expect(readDomain('purduе.edu')).toBeNull()
  })
})

describe('a domain rule', () => {
  const rule: GuestAccess = { kind: 'domain', domains: ['purdue.edu'] }

  it('opens for an address at the domain', () => {
    expect(fits(rule, 'pete@purdue.edu')).toBe(true)
    expect(fits(rule, 'Pete@PURDUE.edu')).toBe(true)
  })

  it.each([
    ['a subdomain', 'pete@mail.purdue.edu'],
    ['the domain as a prefix', 'pete@purdue.edu.evil.com'],
    ['the domain as a suffix of another', 'pete@notpurdue.edu'],
    ['the domain in the local part', 'purdue.edu@evil.com'],
    ['a Cyrillic е', 'pete@purduе.edu'],
    ['a second @', 'pete@evil.com@purdue.edu'],
    ['a trailing dot', 'pete@purdue.edu.'],
    ['no address at all', '']
  ])('refuses a look-alike: %s', (_what, email) => {
    expect(fits(rule, email)).toBe(false)
  })

  it('takes a subdomain he lists', () => {
    expect(fits({ kind: 'domain', domains: ['purdue.edu', 'mail.purdue.edu'] }, 'pete@mail.purdue.edu')).toBe(true)
  })

  it('refuses a public mailbox domain, a bad one, none and too many', () => {
    expect(accessRefusal({ kind: 'domain', domains: ['gmail.com'] })).toBe('A domain rule needs an organisation’s domain.')
    expect(accessRefusal({ kind: 'domain', domains: ['Outlook.com', 'purdue.edu'] })).toBe('A domain rule needs an organisation’s domain.')
    expect(accessRefusal({ kind: 'domain', domains: ['purdue'] })).toBe('purdue is not a domain.')
    expect(accessRefusal({ kind: 'domain', domains: [] })).toBe('Name a domain.')
    expect(accessRefusal({ kind: 'domain', domains: ['a.edu', 'b.edu', 'c.edu', 'd.edu', 'e.edu', 'f.edu'] })).toBe('A link names 5 domains at most.')
    expect(accessRefusal(rule)).toBeNull()
  })
})

describe('a named rule', () => {
  const rule: GuestAccess = { kind: 'emails', emails: ['ken@acme.com'] }

  it('matches the address exactly as typed, lower-cased', () => {
    expect(fits(rule, 'KEN@acme.com')).toBe(true)
    expect(fits(rule, 'ken+x@acme.com')).toBe(false)
    expect(fits(rule, 'ken@acme.co')).toBe(false)
    expect(fits({ kind: 'emails', emails: ['ken+x@acme.com'] }, 'ken@acme.com')).toBe(false)
  })

  it('a plus-address is its mailbox', () => {
    expect(personKey('ken+q3@acme.com')).toBe('ken@acme.com')
    expect(personKey('ken+a+b@acme.com')).toBe('ken@acme.com')
    expect(personKey('ken@acme.com')).toBe('ken@acme.com')
    // A local part that is all tag keeps itself: there is no mailbox name to fall back to.
    expect(personKey('+x@acme.com')).toBe('+x@acme.com')
  })

  it('refuses none, a bad address and too many', () => {
    expect(accessRefusal({ kind: 'emails', emails: [] })).toBe('Name at least one email.')
    expect(accessRefusal({ kind: 'emails', emails: ['  '] })).toBe('Name at least one email.')
    expect(accessRefusal({ kind: 'emails', emails: ['ken@acme.com', 'ken at acme'] })).toBe('ken at acme is not an email address.')
    const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i}@acme.com`)
    expect(accessRefusal({ kind: 'emails', emails: many(50) })).toBeNull()
    expect(accessRefusal({ kind: 'emails', emails: many(51) })).toBe('A link names 50 addresses at most.')
    expect(accessRefusal({ kind: 'emails', emails: many(21) }, { thread: true })).toBe('A link names 20 addresses at most.')
    expect(accessRefusal({ kind: 'emails', emails: many(20) }, { thread: true })).toBeNull()
  })

  it('is kept lower-cased, each address once', () => {
    expect(tidyAccess({ kind: 'emails', emails: [' Ken@Acme.com', 'ken@acme.com', 'ana@acme.com'] })).toEqual({ kind: 'emails', emails: ['ken@acme.com', 'ana@acme.com'] })
  })
})

describe('anyone', () => {
  it('is no gate, stored as nothing, and fits nobody as a person', () => {
    expect(gated({ kind: 'anyone' })).toBe(false)
    expect(gated(null)).toBe(false)
    expect(tidyAccess({ kind: 'anyone' })).toBeNull()
    expect(accessRefusal({ kind: 'anyone' })).toBeNull()
    expect(fits(null, 'ken@acme.com')).toBe(false)
    expect(fits({ kind: 'anyone' }, 'ken@acme.com')).toBe(false)
  })
})

describe('a kept rule read back', () => {
  it('reads its own JSON', () => {
    const rule = { kind: 'domain', domains: ['purdue.edu'] } as const
    expect(accessOf(JSON.stringify(rule))).toEqual(rule)
    expect(accessOf({ kind: 'emails', emails: ['Ken@acme.com'] })).toEqual({ kind: 'emails', emails: ['ken@acme.com'] })
  })

  it('reads anything else as no rule it can vouch for', () => {
    for (const raw of [null, '', 'not json', '{"kind":"anyone"}', '{"kind":"emails","emails":[]}', '{"kind":"emails","emails":[1]}', '{"kind":"domain","domains":["gmail.com"]}', '{"kind":"emails","emails":["x"]}', 7]) expect(accessOf(raw)).toBeNull()
  })

  it('compares rules whatever their order', () => {
    expect(sameAccess({ kind: 'emails', emails: ['a@x.com', 'b@x.com'] }, { kind: 'emails', emails: ['B@x.com', 'a@x.com'] })).toBe(true)
    expect(sameAccess({ kind: 'emails', emails: ['a@x.com'] }, { kind: 'domain', domains: ['x.com'] })).toBe(false)
    expect(sameAccess(null, { kind: 'anyone' })).toBe(true)
    expect(sameAccess(null, { kind: 'domain', domains: ['x.com'] })).toBe(false)
  })
})

describe('a guest principal', () => {
  it('is a link, or a person under one', () => {
    expect(guestOf('guest:abcDEF_-123')).toEqual({ link: 'abcDEF_-123' })
    expect(guestOf('guest:abc.p1_-Z')).toEqual({ link: 'abc', person: 'p1_-Z' })
    expect(guestPrincipal('abc')).toBe('guest:abc')
    expect(guestPrincipal('abc', 'p1')).toBe('guest:abc.p1')
    expect(guestOf(guestPrincipal('abc', 'p1'))).toEqual({ link: 'abc', person: 'p1' })
  })

  it.each(['owner', 'guest:', 'guest:.p1', 'guest:abc.', 'guest:abc.p1.p2', 'guest:abc def', 'guest:abc.p 1', 'Guest:abc', `guest:${'a'.repeat(41)}`, `guest:abc.${'p'.repeat(65)}`, 'guest:abc|edit', '', null, undefined])('refuses %s', (principal) => {
    expect(guestOf(principal)).toBeNull()
  })
})

describe('words', () => {
  it('says the rule as a clause and never lists more than one address', () => {
    expect(accessWords(null)).toBe('anyone with the link')
    expect(accessWords({ kind: 'domain', domains: ['purdue.edu'] })).toBe('anyone at purdue.edu')
    expect(accessWords({ kind: 'domain', domains: ['a.edu', 'b.edu', 'c.edu'] })).toBe('anyone at a.edu, b.edu or c.edu')
    expect(accessWords({ kind: 'emails', emails: ['ken@acme.com'] })).toBe('ken@acme.com')
    expect(accessWords({ kind: 'emails', emails: ['ken@acme.com', 'ana@acme.com', 'li@acme.com'] })).toBe('3 people')
  })

  it('tells a visitor the kind and a domain rule’s domains, never the named addresses', () => {
    expect(gateFacts({ kind: 'emails', emails: ['ken@acme.com'] })).toEqual({ kind: 'emails' })
    expect(gateFacts({ kind: 'domain', domains: ['purdue.edu'] })).toEqual({ kind: 'domain', domains: ['purdue.edu'] })
  })

  it('folds a name for comparing', () => {
    const his = foldName('Landon Hale')
    expect(foldName('  Landon   HALE ')).toBe(his)
    expect(foldName('Ｌandon Hale')).toBe(his)
    // Look-alikes fold to what they pass for: a Cyrillic а and о, a Greek Η, a capital I or a 1 for an l, a 0 for
    // an o, an accent, and a mark nobody sees.
    for (const alike of ['Lаndоn Hale', 'Landon Ηale', 'Landon HaIe', 'Landon Ha1e', 'Land0n Hale', 'Lándon Hale', 'Lan\u200bdon Hale', 'Landon\u00a0Hale']) expect(foldName(alike), alike).toBe(his)
    // A different name stays different.
    expect(foldName('Landon Hall')).not.toBe(his)
    expect(foldName('Ландон Хейл')).not.toBe(his)
  })

  it('a list with no name left opens for nobody', () => {
    expect(gated(NOBODY)).toBe(true)
    expect(fits(NOBODY, 'ken@acme.com')).toBe(false)
    expect(accessWords(NOBODY)).toBe('nobody')
    expect(accessWords(null)).toBe('anyone with the link')
    expect(accessWords({ kind: 'emails', emails: ['ken@acme.com'] })).toBe('ken@acme.com')
    expect(accessWords({ kind: 'emails', emails: ['ken@acme.com', 'ana@acme.com'] })).toBe('2 people')
    expect(accessWords({ kind: 'domain', domains: ['purdue.edu', 'acme.com'] })).toBe('anyone at purdue.edu or acme.com')
  })
})

describe("Purdue's line", () => {
  const OUTSIDE = "Purdue's data: this shares it outside Purdue."
  const INSIDE = "Purdue's data: anyone who can read a purdue.edu mailbox can open this. A mailed code is not Purdue's sign-in."
  const NAMED = "Purdue's data: anyone who can read one of these purdue.edu mailboxes can open this. A mailed code is not Purdue's sign-in."
  it('says a link for anyone, or for any mailbox outside purdue.edu, shares outside Purdue', () => {
    expect(purdueLine(null)).toBe(OUTSIDE)
    expect(purdueLine({ kind: 'anyone' })).toBe(OUTSIDE)
    expect(purdueLine({ kind: 'domain', domains: ['purdue.edu', 'acme.com'] })).toBe(OUTSIDE)
    expect(purdueLine({ kind: 'domain', domains: ['mail.purdue.edu'] })).toBe(OUTSIDE)
    expect(purdueLine({ kind: 'emails', emails: ['pete@purdue.edu', 'ken@gmail.com'] })).toBe(OUTSIDE)
    expect(purdueLine({ kind: 'emails', emails: ['pete@purdue.edu.evil.com'] })).toBe(OUTSIDE)
  })
  it('says what a mailed code proves for purdue.edu alone or named purdue.edu mailboxes', () => {
    expect(purdueLine({ kind: 'domain', domains: ['Purdue.EDU'] })).toBe(INSIDE)
    expect(purdueLine({ kind: 'emails', emails: ['pete@purdue.edu', 'Ana@Purdue.edu'] })).toBe(NAMED)
  })
  it('never calls a rule that names nobody, or cannot be read, inside Purdue', () => {
    expect(purdueLine({ kind: 'emails', emails: [] })).toBe(OUTSIDE)
    expect(purdueLine({ kind: 'domain', domains: [] })).toBe(OUTSIDE)
    expect(purdueLine({ kind: 'emails', emails: ['not an email'] })).toBe(OUTSIDE)
    // A rule no link can stand on says the same on the desktop and the phone (`ShareRules.purdueLine`): outside.
    expect(purdueLine({ kind: 'emails', emails: Array.from({ length: 51 }, (_, i) => `p${i}@purdue.edu`) })).toBe(OUTSIDE)
  })
})
