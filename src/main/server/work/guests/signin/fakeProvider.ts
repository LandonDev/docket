import { createHash, createHmac, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A sign-in provider on loopback, for tests alone (as service/fakeConvex.ts is LifeOS's): a token endpoint that
 * trades a code for an id token it signs with a key made here, and the JWKS that key is published in. It checks what
 * a real provider checks of the exchange (the client's id and secret, the redirect, PKCE's verifier against the
 * challenge the sign-in was started with), so a test proves main sends each. No test reaches a real provider.
 */

export interface FixtureKey {
  kid: string
  privateKey: KeyObject
  /** the public half as a provider publishes it */
  jwk: Record<string, unknown>
}

export function fixtureKey(kid = 'k1'): FixtureKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' } }
}

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url')

/** A token signed RS256 with a fixture key; `header` overrides what the header says (a test's lie). */
export function signToken(key: FixtureKey, claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: key.kid, ...header })
  const body = b64(claims)
  return `${head}.${body}.${createSign('RSA-SHA256').update(`${head}.${body}`).sign(key.privateKey).toString('base64url')}`
}

/** A token "signed" HS256 with the public key's own text as the secret: the old trick an RS256-only check refuses. */
export function hmacToken(key: FixtureKey, claims: Record<string, unknown>): string {
  const head = b64({ alg: 'HS256', typ: 'JWT', kid: key.kid })
  const body = b64(claims)
  return `${head}.${body}.${createHmac('sha256', JSON.stringify(key.jwk)).update(`${head}.${body}`).digest('base64url')}`
}

export interface Grant {
  /** PKCE's challenge and the nonce, as the sign-in address carried them */
  challenge: string
  nonce: string
  /** what the account's id token says */
  claims: Record<string, unknown>
  /** a token to hand back in place of the honest one, made from the honest claims */
  forge?(honest: Record<string, unknown>, key: FixtureKey): string
}

export interface FakeProvider {
  url: string
  token: string
  jwks: string
  issuer: string
  key: FixtureKey
  /** the client this provider knows */
  client: { id: string; secret: string; redirect: string }
  /** a guest signed in: the code the provider sends the browser back with */
  grant(g: Grant): string
  /** every body the token endpoint was sent, as form fields */
  calls: Record<string, string>[]
  /** how often the keys were read */
  jwksReads: number
  /** files it serves beside (a picture): path → type and bytes, or a redirect */
  files: Map<string, { type: string; bytes: Buffer } | { to: string }>
  /** how often each file was asked for */
  fileReads: Record<string, number>
  close(): Promise<void>
}

export async function startFakeProvider(client: { id: string; secret: string; redirect: string }, o: { issuer?: string; /** a field of the published key that names whose tokens it signs, as Microsoft's keys do */ keyIssuer?: string } = {}): Promise<FakeProvider> {
  const key = fixtureKey()
  if (o.keyIssuer !== undefined) key.jwk.issuer = o.keyIssuer
  const grants = new Map<string, Grant>()
  let n = 0
  const p = { key, client, calls: [], jwksReads: 0, files: new Map(), fileReads: {} } as unknown as FakeProvider
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://provider').pathname
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.method === 'GET' && path === '/jwks') {
      p.jwksReads++
      return json(200, { keys: [key.jwk] })
    }
    const file = req.method === 'GET' ? p.files.get(path) : undefined
    if (file) {
      p.fileReads[path] = (p.fileReads[path] ?? 0) + 1
      if ('to' in file) {
        res.writeHead(302, { Location: file.to })
        return res.end()
      }
      res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': String(file.bytes.byteLength) })
      return res.end(file.bytes)
    }
    if (req.method !== 'POST' || path !== '/token') return json(404, { error: 'not_found' })
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')))
      p.calls.push(form)
      const grant = grants.get(form.code ?? '')
      // A code is traded once, by the client it was made for, from where it was sent, with the verifier of its challenge.
      grants.delete(form.code ?? '')
      if (form.grant_type !== 'authorization_code' || !grant) return json(400, { error: 'invalid_grant' })
      if (form.client_id !== client.id || form.client_secret !== client.secret) return json(401, { error: 'invalid_client' })
      if (form.redirect_uri !== client.redirect) return json(400, { error: 'redirect_uri_mismatch' })
      if (createHash('sha256').update(form.code_verifier ?? '', 'ascii').digest('base64url') !== grant.challenge) return json(400, { error: 'invalid_grant' })
      const now = Math.floor(Date.now() / 1000)
      const honest = { iss: p.issuer, aud: client.id, iat: now, exp: now + 3600, nonce: grant.nonce, ...grant.claims }
      json(200, { access_token: 'unused', token_type: 'Bearer', id_token: grant.forge ? grant.forge(honest, key) : signToken(key, honest) })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  Object.assign(p, {
    url,
    token: `${url}/token`,
    jwks: `${url}/jwks`,
    issuer: o.issuer ?? url,
    grant: (g: Grant) => {
      const code = `code-${++n}-${Math.random().toString(36).slice(2)}`
      grants.set(code, g)
      return code
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return p
}
