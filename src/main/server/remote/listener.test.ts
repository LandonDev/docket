import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { hostname, networkInterfaces, tmpdir } from 'node:os'
import { shortHostName } from '@shared/hostNames'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { configure } from 'aliax-core'
import { request as httpRequest } from 'node:http'
import { WebSocket } from 'ws'
import type { RunningServer } from '../index'
import { FAILURE_LIMIT } from './auth'
import { ownerText } from '@shared/windowProof'

/**
 * The fixed port end to end against a real startServer on a temp database
 * (remotePort 0 → ephemeral). Covers the plan's route table: public and
 * authenticated hello, pair → key, pair → session cookie (Secure only
 * behind https), ticket → upgrade → the gate, cookie upgrades and the
 * Origin check, reuse and failure limits, admin routes and audiences,
 * revoke closing live sockets.
 */
let root: string
let server: RunningServer
let base: string

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-listener-'))
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  // A stand-in for the built renderer: the ui handler serves <appPath>/out/renderer.
  mkdirSync(join(root, 'out', 'renderer', 'assets'), { recursive: true })
  writeFileSync(
    join(root, 'out', 'renderer', 'index.html'),
    `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' ws://127.0.0.1:*" /></head><body><script src="./assets/app.js"></script></body></html>`
  )
  writeFileSync(join(root, 'out', 'renderer', 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(root, 'out', 'renderer', 'boot.js'), 'void 0')
  const { startServer } = await import('../index')
  server = await startServer(join(root, 'app.db'), {
    claimShim: false,
    remotePort: 0,
    appPath: root,
    ownerKey: OWNER_KEY,
    // A stand-in for the asset protocol handler: echoes what it was asked.
    assets: async (request) =>
      new Response(
        `asset ${request.method} ${request.url} range=${request.headers.get('range') ?? '-'}`,
        {
          status: request.url.includes('missing') ? 404 : 200,
          headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' }
        }
      )
  })
  base = `http://127.0.0.1:${server.remote!.port}`
  // The boot does not wait for its browser endpoints' publish (remote/restarts.ts); the exchange below reads them.
  await server.remotePublished
}, 60_000)
afterAll(async () => {
  await server.close()
  rmSync(root, { recursive: true, force: true })
})

type Reply = { status: number; headers: Headers; body: any }
/** node:http rather than fetch: fetch strips a caller's Host header, and the proxy's Host is part of what is under test. */
function call(
  method: string,
  path: string,
  init: { headers?: Record<string, string>; body?: unknown } = {}
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = init.body !== undefined ? JSON.stringify(init.body) : undefined
    const req = httpRequest(
      base + path,
      {
        method,
        headers: {
          ...(payload !== undefined
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            : {}),
          ...init.headers
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let body: unknown = text
          try {
            body = JSON.parse(text)
          } catch {
            /* text */
          }
          const headers = new Headers()
          for (const [k, v] of Object.entries(res.headers))
            if (typeof v === 'string') headers.set(k, v)
            else if (Array.isArray(v)) for (const item of v) headers.append(k, item)
          resolve({ status: res.statusCode ?? 0, headers, body })
        })
      }
    )
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}
const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` })

/** An admin bearer key made on the local side, as the desktop pane would. */
async function adminKey(): Promise<string> {
  return (
    await server.remoteAuth.createKey({
      name: 'admin',
      audience: 'client',
      caps: ['admin'],
      createdBy: 'local'
    })
  ).token
}

interface Socket {
  ws: WebSocket
  frames: any[]
  closed: Promise<{ code: number; reason: string }>
  request: (method: string, params?: unknown) => Promise<any>
}
/** What an isolated copy's launcher names (src/main/ownerKey.ts): a socket that presses as him says it first. */
const OWNER_KEY = 'this-copy-owner-key-0123456789'
async function owner(): Promise<Socket> {
  const socket = await open(`ws://127.0.0.1:${server.port}/`)
  socket.ws.send(ownerText(OWNER_KEY))
  return socket
}
function open(
  url: string,
  headers: Record<string, string> = {}
): Promise<Socket & { status?: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers })
    const frames: any[] = []
    let next = 1
    const pending = new Map<string, (frame: any) => void>()
    ws.on('message', (d) => {
      const frame = JSON.parse(String(d))
      frames.push(frame)
      pending.get(frame.id)?.(frame)
    })
    const closed = new Promise<{ code: number; reason: string }>((r) =>
      ws.on('close', (code, reason) => r({ code, reason: String(reason) }))
    )
    ws.on('unexpected-response', (_req, res) =>
      reject(Object.assign(new Error(`upgrade ${res.statusCode}`), { status: res.statusCode }))
    )
    ws.on('error', (e) => reject(e))
    ws.on('open', () =>
      resolve({
        ws,
        frames,
        closed,
        request: (method, params = {}) =>
          new Promise((r) => {
            const id = String(next++)
            pending.set(id, r)
            ws.send(JSON.stringify({ id, method, params }))
          })
      })
    )
  })
}
const waitForOwnerUi = (headers: Record<string, string>, status = 200): Promise<void> =>
  vi.waitFor(async () => {
    expect((await call('GET', '/ui/', { headers })).status).toBe(status)
  }, { timeout: 2000 })

const upgradeStatus = async (
  url: string,
  headers: Record<string, string> = {}
): Promise<number> => {
  try {
    const s = await open(url, headers)
    s.ws.close()
    return 101
  } catch (err) {
    return (err as { status?: number }).status ?? -1
  }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/**
 * Waits until `test` holds, polling every 25 ms for up to `ms` of real time, well inside the 20 s test timeout; the
 * caller's expect then says what never happened. A count of ticks is no deadline on a loaded box.
 */
const waitFor = async (test: () => boolean, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms
  while (!test() && Date.now() < end) await sleep(25)
}
/** The hello frame, however loaded the test worker is. */
const firstFrame = async (sock: Socket): Promise<any> => {
  await waitFor(() => sock.frames.length > 0)
  return sock.frames[0]
}

describe('public routes', () => {
  it('healthz and hello answer without a credential; hello names the environment', async () => {
    expect((await call('GET', '/healthz')).body).toBe('ok')
    const hello = await call('GET', '/api/hello')
    expect(hello.status).toBe(200)
    expect(hello.body.environmentId).toBe(server.environmentId)
    expect(hello.body.contract).toBe(1)
    expect(hello.body.key).toBeUndefined()
    // The hostname and version are not for an anonymous caller (R2 L2).
    expect(hello.body.name).toBeUndefined()
    expect(hello.body.version).toBeUndefined()
    const known = await call('GET', '/api/hello', { headers: bearer(await adminKey()) })
    expect(typeof known.body.name).toBe('string')
    expect(known.body.version).toMatch(/^\d+\.\d+\.\d+/)
    // What the host runs, for the deploy-drift mark (buildInfo.ts): the release number matches the version.
    expect(known.body.build).toMatchObject({ release: expect.any(Number), version: known.body.version, platform: process.platform })
    expect(`1.0.${known.body.build.release}`).toBe(known.body.version)
    expect(hello.body.build).toBeUndefined()
  })
  it('unknown paths and /lsp/ are bare 404s; /mcp without a key is a bare 401', async () => {
    const mcp = await call('GET', '/mcp')
    expect(mcp.status).toBe(401)
    expect(mcp.headers.get('www-authenticate')).toBe('Bearer')
    for (const path of ['/nope', '/lsp/x', '/dap/x', '/api/nope']) {
      const r = await call('GET', path)
      expect(r.status, path).toBe(404)
      expect(String(r.body)).not.toMatch(/temp|code/i)
    }
    expect(await upgradeStatus(base.replace('http', 'ws') + '/lsp/x')).toBe(404)
  })
})

describe('bearer keys', () => {
  it('hello with a key reports it; a bad key is 401 and counts', async () => {
    const token = await adminKey()
    const hello = await call('GET', '/api/hello', { headers: bearer(token) })
    expect(hello.body.key).toMatchObject({
      name: 'admin',
      caps: ['admin', 'read'],
      audience: 'client'
    })
    expect((await call('POST', '/api/ticket', { headers: bearer('tc_nope.nope') })).status).toBe(
      401
    )
  })
  it('a key mints its next ticket over its own socket as /api/ticket would; a ticket answer says the box\'s time', async () => {
    const { token } = await server.remoteAuth.createKey({ name: 'mac', audience: 'client', caps: ['operate'], createdBy: 'local' })
    const minted = await call('POST', '/api/ticket', { headers: bearer(token) })
    expect(minted.headers.get('server-timing')).toMatch(/^mint;dur=\d+, loop;dur=\d+$/)
    const sock = await open(`${base.replace('http', 'ws')}/ws?ticket=${minted.body.ticket}`)
    const hello = await firstFrame(sock)
    expect(hello.features).toEqual(expect.arrayContaining(['remote.ticket', 'answer.parts']))
    // A window's word on parts and acks is no request: nothing answers it, and the socket goes on as before.
    sock.ws.send('#parts')
    sock.ws.send('#ack 0')
    const next = await sock.request('remote.ticket', {})
    expect(next.ok).toBe(true)
    // The socket's ticket is the key's own: the second socket says the same key and caps, and the ticket opens one socket only.
    const second = await open(`${base.replace('http', 'ws')}/ws?ticket=${next.result.ticket}`)
    expect(await firstFrame(second)).toMatchObject({ push: 'hello', caps: ['operate', 'read'], key: { name: 'mac' } })
    expect(await upgradeStatus(`${base.replace('http', 'ws')}/ws?ticket=${next.result.ticket}`)).toBe(401)
    sock.ws.close()
    second.ws.close()
  })
  it('ticket → upgrade → hello first, then the gate', async () => {
    const { token } = await server.remoteAuth.createKey({
      name: 'iphone',
      audience: 'client',
      caps: ['operate'],
      createdBy: 'local'
    })
    const minted = await call('POST', '/api/ticket', { headers: bearer(token) })
    expect(minted.status).toBe(200)
    expect(minted.body.expiresIn).toBe(30)
    const sock = await open(`${base.replace('http', 'ws')}/ws?ticket=${minted.body.ticket}`)
    expect(await firstFrame(sock)).toMatchObject({
      push: 'hello',
      environmentId: server.environmentId,
      contract: 1,
      caps: ['operate', 'read'],
      key: { name: 'iphone' }
    })
    expect((await sock.request('session.list', {})).ok).toBe(true)
    expect(
      (await sock.request('session.approve', { sessionId: 'x', requestId: 'y', allow: true })).error
    ).toBe('forbidden: session.approve needs approve')
    expect((await sock.request('app.listThreads', { sessionId: 'x' })).error).toBe(
      'forbidden: app.listThreads is local-only'
    )
    expect((await sock.request('linear.setToken', { token: 'x' })).error).toBe(
      'forbidden: linear.setToken needs admin'
    )
    expect((await sock.request('session.create', { permission: 'auto', cwd: root })).error).toBe(
      'forbidden: session.create needs approve'
    )
    expect((await sock.request('nope.nope', {})).error).toMatch(/^bad request/)
    // The same ticket never opens a second socket.
    expect(
      await upgradeStatus(`${base.replace('http', 'ws')}/ws?ticket=${minted.body.ticket}`)
    ).toBe(401)
    expect(await upgradeStatus(`${base.replace('http', 'ws')}/ws`)).toBe(401)
    sock.ws.close()
  })
  it('a key names paths only inside the app-managed roots; the local socket is not fenced (R2 H1/H2)', async () => {
    const ws = mkdtempSync(join(tmpdir(), 'tc-fence-ws-'))
    const outside = mkdtempSync(join(tmpdir(), 'tc-fence-out-'))
    writeFileSync(join(ws, 'inside.txt'), 'inside')
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(join(outside, 'secret.txt'), join(ws, 'link'))
    await server.registry.createWorkspace(ws, 'fenced')
    const socketFor = async (caps: string[]): Promise<Socket> => {
      const { token } = await server.remoteAuth.createKey({ name: 'k', audience: 'client', caps: caps as never, createdBy: 'local' })
      const minted = await call('POST', '/api/ticket', { headers: bearer(token) })
      return open(`${base.replace('http', 'ws')}/ws?ticket=${minted.body.ticket}`)
    }
    const refused = (method: string): string => `forbidden: ${method} is outside app-managed roots`
    const reader = await socketFor([])
    expect((await reader.request('fs.readText', { path: join(ws, 'inside.txt') })).result).toBe('inside')
    expect((await reader.request('fs.readText', { path: join(outside, 'secret.txt') })).error).toBe(refused('fs.readText'))
    expect((await reader.request('fs.readText', { path: join(ws, 'link') })).error).toBe(refused('fs.readText'))
    expect((await reader.request('fs.listPath', { path: outside })).error).toBe(refused('fs.listPath'))
    expect((await reader.request('fs.statFiles', { paths: [join(ws, 'inside.txt'), join(outside, 'secret.txt')] })).error).toBe(refused('fs.statFiles'))
    expect((await reader.request('git.log', { cwd: outside })).error).toBe(refused('git.log'))
    expect((await reader.request('search.project', { options: { cwd: outside, query: 'secret' } })).error).toBe(refused('search.project'))
    expect((await reader.request('search.project', { options: { cwd: ws, query: 'inside' } })).result.matches).toHaveLength(1)
    // The capability gate still runs first.
    expect((await reader.request('fs.writeText', { path: join(ws, 'x.txt'), content: 'x' })).error).toBe('forbidden: fs.writeText needs operate')
    const operator = await socketFor(['operate'])
    expect((await operator.request('fs.writeText', { path: join(outside, 'x.txt'), content: 'x' })).error).toBe(refused('fs.writeText'))
    expect((await operator.request('fs.createPath', { parent: ws, name: '../escape', isDir: true })).error).toBe(refused('fs.createPath'))
    expect((await operator.request('workspace.create', { path: outside })).error).toBe(refused('workspace.create'))
    expect((await operator.request('git.clone', { url: 'https://example.invalid/r.git', parent: outside })).error).toBe(refused('git.clone'))
    expect((await operator.request('fs.writeText', { path: join(ws, 'x.txt'), content: 'x' })).ok).toBe(true)
    expect(readFileSync(join(ws, 'x.txt'), 'utf8')).toBe('x')
    // The desktop renderer's loopback socket keeps the whole disk.
    const local = await open(`ws://127.0.0.1:${server.port}/`)
    expect((await local.request('fs.readText', { path: join(outside, 'secret.txt') })).result).toBe('secret')
    for (const s of [reader, operator, local]) s.ws.close()
    rmSync(ws, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })
  it("a given computer's key opens no relayed lane; an own computer's goes on to the host's reachability (C4)", async () => {
    const { key } = await server.remoteAuth.createKey({ name: 'pc', audience: 'client', caps: ['operate'], createdBy: 'local' })
    const lane = (caps: string[]): Promise<number> => {
      server.remoteAuth.setCaps(key.id, caps as never)
      const principal = { kind: 'remote' as const, keyId: key.id, name: 'pc', audience: 'client' as const, caps: caps as never }
      const ticket = server.remoteAuth.mintTicket(principal, 'env_pc').ticket
      return upgradeStatus(`${base.replace('http', 'ws')}/ws?ticket=${ticket}&host=env_mini`)
    }
    expect(await lane(['approve', 'device', 'operate', 'read'])).toBe(403)
    // `own` is never stored on a key: the box reads it from the computer's binding (auth.ts principalOf).
    const bindings = (server.remoteAuth as unknown as { ownKey: (id: string) => boolean }).ownKey
    server.remoteAuth.setOwnKey((id) => id === key.id || bindings(id))
    try {
      expect(await lane(['approve', 'device', 'operate', 'read'])).toBe(503)
    } finally {
      server.remoteAuth.setOwnKey(bindings)
    }
  })

  it('revoking the key closes its live socket', async () => {
    const { key, token } = await server.remoteAuth.createKey({
      name: 'phone2',
      audience: 'client',
      caps: [],
      createdBy: 'local'
    })
    const ticket = (await call('POST', '/api/ticket', { headers: bearer(token) })).body.ticket
    const sock = await open(`${base.replace('http', 'ws')}/ws?ticket=${ticket}`)
    expect(server.remote!.sockets.get(key.id)?.size).toBe(1)
    const admin = await adminKey()
    expect((await call('DELETE', `/api/keys/${key.id}`, { headers: bearer(admin) })).body).toEqual({
      ok: true
    })
    expect(await sock.closed).toMatchObject({ code: 4001 })
    // The server's close handler runs a tick after the client sees the close frame.
    await waitFor(() => !server.remote!.sockets.has(key.id))
    expect(server.remote!.sockets.has(key.id)).toBe(false)
    expect((await call('POST', '/api/ticket', { headers: bearer(token) })).status).toBe(401)
  })
  it('mcp keys are refused on /ws and /api/ticket', async () => {
    const { token } = await server.remoteAuth.createKey({
      name: 'grok',
      audience: 'mcp',
      caps: ['operate'],
      createdBy: 'local'
    })
    expect((await call('POST', '/api/ticket', { headers: bearer(token) })).status).toBe(403)
    expect((await call('GET', '/api/keys', { headers: bearer(token) })).status).toBe(403)
  })
})

describe('pairing', () => {
  it("turns Work on, once, when his own desktop pairs with an admin key; a phone or a lesser key leaves it as it is (F-default-allow.md row 4)", async () => {
    const admin = await adminKey()
    const pair = async (caps: string[], client: 'desktop' | 'phone') => {
      const made = await call('POST', '/api/pairings', { headers: bearer(admin), body: { name: client, audience: 'client', caps } })
      return call('POST', '/api/pair', { body: { code: made.body.code, kind: 'key', client } })
    }
    const work = () => server.store.getSetting('work')
    server.store.setSetting('work', null)
    await pair(['operate', 'approve'], 'desktop')
    await pair(['operate', 'approve', 'admin'], 'phone')
    expect(work()).toBeNull()
    await pair(['operate', 'approve', 'admin'], 'desktop')
    await vi.waitFor(() => expect(JSON.parse(String(work()))).toEqual({ enabled: true }))
    // he turned it off by hand: another desktop's pairing leaves it off
    server.store.setSetting('work', JSON.stringify({ enabled: false }))
    await pair(['operate', 'approve', 'admin'], 'desktop')
    await new Promise((r) => setTimeout(r, 50))
    expect(JSON.parse(String(work()))).toEqual({ enabled: false })
    server.store.setSetting('work', null)
  })

  it('a code exchanges for a key once, narrowed to what was asked', async () => {
    const admin = await adminKey()
    const made = await call('POST', '/api/pairings', {
      headers: bearer(admin),
      body: { name: 'iphone', audience: 'client', caps: ['operate', 'approve'] }
    })
    expect(made.status).toBe(200)
    expect(made.body.url).toBe(`${base}/pair#${made.body.code}`)
    expect((await call('GET', '/api/pairings', { headers: bearer(admin) })).body).toHaveLength(1)
    const over = await call('POST', '/api/pair', {
      body: { code: made.body.code, kind: 'key', caps: ['admin'] }
    })
    expect(over.status).toBe(400)
    const got = await call('POST', '/api/pair', {
      body: { code: made.body.code.toLowerCase(), kind: 'key', caps: ['operate'] }
    })
    expect(got.status).toBe(200)
    expect(got.body.key).toMatch(/^tc_[0-9A-Z]{10}\./)
    expect(got.body.caps).toEqual(['operate', 'read'])
    expect(got.body.environmentId).toBe(server.environmentId)
    expect((await call('GET', '/api/hello', { headers: bearer(got.body.key) })).body.key.name).toBe(
      'iphone'
    )
    expect(
      (await call('POST', '/api/pair', { body: { code: made.body.code, kind: 'key' } })).status
    ).toBe(401)
    expect((await call('GET', '/api/pairings', { headers: bearer(admin) })).body).toHaveLength(0)
  })
  it('a session exchange sets an HttpOnly cookie, Secure only behind https', async () => {
    const admin = await adminKey()
    const code = (
      await call('POST', '/api/pairings', {
        headers: bearer(admin),
        body: { name: 'Chrome', audience: 'client', caps: ['operate'] }
      })
    ).body.code
    const plain = await call('POST', '/api/pair', {
      body: { code, kind: 'session' },
      headers: { 'User-Agent': 'TestBrowser/1' }
    })
    expect(plain.status).toBe(200)
    const cookie = plain.headers.get('set-cookie')!
    expect(cookie).toMatch(
      /^tc_session=[A-Z0-9]{16}\.[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/
    )
    const code2 = (
      await call('POST', '/api/pairings', {
        headers: bearer(admin),
        body: { name: 'Safari', audience: 'client', caps: [] }
      })
    ).body.code
    const secure = await call('POST', '/api/pair', {
      body: { code: code2, kind: 'session' },
      headers: { 'X-Forwarded-Proto': 'https', Host: 'tempcode.example.com' }
    })
    expect(secure.headers.get('set-cookie')).toMatch(/; Secure$/)
    const sessions = (await call('GET', '/api/sessions', { headers: bearer(admin) })).body
    expect(sessions.map((s: { keyName: string }) => s.keyName).sort()).toEqual(['Chrome', 'Safari'])
    expect(sessions.find((s: { keyName: string }) => s.keyName === 'Chrome').userAgent).toBe(
      'TestBrowser/1'
    )
    // The learned origin comes only from an admin's own request (R2 L1): the
    // session exchange above, unauthenticated behind a chosen Host, taught nothing.
    const link = async (): Promise<string> =>
      (await call('POST', '/api/pairings', { headers: bearer(admin), body: { name: 'x', audience: 'client', caps: [] } })).body.url
    expect(await link()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/pair#/)
    await call('GET', '/api/keys', { headers: { ...bearer(admin), 'X-Forwarded-Proto': 'https', Host: 'tempcode.example.com' } })
    expect(await link()).toMatch(/^https:\/\/tempcode\.example\.com\/pair#/)
    // A spoofed Host on an anonymous or non-admin loopback request cannot move it.
    await call('GET', '/api/hello', { headers: { 'X-Forwarded-Proto': 'https', Host: 'evil.example' } })
    const { token: nonAdmin } = await server.remoteAuth.createKey({ name: 'plain', audience: 'client', caps: ['operate'], createdBy: 'local' })
    await call('GET', '/api/hello', { headers: { ...bearer(nonAdmin), 'X-Forwarded-Proto': 'https', Host: 'evil.example' } })
    await call('POST', '/api/pair', { body: { code: 'AAAAA-AAAAA', kind: 'key' }, headers: { 'X-Forwarded-Proto': 'https', Host: 'evil.example' } })
    expect(await link()).toMatch(/^https:\/\/tempcode\.example\.com\/pair#/)
  })
  it('the cookie upgrades /ws only from its own origin; logout ends it', async () => {
    const admin = await adminKey()
    const code = (
      await call('POST', '/api/pairings', {
        headers: bearer(admin),
        body: { name: 'Chrome', audience: 'client', caps: ['operate'] }
      })
    ).body.code
    const paired = await call('POST', '/api/pair', { body: { code, kind: 'session' } })
    const cookie = paired.headers.get('set-cookie')!.split(';')[0]
    const wsUrl = base.replace('http', 'ws') + '/ws'
    await waitForOwnerUi({ Cookie: cookie })
    expect(await upgradeStatus(wsUrl, { Cookie: cookie, Origin: 'https://evil.example' })).toBe(403)
    const sock = await open(wsUrl, { Cookie: cookie, Origin: base })
    const hello = await firstFrame(sock)
    expect(hello.push).toBe('hello')
    expect(hello.caps).toEqual(['operate', 'read'])
    expect((await sock.request('session.list', {})).ok).toBe(true)
    // A cookie caller cannot mint tickets, and a cross-site POST is refused.
    expect((await call('POST', '/api/ticket', { headers: { Cookie: cookie } })).status).toBe(400)
    expect(
      (
        await call('POST', '/api/logout', {
          headers: { Cookie: cookie, Origin: 'https://evil.example' }
        })
      ).status
    ).toBe(403)
    const out = await call('POST', '/api/logout', { headers: { Cookie: cookie, Origin: base } })
    expect(out.status).toBe(200)
    expect(out.headers.get('set-cookie')).toMatch(/^tc_session=; .*Max-Age=0/)
    expect(await sock.closed).toMatchObject({ code: 4001 })
    expect(await upgradeStatus(wsUrl, { Cookie: cookie, Origin: base })).toBe(401)
  })
  it('a browser session with admin may manage keys over http', async () => {
    const admin = await adminKey()
    const code = (
      await call('POST', '/api/pairings', {
        headers: bearer(admin),
        body: { name: 'Desk', audience: 'client', caps: ['admin'] }
      })
    ).body.code
    const cookie = (await call('POST', '/api/pair', { body: { code, kind: 'session' } })).headers
      .get('set-cookie')!
      .split(';')[0]
    expect((await call('GET', '/api/keys', { headers: { Cookie: cookie } })).status).toBe(200)
    const made = await call('POST', '/api/keys', {
      headers: { Cookie: cookie },
      body: { name: 'bot', audience: 'mcp', caps: ['operate'] }
    })
    expect(made.body, JSON.stringify(made.body)).toMatchObject({
      key: { name: 'bot', caps: ['operate', 'read'] }
    })
    expect(made.body.token).toMatch(/^tc_/)
    expect(
      (
        await call('POST', '/api/keys', {
          headers: { Cookie: cookie, Origin: 'https://evil.example' },
          body: { name: 'bot', audience: 'mcp', caps: [] }
        })
      ).status
    ).toBe(403)
    expect(
      (
        await call('POST', '/api/keys', {
          headers: { Cookie: cookie },
          body: { name: 'bot', audience: 'mcp', caps: ['approve'] }
        })
      ).body.error
    ).toMatch(/mcp keys cannot hold approve/)
  })
})

describe('limits', () => {
  it('a non-admin key is 403 on management and 400 bodies are named', async () => {
    const { token } = await server.remoteAuth.createKey({
      name: 'ro',
      audience: 'client',
      caps: [],
      createdBy: 'local'
    })
    expect((await call('GET', '/api/keys', { headers: bearer(token) })).status).toBe(403)
    const admin = await adminKey()
    const bad = await call('POST', '/api/keys', {
      headers: bearer(admin),
      body: { name: '', audience: 'client', caps: [] }
    })
    expect(bad.status).toBe(400)
    expect(bad.body.error).toMatch(/^bad request: name/)
  })
  it('ten bad codes from one ip earn a 429 with Retry-After', async () => {
    const ip = { 'CF-Connecting-IP': '203.0.113.9' }
    for (let i = 0; i < FAILURE_LIMIT; i++) {
      expect(
        (
          await call('POST', '/api/pair', {
            headers: ip,
            body: { code: 'AAAAA-AAAAA', kind: 'key' }
          })
        ).status
      ).toBe(401)
    }
    const limited = await call('POST', '/api/pair', {
      headers: ip,
      body: { code: 'AAAAA-AAAAA', kind: 'key' }
    })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(
      (await call('POST', '/api/ticket', { headers: { ...ip, ...bearer('tc_x.y') } })).status
    ).toBe(429)
    expect(await upgradeStatus(base.replace('http', 'ws') + '/ws?ticket=zzz', ip)).toBe(429)
    // Another address is unaffected.
    expect(
      (
        await call('POST', '/api/pair', {
          headers: { 'CF-Connecting-IP': '203.0.113.10' },
          body: { code: 'AAAAA-AAAAA', kind: 'key' }
        })
      ).status
    ).toBe(401)
  })
})

const cookieFor = async (caps: string[] = ['operate']): Promise<string> => {
  const admin = await adminKey()
  const code = (
    await call('POST', '/api/pairings', {
      headers: bearer(admin),
      body: { name: 'Browser', audience: 'client', caps }
    })
  ).body.code
  return (await call('POST', '/api/pair', { body: { code, kind: 'session' } })).headers
    .get('set-cookie')!
    .split(';')[0]
}

describe('/ui and /pair', () => {
  it('the sign-in page is public; the document redirects there and assets are 401 without a cookie', async () => {
    const pairPage = await call('GET', '/pair')
    const nonce = /script-src 'nonce-([^']+)'/.exec(pairPage.body)?.[1]
    expect(nonce).toBeTruthy()
    expect(pairPage.body).toContain(`<script nonce="${nonce}">`)
    expect(pairPage.body).not.toMatch(/script-src[^;]*unsafe-inline/)
    expect(/script-src 'nonce-([^']+)'/.exec((await call('GET', '/pair')).body)?.[1]).not.toBe(nonce)
    const page = await call('GET', '/pair')
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toMatch(/text\/html/)
    expect(String(page.body)).toContain('Pair this browser')
    await waitForOwnerUi({}, 302)
    const doc = await call('GET', '/ui')
    expect(doc.status).toBe(302)
    expect(doc.headers.get('location')).toBe('/pair')
    expect((await call('GET', '/ui/')).status).toBe(302)
    expect((await call('GET', '/ui/assets/app.js')).status).toBe(401)
    // A bearer key is not a browser session.
    const admin = await adminKey()
    expect((await call('GET', '/ui/', { headers: bearer(admin) })).status).toBe(302)
  })
  it('with a cookie: /ui → /ui/, index is no-store with the host in connect-src, assets are immutable', async () => {
    const cookie = await cookieFor()
    await waitForOwnerUi({ Cookie: cookie })
    const bare = await call('GET', '/ui', { headers: { Cookie: cookie } })
    expect(bare.status).toBe(302)
    expect(bare.headers.get('location')).toBe('/ui/')
    const index = await call('GET', '/ui/', { headers: { Cookie: cookie } })
    expect(index.headers.get('content-security-policy')).toBe("frame-ancestors 'none'")
    expect(index.status).toBe(200)
    expect(index.headers.get('cache-control')).toBe('no-store')
    expect(String(index.body)).toContain(
      `connect-src 'self' ws://127.0.0.1:* ws://127.0.0.1:${server.remote!.port} http://127.0.0.1:${server.remote!.port}`
    )
    const proxied = await call('GET', '/ui/index.html', {
      headers: { Cookie: cookie, 'X-Forwarded-Proto': 'https', Host: 'tempcode.example.com' }
    })
    expect(String(proxied.body)).toContain(
      'wss://tempcode.example.com https://tempcode.example.com'
    )
    const asset = await call('GET', '/ui/assets/app.js', { headers: { Cookie: cookie } })
    expect(asset.status).toBe(200)
    expect(asset.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(
      (await call('GET', '/ui/boot.js', { headers: { Cookie: cookie } })).headers.get(
        'cache-control'
      )
    ).toBe('no-cache')
  })
  it('refuses UI and browser upgrades on an alias, including an already-paired admin cookie', async () => {
    const cookie = await cookieFor(['admin', 'approve'])
    await waitForOwnerUi({ Cookie: cookie })
    const alias = `lan-alias.test:${server.remote!.port}`
    const hostHeaders = { Host: alias, Cookie: cookie }
    const wsUrl = base.replace('http', 'ws') + '/ws'
    const learned = server.store.getSetting('remote.learnedOrigin')
    await call('GET', '/api/hello', { headers: { ...hostHeaders, 'X-Forwarded-Proto': 'https' } })
    expect(server.store.getSetting('remote.learnedOrigin')).toBe(learned)
    expect((await call('GET', '/ui', { headers: hostHeaders })).status).toBe(403)
    expect((await call('GET', '/ui/assets/app.js', { headers: hostHeaders })).status).toBe(403)
    expect(await upgradeStatus(wsUrl, hostHeaders)).toBe(403)
    expect(await upgradeStatus(wsUrl, { ...hostHeaders, Origin: `http://${alias}` })).toBe(403)
    const ticket = (await call('POST', '/api/ticket', { headers: bearer(await adminKey()) })).body.ticket
    const ticketUrl = `${wsUrl}?ticket=${ticket}`
    expect(await upgradeStatus(ticketUrl, { Host: alias, Origin: `http://${alias}` })).toBe(403)
    expect(await upgradeStatus(ticketUrl)).toBe(101)
  })

  it('serves paired clients on loopback, LAN addresses, local names, and configured and learned tunnel names', async () => {
    const cookie = await cookieFor(['approve'])
    const port = server.remote!.port
    const wsUrl = base.replace('http', 'ws') + '/ws'
    const name = hostname()
    const lan = Object.values(networkInterfaces()).flatMap((rows) => rows ?? []).find((row) => !row.internal && row.family === 'IPv4')
    const oldPublic = server.store.getSetting('remote.publicOrigin')
    const oldLearned = server.store.getSetting('remote.learnedOrigin')
    server.store.setSetting('remote.publicOrigin', 'https://configured.example')
    server.store.setSetting('remote.learnedOrigin', 'https://learned.example')
    try {
      await waitForOwnerUi({ Cookie: cookie })
      const localHosts = ['127.0.0.1', 'localhost', '[::1]', name, shortHostName(name), `${shortHostName(name)}.local`, ...(lan ? [lan.address] : [])]
      for (const Host of new Set(localHosts.map((h) => `${h}:${port}`))) {
        const headers = { Cookie: cookie, Host, Origin: `http://${Host}` }
        expect((await call('GET', '/ui/', { headers })).status).toBe(200)
        expect(await upgradeStatus(wsUrl, headers)).toBe(101)
      }
      for (const Host of ['configured.example', 'learned.example']) {
        const headers = { Cookie: cookie, Host, Origin: `https://${Host}`, 'X-Forwarded-Proto': 'https' }
        expect((await call('GET', '/ui/', { headers })).status).toBe(200)
        expect(await upgradeStatus(wsUrl, headers)).toBe(101)
      }
    } finally {
      server.store.setSetting('remote.publicOrigin', oldPublic)
      server.store.setSetting('remote.learnedOrigin', oldLearned)
      await waitForOwnerUi({ Cookie: cookie })
    }
  }, 10_000)

  it('answers the box’s two public names alike, keeps the learned one, and gives the guest origin nothing', async () => {
    const cookie = await cookieFor(['approve'])
    const wsUrl = base.replace('http', 'ws') + '/ws'
    const oldPublic = server.store.getSetting('remote.publicOrigin')
    const oldLearned = server.store.getSetting('remote.learnedOrigin')
    server.store.setSetting('remote.publicOrigin', null)
    server.store.setSetting('remote.learnedOrigin', 'https://tempcode.landonhale.com')
    try {
      for (const Host of ['tempcode.landonhale.com', 'docket.landonhale.com']) {
        const headers = { Cookie: cookie, Host, Origin: `https://${Host}`, 'X-Forwarded-Proto': 'https' }
        await waitForOwnerUi(headers)
        expect(await upgradeStatus(wsUrl, headers)).toBe(101)
        // His key through the new name leaves pairing links on the name they carry.
        await call('GET', '/api/hello', { headers: { ...bearer(await adminKey()), Host, 'X-Forwarded-Proto': 'https' } })
        expect(server.store.getSetting('remote.learnedOrigin')).toBe('https://tempcode.landonhale.com')
      }
      const guest = { Cookie: cookie, Host: 'share.landonhale.com', Origin: 'https://share.landonhale.com', 'X-Forwarded-Proto': 'https' }
      expect((await call('GET', '/ui/', { headers: guest })).status).toBe(403)
      expect(await upgradeStatus(wsUrl, guest)).toBe(403)
      // A page of one name may not ride the other's socket.
      expect(await upgradeStatus(wsUrl, { Cookie: cookie, Host: 'docket.landonhale.com', Origin: 'https://tempcode.landonhale.com', 'X-Forwarded-Proto': 'https' })).toBe(403)
    } finally {
      server.store.setSetting('remote.publicOrigin', oldPublic)
      server.store.setSetting('remote.learnedOrigin', oldLearned)
      await waitForOwnerUi({ Cookie: cookie })
    }
  }, 10_000)

  it('takes back a restored origin with no linked peers', async () => {
    const previous = server.store.getSetting('remote.publicOrigin')
    const cookie = await cookieFor(['approve'])
    const Host = 'standalone.example'
    const Origin = `https://${Host}`
    const headers = { Cookie: cookie, Host, Origin, 'X-Forwarded-Proto': 'https' }
    const socket = base.replace('http', 'ws') + '/ws'
    try {
      server.store.setSetting('remote.publicOrigin', Origin)
      await waitForOwnerUi(headers)
      expect(await upgradeStatus(socket, headers)).toBe(101)

      server.store.setSetting('remote.publicOrigin', 'https://other.example')
      await waitForOwnerUi({ Cookie: cookie })
      expect(await upgradeStatus(socket, headers)).toBe(403)
      server.store.setSetting('remote.publicOrigin', Origin)
      await waitForOwnerUi(headers)
      expect(await upgradeStatus(socket, headers)).toBe(101)
    } finally {
      server.store.setSetting('remote.publicOrigin', previous)
      await waitForOwnerUi({ Cookie: cookie })
    }
  }, 10_000)

  it('traversal and missing files are 404; other methods fall through', async () => {
    const cookie = await cookieFor()
    for (const path of [
      '/ui/%2e%2e/renderer/index.html',
      '/ui/../out/renderer/index.html',
      '/ui/assets/../../../etc/passwd',
      '/ui/nope.js',
      '/ui/assets/'
    ]) {
      expect((await call('GET', path, { headers: { Cookie: cookie } })).status, path).toBe(404)
    }
    expect((await call('POST', '/ui/', { headers: { Cookie: cookie }, body: {} })).status).toBe(404)
  })
})

describe('/asset', () => {
  it('mirrors the asset scheme behind the cookie', async () => {
    expect((await call('GET', '/asset/logo/x.png')).status).toBe(401)
    const admin = await adminKey()
    const code = (
      await call('POST', '/api/pairings', {
        headers: bearer(admin),
        body: { name: 'B', audience: 'client', caps: [] }
      })
    ).body.code
    const cookie = (await call('POST', '/api/pair', { body: { code, kind: 'session' } })).headers
      .get('set-cookie')!
      .split(';')[0]
    const logo = await call('GET', '/asset/logo/x.png', { headers: { Cookie: cookie } })
    expect(logo.status).toBe(200)
    expect(logo.headers.get('content-type')).toBe('image/png')
    expect(logo.body).toBe('asset GET tempcode-asset://logo/x.png range=-')
    const clip = await call('GET', '/asset/file/abc/clip.mp4?v=1', {
      headers: { Cookie: cookie, Range: 'bytes=0-9' }
    })
    expect(clip.body).toBe('asset GET tempcode-asset://file/abc/clip.mp4?v=1 range=bytes=0-9')
    expect(
      (await call('GET', '/asset/page/s/missing.html', { headers: { Cookie: cookie } })).status
    ).toBe(404)
    expect((await call('GET', '/asset/', { headers: { Cookie: cookie } })).status).toBe(404)
  })
  it('answers an app key sent as the bearer and refuses a bot key', async () => {
    const admin = await adminKey()
    const code = (
      await call('POST', '/api/pairings', {
        headers: bearer(admin),
        body: { name: 'phone', audience: 'client', caps: [] }
      })
    ).body.code
    const phone = (await call('POST', '/api/pair', { body: { code, kind: 'key' } })).body.key as string
    const logo = await call('GET', '/asset/logo/x.png', { headers: bearer(phone) })
    expect(logo.status).toBe(200)
    expect(logo.body).toBe('asset GET tempcode-asset://logo/x.png range=-')
    const bot = (
      await server.remoteAuth.createKey({ name: 'bot', audience: 'mcp', caps: ['read'], createdBy: 'local' })
    ).token
    expect((await call('GET', '/asset/logo/x.png', { headers: bearer(bot) })).status).toBe(401)
    expect((await call('GET', '/asset/logo/x.png', { headers: bearer('tc_NOPE.nope') })).status).toBe(401)
    // The document is still the cookie's alone.
    expect((await call('GET', '/ui/', { headers: bearer(phone) })).status).toBe(302)
  })
})

describe('local sockets', () => {
  it('a burst of 13,000 meta changes in a second reaches each local socket as at most ten frames, the newest per thread', async () => {
    const ids: string[] = []
    for (let i = 0; i < 30; i++) {
      const id = `burst-${i}`
      ids.push(id)
      // Straight into the table: a create would boot a real harness.
      server.store.insertSession({
        id, parentId: null, projectId: null, workspaceId: null, threadType: 'chat', planPath: null, provider: 'claude',
        model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: root, status: 'idle', pinned: false,
        archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null,
        frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1
      })
    }
    const sockets = [await open(`ws://127.0.0.1:${server.port}/`), await open(`ws://127.0.0.1:${server.port}/`)]
    await sleep(300)
    const marks = sockets.map((s) => s.frames.length)
    // 13,000 context readings over ~0.5 s, each a meta push to every socket.
    let tokens = 0
    for (let chunk = 0; chunk < 5; chunk++) {
      for (let k = 0; k < 2_600; k++) {
        tokens++
        server.registry.append(ids[tokens % ids.length], { type: 'context', tokens, window: 1_000_000 })
      }
      await sleep(100)
    }
    // The last reading of every thread reaches every socket; how long that takes is the box's business.
    const lastTokens = (sock: Socket, id: string): number | undefined =>
      sock.frames
        .flatMap((f) => (f.push === 'sessions' ? f.sessions : f.push === 'session' ? [f.session] : []))
        .filter((m: { id: string }) => m.id === id)
        .at(-1)?.context?.tokens
    await waitFor(() => sockets.every((sock) => ids.every((id, n) => lastTokens(sock, id) === 13_000 - ((13_000 - n) % ids.length))))
    for (const [i, sock] of sockets.entries()) {
      const metaFrames = sock.frames.slice(marks[i]).filter((f) => f.push === 'session' || f.push === 'sessions')
      expect(metaFrames.length).toBeGreaterThan(0)
      expect(metaFrames.length).toBeLessThanOrEqual(10)
      const last = new Map<string, number>()
      for (const f of metaFrames) for (const m of f.push === 'sessions' ? f.sessions : [f.session]) {
        if (!ids.includes(m.id)) continue
        expect(m.context.tokens).toBeGreaterThan(last.get(m.id) ?? 0)
        last.set(m.id, m.context.tokens)
      }
      for (const [n, id] of ids.entries()) expect(last.get(id)).toBe(13_000 - ((13_000 - n) % ids.length))
    }
    for (const sock of sockets) sock.ws.close()
  })
})

describe('session.focus', () => {
  it('each socket names one thread; the host keeps the union, widened to subagents and a master\'s batch, and a closed socket drops its own', async () => {
    const row = (id: string, extra: { parentId?: string; masterId?: string } = {}) =>
      server.store.insertSession({
        id, parentId: extra.parentId ?? null, projectId: null, workspaceId: null, threadType: 'chat', planPath: null, provider: 'claude',
        model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: root, status: 'idle', pinned: false,
        archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null,
        frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1,
        ...(extra.masterId ? { masterId: extra.masterId } : {})
      })
    row('focus-root')
    row('focus-sub', { parentId: 'focus-root' })
    row('focus-master')
    row('focus-child', { masterId: 'focus-master' })
    row('focus-other')
    const a = await open(`ws://127.0.0.1:${server.port}/`)
    const b = await open(`ws://127.0.0.1:${server.port}/`)
    expect((await a.request('session.focus', { sessionId: 'focus-root' })).ok).toBe(true)
    expect((await b.request('session.focus', { sessionId: 'focus-master' })).ok).toBe(true)
    const live = (): string[] =>
      ['focus-root', 'focus-sub', 'focus-master', 'focus-child', 'focus-other'].filter((id) => server.isInteractive(id))
    expect(live()).toEqual(['focus-root', 'focus-sub', 'focus-master', 'focus-child'])
    // A window losing focus clears its socket's thread only.
    await a.request('session.focus', { sessionId: null })
    expect(live()).toEqual(['focus-master', 'focus-child'])
    await a.request('session.focus', { sessionId: 'focus-other' })
    expect(live()).toEqual(['focus-master', 'focus-child', 'focus-other'])
    b.ws.close()
    await b.closed
    await waitFor(() => !server.isInteractive('focus-master'))
    expect(live()).toEqual(['focus-other'])
    a.ws.close()
    await a.closed
    await waitFor(() => !server.isInteractive('focus-other'))
    expect(live()).toEqual([])
  })

  it('a focused thread\'s send is admitted over a full running cap; an unfocused one queues', async () => {
    const row = (id: string, status: 'running' | 'idle') =>
      server.store.insertSession({
        id, parentId: null, projectId: null, workspaceId: null, threadType: 'chat', planPath: null, provider: 'claude',
        model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: root, status, pinned: false,
        archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null,
        frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1
      })
    row('cap-busy', 'running')
    row('cap-focused', 'idle')
    row('cap-plain', 'idle')
    const sock = await owner()
    // Slots are counted by handle, never by a row's status: the busy thread holds one as if its harness were up.
    const liveSpy = vi.spyOn(server.registry, 'liveIds').mockReturnValue(new Set(['cap-busy']))
    const running = server.registry.scheduler.counts().running
    expect(running).toBe(1)
    expect((await sock.request('admission.set', { cap: running })).ok).toBe(true)
    expect((await sock.request('session.focus', { sessionId: 'cap-focused' })).ok).toBe(true)
    const send = (id: string) => server.registry.scheduler.admit({ id, after: undefined, parentId: null })
    expect(send('cap-busy')).toBe('start')
    expect(send('cap-plain')).toBe('queue')
    expect(send('cap-focused')).toBe('start')
    liveSpy.mockRestore()
    expect((await sock.request('admission.set', { cap: null })).ok).toBe(true)
    sock.ws.close()
    await sock.closed
  })
})

describe('live edits', () => {
  it('a live edit reaches only the sockets subscribed to a thread that owns it', async () => {
    const { emitLiveEdit } = await import('../livediff')
    for (const id of ['edit-a', 'edit-b']) {
      server.store.insertSession({
        id, parentId: null, projectId: null, workspaceId: null, threadType: 'chat', planPath: null, provider: 'claude',
        model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: root, status: 'idle', pinned: false,
        archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null,
        frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1
      })
    }
    const watchingA = await open(`ws://127.0.0.1:${server.port}/`)
    const watchingNone = await open(`ws://127.0.0.1:${server.port}/`)
    expect((await watchingA.request('session.subscribe', { sessionId: 'edit-a' })).ok).toBe(true)
    const edit = (path: string, sessionIds: string[]) =>
      emitLiveEdit({ push: 'live-edit', cwd: root, sessionIds, edit: { path, kind: 'changed', adds: 1, dels: 0, diff: '+x', ts: Date.now() } })
    edit('a.ts', ['edit-a'])
    edit('b.ts', ['edit-b'])
    // A subagent's edit names its root too: a socket on the root hears it.
    edit('sub.ts', ['sub-of-a', 'edit-a'])
    const paths = (sock: Socket): string[] =>
      sock.frames.flatMap((f) => (f.push === 'live-edits' ? f.items.map((i: { edit: { path: string } }) => i.edit.path) : f.push === 'live-edit' ? [f.edit.path] : []))
    await waitFor(() => paths(watchingA).length >= 2)
    // and long enough after for a push that should not come to have come
    await sleep(200)
    expect(paths(watchingA)).toEqual(['a.ts', 'sub.ts'])
    expect(paths(watchingNone)).toEqual([])
    for (const sock of [watchingA, watchingNone]) sock.ws.close()
  })
})

describe('session.events with subscribe', () => {
  it('one request answers the tail and subscribes the socket: the next row arrives as a push, nothing between', async () => {
    const id = 'one-trip'
    server.store.insertSession({
      id, parentId: null, projectId: null, workspaceId: null, threadType: 'chat', planPath: null, provider: 'claude',
      model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: root, status: 'idle', pinned: false,
      archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null,
      frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1
    })
    for (let i = 0; i < 3; i++) server.registry.append(id, { type: 'user-text', text: `turn ${i}` } as never)
    const remote = await open(`ws://127.0.0.1:${server.port}/?profile=remote`)
    const page = await remote.request('session.events', { sessionId: id, afterSeq: 0, tail: 300, subscribe: true })
    expect(page.ok).toBe(true)
    expect(page.result.subscribed).toBe(true)
    expect(page.result.rows.map((r: { seq: number }) => r.seq)).toEqual([1, 2, 3])
    server.registry.append(id, { type: 'user-text', text: 'after' } as never)
    const pushed = (): number[] =>
      remote.frames.flatMap((f) =>
        f.push === 'events' && f.sessionId === id ? f.rows.map((r: { seq: number }) => r.seq) : f.push === 'event' && f.row.sessionId === id ? [f.row.seq] : []
      )
    await waitFor(() => pushed().length > 0)
    expect(pushed()).toEqual([4])
    // Without the flag the page says nothing, and the socket hears nothing new.
    const plain = await open(`ws://127.0.0.1:${server.port}/?profile=remote`)
    const unsubscribed = await plain.request('session.events', { sessionId: id, afterSeq: 0, tail: 300 })
    expect(unsubscribed.result.subscribed).toBeUndefined()
    server.registry.append(id, { type: 'user-text', text: 'later' } as never)
    await sleep(400)
    expect(plain.frames.some((f) => (f.push === 'events' || f.push === 'event') && (f.sessionId === id || f.row?.sessionId === id))).toBe(false)
    for (const sock of [remote, plain]) sock.ws.close()
  })
})

// Last: it stops the listener every other test talks to.
describe('remote.settings.set', () => {
  it('closes the port when disabled and keeps a paired browser working when it returns', async () => {
    const cookie = await cookieFor(['approve'])
    const local = await owner()
    const off = await local.request('remote.settings.set', { enabled: false })
    expect(off.ok).toBe(true)
    await waitFor(() => server.remote === null)
    expect(server.remote).toBeNull()
    expect((await local.request('remote.status')).result).toMatchObject({
      enabled: false,
      running: false,
      port: 0
    })
    await expect(fetch(base + '/healthz')).rejects.toThrow()
    const on = await local.request('remote.settings.set', { enabled: true })
    expect(on.ok).toBe(true)
    await waitFor(() => !!(server.remote && server.remote.port > 0))
    expect(server.remote!.port).toBeGreaterThan(0)
    base = `http://127.0.0.1:${server.remote!.port}`
    expect((await call('GET', '/healthz')).body).toBe('ok')
    const headers = { Cookie: cookie, Origin: base }
    await waitForOwnerUi(headers)
    expect(await upgradeStatus(base.replace('http', 'ws') + '/ws', headers)).toBe(101)
    expect((await local.request('remote.status')).result).toMatchObject({
      enabled: true,
      running: true,
      port: server.remote!.port
    })
    local.ws.close()
  })
})

describe('the relay (remote/relay.ts): a lane to another host through this one', () => {
  const MAC = 'env_relayMac000000000000a'
  const wsBase = (): string => base.replace('http', 'ws')
  const ticketFor = async (token: string): Promise<string> => (await call('POST', '/api/ticket', { headers: bearer(token) })).body.ticket
  const until = (test: () => boolean): Promise<void> => waitFor(test)

  it("names give in the giver's hello but leaves it out for another live admin", async () => {
    const { Givers } = await import('../devices/giver')
    const { key, token } = await server.remoteAuth.createKey({ name: 'mac', audience: 'client', caps: ['admin'], createdBy: 'local' })
    const other = await adminKey()
    const giver = vi.spyOn(Givers.prototype, 'giver').mockReturnValue({ keyId: key.id, identity: { signPublic: 'sign', sealPublic: 'seal' }, name: 'Mac', at: Date.now() })
    try {
      for (const [bearerToken, caps] of [[token, ['admin', 'read', 'give']], [other, ['admin', 'read']]] as const) {
        const sock = await open(`${wsBase()}/ws?ticket=${await ticketFor(bearerToken)}`)
        try {
          expect(await firstFrame(sock)).toMatchObject({ push: 'hello', caps })
        } finally {
          sock.ws.close()
        }
      }
    } finally {
      giver.mockRestore()
    }
  })

  it('refuses a lane to a host that is not registered with 503, and names hosts in /api/hello to a known caller only', async () => {
    const { token } = await server.remoteAuth.createKey({ name: 'phone-relay-0', audience: 'client', caps: ['operate'], createdBy: 'local' })
    expect(await upgradeStatus(`${wsBase()}/ws?ticket=${await ticketFor(token)}&host=${MAC}`)).toBe(503)
    expect((await call('GET', '/api/hello')).body.hosts).toBeUndefined()
    expect(Array.isArray((await call('GET', '/api/hello', { headers: bearer(token) })).body.hosts)).toBe(true)
  })

  it("refuses a device key's relayed lane unless its ticket came from a proved socket", async () => {
    const { token } = await server.remoteAuth.createKey({ name: 'pc-relay-0', audience: 'client', caps: ['approve', 'device', 'operate', 'read'], createdBy: 'local' })
    expect(await upgradeStatus(`${wsBase()}/ws?ticket=${await ticketFor(token)}&host=${MAC}`)).toBe(403)
  })

  it('exchanges browser endpoints at registration and heartbeat, only over a peer socket', async () => {
    const from = 'env_browser_endpoints'
    const presence = { screen: 'unlocked', power: 'awake', at: 1 }
    const browserEndpoints = { listenerPorts: [8191], lanAddresses: ['192.168.40.9', 'peer.local'], remoteRoutes: ['https://peer.example'] }
    const token = await adminKey()
    const browser = await open(`${wsBase()}/ws?ticket=${await ticketFor(token)}`, { Origin: base })
    const peer = await open(`${wsBase()}/ws?ticket=${await ticketFor(token)}`)
    const registration = { from, offers: [], presence, browserEndpoints }
    try {
      expect((await browser.request('peer.register', registration)).error).toMatch(/browser endpoints require a peer socket/)
      expect((await peer.request('peer.register', registration)).result).toMatchObject({
        environmentId: server.environmentId,
        browserEndpoints: { listenerPorts: expect.arrayContaining([server.remote!.port]) }
      })
      const updated = { ...browserEndpoints, listenerPorts: [8192] }
      const renewed = await peer.request('peer.presence', { from, presence, browserEndpoints: updated })
      expect(renewed.result).toMatchObject({ ok: true, browserEndpoints: { listenerPorts: expect.arrayContaining([server.remote!.port]) } })
      expect(JSON.parse(server.store.getSetting(`remote.browserEndpoints.inbound.${from}`)!)).toEqual(updated)
      expect((await browser.request('peer.presence', { from, presence, browserEndpoints })).error).toMatch(/not registered on this socket/)
      expect((await browser.request('relay.browserEndpoints', { from, args: {} })).error).toMatch(/registered peer socket/)
      expect((await peer.request('relay.browserEndpoints', { from, args: {} })).result).toMatchObject({
        ack: true,
        browserEndpoints: { listenerPorts: expect.arrayContaining([server.remote!.port]) }
      })
    } finally {
      browser.ws.close()
      peer.ws.close()
    }
  })

  it('a ticket minted over a window\'s socket never opens a peer socket, Origin or not; an HTTPS ticket still does', async () => {
    const from = 'env_window_ticket'
    const presence = { screen: 'unlocked', power: 'awake', at: 1 }
    const registration = { from, offers: [], presence, browserEndpoints: { listenerPorts: [8191], lanAddresses: [], remoteRoutes: [] } }
    const token = await adminKey()
    const window = await open(`${wsBase()}/ws?ticket=${await ticketFor(token)}`, { Origin: base })
    const minted = await window.request('remote.ticket', {})
    expect(minted.ok).toBe(true)
    // The same key, redeemed by a client that sends no Origin: still a window's socket.
    const native = await open(`${wsBase()}/ws?ticket=${minted.result.ticket}`)
    const peer = await open(`${wsBase()}/ws?ticket=${await ticketFor(token)}`)
    try {
      expect((await native.request('peer.register', registration)).error).toMatch(/browser endpoints require a peer socket/)
      expect((await peer.request('peer.register', registration)).result).toMatchObject({ environmentId: server.environmentId })
    } finally {
      for (const s of [window, native, peer]) s.ws.close()
    }
  })

  it('holds a moved public owner route until the connected peer acknowledges it', async () => {
    const from = 'env_browser_move'
    const oldOrigin = server.store.getSetting('remote.publicOrigin')
    const peer = await open(`${wsBase()}/ws?ticket=${await ticketFor(await adminKey())}`)
    const cookie = await cookieFor(['approve'])
    const oldHost = 'moved.example:8442'
    server.store.setSetting('remote.publicOrigin', `https://${oldHost}`)
    const oldHeaders = { Cookie: cookie, Host: oldHost, Origin: `https://${oldHost}`, 'X-Forwarded-Proto': 'https' }
    await waitForOwnerUi(oldHeaders)
    const old = await open(`${wsBase()}/ws`, oldHeaders)
    const Host = 'moved.example:8443'
    const Origin = `https://${Host}`
    const headers = { Cookie: cookie, Host, Origin, 'X-Forwarded-Proto': 'https' }
    const args = { from, args: {} }
    try {
      expect((await peer.request('peer.register', { from, offers: [] })).ok).toBe(true)
      expect((await peer.request('relay.browserEndpoints', args)).result.browserEndpoints).toBeDefined()
      server.store.setSetting('remote.publicOrigin', Origin)
      await waitFor(() => peer.frames.some((f) => f.push === 'peer.call' && f.method === 'relay.browserEndpoints'))
      const move = peer.frames.find((f) => f.push === 'peer.call' && f.method === 'relay.browserEndpoints')
      expect(move.params.args.browserEndpoints.remoteRoutes).toContain(Origin)
      expect((await peer.request('relay.browserEndpoints', args)).result.browserEndpoints).toBeUndefined()
      await old.closed
      expect((await call('GET', '/ui/', { headers })).status).toBe(503)
      expect(await upgradeStatus(`${wsBase()}/ws`, headers)).toBe(503)
      await sleep(500)
      expect((await call('GET', '/ui/', { headers })).status).toBe(503)

      expect((await peer.request('peer.reply', { callId: move.callId, ok: true, result: { ack: true } })).ok).toBe(true)
      expect((await peer.request('relay.browserEndpoints', args)).result.browserEndpoints.remoteRoutes).toContain(Origin)
      expect((await call('GET', '/ui/', { headers })).status).toBe(200)
      expect(await upgradeStatus(`${wsBase()}/ws`, headers)).toBe(101)
      expect((await call('GET', '/ui/', { headers: { ...headers, Host: 'moved.example:8444' } })).status).toBe(403)
    } finally {
      old.ws.close()
      peer.ws.close()
      await peer.closed
      server.store.setSetting('remote.publicOrigin', oldOrigin)
      await waitForOwnerUi({ Cookie: cookie })
    }
  }, 10_000)

  it('carries a phone to a registered host: the hello under its id, frames both ways, presence, revoke and the drop', async () => {
    // The "Mac": an admin link that registers with the relay offer and serves relay.* peer calls.
    const mac = await open(`${wsBase()}/ws?ticket=${await ticketFor(await adminKey())}`)
    await firstFrame(mac)
    const lanes: string[] = []
    const answered: unknown[] = []
    mac.ws.on('message', (d) => {
      const frame = JSON.parse(String(d))
      if (frame.push !== 'peer.call') return
      const { callId, method, params } = frame
      const reply = (result: unknown): void => void mac.request('peer.reply', { callId, ok: true, result })
      if (method === 'relay.open') {
        lanes.push(params.args.socketId)
        reply({ ok: true, contract: 1 })
      } else if (method === 'relay.frame') {
        answered.push(params.args.frame)
        reply({ ok: true })
        void mac.request('relay.frames', { from: MAC, socketId: params.args.socketId, frames: [{ id: params.args.frame.id, ok: true, result: `answered ${params.args.frame.method} on the Mac` }] })
      } else reply({ ok: true })
    })
    expect(
      (await mac.request('peer.register', { from: MAC, offers: ['mac-bridge', 'relay'], name: 'Studio', presence: { screen: 'unlocked', power: 'awake', at: 1 }, build: { release: 9, version: '1.0.9', sha: null, platform: 'darwin' } })).ok
    ).toBe(true)
    const { key, token } = await server.remoteAuth.createKey({ name: 'phone-relay', audience: 'client', caps: ['operate'], createdBy: 'local' })
    expect((await call('GET', '/api/hello', { headers: bearer(token) })).body.hosts).toEqual([
      expect.objectContaining({ environmentId: MAC, name: 'Studio', platform: 'darwin', link: 'up', screen: 'unlocked', power: 'awake' })
    ])
    // A direct lane's hello names the host too.
    const direct = await open(`${wsBase()}/ws?ticket=${await ticketFor(token)}`)
    expect((await firstFrame(direct)).hosts).toEqual([expect.objectContaining({ environmentId: MAC, link: 'up' })])

    const phone = await open(`${wsBase()}/ws?ticket=${await ticketFor(token)}&host=${MAC}`)
    expect(await firstFrame(phone)).toMatchObject({
      push: 'hello',
      environmentId: MAC,
      via: server.environmentId,
      caps: ['operate', 'read'],
      key: { id: key.id, name: 'phone-relay' },
      build: { version: '1.0.9' },
      presence: { environmentId: MAC, link: 'up' }
    })
    await until(() => lanes.length === 1)
    expect(await phone.request('session.list', {})).toEqual({ id: expect.any(String), ok: true, result: 'answered session.list on the Mac' })
    expect(answered).toEqual([{ id: expect.any(String), method: 'session.list', params: {} }])
    // The box's own gate and the relay's refusals never cross.
    expect((await phone.request('app.listThreads', { sessionId: 'x' })).error).toBe('forbidden: app.listThreads is local-only')
    expect((await phone.request('remote.keys.list', {})).error).toBe('forbidden: remote.keys.list needs admin')
    expect((await phone.request('hosts.facts', {})).error).toBe('forbidden: hosts.facts does not relay to another host')
    expect((await phone.request('remote.push.status', {})).ok).toBe(true)
    expect(answered).toHaveLength(1)

    // The Mac locks: every remote socket hears it; the screen method is refused, the rest runs.
    await mac.request('peer.presence', { from: MAC, presence: { screen: 'locked', power: 'awake', at: 2 } })
    await until(() => phone.frames.some((f) => f.push === 'presence'))
    expect(phone.frames.find((f) => f.push === 'presence').hosts[0]).toMatchObject({ environmentId: MAC, screen: 'locked' })
    await until(() => direct.frames.some((f) => f.push === 'presence'))
    expect((await phone.request('host.device.openXcode', { udid: 'U' })).error).toBe('unavailable: the Mac is locked')
    // A host may speak only for itself, on its own socket.
    expect((await direct.request('peer.presence', { from: MAC, presence: { screen: 'unlocked', power: 'awake', at: 3 } })).error).toMatch(/^forbidden: /)

    // Revoking the key closes its relayed lane with every other socket.
    expect(server.remoteAuth.revokeKey(key.id)).toBe(true)
    expect(await phone.closed).toMatchObject({ code: 4001 })
    expect(await direct.closed).toMatchObject({ code: 4001 })

    // The Mac's link drops: the host is listed down, and a new lane is refused 503.
    mac.ws.close()
    await mac.closed
    const { token: again } = await server.remoteAuth.createKey({ name: 'phone-relay-2', audience: 'client', caps: ['operate'], createdBy: 'local' })
    await until(() => server.relay.presenceOf(MAC)?.link === 'down')
    expect((await call('GET', '/api/hello', { headers: bearer(again) })).body.hosts[0]).toMatchObject({ environmentId: MAC, link: 'down' })
    expect(await upgradeStatus(`${wsBase()}/ws?ticket=${await ticketFor(again)}&host=${MAC}`)).toBe(503)
  })
})

describe('the setup link (devices/setupPairings.ts)', () => {
  it('GET /setup is a static page that runs no script and is never cached', async () => {
    const page = await call('GET', '/setup')
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("script-src 'none'")
    expect(page.headers.get('cache-control')).toBe('no-store')
    expect(String(page.body)).not.toContain('<script')
  })

  it('an unknown code is a 404; a setup pairing is refused over /api/pairings', async () => {
    expect((await call('POST', '/api/setup/peek', { body: { code: 'ZZZZZ-ZZZZZ' } })).status).toBe(404)
    const made = await call('POST', '/api/pairings', { headers: bearer(await adminKey()), body: { name: 'PC', audience: 'client', caps: ['read'], setup: { verifier: 'v', bundle: 'b', name: 'PC' } } })
    expect(made.status).toBe(400)
  })

  it('a pending key reaches /api/setup/* alone: no ticket, no socket, a public hello', async () => {
    const { token } = await server.remoteAuth.createKey({ name: 'pending', audience: 'client', caps: ['pending'], createdBy: 'local' })
    expect((await call('POST', '/api/ticket', { headers: bearer(token) })).status).toBe(403)
    expect((await call('GET', '/api/keys', { headers: bearer(token) })).status).toBe(403)
    const hello = await call('GET', '/api/hello', { headers: bearer(token) })
    expect(hello.body.key).toBeUndefined()
    // Bound to nothing, its setup has ended.
    expect((await call('POST', '/api/setup/status', { headers: bearer(token), body: {} })).status).toBe(410)
  })
})
