import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'
import { assetRequestFor, codingFor, createUiHandler, etagMatches, fencedUnder, mimeFor, rewriteCsp, UiFileCache } from './ui'

const INDEX = `<!doctype html><html><head><meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; media-src 'self' tempcode-asset:; frame-src tempcode-asset:" />
<title>TempCode</title></head><body></body></html>`

describe('rewriteCsp and the request host', () => {
  it('writes only a plain name or address into the page', () => {
    for (const host of ['tempcode.example.com', 'tempcode.example.com:8443', '127.0.0.1:5199', '[::1]:5199', 'box'])
      expect(rewriteCsp(INDEX, host, 'https')).toContain(`wss://${host} https://${host}`)
    // A host that could end the attribute, add a source or name every host leaves the page as it was.
    for (const host of ['x" onload="alert(1)', "x; script-src 'unsafe-inline'", 'a b', '*', '*.example.com', 'x/y', '', 'x:notaport', '-x.example'])
      expect(rewriteCsp(INDEX, host, 'https')).toBe(INDEX)
  })
})

describe('rewriteCsp', () => {
  it('adds the host to connect-src with wss behind https', () => {
    const out = rewriteCsp(INDEX, 'tempcode.example.com', 'https')
    expect(out).toContain("connect-src 'self' ws://127.0.0.1:* ws://localhost:* wss://tempcode.example.com https://tempcode.example.com;")
    expect(out).toContain("frame-src 'self' tempcode-asset:")
    expect(out.match(/Content-Security-Policy/g)).toHaveLength(1)
    expect(rewriteCsp(out, 'h', 'https').match(/frame-src 'self'/g)).toHaveLength(1)
  })
  it('uses ws for a plain http host', () => {
    expect(rewriteCsp(INDEX, '127.0.0.1:7679', 'http')).toContain('ws://127.0.0.1:7679 http://127.0.0.1:7679')
  })
  it('leaves a page without the meta alone', () => {
    expect(rewriteCsp('<html></html>', 'h', 'https')).toBe('<html></html>')
  })
})

describe('mimeFor', () => {
  it('spells the types module scripts and fonts need', () => {
    expect(mimeFor('/x/index-abc.js')).toBe('text/javascript; charset=utf-8')
    expect(mimeFor('/x/a.woff2')).toBe('font/woff2')
    expect(mimeFor('/x/a.wasm')).toBe('application/wasm')
    expect(mimeFor('/x/a.unknown')).toBeUndefined()
  })
})

describe('fencedUnder', () => {
  const root = '/srv/out/renderer'
  it('keeps paths under the root and refuses escapes', () => {
    expect(fencedUnder(root, 'assets/index.js')).toBe('/srv/out/renderer/assets/index.js')
    expect(fencedUnder(root, '/assets/index.js')).toBe('/srv/out/renderer/assets/index.js')
    expect(fencedUnder(root, '../main/index.js')).toBeNull()
    expect(fencedUnder(root, 'assets/../../x')).toBeNull()
    expect(fencedUnder(root, '%2e%2e/x')).toBeNull()
    expect(fencedUnder(root, '%zz')).toBeNull()
    expect(fencedUnder(root, '')).toBeNull()
    expect(fencedUnder(root, 'a%00b')).toBeNull()
  })
})

describe('assetRequestFor', () => {
  it('maps /asset/<host>/<path>?q onto the asset scheme and carries Range', () => {
    const r = assetRequestFor('/asset/file/abc123/clip.mp4?v=9', { method: 'GET', headers: { range: 'bytes=0-99' } })!
    expect(r.url).toBe('tempcode-asset://file/abc123/clip.mp4?v=9')
    expect(r.headers.get('range')).toBe('bytes=0-99')
    expect(assetRequestFor('/asset/logo/a%20b.png', { headers: {} })!.url).toBe('tempcode-asset://logo/a%20b.png')
    expect(assetRequestFor('/asset/page/s/p.html', { method: 'HEAD', headers: {} })!.method).toBe('HEAD')
    // The host a page lives on rides the route's query.
    expect(assetRequestFor('/asset/page/s/p.html?host=env_box', { headers: {} })!.url).toBe('tempcode-asset://page/s/p.html?host=env_box')
    expect(assetRequestFor('/asset/', { headers: {} })).toBeNull()
    expect(assetRequestFor('/asset/Logo/x', { headers: {} })).toBeNull()
    expect(assetRequestFor('/assets/index.js', { headers: {} })).toBeNull()
  })
})

/** A response that collects what the handler wrote (the file is piped in). */
class FakeRes extends Writable {
  status = 0
  headers: Record<string, string | number> = {}
  body = ''
  raw = Buffer.alloc(0)
  writeHead(status: number, headers: Record<string, string | number>): this {
    this.status = status
    this.headers = headers
    return this
  }
  _write(chunk: Buffer, _enc: string, cb: () => void): void {
    this.body += chunk.toString()
    this.raw = Buffer.concat([this.raw, chunk])
    cb()
  }
}

async function serve(
  path: string,
  rendererDir: string,
  signedIn: boolean | 'refused' = true,
  assets?: (r: Request) => Promise<Response>,
  headers: Record<string, string> = {},
  handler = createUiHandler({ rendererDir, assets })
): Promise<FakeRes> {
  const res = new FakeRes()
  const done = new Promise<void>((resolve) => res.on('finish', resolve))
  const answered = await handler({
    req: { method: 'GET', headers, url: path } as never,
    res: res as never,
    path,
    query: new URLSearchParams(),
    ip: '127.0.0.1',
    proto: 'https',
    host: 'tempcode.example',
    origin: 'https://tempcode.example',
    principal: async () => {
      if (signedIn === 'refused') throw new Error('session expired')
      return signedIn ? ({ session: { id: 's' }, principal: { audience: 'client' } } as never) : null
    },
    setCookie: () => {}
  })
  expect(answered).toBe(true)
  await done
  return res
}

describe('createUiHandler: the lazy chunks over /ui', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-ui-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="./assets/index-abc.js"></script>')
  writeFileSync(join(dir, 'assets', 'index-abc.js'), 'import("./SettingsView-def.js")')
  writeFileSync(join(dir, 'assets', 'SettingsView-def.js'), 'export const SettingsView = 1')

  it('serves a hashed chunk as an immutable module script behind the cookie', async () => {
    const res = await serve('/ui/assets/SettingsView-def.js', dir)
    expect(res.status).toBe(200)
    expect(res.headers['Content-Type']).toBe('text/javascript; charset=utf-8')
    expect(res.headers['Cache-Control']).toBe('public, max-age=31536000, immutable')
    expect(res.body).toBe('export const SettingsView = 1')
  })

  it('/pair answers its policy as a header equal to the meta, the script and the style nonced', async () => {
    const res = await serve('/pair', dir, false)
    expect(res.status).toBe(200)
    const policy = String(res.headers['Content-Security-Policy'])
    expect(res.body).toContain(`content="${policy}"`)
    const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1]
    expect(nonce).toBeTruthy()
    expect(policy).toContain(`style-src 'nonce-${nonce}'`)
    expect(policy).not.toContain('unsafe-inline')
    expect(res.body).toContain(`<style nonce="${nonce}">`)
    expect(res.body).toContain(`<script nonce="${nonce}">`)
    expect(res.headers['Cache-Control']).toBe('no-store')
  })

  it('a chunk without a session is a plain 401, never a redirect', async () => {
    const res = await serve('/ui/assets/SettingsView-def.js', dir, false)
    expect(res.status).toBe(401)
    expect(res.headers['Cache-Control']).toBe('no-store')
  })

  it('the document sends a browser with no cookie to /pair, and one whose cookie was refused to /pair?signed-out', async () => {
    const fresh = await serve('/ui/', dir, false)
    expect(fresh.status).toBe(302)
    expect(fresh.headers.Location).toBe('/pair')
    const refused = await serve('/ui/', dir, 'refused')
    expect(refused.status).toBe(302)
    expect(refused.headers.Location).toBe('/pair?signed-out')
    expect((await serve('/ui/assets/SettingsView-def.js', dir, 'refused')).status).toBe(401)
  })

  it("sandboxes a thread's page and file, so one loaded top-level has no origin to open his socket with (the hold's ninth review)", async () => {
    const answer = (type: string) => async () => new Response('<script>new WebSocket("/ws")</script>', { headers: { 'Content-Type': type } })
    for (const [path, type] of [['/asset/page/s1/p1.html', 'text/html; charset=utf-8'], ['/asset/file/t1/x.svg', 'image/svg+xml']]) {
      const res = await serve(path, dir, true, answer(type))
      expect(res.headers['content-security-policy']).toBe('sandbox allow-scripts allow-forms')
      expect(res.headers['x-content-type-options']).toBe('nosniff')
    }
    const pdf = await serve('/asset/file/t1/x.pdf', dir, true, answer('application/pdf'))
    expect(pdf.headers['content-security-policy']).toBeUndefined()
    expect(pdf.headers['x-content-type-options']).toBe('nosniff')
  })

  it('a chunk that is not on disk is 404', async () => {
    const res = await serve('/ui/assets/Nope-000.js', dir)
    expect(res.status).toBe(404)
  })
})

describe('createUiHandler: compression and revalidation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-ui-z-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html>')
  const chunk = 'export const x = "' + 'abc'.repeat(4000) + '"'
  writeFileSync(join(dir, 'assets', 'big-abc.js'), chunk)
  writeFileSync(join(dir, 'boot.js'), 'boot()')
  writeFileSync(join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

  it('reads Accept-Encoding: zstd first, q=0 refused, * taken as gzip', () => {
    expect(codingFor('gzip, deflate, br, zstd')).toBe('zstd')
    expect(codingFor('gzip, deflate, br, zstd', false)).toBe('gzip')
    expect(codingFor('zstd;q=0, gzip;q=0.5')).toBe('gzip')
    expect(codingFor('gzip;q=0')).toBeNull()
    expect(codingFor('*')).toBe('gzip')
    expect(codingFor(undefined)).toBeNull()
    expect(etagMatches('"a", W/"b"', '"b"')).toBe(true)
    expect(etagMatches('*', '"b"')).toBe(true)
    expect(etagMatches('"a"', '"b"')).toBe(false)
  })

  it('sends a chunk gzipped or as zstd, its own tag per coding, and as it is to a client that takes neither', async () => {
    const handler = createUiHandler({ rendererDir: dir })
    const gz = await serve('/ui/assets/big-abc.js', dir, true, undefined, { 'accept-encoding': 'gzip' }, handler)
    expect(gz.headers['Content-Encoding']).toBe('gzip')
    expect(gz.headers.Vary).toBe('Accept-Encoding')
    expect(Number(gz.headers['Content-Length'])).toBe(gz.raw.length)
    expect(gz.raw.length).toBeLessThan(chunk.length / 10)
    expect(gunzipSync(gz.raw).toString()).toBe(chunk)
    const zs = await serve('/ui/assets/big-abc.js', dir, true, undefined, { 'accept-encoding': 'gzip, zstd' }, handler)
    expect(zs.headers['Content-Encoding']).toBe('zstd')
    expect(zstdDecompressSync(zs.raw).toString()).toBe(chunk)
    const plain = await serve('/ui/assets/big-abc.js', dir, true, undefined, {}, handler)
    expect(plain.headers['Content-Encoding']).toBeUndefined()
    expect(plain.body).toBe(chunk)
    expect(new Set([gz.headers.ETag, zs.headers.ETag, plain.headers.ETag]).size).toBe(3)
  })

  it('a file not hashed is revalidated: its tag answers 304, a changed file a new tag', async () => {
    const handler = createUiHandler({ rendererDir: dir })
    const first = await serve('/ui/boot.js', dir, true, undefined, {}, handler)
    expect(first.headers['Cache-Control']).toBe('no-cache')
    const tag = String(first.headers.ETag)
    const again = await serve('/ui/boot.js', dir, true, undefined, { 'if-none-match': tag }, handler)
    expect(again.status).toBe(304)
    expect(again.raw.length).toBe(0)
    expect(again.headers.ETag).toBe(tag)
    writeFileSync(join(dir, 'boot.js'), 'boot(2)')
    utimesSync(join(dir, 'boot.js'), new Date(), new Date(Date.now() + 5_000))
    const changed = await serve('/ui/boot.js', dir, true, undefined, { 'if-none-match': tag }, handler)
    expect(changed.status).toBe(200)
    expect(changed.body).toBe('boot(2)')
    expect(changed.headers.ETag).not.toBe(tag)
  })

  it('a picture goes as it is, with no Vary', async () => {
    const png = await serve('/ui/logo.png', dir, true, undefined, { 'accept-encoding': 'gzip' })
    expect(png.headers['Content-Encoding']).toBeUndefined()
    expect(png.headers.Vary).toBeUndefined()
    expect(png.raw.length).toBe(4)
  })

  it('the cache holds no more than its bound, the least recently used out first', async () => {
    const cache = new UiFileCache(chunk.length * 2 + 10)
    const files = ['a', 'b', 'c'].map((n) => {
      const file = join(dir, `lru-${n}.js`)
      writeFileSync(file, chunk)
      return file
    })
    const st = (i: number) => ({ ino: i, size: chunk.length, mtimeMs: 1 })
    await cache.read(files[0], st(0))
    await cache.read(files[1], st(1))
    await cache.read(files[0], st(0))
    await cache.read(files[2], st(2))
    expect(cache.bytes).toBeLessThanOrEqual(chunk.length * 2 + 10)
    // b was the oldest: it goes, a stays.
    const a = await cache.read(files[0], st(0))
    expect(cache.bytes).toBe(chunk.length * 2)
    expect(a.raw.length).toBe(chunk.length)
  })
})
