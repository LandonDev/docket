import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { startFakeOAuthServer, type FakeOAuth } from './fakeOAuthServer'

let fake: FakeOAuth | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  await fake?.close()
  fake = undefined
})

/** One sign-in straight at the server, answered with the token and the life it names. */
async function signIn(server: FakeOAuth): Promise<{ access_token: string; expires_in: number }> {
  const redirect = 'http://127.0.0.1:1/callback'
  const { client_id } = (await (await fetch(`${server.issuer}/register`, { method: 'POST', body: JSON.stringify({ redirect_uris: [redirect] }) })).json()) as { client_id: string }
  const challenge = createHash('sha256').update('verifier').digest('base64url')
  const q = new URLSearchParams({ client_id, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge })
  const to = (await fetch(`${server.issuer}/authorize?${q}`, { redirect: 'manual' })).headers.get('location')!
  const form = new URLSearchParams({ grant_type: 'authorization_code', client_id, redirect_uri: redirect, code: new URL(to).searchParams.get('code')!, code_verifier: 'verifier' })
  return (await (await fetch(`${server.issuer}/token`, { method: 'POST', body: form })).json()) as { access_token: string; expires_in: number }
}
const answers = async (server: FakeOAuth, token: string): Promise<boolean> =>
  (await fetch(server.mcpUrl, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status !== 401

it('takes a token past the end it named by the grace, and no longer', async () => {
  fake = await startFakeOAuthServer({ lifetimeSec: 20 })
  fake.set({ lifetimeSec: 8, graceSec: 3 })
  const from = Date.now()
  const token = await signIn(fake)
  expect(token.expires_in).toBe(8)
  const clock = vi.spyOn(Date, 'now')
  clock.mockReturnValue(from + 10_500)
  expect(await answers(fake, token.access_token)).toBe(true)
  clock.mockReturnValue(from + 13_000)
  expect(await answers(fake, token.access_token)).toBe(false)
})
