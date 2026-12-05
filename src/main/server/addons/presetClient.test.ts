import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { accounts as coreAccounts, configure, refreshAddon, vault } from 'aliax-core'
import { ADDON_SERVICE, AddonGrantBlobSchema, grantGaps, presetRedirectUri, type AddonGrantBlob } from '@shared/addonGrant'
import { SIGNIN_EXCHANGE_REFUSED, SIGNIN_UNREADABLE } from '@shared/addonGrantWords'
import type { AddonClient, AddonSpec } from '@shared/contract-addons'
import { startFakeOAuthServer, type FakeOAuth } from '../../../../scripts/lib/fakeOAuthServer'
import { oauthFlow, refusedInBody, SignInError, type AddonOAuth, type SignInHooks } from './oauthFlow'

vi.mock('aliax-core/keychain', () => ({
  readPassword: async () => {
    throw new Error('no keychain in tests')
  },
  writePassword: async () => {}
}))

/**
 * A server shaped like Slack's MCP sign-in (measured 2026-12): no
 * registration endpoint, client_secret_post alone, every token answer an
 * HTTP 200 carrying `ok`. The add-on names a public client registered by
 * hand; it signs in on that client's localhost redirect, calls a tool,
 * rotates its refresh token through aliax-core, and reads a refused refresh
 * as refused.
 */
const ID = 'ad_slack00001'
const CLIENT_ID = '1234567890.0987654321'

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })
/** The browser: follow the authorize redirect to the callback, by the name it carries. */
const follow = vi.fn(async (url: string) => {
  const res = await fetch(url, { redirect: 'manual' })
  const location = res.headers.get('location')
  if (location) await fetch(location)
})
const hooks: SignInHooks = { step: () => {}, registered: async () => {} }
const signal = (): AbortSignal => new AbortController().signal

let fake: FakeOAuth
let client: AddonClient
let dataDir: string
beforeEach(async () => {
  const port = await freePort()
  client = { id: CLIENT_ID, port, scopes: ['channels:history', 'chat:write'] }
  fake = await startFakeOAuthServer({ slack: true, offlineAccess: false, clients: [{ id: CLIENT_ID, redirectUris: [presetRedirectUri(client)] }] })
  dataDir = mkdtempSync(join(tmpdir(), 'tc-preset-client-'))
  configure({ dataDir, fetch, secrets: { mode: 'fileKey', path: join(dataDir, 'vault.key') }, environmentId: 'env_box' })
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  follow.mockClear()
  await fake.close()
  rmSync(dataDir, { recursive: true, force: true })
})

const spec = (): AddonSpec => ({ transport: 'http', url: fake.mcpUrl, headers: [], auth: 'oauth', client })
const addon = () => ({ id: ID, name: 'slack', spec: spec() })
const signIn = (prior: AddonGrantBlob | null = null) => oauthFlow({ fetch: (url, init) => fetch(url, init), open: follow, trace: () => {} }).run({ addon: addon(), prior }, signal(), hooks)
const blobOf = (oauth: AddonOAuth): AddonGrantBlob => ({ v: 1, mintedBy: 'app', addonId: ID, fields: {}, oauth })
const stored = (): AddonOAuth => AddonGrantBlobSchema.parse(JSON.parse(vault.readSecret(ADDON_SERVICE, ID)!)).oauth!

async function whoami(accessToken: string): Promise<string> {
  const mcp = new Client({ name: 'preset-client-test', version: '1.0.0' })
  await mcp.connect(new StreamableHTTPClientTransport(new URL(fake.mcpUrl), { requestInit: { headers: { authorization: `Bearer ${accessToken}` } } }))
  try {
    const out = (await mcp.callTool({ name: 'whoami', arguments: {} })) as { content: { text: string }[] }
    return out.content[0].text
  } finally {
    await mcp.close()
  }
}

describe('an add-on with a preset client against a Slack-shaped server', () => {
  it('signs in with no registration on the localhost redirect and its own scopes, calls a tool, rotates, and a refused refresh reads as refused', async () => {
    const oauth = await signIn()
    expect(fake.events.filter((e) => e.kind === 'register')).toEqual([])
    expect(fake.events.find((e) => e.kind === 'authorize')).toMatchObject({
      ok: true,
      clientId: CLIENT_ID,
      redirectUri: `http://localhost:${client.port}/callback`,
      scope: 'channels:history chat:write'
    })
    expect(oauth).toMatchObject({ clientId: CLIENT_ID, redirectPort: client.port, accessToken: fake.accessTokens()[0], refreshToken: expect.stringMatching(/^rt_/) })
    expect(oauth).not.toHaveProperty('clientSecret')
    expect(grantGaps(spec(), blobOf(oauth))).toEqual([])

    // A call with the token.
    expect(await whoami(oauth.accessToken!)).toBe(fake.prefix(oauth.accessToken!))

    // A rotated refresh: a new pair saved, the new token answers, the spent refresh token is refused.
    coreAccounts.saveAddonGrant({ addonId: ID, nickname: 'slack', blob: JSON.stringify(blobOf(oauth)), signedIn: true })
    expect(await refreshAddon(ID, { force: true })).toMatchObject({ ok: true })
    const rotated = stored()
    expect(rotated.accessToken).toBe(fake.accessTokens()[1])
    expect(rotated.refreshToken).not.toBe(oauth.refreshToken)
    expect(await whoami(rotated.accessToken!)).toBe(fake.prefix(rotated.accessToken!))

    // A refused refresh is Slack's 200 with ok false: refused, never network, and nothing saved.
    fake.refuseRefresh(true)
    expect(await refreshAddon(ID, { force: true })).toEqual({ ok: false, reason: 'refused' })
    expect(fake.events.at(-1)).toMatchObject({ kind: 'token', grantType: 'refresh_token', ok: false })
    expect(stored().refreshToken).toBe(rotated.refreshToken)
  })

  it("a refused exchange names Slack's error word; nothing is signed in", async () => {
    fake.set({ exchangeError: true })
    const err = (await signIn().catch((e: Error) => e)) as Error
    expect(err).toBeInstanceOf(SignInError)
    expect(err.message).toBe(SIGNIN_EXCHANGE_REFUSED(new URL(fake.issuer).host, 'invalid_grant'))
    for (const secret of fake.issued()) expect(err.message.includes(secret)).toBe(false)
  })

  it('an exchange answer with an empty access token is never a grant', async () => {
    fake.set({ emptyAccessToken: true })
    await expect(signIn()).rejects.toThrow(SIGNIN_UNREADABLE(new URL(fake.issuer).host, 'exchange'))
  })

  it('a changed preset wins over the stored client of the same issuer, and the stored grant asks for a sign-in until then', async () => {
    const prior = blobOf({ ...(await signIn()), clientId: 'cl_registered', redirectPort: 51234 })
    expect(grantGaps(spec(), prior)).toEqual(['sign-in'])
    const oauth = await signIn(prior)
    expect(oauth).toMatchObject({ clientId: CLIENT_ID, redirectPort: client.port })
  })
})

describe('refusedInBody', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  it('throws for a 200 whose JSON says ok false, keeping only an OAuth-shaped error word; passes everything else on', async () => {
    await expect(refusedInBody('slack.com', json({ ok: false, error: 'invalid_code' }))).rejects.toThrow(SIGNIN_EXCHANGE_REFUSED('slack.com', 'invalid_code'))
    await expect(refusedInBody('slack.com', json({ ok: false, error: 'code <b>x</b>' }))).rejects.toThrow(SIGNIN_EXCHANGE_REFUSED('slack.com'))
    for (const res of [json({ ok: true, access_token: 'a' }), json({ error: 'invalid_grant' }, 400), new Response('ok false', { status: 200 })]) {
      expect(await refusedInBody('slack.com', res)).toBe(res)
    }
  })

})
