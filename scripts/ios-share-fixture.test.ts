import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { guestRolesOf, guestTableOf, SHARE_REFUSALS } from '../src/shared/work/guestRoles'
import { accessRefusal, accessWords, fits, PUBLIC_DOMAINS, tidyAccess, type GuestAccess } from '../src/shared/work/guestAccess'
import { linksFor } from '../src/renderer/src/work/people/model'
import { linkFacts, type GuestLinkRow } from '../src/renderer/src/work/guests/api'

vi.mock('../src/renderer/src/lib/connection', () => ({ registry: {} }))

/* The phone's Share sheet (ios/TempCodeClient/Sources/TempCodeClient/Work/Guests/ShareRules.swift) says the host's
 * refusals in the form's place and offers each item's roles as the desktop's sheet does. This test writes the host's
 * own words and roles to Fixtures/share/rules.json and holds the file to them; EditorFrameTests and GuestAccessTests replay them on the
 * phone. UPDATE_FIXTURES=1 writes the file. */

const ROOT = resolve(__dirname, '..')
const FIXTURE = join(ROOT, 'ios/TempCodeClient/Tests/TempCodeClientTests/Fixtures/share/rules.json')

type Source = Parameters<typeof guestTableOf>[0]
const SOURCES: Source[] = [
  { at: 'lifeos', table: 'docs' },
  { at: 'lifeos', table: 'sheets' },
  { at: 'lifeos', table: 'projects' },
  { at: 'file', path: '/w/Travel memo.tcdoc' },
  { at: 'file', path: '/w/Budget.TCSHEET' },
  { at: 'file', path: '/w/Letter.docx' }
]

const email = 'ana@purdue.edu'
const domain: GuestAccess = { kind: 'domain', domains: ['purdue.edu'] }
const cases: GuestAccess[] = [
  { kind: 'anyone' },
  { kind: 'emails', emails: [] },
  { kind: 'emails', emails: [' Ana@PURDUE.edu ', email] },
  { kind: 'emails', emails: [email, 'ana+tag@purdue.edu'] },
  { kind: 'emails', emails: ['ana+tag@purdue.edu'] },
  domain,
  { kind: 'domain', domains: ['@PURDUE.edu', 'lab.edu', 'work.edu'] }
]
const invalid: GuestAccess[] = [
  { kind: 'domain', domains: [] },
  ...['gmail.com', 'a..edu', 'bad-.edu', 'purdúe.edu', 'x'.repeat(64) + '.edu'].map((d): GuestAccess => ({ kind: 'domain', domains: [d] })),
  ...['a@@b.edu', 'a@ b.edu', '"a"@b.edu', 'a'.repeat(65) + '@b.edu'].map((e): GuestAccess => ({ kind: 'emails', emails: [e] })),
  { kind: 'domain', domains: Array.from({ length: 6 }, (_, i) => i + '.edu') },
  { kind: 'emails', emails: Array.from({ length: 51 }, (_, i) => i + '@a.edu') }
]

function link(access: GuestAccess, removedAt?: number | null, proved = email): GuestLinkRow {
  return {
    id: 'l', name: 'Ana', source: { at: 'lifeos', table: 'docs', id: 'd' }, title: 'Notes', role: 'edit',
    createdAt: 1, expiresAt: 10, revokedAt: null, by: 'owner', lastOpenedAt: null, open: 0, access,
    people: removedAt === undefined ? [] : [{ id: 'p', name: 'Ana', email: proved, via: 'code', provedAt: 2, lastSeenAt: null, open: 0, removedAt }]
  }
}

const contact = ['other@work.edu', 'ANA@PURDUE.EDU']

function matches(row: GuestLinkRow): boolean {
  // The host omits the rule on a plain link. An exact invitation counts even before the first proof.
  const kept = row.access?.kind === 'anyone' ? { ...row, access: undefined } : row
  return linksFor([kept], ' Ána ', 4, contact).length > 0 ||
    (row.access?.kind === 'emails' && contact.some((address) => fits(row.access, address)))
}

function compute(): unknown {
  return {
    publicDomains: [...PUBLIC_DOMAINS],
    rules: [...cases, ...invalid].map((raw) => ({
      raw, refusal: accessRefusal(raw), normalized: tidyAccess(raw) ?? { kind: 'anyone' }
    })),
    links: [...cases.map((raw) => link(tidyAccess(raw) ?? { kind: 'anyone' })), link(domain, null, 'ana+tag@purdue.edu'), link(domain, 3)].map((row) => ({
      row,
      words: accessWords(row.access),
      facts: linkFacts(row, { now: 4 }).split(', made ')[0],
      matches: matches(row)
    })),
    refusals: Object.values(SHARE_REFUSALS),
    sources: SOURCES.map((source) => ({ source, table: guestTableOf(source), roles: guestTableOf(source) ? guestRolesOf(source) : [] }))
  }
}

describe('Share fixture', () => {
  it("holds the phone's Share rules to the host's", () => {
    const computed = `${JSON.stringify(compute(), null, 2)}\n`
    if (process.env.UPDATE_FIXTURES === '1') {
      mkdirSync(dirname(FIXTURE), { recursive: true })
      writeFileSync(FIXTURE, computed)
    }
    expect(readFileSync(FIXTURE, 'utf8'), 'run with UPDATE_FIXTURES=1, then carry the change to ShareRules.swift').toBe(computed)
  })
})
