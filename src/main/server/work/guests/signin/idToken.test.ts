import { describe, expect, it } from 'vitest'
import { fixtureKey, hmacToken, signToken, type FixtureKey } from './fakeProvider'
import { FRESH_MS, IdTokenError, JWKS_AGAIN_MS, JWKS_GRACE_MS, JWKS_KEPT_MS, JwksCache, SKEW_MS, verifyIdToken, type IdTokenChecks } from './idToken'

/*
 * An id token checked by hand (docs/agents/work-guests.md "Sign-in"; the attack table's row "A token signed for
 * another app, a wrong issuer, a stale nonce, `alg` not RS256"). The keys are made here: no provider is reached.
 */

const ISS = 'https://issuer.example'
const AUD = 'our-client.apps.example'
const JWKS = 'https://issuer.example/keys'
const NOW = Date.UTC(2026, 11, 18, 12)
const sec = (ms: number): number => Math.floor(ms / 1000)

/** A provider's key address, answering the keys it is given and counting its reads. */
function published(keys: () => FixtureKey[], o: { now?: () => number; fail?: () => boolean } = {}) {
  const reads = { n: 0 }
  const fetchFn = (async (url: string) => {
    reads.n++
    if (o.fail?.()) return new Response('down', { status: 503 })
    expect(url).toBe(JWKS)
    return new Response(JSON.stringify({ keys: keys().map((k) => k.jwk) }), { status: 200 })
  }) as unknown as typeof fetch
  return { reads, jwks: new JwksCache(fetchFn, o.now ?? (() => NOW)) }
}

const key = fixtureKey()
const good = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ iss: ISS, aud: AUD, iat: sec(NOW), exp: sec(NOW) + 3600, nonce: 'n-1', sub: 'u1', email: 'ken@acme.com', ...over })
const checks = (over: Partial<IdTokenChecks> = {}): IdTokenChecks => ({ jwksUrl: JWKS, jwks: published(() => [key]).jwks, issuer: (iss) => iss === ISS, audience: AUD, nonce: 'n-1', now: () => NOW, ...over })
const fault = async (token: string, over: Partial<IdTokenChecks> = {}): Promise<string> => {
  try {
    await verifyIdToken(token, checks(over))
    return 'passed'
  } catch (err) {
    return err instanceof IdTokenError ? err.why : `threw ${String(err)}`
  }
}

describe('an id token', () => {
  it('signed by the provider, for this app, in time and with this sign-in’s nonce, gives its claims', async () => {
    const claims = await verifyIdToken(signToken(key, good({ email_verified: true })), checks())
    expect(claims).toMatchObject({ iss: ISS, aud: AUD, email: 'ken@acme.com', email_verified: true, nonce: 'n-1' })
    // An audience as a list of one is this app's too, with or without this app named as the authorised party.
    expect(await fault(signToken(key, good({ aud: [AUD] })))).toBe('passed')
    expect(await fault(signToken(key, good({ aud: [AUD], azp: AUD })))).toBe('passed')
  })

  it('is refused unless its algorithm is RS256', async () => {
    // `none`, a shared-secret algorithm keyed with the public key, and another RSA hash: each is refused before any key is read.
    const p = published(() => [key])
    const head = (alg: string): string => `${Buffer.from(JSON.stringify({ alg, kid: key.kid })).toString('base64url')}.${Buffer.from(JSON.stringify(good())).toString('base64url')}`
    expect(await fault(`${head('none')}.AA`, { jwks: p.jwks })).toBe('alg')
    expect(await fault(hmacToken(key, good()), { jwks: p.jwks })).toBe('alg')
    expect(await fault(signToken(key, good(), { alg: 'RS384' }), { jwks: p.jwks })).toBe('alg')
    expect(await fault(signToken(key, good(), { alg: 'PS256' }), { jwks: p.jwks })).toBe('alg')
    expect(p.reads.n).toBe(0)
  })

  it('signed for another app is refused', async () => {
    expect(await fault(signToken(key, good({ aud: 'another-app' })))).toBe('aud')
    expect(await fault(signToken(key, good({ aud: ['another-app'] })))).toBe('aud')
    // This app trusts no second audience: a token that names one beside ours is refused, whoever it was issued to.
    expect(await fault(signToken(key, good({ aud: [AUD, 'another-app'] })))).toBe('aud')
    expect(await fault(signToken(key, good({ aud: [AUD, 'another-app'], azp: 'another-app' })))).toBe('aud')
    expect(await fault(signToken(key, good({ aud: [AUD, 'another-app'], azp: AUD })))).toBe('aud')
    expect(await fault(signToken(key, good({ aud: [AUD, AUD] })))).toBe('aud')
    expect(await fault(signToken(key, good({ aud: [] })))).toBe('aud')
    expect(await fault(signToken(key, good({ azp: 'another-app' })))).toBe('aud')
    expect(await fault(signToken(key, good({ aud: undefined })))).toBe('aud')
  })

  it('from a wrong issuer is refused', async () => {
    expect(await fault(signToken(key, good({ iss: 'https://issuer.example.evil.com' })))).toBe('iss')
    expect(await fault(signToken(key, good({ iss: undefined })))).toBe('iss')
    expect(await fault(signToken(key, good({ iss: 7 })))).toBe('iss')
  })

  it('with a stale nonce, or none, is refused', async () => {
    expect(await fault(signToken(key, good({ nonce: 'n-0' })))).toBe('nonce')
    expect(await fault(signToken(key, good({ nonce: undefined })))).toBe('nonce')
    // A sign-in started with no nonce checks nothing: refused, never passed.
    expect(await fault(signToken(key, good({ nonce: '' })), { nonce: '' })).toBe('nonce')
  })

  it('past its end, from the future, or issued long ago is refused, with a minute of skew', async () => {
    expect(await fault(signToken(key, good({ exp: sec(NOW - SKEW_MS) + 1 })))).toBe('passed')
    expect(await fault(signToken(key, good({ exp: sec(NOW - SKEW_MS) - 1 })))).toBe('exp')
    expect(await fault(signToken(key, good({ exp: undefined })))).toBe('exp')
    expect(await fault(signToken(key, good({ exp: '9999999999' })))).toBe('exp')
    expect(await fault(signToken(key, good({ iat: sec(NOW + SKEW_MS) })))).toBe('passed')
    expect(await fault(signToken(key, good({ iat: sec(NOW + SKEW_MS) + 2 })))).toBe('iat')
    expect(await fault(signToken(key, good({ iat: undefined })))).toBe('iat')
    // The answer to a code traded a moment ago was issued a moment ago.
    expect(await fault(signToken(key, good({ iat: sec(NOW - FRESH_MS - SKEW_MS) - 2 })))).toBe('iat')
    // Not yet good is said as that, by its own name.
    expect(await fault(signToken(key, good({ nbf: sec(NOW + SKEW_MS) + 2 })))).toBe('nbf')
    expect(await fault(signToken(key, good({ nbf: 'soon' })))).toBe('nbf')
    expect(await fault(signToken(key, good({ nbf: sec(NOW + SKEW_MS) })))).toBe('passed')
  })

  it('signed by another key, or changed after signing, is refused', async () => {
    const other = fixtureKey(key.kid)
    expect(await fault(signToken(other, good()))).toBe('signature')
    const [h, , s] = signToken(key, good()).split('.')
    const forged = `${h}.${Buffer.from(JSON.stringify(good({ email: 'landon@acme.com' }))).toString('base64url')}.${s}`
    expect(await fault(forged)).toBe('signature')
  })

  it('that is no token is refused', async () => {
    for (const bad of ['', 'a.b', 'a.b.c.d', 'not a token', `${'x'.repeat(20_000)}.y.z`, 'e30.e30.e30', 'W10.W10.AA']) expect(await fault(bad), bad.slice(0, 12)).toMatch(/^(shape|alg)$/)
  })

  it('names a key the provider publishes: its keys are kept an hour and read once more for a key not among them', async () => {
    let now = NOW
    let keys = [key]
    const p = published(() => keys, { now: () => now })
    const at = (over: Partial<IdTokenChecks> = {}) => ({ jwks: p.jwks, now: () => now, ...over })
    const token = (k: FixtureKey) => signToken(k, good({ iat: sec(now), exp: sec(now) + 3600 }))
    expect(await fault(token(key), at())).toBe('passed')
    expect(await fault(token(key), at())).toBe('passed')
    expect(p.reads.n).toBe(1)
    // A key id nobody published, at once: refused from what is kept, and the provider is not asked again in a loop.
    const rolled = fixtureKey('k2')
    expect(await fault(token(rolled), at())).toBe('key')
    expect(await fault(token(rolled), at())).toBe('key')
    expect(p.reads.n).toBe(1)
    // The provider rolled its keys: past a minute the unknown key is looked for once more, and found.
    keys = [key, rolled]
    now += JWKS_AGAIN_MS
    expect(await fault(token(rolled), at())).toBe('passed')
    expect(p.reads.n).toBe(2)
    // Kept an hour from that read, then read again.
    now += JWKS_KEPT_MS - 1
    expect(await fault(token(key), at())).toBe('passed')
    expect(p.reads.n).toBe(2)
    now += 1
    expect(await fault(token(key), at())).toBe('passed')
    expect(p.reads.n).toBe(3)
  })

  it('a key read that fails goes on with the keys kept for some hours, and fails only with none kept', async () => {
    let now = NOW
    let down = false
    const p = published(() => [key], { now: () => now, fail: () => down })
    const at = { jwks: p.jwks, now: () => now }
    const token = () => signToken(key, good({ iat: sec(now), exp: sec(now) + 3600 }))
    expect(await fault(token(), at)).toBe('passed')
    // The hour is up and the provider's key address is down: the keys read an hour ago still judge.
    down = true
    now += JWKS_KEPT_MS
    expect(await fault(token(), at)).toBe('passed')
    expect(p.reads.n).toBe(2)
    // Not asked again inside a minute, however many sign in.
    expect(await fault(token(), at)).toBe('passed')
    expect(await fault(token(), at)).toBe('passed')
    expect(p.reads.n).toBe(2)
    now += JWKS_AGAIN_MS
    expect(await fault(token(), at)).toBe('passed')
    expect(p.reads.n).toBe(3)
    // A key id nobody kept is not vouched for by old keys.
    expect(await fault(signToken(fixtureKey('k9'), good({ iat: sec(now), exp: sec(now) + 3600 })), at)).toBe('key')
    // Past the grace the kept keys are too old to go on: refused until the provider answers.
    now = NOW + JWKS_KEPT_MS + JWKS_GRACE_MS
    expect(await fault(token(), at)).toBe('jwks')
    down = false
    now += JWKS_AGAIN_MS
    expect(await fault(token(), at)).toBe('passed')
    // With nothing kept at all, a failed read refuses at once.
    expect(await fault(signToken(key, good()), { jwks: published(() => [key], { fail: () => true }).jwks })).toBe('jwks')
  })

  it('the provider’s keys are asked for once however many sign in at the same moment, a failed first read counted too', async () => {
    let now = NOW
    // A key address that answers only when let go: each ask is held, and counted.
    const asks: { end(ok: boolean, keys?: FixtureKey[]): void }[] = []
    const fetchFn = (() => new Promise<Response>((resolve) => asks.push({ end: (ok, keys = [key]) => resolve(ok ? new Response(JSON.stringify({ keys: keys.map((k) => k.jwk) })) : new Response('down', { status: 503 })) }))) as unknown as typeof fetch
    const jwks = new JwksCache(fetchFn, () => now)
    const at = { jwks, now: () => now }
    const token = (k = key) => signToken(k, good({ iat: sec(now), exp: sec(now) + 3600 }))
    const settle = () => new Promise((r) => setTimeout(r, 5))
    // Two first reads at once: one ask, and both are judged by its answer.
    const first = [fault(token(), at), fault(token(), at)]
    await settle()
    expect(asks.length).toBe(1)
    asks[0]!.end(true)
    expect(await Promise.all(first)).toEqual(['passed', 'passed'])
    // The hour's refresh, with three waiting: one ask again.
    now += JWKS_KEPT_MS
    const hourly = [fault(token(), at), fault(token(), at), fault(token(), at)]
    await settle()
    expect(asks.length).toBe(2)
    // It fails, late: the keys read an hour ago still judge all three, and nothing newer was written over.
    asks[1]!.end(false)
    expect(await Promise.all(hourly)).toEqual(['passed', 'passed', 'passed'])
    expect(asks.length).toBe(2)
    // A key the provider rolled in is found by the next read, a minute on, and stays found: no later answer undoes it.
    const rolled = fixtureKey('k2')
    now += JWKS_AGAIN_MS
    const next = [fault(token(rolled), at), fault(token(), at)]
    await settle()
    expect(asks.length).toBe(3)
    asks[2]!.end(true, [key, rolled])
    expect(await Promise.all(next)).toEqual(['passed', 'passed'])
    expect(await fault(token(rolled), at)).toBe('passed')
    expect(asks.length).toBe(3)

    // A first read that fails, with nothing kept: refused, and the provider is not asked again inside the minute.
    const cold = new JwksCache(fetchFn, () => now)
    const failing = [fault(token(), { jwks: cold, now: () => now }), fault(token(), { jwks: cold, now: () => now })]
    await settle()
    expect(asks.length).toBe(4)
    asks[3]!.end(false)
    expect(await Promise.all(failing)).toEqual(['jwks', 'jwks'])
    expect(await fault(token(), { jwks: cold, now: () => now })).toBe('jwks')
    expect(await fault(token(), { jwks: cold, now: () => now })).toBe('jwks')
    expect(asks.length).toBe(4)
    // A minute on it is asked once more, and answers.
    now += JWKS_AGAIN_MS
    const warm = fault(token(), { jwks: cold, now: () => now })
    await settle()
    expect(asks.length).toBe(5)
    asks[4]!.end(true)
    expect(await warm).toBe('passed')
  })

  it('is refused when its signing key may not sign for its issuer, by the provider’s own rule for its keys', async () => {
    const seen: unknown[] = []
    const keyFits: IdTokenChecks['keyFits'] = (jwk, claims) => (seen.push([jwk.kid, claims.iss]), jwk.kid === 'k1' && claims.sub === 'u1')
    expect(await fault(signToken(key, good()), { keyFits })).toBe('passed')
    expect(await fault(signToken(key, good({ sub: 'u2' })), { keyFits })).toBe('key issuer')
    // Asked only of a token whose signature and issuer already hold.
    expect(seen).toEqual([['k1', ISS], ['k1', ISS]])
    expect(await fault(signToken(fixtureKey(key.kid), good()), { keyFits })).toBe('signature')
    expect(await fault(signToken(key, good({ iss: 'https://other.example' })), { keyFits })).toBe('iss')
    expect(seen.length).toBe(2)
  })

  it('is refused when the keys cannot be read, or the named key is no RS256 signing key', async () => {
    expect(await fault(signToken(key, good()), { jwks: published(() => [key], { fail: () => true }).jwks })).toBe('jwks')
    const enc = { ...key, jwk: { ...key.jwk, use: 'enc' } }
    expect(await fault(signToken(key, good()), { jwks: published(() => [enc]).jwks })).toBe('key')
    const ec = { ...key, jwk: { kty: 'EC', kid: key.kid, crv: 'P-256', x: 'x', y: 'y' } }
    expect(await fault(signToken(key, good()), { jwks: published(() => [ec]).jwks })).toBe('key')
    expect(await fault(signToken(key, good(), { kid: undefined }))).toBe('key')
  })
})
