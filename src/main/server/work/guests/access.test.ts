import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket as WsSocket } from 'ws'
import { createCollaborationClient, type CollaborationClient } from 'work-kit/collab'
import { createCollabSigner, generateCollabKeys, TEMPCODE_COLLAB_AUDIENCE, type CollabSigner } from 'work-kit/collab-server'
import { GUESTS_CAPS, GuestLinkActSchema, type GuestLinkRow, type LifeosGuestSource } from '@shared/contract-work-guests'
import { GATE_WORDS, guestPrincipal, PEOPLE_MAX, personKey, THREAD_EMAILS_MAX, type GuestAccess } from '@shared/work/guestAccess'
import type { ProvenVisitor } from '@shared/work/guestProof'
import type { Caller, WorkCtx } from '../modules'
import { startFakeConvex, type FakeConvex } from '../service/fakeConvex'
import { PUBLIC_ROUTES } from '../service/routes'
import { BUDGET, GATED } from '../service/routes/budget'
import { DOC_BYTES, FACE_LIMITS, FACES, guestThreads, LIMITS, LINK_BYTES, pruneFaces, WAITING } from '../service/routes/guests'
import { seen } from '../service/routes/seen'
import { clearSheetBudget } from '../service/routes/sheet'
import { servicePaths } from '../service/config'
import { startWorkService, type RunningService } from '../service/serve'
import { bindGuestRuntime, guestLinkKind, guests, guestsTools } from '.'
import { CODE_TRIES } from '@shared/work/guestCode'
import { memoryAddressKey, setAddressKey } from './addressKey'
import { ensureGuestCodeTables } from './codes'
import { chipAddresses } from './fill'
import { ensureGuestAttemptsTable } from './attempts'
import { ALLOW_FULL, ALLOW_OUTSIDE, GuestRuntime } from './links'
import { ensureGuestTables } from './store'
import { facePersonIn, guestFaceIn, type GuestServiceLink } from './wire'

/*
 * A link that asks who its guest is, end to end in process (docs/agents/work-guests.md "Who can open", "A person
 * under a link"): main's runtime and the real Work service, which asks main who a pass is. Each row of the plan's
 * attack table that the rule and the person cover is tried here by its name. A link with no rule is guests.test.ts's.
 */

const SECRET = 's'.repeat(43)
const LOCAL: Caller = { kind: 'local', caps: [] }
const THREAD = { kind: 'model', caps: [], sessionId: 't1' } as Caller
const DOC = 'kdoc1'
const OTHER = 'kdoc2'
const KEN = 'ken@acme.com'
const DAY = 24 * 60 * 60_000
const ANA = 'ana@acme.com'
const open: { dirs: string[]; services: RunningService[]; clients: CollaborationClient[]; convex: FakeConvex[]; sockets: WsSocket[] } = { dirs: [], services: [], clients: [], convex: [], sockets: [] }

const BUDGET_AS_SHIPPED = { ...BUDGET }
const GATED_AS_SHIPPED = { ...GATED }
const FACE_LIMITS_AS_SHIPPED = { ...FACE_LIMITS }
beforeEach(() => {
  FACES.clear()
  Object.assign(FACE_LIMITS, FACE_LIMITS_AS_SHIPPED)
  WAITING.clear()
  Object.assign(GATED, GATED_AS_SHIPPED)
  LIMITS.requests.clear()
  LIMITS.failures.clear()
  LIMITS.comments.clear()
  LIMITS.codes.clear()
  DOC_BYTES.clear()
  LINK_BYTES.clear()
  clearSheetBudget()
  seen.clear()
  Object.assign(BUDGET, BUDGET_AS_SHIPPED)
})
afterEach(async () => {
  setAddressKey(null)
  for (const ws of open.sockets.splice(0)) ws.terminate()
  await Promise.all(open.clients.splice(0).map((c) => c.destroy()))
  await Promise.all(open.services.splice(0).map((s) => s.stop().catch(() => {})))
  await Promise.all(open.convex.splice(0).map((c) => c.close()))
  for (const d of open.dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const until = async (what: string, ok: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Rig {
  rt: GuestRuntime
  service: RunningService
  convex: FakeConvex
  db: DatabaseSync
  signer: CollabSigner
  base: string
  ctx: WorkCtx
  /** every list main sent the service */
  sent: GuestServiceLink[][]
  /** every ask the service made of main */
  asks: string[]
}

/** `settled: false`: a service main has not named its links to yet. `ask: false`: a service with no way to ask main. */
async function rig(o: { settled?: boolean; ask?: boolean } = {}): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), 'gated-'))
  open.dirs.push(dir)
  const convex = await startFakeConvex()
  open.convex.push(convex)
  for (const id of [DOC, OTHER]) convex.docs.set(id, { _id: id, sector: 'life', seq: 0, title: id, shared: false, markdown: '', plain: '' })
  const keys = await generateCollabKeys('k')
  const signer = await createCollabSigner({ privateJwk: keys.privateJwk, iss: 'tempcode:env_box' })
  const hosted = join(dir, 'hosted')
  mkdirSync(join(hosted, 'guest'), { recursive: true })
  writeFileSync(join(hosted, 'guest', 'index.html'), '<!doctype html><p>guest page</p>')
  mkdirSync(join(dir, 'data'), { recursive: true })
  const r = { rt: null as never, convex, signer, sent: [], asks: [] } as unknown as Rig
  const service = await startWorkService(
    {
      port: 0,
      socketPath: servicePaths(join(dir, 'data')).socketPath,
      secret: SECRET,
      dataDir: join(dir, 'data', 'work-service'),
      hostedDir: hosted,
      host: 'env_box',
      lifeos: { here: true, url: convex.url },
      trusted: [{ by: 'host', iss: 'tempcode:env_box', aud: TEMPCODE_COLLAB_AUDIENCE, keys: [keys.publicJwk] }],
      links: [],
      ...(o.settled === false ? { linksSettled: false } : {})
    },
    // The service holds no people: it asks main, as the supervisor carries it in the app.
    { jwt: async () => 'owner-jwt', storeMs: 20, log: () => {}, ...(o.ask === false ? {} : { guestAsk: (ask) => (r.asks.push(ask.what), r.rt.answerAsk(ask)) }) }
  )
  open.services.push(service)
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('work.ownerName', 'Landon Hale')
  ensureGuestTables(db)
  ensureGuestAttemptsTable(db)
  ensureGuestCodeTables(db)
  const base = `http://127.0.0.1:${service.port}`
  const ctx = {
    db,
    host: 'env_box',
    log: () => {},
    push: () => {},
    service: {
      url: (route: string) => `${base}${route}`,
      token: async () => 'ok',
      internal: async (route: string) => (route === '/internal/guests/seen' ? { seen: Object.fromEntries(seen) } : {})
    },
    lifeos: {
      owner: () => ({
        query: async (_fn: string, args: { id: string }) => convex.docs.get(args.id) ?? (args.id === 'sheet1' ? { sector: 'life', title: 'Budget' } : null),
        mutation: async () => null
      })
    }
  } as unknown as WorkCtx
  Object.assign(r, { service, db, base, ctx })
  r.rt = new GuestRuntime(ctx, () => ({ tokenSigner: () => r.signer, setLinks: (links) => (r.sent.push(links as GuestServiceLink[]), r.service.setLinks(links)), setProject: (id, project) => r.service.setProject(id, project) }))
  // A way of proving is ready here: the mailed code is the next milestone's, and `admit` is every way's one door.
  r.rt.ways = async () => ['code']
  bindGuestRuntime(db, r.rt)
  return r
}

const doc = (id = DOC): LifeosGuestSource => ({ at: 'lifeos', table: 'docs', id })
const inDays = (d: number) => Date.now() + d * 24 * 60 * 60_000
const named = (...emails: string[]): GuestAccess => ({ kind: 'emails', emails })
const acme: GuestAccess = { kind: 'domain', domains: ['acme.com'] }

async function make(r: Rig, role: 'view' | 'comment' | 'edit', access: GuestAccess | null, source = doc()) {
  const made = await r.rt.create({ source, title: 'Run of show', name: 'The Acme team', role, expiresAt: inDays(30), bySession: null, access })
  return { id: made.link.id, secret: new URL(made.url).hash.replace('#k=', ''), url: made.url }
}
const proof = (email: string, name?: string): ProvenVisitor => ({ email, name, via: 'code', issuer: { iss: 'docket:code', sub: email } })
/** A visitor who proved their email, as any way of proving leaves them: a person, and a pass on this device. */
async function proved(r: Rig, linkId: string, email: string, name: string): Promise<{ person: string; pass: string; me: string }> {
  const got = await r.rt.admit(linkId, proof(email), name)
  if (!got.ok) throw new Error(`not admitted: ${got.why}`)
  return { person: got.person.id, pass: got.pass, me: guestPrincipal(linkId, got.person.id) }
}

const post = (r: Rig, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${r.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
async function opened(r: Rig, id: string, secret: string, pass?: string, headers: Record<string, string> = {}) {
  const res = await post(r, `/g/${id}/open`, pass === undefined ? { secret } : { secret, pass }, headers)
  const text = await res.text()
  return { status: res.status, text, body: JSON.parse(text) as Record<string, string> }
}
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })
const threads = (r: Rig, id: string, token: string) => fetch(`${r.base}/g/${id}/threads`, { headers: bearer(token) })

function guestSocket(r: Rig, id: string, name: string, token: string) {
  const closes: string[] = []
  const client = createCollaborationClient({ documentName: name, token, url: `ws://127.0.0.1:${r.service.port}/g/ws/${id}`, offline: false, onClose: (why) => closes.push(why) })
  open.clients.push(client)
  return { client, closes }
}
function ownerSocket(r: Rig, name: string) {
  const token = r.signer.sign({ doc: name, role: 'edit', principal: 'owner' }, 300)
  return token.then(({ token }) => {
    const client = createCollaborationClient({ documentName: name, token, url: `ws://127.0.0.1:${r.service.port}/w/doc/${name}`, offline: false })
    open.clients.push(client)
    return client
  })
}
const synced = (c: CollaborationClient) => c.provider.isSynced && !c.provider.hasUnsyncedChanges
const sheetHello = (r: Rig, path: string, token: string, headers: Record<string, string> = {}) => {
  const ws = new WsSocket(`${r.base.replace('http', 'ws')}${path}`, { headers })
  open.sockets.push(ws)
  const messages: { t: string }[] = []
  ws.on('message', (d) => messages.push(JSON.parse(String(d)) as { t: string }))
  ws.on('error', () => {})
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token })))
  return { ws, messages, closed: new Promise<number>((res) => ws.on('close', (code) => res(code))) }
}
const handle = (r: Rig, method: string, params: unknown, by: Caller = LOCAL) => guests.handle!({ id: '1', method, params } as never, r.ctx, by) as Promise<{ handled: true; result: unknown }>

describe('the gate', () => {
  it('a right secret with no pass gets the gate and no token', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN, ANA))
    const got = await opened(r, a.id, a.secret)
    expect(got.status).toBe(401)
    // The rule's kind, the ways in and his name. No title, no token, no named address: a forwarded address learns only that a gate stands.
    expect(got.body).toEqual({ error: 'who', gate: { kind: 'emails' }, ways: ['code'], owner: 'Landon Hale' })
    for (const hidden of [KEN, ANA, 'Run of show', 'token', DOC]) expect(got.text).not.toContain(hidden)
    // A domain rule says its domains: the visitor must know which address to prove.
    const b = await make(r, 'view', acme, doc(OTHER))
    expect((await opened(r, b.id, b.secret)).body).toEqual({ error: 'who', gate: { kind: 'domain', domains: ['acme.com'] }, ways: ['code'], owner: 'Landon Hale' })
    // Main signed nothing for the link itself: what the service holds for it carries no token to hand out.
    const told = r.sent.at(-1)!.filter((l) => l.guest)
    expect(told.map((l) => l.guest!.token)).toEqual(['', ''])
    // A pass that is no pass at all, and a pass-shaped guess, meet the same gate.
    for (const pass of ['', 'x', 'p'.repeat(43), 'p'.repeat(500)]) expect((await opened(r, a.id, a.secret, pass)).status, pass.slice(0, 5)).toBe(401)
    expect(r.rt.store.people(a.id)).toEqual([])
  })

  it('a wrong secret never shows the gate', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const b = await make(r, 'edit', null, doc(OTHER))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    // One answer whatever is wrong, gated or not, with or without a pass that is good: nothing says a gate stands here.
    for (const [id, secret, pass] of [
      [a.id, 'x'.repeat(43), undefined],
      [a.id, 'x'.repeat(43), ken.pass],
      [a.id, b.secret, ken.pass],
      [a.id, '', ken.pass],
      [b.id, 'x'.repeat(43), undefined],
      ['nosuchlink', a.secret, ken.pass]
    ] as const) {
      const got = await opened(r, id, secret, pass)
      expect(got.status).toBe(403)
      expect(got.body).toEqual({ error: 'gone' })
    }
    // Main was never asked who a pass is for a secret that was wrong.
    expect(r.asks).toEqual([])
    // A wrong secret is counted against its caller on a gated link as on any other: past ten, even the right one waits.
    for (let i = 0; i < 10; i++) expect((await opened(r, a.id, 'wrong', ken.pass, { 'CF-Connecting-IP': '203.0.113.9' })).status).toBe(403)
    expect((await opened(r, a.id, a.secret, ken.pass, { 'CF-Connecting-IP': '203.0.113.9' })).status).toBe(429)
    expect((await opened(r, a.id, a.secret, ken.pass, { 'CF-Connecting-IP': '198.51.100.4' })).status).toBe(200)
  })

  it('a pass opens only its own link', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const b = await make(r, 'edit', named(KEN), doc(OTHER))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const mine = await opened(r, a.id, a.secret, ken.pass)
    expect(mine.status).toBe(200)
    expect(mine.body).toMatchObject({ kind: 'doc', role: 'edit', name: 'Ken Ito', title: 'Run of show', owner: 'Landon Hale', doc: DOC, me: ken.me })
    // Their own token: the person in the principal, this link, this document, and no email anywhere in it.
    expect(claimsOf(mine.body.token!)).toMatchObject({ doc: DOC, role: 'edit', principal: `guest:${a.id}.${ken.person}`, link: a.id })
    expect(mine.text).not.toContain(KEN)
    expect(Buffer.from(mine.body.token!.split('.')[1]!, 'base64url').toString()).not.toContain(KEN)
    // The same mailbox named on another link: this device proved nothing there.
    expect((await opened(r, b.id, b.secret, ken.pass)).status).toBe(401)
    // And A's token opens nothing of B's.
    expect((await threads(r, b.id, mine.body.token!)).status).toBe(403)
    expect((await post(r, `/g/${b.id}/comment`, { quote: 'x', text: 'x' }, bearer(mine.body.token!))).status).toBe(403)
    const wrong = guestSocket(r, b.id, OTHER, mine.body.token!)
    await sleep(500)
    expect(wrong.client.provider.isSynced).toBe(false)
  })

  it('an ended pass gets the gate', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    expect((await opened(r, a.id, a.secret, ken.pass)).status).toBe(200)
    // Thirty days on, the pass has run out: the same device proves again.
    r.db.prepare('UPDATE work_guest_sessions SET expires_at = ?').run(Date.now() - 1)
    expect((await opened(r, a.id, a.secret, ken.pass)).body).toMatchObject({ error: 'who' })
    // A new address ends every pass of the link, and the person's row stays: they prove again at the new address.
    const again = await proved(r, a.id, KEN, 'ignored: the name first given stays')
    expect(again.person).toBe(ken.person)
    const url = (await r.rt.rekey(a.id))!
    const secret = new URL(url).hash.slice(3)
    expect((await opened(r, a.id, secret, again.pass)).status).toBe(401)
    expect((await opened(r, a.id, a.secret, again.pass)).status).toBe(403)
    const third = await proved(r, a.id, KEN, '')
    expect((await opened(r, a.id, secret, third.pass)).body).toMatchObject({ name: 'Ken Ito', me: ken.me })
    // Revoked: nothing opens, pass or no pass.
    await r.rt.revoke(a.id)
    expect((await opened(r, a.id, secret, third.pass)).status).toBe(403)
  })

  it('a token renews only with its pass', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const first = await opened(r, a.id, a.secret, ken.pass)
    expect(first.status).toBe(200)
    // The page renews by asking again, as it first asked: the secret alone gets the gate, and a token is no pass.
    expect((await opened(r, a.id, a.secret)).status).toBe(401)
    expect((await opened(r, a.id, a.secret, first.body.token)).status).toBe(401)
    expect((await post(r, `/g/${a.id}/open`, { secret: a.secret }, bearer(first.body.token!))).status).toBe(401)
    // Each renewal is checked by main against the person and the rule as they stand then.
    const asked = r.asks.filter((w) => w === 'who-open').length
    expect((await opened(r, a.id, a.secret, ken.pass)).status).toBe(200)
    expect(r.asks.filter((w) => w === 'who-open').length).toBe(asked + 1)
    // The rule changed to one their address no longer fits: the same pass renews nothing.
    await r.rt.setAccess(a.id, named(ANA))
    expect((await opened(r, a.id, a.secret, ken.pass)).body).toMatchObject({ error: 'who' })
    expect((await threads(r, a.id, first.body.token!)).status).toBe(403)
  })

  it('main out of reach is a start, not an end: the gate does not open and nothing is counted against the caller', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const answer = r.rt.answerAsk.bind(r.rt)
    r.rt.answerAsk = () => Promise.reject(new Error('main is restarting'))
    const got = await opened(r, a.id, a.secret, ken.pass)
    expect(got.status).toBe(503)
    expect(got.body).toEqual({ error: 'starting' })
    r.rt.answerAsk = answer
    expect((await opened(r, a.id, a.secret, ken.pass)).status).toBe(200)
  })
})

describe('a person under a link', () => {
  it('the 51st person is refused', async () => {
    const r = await rig()
    const a = await make(r, 'view', acme)
    for (let i = 0; i < PEOPLE_MAX; i++) r.rt.store.addPerson(a.id, proof(`p${i}@acme.com`), personKey(`p${i}@acme.com`), `Person ${i}`)
    expect(await r.rt.admit(a.id, proof('late@acme.com'), 'Late Comer')).toEqual({ ok: false, why: 'full' })
    expect(GATE_WORDS.full('Landon Hale')).toBe('This link is full. Ask Landon Hale.')
    // One of the fifty on a second device is no new person.
    expect((await r.rt.admit(a.id, proof('p7@acme.com'))).ok).toBe(true)
    // A plus-address is the same mailbox, so it takes no seat either.
    expect(await r.rt.admit(a.id, proof('p7+x@acme.com'))).toMatchObject({ ok: true, person: { name: 'Person 7' } })
    expect(r.rt.store.seats(a.id)).toBe(PEOPLE_MAX)
    // He removes one: a seat is free.
    expect(await r.rt.removePerson(a.id, r.rt.store.personByKey(a.id, 'p3@acme.com')!.id)).toBe(true)
    expect((await r.rt.admit(a.id, proof('late@acme.com'), 'Late Comer')).ok).toBe(true)
  })

  it('a typed name cannot be the owner’s', async () => {
    const r = await rig()
    const a = await make(r, 'edit', acme)
    // His name in any case and spacing, in letters that only look like its own (a Cyrillic а, a capital I for the l, a
    // zero for the o), with an accent or a mark no one sees.
    for (const name of ['Landon Hale', ' landon   HALE ', 'Ｌandon Hale', 'Lаndon Hale', 'Landon HaIe', 'Land0n Hale', 'Lándon Hale', 'Lan\u200bdon Hale']) expect(await r.rt.admit(a.id, proof(KEN), name), name).toEqual({ ok: false, why: 'name' })
    // Nor a name a sign-in handed over, nor another person's on this link.
    expect(await r.rt.admit(a.id, proof(KEN, 'Landon Hale'))).toEqual({ ok: false, why: 'name' })
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    expect(await r.rt.admit(a.id, proof(ANA), 'ken ito')).toEqual({ ok: false, why: 'name' })
    expect(r.rt.store.people(a.id).map((p) => p.name)).toEqual(['Ken Ito'])
    // Their caret carries the name they proved under, whatever the page claims to be.
    const token = (await opened(r, a.id, a.secret, ken.pass)).body.token!
    const guest = guestSocket(r, a.id, DOC, token)
    const owner = await ownerSocket(r, DOC)
    await until('both synced', () => synced(guest.client) && synced(owner))
    const theirs = guest.client.provider.awareness!
    theirs.setLocalState({ member: { id: 'owner' }, user: { id: 'owner', name: 'Landon Hale', color: '#000000', hue: 2, avatarUrl: 'https://evil.example/me.png', email: 'landon@evil.example' } })
    const shown = () => owner.provider.awareness!.getStates().get(theirs.clientID) as { member?: { id: string }; user?: Record<string, unknown> } | undefined
    await until('the owner sees the guest', () => shown()?.user !== undefined)
    expect(shown()!.user).toMatchObject({ id: ken.me, name: 'Ken Ito', avatarUrl: null })
    expect(shown()!.member).toEqual({ id: ken.me })
    // Presence carries no email: not the person's own, not one the page made up.
    expect(JSON.stringify(shown())).not.toContain('@')
  })

  it('a view person cannot comment after the change', async () => {
    const r = await rig()
    await r.service.collab.writeMarkdown(DOC, 'owner', 'Check-in opens at the north doors')
    const a = await make(r, 'comment', named(KEN, ANA))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    const before = (await opened(r, a.id, a.secret, ken.pass)).body
    expect(before.role).toBe('comment')
    const made = await post(r, `/g/${a.id}/comment`, { quote: 'north doors', text: 'Which doors?' }, bearer(before.token!))
    expect(made.status).toBe(200)
    // The comment is the person's own, by their principal; the other person on the link reads it under the name they gave.
    expect(r.convex.threads.at(-1)).toMatchObject({ docId: DOC, quote: 'north doors', author: ken.me })
    const mine = (await (await threads(r, a.id, before.token!)).json()) as { names: Record<string, string>; rows: { comments: { authorMemberId: string }[] }[] }
    expect(mine.names[ken.me]).toBe('You')
    const anas = (await opened(r, a.id, a.secret, ana.pass)).body.token!
    const theirs = (await (await threads(r, a.id, anas)).json()) as typeof mine
    expect(theirs.names[ana.me]).toBe('You')
    expect(JSON.stringify(theirs)).not.toContain(ken.me)
    expect(Object.values(theirs.names)).toContain('Ken Ito')
    expect(JSON.stringify(theirs)).not.toContain('@')
    // He turns the link to view. A role change keeps every pass: nobody proves again.
    expect(await r.rt.setRole(a.id, 'view')).toBe(true)
    expect((await post(r, `/g/${a.id}/comment`, { quote: 'north doors', text: 'Old token' }, bearer(before.token!))).status).toBe(403)
    const after = await opened(r, a.id, a.secret, ken.pass)
    expect(after.body).toMatchObject({ role: 'view', me: ken.me })
    expect(claimsOf(after.body.token!)).toMatchObject({ role: 'view', principal: ken.me })
    expect((await post(r, `/g/${a.id}/comment`, { quote: 'north doors', text: 'New token' }, bearer(after.body.token!))).status).toBe(403)
    expect(r.convex.threads.filter((t) => t.docId === DOC)).toHaveLength(1)
  })

  it('a removed person’s socket closes and their token is refused', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN, ANA))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    const kens = (await opened(r, a.id, a.secret, ken.pass)).body.token!
    const anas = (await opened(r, a.id, a.secret, ana.pass)).body.token!
    const k = guestSocket(r, a.id, DOC, kens)
    const n = guestSocket(r, a.id, DOC, anas)
    const owner = await ownerSocket(r, DOC)
    await until('all synced', () => synced(k.client) && synced(n.client) && synced(owner))
    k.client.document.getText('probe').insert(0, '[ken]')
    await until('the owner sees it', () => owner.document.getText('probe').toString() === '[ken]')
    // His window counts each person's open pages.
    const row = ((await handle(r, 'work.guests.list', {})).result as GuestLinkRow[])[0]!
    // Two people proved in one millisecond come in either order.
    expect(row.people!.map((p) => [p.name, p.open]).sort()).toEqual([['Ana Ruiz', 1], ['Ken Ito', 1]])
    const at = Date.now()
    expect(await r.rt.removePerson(a.id, ken.person)).toBe(true)
    await until('ken is closed', () => k.closes.length > 0, 2500)
    expect(Date.now() - at).toBeLessThan(2500)
    // Their token opens nothing from the next second on, at any door; their pass says they were removed.
    await until('the cut edge passes', () => Date.now() - at > 1100)
    expect((await threads(r, a.id, kens)).status).toBe(403)
    expect((await post(r, `/g/${a.id}/comment`, { quote: 'x', text: 'x' }, bearer(kens))).status).toBe(403)
    const again = guestSocket(r, a.id, DOC, kens)
    await sleep(500)
    expect(again.client.provider.isSynced).toBe(false)
    const shut = await opened(r, a.id, a.secret, ken.pass)
    expect(shut.status).toBe(403)
    expect(shut.body).toEqual({ error: 'removed' })
    // Proving the same mailbox again, plus-address or not, lets nobody back in.
    expect(await r.rt.admit(a.id, proof(KEN), 'Ken Ito')).toEqual({ ok: false, why: 'rule' })
    expect(await r.rt.admit(a.id, proof('ken+2@acme.com'), 'Kenneth')).toEqual({ ok: false, why: 'rule' })
    // Ana noticed nothing: the same socket, the same token, still writing.
    expect(n.closes).toEqual([])
    n.client.document.getText('probe').insert(0, '[ana]')
    await until('the owner sees ana', () => owner.document.getText('probe').toString().includes('[ana]'))
    expect((await threads(r, a.id, anas)).status).toBe(200)
    // Allow again: the address is back on the list, and they prove once more. Nothing signed before lives again.
    expect(await r.rt.allowPerson(a.id, ken.person)).toBe(true)
    expect((await threads(r, a.id, kens)).status).toBe(403)
    expect((await opened(r, a.id, a.secret, ken.pass)).status).toBe(401)
    const back = await proved(r, a.id, KEN, '')
    expect(back.person).toBe(ken.person)
    const fresh = await opened(r, a.id, a.secret, back.pass)
    expect(fresh.status).toBe(200)
    expect((await threads(r, a.id, fresh.body.token!)).status).toBe(200)
  })

  it('a removed person’s sheet socket closes too, and a person’s token on a sheet opens under their own name', async () => {
    const r = await rig()
    r.convex.sheets.set('sheet1', { title: 'Budget', sector: 'life', ops: [] })
    const a = await make(r, 'view', named(KEN), { at: 'lifeos', table: 'sheets', id: 'sheet1' })
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const got = await opened(r, a.id, a.secret, ken.pass)
    expect(got.body).toMatchObject({ kind: 'sheet', me: ken.me, name: 'Ken Ito' })
    const s = sheetHello(r, `/g/ws/${a.id}`, got.body.token!)
    await until('the workbook arrives', () => s.messages.some((m) => m.t === 'state'))
    expect(seen.get(a.id)?.people).toEqual({ [ken.person]: 1 })
    await r.rt.removePerson(a.id, ken.person)
    expect(await s.closed).toBe(4403)
    await until('their count is given back', () => !seen.get(a.id)?.people?.[ken.person])
    expect(await sheetHello(r, `/g/ws/${a.id}`, got.body.token!).closed).toBe(4403)
  })

  it('Allow again is refused while the link is full, and takes the seat once one is free', async () => {
    const r = await rig()
    const a = await make(r, 'view', acme)
    const ken = await proved(r, a.id, 'ken@acme.com', 'Ken Ito')
    expect(await r.rt.removePerson(a.id, ken.person)).toBe(true)
    for (let i = 0; i < PEOPLE_MAX; i++) r.rt.store.addPerson(a.id, proof(`p${i}@acme.com`), personKey(`p${i}@acme.com`), `Person ${i}`)
    await expect(r.rt.allowPerson(a.id, ken.person)).rejects.toThrow(ALLOW_FULL)
    expect(r.rt.store.person(a.id, ken.person)!.removedAt).not.toBeNull()
    expect(r.rt.store.seats(a.id)).toBe(PEOPLE_MAX)
    expect(await r.rt.removePerson(a.id, r.rt.store.personByKey(a.id, 'p3@acme.com')!.id)).toBe(true)
    await r.rt.allowPerson(a.id, ken.person)
    expect(r.rt.store.person(a.id, ken.person)!.removedAt).toBeNull()
    expect(r.rt.store.seats(a.id)).toBe(PEOPLE_MAX)
  })

  it('Allow again is refused for a person the link’s rule, changed since, leaves out', async () => {
    const r = await rig()
    const a = await make(r, 'view', acme)
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    expect(await r.rt.removePerson(a.id, ken.person)).toBe(true)
    await r.rt.setAccess(a.id, { kind: 'domain', domains: ['purdue.edu'] })
    await expect(r.rt.allowPerson(a.id, ken.person)).rejects.toThrow(ALLOW_OUTSIDE)
    expect(r.rt.store.person(a.id, ken.person)!.removedAt).not.toBeNull()
  })

  it('a tightened rule ends only the people it leaves out; loosened to anyone, the link opens by its address again', async () => {
    const r = await rig()
    const a = await make(r, 'edit', acme)
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    const kens = (await opened(r, a.id, a.secret, ken.pass)).body.token!
    const anas = (await opened(r, a.id, a.secret, ana.pass)).body.token!
    const k = guestSocket(r, a.id, DOC, kens)
    const n = guestSocket(r, a.id, DOC, anas)
    await until('both synced', () => synced(k.client) && synced(n.client))
    expect(await r.rt.setAccess(a.id, named(ANA))).toBe(true)
    await until('ken is closed', () => k.closes.length > 0, 2500)
    expect((await opened(r, a.id, a.secret, ken.pass)).body).toMatchObject({ error: 'who', gate: { kind: 'emails' } })
    expect(n.closes).toEqual([])
    expect((await opened(r, a.id, a.secret, ana.pass)).status).toBe(200)
    // The rule fits Ken again: they come back by proving, under the same row.
    expect(await r.rt.setAccess(a.id, acme)).toBe(true)
    expect((await proved(r, a.id, KEN, '')).person).toBe(ken.person)
    // Anyone with the link: every person's token and pass is dead, and the address alone opens it as the one guest.
    expect(await r.rt.setAccess(a.id, { kind: 'anyone' })).toBe(true)
    await until('ana is closed', () => n.closes.length > 0, 2500)
    expect((await threads(r, a.id, anas)).status).toBe(403)
    const plain = await opened(r, a.id, a.secret, ana.pass)
    expect(plain.status).toBe(200)
    expect(plain.body).toMatchObject({ me: `guest:${a.id}`, name: 'The Acme team' })
    expect(claimsOf(plain.body.token!).principal).toBe(`guest:${a.id}`)
    // And back under a rule: the plain guest's token dies with the change.
    expect(await r.rt.setAccess(a.id, named(ANA))).toBe(true)
    expect((await threads(r, a.id, plain.body.token!)).status).toBe(403)
    expect((await opened(r, a.id, a.secret)).status).toBe(401)
    expect((await opened(r, a.id, a.secret, ana.pass)).status).toBe(401)
  })

  it('a token is read by its principal: no person under a plain link, no plain guest under a gated one, nobody the link does not hold', async () => {
    const r = await rig()
    const gatedLink = await make(r, 'edit', named(KEN))
    const plain = await make(r, 'edit', null, doc(OTHER))
    const ken = await proved(r, gatedLink.id, KEN, 'Ken Ito')
    // Tokens as only main could sign them, were main ever wrong: the service still reads each against the link.
    const forged = async (link: string, docId: string, principal: string) => (await r.signer.sign({ doc: docId, role: 'edit', principal, link } as never, 300)).token
    await sleep(1100)
    const tries: [string, string, string, string][] = [
      ['the plain guest under a gated link', gatedLink.id, DOC, `guest:${gatedLink.id}`],
      ['a person the link does not hold', gatedLink.id, DOC, `guest:${gatedLink.id}.nobody`],
      ['a person under a plain link', plain.id, OTHER, `guest:${plain.id}.${ken.person}`]
    ]
    // Another link's person, or the owner, under this link is no token at all: the signer makes none, and a verifier reads none.
    await expect(forged(gatedLink.id, DOC, `guest:${plain.id}.${ken.person}`)).rejects.toThrow('a guest’s token names their own link'.replace('’', "'"))
    await expect(forged(gatedLink.id, DOC, 'owner')).rejects.toThrow('only a guest')
    for (const [what, link, docId, principal] of tries) {
      const token = await forged(link, docId, principal)
      expect((await threads(r, link, token)).status, what).toBe(403)
      const socket = guestSocket(r, link, docId, token)
      await sleep(300)
      expect(socket.client.provider.isSynced, what).toBe(false)
    }
    // The person the link holds, and the plain link's one guest, are read as themselves.
    expect((await threads(r, gatedLink.id, await forged(gatedLink.id, DOC, ken.me))).status).toBe(200)
    expect((await threads(r, plain.id, await forged(plain.id, OTHER, `guest:${plain.id}`))).status).toBe(200)
  })

  it("a Purdue job's link holds a proof a week, and its rows name the job", async () => {
    const r = await rig()
    r.convex.docs.set(OTHER, { _id: OTHER, sector: 'purdue', seq: 0, title: OTHER, shared: false, markdown: '', plain: '' })
    const pu = await make(r, 'view', { kind: 'domain', domains: ['purdue.edu'] }, doc(OTHER))
    const life = await make(r, 'view', acme)
    const before = Date.now()
    const ana = await proved(r, pu.id, 'ana@purdue.edu', 'Ana')
    const ken = await proved(r, life.id, KEN, 'Ken')
    const ends = (linkId: string, pass: string, at: number) => r.rt.store.session(linkId, pass, at)
    expect(ends(pu.id, ana.pass, before + 7 * DAY - 60_000)).not.toBeNull()
    expect(ends(pu.id, ana.pass, Date.now() + 7 * DAY + 60_000)).toBeNull()
    expect(ends(life.id, ken.pass, Date.now() + 29 * DAY)).not.toBeNull()
    const rows = await r.rt.list()
    expect(rows.find((l) => l.id === pu.id)?.sector).toBe('purdue')
    expect(rows.find((l) => l.id === life.id)?.sector).toBe('life')
  })

  it("a Purdue job's thread hears what its link's rule lets out, and the tool says to use purdue.edu there", async () => {
    const r = await rig()
    r.convex.docs.set(OTHER, { _id: OTHER, sector: 'purdue', seq: 0, title: OTHER, shared: false, markdown: '', plain: '' })
    const tool = guestsTools.find((t) => t.name === 'guest_link')!
    expect((tool.input as unknown as { shape: { domain: { description?: string } } }).shape.domain.description).toContain('In a Purdue job, use purdue.edu unless he gives an address outside it.')
    const ctx = { ...r.ctx, sessionId: 't1', scope: { sector: 'purdue', workspaceId: null }, canvas: { paneOf: (id: string) => id } } as never
    const say = async (args: Record<string, unknown>) => ((await tool.run({ docId: OTHER, name: 'Purdue staff', role: 'view', days: 7, ...args }, ctx)).content as { text: string }[])[0]!.text
    expect(await say({ domain: 'purdue.edu' })).toContain("Purdue's data: anyone who can read a purdue.edu mailbox can open this. A mailed code is not Purdue's sign-in. Say so to him.")
    expect(await say({})).toContain("Purdue's data: this shares it outside Purdue. Say so to him.")
  })

  it("a job LifeOS cannot name at the proof gets the week, the shorter pass", async () => {
    const r = await rig()
    const pu = await make(r, 'view', acme)
    r.convex.docs.delete(DOC)
    const ken = await proved(r, pu.id, KEN, 'Ken')
    expect(r.rt.store.session(pu.id, ken.pass, Date.now() + 7 * DAY + 60_000)).toBeNull()
  })

  it("a proof waits on LifeOS for the link's job no more than a moment, and holds to the link as it is after the wait", async () => {
    const r = await rig()
    const a = await make(r, 'view', acme)
    const b = await make(r, 'view', acme)
    // LifeOS never answers: each proof goes on after the wait, with the week.
    ;(r.rt as unknown as { sectorOf: () => Promise<string | null> }).sectorOf = () => new Promise(() => {})
    const started = Date.now()
    const got = await r.rt.admit(a.id, proof(KEN), 'Ken Ito')
    expect(got.ok).toBe(true)
    expect(Date.now() - started).toBeLessThan(3_000)
    if (got.ok) expect(r.rt.store.session(a.id, got.pass, Date.now() + 7 * DAY + 60_000)).toBeNull()
    // A rule tightened while the proof waited holds: the person is not let in under the rule they no longer fit.
    const waiting = r.rt.admit(b.id, proof(ANA), 'Ana')
    r.rt.store.setAccess(b.id, { kind: 'emails', emails: [KEN] })
    expect(await waiting).toEqual({ ok: false, why: 'rule' })
    expect(r.rt.store.people(b.id)).toEqual([])
    // A new address meanwhile holds: everyone proves again at it, so this proof makes no person and no pass.
    const c = await make(r, 'view', acme)
    const rekeyed = r.rt.admit(c.id, proof(ANA), 'Ana')
    expect(await r.rt.rekey(c.id)).not.toBeNull()
    expect(await rekeyed).toEqual({ ok: false, why: 'gone' })
    expect(r.rt.store.people(c.id)).toEqual([])
    // As does a revoke.
    const d = await make(r, 'view', acme)
    const revoked = r.rt.admit(d.id, proof(ANA), 'Ana')
    await r.rt.revoke(d.id)
    expect(await revoked).toEqual({ ok: false, why: 'gone' })
    expect(r.rt.store.people(d.id)).toEqual([])
  })

  it("a link's row carries its item's job from one read shared by every list, kept when a read fails or is slow", async () => {
    const r = await rig()
    const a = await make(r, 'view', acme)
    let calls = 0
    let answer: () => Promise<string | null> = async () => 'purdue'
    ;(r.rt as unknown as { sectorOf: () => Promise<string | null> }).sectorOf = () => (calls++, answer())
    const sectorOfRow = async () => (await r.rt.list()).find((l) => l.id === a.id)?.sector
    expect(await sectorOfRow()).toBe('purdue')
    expect(await sectorOfRow()).toBe('purdue')
    expect(calls).toBe(1)
    const expire = () => ((r.rt as unknown as { sectorAt: Map<string, { until: number }> }).sectorAt.forEach((e) => (e.until = 0)))
    // A failed read keeps the job last read, and is not tried again for a minute.
    expire()
    answer = async () => Promise.reject(new Error('LifeOS is down'))
    expect(await sectorOfRow()).toBe('purdue')
    expect(await sectorOfRow()).toBe('purdue')
    expect(calls).toBe(2)
    // A slow read: lists at once wait on one read, a moment at most, and are answered with the job last read.
    expire()
    let land: (sector: string | null) => void = () => {}
    answer = () => new Promise((resolve) => (land = resolve))
    const started = Date.now()
    expect(await Promise.all([sectorOfRow(), sectorOfRow(), sectorOfRow()])).toEqual(['purdue', 'purdue', 'purdue'])
    expect(Date.now() - started).toBeLessThan(3_000)
    expect(calls).toBe(3)
    // Once it lands, the next list has it; LifeOS's own answer of no job takes the job away, and an open sheet hears it.
    const pushes: unknown[] = []
    ;(r.rt as unknown as { ctx: { push: (p: unknown) => void } }).ctx.push = (p) => void pushes.push(p)
    land(null)
    await sleep(0)
    expect(pushes).toEqual([{ push: 'work.guests' }])
    expect(await sectorOfRow()).toBeUndefined()
    expect(calls).toBe(3)
    // A read that never answers is asked again after a minute, and its late answer changes nothing.
    expire()
    let stuck: (sector: string | null) => void = () => {}
    answer = () => new Promise((resolve) => (stuck = resolve))
    expect(await sectorOfRow()).toBeUndefined()
    const late = stuck
    ;(r.rt as unknown as { sectorAt: Map<string, { readSince?: number }> }).sectorAt.forEach((e) => (e.readSince = Date.now() - 61_000))
    answer = async () => 'purdue'
    expect(await sectorOfRow()).toBe('purdue')
    expect(calls).toBe(5)
    late(null)
    await sleep(0)
    expect(await sectorOfRow()).toBe('purdue')
    expect(pushes).toEqual([{ push: 'work.guests' }, { push: 'work.guests' }])
  })

  it('a link with no rule takes no pass and makes no person', async () => {
    const r = await rig()
    const a = await make(r, 'edit', null)
    const got = await opened(r, a.id, a.secret, 'p'.repeat(43))
    expect(got.status).toBe(200)
    expect(got.body).toMatchObject({ me: `guest:${a.id}`, name: 'The Acme team' })
    expect(r.asks).toEqual([])
    expect(await r.rt.admit(a.id, proof(KEN), 'Ken Ito')).toEqual({ ok: false, why: 'gone' })
    const row = ((await handle(r, 'work.guests.list', {})).result as GuestLinkRow[])[0]!
    expect(row).not.toHaveProperty('access')
    expect(row).not.toHaveProperty('people')
    expect(row).not.toHaveProperty('peopleCount')
  })

  it('a rule needs a way of proving ready on this computer, and one that cannot stand is refused in words', async () => {
    const r = await rig()
    r.rt.ways = async () => []
    await expect(make(r, 'view', named(KEN))).rejects.toThrow(GATE_WORDS.noWay)
    const a = await make(r, 'view', null)
    await expect(r.rt.setAccess(a.id, acme)).rejects.toThrow(GATE_WORDS.noWay)
    r.rt.ways = async () => ['code']
    await expect(r.rt.setAccess(a.id, { kind: 'domain', domains: ['gmail.com'] })).rejects.toThrow('A domain rule needs an organisation’s domain.')
    await expect(r.rt.setAccess(a.id, named('ken at acme'))).rejects.toThrow('ken at acme is not an email address.')
    await expect(r.rt.setAccess(a.id, named())).rejects.toThrow('Name at least one email.')
    expect(r.rt.store.get(a.id)!.access).toBeNull()
    expect(r.rt.store.listed().length).toBe(1)
  })
})

describe('budgets by person', () => {
  const raw = (r: Rig, id: string, headers: Record<string, string> = {}) => {
    const ws = new WsSocket(`ws://127.0.0.1:${r.service.port}/g/ws/${id}`, { headers })
    open.sockets.push(ws)
    ws.on('error', () => {})
    return ws
  }
  /** How the service took a socket: 101 for one let in, else the status it refused with. */
  const taken = (ws: WsSocket) =>
    new Promise<number>((res) => {
      ws.on('open', () => res(101))
      ws.on('unexpected-response', (q, got) => (res(got.statusCode ?? 0), q.destroy()))
    })
  const closed = (ws: WsSocket) => new Promise<number>((res) => ws.on('close', (code) => res(code)))
  const from = (ip: string) => ({ 'cf-connecting-ip': ip })

  it('a person holds four sockets; the fifth waits, and another person on the link is untouched', async () => {
    const r = await rig()
    r.convex.sheets.set('sheet1', { title: 'Budget', sector: 'life', ops: [] })
    const a = await make(r, 'view', named(KEN, ANA), { at: 'lifeos', table: 'sheets', id: 'sheet1' })
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    const kens = (await opened(r, a.id, a.secret, ken.pass)).body.token!
    const anas = (await opened(r, a.id, a.secret, ana.pass)).body.token!
    const held = Array.from({ length: GATED.personSockets }, () => sheetHello(r, `/g/ws/${a.id}`, kens))
    await until('four are in', () => held.every((s) => s.messages.some((m) => m.t === 'state')))
    expect(await sheetHello(r, `/g/ws/${a.id}`, kens).closed).toBe(1013)
    const theirs = sheetHello(r, `/g/ws/${a.id}`, anas)
    await until('ana is in', () => theirs.messages.some((m) => m.t === 'state'))
    // One leaves: the next of Ken's is let in.
    held[0]!.ws.close()
    await until('one left', () => seen.get(a.id)?.people?.[ken.person] === GATED.personSockets - 1)
    const next = sheetHello(r, `/g/ws/${a.id}`, kens)
    await until('the next is in', () => next.messages.some((m) => m.t === 'state'))
  })

  it('sockets that show no token wait apart from the people: few a caller, few a link, and not for long', async () => {
    const r = await rig()
    r.convex.sheets.set('sheet1', { title: 'Budget', sector: 'life', ops: [] })
    const a = await make(r, 'view', named(KEN), { at: 'lifeos', table: 'sheets', id: 'sheet1' })
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const kens = (await opened(r, a.id, a.secret, ken.pass)).body.token!
    expect(GATED).toEqual({ personSockets: 4, sockets: 60, ceiling: 4, waiting: 32, callerWaiting: 4, waitMs: 10_000, waitBytes: 64 * 1024 })
    GATED.waitMs = 400
    GATED.waiting = 6
    // Whoever knows the link's id may open a socket and say nothing. One caller holds four such, and no fifth.
    const silent = Array.from({ length: GATED.callerWaiting }, () => raw(r, a.id))
    expect(await Promise.all(silent.map(taken))).toEqual([101, 101, 101, 101])
    expect(await taken(raw(r, a.id))).toBe(429)
    expect(seen.get(a.id)).toMatchObject({ open: 4, waiting: 4 })
    // They hold none of the people's places: Ken, from elsewhere, is let in and counted as himself.
    const his = sheetHello(r, `/g/ws/${a.id}`, kens, from('203.0.113.9'))
    await until('ken is in', () => his.messages.some((m) => m.t === 'state'))
    expect(seen.get(a.id)).toMatchObject({ open: 5, waiting: 4, people: { [ken.person]: 1 } })
    // Over every caller the link lets few wait: the seventh silent socket is refused wherever it comes from.
    expect(await Promise.all([raw(r, a.id, from('203.0.113.10')), raw(r, a.id, from('203.0.113.11'))].map(taken))).toEqual([101, 101])
    expect(await taken(raw(r, a.id, from('203.0.113.12')))).toBe(429)
    // A socket that never shows a token is let go; Ken's stands, and the places are free again.
    await until('the silent ones are let go', () => seen.get(a.id)?.open === 1, 3000)
    expect(seen.get(a.id)).toEqual(expect.objectContaining({ open: 1, people: { [ken.person]: 1 } }))
    expect(seen.get(a.id)).not.toHaveProperty('waiting')
    expect(WAITING.size).toBe(0)
    expect(his.ws.readyState).toBe(his.ws.OPEN)
    expect(await taken(raw(r, a.id))).toBe(101)
  })

  it('a plain link keeps its eight sockets, and none of them waits', async () => {
    const r = await rig()
    const a = await make(r, 'edit', null)
    const all = Array.from({ length: BUDGET.sockets }, () => raw(r, a.id))
    expect(await Promise.all(all.map(taken))).toEqual(Array.from({ length: BUDGET.sockets }, () => 101))
    expect(await taken(raw(r, a.id))).toBe(429)
    expect(seen.get(a.id)).toMatchObject({ open: BUDGET.sockets })
    expect(seen.get(a.id)).not.toHaveProperty('waiting')
    expect(WAITING.size).toBe(0)
  })

  it('bytes sent before a token close their own socket and spend nothing of the people’s', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const junk = raw(r, a.id)
    expect(await taken(junk)).toBe(101)
    const gone = closed(junk)
    junk.send(Buffer.alloc(GATED.waitBytes + 1))
    expect(await gone).toBe(4429)
    // Nothing of the link's ceiling, nor of any person's bucket, was spent: Ken's page opens and syncs.
    expect(LINK_BYTES.of(a.id).held()).toBe(0)
    expect(DOC_BYTES.of(ken.me).held()).toBe(0)
    const kens = guestSocket(r, a.id, DOC, (await opened(r, a.id, a.secret, ken.pass)).body.token!)
    await until('ken is synced', () => synced(kens.client))
  })

  it('another person let in closes nobody’s socket, on a link that took a rule after it was made', async () => {
    const r = await rig()
    const a = await make(r, 'edit', null)
    // The rule put on kills the link's old tokens (`keyedAt`); a socket that came in since is not asked its token's age again.
    await r.rt.setAccess(a.id, named(KEN, ANA))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const kens = guestSocket(r, a.id, DOC, (await opened(r, a.id, a.secret, ken.pass)).body.token!)
    await until('ken is synced', () => synced(kens.client))
    const pushes = r.sent.length
    await proved(r, a.id, ANA, 'Ana Ruiz')
    expect(r.sent.length).toBeGreaterThan(pushes)
    await sleep(300)
    expect(kens.closes).toEqual([])
    expect(synced(kens.client)).toBe(true)
  })

  it('comments are counted a person: one who writes twenty in a minute waits, the other does not', async () => {
    const r = await rig()
    await r.service.collab.writeMarkdown(DOC, 'owner', 'Check-in opens at the north doors')
    const a = await make(r, 'comment', named(KEN, ANA))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    const kens = (await opened(r, a.id, a.secret, ken.pass)).body.token!
    const anas = (await opened(r, a.id, a.secret, ana.pass)).body.token!
    const first = await post(r, `/g/${a.id}/comment`, { quote: 'north doors', text: 'One' }, bearer(kens))
    expect(first.status).toBe(200)
    const threadId = r.convex.threads.at(-1)!.threadId
    for (let i = 1; i < 20; i++) expect((await post(r, `/g/${a.id}/comment`, { threadId, text: `Reply ${i}` }, bearer(kens))).status).toBe(200)
    expect((await post(r, `/g/${a.id}/comment`, { threadId, text: 'Too many' }, bearer(kens))).status).toBe(429)
    expect((await post(r, `/g/${a.id}/comment`, { threadId, text: 'Mine' }, bearer(anas))).status).toBe(200)
  })
})

describe('the press that covers a link', () => {
  const many = (n: number) => named(...Array.from({ length: n }, (_, i) => `guest${i}@acme.com`))

  it('a thread’s link names twenty addresses at most, and his card says who it opens for', async () => {
    const r = await rig()
    const ask = { source: doc(), title: 'Run of show', name: 'The Acme team', role: 'view' as const, expiresAt: inDays(30) }
    await expect(r.rt.create({ ...ask, bySession: 't1', access: many(THREAD_EMAILS_MAX + 1) })).rejects.toThrow(`A link names ${THREAD_EMAILS_MAX} addresses at most.`)
    expect(r.rt.store.listed()).toEqual([])
    // His own link names fifty.
    await r.rt.create({ ...ask, bySession: null, access: many(THREAD_EMAILS_MAX + 1) })
    const made = await r.rt.create({ ...ask, bySession: 't1', access: many(THREAD_EMAILS_MAX) })
    expect(r.rt.store.get(made.link.id)!.access).toEqual(many(THREAD_EMAILS_MAX))
    // The card he presses names the rule; a link for anyone reads as it always did.
    const words = (access?: GuestAccess) => guestLinkKind.words(GuestLinkActSchema.parse({ ...ask, ...(access ? { access } : {}) })).summary
    expect(words(named(KEN))).toBe(`Make a guest link for The Acme team: Run of show, opens for ${KEN}`)
    expect(words(acme)).toBe('Make a guest link for The Acme team: Run of show, opens for anyone at acme.com')
    expect(words(many(3))).toBe('Make a guest link for The Acme team: Run of show, opens for 3 people')
    expect(words()).toBe('Make a guest link for The Acme team: Run of show')
    expect(words({ kind: 'anyone' })).toBe('Make a guest link for The Acme team: Run of show')
  })

  it('his own Create and his own rule cover a gated link; a thread’s link and a link for anyone are not covered', async () => {
    const r = await rig()
    const covered = (id: string) => r.rt.store.get(id)!.coveredAt
    const his = await make(r, 'view', named(KEN))
    expect(covered(his.id)).toEqual(expect.any(Number))
    const threads = await r.rt.create({ source: doc(OTHER), title: 'Run of show', name: 'The Acme team', role: 'view', expiresAt: inDays(30), bySession: 't1', access: named(KEN) })
    expect(covered(threads.link.id)).toBeNull()
    const plain = await make(r, 'view', null)
    expect(covered(plain.id)).toBeNull()
    // "Anyone" set on a link for anyone covers nothing: there is no code to mail.
    await r.rt.setAccess(plain.id, null)
    await r.rt.setAccess(plain.id, { kind: 'anyone' })
    expect(covered(plain.id)).toBeNull()
    await r.rt.setAccess(plain.id, acme)
    const at = covered(plain.id)
    expect(at).toEqual(expect.any(Number))
    // The first press stands.
    await r.rt.setAccess(plain.id, named(KEN))
    expect(covered(plain.id)).toBe(at)
  })
})

describe('the mailed code', () => {
  const EVE = 'eve@evil.example'
  const H1 = 'a'.repeat(22)
  const H2 = 'b'.repeat(22)
  /** LifeOS's part, mailing nobody: what was handed over to be mailed. */
  function mailed(r: Rig) {
    const mails: { to: string; code: string; sector: string }[] = []
    r.rt.mailer = { ready: async () => ({ ready: true }), send: async (o) => (mails.push({ to: o.to, code: o.code, sector: o.sector }), { mail: `m${mails.length}` }), state: async () => 'sent' }
    return mails
  }
  const said = async (res: Response) => ({ status: res.status, body: JSON.parse(await res.text()) as Record<string, unknown> })
  const ask = async (r: Rig, a: { id: string; secret: string }, email: string, o: { name?: string; handle?: string; website?: string; from?: string } = {}) =>
    said(await post(r, `/g/${a.id}/who/code`, { secret: a.secret, email, name: o.name ?? 'Ken Ito', handle: o.handle ?? H1, website: o.website ?? '' }, o.from ? { 'CF-Connecting-IP': o.from } : {}))
  const check = async (r: Rig, a: { id: string; secret: string }, email: string, code: string, o: { name?: string; handle?: string; from?: string } = {}) =>
    said(await post(r, `/g/${a.id}/who/code/check`, { secret: a.secret, email, code, handle: o.handle ?? H1, ...(o.name ? { name: o.name } : {}) }, o.from ? { 'CF-Connecting-IP': o.from } : {}))
  const state = async (r: Rig, a: { id: string; secret: string }, handle = H1) => said(await post(r, `/g/${a.id}/who/code/state`, { secret: a.secret, handle }))

  it('a code mailed to an address opens the gate for that person', async () => {
    const r = await rig()
    const mails = mailed(r)
    // The way in is the real one here: LifeOS says the job's account can send.
    r.rt.ways = async (source) => ('sector' in (await r.rt.codeReady(source)) ? ['code'] : [])
    const a = await make(r, 'edit', acme)
    // While it says the job has no account that can, no link takes a rule.
    const ready = r.rt.mailer.ready
    r.rt.mailer.ready = async () => ({ ready: false, why: 'account' })
    await expect(make(r, 'edit', acme, doc(OTHER))).rejects.toThrow(GATE_WORDS.noWay)
    r.rt.mailer.ready = ready
    expect((await opened(r, a.id, a.secret)).body).toMatchObject({ error: 'who', ways: ['code'] })
    expect(await ask(r, a, KEN)).toEqual({ status: 200, body: { state: 'sent' } })
    expect(mails).toEqual([{ to: KEN, code: expect.stringMatching(/^\d{6}$/), sector: 'life' }])
    expect(await state(r, a)).toEqual({ status: 200, body: { code: 'live', mail: 'sent' } })
    // A wrong code is no pass; the right one is, and the pass opens the link under the person's name.
    const wrong = mails[0]!.code === '000000' ? '000001' : '000000'
    expect(await check(r, a, KEN, wrong)).toEqual({ status: 200, body: { state: 'wrong', left: CODE_TRIES - 1 } })
    expect((await opened(r, a.id, a.secret, wrong)).status).toBe(401)
    const got = await check(r, a, KEN, mails[0]!.code)
    expect(got.body).toEqual({ state: 'ok', pass: expect.any(String) })
    const ken = r.rt.store.personByKey(a.id, personKey(KEN))!
    expect(ken).toMatchObject({ email: KEN, name: 'Ken Ito', via: 'code' })
    const page = await opened(r, a.id, a.secret, got.body.pass as string)
    expect(page.status).toBe(200)
    expect(claimsOf(page.body.token!).principal).toBe(guestPrincipal(a.id, ken.id))
    // Used once.
    expect(await check(r, a, KEN, mails[0]!.code)).toEqual({ status: 200, body: { state: 'expired' } })
    expect(await state(r, a)).toEqual({ status: 200, body: { code: 'none' } })
    // An address the rule leaves out is told which to use, and mailed nothing.
    expect(await ask(r, a, EVE, { handle: H2 })).toEqual({ status: 200, body: { state: 'domain' } })
    expect(mails.length).toBe(1)
  })

  it('a named rule answers every address alike', async () => {
    const r = await rig()
    const mails = mailed(r)
    const a = await make(r, 'edit', named(KEN, ANA))
    // Ken is named, Eve is not: every answer the page can get is the same for both, byte for byte.
    const ken = await ask(r, a, KEN, { handle: H1 })
    const eve = await ask(r, a, EVE, { handle: H2, name: 'Eve' })
    expect(ken).toEqual({ status: 200, body: { state: 'sent' } })
    expect(eve).toEqual(ken)
    expect(await state(r, a, H2)).toEqual(await state(r, a, H1))
    expect(await state(r, a, H1)).toEqual({ status: 200, body: { code: 'live' } })
    expect(await check(r, a, EVE, '000000', { handle: H2 })).toEqual(await check(r, a, KEN, mails[0]!.code === '000000' ? '000001' : '000000', { handle: H1 }))
    // Asked again and again, both meet the same cap at the same ask.
    const again = async (email: string, handle: string, from: string) => {
      const out: unknown[] = []
      for (let i = 0; i < 4; i++) out.push(await ask(r, a, email, { handle, from }))
      return out
    }
    expect(await again(EVE, H2, '203.0.113.1')).toEqual(await again(KEN, H1, '203.0.113.2'))
    // Only the named address was ever mailed, and Eve's row opens for no digits, Ken's own code included.
    await sleep(20)
    expect(new Set(mails.map((m) => m.to))).toEqual(new Set([KEN]))
    expect((await check(r, a, EVE, mails.at(-1)!.code, { handle: H2, from: '203.0.113.1' })).body.state).toBe('wrong')
    expect(r.rt.store.people(a.id)).toEqual([])
    // The gate itself names no address.
    expect((await opened(r, a.id, a.secret)).text).not.toContain('acme.com')
  })

  it('a thread’s link mails no code until its address is sent', async () => {
    // Addresses are kept here, as on a host with its vault: a send fills a chip from the kept one.
    setAddressKey(memoryAddressKey())
    const r = await rig()
    const mails = mailed(r)
    const made = await r.rt.create({ source: doc(), title: 'Run of show', name: 'The Acme team', role: 'view', expiresAt: inDays(30), bySession: 't1', access: named(KEN) })
    const a = { id: made.link.id, secret: new URL(made.url).hash.replace('#k=', '') }
    // The link stands and shows its gate, but someone who got its address some other way starts no mail with it.
    expect((await opened(r, a.id, a.secret)).status).toBe(401)
    expect(await ask(r, a, KEN)).toEqual({ status: 200, body: { state: 'unavailable' } })
    expect(await ask(r, a, EVE, { handle: H2 })).toEqual({ status: 200, body: { state: 'unavailable' } })
    expect(mails).toEqual([])
    // A thread cannot cover it: it reads no address, and its list covers nothing.
    await expect(handle(r, 'work.guests.address', { linkId: a.id }, THREAD)).rejects.toThrow('Only the owner')
    await handle(r, 'work.guests.list', {}, THREAD)
    expect(r.rt.store.get(a.id)!.coveredAt).toBeNull()
    // His Send of a mail that holds the link's chip does.
    chipAddresses(r.ctx, [a.id])
    expect(r.rt.store.get(a.id)!.coveredAt).toEqual(expect.any(Number))
    expect(await ask(r, a, KEN)).toEqual({ status: 200, body: { state: 'sent' } })
    await sleep(20)
    expect(mails.map((m) => m.to)).toEqual([KEN])
    // So does Copy address in his own window, and only there; a link for anyone is stamped by neither.
    const other = await r.rt.create({ source: doc(OTHER), title: 'Run of show', name: 'The Acme team', role: 'view', expiresAt: inDays(30), bySession: 't1', access: acme })
    const paired = { kind: 'remote', caps: ['read', 'operate', 'approve'], audience: 'ui', keyId: 'k1' } as never
    await handle(r, 'work.guests.address', { linkId: other.link.id }, paired).catch(() => {})
    expect(r.rt.store.get(other.link.id)!.coveredAt).toBeNull()
    expect((await handle(r, 'work.guests.address', { linkId: other.link.id })).result).toEqual({ url: other.url })
    expect(r.rt.store.get(other.link.id)!.coveredAt).toEqual(expect.any(Number))
    const plain = await r.rt.create({ source: doc(), title: 'Run of show', name: 'Someone else', role: 'view', expiresAt: inDays(30), bySession: 't1', access: null })
    expect((await handle(r, 'work.guests.address', { linkId: plain.link.id })).result).toEqual({ url: plain.url })
    chipAddresses(r.ctx, [plain.link.id])
    expect(r.rt.store.get(plain.link.id)!.coveredAt).toBeNull()
  })

  it('the code routes ask main for nothing a caller has no right to, and hold a caller to its limits', async () => {
    const r = await rig()
    const mails = mailed(r)
    const a = await make(r, 'edit', acme)
    const b = await make(r, 'edit', null, doc(OTHER))
    const paths = ['/who/code', '/who/code/check', '/who/code/state']
    const body = { email: KEN, name: 'Ken Ito', handle: H1, code: '123456', website: '' }
    // A wrong secret, a link with no rule and no link at all: the one answer of every guest call, and main hears nothing.
    for (const [id, secret] of [[a.id, 'x'.repeat(43)], [a.id, b.secret], [b.id, b.secret], ['nosuchlink', a.secret]] as const) {
      for (const path of paths) expect(await said(await post(r, `/g/${id}${path}`, { ...body, secret })), `${id}${path}`).toEqual({ status: 403, body: { error: 'gone' } })
    }
    expect(r.asks).toEqual([])
    LIMITS.failures.clear()
    // Read with GET, or posted from a page of another origin: refused before the body is read.
    for (const path of paths) {
      expect((await fetch(`${r.base}/g/${a.id}${path}`)).status).toBe(405)
      expect((await post(r, `/g/${a.id}${path}`, { ...body, secret: a.secret }, { Origin: 'https://evil.example' })).status).toBe(403)
    }
    // What is not the shape of an ask never reaches main.
    for (const [path, bad] of [
      ['/who/code', { handle: 'short' }],
      ['/who/code', { handle: undefined }],
      ['/who/code', { email: 'x'.repeat(255) }],
      ['/who/code', { name: 'x'.repeat(201) }],
      ['/who/code', { email: 7 }],
      ['/who/code/check', { code: '12345' }],
      ['/who/code/check', { code: 'abcdef' }],
      ['/who/code/check', { code: '1234567' }],
      ['/who/code/check', { name: 'x'.repeat(201) }],
      ['/who/code/state', { handle: 'a b' }]
    ] as const) {
      expect((await post(r, `/g/${a.id}${path}`, { ...body, secret: a.secret, ...bad })).status, `${path} ${JSON.stringify(bad).slice(0, 30)}`).toBe(400)
    }
    expect(r.asks).toEqual([])
    LIMITS.codes.clear()
    // The field no person fills: answered as a person would be, and nothing is asked or mailed.
    expect(await ask(r, a, KEN, { website: 'https://spam.example', from: '203.0.113.5' })).toEqual({ status: 200, body: { state: 'sent' } })
    expect(r.asks).toEqual([])
    expect(mails).toEqual([])
    // Six asks in ten minutes from one caller, whatever the addresses; the honeypot's ask was one of them.
    for (let i = 0; i < 5; i++) expect((await ask(r, a, `p${i}@acme.com`, { handle: `${i}`.repeat(22), from: '203.0.113.5' })).status, `ask ${i}`).toBe(200)
    expect(await ask(r, a, 'p9@acme.com', { from: '203.0.113.5' })).toEqual({ status: 429, body: { error: 'Too many codes asked for from here. Try again in a few minutes.' } })
    expect(mails.length).toBe(5)
    expect((await ask(r, a, KEN, { from: '203.0.113.6' })).status).toBe(200)
    // Wrong codes count against the caller as wrong secrets do: past ten, it waits, whatever it types next.
    const from = '203.0.113.7'
    for (let i = 0; i < 2; i++) {
      for (let n = 0; n < CODE_TRIES; n++) expect((await check(r, a, `p${i}@acme.com`, '000000', { handle: `${i}`.repeat(22), from })).body.state).toBe('wrong')
    }
    expect((await check(r, a, 'p2@acme.com', mails[2]!.code, { handle: '2'.repeat(22), from })).status).toBe(429)
    expect((await opened(r, a.id, a.secret, undefined, { 'CF-Connecting-IP': from })).status).toBe(429)
    // The same right code from a caller that guessed nothing is taken.
    expect((await check(r, a, 'p2@acme.com', mails[2]!.code, { handle: '2'.repeat(22), from: '203.0.113.8' })).body.state).toBe('ok')
  })

  it('main out of reach leaves the gate shut and counts nothing', async () => {
    const r = await rig()
    mailed(r)
    const a = await make(r, 'edit', acme)
    const answer = r.rt.answerAsk.bind(r.rt)
    r.rt.answerAsk = async () => {
      throw new Error('the supervisor is restarting')
    }
    // An ask or a check main did not answer may have been done: the page is not told to ask again by itself.
    const late = { status: 504, body: { error: 'This page cannot be reached right now.' } }
    for (const [path, want] of [['/who/code', late], ['/who/code/check', late], ['/who/code/state', { status: 503, body: { error: 'starting' } }]] as const) {
      expect(await said(await post(r, `/g/${a.id}${path}`, { secret: a.secret, email: KEN, name: 'Ken', handle: H1, code: '123456', website: '' })), path).toEqual(want)
    }
    expect(LIMITS.failures.over('127.0.0.1')).toBe(false)
    r.rt.answerAsk = answer
    expect((await ask(r, a, KEN)).body).toEqual({ state: 'sent' })
  })
})

describe('who is under a link', () => {
  it('in comments, a guest is named only to people of the same gated link, and a plain visitor reads no name', () => {
    const people = { pa: { name: 'Ana Ruiz' } }
    const gated = [{ thread: { _id: 't', resolved: false, at: 1, editedAt: 1 }, comments: [{ _id: 'c1', author: 'guest:L.pa', body: '[]', at: 1, editedAt: 1 }, { _id: 'c2', author: 'guest:M.pa', body: '[]', at: 2, editedAt: 2 }, { _id: 'c3', author: 'guest:L.gone', body: '[]', at: 3, editedAt: 3 }, { _id: 'c4', author: 'guest:L', body: '[]', at: 4, editedAt: 4 }] }]
    const named = guestThreads(gated, 'guest:L.pb', 'Landon Hale', people)
    expect(named.rows[0]!.comments.map((c) => named.names[c.authorMemberId])).toEqual(['Ana Ruiz', 'A guest', 'A guest', 'A guest'])
    expect(JSON.stringify(named)).not.toContain('@')
    // A link loosened to anyone: its plain visitor reads none of the names its people gave while it had a rule.
    const plain = guestThreads(gated, 'guest:L', 'Landon Hale', people)
    expect(plain.rows[0]!.comments.slice(0, 3).map((c) => plain.names[c.authorMemberId])).toEqual(['A guest', 'A guest', 'A guest'])
  })

  it('a repeated Create from a key that may not read people hands back the rule and the count alone', async () => {
    const r = await rig()
    const phone = { kind: 'remote', caps: ['read', 'operate', 'approve'], audience: 'ui', keyId: 'k4' } as never
    const params = { source: doc(), title: 'Run of show', name: 'The Acme team', role: 'view', expiresAt: inDays(30), access: acme, attempt: 'press-people-1' }
    const first = (await handle(r, 'work.guests.create', params, phone)).result as { link: GuestLinkRow; url: string }
    await proved(r, first.link.id, KEN, 'Ken Ito')
    const again = (await handle(r, 'work.guests.create', params, phone)).result as { link: GuestLinkRow; again: true }
    expect(again).toMatchObject({ again: true, link: { id: first.link.id, access: acme, peopleCount: 1 } })
    expect(again.link).not.toHaveProperty('people')
    expect(JSON.stringify(again)).not.toContain('Ken Ito')
    expect(JSON.stringify(again)).not.toContain(KEN)
  })

  it('who is refused to a thread and to the service’s routes', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN, ANA))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const source = doc()
    // His own window reads who a principal is: the email with the name.
    expect((await handle(r, 'work.guests.who', { source })).result).toEqual({ [ken.me]: { email: KEN, name: 'Ken Ito' } })
    expect(GUESTS_CAPS['work.guests.who']).toBe('admin')
    // A host that does not serve the item sends the window to the one that does, as `forItem` does, and names nobody.
    const { ServedElsewhere } = await import('../service/ctx')
    const signs = r.ctx.service.token
    r.ctx.service.token = async () => {
      throw new ServedElsewhere('env_box2')
    }
    await expect(handle(r, 'work.guests.who', { source })).rejects.toThrow('served elsewhere: env_box2')
    await expect(handle(r, 'work.guests.forItem', { source })).rejects.toThrow('served elsewhere: env_box2')
    // A caller that may not ask is refused before the host says where the item is served.
    await expect(handle(r, 'work.guests.who', { source }, { kind: 'remote', caps: ['admin'], audience: 'mcp' } as never)).rejects.toThrow('Only the owner reads who is under a guest link.')
    r.ctx.service.token = signs
    // A thread does not, and neither does a key that speaks for a model, whatever it may do besides.
    await expect(handle(r, 'work.guests.who', { source }, THREAD)).rejects.toThrow('Only the owner')
    await expect(handle(r, 'work.guests.who', { source }, { kind: 'remote', caps: ['admin'], audience: 'mcp' } as never)).rejects.toThrow('Only the owner reads who is under a guest link.')
    // What a thread may read of a link is its rule and a count: never a person, never a proven address.
    const listed = (await handle(r, 'work.guests.list', {}, THREAD)).result as GuestLinkRow[]
    expect(listed[0]).toMatchObject({ id: a.id, access: named(KEN, ANA), peopleCount: 1 })
    expect(listed[0]).not.toHaveProperty('people')
    // Nor the item's job: a thread knows its own.
    expect(listed[0]).not.toHaveProperty('sector')
    expect(((await handle(r, 'work.guests.forItem', { source }, THREAD)).result as GuestLinkRow[])[0]).not.toHaveProperty('people')
    const tool = guestsTools.find((t) => t.name === 'guest_link_list')!
    const said = await tool.run({}, { ...r.ctx, sessionId: 't1', scope: { sector: 'life', workspaceId: null }, canvas: { paneOf: (id: string) => id } } as never)
    const line = (said.content as { text: string }[])[0]!.text
    expect(line).toContain('opens for 2 people (1 proved)')
    expect(line).not.toContain('Ken Ito')
    // His own list carries them, and so does a paired window of his that may manage his links.
    const mine = (await handle(r, 'work.guests.list', {})).result as GuestLinkRow[]
    expect(mine[0]!.sector).toBe('life')
    expect(mine[0]!.people).toMatchObject([{ id: ken.person, email: KEN, name: 'Ken Ito', via: 'code', open: 0, removedAt: null }])
    const paired = { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'ui', keyId: 'k1' } as never
    expect(((await handle(r, 'work.guests.list', {}, paired)).result as GuestLinkRow[])[0]!.people).toHaveLength(1)
    // A key that speaks for a model, and one that may only read, get the rule and the count `who` would refuse them more of.
    for (const by of [{ kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'mcp', keyId: 'k2' }, { kind: 'remote', caps: ['read'], audience: 'ui', keyId: 'k3' }] as never[]) {
      for (const [method, params] of [['work.guests.list', {}], ['work.guests.forItem', { source }]] as const) {
        const got = (await handle(r, method, params, by)).result as GuestLinkRow[]
        expect(got[0], method).toMatchObject({ id: a.id, access: named(KEN, ANA), peopleCount: 1 })
        expect(got[0], method).not.toHaveProperty('people')
        expect(JSON.stringify(got), method).not.toContain('Ken Ito')
      }
    }
    // The service: no route of its public list answers who, and none it has names an address.
    const token = (await opened(r, a.id, a.secret, ken.pass)).body.token!
    for (const path of [`/g/${a.id}/who`, `/g/${a.id}/people`, '/internal/guests/seen', '/w/guests/who']) {
      for (const method of ['GET', 'POST']) {
        const res = await fetch(`${r.base}${path}`, { method, headers: { ...bearer(token), 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify({ secret: a.secret, source }) } : {}) })
        expect(res.status, `${method} ${path}`).toBeGreaterThanOrEqual(400)
        expect(await res.text()).not.toContain(KEN)
      }
    }
    expect(PUBLIC_ROUTES.map((x) => x.match.source).some((s) => s.includes('internal'))).toBe(false)
    // What main tells the service of a link's people is an id and a name. No address ever crosses to that process.
    expect(r.sent.at(-1)!.find((l) => l.linkId === a.id)!.guest!.people).toEqual({ [ken.person]: { name: 'Ken Ito' } })
    const crossed = JSON.stringify(r.sent)
    for (const email of [KEN, ANA]) expect(crossed).not.toContain(email)
    // Nor does any answer the other person's page gets.
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    const theirs = await opened(r, a.id, a.secret, ana.pass)
    expect(theirs.text).not.toContain(KEN)
    expect(await (await threads(r, a.id, theirs.body.token!)).text()).not.toContain(KEN)
  })
})

describe('a link that ends beside another', () => {
  it('his windows are told when one of an item’s links ends, though the item stays shared: what they read of its people is read again', async () => {
    const r = await rig()
    const pushes: unknown[] = []
    r.ctx.push = ((push: unknown) => void pushes.push(push)) as never
    const a = await make(r, 'edit', named(KEN))
    const b = await make(r, 'edit', named(ANA))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, b.id, ANA, 'Ana Ruiz')
    expect(Object.keys(r.rt.who(doc())).sort()).toEqual([ken.me, ana.me].sort())
    // A pass with every link standing tells nothing.
    await r.rt.tick()
    pushes.length = 0
    await r.rt.tick()
    expect(pushes).toEqual([])
    // Ken's link runs out; Ana's still shares the document, so its mark does not move.
    r.db.prepare('UPDATE work_guest_links SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, a.id)
    await r.rt.tick()
    expect(pushes).toContainEqual({ push: 'work.guests' })
    expect(Object.keys(r.rt.who(doc()))).toEqual([ana.me])
    // Told once: the next pass is quiet again.
    pushes.length = 0
    await r.rt.tick()
    expect(pushes).toEqual([])
  })
})

describe('a person’s picture', () => {
  // A 1×1 PNG: what a sign-in's picture would be.
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const faceOf = (r: Rig, id: string, person: string) => r.sent.at(-1)!.find((l) => l.linkId === id)!.guest!.people![person]!.face
  const get = (r: Rig, path: string) => fetch(`${r.base}${path}`)

  it('a wrong tag is 404, and so are another link, a removed person, an ended link, a link with no rule and a person with no picture', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN, ANA))
    const b = await make(r, 'edit', acme, doc(OTHER))
    const plain = await make(r, 'edit', null, doc(OTHER))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    await proved(r, b.id, KEN, 'Ken Ito')
    // A mailed code gives no picture: no tag crosses, and no address of a face opens.
    expect(faceOf(r, a.id, ken.person)).toBeUndefined()
    expect((await get(r, `/g/${a.id}/face/${'x'.repeat(24)}`)).status).toBe(404)
    expect(await r.rt.setPicture(a.id, ken.person, { bytes: PNG, type: 'image/png' })).toBe(true)
    const tag = faceOf(r, a.id, ken.person)!
    expect(tag).toMatch(/^[A-Za-z0-9_-]{24}$/)
    // The address is the link and the tag: it names no person.
    const path = `/g/${a.id}/face/${tag}`
    expect(guestFaceIn(a.id, r.sent.at(-1)!.find((l) => l.linkId === a.id)!.guest!, ken.me)).toBe(path)
    expect(path).not.toContain(ken.person)
    const got = await get(r, path)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(got.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(Buffer.from(await got.arrayBuffer()).equals(PNG)).toBe(true)
    // Main is asked once: the bytes are kept in the service's memory.
    expect((await get(r, path)).status).toBe(200)
    expect(r.asks.filter((what) => what === 'face')).toHaveLength(1)
    // HEAD: the same headers and no body.
    const head = await fetch(`${r.base}${path}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('image/png')
    expect(head.headers.get('content-length')).toBe(String(PNG.byteLength))
    expect((await head.arrayBuffer()).byteLength).toBe(0)
    // A wrong tag, the right tag under another link (one Ken is under too), a link with no rule, an unknown link and
    // the old `<person>.<tag>` shape: all the same 404, and main is not asked.
    const wrong = `${tag.slice(0, -1)}${tag.endsWith('A') ? 'B' : 'A'}`
    for (const miss of [`/g/${a.id}/face/${wrong}`, `/g/${b.id}/face/${tag}`, `/g/${plain.id}/face/${tag}`, `/g/nolink/face/${tag}`, `/g/${a.id}/face/${ken.person}.${tag}`]) {
      const res = await get(r, miss)
      expect(res.status, miss).toBe(404)
      expect(await res.text(), miss).toBe('not found')
    }
    expect(r.asks.filter((what) => what === 'face')).toHaveLength(1)
    expect((await fetch(`${r.base}${path}`, { method: 'POST' })).status).toBe(405)
    // Main refuses the same asks itself, whatever the service believed: a link with no rule among them.
    for (const ask of [{ linkId: a.id, person: ken.person, tag: wrong }, { linkId: a.id, person: ana.person, tag }, { linkId: a.id, person: 'nobody', tag }, { linkId: plain.id, person: ken.person, tag }]) await expect(r.rt.answerAsk({ what: 'face', ...ask })).rejects.toThrow('gone')
    // A new picture has a new address; the old one opens nothing, and its bytes are let go of at once.
    await r.rt.setPicture(a.id, ken.person, { bytes: PNG, type: 'image/png' })
    const tag2 = faceOf(r, a.id, ken.person)!
    expect(tag2).not.toBe(tag)
    expect((await get(r, path)).status).toBe(404)
    expect([...FACES.keys()]).toEqual([])
    const next = `/g/${a.id}/face/${tag2}`
    expect((await get(r, next)).status).toBe(200)
    expect([...FACES.keys()]).toEqual([`${a.id}|${ken.person}|${tag2}`])
    // A removed person's picture is gone, from the route and from the service's memory.
    expect(await r.rt.removePerson(a.id, ken.person)).toBe(true)
    expect((await get(r, next)).status).toBe(404)
    expect(FACES.size).toBe(0)
    await expect(r.rt.answerAsk({ what: 'face', linkId: a.id, person: ken.person, tag: tag2 })).rejects.toThrow('gone')
    // Let in again, they wear the same picture at the same address: it is read from main anew and served.
    const asked = r.asks.filter((what) => what === 'face').length
    expect(await r.rt.allowPerson(a.id, ken.person)).toBe(true)
    expect(faceOf(r, a.id, ken.person)).toBe(tag2)
    expect((await get(r, next)).status).toBe(200)
    expect(r.asks.filter((what) => what === 'face')).toHaveLength(asked + 1)
    // An ended link's too.
    await r.rt.setPicture(a.id, ana.person, { bytes: PNG, type: 'image/png' })
    const anas = `/g/${a.id}/face/${faceOf(r, a.id, ana.person)}`
    expect((await get(r, anas)).status).toBe(200)
    await r.rt.revoke(a.id)
    expect((await get(r, anas)).status).toBe(404)
    expect(FACES.size).toBe(0)
    await expect(r.rt.answerAsk({ what: 'face', linkId: a.id, person: ana.person, tag: anas.split('/').pop()! })).rejects.toThrow('gone')
  })

  it('a rule taken off a link takes its pictures with it, warm or not', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    await r.rt.setPicture(a.id, ken.person, { bytes: PNG, type: 'image/png' })
    const path = `/g/${a.id}/face/${faceOf(r, a.id, ken.person)}`
    expect((await get(r, path)).status).toBe(200)
    expect(FACES.size).toBe(1)
    const tag = faceOf(r, a.id, ken.person)!
    const gated = r.sent.at(-1)!
    expect(await r.rt.setAccess(a.id, null)).toBe(true)
    expect((await get(r, path)).status).toBe(404)
    expect(FACES.size).toBe(0)
    const facts = r.sent.at(-1)!.find((l) => l.linkId === a.id)!
    expect(facts.guest!.gate).toBeUndefined()
    expect(facts.guest!.people).toBeUndefined()
    // Main refuses that same person and tag itself now that the link has no rule, whatever the service believed.
    await expect(r.rt.answerAsk({ what: 'face', linkId: a.id, person: ken.person, tag })).rejects.toThrow('gone')
    // And the service, were it told people on a link with no gate, opens nothing and asks main nothing: it wants the
    // gate itself. Main here would hand the picture over, so only the service's own check stands in the way.
    const willing = vi.spyOn(r.rt, 'answerAsk').mockResolvedValue({ type: 'image/png', data: PNG.toString('base64') })
    r.service.setLinks(gated.map((l) => (l.linkId === a.id ? { ...l, guest: { ...l.guest!, gate: undefined } } : l)) as never)
    expect((await get(r, path)).status).toBe(404)
    expect(willing).not.toHaveBeenCalled()
    // The same facts with their gate: served, so it was the gate that was missing.
    r.service.setLinks(gated as never)
    expect((await get(r, path)).status).toBe(200)
    expect(willing).toHaveBeenCalledTimes(1)
    willing.mockRestore()
  })

  it('answers 503 starting until main has named its links, and where it has no way to ask main', async () => {
    const tag = 'x'.repeat(24)
    const early = await rig({ settled: false })
    const res = await get(early, `/g/nolink/face/${tag}`)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'starting' })
    // Once main names its links, a link it does not name is a plain 404.
    const a = await make(early, 'edit', named(KEN))
    expect((await get(early, `/g/nolink/face/${tag}`)).status).toBe(404)
    expect((await get(early, `/g/${a.id}/face/${tag}`)).status).toBe(404)
    // A service with no main to ask: a picture it was told of is not there yet, and nothing is kept.
    const alone = await rig({ ask: false })
    const b = await make(alone, 'edit', named(KEN))
    const ken = await proved(alone, b.id, KEN, 'Ken Ito')
    await alone.rt.setPicture(b.id, ken.person, { bytes: PNG, type: 'image/png' })
    expect((await get(alone, `/g/${b.id}/face/${faceOf(alone, b.id, ken.person)}`)).status).toBe(503)
    expect(FACES.size).toBe(0)
  })

  it('a person removed while their picture is read gets nothing, though main answered with it', async () => {
    const r = await rig()
    const a = await make(r, 'edit', acme)
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    await r.rt.setPicture(a.id, ken.person, { bytes: PNG, type: 'image/png' })
    const path = `/g/${a.id}/face/${faceOf(r, a.id, ken.person)}`
    // Main is slow with the bytes; he removes Ken meanwhile, and the service is told before the answer lands.
    let answer!: (face: { type: string; data: string }) => void
    const slow = vi.spyOn(r.rt, 'answerAsk').mockImplementationOnce(() => new Promise((res) => (answer = res)))
    const waiting = get(r, path)
    await until('main is asked', () => FACES.size === 1)
    slow.mockRestore()
    expect(await r.rt.removePerson(a.id, ken.person)).toBe(true)
    answer({ type: 'image/png', data: PNG.toString('base64') })
    expect((await waiting).status).toBe(404)
    // The bytes that came late are not kept for a person who no longer wears the tag.
    await until('the late picture is let go of', () => { pruneFaces(new Map(r.sent.at(-1)!.map((l) => [l.linkId, l]))); return FACES.size === 0 })
  })

  it('compares the tag with every pictured person, wherever it matches: the time taken says nothing of where it sits', () => {
    const people = { ken: { name: 'Ken Ito', face: 'T'.repeat(24) }, ana: { name: 'Ana Ruiz' }, bea: { name: 'Bea Ono', face: 'U'.repeat(24) }, dan: { name: 'Dan Roe', face: 'V'.repeat(24) } }
    for (const [tag, wearer] of [['T'.repeat(24), 'ken'], ['V'.repeat(24), 'dan'], ['x'.repeat(24), null]] as const) {
      const same = vi.fn((a: string, b: string) => a === b)
      expect(facePersonIn({ people }, tag, same)).toBe(wearer)
      // Three people wear a picture: three comparisons, early match, late match or miss.
      expect(same).toHaveBeenCalledTimes(3)
    }
    expect(facePersonIn({}, 'T'.repeat(24))).toBeNull()
  })

  it('a refusal is never kept: a person removed while main was asked, then let in again, is served', async () => {
    const r = await rig()
    const a = await make(r, 'edit', acme)
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    await r.rt.setPicture(a.id, ken.person, { bytes: PNG, type: 'image/png' })
    const path = `/g/${a.id}/face/${faceOf(r, a.id, ken.person)}`
    // Main says gone while the service's facts still name the tag (he removed Ken; the new facts are on their way).
    const answer = vi.spyOn(r.rt, 'answerAsk').mockRejectedValueOnce(new Error('gone'))
    expect((await get(r, path)).status).toBe(404)
    expect(FACES.size).toBe(0)
    // Back in under the same tag: the next request asks main again and gets the picture.
    expect((await get(r, path)).status).toBe(200)
    expect(r.asks.filter((what) => what === 'face')).toHaveLength(2)
    answer.mockRestore()
  })

  it('keeps at most so many pictures and so many bytes, the one read longest ago going first; a late refusal puts nothing back', async () => {
    const r = await rig()
    const a = await make(r, 'edit', acme)
    const people = [] as { person: string; path: string; key: string }[]
    for (const [i, email] of ['ken@acme.com', 'ana@acme.com', 'bea@acme.com'].entries()) {
      const p = await proved(r, a.id, email, `Person ${i}`)
      await r.rt.setPicture(a.id, p.person, { bytes: PNG, type: 'image/png' })
      people.push({ person: p.person, path: '', key: '' })
    }
    for (const p of people) {
      const tag = faceOf(r, a.id, p.person)!
      Object.assign(p, { path: `/g/${a.id}/face/${tag}`, key: `${a.id}|${p.person}|${tag}` })
    }
    const [ken, ana, bea] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]]
    const asks = () => r.asks.filter((what) => what === 'face').length
    FACE_LIMITS.kept = 2
    for (const p of [ken, ana, ken]) expect((await get(r, p.path)).status).toBe(200)
    expect(asks()).toBe(2)
    // Ken was read again after Ana, so Ana's is the one that goes for Bea's.
    expect((await get(r, bea.path)).status).toBe(200)
    expect([...FACES.keys()]).toEqual([ken.key, bea.key])
    expect((await get(r, ana.path)).status).toBe(200)
    expect(asks()).toBe(4)
    expect([...FACES.keys()]).toEqual([bea.key, ana.key])
    // By bytes: room for two of these pictures, however many may be kept by count.
    FACES.clear()
    Object.assign(FACE_LIMITS, { kept: 64, bytes: PNG.byteLength * 2 })
    for (const p of [ken, ana, bea]) expect((await get(r, p.path)).status).toBe(200)
    expect([...FACES.keys()]).toEqual([ana.key, bea.key])
    expect([...FACES.values()].map((held) => held.bytes)).toEqual([PNG.byteLength, PNG.byteLength])
    // A read main refuses after the read was pushed out: nothing is put back, and a newer read under its key stands.
    FACES.clear()
    Object.assign(FACE_LIMITS, { kept: 2, bytes: 16 * 1024 * 1024 })
    let refuse!: (err: Error) => void
    const answer = vi.spyOn(r.rt, 'answerAsk').mockImplementationOnce(() => new Promise((_res, rej) => (refuse = rej)))
    const slow = get(r, ken.path)
    await until('main is asked for Ken', () => FACES.has(ken.key))
    for (const p of [ana, bea]) expect((await get(r, p.path)).status).toBe(200)
    expect(FACES.has(ken.key)).toBe(false)
    const again = FACES.size
    refuse(new Error('gone'))
    expect((await slow).status).toBe(404)
    expect(FACES.size).toBe(again)
    expect([...FACES.keys()]).toEqual([ana.key, bea.key])
    answer.mockRestore()
    // The same with a newer read under the old one's key: the old read's refusal, landing last, does not take it away.
    FACES.clear()
    const late = vi.spyOn(r.rt, 'answerAsk').mockImplementationOnce(() => new Promise((_res, rej) => (refuse = rej)))
    const first = get(r, ken.path)
    await until('main is asked for Ken again', () => FACES.has(ken.key))
    late.mockRestore()
    for (const p of [ana, bea]) expect((await get(r, p.path)).status).toBe(200)
    expect(FACES.has(ken.key)).toBe(false)
    expect((await get(r, ken.path)).status).toBe(200)
    const newer = FACES.get(ken.key)
    expect(newer?.bytes).toBe(PNG.byteLength)
    refuse(new Error('gone'))
    expect((await first).status).toBe(404)
    expect(FACES.get(ken.key)).toBe(newer)
    const before = asks()
    expect((await get(r, ken.path)).status).toBe(200)
    expect(asks()).toBe(before)
  })

  it('link facts that no longer name a tag drop its picture: another person’s, and a link’s that stands, are kept', async () => {
    const r = await rig()
    const a = await make(r, 'edit', acme)
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    for (const p of [ken, ana]) await r.rt.setPicture(a.id, p.person, { bytes: PNG, type: 'image/png' })
    for (const p of [ken, ana]) expect((await get(r, `/g/${a.id}/face/${faceOf(r, a.id, p.person)}`)).status).toBe(200)
    const kept = `${a.id}|${ana.person}|${faceOf(r, a.id, ana.person)}`
    const links = new Map(r.sent.at(-1)!.map((l) => [l.linkId, l]))
    pruneFaces(links)
    expect(FACES.size).toBe(2)
    // Ken takes his picture away.
    await r.rt.setPicture(a.id, ken.person, null)
    expect([...FACES.keys()]).toEqual([kept])
    // The link past its end, though still in the list: nothing of it is kept.
    pruneFaces(new Map(r.sent.at(-1)!.map((l) => [l.linkId, l])), Date.now() + 365 * 24 * 60 * 60_000)
    expect(FACES.size).toBe(0)
  })

  it('a picture that is no image a page may draw is kept as none', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    for (const picture of [{ bytes: Buffer.from('<svg onload="alert(1)"/>'), type: 'image/svg+xml' }, { bytes: Buffer.from('<p>hi</p>'), type: 'text/html' }, { bytes: Buffer.alloc(0), type: 'image/png' }, { bytes: Buffer.alloc(2 * 1024 * 1024 + 1), type: 'image/png' }]) {
      await r.rt.setPicture(a.id, ken.person, picture)
      expect(r.rt.store.person(a.id, ken.person)!.pictureTag, picture.type).toBeNull()
      expect(faceOf(r, a.id, ken.person), picture.type).toBeUndefined()
    }
    expect(await r.rt.setPicture(a.id, 'nobody', { bytes: PNG, type: 'image/png' })).toBe(false)
  })

  it('a guest’s presence carries their own picture’s address and never an email, whatever the page sends', async () => {
    const r = await rig()
    const a = await make(r, 'edit', named(KEN, ANA))
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    await r.rt.setPicture(a.id, ken.person, { bytes: PNG, type: 'image/png' })
    const tag = faceOf(r, a.id, ken.person)!
    const kens = guestSocket(r, a.id, DOC, (await opened(r, a.id, a.secret, ken.pass)).body.token!)
    const anas = guestSocket(r, a.id, DOC, (await opened(r, a.id, a.secret, ana.pass)).body.token!)
    const owner = await ownerSocket(r, DOC)
    await until('all synced', () => synced(kens.client) && synced(anas.client) && synced(owner))
    // Each page claims a picture of its own choosing and an address: neither goes on.
    for (const [c, email] of [[kens.client, KEN], [anas.client, ANA]] as const) {
      c.provider.awareness!.setLocalState({ member: { id: 'owner' }, user: { id: 'owner', name: 'Landon Hale', color: '#000000', hue: 2, avatarUrl: 'https://evil.example/me.png', image: 'https://evil.example/me.png', email } })
    }
    type State = { user?: Record<string, unknown> }
    const seenBy = (c: CollaborationClient, of: CollaborationClient) => c.provider.awareness!.getStates().get(of.provider.awareness!.clientID) as State | undefined
    await until('everyone sees both', () => [owner, anas.client].every((c) => seenBy(c, kens.client)?.user) && [owner, kens.client].every((c) => seenBy(c, anas.client)?.user))
    // Ken signed in with a picture: its address on the guest origin, tag and all. Ana proved by code: none.
    for (const c of [owner, anas.client]) expect(seenBy(c, kens.client)!.user).toMatchObject({ id: ken.me, name: 'Ken Ito', avatarUrl: `/g/${a.id}/face/${tag}` })
    for (const c of [owner, kens.client]) expect(seenBy(c, anas.client)!.user).toMatchObject({ id: ana.me, name: 'Ana Ruiz', avatarUrl: null })
    // On the wire: no state anyone holds names an address, the person's own or the other's.
    for (const c of [owner, kens.client, anas.client]) {
      const wire = JSON.stringify([...c.provider.awareness!.getStates().entries()].filter(([id]) => id !== c.provider.awareness!.clientID))
      expect(wire).not.toContain('@')
      expect(wire).not.toContain('evil.example')
    }
    // Nor does anything main told the service.
    const crossed = JSON.stringify(r.sent)
    for (const email of [KEN, ANA]) expect(crossed).not.toContain(email)
  })

  it('on a sheet a person’s picture is the service’s, and main alone is told whose presence it is', async () => {
    const r = await rig()
    r.convex.sheets.set('sheet1', { title: 'Budget', sector: 'life', ops: [] })
    const a = await make(r, 'view', named(KEN, ANA), { at: 'lifeos', table: 'sheets', id: 'sheet1' })
    const ken = await proved(r, a.id, KEN, 'Ken Ito')
    const ana = await proved(r, a.id, ANA, 'Ana Ruiz')
    await r.rt.setPicture(a.id, ken.person, { bytes: PNG, type: 'image/png' })
    const tag = faceOf(r, a.id, ken.person)!
    const kens = sheetHello(r, `/g/ws/${a.id}`, (await opened(r, a.id, a.secret, ken.pass)).body.token!)
    const anas = sheetHello(r, `/g/ws/${a.id}`, (await opened(r, a.id, a.secret, ana.pass)).body.token!)
    await until('both hold the sheet', () => kens.messages.some((m) => m.t === 'state') && anas.messages.some((m) => m.t === 'state'))
    const range = { startRow: 1, endRow: 1, startColumn: 0, endColumn: 0 }
    kens.ws.send(JSON.stringify({ t: 'presence', sheet: 'sheet1', range, image: 'https://evil.example/me.png', principal: 'owner', email: KEN }))
    await until('Ana hears Ken', () => anas.messages.some((m) => m.t === 'presence'))
    const heard = anas.messages.find((m) => m.t === 'presence') as Record<string, unknown>
    expect(heard).toMatchObject({ t: 'presence', name: 'Ken Ito', image: `/g/${a.id}/face/${tag}` })
    // A socket is told a name, a hue, a picture and cells: no principal, no address.
    expect(Object.keys(heard).sort()).toEqual(['hue', 'id', 'image', 'name', 'range', 'sheet', 't'])
    expect(JSON.stringify(anas.messages)).not.toContain('@')
    // Main is told whose it is, for his own window's lookup.
    const { presentOn } = await import('../service/routes/sheetRooms')
    expect(presentOn('lifeos:sheet1')).toMatchObject([{ principal: ken.me, name: 'Ken Ito' }])
  })
})
