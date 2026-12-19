import { mkdtempSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CODEX_ROUTED_ACCOUNT } from './drivers/codexSignIn'
import { PortControl } from './gatewayChild'
import { DiscoveryResponse, GatewayCore } from './gatewayCore'
import { isAccountsCheck, nameSelected, selectedAccount } from './gatewayDiscovery'
import type { AccountsState } from './gatewayWire'
import { makeCertificate, readTlsDir } from './tls'
import { Upstream } from './upstream'

const ONE = '1a4c9d2e-aaaa-bbbb-cccc-000000000001'
const TWO = '2c5bdb6f-aaaa-bbbb-cccc-000000000002'

/** One workspace as the provider lists it (recorded 2026-12-18, ids replaced). */
const workspace = (id: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  account_user_id: `user-x__${id}`,
  structure: 'personal',
  plan_type: 'prolite',
  name: null,
  profile_picture_url: null,
  account_user_role: 'account-owner',
  is_deactivated: false,
  workspace_backend_origin: 'NO_CONSTRAINT',
  account_routing_override: 'NO_CONSTRAINT',
  account_residency_region: 'no_constraint',
  can_access_with_session: true,
  enable_account_switching: true,
  is_fedramp_compliant_workspace: false,
  is_openai_internal: false,
  is_zdr: false,
  sso_connection_name: null,
  tbo_config: null,
  ...more
})

/** The answer the check gets under account 2: its workspace alone. */
const RECORDED = JSON.stringify({ accounts: [workspace(TWO)], default_account_id: TWO, account_ordering: [TWO] })

describe('nameSelected', () => {
  it('gives the default workspace the id Codex selected; the default and the ordering follow and every other field stays', () => {
    const named = nameSelected(RECORDED, ONE)
    expect(JSON.parse(named!)).toEqual({ accounts: [{ ...workspace(TWO), id: ONE }], default_account_id: ONE, account_ordering: [ONE] })
    // Same keys in the same order: the answer differs from the recorded one by the id alone.
    expect(named).toBe(RECORDED.replace(`"id":"${TWO}"`, `"id":"${ONE}"`).replace(`"default_account_id":"${TWO}"`, `"default_account_id":"${ONE}"`).replace(`["${TWO}"]`, `["${ONE}"]`))
  })

  it('leaves an answer that already names the selected account', () => {
    expect(nameSelected(RECORDED, TWO)).toBeNull()
    expect(nameSelected(JSON.stringify({ accounts: [workspace(TWO), workspace(ONE)], default_account_id: TWO }), ONE)).toBeNull()
  })

  it('names the placeholder of a computer with no Codex sign-in the same way', () => {
    const answer = JSON.parse(nameSelected(RECORDED, CODEX_ROUTED_ACCOUNT)!) as { accounts: { id: string; plan_type: string }[]; default_account_id: string; account_ordering: string[] }
    expect(answer.accounts).toEqual([{ ...workspace(TWO), id: CODEX_ROUTED_ACCOUNT }])
    expect(answer.default_account_id).toBe(CODEX_ROUTED_ACCOUNT)
    expect(answer.account_ordering).toEqual([CODEX_ROUTED_ACCOUNT])
  })

  it('leaves what it cannot read: no selected id, a body that is not JSON, another shape, no accounts', () => {
    expect(nameSelected(RECORDED, '')).toBeNull()
    expect(nameSelected('<html>502</html>', ONE)).toBeNull()
    expect(nameSelected('', ONE)).toBeNull()
    expect(nameSelected('[]', ONE)).toBeNull()
    expect(nameSelected('{"accounts":{}}', ONE)).toBeNull()
    expect(nameSelected('{"accounts":[{"id":7}]}', ONE)).toBeNull()
    expect(nameSelected('{"accounts":["x"]}', ONE)).toBeNull()
    expect(nameSelected(JSON.stringify({ accounts: [], default_account_id: null, account_ordering: [] }), ONE)).toBeNull()
  })

  it('renames only the default of two workspaces, and no id repeats', () => {
    const other = 'org-3d00aaaa'
    const answer = JSON.parse(
      nameSelected(JSON.stringify({ accounts: [workspace(other, { structure: 'workspace' }), workspace(TWO)], default_account_id: TWO, account_ordering: [other, TWO] }), ONE)!
    ) as { accounts: { id: string }[]; default_account_id: string; account_ordering: string[] }
    expect(answer.accounts).toEqual([workspace(other, { structure: 'workspace' }), { ...workspace(TWO), id: ONE }])
    expect(answer.default_account_id).toBe(ONE)
    expect(answer.account_ordering).toEqual([other, ONE])
    expect(new Set(answer.accounts.map((a) => a.id)).size).toBe(2)
  })

  it('with no default named takes the first workspace that is not deactivated, and leaves keys it does not know alone', () => {
    const answer = JSON.parse(
      nameSelected(JSON.stringify({ accounts: [workspace('gone', { is_deactivated: true }), workspace(TWO)], default_account_id: 'elsewhere', account_ordering: 'none' }), ONE)!
    ) as { accounts: { id: string }[]; default_account_id: string; account_ordering: unknown }
    expect(answer.accounts.map((a) => a.id)).toEqual(['gone', ONE])
    expect(answer.default_account_id).toBe('elsewhere')
    expect(answer.account_ordering).toBe('none')
    const all = JSON.parse(nameSelected(JSON.stringify({ accounts: [workspace('gone', { is_deactivated: true })] }), ONE)!) as { accounts: { id: string }[] }
    expect(all.accounts.map((a) => a.id)).toEqual([ONE])
  })
})

describe('the request side', () => {
  it('knows the accounts check under each prefix, with or without a query, and no other path', () => {
    for (const path of ['/api/codex/accounts/check', '/backend-api/wham/accounts/check', '/wham/accounts/check?x=1']) expect(isAccountsCheck(path)).toBe(true)
    for (const path of ['/codex/responses', '/api/codex/settings/user', '/wham/accounts/check/more', '/v1/responses?next=/accounts/check']) expect(isAccountsCheck(path)).toBe(false)
  })

  it('reads the selected account off the header, the placeholder included; no header or an empty one is none', () => {
    expect(selectedAccount({ 'chatgpt-account-id': ONE })).toBe(ONE)
    expect(selectedAccount({ 'chatgpt-account-id': CODEX_ROUTED_ACCOUNT })).toBe(CODEX_ROUTED_ACCOUNT)
    expect(selectedAccount({})).toBe('')
    expect(selectedAccount({ 'chatgpt-account-id': ' ' })).toBe('')
  })
})

/** A ServerResponse stand-in that records what reaches the client. */
function fakeRes(): ServerResponse & { sent: { heads: [number, Record<string, string>][]; body: Buffer; ended: boolean } } {
  const sent = { heads: [] as [number, Record<string, string>][], body: Buffer.alloc(0), ended: false }
  const add = (data?: Buffer | string): void => {
    if (data) sent.body = Buffer.concat([sent.body, Buffer.from(data)])
  }
  const res = {
    sent,
    headersSent: false,
    writeHead(status: number, headers: Record<string, string> = {}) {
      sent.heads.push([status, headers])
      res.headersSent = true
      return res
    },
    write(chunk: Buffer | string) {
      add(chunk)
      return true
    },
    end(data?: Buffer | string) {
      add(data)
      sent.ended = true
      return res
    },
    once() {
      return res
    }
  }
  return res as unknown as ServerResponse & { sent: typeof sent }
}

describe('DiscoveryResponse', () => {
  it('holds a 200 until it ends, then sends it naming the selected account under its own length', () => {
    const res = fakeRes()
    const held = new DiscoveryResponse(res, ONE)
    held.writeHead(200, { 'content-type': 'application/json', 'Content-Encoding': 'gzip', 'x-request-id': 'r1' })
    expect(held.headersSent).toBe(true)
    expect(held.write(RECORDED.slice(0, 40))).toBe(true)
    let drained = false
    held.once('drain', () => (drained = true))
    expect(drained).toBe(true)
    expect(res.sent.heads).toEqual([])
    held.end(RECORDED.slice(40))
    const body = nameSelected(RECORDED, ONE)!
    expect(res.sent).toEqual({ heads: [[200, { 'content-type': 'application/json', 'x-request-id': 'r1', 'content-length': String(Buffer.byteLength(body)) }]], body: Buffer.from(body), ended: true })
  })

  it('sends a 200 with nothing to rename as the bytes and headers it came with', () => {
    for (const body of [RECORDED.replace(new RegExp(TWO, 'g'), ONE), 'not json', '{"accounts":[]}']) {
      const res = fakeRes()
      const held = new DiscoveryResponse(res, ONE)
      held.writeHead(200, { 'content-type': 'application/json' })
      held.write(body)
      held.end()
      expect(res.sent).toEqual({ heads: [[200, { 'content-type': 'application/json' }]], body: Buffer.from(body), ended: true })
    }
  })

  it('passes any other status straight through, a body the rewrite would have taken included', () => {
    for (const status of [401, 403, 500]) {
      const res = fakeRes()
      const held = new DiscoveryResponse(res, ONE)
      held.writeHead(status, { 'content-type': 'application/json' })
      expect(res.sent.heads).toEqual([[status, { 'content-type': 'application/json' }]])
      held.write(RECORDED)
      expect(res.sent.body.toString()).toBe(RECORDED)
      held.end()
      expect(res.sent.ended).toBe(true)
    }
  })

  it('gives up holding an answer too long to be an account list and sends it as it comes', () => {
    const res = fakeRes()
    const held = new DiscoveryResponse(res, ONE)
    held.writeHead(200, { 'content-type': 'application/json' })
    held.write('x'.repeat(200 * 1024))
    expect(res.sent.heads).toEqual([])
    held.write('y'.repeat(100 * 1024))
    expect(res.sent.heads).toEqual([[200, { 'content-type': 'application/json' }]])
    held.end('z')
    expect(res.sent.body.length).toBe(300 * 1024 + 1)
    expect(res.sent.ended).toBe(true)
  })
})

/**
 * The real GatewayCore on a thread's own https port, over an Upstream whose provider is this file: the check comes
 * back naming the account Codex selected, and a sampling call on the same port is relayed as it came.
 */
describe('a scoped codex port', () => {
  const cleanups: (() => Promise<void> | void)[] = []
  afterEach(async () => {
    for (const c of cleanups.splice(0).reverse()) await c()
    vi.restoreAllMocks()
  })

  const STREAM = 'event: response.created\ndata: {"type":"response.created"}\n\nevent: response.completed\ndata: {"id":"' + TWO + '"}\n\n'
  const state: AccountsState = { profiles: { codex: ['two'] }, pinned: { codex: 'two' }, reports: {}, out: [] }

  async function scopedPort(): Promise<{ port: number; ca: Buffer; seen: { url: string; method: string; account: string | null }[] }> {
    const dir = mkdtempSync(join(tmpdir(), 'tc-gateway-discovery-'))
    await makeCertificate(join(dir, 'tls'), 'Test Local CA')
    const tls = readTlsDir(join(dir, 'tls'), 'app')!
    const seen: { url: string; method: string; account: string | null }[] = []
    const upstream = new Upstream({
      chromiumFetch: async (url, init) => {
        const method = init?.method ?? 'GET'
        seen.push({ url: String(url), method, account: new Headers(init?.headers).get('chatgpt-account-id') })
        return method === 'GET'
          ? new Response(RECORDED, { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': 'r1' } })
          : new Response(STREAM, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      },
      pooled: () => false
    })
    configure({ dataDir: dir, fetch: upstream.fetch, secrets: { mode: 'fileKey' } })
    const control = new PortControl({ call: () => Promise.reject(new Error('no control RPC expected')) }, () => {}, state)
    vi.spyOn(control, 'credentialFor').mockResolvedValue({ authorization: 'Bearer test' })
    const core = new GatewayCore({ control, tls: { cert: tls.cert, key: tls.key } })
    await core.listen()
    cleanups.push(async () => {
      await core.close()
      await upstream.destroy()
      rmSync(dir, { recursive: true, force: true })
    })
    const port = await core.scopedCodexPort('discovery-test', { thread: 'discovery-test', account: 'two', pin: true })
    return { port: port!, ca: tls.cert, seen }
  }

  function call(port: number, method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
    return new Promise((resolve, reject) => {
      // The leaf is the test's own; only the bytes matter here.
      const req = request({ host: '127.0.0.1', port, path, method, headers, rejectUnauthorized: false }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
      })
      req.once('error', reject)
      req.end(body)
    })
  }

  it("answers the check with the account Codex selected, under a length that matches, and relays a sampling call byte for byte", async () => {
    const { port, seen } = await scopedPort()

    const check = await call(port, 'GET', '/codex/api/codex/accounts/check', { 'chatgpt-account-id': ONE })
    expect(check.status).toBe(200)
    expect(check.body.toString()).toBe(nameSelected(RECORDED, ONE))
    expect(check.headers['content-length']).toBe(String(check.body.length))
    expect(check.headers['content-encoding']).toBeUndefined()
    expect(check.headers['content-type']).toBe('application/json')
    expect(check.headers['x-request-id']).toBe('r1')
    expect((JSON.parse(check.body.toString()) as { accounts: { id: string }[] }).accounts.map((a) => a.id)).toEqual([ONE])
    expect(seen.at(-1)).toMatchObject({ url: 'https://chatgpt.com/backend-api/wham/accounts/check', method: 'GET' })

    // A computer with no Codex sign-in: the placeholder is named, and never goes upstream.
    const routed = await call(port, 'GET', '/backend-api/wham/accounts/check', { 'chatgpt-account-id': CODEX_ROUTED_ACCOUNT })
    expect((JSON.parse(routed.body.toString()) as { default_account_id: string }).default_account_id).toBe(CODEX_ROUTED_ACCOUNT)
    expect(routed.headers['content-length']).toBe(String(routed.body.length))
    expect(seen.at(-1)).toMatchObject({ method: 'GET', account: null })

    // No account header, or Codex's own sign-in is the routed account: the answer as it came.
    expect((await call(port, 'GET', '/codex/api/codex/accounts/check', {})).body.toString()).toBe(RECORDED)
    expect((await call(port, 'GET', '/codex/api/codex/accounts/check', { 'chatgpt-account-id': TWO })).body.toString()).toBe(RECORDED)

    const sampling = await call(port, 'POST', '/backend-api/codex/responses', { 'chatgpt-account-id': ONE, 'content-type': 'application/json' }, '{"model":"gpt-6.3-astra"}')
    expect(sampling.status).toBe(200)
    expect(sampling.body.equals(Buffer.from(STREAM))).toBe(true)
    expect(sampling.headers['content-length']).toBeUndefined()
    expect(seen.at(-1)).toMatchObject({ url: 'https://chatgpt.com/backend-api/codex/responses', method: 'POST' })
  })
})
