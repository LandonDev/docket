import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { startFakeConvex, type FakeConvex } from './fakeConvex'
import { servicePaths } from './config'
import { PUBLIC_ROUTES, routeFor } from './routes'
import { HASHED_ASSET } from './routes/hosted'
import { fillShell, meetPageOf } from './routes/meet'
import { callerKey, publicCall, sameOrigin, Window, type PublicAnswer, type PublicAsk, type PublicRules } from './routes/public'
import type { RouteCtx } from './routes/route'
import { startWorkService, type RunningService } from './serve'
import type { ServiceConfig, ServiceOrigins } from './wire'

/*
 * Routes are closed by host as well as by path (docs/agents/work-service.md): what the meeting pages' own host
 * answers, what every other host refuses of it, over HTTP and at a socket's upgrade, on the real listener.
 */

const MEET = 'https://meet.landonhale.com'
const SHARE = 'https://share.landonhale.com'
const DOCKET = 'https://docket.landonhale.com'
const TEMPCODE = 'https://tempcode.landonhale.com'
const BOX: ServiceOrigins = { allowed: [DOCKET, TEMPCODE, SHARE], guest: SHARE, loopback: false, meet: MEET }
const ID = 'AbCdEfGh01234567'

const open: { dirs: string[]; services: RunningService[]; convex: FakeConvex[] } = { dirs: [], services: [], convex: [] }
afterEach(async () => {
  await Promise.all(open.services.splice(0).map((s) => s.stop().catch(() => {})))
  await Promise.all(open.convex.splice(0).map((c) => c.close()))
  for (const d of open.dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function rig(origins?: ServiceOrigins): Promise<RunningService> {
  const dir = mkdtempSync(join(tmpdir(), 'meet-host-'))
  open.dirs.push(dir)
  const convex = await startFakeConvex()
  open.convex.push(convex)
  const hosted = join(dir, 'hosted')
  for (const page of ['guest', 'form', 'meet']) mkdirSync(join(hosted, page), { recursive: true })
  writeFileSync(join(hosted, 'index.html'), '<!doctype html><p>hosted</p>')
  mkdirSync(join(hosted, 'assets'), { recursive: true })
  writeFileSync(join(hosted, 'assets', 'meet-Ci4nWB3-.css'), 'body{}')
  writeFileSync(join(hosted, 'scheme.js'), '//')
  writeFileSync(join(hosted, 'guest', 'index.html'), '<!doctype html><p>guest</p>')
  writeFileSync(join(hosted, 'meet', 'index.html'), '<!doctype html><title>__MEET_TITLE__</title><meta name="description" content="__MEET_DESC__"><p>meet</p>')
  mkdirSync(join(dir, 'data'), { recursive: true })
  const config: ServiceConfig = {
    port: 0,
    socketPath: servicePaths(join(dir, 'data')).socketPath,
    secret: 's'.repeat(43),
    dataDir: join(dir, 'data', 'work-service'),
    hostedDir: hosted,
    host: 'env_box',
    lifeos: { here: true, url: convex.url },
    trusted: [],
    links: [],
    ...(origins ? { origins } : {})
  }
  const service = await startWorkService(config, { jwt: async () => 'owner-jwt', log: () => {} })
  open.services.push(service)
  return service
}

/** One request to the listener under the host a browser would name. */
function get(port: number, host: string, path: string, method = 'GET'): Promise<{ status: number; text: string; headers: IncomingMessage['headers'] }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { Host: host } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString(), headers: res.headers }))
    })
    req.on('error', reject)
    req.end()
  })
}

/** A socket's upgrade under a host: 101 when it opened, else the status it was refused with. */
function upgrade(port: number, host: string, path: string, origin?: string): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { Host: host }, ...(origin ? { origin } : {}) })
    ws.on('open', () => (ws.terminate(), resolve(101)))
    ws.on('unexpected-response', (_q, res) => (ws.terminate(), resolve(res.statusCode ?? 0)))
    ws.on('error', () => resolve(0))
  })
}

const MEET_PATHS = [`/p/${ID}`, '/b/intro-call', '/b/intro-call/30', `/d/${ID}`]
/** Everything else the listener serves somewhere, and the remote listener's own paths, which it never serves. */
const OTHER_PATHS = ['/', '/ui', '/ui/index.html', '/ws', '/pair', '/api/session', `/g/${ID}`, `/g/${ID}/open`, `/f/${ID}`, `/f/${ID}/form`, '/w/open', '/w/doc/kd1', '/w/sheet/ks1', '/w/office', `/w/full/${'a'.repeat(64)}/x`, '/internal/doc/read']
const SOCKET_PATHS = ['/w/doc/kd1', '/w/sheet/ks1', `/g/ws/${ID}`, '/w/office', `/w/full/${'a'.repeat(64)}/x`]

describe('a hosted file', () => {
  it('named by its own content may be kept by the browser; a page and every other file is read afresh', async () => {
    const s = await rig(BOX)
    const host = 'meet.landonhale.com'
    const kept = await get(s.port, host, '/w/hosted/assets/meet-Ci4nWB3-.css')
    expect(kept.status).toBe(200)
    expect(kept.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    for (const path of ['/w/hosted/meet/index.html', '/w/hosted/scheme.js', `/p/${'A'.repeat(16)}`]) expect((await get(s.port, host, path)).headers['cache-control'], path).toBe('no-store')
    for (const name of ['/assets/meet.css', '/assets/sub/meet-Ci4nWB3-.css', '/meet-Ci4nWB3-.css', '/assets/meet-short.css']) expect(HASHED_ASSET.test(name), name).toBe(false)
  })
})

describe("the meeting pages' host", () => {
  it('answers its pages, the hosted files and the health mark, and nothing else', async () => {
    const s = await rig(BOX)
    const host = 'meet.landonhale.com'
    for (const path of MEET_PATHS) {
      const res = await get(s.port, host, path)
      expect(res.status, path).toBe(200)
      expect(res.text, path).toContain('<p>meet</p>')
      expect(res.headers['content-security-policy'], path).toContain("default-src 'none'")
      expect(res.headers['set-cookie'], path).toBeUndefined()
    }
    expect((await get(s.port, host, '/w/healthz')).text).toBe(s.mark)
    expect((await get(s.port, host, '/w/hosted/meet/index.html')).status).toBe(200)
    for (const path of OTHER_PATHS) expect((await get(s.port, host, path)).status, path).toBe(404)
    // A page of another kind served as a hosted file is a file, not a route: it opens nothing without its own routes.
    for (const path of [`/g/${ID}/open`, `/f/${ID}`]) expect((await get(s.port, host, path, 'POST')).status, `POST ${path}`).toBe(404)
  })

  it('serves no address of a shape it never made', async () => {
    const s = await rig(BOX)
    for (const path of ['/p/short', `/p/${ID}/x`, `/d/${ID}x`, '/b/Has-Capitals', '/b/-dash', '/b/a/b/c', '/p/', '/b/', '/d', '/p'])
      expect((await get(s.port, 'meet.landonhale.com', path)).status, path).toBe(404)
    // The pages are read, never posted to.
    expect((await get(s.port, 'meet.landonhale.com', `/p/${ID}`, 'POST')).status).toBe(405)
  })

  it('opens no socket at all, whatever page asks', async () => {
    const s = await rig(BOX)
    for (const path of [...SOCKET_PATHS, `/p/${ID}`, '/m/poll/x'])
      for (const origin of [undefined, MEET, DOCKET, SHARE]) expect(await upgrade(s.port, 'meet.landonhale.com', path, origin), `${path} from ${origin}`).toBe(404)
  })

  it('is not found on every other host: the guest pages\', the owner\'s two names and loopback', async () => {
    const s = await rig(BOX)
    for (const host of ['share.landonhale.com', 'docket.landonhale.com', 'tempcode.landonhale.com', `127.0.0.1:${s.port}`, 'localhost', 'evil.example', 'meet.landonhale.com.evil.example', '']) {
      for (const path of [...MEET_PATHS, '/m/poll/x', `/m/booking/${ID}`]) expect((await get(s.port, host, path)).status, `${host}${path}`).toBe(404)
      // What those hosts served before is still served.
      expect((await get(s.port, host, '/w/healthz')).status, `${host} healthz`).toBe(200)
      expect((await get(s.port, host, '/w/hosted/index.html')).status, `${host} hosted`).toBe(200)
    }
    // An owner's socket still reaches its route on the owner's host (the route then asks for its token).
    expect(await upgrade(s.port, 'docket.landonhale.com', '/w/doc/kd1', DOCKET)).not.toBe(404)
  })

  it('with no origin set, only an isolated instance serves the pages, and only on loopback', async () => {
    const isolated = await rig({ allowed: [], guest: null, loopback: true, meet: null })
    for (const path of MEET_PATHS) {
      expect((await get(isolated.port, `127.0.0.1:${isolated.port}`, path)).status, path).toBe(200)
      expect((await get(isolated.port, `localhost:${isolated.port}`, path)).status, path).toBe(200)
      expect((await get(isolated.port, 'meet.landonhale.com', path)).status, path).toBe(404)
      expect((await get(isolated.port, '127.0.0.1.evil.example', path)).status, path).toBe(404)
    }
    // Beside the rest, which a proof instance serves as before.
    expect((await get(isolated.port, `127.0.0.1:${isolated.port}`, '/w/hosted/guest/index.html')).status).toBe(200)

    const installed = await rig({ allowed: [DOCKET, TEMPCODE], guest: null, loopback: false, meet: null })
    for (const host of ['docket.landonhale.com', `127.0.0.1:${installed.port}`, 'meet.landonhale.com'])
      for (const path of MEET_PATHS) expect((await get(installed.port, host, path)).status, `${host}${path}`).toBe(404)
  })

  it('a proof that names a loopback origin holds that origin to the meeting routes too', async () => {
    const s = await rig()
    const host = `127.0.0.1:${s.port}`
    s.setOrigins({ allowed: [], guest: null, loopback: true, meet: `http://${host}` })
    expect((await get(s.port, host, `/p/${ID}`)).status).toBe(200)
    expect((await get(s.port, host, `/g/${ID}`)).status).toBe(404)
    expect(await upgrade(s.port, host, '/w/doc/kd1')).toBe(404)
    // The same listener under its other loopback name is not the meeting origin.
    expect((await get(s.port, `localhost:${s.port}`, `/p/${ID}`)).status).toBe(404)
    // Put back to none: the origin setting is live, no restart.
    s.setOrigins({ allowed: [], guest: null, loopback: true, meet: null })
    expect((await get(s.port, host, `/g/${ID}`)).status).not.toBe(404)
  })
})

describe('routeFor', () => {
  const names = (host: string, path: string, origins: ServiceOrigins, how: 'http' | 'upgrade' = 'http') => routeFor(host, path, origins, how)?.route.name ?? null

  it('every route but the meeting pages is found on any host that is not theirs, as before', () => {
    const probes = ['/w/doc/kd1', '/w/hosted/x.js', '/w/healthz', '/w/sheet/ks1', '/w/open', `/g/${ID}`, '/w/office', `/f/${ID}`, `/w/full/${'a'.repeat(64)}/x`]
    const found = new Set(probes.map((p) => names('docket.landonhale.com', p, BOX)))
    expect(found.has(null)).toBe(false)
    expect(found.size).toBe(PUBLIC_ROUTES.length - 1)
    expect(names('docket.landonhale.com', `/p/${ID}`, BOX)).toBeNull()
  })

  it('compares the host exactly, port and case included', () => {
    expect(names('meet.landonhale.com', `/p/${ID}`, BOX)).toBe('the public meeting pages')
    expect(names('meet.landonhale.com:443', `/p/${ID}`, BOX)).toBeNull()
    expect(names('meet.landonhale.com.', `/p/${ID}`, BOX)).toBeNull()
    expect(names('xmeet.landonhale.com', `/p/${ID}`, BOX)).toBeNull()
    expect(names('meet.landonhale.com', '/w/healthz', BOX, 'upgrade')).toBeNull()
  })
})

describe("a meeting page's address and shell", () => {
  it('reads the three kinds of address and nothing else', () => {
    expect(meetPageOf(`/p/${ID}`)).toEqual({ kind: 'poll', id: ID })
    expect(meetPageOf(`/d/${ID}`)).toEqual({ kind: 'booking', id: ID })
    expect(meetPageOf('/b/intro-call')).toEqual({ kind: 'page', slug: 'intro-call' })
    expect(meetPageOf('/b/intro-call/30min')).toEqual({ kind: 'page', slug: 'intro-call', type: '30min' })
    for (const bad of ['/p', '/p/', '/p/x', `/p/${ID}/`, '/b/UPPER', '/b/a--', '/b/x/y/z', `/m/poll/${ID}`, `/q/${ID}`, `//p/${ID}`]) expect(meetPageOf(bad), bad).toBeNull()
  })

  it("fills the title tags escaped, so his words cannot open a tag or an attribute", () => {
    const html = '<title>__MEET_TITLE__</title><meta name="description" content="__MEET_DESC__"><meta property="og:title" content="__MEET_TITLE__">'
    const out = fillShell(html, `Intro <call> "quoted" & 'more'`, 'With $& Landon <b>')
    expect(out).toBe('<title>Intro &lt;call&gt; &quot;quoted&quot; &amp; &#39;more&#39;</title><meta name="description" content="With $&amp; Landon &lt;b&gt;"><meta property="og:title" content="Intro &lt;call&gt; &quot;quoted&quot; &amp; &#39;more&#39;">')
  })
})

describe('a public call', () => {
  const fakeReq = (o: { method?: string; host?: string; origin?: string; type?: string; body?: string; cf?: string }): IncomingMessage => {
    const listeners: Record<string, ((v?: unknown) => void)[]> = {}
    const req = {
      method: o.method ?? 'POST',
      url: '/m/x',
      headers: { ...(o.host !== undefined ? { host: o.host } : {}), ...(o.origin !== undefined ? { origin: o.origin } : {}), ...(o.type !== undefined ? { 'content-type': o.type } : {}), ...(o.cf ? { 'cf-connecting-ip': o.cf } : {}) },
      socket: { remoteAddress: '127.0.0.1' },
      destroy() {},
      on(event: string, fn: (v?: unknown) => void) {
        ;(listeners[event] ??= []).push(fn)
        if (event === 'end')
          queueMicrotask(() => {
            if (o.body !== undefined) for (const f of listeners.data ?? []) f(Buffer.from(o.body))
            for (const f of listeners.end ?? []) f()
          })
        return req
      }
    }
    return req as unknown as IncomingMessage
  }
  const fakeRes = () => {
    const out: { status?: number; headers?: Record<string, string>; body?: string; headersSent: boolean } = { headersSent: false }
    const res = {
      get headersSent() {
        return out.headersSent
      },
      writeHead(status: number, headers: Record<string, string>) {
        out.status = status
        out.headers = headers
        out.headersSent = true
      },
      end(body?: string) {
        out.body = body
      },
      once() {
        return res
      }
    }
    return { res: res as unknown as ServerResponse, out }
  }
  const logs: string[] = []
  const ctx = { log: (line: string) => logs.push(line) } as unknown as RouteCtx
  const ok = { host: 'meet.landonhale.com', origin: MEET, type: 'application/json', body: '{"a":1}' }
  const run = async (o: Parameters<typeof fakeReq>[0], rules: PublicRules = {}, handler: (ask: PublicAsk) => Promise<PublicAnswer> = async () => ({ status: 200, body: { ok: true } })) => {
    const { res, out } = fakeRes()
    await publicCall(fakeReq(o), res, ctx, rules, handler)
    return out
  }

  it("takes a state-changing call from this origin's page alone: exact scheme, host and port", () => {
    const from = (host: string, origin?: string) => sameOrigin(fakeReq({ host, ...(origin !== undefined ? { origin } : {}) }))
    expect(from('meet.landonhale.com', MEET)).toBe(true)
    expect(from('127.0.0.1:7001', 'http://127.0.0.1:7001')).toBe(true)
    for (const [host, origin] of [
      ['meet.landonhale.com', undefined],
      ['meet.landonhale.com', 'null'],
      ['meet.landonhale.com', 'http://meet.landonhale.com'],
      ['meet.landonhale.com', 'https://meet.landonhale.com:8443'],
      ['meet.landonhale.com', 'https://meet.landonhale.com.evil.example'],
      ['meet.landonhale.com', SHARE],
      ['meet.landonhale.com', `${MEET}/`],
      ['127.0.0.1:7001', 'http://127.0.0.1:7002'],
      ['127.0.0.1:7001', 'http://localhost:7001'],
      ['', MEET]
    ] as const)
      expect(from(host, origin), `${origin} on ${host}`).toBe(false)
  })

  it('refuses a foreign origin, a body that is not JSON, one that is too large and one that is no object, each with its status', async () => {
    expect((await run(ok)).status).toBe(200)
    expect((await run({ ...ok, origin: 'https://evil.example' })).status).toBe(403)
    expect((await run({ ...ok, origin: undefined })).status).toBe(403)
    expect((await run({ ...ok, type: 'text/plain' })).status).toBe(415)
    expect((await run({ ...ok, body: 'x'.repeat(17 * 1024) })).status).toBe(413)
    expect((await run({ ...ok, body: '{"a":' })).status).toBe(400)
    expect((await run({ ...ok, body: '[1]' })).status).toBe(400)
    expect((await run({ ...ok, body: 'x'.repeat(40 * 1024) }, { bodyMax: 64 * 1024 })).status).toBe(400)
  })

  it('reads need no origin and no body, and every answer carries the base headers and no cookie', async () => {
    const out = await run({ method: 'GET', host: 'meet.landonhale.com' })
    expect(out.status).toBe(200)
    expect(out.headers).toMatchObject({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Type': 'application/json; charset=utf-8' })
    expect(Object.keys(out.headers ?? {}).map((k) => k.toLowerCase())).not.toContain('set-cookie')
  })

  it('hands the route the caller by its /64, asks `before` first, and ends at the deadline', async () => {
    let seen = ''
    await run({ ...ok, cf: '2001:db8:1:2:3:4:5:6' }, {}, async (ask) => ((seen = ask.caller), { status: 200, body: {} }))
    expect(seen).toBe('2001:db8:1:2::/64')
    expect(callerKey('::ffff:203.0.113.7')).toBe('203.0.113.7')

    let ran = false
    const limited = await run(ok, { before: () => ({ status: 429, body: { error: 'slow down' } }) }, async () => ((ran = true), { status: 200, body: {} }))
    expect(limited.status).toBe(429)
    expect(ran).toBe(false)

    const slow = await run(ok, { deadlineMs: 20 }, () => new Promise((resolve) => setTimeout(() => resolve({ status: 200, body: {} }), 80)))
    expect(slow.status).toBe(504)
  })

  it('a route that throws is one sentence to the page, and the log names no id', async () => {
    logs.length = 0
    const { res, out } = fakeRes()
    const req = fakeReq(ok)
    ;(req as { url: string }).url = `/m/booking/${ID}/cancel`
    await publicCall(req, res, ctx, {}, async () => {
      throw new Error('boom')
    })
    expect(out.status).toBe(500)
    expect(JSON.parse(out.body ?? '{}')).toEqual({ error: 'That did not work. Try again in a minute.' })
    expect(logs.join('\n')).toContain('boom')
    expect(logs.join('\n')).not.toContain(ID)
  })

  it('a window counts per key and forgets the oldest key past its cap', () => {
    const w = new Window(2, 1000, 2)
    expect([w.take('a', 0), w.take('a', 1), w.take('a', 2)]).toEqual([true, true, false])
    expect(w.over('a', 3)).toBe(true)
    expect(w.take('a', 2000)).toBe(true)
    w.take('b', 2000)
    w.take('c', 2000)
    expect(w.size).toBe(2)
  })
})
