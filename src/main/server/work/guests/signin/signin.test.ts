import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCollabSigner, generateCollabKeys, TEMPCODE_COLLAB_AUDIENCE } from 'work-kit/collab-server'
import { SIGNIN_AUTHORIZE, SIGNIN_MS, SIGNIN_SCOPE, type GuestSigninSettings } from '@shared/work/guestSignin'
import { PEOPLE_MAX, type GuestAccess } from '@shared/work/guestAccess'
import type { GuestLinkRow, LifeosGuestSource } from '@shared/contract-work-guests'
import type { Caller, WorkCtx } from '../../modules'
import { startFakeConvex, type FakeConvex } from '../../service/fakeConvex'
import { GUEST_ORIGIN_SETTING, servicePaths } from '../../service/config'
import { FACES, LIMITS, SIGNINS } from '../../service/routes/guests'
import { challengeOf, PendingSignins } from '../../service/routes/guestSignin'
import { seen } from '../../service/routes/seen'
import { startWorkService, type RunningService } from '../../service/serve'
import type { GuestAsk } from '../../service/wire'
import { provingWords } from '@shared/work/guestProof'
import { bindGuestRuntime, guests, guestsTools, SIGNIN_HIS } from '..'
import { ensureGuestAttemptsTable } from '../attempts'
import { ensureGuestCodeTables } from '../codes'
import { GuestRuntime } from '../links'
import { ensureGuestTables } from '../store'
import type { GuestServiceLink } from '../wire'
import { hmacToken, signToken, startFakeProvider, type FakeProvider, type Grant } from './fakeProvider'
import { GOOGLE, googlePicture, googleVisitor } from './google'
import { MICROSOFT, microsoftIssuer, microsoftKeyFits, microsoftVisitor } from './microsoft'
import { fetchPicture } from './picture'
import { memorySigninSecrets, signinIdSetting } from './settings'

/*
 * Google's and Microsoft's sign-in at a gated link's gate, end to end in process (docs/agents/work-guests.md
 * "Sign-in"): main's runtime, the real Work service, and a provider on loopback (its token endpoint and its keys).
 * No test reaches a real provider or a real account. The attack table's sign-in rows are tried here by name.
 */

const SECRET = 's'.repeat(43)
const LOCAL: Caller = { kind: 'local', caps: [] }
const DOC = 'kdoc1'
const OTHER = 'kdoc2'
const KEN = 'ken@acme.com'
const GOOGLE_ID = 'docket-test.apps.googleusercontent.com'
const GOOGLE_SECRET = 'GOCSPX-fixture-secret-0123456789'
const MS_ID = '11111111-2222-4333-8444-555555555555'
const MS_SECRET = 'ms~fixture.secret-0123456789abcdef'
const TID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

const open: { dirs: string[]; services: RunningService[]; convex: FakeConvex[]; providers: FakeProvider[] } = { dirs: [], services: [], convex: [], providers: [] }
beforeEach(() => {
  FACES.clear()
  SIGNINS.clear()
  for (const w of Object.values(LIMITS)) w.clear()
  seen.clear()
})
afterEach(async () => {
  await Promise.all(open.services.splice(0).map((s) => s.stop().catch(() => {})))
  await Promise.all(open.convex.splice(0).map((c) => c.close()))
  await Promise.all(open.providers.splice(0).map((p) => p.close()))
  for (const d of open.dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

interface Rig {
  rt: GuestRuntime
  service: RunningService
  db: DatabaseSync
  base: string
  ctx: WorkCtx
  google: FakeProvider
  microsoft: FakeProvider
  secrets: ReturnType<typeof memorySigninSecrets>
  /** the config the service was started with */
  config: unknown
  sent: GuestServiceLink[][]
  asks: GuestAsk[]
  logs: string[]
}

/** Microsoft's keys at the common address name whose tokens they sign: any tenant's, by this template. */
const MS_KEY_ISSUER = 'https://login.microsoftonline.com/{tenantid}/v2.0'

/**
 * `on`: the ways he has pasted a client for before the rig answers (none: sign-in is dark). `msKeyIssuer`: the
 * issuer Microsoft's published key names (null: none at all).
 */
async function rig(on: ('google' | 'microsoft')[] = ['google', 'microsoft'], o: { msKeyIssuer?: string | null } = {}): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), 'signin-'))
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
  const r = { sent: [], asks: [], logs: [] } as unknown as Rig
  r.config = {
    port: 0,
    socketPath: servicePaths(join(dir, 'data')).socketPath,
    secret: SECRET,
    dataDir: join(dir, 'data', 'work-service'),
    hostedDir: hosted,
    host: 'env_box',
    lifeos: { here: true, url: convex.url },
    trusted: [{ by: 'host', iss: 'tempcode:env_box', aud: TEMPCODE_COLLAB_AUDIENCE, keys: [keys.publicJwk] }],
    links: []
  }
  const service = await startWorkService(r.config as Parameters<typeof startWorkService>[0], { jwt: async () => 'owner-jwt', log: () => {}, guestAsk: (ask) => (r.asks.push(ask), r.rt.answerAsk(ask)) })
  open.services.push(service)
  const base = `http://127.0.0.1:${service.port}`
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('work.ownerName', 'Landon Hale')
  // Guest pages have an origin of their own: the redirect a provider is given hangs from it.
  db.prepare('INSERT INTO settings VALUES (?, ?)').run(GUEST_ORIGIN_SETTING, base)
  ensureGuestTables(db)
  ensureGuestAttemptsTable(db)
  ensureGuestCodeTables(db)
  const ctx = {
    db,
    host: 'env_box',
    log: (line: string) => r.logs.push(line),
    push: () => {},
    service: { url: (route: string) => `${base}${route}`, token: async () => 'ok', internal: async (route: string) => (route === '/internal/guests/seen' ? { seen: Object.fromEntries(seen) } : {}) },
    lifeos: { owner: () => ({ query: async (_fn: string, args: { id: string }) => convex.docs.get(args.id) ?? null, mutation: async () => null }) }
  } as unknown as WorkCtx
  const redirect = `${base}/g/auth/callback`
  const google = await startFakeProvider({ id: GOOGLE_ID, secret: GOOGLE_SECRET, redirect }, { issuer: 'https://accounts.google.com' })
  const microsoft = await startFakeProvider({ id: MS_ID, secret: MS_SECRET, redirect }, { issuer: `https://login.microsoftonline.com/${TID}/v2.0`, ...(o.msKeyIssuer === null ? {} : { keyIssuer: o.msKeyIssuer ?? MS_KEY_ISSUER }) })
  open.providers.push(google, microsoft)
  const rt = new GuestRuntime(ctx, () => ({ tokenSigner: () => signer, setLinks: (links) => (r.sent.push(links as GuestServiceLink[]), service.setLinks(links)), setProject: (id, project) => service.setProject(id, project) }))
  // The providers' own rules, at a loopback token endpoint and key set: nothing here reaches Google or Microsoft.
  rt.providers = { google: { ...GOOGLE, token: google.token, jwks: google.jwks, picture: (url) => url.origin === google.url }, microsoft: { ...MICROSOFT, token: microsoft.token, jwks: microsoft.jwks } }
  const secrets = memorySigninSecrets()
  rt.signinSecrets = secrets
  rt.mailer = { ready: async () => ({ ready: true }), send: async () => ({ mail: 'm1' }), state: async () => 'sent' }
  bindGuestRuntime(db, rt)
  Object.assign(r, { rt, service, db, base, ctx, google, microsoft, secrets })
  if (on.includes('google')) await rt.signinSet({ way: 'google', clientId: GOOGLE_ID, secret: GOOGLE_SECRET })
  if (on.includes('microsoft')) await rt.signinSet({ way: 'microsoft', clientId: MS_ID, secret: MS_SECRET })
  return r
}

const doc = (id = DOC): LifeosGuestSource => ({ at: 'lifeos', table: 'docs', id })
const inDays = (d: number) => Date.now() + d * 24 * 60 * 60_000
const named = (...emails: string[]): GuestAccess => ({ kind: 'emails', emails })
const acme: GuestAccess = { kind: 'domain', domains: ['acme.com'] }
async function make(r: Rig, access: GuestAccess | null, source = doc()) {
  const made = await r.rt.create({ source, title: 'Run of show', name: 'The Acme team', role: 'edit', expiresAt: inDays(30), bySession: null, access })
  return { id: made.link.id, secret: new URL(made.url).hash.replace('#k=', '') }
}
type Link = { id: string; secret: string }
const post = async (r: Rig, path: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${r.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const text = await res.text()
  return { status: res.status, text, body: JSON.parse(text) as Record<string, unknown> }
}
const start = (r: Rig, a: Link, way: string, from?: string) => post(r, `/g/${a.id}/who/start`, { secret: a.secret, way }, from ? { 'CF-Connecting-IP': from } : {})
const finish = (r: Rig, a: Link, body: Record<string, unknown>) => post(r, `/g/${a.id}/who/finish`, { secret: a.secret, ...body })
const handle = (r: Rig, method: string, params: unknown, by: Caller = LOCAL) => guests.handle!({ id: '1', method, params } as never, r.ctx, by) as Promise<{ handled: true; result: unknown }>

/** A guest goes to the provider and comes back: the start, what the provider was shown, and the code it sent the browser back with. */
let callers = 0
async function away(r: Rig, a: Link, way: 'google' | 'microsoft', claims: Record<string, unknown>, forge?: Grant['forge']) {
  // Each guest from an address of their own: a caller's ten starts are their own test's.
  const started = await start(r, a, way, `198.51.100.${++callers % 250}`)
  expect(started.status, started.text).toBe(200)
  const url = new URL(started.body.url as string)
  const q = url.searchParams
  const code = r[way].grant({ challenge: q.get('code_challenge')!, nonce: q.get('nonce')!, claims, ...(forge ? { forge } : {}) })
  return { url, state: started.body.state as string, code }
}
/** The whole of a sign-in: away and back, and what `/who/finish` answered. */
async function signIn(r: Rig, a: Link, way: 'google' | 'microsoft', claims: Record<string, unknown>, forge?: Grant['forge']) {
  const went = await away(r, a, way, claims, forge)
  return (await finish(r, a, { state: went.state, code: went.code })).body
}
const ken = (over: Record<string, unknown> = {}) => ({ sub: 'g-ken', email: KEN, email_verified: true, hd: 'acme.com', name: 'Ken Ito', ...over })
const msKen = (over: Record<string, unknown> = {}) => ({ sub: 'm-ken', tid: TID, email: KEN, xms_edov: true, name: 'Ken Ito', ...over })
const people = (r: Rig, a: Link) => r.rt.store.people(a.id)

describe('a sign-in at the gate', () => {
  it('Google lets a named guest in as the person a mailed code makes', async () => {
    const r = await rig()
    const a = await make(r, named(KEN))
    // The gate offers the ways that are on, beside the code.
    expect((await post(r, `/g/${a.id}/open`, { secret: a.secret })).body).toEqual({ error: 'who', gate: { kind: 'emails' }, ways: ['code', 'google', 'microsoft'], owner: 'Landon Hale' })
    const went = await away(r, a, 'google', ken())
    // The provider's own fixed address, this app's client, the one redirect, sign-in's scopes and no more, PKCE and a nonce.
    expect(`${went.url.origin}${went.url.pathname}`).toBe(SIGNIN_AUTHORIZE.google)
    const q = Object.fromEntries(went.url.searchParams)
    expect(q).toMatchObject({ client_id: GOOGLE_ID, redirect_uri: `${r.base}/g/auth/callback`, response_type: 'code', scope: SIGNIN_SCOPE, code_challenge_method: 'S256', state: went.state })
    expect(SIGNIN_SCOPE).toBe('openid email profile')
    expect(q.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(went.url.toString()).not.toContain(GOOGLE_SECRET)
    const done = (await finish(r, a, { state: went.state, code: went.code })).body
    expect(done).toEqual({ state: 'ok', pass: expect.any(String) })
    // Main traded the code with the secret, the redirect and the verifier of the challenge the provider was shown.
    expect(r.google.calls).toEqual([expect.objectContaining({ client_id: GOOGLE_ID, client_secret: GOOGLE_SECRET, redirect_uri: `${r.base}/g/auth/callback`, code: went.code })])
    expect(challengeOf(r.google.calls[0]!.code_verifier!)).toBe(q.code_challenge)
    const [person] = people(r, a)
    expect(person).toMatchObject({ email: KEN, name: 'Ken Ito', via: 'google', removedAt: null })
    // The pass opens the link as that person, as a code's does.
    const opened = await post(r, `/g/${a.id}/open`, { secret: a.secret, pass: done.pass })
    expect(opened.status).toBe(200)
    expect(opened.body).toMatchObject({ me: `guest:${a.id}.${person!.id}`, name: 'Ken Ito' })
    // The same mailbox by a mailed code later is the same person, under the name first given.
    const again = await r.rt.admit(a.id, { email: KEN, via: 'code', issuer: { iss: 'docket:code', sub: KEN } }, 'Kenneth')
    expect(again.ok && again.person.id).toBe(person!.id)
    expect(people(r, a)).toMatchObject([{ id: person!.id, name: 'Ken Ito', via: 'code' }])
  })

  it('Microsoft lets a guest in only through the tenant that owns the address, and keeps the tenant', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const went = await away(r, a, 'microsoft', msKen())
    expect(`${went.url.origin}${went.url.pathname}`).toBe(SIGNIN_AUTHORIZE.microsoft)
    expect((await finish(r, a, { state: went.state, code: went.code })).body).toMatchObject({ state: 'ok' })
    expect(r.rt.store.person(a.id, people(r, a)[0]!.id)).toMatchObject({ via: 'microsoft', tenant: TID, pictureTag: null })
    expect(r.db.prepare('SELECT iss, sub FROM work_guest_people').get()).toEqual({ iss: `https://login.microsoftonline.com/${TID}/v2.0`, sub: 'm-ken' })
  })

  it('a state is spent once', async () => {
    const r = await rig()
    const a = await make(r, named(KEN))
    const b = await make(r, named(KEN), doc(OTHER))
    const went = await away(r, a, 'google', ken())
    expect((await finish(r, a, { state: went.state, code: went.code })).body.state).toBe('ok')
    // The same answer from the provider again, with the same code or another: nothing stands for the state.
    const asked = r.asks.length
    expect((await finish(r, a, { state: went.state, code: went.code })).body).toEqual({ state: 'expired' })
    expect((await finish(r, a, { state: went.state, code: r.google.grant({ challenge: 'x', nonce: 'x', claims: ken() }) })).body).toEqual({ state: 'expired' })
    expect(r.asks.length).toBe(asked)
    expect(people(r, a).length).toBe(1)
    // A state started under one link, fed to another's finish: refused there, and spent for good.
    const mine = await away(r, a, 'google', ken({ sub: 'g2', email: 'ana@acme.com' }))
    expect((await finish(r, b, { state: mine.state, code: mine.code })).body).toEqual({ state: 'expired' })
    expect((await finish(r, a, { state: mine.state, code: mine.code })).body).toEqual({ state: 'expired' })
    // A state nobody made.
    expect((await finish(r, a, { state: 'z'.repeat(43), code: 'c' })).body).toEqual({ state: 'expired' })
    expect(r.asks.length).toBe(asked)
    expect(r.google.calls.length).toBe(1)
  })

  it('a state lasts ten minutes, and the pending states are capped', () => {
    const p = new PendingSignins(3)
    const t0 = 1_000_000
    const s1 = p.start('L1', 'google', t0)
    expect(s1.state).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(s1.nonce).not.toBe(s1.state)
    expect(p.take(s1.state, 'L1', t0 + SIGNIN_MS)).toBeNull()
    // Spent by that try, in time or not.
    expect(p.take(s1.state, 'L1', t0)).toBeNull()
    const s2 = p.start('L1', 'microsoft', t0)
    const got = p.take(s2.state, 'L1', t0 + SIGNIN_MS - 1)
    expect(got).toMatchObject({ linkId: 'L1', way: 'microsoft', nonce: s2.nonce })
    // The verifier never left: its challenge was all the start answered.
    expect(challengeOf(got!.verifier)).toBe(s2.challenge)
    expect(JSON.stringify(s2)).not.toContain(got!.verifier)
    // Past the cap the oldest goes; what ended is dropped at the next start.
    const kept = [p.start('L', 'google', t0), p.start('L', 'google', t0), p.start('L', 'google', t0), p.start('L', 'google', t0)]
    expect(p.size).toBe(3)
    expect(p.take(kept[0]!.state, 'L', t0)).toBeNull()
    p.start('L', 'google', t0 + SIGNIN_MS)
    expect(p.size).toBe(1)
  })

  it('a flood of starts on one link evicts that link’s own oldest, never another link’s guest', () => {
    const p = new PendingSignins(5000, SIGNIN_MS, 3)
    const t0 = 1_000_000
    const guest = p.start('quiet', 'google', t0)
    const flood = Array.from({ length: 10 }, () => p.start('loud', 'google', t0))
    // The loud link holds its three newest; the quiet link's guest, away at the provider, comes back to their state.
    expect(p.size).toBe(4)
    expect(flood.slice(0, 7).map((s) => p.take(s.state, 'loud', t0))).toEqual(Array(7).fill(null))
    expect(flood.slice(7).every((s) => p.take(s.state, 'loud', t0) !== null)).toBe(true)
    expect(p.take(guest.state, 'quiet', t0)).toMatchObject({ linkId: 'quiet' })
    // As shipped: two hundred a link, five thousand over all.
    const shipped = new PendingSignins()
    for (let i = 0; i < 250; i++) shipped.start('loud', 'google', t0)
    expect(shipped.size).toBe(200)
  })

  it('a provider returns an unverified email: Google without email_verified, a personal Google account on a domain rule, Microsoft without xms_edov', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const b = await make(r, named(KEN, 'ken@gmail.com'), doc(OTHER))
    const refused = { state: 'unverified' }
    // Google says the address is not verified.
    expect(await signIn(r, a, 'google', ken({ email_verified: false }))).toEqual(refused)
    expect(await signIn(r, a, 'google', ken({ email_verified: 'true' }))).toEqual(refused)
    expect(await signIn(r, a, 'google', ken({ email_verified: undefined }))).toEqual(refused)
    // A personal Google account made on a work address: verified once, managed by nobody (no `hd`).
    expect(await signIn(r, a, 'google', ken({ hd: undefined }))).toEqual(refused)
    expect(await signIn(r, b, 'google', ken({ hd: undefined }))).toEqual(refused)
    // An account another organisation manages, carrying this address.
    expect(await signIn(r, a, 'google', ken({ hd: 'evil.example' }))).toEqual(refused)
    // Microsoft: `email` alone is what an admin typed; the tenant must own the domain.
    expect(await signIn(r, a, 'microsoft', msKen({ xms_edov: undefined }))).toEqual(refused)
    expect(await signIn(r, a, 'microsoft', msKen({ xms_edov: false }))).toEqual(refused)
    // Microsoft documents the claim as a Boolean: a word or a number that reads like true is not it.
    expect(await signIn(r, a, 'microsoft', msKen({ xms_edov: 'true' }))).toEqual(refused)
    expect(await signIn(r, a, 'microsoft', msKen({ xms_edov: 1 }))).toEqual(refused)
    expect(await signIn(r, a, 'microsoft', msKen({ email: undefined, preferred_username: KEN }))).toEqual(refused)
    expect(people(r, a)).toEqual([])
    expect(people(r, b)).toEqual([])
    // Gmail's own address is Google's to vouch for, with no `hd`; under a named rule it is let in.
    expect(await signIn(r, b, 'google', ken({ email: 'ken@gmail.com', hd: undefined }))).toMatchObject({ state: 'ok' })
    // And the honest ones pass.
    expect(await signIn(r, a, 'google', ken())).toMatchObject({ state: 'ok' })
  })

  it('each provider’s rule reads only what the provider vouches for', () => {
    expect(googleVisitor(ken())).toMatchObject({ email: KEN, via: 'google', name: 'Ken Ito', issuer: { iss: 'https://accounts.google.com', sub: 'g-ken', hostedDomain: 'acme.com' } })
    expect(googleVisitor(ken({ email: 'Ken@Acme.com', hd: 'ACME.com' }))).toMatchObject({ email: KEN })
    for (const bad of [ken({ email: 'ken@acme.com.evil.com' }), ken({ email: 'kеn@acme.com' }), ken({ email: '' }), ken({ sub: undefined }), ken({ hd: 'gmail.com' }), ken({ email: 'ken@evil.example', hd: 'acme.com' })]) expect(googleVisitor(bad), JSON.stringify(bad)).toBeNull()
    expect(GOOGLE.issuer('https://accounts.google.com', {})).toBe(true)
    expect(GOOGLE.issuer('https://accounts.google.com.evil.com', {})).toBe(false)
    expect(microsoftVisitor(msKen())).toMatchObject({ email: KEN, via: 'microsoft', issuer: { tenant: TID, sub: 'm-ken' } })
    // No picture ever comes from Microsoft, whatever a token claims.
    expect(microsoftVisitor(msKen({ picture: 'https://graph.microsoft.com/me/photo' }))).not.toHaveProperty('picture')
    for (const bad of [msKen({ tid: 'common' }), msKen({ tid: undefined }), msKen({ xms_edov: 'no' }), msKen({ xms_edov: 'true' }), msKen({ xms_edov: 1 }), msKen({ email: 'not an address' })]) expect(microsoftVisitor(bad), JSON.stringify(bad)).toBeNull()
    // The issuer names the token's own tenant, and no other host.
    expect(microsoftIssuer(`https://login.microsoftonline.com/${TID}/v2.0`, { tid: TID })).toBe(true)
    expect(microsoftIssuer(`https://login.microsoftonline.com/${TID}/v2.0`, { tid: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee' })).toBe(false)
    expect(microsoftIssuer(`https://login.microsoftonline.com.evil.com/${TID}/v2.0`, { tid: TID })).toBe(false)
    expect(microsoftIssuer(`https://sts.windows.net/${TID}/`, { tid: TID })).toBe(false)
    // Google publishes no issuer on its keys and has no such check; Microsoft's is part of its provider.
    expect(GOOGLE.keyFits).toBeUndefined()
    expect(MICROSOFT.keyFits).toBe(microsoftKeyFits)
  })

  it('Microsoft’s signing key must be one it publishes for the token’s own issuer', async () => {
    const iss = `https://login.microsoftonline.com/${TID}/v2.0`
    const OTHER_TID = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    const claims = { tid: TID, iss }
    // The template, with the token's signed tenant in its place; and a key fixed to that one tenant.
    expect(microsoftKeyFits({ issuer: MS_KEY_ISSUER }, claims)).toBe(true)
    expect(microsoftKeyFits({ issuer: iss }, claims)).toBe(true)
    // A key fixed to another tenant, another cloud's template, a look-alike, a v1 issuer: not this token's.
    for (const issuer of [`https://login.microsoftonline.com/${OTHER_TID}/v2.0`, 'https://login.microsoftonline.us/{tenantid}/v2.0', 'https://login.microsoftonline.com.evil.com/{tenantid}/v2.0', 'https://sts.windows.net/{tenantid}/', `${iss}/`, '{tenantid}']) {
      expect(microsoftKeyFits({ issuer }, claims), issuer).toBe(false)
    }
    // A key that names no issuer, or one that is no text, signs for nobody here.
    for (const issuer of [undefined, '', null, 7, [iss], { iss }]) expect(microsoftKeyFits({ issuer }, claims), String(issuer)).toBe(false)
    // The tenant is the token's signed one, and a GUID: the template is filled with nothing else.
    expect(microsoftKeyFits({ issuer: MS_KEY_ISSUER }, { tid: OTHER_TID, iss })).toBe(false)
    expect(microsoftKeyFits({ issuer: MS_KEY_ISSUER }, { tid: 'common', iss: 'https://login.microsoftonline.com/common/v2.0' })).toBe(false)
    expect(microsoftKeyFits({ issuer: MS_KEY_ISSUER }, { iss })).toBe(false)

    // End to end, with the key the provider publishes: the template and a fixed match let the guest in.
    for (const msKeyIssuer of [MS_KEY_ISSUER, iss]) {
      const r = await rig(['microsoft'], { msKeyIssuer })
      const a = await make(r, acme)
      expect(await signIn(r, a, 'microsoft', msKen()), msKeyIssuer).toMatchObject({ state: 'ok' })
    }
    // A key published for another tenant, and a key with no issuer at all: a good signature lets nobody in.
    for (const msKeyIssuer of [`https://login.microsoftonline.com/${OTHER_TID}/v2.0`, null]) {
      const r = await rig(['microsoft'], { msKeyIssuer })
      const a = await make(r, acme)
      expect(await signIn(r, a, 'microsoft', msKen()), String(msKeyIssuer)).toEqual({ state: 'failed' })
      expect(people(r, a)).toEqual([])
      expect(r.logs.filter((l) => l.includes('sign-in')).at(-1)).toContain('id token: key issuer')
    }
  })

  it('a token signed for another app, from a wrong issuer, with a stale nonce or not RS256 lets nobody in', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const failed = { state: 'failed' }
    expect(await signIn(r, a, 'google', ken(), (honest, key) => signToken(key, { ...honest, aud: 'another-app.apps.googleusercontent.com' }))).toEqual(failed)
    expect(await signIn(r, a, 'google', ken(), (honest, key) => signToken(key, { ...honest, iss: 'https://accounts.evil.example' }))).toEqual(failed)
    expect(await signIn(r, a, 'google', ken(), (honest, key) => signToken(key, { ...honest, nonce: 'a-nonce-of-another-sign-in' }))).toEqual(failed)
    expect(await signIn(r, a, 'google', ken(), (honest, key) => hmacToken(key, honest))).toEqual(failed)
    expect(await signIn(r, a, 'google', ken(), (honest, key) => signToken(key, { ...honest, exp: Math.floor(Date.now() / 1000) - 3600 }))).toEqual(failed)
    // Microsoft: a token whose issuer names another tenant than its `tid`.
    expect(await signIn(r, a, 'microsoft', msKen({ tid: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee' }))).toEqual(failed)
    expect(people(r, a)).toEqual([])
    // Why is in the host's log, by the check's name alone: no token, no code, no secret.
    expect(r.logs.filter((l) => l.includes('sign-in')).map((l) => l.split(': ').slice(-2).join(': '))).toEqual(['id token: aud', 'id token: iss', 'id token: nonce', 'id token: alg', 'id token: exp', 'id token: iss'])
    expect(r.logs.join('\n')).not.toMatch(/GOCSPX|eyJ|code-/)
    // A code the provider does not know, and a provider that is down: failed, and nobody is let in.
    const went = await away(r, a, 'google', ken())
    expect((await finish(r, a, { state: went.state, code: 'a-code-nobody-made' })).body).toEqual(failed)
    await r.google.close()
    expect(await post(r, `/g/${a.id}/who/start`, { secret: a.secret, way: 'google' }).then(async (s) => (await finish(r, a, { state: s.body.state, code: 'x' })).body)).toEqual(failed)
    expect(people(r, a)).toEqual([])
  })

  it('an address outside the rule, a removed person and a full link are told so only once the address is proven', async () => {
    const r = await rig()
    const a = await make(r, named(KEN))
    expect(await signIn(r, a, 'google', ken({ sub: 'g-ana', email: 'ana@acme.com', name: 'Ana Ruiz' }))).toEqual({ state: 'rule' })
    expect(people(r, a)).toEqual([])
    expect(await signIn(r, a, 'google', ken())).toMatchObject({ state: 'ok' })
    await r.rt.removePerson(a.id, people(r, a)[0]!.id)
    await r.rt.setAccess(a.id, named(KEN))
    await r.rt.removePerson(a.id, people(r, a)[0]!.id)
    expect(await signIn(r, a, 'microsoft', msKen())).toEqual({ state: 'rule' })
    // Under a domain rule a removed mailbox still fits: it is told it was removed, having proven it is that mailbox.
    const b = await make(r, acme, doc(OTHER))
    expect(await signIn(r, b, 'google', ken())).toMatchObject({ state: 'ok' })
    await r.rt.removePerson(b.id, people(r, b)[0]!.id)
    expect(await signIn(r, b, 'google', ken())).toEqual({ state: 'removed' })
    expect(await signIn(r, b, 'microsoft', msKen())).toEqual({ state: 'removed' })
    // Every seat taken: the next proof is refused, however it was made.
    const c = await make(r, acme)
    for (let i = 0; i < PEOPLE_MAX; i++) expect((await r.rt.admit(c.id, { email: `p${i}@acme.com`, via: 'code', issuer: { iss: 'docket:code', sub: `p${i}` } }, `Person ${i}`)).ok).toBe(true)
    expect(await signIn(r, c, 'google', ken())).toEqual({ state: 'full' })
  })

  it('a name the link cannot take is asked for with the proof held, once, under a ticket', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const b = await make(r, acme, doc(OTHER))
    // The account's name is the owner's (a Cyrillic а in it): the proof stands, the name does not.
    const held = await signIn(r, a, 'google', ken({ name: 'Lаndon Hale' }))
    expect(held).toEqual({ state: 'name', ticket: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
    expect(people(r, a)).toEqual([])
    const calls = r.google.calls.length
    // Another name that is his: asked again under the same ticket. The provider is not asked again.
    expect((await finish(r, a, { ticket: held.ticket, name: 'landon  hale' })).body).toEqual({ state: 'name', ticket: held.ticket })
    expect((await finish(r, a, { ticket: held.ticket, name: '   ' })).body).toEqual({ state: 'noname', ticket: held.ticket })
    // The ticket is this link's alone.
    expect((await finish(r, b, { ticket: held.ticket, name: 'Ken Ito' })).body).toEqual({ state: 'expired' })
    expect((await finish(r, a, { ticket: 't'.repeat(43), name: 'Ken Ito' })).body).toEqual({ state: 'expired' })
    const done = (await finish(r, a, { ticket: held.ticket, name: 'Ken Ito' })).body
    expect(done).toMatchObject({ state: 'ok' })
    expect(people(r, a)).toMatchObject([{ email: KEN, name: 'Ken Ito', via: 'google' }])
    // Used: the ticket opens nothing more.
    expect((await finish(r, a, { ticket: held.ticket, name: 'Someone Else' })).body).toEqual({ state: 'expired' })
    expect(r.google.calls.length).toBe(calls)
    // An account with no name at all is asked for one.
    const none = await signIn(r, a, 'microsoft', msKen({ sub: 'm-ana', email: 'ana@acme.com', name: undefined }))
    expect(none).toMatchObject({ state: 'noname' })
    // A name another person on the link holds.
    expect((await finish(r, a, { ticket: none.ticket, name: 'KEN ITO' })).body).toMatchObject({ state: 'name' })
    expect((await finish(r, a, { ticket: none.ticket, name: 'Ana Ruiz' })).body).toMatchObject({ state: 'ok' })
  })

  it('a held proof lets in once: of two names sent at the same moment one finds no ticket', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const held = await signIn(r, a, 'google', ken({ name: 'Landon Hale' }))
    expect(held).toMatchObject({ state: 'name' })
    // The door is held shut while both submissions are in: each must have taken its turn at the ticket by then.
    const admit = r.rt.admit.bind(r.rt)
    let admissions = 0
    let open = (): void => undefined
    const gate = new Promise<void>((resolve) => (open = resolve))
    r.rt.admit = async (...args) => {
      admissions++
      await gate
      return admit(...args)
    }
    const both = [finish(r, a, { ticket: held.ticket, name: 'Ken Ito' }), finish(r, a, { ticket: held.ticket, name: 'Kenneth Ito' })]
    // The second has answered before the first is through the door.
    const first = await Promise.race(both)
    expect(first.body).toEqual({ state: 'expired' })
    expect(admissions).toBe(1)
    open()
    const answers = (await Promise.all(both)).map((b) => b.body.state).sort()
    expect(answers).toEqual(['expired', 'ok'])
    expect(admissions).toBe(1)
    expect(people(r, a).length).toBe(1)
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM work_guest_sessions').get()).toEqual({ n: 1 })
    // Used: nothing more opens with it.
    expect((await finish(r, a, { ticket: held.ticket, name: 'Someone Else' })).body).toEqual({ state: 'expired' })
    expect(admissions).toBe(1)
  })

  it('a held proof lasts ten minutes and eight names, and a name refused puts it back as it was', async () => {
    const r = await rig()
    const a = await make(r, acme)
    let now = Date.now()
    r.rt.clock = () => now
    const held = await signIn(r, a, 'google', ken({ name: 'Landon Hale' }))
    // A name that is his again, late in the ten minutes: asked again, and the end does not move.
    now += SIGNIN_MS - 1000
    expect((await finish(r, a, { ticket: held.ticket, name: 'landon hale' })).body).toEqual({ state: 'name', ticket: held.ticket })
    now += 999
    expect((await finish(r, a, { ticket: held.ticket, name: 'LANDON HALE' })).body).toEqual({ state: 'name', ticket: held.ticket })
    // Ten minutes from the proof, whatever was tried meanwhile: gone, with a good name too.
    now += 1
    expect((await finish(r, a, { ticket: held.ticket, name: 'Ken Ito' })).body).toEqual({ state: 'expired' })
    expect(people(r, a)).toEqual([])
    // Eight names tried, and no ninth, however good.
    const again = await signIn(r, a, 'google', ken({ name: 'Landon Hale' }))
    for (let i = 0; i < 8; i++) expect((await finish(r, a, { ticket: again.ticket, name: i % 2 ? 'Landon Hale' : ' ' })).body.state, `name ${i}`).toMatch(/^(name|noname)$/)
    expect((await finish(r, a, { ticket: again.ticket, name: 'Ken Ito' })).body).toEqual({ state: 'expired' })
    expect((await finish(r, a, { ticket: again.ticket, name: 'Ken Ito' })).body).toEqual({ state: 'expired' })
    expect(people(r, a)).toEqual([])
    // The eighth name itself may be the good one.
    const last = await signIn(r, a, 'google', ken({ name: 'Landon Hale' }))
    for (let i = 0; i < 7; i++) await finish(r, a, { ticket: last.ticket, name: 'Landon Hale' })
    expect((await finish(r, a, { ticket: last.ticket, name: 'Ken Ito' })).body).toMatchObject({ state: 'ok' })
  })

  it('a held proof is judged against the rule as it stands when the name comes: Google’s hd under a rule made a domain rule meanwhile', async () => {
    const r = await rig()
    // Named people, one of them a Gmail address: Google vouches for it with no hd.
    const a = await make(r, named('ken@gmail.com', KEN))
    const held = await signIn(r, a, 'google', ken({ email: 'ken@gmail.com', hd: undefined, name: 'Landon Hale' }))
    const managed = await signIn(r, a, 'google', ken({ name: 'Landon Hale' }))
    expect([held.state, managed.state]).toEqual(['name', 'name'])
    // He makes it a domain rule while both proofs are held.
    await r.rt.setAccess(a.id, acme)
    // The account no organisation of the rule manages is refused at the door, as a fresh sign-in would be.
    expect((await finish(r, a, { ticket: held.ticket, name: 'Ken G' })).body).toEqual({ state: 'unverified' })
    expect((await finish(r, a, { ticket: held.ticket, name: 'Ken G' })).body).toEqual({ state: 'expired' })
    // The one acme.com manages still gets in.
    expect((await finish(r, a, { ticket: managed.ticket, name: 'Ken Ito' })).body).toMatchObject({ state: 'ok' })
    expect(people(r, a).map((p) => p.email)).toEqual([KEN])
  })

  it('a held proof stops when he turns its way off', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const held = await signIn(r, a, 'google', ken({ name: 'Landon Hale' }))
    const other = await signIn(r, a, 'microsoft', msKen({ sub: 'm-ana', email: 'ana@acme.com', name: 'Landon Hale' }))
    await handle(r, 'work.guests.signin.set', { way: 'google', clientId: '' })
    expect((await finish(r, a, { ticket: held.ticket, name: 'Ken Ito' })).body).toEqual({ state: 'failed' })
    // Gone for good, the way turned on again or not; the other way's held proof is untouched.
    await handle(r, 'work.guests.signin.set', { way: 'google', clientId: GOOGLE_ID, secret: GOOGLE_SECRET })
    expect((await finish(r, a, { ticket: held.ticket, name: 'Ken Ito' })).body).toEqual({ state: 'expired' })
    expect((await finish(r, a, { ticket: other.ticket, name: 'Ana Ruiz' })).body).toMatchObject({ state: 'ok' })
    expect(people(r, a).map((p) => p.name)).toEqual(['Ana Ruiz'])
  })

  it('the sign-in routes ask main for nothing a caller has no right to, and hold a caller to its limits', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const b = await make(r, null, doc(OTHER))
    r.asks.length = 0
    const gone = { error: 'gone' }
    // A wrong secret, a link with no rule, no link at all: the one answer of every guest call.
    for (const [id, secret] of [[a.id, 'x'.repeat(43)], [a.id, b.secret], [b.id, b.secret], ['nosuchlink', a.secret]] as const) {
      expect((await post(r, `/g/${id}/who/start`, { secret, way: 'google' })).body, id).toEqual(gone)
      expect((await post(r, `/g/${id}/who/finish`, { secret, state: 's'.repeat(43), code: 'c' })).body, id).toEqual(gone)
      expect((await post(r, `/g/${id}/who/finish`, { secret, ticket: 's'.repeat(43), name: 'Ken' })).body, id).toEqual(gone)
    }
    expect(SIGNINS.size).toBe(0)
    LIMITS.failures.clear()
    for (const path of ['/who/start', '/who/finish']) {
      expect((await fetch(`${r.base}/g/${a.id}${path}`)).status).toBe(405)
      expect((await post(r, `/g/${a.id}${path}`, { secret: a.secret, way: 'google', state: 's'.repeat(43), code: 'c' }, { Origin: 'https://evil.example' })).status).toBe(403)
    }
    // What is not the shape of an ask.
    for (const way of ['code', 'hub', 'facebook', '', 7, undefined]) expect((await post(r, `/g/${a.id}/who/start`, { secret: a.secret, way })).status, String(way)).toBe(400)
    for (const bad of [{ state: 'short', code: 'c' }, { state: 's'.repeat(43) }, { state: 's'.repeat(43), code: '' }, { state: 's'.repeat(43), code: 'c'.repeat(4097) }, { ticket: 'short', name: 'Ken' }, { ticket: 't'.repeat(43) }, { ticket: 't'.repeat(43), name: 'x'.repeat(201) }, {}]) {
      expect((await finish(r, a, bad)).status, JSON.stringify(bad).slice(0, 40)).toBe(400)
    }
    expect(r.asks).toEqual([])
    // Ten starts a caller in ten minutes; another caller is not held by it.
    for (let i = 0; i < 10; i++) expect((await start(r, a, 'google', '203.0.113.5')).status, `start ${i}`).toBe(200)
    expect(await start(r, a, 'google', '203.0.113.5')).toMatchObject({ status: 429, body: { error: 'Too many sign-ins started from here. Try again in a few minutes.' } })
    expect((await start(r, a, 'microsoft', '203.0.113.6')).status).toBe(200)
    expect(SIGNINS.size).toBe(11)
    // A start asks main nothing: the state is this process's own.
    expect(r.asks).toEqual([])
  })

  it('main out of reach lets nobody in and spends the state', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const went = await away(r, a, 'google', ken())
    const answer = r.rt.answerAsk.bind(r.rt)
    r.rt.answerAsk = async () => {
      throw new Error('the supervisor is restarting')
    }
    expect((await finish(r, a, { state: went.state, code: went.code })).body).toEqual({ state: 'failed' })
    r.rt.answerAsk = answer
    expect((await finish(r, a, { state: went.state, code: went.code })).body).toEqual({ state: 'expired' })
    expect(people(r, a)).toEqual([])
  })
})

describe('sign-in is dark until he sets it', () => {
  it('with no client pasted nothing of it shows: no way at the gate, no start, no callback address', async () => {
    const r = await rig([])
    const a = await make(r, acme)
    expect((await post(r, `/g/${a.id}/open`, { secret: a.secret })).body).toMatchObject({ error: 'who', ways: ['code'] })
    expect(r.sent.at(-1)!.find((l) => l.linkId === a.id)!.guest).not.toHaveProperty('signin')
    expect(await start(r, a, 'google')).toMatchObject({ status: 409 })
    expect((await fetch(`${r.base}/g/auth/callback?state=x&code=y`)).status).toBe(404)
    expect(SIGNINS.size).toBe(0)
    // An id with no secret is not a way; nor is a secret whose id was taken off.
    await expect(handle(r, 'work.guests.signin.set', { way: 'google', clientId: GOOGLE_ID })).rejects.toThrow('Paste the client secret too.')
    expect(r.rt.signinWays()).toEqual([])
    // Pasted: the way is on at once, for the links already made.
    await handle(r, 'work.guests.signin.set', { way: 'google', clientId: GOOGLE_ID, secret: GOOGLE_SECRET })
    expect((await post(r, `/g/${a.id}/open`, { secret: a.secret })).body).toMatchObject({ ways: ['code', 'google'] })
    expect(r.sent.at(-1)!.find((l) => l.linkId === a.id)!.guest!.signin).toEqual({ redirect: `${r.base}/g/auth/callback`, clients: { google: GOOGLE_ID } })
    expect(await start(r, a, 'microsoft')).toMatchObject({ status: 409 })
    const page = await fetch(`${r.base}/g/auth/callback?state=x&code=y`)
    expect(page.status).toBe(200)
    expect(page.headers.get('referrer-policy')).toBe('no-referrer')
    expect(page.headers.get('cache-control')).toBe('no-store')
    expect((await fetch(`${r.base}/g/auth/callback`, { method: 'POST' })).status).toBe(405)
    expect(await signIn(r, a, 'google', ken())).toMatchObject({ state: 'ok' })
    // Taken off (an empty id): dark again, the secret forgotten, and a sign-in on its way back finds no client.
    const went = await away(r, a, 'google', ken({ sub: 'g-ana', email: 'ana@acme.com', name: 'Ana Ruiz' }))
    await handle(r, 'work.guests.signin.set', { way: 'google', clientId: '' })
    expect(r.secrets.held.size).toBe(0)
    expect((await post(r, `/g/${a.id}/open`, { secret: a.secret })).body).toMatchObject({ ways: ['code'] })
    expect((await finish(r, a, { state: went.state, code: went.code })).body).toEqual({ state: 'failed' })
    expect((await fetch(`${r.base}/g/auth/callback`)).status).toBe(404)
    expect(people(r, a).length).toBe(1)
  })

  it('guest pages with no origin of their own offer no sign-in, and no client is taken', async () => {
    const r = await rig()
    r.db.prepare('DELETE FROM settings WHERE key = ?').run(GUEST_ORIGIN_SETTING)
    expect(r.rt.signinWays()).toEqual([])
    expect(r.rt.signinGet().redirect).toBeNull()
    await expect(r.rt.signinSet({ way: 'google', clientId: GOOGLE_ID, secret: GOOGLE_SECRET })).rejects.toThrow('Guest pages have no address of their own on this computer. Nothing changed.')
    // Taking one off is still his to do.
    await r.rt.signinSet({ way: 'google', clientId: '' })
    expect(r.secrets.held.has('google')).toBe(false)
  })

  it('a thread is told how its link’s guests prove an address as this computer reports it: a mailed code only where one can go', async () => {
    const r = await rig()
    const tool = guestsTools.find((t) => t.name === 'guest_link')!
    const ctx = { ...r.ctx, sessionId: 't1', scope: { sector: 'life', workspaceId: null }, canvas: { paneOf: (id: string) => id }, host: 'env_box' } as never
    const say = async (args: Record<string, unknown>) => ((await tool.run({ docId: DOC, name: 'The Acme team', role: 'view', days: 7, ...args }, ctx)).content as { text: string }[])[0]!.text
    const noMail = { ready: async () => ({ ready: false, why: 'account' }) as const, send: async () => ({ unavailable: 'account' }) as const, state: async () => 'failed' as const }
    const mail = r.rt.mailer
    // Both: a code and the sign-ins he turned on, and the code's wait on his Send.
    expect(await say({ domain: 'acme.com' })).toContain(' It opens for anyone at acme.com, each after proving their address by a mailed code, or by signing in with Google or Microsoft; no code is mailed until he sends the link.')
    // Sign-in alone, on a job with no mail account: no code is promised, and no wait on a mail that never goes.
    // (Another item: whether a job can mail is kept a minute an item.)
    r.rt.mailer = noMail
    const alone = await say({ docId: OTHER, emails: [KEN], name: 'Ken Ito' })
    expect(alone).toContain(' It opens for ken@acme.com, each after proving their address by signing in with Google or Microsoft.')
    expect(alone).not.toMatch(/mailed|code/)
    // A code alone.
    r.rt.mailer = mail
    await r.rt.signinSet({ way: 'google', clientId: '' })
    await r.rt.signinSet({ way: 'microsoft', clientId: '' })
    expect(await say({ domain: 'acme.com', name: 'Acme again' })).toContain(' It opens for anyone at acme.com, each after proving their address by a mailed code; no code is mailed until he sends the link.')
    // No rule: nothing is said of proving anything.
    const plain = await say({ name: 'Anyone' })
    expect(plain).not.toMatch(/proving|mailed/)
    // The tool's own words promise no mail either: a way of proving, whichever the computer has.
    const described = `${tool.description} ${JSON.stringify((tool.input as unknown as { shape: Record<string, { description?: string }> }).shape.emails.description)} ${guests.preamble!({} as never)}`
    expect(described).not.toMatch(/mails each visitor|after a mailed code|with a mailed code\./)
    expect(described).toContain('prove their address')
    // The clause itself, by what is reported.
    expect(provingWords(['code'])).toBe('proving their address by a mailed code')
    expect(provingWords(['google'])).toBe('proving their address by signing in with Google')
    expect(provingWords(['code', 'microsoft'])).toBe('proving their address by a mailed code, or by signing in with Microsoft')
    expect(provingWords(['code', 'google', 'microsoft', 'hub'])).toBe('proving their address by a mailed code, or by signing in with Google or Microsoft')
    for (const none of [[], undefined, null, ['hub'] as const]) expect(provingWords(none)).toBe('proving their address')
  })

  it('a gate with a sign-in on can stand where no code can be mailed', async () => {
    const r = await rig(['google'])
    r.rt.mailer = { ready: async () => ({ ready: false, why: 'account' }), send: async () => ({ unavailable: 'account' }), state: async () => 'failed' }
    const a = await make(r, acme)
    expect((await post(r, `/g/${a.id}/open`, { secret: a.secret })).body).toMatchObject({ ways: ['google'] })
    expect(await signIn(r, a, 'google', ken())).toMatchObject({ state: 'ok' })
  })
})

describe('the client’s secret', () => {
  it('is never read back, never in what the service is told, never in a settings row', async () => {
    const r = await rig()
    const a = await make(r, acme)
    await signIn(r, a, 'google', ken())
    const got = (await handle(r, 'work.guests.signin.get', {})).result as GuestSigninSettings
    expect(got).toEqual({ redirect: `${r.base}/g/auth/callback`, google: { clientId: GOOGLE_ID, secretSet: true }, microsoft: { clientId: MS_ID, secretSet: true } })
    const set = (await handle(r, 'work.guests.signin.set', { way: 'microsoft', clientId: MS_ID, secret: `${MS_SECRET}2` })).result
    const everywhere = JSON.stringify([got, set, r.config, r.sent, r.asks, r.db.prepare('SELECT key, value FROM settings').all(), r.db.prepare('SELECT * FROM work_guest_links').all(), r.db.prepare('SELECT * FROM work_guest_people').all(), await post(r, `/g/${a.id}/open`, { secret: a.secret }), await start(r, a, 'google'), r.logs])
    for (const secret of [GOOGLE_SECRET, MS_SECRET, `${MS_SECRET}2`]) expect(everywhere).not.toContain(secret)
    // The client id is a row of this host's settings; the secret is in the vault's seam alone.
    expect(r.db.prepare('SELECT value FROM settings WHERE key = ?').get(signinIdSetting('google'))).toEqual({ value: GOOGLE_ID })
    expect(r.secrets.held.get('microsoft')).toBe(`${MS_SECRET}2`)
    // The same id saved again with no secret keeps the one kept.
    await handle(r, 'work.guests.signin.set', { way: 'google', clientId: GOOGLE_ID })
    expect(r.secrets.held.get('google')).toBe(GOOGLE_SECRET)
    // A new id is another client: it never rides on the secret kept for the one before it.
    await expect(handle(r, 'work.guests.signin.set', { way: 'google', clientId: `other-${GOOGLE_ID}` })).rejects.toThrow('Paste the client secret too.')
    expect(r.db.prepare('SELECT value FROM settings WHERE key = ?').get(signinIdSetting('google'))).toEqual({ value: GOOGLE_ID })
    await handle(r, 'work.guests.signin.set', { way: 'google', clientId: `other-${GOOGLE_ID}`, secret: `${GOOGLE_SECRET}-other` })
    expect(r.secrets.held.get('google')).toBe(`${GOOGLE_SECRET}-other`)
    await handle(r, 'work.guests.signin.set', { way: 'google', clientId: GOOGLE_ID, secret: GOOGLE_SECRET })
    // What is no id, or no secret, is refused in words, and nothing is kept of it.
    await expect(handle(r, 'work.guests.signin.set', { way: 'google', clientId: 'has spaces' })).rejects.toThrow('That is not a client ID.')
    await expect(handle(r, 'work.guests.signin.set', { way: 'google', clientId: GOOGLE_ID, secret: 'two words' })).rejects.toThrow('That is not a client secret.')
    expect(r.secrets.held.get('google')).toBe(GOOGLE_SECRET)
  })

  it('is read from the vault once a pass over the links, however many links ask who their guest is', async () => {
    const r = await rig()
    for (let i = 0; i < 6; i++) await make(r, acme, doc(i % 2 ? OTHER : DOC))
    let reads = 0
    const get = r.secrets.get
    r.secrets.get = (way) => (reads++, get(way))
    await r.rt.sync()
    // One read a way that has a client, whatever the links.
    expect(reads).toBe(2)
    expect(r.sent.at(-1)!.filter((l) => l.guest?.ways?.includes('google') && l.guest.ways.includes('microsoft')).length).toBe(6)
  })

  it('is his alone to set and to ask after: never a thread, a key that speaks for a model, or a key that may not manage', async () => {
    const r = await rig([])
    const thread = { kind: 'model', caps: [], sessionId: 't1' } as Caller
    const mcp = { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'mcp', keyId: 'k1' } as never
    const phone = { kind: 'remote', caps: ['read', 'operate', 'approve'], audience: 'ui', keyId: 'k2' } as never
    const set = { way: 'google', clientId: 'evil-client.apps.googleusercontent.com', secret: 'a-secret-of-their-own-0123' }
    await expect(handle(r, 'work.guests.signin.get', {}, thread)).rejects.toThrow('Only the owner changes a guest link')
    await expect(handle(r, 'work.guests.signin.set', set, thread)).rejects.toThrow('Only the owner changes a guest link')
    for (const by of [mcp, phone]) {
      await expect(handle(r, 'work.guests.signin.get', {}, by)).rejects.toThrow(SIGNIN_HIS)
      await expect(handle(r, 'work.guests.signin.set', set, by)).rejects.toThrow(SIGNIN_HIS)
    }
    expect(r.secrets.held.size).toBe(0)
    expect(r.rt.signinWays()).toEqual([])
    // His own window on another computer of his sets it.
    const his = { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'ui', keyId: 'k3' } as never
    expect(((await handle(r, 'work.guests.signin.set', { way: 'google', clientId: GOOGLE_ID, secret: GOOGLE_SECRET }, his)).result as GuestSigninSettings).google).toEqual({ clientId: GOOGLE_ID, secretSet: true })
  })

  it('a thread reads the rule and a count of people, never who signed in', async () => {
    const r = await rig()
    const a = await make(r, acme)
    await signIn(r, a, 'google', ken())
    const thread = { kind: 'model', caps: [], sessionId: 't1' } as Caller
    const rows = (await handle(r, 'work.guests.list', {}, thread)).result as GuestLinkRow[]
    expect(rows.find((l) => l.id === a.id)).toMatchObject({ access: acme, peopleCount: 1 })
    expect(JSON.stringify(rows)).not.toMatch(/ken@acme|Ken Ito|google|g-ken/)
  })
})

describe('Google’s picture', () => {
  it('is fetched once by main, kept on the person and served by its tag', async () => {
    const r = await rig()
    const a = await make(r, acme)
    r.google.files.set('/a/photo', { type: 'image/png', bytes: PNG })
    // The pass comes back without waiting on the picture: a picture host that never answers delays nobody.
    let release = (): void => undefined
    const slow = new Promise<void>((resolve) => (release = resolve))
    const fetchFn = (r.rt as unknown as { fetchFn: typeof fetch }).fetchFn
    ;(r.rt as unknown as { fetchFn: typeof fetch }).fetchFn = async (input, init) => (String(input).includes('/a/photo') ? (await slow, fetchFn(input, init)) : fetchFn(input, init))
    expect(await signIn(r, a, 'google', ken({ picture: `${r.google.url}/a/photo` }))).toMatchObject({ state: 'ok' })
    expect(people(r, a)[0]!.pictureTag).toBeNull()
    release()
    await r.rt.picturesSettled()
    const person = people(r, a)[0]!
    expect(person.pictureTag).toMatch(/^[A-Za-z0-9_-]{24}$/)
    // The service was told the tag with the person's name: presence names the address, and the route serves the bytes.
    expect(r.sent.at(-1)!.find((l) => l.linkId === a.id)!.guest!.people).toEqual({ [person.id]: { name: 'Ken Ito', face: person.pictureTag } })
    const face = await fetch(`${r.base}/g/${a.id}/face/${person.pictureTag}`)
    expect(face.status).toBe(200)
    expect(face.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await face.arrayBuffer()).equals(PNG)).toBe(true)
    // Signing in again with the same picture address fetches nothing: the picture they wear came from it.
    expect(r.google.fileReads['/a/photo']).toBe(1)
    expect(await signIn(r, a, 'google', ken({ picture: `${r.google.url}/a/photo` }))).toMatchObject({ state: 'ok' })
    await r.rt.picturesSettled()
    expect(r.google.fileReads['/a/photo']).toBe(1)
    expect(people(r, a)[0]!.pictureTag).toBe(person.pictureTag)
    // A new address is a new picture, under a new tag.
    r.google.files.set('/a/photo2', { type: 'image/png', bytes: PNG })
    expect(await signIn(r, a, 'google', ken({ picture: `${r.google.url}/a/photo2` }))).toMatchObject({ state: 'ok' })
    await r.rt.picturesSettled()
    const next = people(r, a)[0]!.pictureTag
    expect(next).not.toBe(person.pictureTag)
    // A later sign-in whose picture cannot be fetched leaves the one they had.
    expect(await signIn(r, a, 'google', ken({ picture: `${r.google.url}/gone` }))).toMatchObject({ state: 'ok' })
    await r.rt.picturesSettled()
    expect(people(r, a)[0]!.pictureTag).toBe(next)
    // Microsoft gives none, and a mailed code gives none.
    expect(await signIn(r, a, 'microsoft', msKen({ sub: 'm-ana', email: 'ana@acme.com', name: 'Ana Ruiz', picture: `${r.google.url}/a/photo` }))).toMatchObject({ state: 'ok' })
    await r.rt.picturesSettled()
    expect(people(r, a).find((p) => p.name === 'Ana Ruiz')!.pictureTag).toBeNull()
  })

  it('is one request a person at a time: the same address is shared, and an older answer that lands last is dropped', async () => {
    const r = await rig()
    const a = await make(r, acme)
    const OTHER_PNG = Buffer.concat([PNG, Buffer.from([0])])
    r.google.files.set('/old', { type: 'image/png', bytes: PNG })
    r.google.files.set('/new', { type: 'image/png', bytes: OTHER_PNG })
    // Each picture fetch is held until let go, in whatever order the test picks.
    const going: Record<string, () => void> = {}
    const rt = r.rt as unknown as { fetchFn: typeof fetch }
    const fetchFn = rt.fetchFn
    rt.fetchFn = async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/old' || path === '/new') await new Promise<void>((resolve) => (going[path] = resolve))
      return fetchFn(input, init)
    }
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 200 && !ok(); i++) await new Promise((res) => setTimeout(res, 5))
      expect(ok()).toBe(true)
    }
    // Two sign-ins with the same picture address, the first fetch still out: one request.
    expect(await signIn(r, a, 'google', ken({ picture: `${r.google.url}/old` }))).toMatchObject({ state: 'ok' })
    expect(await signIn(r, a, 'google', ken({ picture: `${r.google.url}/old` }))).toMatchObject({ state: 'ok' })
    await until(() => !!going['/old'])
    // A third, with a new address, while the old one is still out.
    expect(await signIn(r, a, 'google', ken({ picture: `${r.google.url}/new` }))).toMatchObject({ state: 'ok' })
    await until(() => !!going['/new'])
    // The new picture lands first, the old one last: the old answer is nobody's any more.
    going['/new']!()
    await until(() => people(r, a)[0]!.pictureTag !== null)
    const tag = people(r, a)[0]!.pictureTag!
    going['/old']!()
    await r.rt.picturesSettled()
    expect(people(r, a)[0]!.pictureTag).toBe(tag)
    expect(Buffer.from(r.rt.store.picture(a.id, people(r, a)[0]!.id, tag)!.bytes).equals(OTHER_PNG)).toBe(true)
    expect(r.google.fileReads).toMatchObject({ '/old': 1, '/new': 1 })
  })

  it('comes only from Google’s own picture host, over https', () => {
    for (const ok of ['https://lh3.googleusercontent.com/a/abc=s96-c', 'https://googleusercontent.com/x']) expect(googlePicture(new URL(ok)), ok).toBe(true)
    for (const bad of ['http://lh3.googleusercontent.com/a/abc', 'https://lh3.googleusercontent.com.evil.com/a', 'https://evilgoogleusercontent.com/a', 'https://user:pass@lh3.googleusercontent.com/a', 'https://lh3.googleusercontent.com:8443/a', 'https://127.0.0.1/a', 'file:///etc/passwd', 'data:image/png;base64,AAAA']) {
      expect(googlePicture(new URL(bad)), bad).toBe(false)
    }
  })

  it('is no picture when it is elsewhere, redirects, is no image a page may draw, or is too large', async () => {
    const r = await rig()
    const p = r.google
    p.files.set('/ok', { type: 'image/png', bytes: PNG })
    p.files.set('/svg', { type: 'image/svg+xml', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') })
    p.files.set('/html', { type: 'text/html', bytes: Buffer.from('<script>alert(1)</script>') })
    p.files.set('/moved', { to: `${p.url}/ok` })
    p.files.set('/big', { type: 'image/png', bytes: Buffer.alloc(2 * 1024 * 1024 + 1, 1) })
    p.files.set('/empty', { type: 'image/png', bytes: Buffer.alloc(0) })
    const allowed = (url: URL): boolean => url.origin === p.url
    expect(await fetchPicture(`${p.url}/ok`, { allowed })).toEqual({ type: 'image/png', bytes: PNG })
    for (const path of ['/svg', '/html', '/moved', '/big', '/empty', '/nothing']) expect(await fetchPicture(`${p.url}${path}`, { allowed }), path).toBeNull()
    // An address the provider's rule does not allow is never fetched at all.
    let asked = 0
    const counting = (async () => (asked++, new Response(PNG, { headers: { 'content-type': 'image/png' } }))) as unknown as typeof fetch
    expect(await fetchPicture(`${p.url}/ok`, { allowed: googlePicture, fetch: counting })).toBeNull()
    expect(await fetchPicture('not an address', { allowed: () => true, fetch: counting })).toBeNull()
    expect(asked).toBe(0)
    // A body longer than it claimed is dropped whole.
    const lying = (async () => new Response(new Blob([Buffer.alloc(3 * 1024 * 1024, 1)]).stream(), { headers: { 'content-type': 'image/jpeg', 'content-length': '10' } })) as unknown as typeof fetch
    expect(await fetchPicture('https://lh3.googleusercontent.com/a', { allowed: googlePicture, fetch: lying })).toBeNull()
    // A sign-in whose picture is none of these still lets the person in, with no picture.
    const a = await make(r, acme)
    expect(await signIn(r, a, 'google', ken({ picture: `${p.url}/svg` }))).toMatchObject({ state: 'ok' })
    await r.rt.picturesSettled()
    expect(p.fileReads['/svg']).toBe(2)
    expect(people(r, a)[0]!.pictureTag).toBeNull()
  })
})
