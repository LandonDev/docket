import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { GuestAccess } from '@shared/work/guestAccess'
import { CODE_MS, CODE_TRIES } from '@shared/work/guestCode'
import { askCode, checkCode, CODE_CAPS, codeState, ensureGuestCodeTables, pruneCodes, type CodeDeps, type CodeMailer, type NoCodeWhy } from './codes'
import { admit } from './people'
import { ensureGuestTables, GuestStore, type StoredLink } from './store'

/*
 * The mailed code by itself (docs/agents/work-guests.md "The code", "The gate, attacked"): main's making, keeping and
 * judging of a code over a real store and a mailer that mails nobody. The rows of the plan's attack table that the
 * code covers are tried here by their names; the routes in front of it are access.test.ts's.
 */

const MIN = 60_000
const HOUR = 60 * MIN
const KEN = 'ken@acme.com'
const ANA = 'ana@acme.com'
const EVE = 'eve@evil.example'
const H1 = 'a'.repeat(22)
const H2 = 'b'.repeat(22)
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

interface Rig {
  d: CodeDeps
  db: DatabaseSync
  store: GuestStore
  /** every mail handed to LifeOS: to whom, with which digits */
  mails: { to: string; code: string; sector: string }[]
  /** what he was told could not go */
  told: NoCodeWhy[]
  clock: { now: number }
  /** what LifeOS answers a send; a test changes it */
  lifeos: { send: () => Awaited<ReturnType<CodeMailer['send']>> | Promise<never>; ready: Awaited<ReturnType<CodeDeps['ready']>>; state: Awaited<ReturnType<CodeMailer['state']>> }
  link(access: GuestAccess, covered?: boolean): StoredLink
  ask(link: StoredLink, email: string, o?: { name?: string; handle?: string }): ReturnType<typeof askCode>
  check(link: StoredLink, email: string, code: string, o?: { name?: string; handle?: string }): ReturnType<typeof checkCode>
  /** the digits last mailed to an address */
  codeFor(email: string): string
}

function rig(path = ':memory:'): Rig {
  const db = new DatabaseSync(path)
  ensureGuestTables(db)
  ensureGuestCodeTables(db)
  const store = new GuestStore(db, { get: () => null })
  const clock = { now: Date.UTC(2026, 11, 17, 15) }
  const mails: Rig['mails'] = []
  const told: NoCodeWhy[] = []
  let n = 0
  const lifeos: Rig['lifeos'] = { send: () => ({ mail: `m${mails.length}` }), ready: { sector: 'life' }, state: 'sent' }
  const d: CodeDeps = {
    db,
    store,
    mailer: {
      ready: async () => ({ ready: true }),
      send: async (o) => {
        const got = await lifeos.send()
        if ('mail' in got) mails.push({ to: o.to, code: o.code, sector: o.sector })
        return got
      },
      state: async () => lifeos.state
    },
    owner: () => 'Landon Hale',
    ready: async () => lifeos.ready,
    admit: async (linkId, visitor, typedName) => admit(store, store.get(linkId)!, visitor, { typedName, owner: 'Landon Hale', now: clock.now }),
    cannot: (_link, why) => void told.push(why),
    now: () => clock.now,
    // Each code differs from the one before it, so a replaced code is told from its replacement.
    digits: () => String(100000 + ++n)
  }
  return {
    d,
    db,
    store,
    mails,
    told,
    clock,
    lifeos,
    link: (access, covered = true) => store.create({ name: 'The Acme team', source: { at: 'lifeos', table: 'docs', id: `doc${++n}` }, title: 'Run of show', role: 'edit', expiresAt: clock.now + 30 * 24 * HOUR, bySession: covered ? null : 't1', access: access as never, covered }, clock.now).link,
    ask: (link, email, o = {}) => askCode(d, { linkId: link.id, email, name: o.name ?? 'Ken Ito', handle: o.handle ?? H1 }),
    check: (link, email, code, o = {}) => checkCode(d, { linkId: link.id, email, code, handle: o.handle ?? H1, ...(o.name ? { name: o.name } : {}) }),
    codeFor: (email) => mails.filter((m) => m.to === email).at(-1)!.code
  }
}

const named = (...emails: string[]): GuestAccess => ({ kind: 'emails', emails })
const acme: GuestAccess = { kind: 'domain', domains: ['acme.com'] }
/** A named rule's mail goes without being waited for: the test waits for it. */
const settled = () => new Promise((r) => setTimeout(r, 0))
const rows = (r: Rig) => r.db.prepare('SELECT email, tries, mail FROM work_guest_codes ORDER BY made_at, key').all() as { email: string; tries: number; mail: string | null }[]

describe('a mailed code', () => {
  it('proves the mailbox it was mailed to and is used once', async () => {
    const r = rig()
    const link = r.link(acme)
    expect(await r.ask(link, ' Ken@Acme.com ')).toEqual({ state: 'sent' })
    expect(r.mails).toEqual([{ to: KEN, code: r.codeFor(KEN), sector: 'life' }])
    // Kept as a hash: the digits are in no row.
    expect(JSON.stringify(r.db.prepare('SELECT * FROM work_guest_codes').all())).not.toContain(r.codeFor(KEN))
    const got = await r.check(link, KEN, r.codeFor(KEN))
    expect(got.state).toBe('ok')
    const person = r.store.people(link.id)[0]!
    expect(person).toMatchObject({ email: KEN, name: 'Ken Ito' })
    // The pass is this device's proof of that person.
    expect(r.store.session(link.id, (got as { pass: string }).pass, r.clock.now)?.personId).toBe(person.id)
    // Used: the same digits open nothing again.
    expect(await r.check(link, KEN, r.codeFor(KEN))).toEqual({ state: 'expired' })
  })

  it('works for ten minutes', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    r.clock.now += CODE_MS - 1
    expect(await codeState(r.d, { linkId: link.id, handle: H1 })).toEqual({ code: 'live', mail: 'sent' })
    r.clock.now += 1
    expect(await codeState(r.d, { linkId: link.id, handle: H1 })).toEqual({ code: 'none' })
    expect(await r.check(link, KEN, r.codeFor(KEN))).toEqual({ state: 'expired' })
    expect(r.store.people(link.id)).toEqual([])
  })

  it('a new code replaces the one before it', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    const first = r.codeFor(KEN)
    await r.ask(link, KEN)
    expect(r.codeFor(KEN)).not.toBe(first)
    expect(await r.check(link, KEN, first)).toEqual({ state: 'wrong', left: CODE_TRIES - 1 })
    expect((await r.check(link, KEN, r.codeFor(KEN))).state).toBe('ok')
  })

  it('a code is refused without its asker’s handle', async () => {
    const r = rig()
    const link = r.link(named(KEN))
    await r.ask(link, KEN, { handle: H1 })
    await settled()
    // Someone who learned the digits (read over a shoulder, read out on a call) types them in another browser: refused,
    // and the tries of the one who asked are not spent.
    expect(await r.check(link, KEN, r.codeFor(KEN), { handle: H2 })).toEqual({ state: 'replaced' })
    expect(await r.check(link, KEN, r.codeFor(KEN), { handle: '' })).toEqual({ state: 'replaced' })
    expect(rows(r)[0]!.tries).toBe(0)
    expect(r.store.people(link.id)).toEqual([])
    // A handle that is no handle asks for nothing.
    await expect(r.ask(link, KEN, { handle: 'short' })).rejects.toThrow('gone')
    expect((await r.check(link, KEN, r.codeFor(KEN), { handle: H1 })).state).toBe('ok')
  })

  it('the sixth guess finds no code', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    const code = r.codeFor(KEN)
    for (let i = 1; i <= CODE_TRIES; i++) expect(await r.check(link, KEN, '000000'), `guess ${i}`).toEqual({ state: 'wrong', left: CODE_TRIES - i })
    // The right digits are too late, and the page is told the code is dead.
    expect(await r.check(link, KEN, code)).toEqual({ state: 'locked' })
    expect(await codeState(r.d, { linkId: link.id, handle: H1 })).toEqual({ code: 'none' })
    expect(r.store.people(link.id)).toEqual([])
    // What is no six digits is a wrong guess like any other.
    const other = r.link(acme)
    await r.ask(other, KEN)
    for (const guess of ['', '12345', '1234567', 'abcdef', `${r.codeFor(KEN)} `]) expect((await r.check(other, KEN, guess)).state, guess).toMatch(/wrong|locked/)
  })

  it('the day’s wrong codes lock the address', async () => {
    const r = rig()
    const link = r.link(acme)
    let wrong = 0
    // A new code before the last one's tries are spent, as the asks allow: six asks a day would be thirty guesses.
    // The day's count stops them at twenty, with a code still standing.
    for (let round = 0; wrong < CODE_CAPS.wrong; round++) {
      r.clock.now += 6 * MIN
      expect(await r.ask(link, KEN), `ask ${round}`).toEqual({ state: 'sent' })
      for (let i = 0; i < CODE_TRIES - 1 && wrong < CODE_CAPS.wrong; i++, wrong++) expect((await r.check(link, KEN, '000000')).state).toBe('wrong')
    }
    expect(r.mails.length).toBe(CODE_CAPS.wrong / (CODE_TRIES - 1))
    expect(rows(r)[0]!.tries).toBe(CODE_TRIES - 1)
    // Locked: the right digits of the live code are not judged, and no new code is mailed.
    expect(await r.check(link, KEN, r.codeFor(KEN))).toEqual({ state: 'locked' })
    r.clock.now += 6 * MIN
    expect(await r.ask(link, KEN)).toEqual({ state: 'capped' })
    // Another address on the link is not locked with it, and the day passes.
    expect(await r.ask(link, ANA, { handle: H2 })).toEqual({ state: 'sent' })
    r.clock.now += 24 * HOUR
    expect(await r.ask(link, KEN)).toEqual({ state: 'sent' })
  })

  it('no mail, no entry', async () => {
    const r = rig()
    // LifeOS cannot send for the job: said before a code is made, and he is told.
    const link = r.link(acme)
    r.lifeos.ready = { why: 'account' }
    expect(await r.ask(link, KEN)).toEqual({ state: 'unavailable' })
    expect(rows(r)).toEqual([])
    expect(r.told).toEqual(['account'])
    // Ready, but the send fails (Outlook went down between): nothing was mailed, no code stands, the gate stays shut.
    r.lifeos.ready = { sector: 'life' }
    r.lifeos.send = () => ({ unavailable: 'outlook' })
    expect(await r.ask(link, KEN)).toEqual({ state: 'unavailable' })
    r.lifeos.send = () => Promise.reject(new Error('LifeOS is not connected'))
    expect(await r.ask(link, KEN)).toEqual({ state: 'unavailable' })
    expect(rows(r)).toEqual([])
    expect(r.told).toEqual(['account', 'outlook', 'lifeos'])
    expect(await codeState(r.d, { linkId: link.id, handle: H1 })).toEqual({ code: 'none' })
    // No answer lets anyone in without the digits: there is no way on from an unsent code.
    for (const guess of ['000000', '100001', '100002']) expect(await r.check(link, KEN, guess)).toEqual({ state: 'expired' })
    expect(r.store.people(link.id)).toEqual([])
    expect(r.mails).toEqual([])
    // LifeOS's own cap on one mailbox is that mailbox's matter: said, and no tell.
    r.lifeos.send = () => ({ capped: 'address' })
    r.clock.now += 16 * MIN
    expect(await r.ask(link, KEN)).toEqual({ state: 'capped' })
    expect(r.told.length).toBe(3)
    // A mail LifeOS later failed to send is said by the state, under a domain rule.
    r.lifeos.send = () => ({ mail: 'm1' })
    r.lifeos.state = 'failed'
    expect(await r.ask(link, ANA, { handle: H2 })).toEqual({ state: 'sent' })
    expect(await codeState(r.d, { linkId: link.id, handle: H2 })).toEqual({ code: 'live', mail: 'failed' })
  })

  it('the caps hold across a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codes-'))
    dirs.push(dir)
    const path = join(dir, 'app.db')
    let r = rig(path)
    const link = r.link(acme)
    for (let i = 0; i < CODE_CAPS.asks.soon; i++) expect(await r.ask(link, KEN)).toEqual({ state: 'sent' })
    expect(await r.ask(link, KEN)).toEqual({ state: 'capped' })
    for (let i = 0; i < 2; i++) expect((await r.check(link, KEN, '000000')).state).toBe('wrong')
    const now = r.clock.now
    r.db.close()
    // The host starts again: the asks and the wrong tries are still counted, and the code still has its tries spent.
    r = rig(path)
    r.clock.now = now + MIN
    expect(await r.ask(link, KEN)).toEqual({ state: 'capped' })
    expect(await r.check(link, KEN, '000000')).toEqual({ state: 'wrong', left: CODE_TRIES - 3 })
    expect(r.mails).toEqual([])
    // An address: three asks in fifteen minutes, six a day.
    r.clock.now += 15 * MIN
    for (let i = 0; i < CODE_CAPS.asks.day - CODE_CAPS.asks.soon; i++) expect(await r.ask(link, KEN)).toEqual({ state: 'sent' })
    r.clock.now += 16 * MIN
    expect(await r.ask(link, KEN)).toEqual({ state: 'capped' })
    // A +tag is the same mailbox: it buys no more asks.
    expect(await r.ask(link, 'ken+2@acme.com')).toEqual({ state: 'capped' })
  })

  it('a link mails thirty codes an hour and sixty a day', async () => {
    const r = rig()
    const link = r.link(acme)
    const ask = (i: number) => r.ask(link, `p${i}@acme.com`, { handle: `${String(i).padStart(4, '0')}${'h'.repeat(20)}` })
    for (let i = 0; i < CODE_CAPS.sends.hour; i++) expect(await ask(i), `ask ${i}`).toEqual({ state: 'sent' })
    expect(await ask(100)).toEqual({ state: 'capped' })
    expect(r.told).toEqual(['capped'])
    r.clock.now += HOUR + 1
    for (let i = 0; i < CODE_CAPS.sends.day - CODE_CAPS.sends.hour; i++) expect(await ask(200 + i)).toEqual({ state: 'sent' })
    r.clock.now += HOUR + 1
    expect(await ask(300)).toEqual({ state: 'capped' })
    expect(r.mails.length).toBe(CODE_CAPS.sends.day)
    // Another link is not held by this one's count.
    expect(await r.ask(r.link(acme), KEN)).toEqual({ state: 'sent' })
  })

  it('an unnamed address is never mailed', async () => {
    const r = rig()
    const link = r.link(named(KEN))
    // The same answer for a named address and one the rule does not name, and the same state after.
    expect(await r.ask(link, KEN, { handle: H1 })).toEqual({ state: 'sent' })
    expect(await r.ask(link, EVE, { handle: H2, name: 'Eve' })).toEqual({ state: 'sent' })
    await settled()
    expect(r.mails.map((m) => m.to)).toEqual([KEN])
    expect(await codeState(r.d, { linkId: link.id, handle: H1 })).toEqual({ code: 'live' })
    expect(await codeState(r.d, { linkId: link.id, handle: H2 })).toEqual({ code: 'live' })
    // No digits open the unnamed address's row, the real code of another address included; its tries count down alike.
    expect(await r.check(link, EVE, r.codeFor(KEN), { handle: H2 })).toEqual({ state: 'wrong', left: CODE_TRIES - 1 })
    expect(await r.check(link, KEN, '000000', { handle: H1 })).toEqual({ state: 'wrong', left: CODE_TRIES - 1 })
    for (let i = 2; i <= CODE_TRIES; i++) expect(await r.check(link, EVE, '000000', { handle: H2 })).toEqual({ state: 'wrong', left: CODE_TRIES - i })
    expect(await r.check(link, EVE, '000000', { handle: H2 })).toEqual({ state: 'locked' })
    // Its asks are capped as a named one's are: the cap says nothing of the rule.
    const asks = async (email: string, handle: string) => {
      const out: string[] = []
      for (let i = 0; i < CODE_CAPS.asks.soon; i++) out.push((await r.ask(link, email, { handle })).state)
      return out
    }
    expect(await asks(EVE, H2)).toEqual(await asks(KEN, H1))
    await settled()
    expect(r.mails.every((m) => m.to === KEN)).toBe(true)
    // A mail that did not go is not told to the asker either: the answer and the state stay as they were.
    const other = r.link(named(KEN))
    r.lifeos.send = () => ({ unavailable: 'outlook' })
    expect(await r.ask(other, KEN)).toEqual({ state: 'sent' })
    await settled()
    expect(await codeState(r.d, { linkId: other.id, handle: H1 })).toEqual({ code: 'live' })
    expect(r.told).toEqual(['outlook'])
    // The link's own send cap answers a named rule alike too.
    const third = r.link(named(KEN))
    r.lifeos.send = () => ({ mail: 'm' })
    const at = r.clock.now
    for (let i = 0; i < CODE_CAPS.sends.hour; i++) r.db.prepare('INSERT INTO work_guest_code_log (link_id, key, what, at) VALUES (?, ?, ?, ?)').run(third.id, `k${i}`, 'send', at)
    const before = r.mails.length
    expect(await r.ask(third, KEN)).toEqual({ state: 'sent' })
    expect(await r.ask(third, EVE, { handle: H2 })).toEqual({ state: 'sent' })
    await settled()
    expect(r.mails.length).toBe(before)
  })

  it('a domain rule says which address to use, and a typed address that is none is said', async () => {
    const r = rig()
    const link = r.link(acme)
    expect(await r.ask(link, EVE)).toEqual({ state: 'domain' })
    expect(await r.ask(link, 'ken@acme.com.evil.example')).toEqual({ state: 'domain' })
    expect(await r.ask(link, 'ken at acme')).toEqual({ state: 'email' })
    expect(await r.ask(link, KEN, { name: '   ' })).toEqual({ state: 'noname' })
    // His own name is refused before a mail goes, look-alike letters and all.
    for (const name of ['Landon Hale', 'landon  HALE', 'Lаndon Hale', 'Landon HaIe']) expect(await r.ask(link, KEN, { name }), name).toEqual({ state: 'name' })
    expect(r.mails).toEqual([])
    expect(rows(r)).toEqual([])
  })

  it('a name in use is asked for again and the code still stands', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    expect((await r.check(link, KEN, r.codeFor(KEN))).state).toBe('ok')
    await r.ask(link, ANA, { name: 'ken  ITO', handle: H2 })
    const code = r.codeFor(ANA)
    expect(await r.check(link, ANA, code, { handle: H2 })).toEqual({ state: 'name' })
    expect((await r.check(link, ANA, code, { handle: H2, name: 'Ana Ruiz' })).state).toBe('ok')
    expect(r.store.people(link.id).map((p) => p.name).sort()).toEqual(['Ana Ruiz', 'Ken Ito'])
    // The same mailbox again keeps the name it first gave.
    r.clock.now += 16 * MIN
    await r.ask(link, KEN, { name: 'Someone Else' })
    expect((await r.check(link, KEN, r.codeFor(KEN))).state).toBe('ok')
    expect(r.store.people(link.id).map((p) => p.name).sort()).toEqual(['Ana Ruiz', 'Ken Ito'])
  })

  it('a link he has not covered mails nobody', async () => {
    const r = rig()
    // A thread made it; no press of his has carried its address anywhere.
    const link = r.link(named(KEN), false)
    expect(r.store.get(link.id)!.coveredAt).toBeNull()
    expect(await r.ask(link, KEN)).toEqual({ state: 'unavailable' })
    expect(await r.ask(link, EVE)).toEqual({ state: 'unavailable' })
    expect(r.mails).toEqual([])
    expect(rows(r)).toEqual([])
    // No tell: nobody he sent the link to is waiting.
    expect(r.told).toEqual([])
    r.store.cover(link.id, r.clock.now)
    expect(await r.ask(link, KEN)).toEqual({ state: 'sent' })
    await settled()
    expect(r.mails.map((m) => m.to)).toEqual([KEN])
  })

  it('a link with no rule, an ended one and a revoked one have no code', async () => {
    const r = rig()
    const open = r.store.create({ name: 'Ken', source: { at: 'lifeos', table: 'docs', id: 'open' }, title: 'T', role: 'view', expiresAt: r.clock.now + HOUR, bySession: null }, r.clock.now).link
    await expect(r.ask(open, KEN)).rejects.toThrow('gone')
    await expect(r.check(open, KEN, '000000')).rejects.toThrow('gone')
    await expect(codeState(r.d, { linkId: open.id, handle: H1 })).rejects.toThrow('gone')
    await expect(askCode(r.d, { linkId: 'nosuchlink', email: KEN, name: 'Ken', handle: H1 })).rejects.toThrow('gone')
    const link = r.link(acme)
    await r.ask(link, KEN)
    r.store.revoke(link.id, r.clock.now)
    await expect(r.check(link, KEN, r.codeFor(KEN))).rejects.toThrow('gone')
    const ended = r.link(acme)
    await r.ask(ended, KEN)
    r.clock.now += 31 * 24 * HOUR
    await expect(r.check(ended, KEN, r.codeFor(KEN))).rejects.toThrow('gone')
  })

  it('a removed person’s code opens nothing, and a full link says so', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    expect((await r.check(link, KEN, r.codeFor(KEN))).state).toBe('ok')
    const ken = r.store.people(link.id)[0]!
    r.clock.now += 16 * MIN
    // A code asked before he removed them: told only once the mailbox is proven.
    await r.ask(link, KEN)
    r.store.removePerson(link.id, ken.id, 'him', r.clock.now, r.clock.now)
    expect(await r.check(link, KEN, r.codeFor(KEN))).toEqual({ state: 'removed' })
    expect(await r.check(link, KEN, r.codeFor(KEN))).toEqual({ state: 'expired' })
  })

  it('a person he removed is mailed no code, and is answered as anyone at the domain is', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    expect((await r.check(link, KEN, r.codeFor(KEN))).state).toBe('ok')
    const ken = r.store.people(link.id)[0]!
    r.store.removePerson(link.id, ken.id, 'him', r.clock.now, r.clock.now)
    r.clock.now += 16 * MIN
    // Anyone holding the link can type Ken's address: the answer and the state say nothing of the removal.
    expect(await r.ask(link, 'ken+work@acme.com')).toEqual({ state: 'sent' })
    expect(await codeState(r.d, { linkId: link.id, handle: H1 })).toEqual({ code: 'live', mail: 'sent' })
    expect(r.mails).toHaveLength(1)
    expect(rows(r)).toEqual([{ email: '', tries: 0, mail: null }])
    expect(await r.check(link, KEN, r.codeFor(KEN))).toEqual({ state: 'wrong', left: CODE_TRIES - 1 })
    // Allowed again, the next ask is mailed.
    r.store.allowPerson(link.id, ken.id)
    r.clock.now += 16 * MIN
    expect(await r.ask(link, KEN)).toEqual({ state: 'sent' })
    expect(r.mails).toHaveLength(2)
    expect((await r.check(link, KEN, r.codeFor(KEN))).state).toBe('ok')
  })

  it('two checks of one code at once make one session', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    const code = r.codeFor(KEN)
    const got = await Promise.all([r.check(link, KEN, code), r.check(link, KEN, code)])
    expect(got.map((g) => g.state).sort()).toEqual(['expired', 'ok'])
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM work_guest_sessions WHERE link_id = ?').get(link.id)).toEqual({ n: 1 })
  })

  it('a code nobody typed is dropped at the next pass, with its address', async () => {
    const r = rig()
    const link = r.link(acme)
    await r.ask(link, KEN)
    expect(rows(r)).toHaveLength(1)
    r.clock.now += CODE_MS
    pruneCodes(r.db, r.clock.now)
    expect(rows(r)).toEqual([])
    // The day's counts stay their day.
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM work_guest_code_log').get()).toEqual({ n: 2 })
    pruneCodes(r.db, r.clock.now + 24 * HOUR)
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM work_guest_code_log').get()).toEqual({ n: 0 })
  })
})
