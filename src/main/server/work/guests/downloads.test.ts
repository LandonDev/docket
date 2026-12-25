import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { inflateRawSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCollabSigner, generateCollabKeys, TEMPCODE_COLLAB_AUDIENCE } from 'work-kit/collab-server'
import { DOWNLOAD_REFUSALS, GUEST_DOWNLOAD_MAX_BYTES, type GuestDownload } from '@shared/work/guestDownloads'
import type { WorkCtx } from '../modules'
import { servicePaths } from '../service/config'
import { startFakeConvex, type FakeConvex } from '../service/fakeConvex'
import { LIMITS } from '../service/routes/guests'
import { startWorkService, type RunningService } from '../service/serve'
import type { GuestAsk, ServiceLink } from '../service/wire'
import { answerDownload, makeFile, type MakeFile } from './downloads'
import { ensureGuestTables, GuestStore, hashSecret } from './store'

/*
 * A guest's download (docs/agents/work-guests.md "Downloads"): main's answer to the service's ask and the exporters it
 * runs, the service's public route with its guards, and the export a guest gets holding no suggestion.
 */

const open: { dirs: string[]; services: RunningService[]; convex: FakeConvex[] } = { dirs: [], services: [], convex: [] }
beforeEach(() => {
  LIMITS.requests.clear()
  LIMITS.failures.clear()
  LIMITS.downloads.clear()
})
afterEach(async () => {
  await Promise.all(open.services.splice(0).map((s) => s.stop().catch(() => {})))
  await Promise.all(open.convex.splice(0).map((c) => c.close()))
  for (const d of open.dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const HOUR = 60 * 60_000
const dirOf = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'guest-downloads-'))
  open.dirs.push(d)
  return d
}

// ── main's answer ──────────────────────────────────────────────────────

function mainRig(more: Partial<Record<string, unknown>> = {}) {
  const db = new DatabaseSync(':memory:')
  ensureGuestTables(db)
  const store = new GuestStore(db)
  const pushes: unknown[] = []
  const logs: string[] = []
  const ctx = { db, host: 'env_box', dataDir: dirOf(), log: (l: string) => logs.push(l), push: (p: unknown) => pushes.push(p), ...more } as unknown as WorkCtx
  const doc = (downloads: GuestDownload[], o: { role?: 'view' | 'comment' | 'edit'; table?: 'docs' | 'sheets' | 'projects' } = {}) =>
    store.create({ name: 'Dana Lee', source: { at: 'lifeos', table: o.table ?? 'docs', id: 'kdoc1' }, title: 'Run of show', role: o.role ?? 'comment', expiresAt: Date.now() + HOUR, bySession: null, downloads }).link
  return { db, store, ctx, pushes, logs, doc }
}
const made = (bytes: Uint8Array | string): MakeFile => async () => ({ bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes })
const ask = (linkId: string, format: GuestDownload, sheet?: string): Extract<GuestAsk, { what: 'download' }> => ({ what: 'download', linkId, format, ...(sheet ? { sheet } : {}) })

describe("main's answer to a download", () => {
  it('makes a format the link allows, names it for the disk, keeps it as the last download and tells the lists', async () => {
    const r = mainRig()
    const link = r.doc(['docx', 'md'])
    const got = await answerDownload(r.ctx, r.store, 'Landon Hale', ask(link.id, 'md'), made('# Run of show\n'))
    expect(got.name).toBe('Run of show.md')
    expect(got.type).toMatch(/^text\/markdown/)
    expect(Buffer.from(got.data, 'base64').toString()).toBe('# Run of show\n')
    expect(r.store.get(link.id)!.lastDownload).toEqual({ format: 'md', at: expect.any(Number) })
    expect(r.pushes).toEqual([{ push: 'work.guests' }])
  })

  it('refuses a format the link does not allow, a project link, and a link with none', async () => {
    const r = mainRig()
    const some = r.doc(['md'])
    await expect(answerDownload(r.ctx, r.store, 'L', ask(some.id, 'docx'), made('x'))).rejects.toThrow(DOWNLOAD_REFUSALS.off)
    const none = r.doc([])
    await expect(answerDownload(r.ctx, r.store, 'L', ask(none.id, 'md'), made('x'))).rejects.toThrow(DOWNLOAD_REFUSALS.off)
    const project = r.doc([], { table: 'projects', role: 'view' })
    await expect(answerDownload(r.ctx, r.store, 'L', ask(project.id, 'pdf'), made('x'))).rejects.toThrow(DOWNLOAD_REFUSALS.project)
    expect(r.store.get(some.id)!.lastDownload).toBeNull()
  })

  it('answers gone for a revoked, ended or unknown link, and for a link revoked while its file was made', async () => {
    const r = mainRig()
    const revoked = r.doc(['md'])
    r.store.revoke(revoked.id)
    await expect(answerDownload(r.ctx, r.store, 'L', ask(revoked.id, 'md'), made('x'))).rejects.toThrow('gone')
    const ended = r.doc(['md'])
    await expect(answerDownload(r.ctx, r.store, 'L', ask(ended.id, 'md'), made('x'), Date.now() + 2 * HOUR)).rejects.toThrow('gone')
    await expect(answerDownload(r.ctx, r.store, 'L', ask('nope', 'md'), made('x'))).rejects.toThrow('gone')
    const meanwhile = r.doc(['md'])
    const slow: MakeFile = async () => (r.store.revoke(meanwhile.id), { bytes: new Uint8Array(3) })
    await expect(answerDownload(r.ctx, r.store, 'L', ask(meanwhile.id, 'md'), slow)).rejects.toThrow('gone')
    // Narrowed while it was made: nothing handed over either.
    const narrowed = r.doc(['md'])
    const narrow: MakeFile = async () => (r.store.setDownloads(narrowed.id, []), { bytes: new Uint8Array(3) })
    await expect(answerDownload(r.ctx, r.store, 'L', ask(narrowed.id, 'md'), narrow)).rejects.toThrow('gone')
    expect(r.store.get(meanwhile.id)!.lastDownload).toBeNull()
  })

  it('answers gone for a file link whose path holds another file now', async () => {
    const r = mainRig()
    const dir = dirOf()
    const path = join(dir, 'Plan.tcdoc')
    writeFileSync(path, 'not the file he shared')
    const link = r.store.create({ name: 'Dana', source: { at: 'file', host: 'env_box', path, table: 'docs', id: 'f1' }, title: 'Plan', role: 'view', expiresAt: Date.now() + HOUR, bySession: null, fileUid: 'the-one-he-shared', downloads: ['md'] }).link
    await expect(answerDownload(r.ctx, r.store, 'L', ask(link.id, 'md'), made('x'))).rejects.toThrow('gone')
  })

  it('refuses a file past 25 MiB in plain words', async () => {
    const r = mainRig()
    const link = r.doc(['docx'])
    await expect(answerDownload(r.ctx, r.store, 'L', ask(link.id, 'docx'), made(new Uint8Array(GUEST_DOWNLOAD_MAX_BYTES + 1)))).rejects.toThrow(DOWNLOAD_REFUSALS.tooBig)
  })
})

// ── the exporters ──────────────────────────────────────────────────────

describe('what main makes each format from', () => {
  /** LifeOS's own rows (`docs:threads`): another guest's comment, then this guest's with a reaction. */
  const lifeosThreads = (me: string, other = 'guest:OTHER') => [
    {
      thread: { _id: 't1', resolved: false, at: 1, editedAt: 1 },
      comments: [
        { _id: 'c1', author: other, body: '[]', at: 1, editedAt: 1 },
        { _id: 'c2', author: me, body: '[]', at: 2, editedAt: 2, reactions: [{ emoji: 'x', at: 2, by: ['owner'] }] }
      ]
    }
  ]
  function exportRig() {
    const calls: { route: string; body: Record<string, unknown> }[] = []
    const converted: Record<string, unknown>[] = []
    let me = ''
    let other: string | undefined
    const r = mainRig({
      service: {
        internal: async (route: string, body: Record<string, unknown>) => {
          calls.push({ route, body })
          return body.format === 'md' ? { text: '# Run of show\n' } : { data: Buffer.from('PK-word').toString('base64') }
        }
      },
      lifeos: { owner: () => ({ query: async () => lifeosThreads(me, other) }) },
      convert: async (job: { from: string; to: string; input: string; shared?: boolean }) => {
        converted.push({ ...job })
        const output = join(dirOf(), 'out.pdf')
        writeFileSync(output, '%PDF-1.7 made')
        return { output, ranOn: 'env_box', warnings: [] }
      }
    })
    return { ...r, calls, converted, setMe: (id: string) => (me = id), setOther: (id: string) => (other = id) }
  }

  it("writes Word with no suggestion in it, and the comments only for a link that reads them, named as the page names them", async () => {
    const r = exportRig()
    const link = r.doc(['docx'], { role: 'comment' })
    r.setMe(`guest:${link.id}`)
    const got = await makeFile(r.ctx, link, 'docx', { owner: 'Landon Hale' })
    expect(Buffer.from(got.bytes).toString()).toBe('PK-word')
    const body = r.calls[0]!.body
    expect(r.calls[0]!.route).toBe('/internal/formats/export')
    expect(body).toMatchObject({ docId: 'kdoc1', format: 'docx', suggestions: false, title: 'Run of show' })
    const rows = body.threads as { comments: { authorMemberId: string; reactions: unknown[] }[] }[]
    const names = body.names as Record<string, string>
    // Another guest is "A guest"; this guest's own comment carries their name; nobody's reaction goes out.
    expect(rows[0]!.comments.map((c) => names[c.authorMemberId])).toEqual(['A guest', 'Dana Lee'])
    expect(rows[0]!.comments.every((c) => c.reactions.length === 0)).toBe(true)
    expect(JSON.stringify(body)).not.toContain('guest:OTHER')

    const viewer = r.doc(['docx'], { role: 'view' })
    await makeFile(r.ctx, viewer, 'docx', { owner: 'Landon Hale' })
    expect(r.calls[1]!.body).toMatchObject({ threads: [], names: {}, suggestions: false })
  })

  it('names a person of the same gated link in the Word file by the name they gave, and a removed one as "A guest"', async () => {
    const r = exportRig()
    const link = r.store.create({ name: 'Purdue staff', source: { at: 'lifeos', table: 'docs', id: 'kdoc1' }, title: 'Run of show', role: 'comment', expiresAt: Date.now() + HOUR, bySession: null, downloads: ['docx'], access: { kind: 'domain', domains: ['purdue.edu'] }, covered: true }).link
    const proof = (email: string) => ({ email, via: 'code' as const, issuer: { iss: 'docket:code', sub: email } })
    const ana = r.store.addPerson(link.id, proof('ana@purdue.edu'), 'ana@purdue.edu', 'Ana Ruiz')
    const ben = r.store.addPerson(link.id, proof('ben@purdue.edu'), 'ben@purdue.edu', 'Ben Cole')
    r.setMe(`guest:${link.id}.${ben.id}`)
    r.setOther(`guest:${link.id}.${ana.id}`)
    await makeFile(r.ctx, link, 'docx', { owner: 'Landon Hale', me: { principal: `guest:${link.id}.${ben.id}`, name: 'Ben Cole' } })
    const named = (n: number) => {
      const body = r.calls[n]!.body
      const names = body.names as Record<string, string>
      return (body.threads as { comments: { authorMemberId: string }[] }[])[0]!.comments.map((c) => names[c.authorMemberId])
    }
    expect(named(0)).toEqual(['Ana Ruiz', 'Ben Cole'])
    expect(JSON.stringify(r.calls[0]!.body)).not.toContain('@')
    r.store.removePerson(link.id, ana.id, 'him', Date.now())
    await makeFile(r.ctx, link, 'docx', { owner: 'Landon Hale', me: { principal: `guest:${link.id}.${ben.id}`, name: 'Ben Cole' } })
    expect(named(1)).toEqual(['A guest', 'Ben Cole'])
  })

  it('writes Markdown with no comments, and PDF from Word without comments, through LibreOffice on this host alone', async () => {
    const r = exportRig()
    const link = r.doc(['md', 'pdf'], { role: 'edit' })
    expect(new TextDecoder().decode((await makeFile(r.ctx, link, 'md', { owner: 'L' })).bytes)).toBe('# Run of show\n')
    expect(r.calls[0]!.body).toMatchObject({ format: 'md', threads: [], suggestions: false })
    const pdf = await makeFile(r.ctx, link, 'pdf', { owner: 'L' })
    expect(new TextDecoder().decode(pdf.bytes)).toBe('%PDF-1.7 made')
    expect(r.calls[1]!.body).toMatchObject({ format: 'docx', threads: [], suggestions: false })
    expect(r.converted).toEqual([expect.objectContaining({ from: 'docx', to: 'pdf', shared: true })])
  })

  const workbook = {
    id: 'wb',
    name: 'Budget',
    appVersion: '0.1.0',
    locale: 'enUS',
    styles: {},
    sheetOrder: ['s1', 's2'],
    sheets: {
      s1: { id: 's1', name: 'Q1', cellData: { 0: { 0: { v: 'Bus' }, 1: { v: 7.5 } }, 1: { 0: { v: 'Food, drinks' }, 1: { v: 12 } } }, rowCount: 100, columnCount: 20 },
      s2: { id: 's2', name: 'Q2', cellData: { 0: { 0: { v: 'Hall' } } }, rowCount: 100, columnCount: 20 }
    }
  }
  function sheetRig() {
    const converted: Record<string, unknown>[] = []
    const asked: { route: string; body: Record<string, unknown> }[] = []
    const json = Buffer.from(JSON.stringify(workbook))
    const r = mainRig({
      service: {
        internal: async (route: string, body: Record<string, unknown>) => {
          asked.push({ route, body })
          if (route === '/internal/sheet/open') return { rev: 3 }
          if (route === '/internal/sheet/snapshot') {
            const offset = body.offset as number
            return { data: json.subarray(offset, offset + (body.length as number)).toString('base64'), size: json.length }
          }
          throw new Error(`no ${route}`)
        }
      },
      convert: async (job: Record<string, unknown>) => {
        converted.push(job)
        const output = join(dirOf(), 'out.pdf')
        writeFileSync(output, '%PDF-1.7 sheet')
        return { output, ranOn: 'env_box', warnings: [] }
      }
    })
    const link = r.store.create({ name: 'Dana', source: { at: 'lifeos', table: 'sheets', id: 'sheet1' }, title: 'Budget', role: 'view', expiresAt: Date.now() + HOUR, bySession: null, downloads: ['xlsx', 'csv', 'pdf'] }).link
    return { ...r, converted, asked, link }
  }

  it('writes CSV of the sheet the page shows, named with the sheet when the workbook has several', async () => {
    const r = sheetRig()
    const first = await makeFile(r.ctx, r.link, 'csv', { owner: 'L' })
    expect(new TextDecoder().decode(first.bytes)).toBe('Bus,7.5\r\n"Food, drinks",12\r\n')
    expect(first.sheetName).toBe('Q1')
    expect(r.asked[0]).toEqual({ route: '/internal/sheet/open', body: { sheet: { lifeos: 'sheet1' } } })
    const second = await makeFile(r.ctx, r.link, 'csv', { owner: 'L', sheet: 's2' })
    expect(new TextDecoder().decode(second.bytes)).toBe('Hall\r\n')
    await expect(makeFile(r.ctx, r.link, 'csv', { owner: 'L', sheet: 'gone1' })).rejects.toThrow(DOWNLOAD_REFUSALS.sheetGone)
  })

  it('writes Excel by the model writer, and PDF from that Excel file through LibreOffice on this host alone', async () => {
    const r = sheetRig()
    const xlsx = await makeFile(r.ctx, r.link, 'xlsx', { owner: 'L' })
    // A zip whose main part is the workbook.
    expect(Buffer.from(xlsx.bytes.subarray(0, 2)).toString()).toBe('PK')
    expect(Buffer.from(xlsx.bytes).toString('latin1')).toContain('xl/workbook.xml')
    const pdf = await makeFile(r.ctx, r.link, 'pdf', { owner: 'L' })
    expect(new TextDecoder().decode(pdf.bytes)).toBe('%PDF-1.7 sheet')
    expect(r.converted).toEqual([expect.objectContaining({ from: 'xlsx', to: 'pdf', shared: true })])
  })
})

// ── the service's route ────────────────────────────────────────────────

const SECRET = 'd'.repeat(43)
const LINK_SECRET = 'k'.repeat(43)

async function serviceRig(answer: (ask: GuestAsk) => Promise<unknown>) {
  const dir = dirOf()
  const convex = await startFakeConvex()
  open.convex.push(convex)
  convex.docs.set('kdoc1', { _id: 'kdoc1', sector: 'life', seq: 0, title: 'Run of show', shared: true, markdown: '', plain: '' })
  const keys = await generateCollabKeys('k')
  const signer = await createCollabSigner({ privateJwk: keys.privateJwk, iss: 'tempcode:env_box' })
  const hosted = join(dir, 'hosted')
  mkdirSync(join(hosted, 'guest'), { recursive: true })
  writeFileSync(join(hosted, 'guest', 'index.html'), '<!doctype html><p>guest page</p>')
  mkdirSync(join(dir, 'data'), { recursive: true })
  const asks: GuestAsk[] = []
  const logs: string[] = []
  const socketPath = servicePaths(join(dir, 'data')).socketPath
  const service = await startWorkService(
    {
      port: 0,
      socketPath,
      secret: SECRET,
      dataDir: join(dir, 'data', 'work-service'),
      hostedDir: hosted,
      host: 'env_box',
      lifeos: { here: true, url: convex.url },
      trusted: [{ by: 'host', iss: 'tempcode:env_box', aud: TEMPCODE_COLLAB_AUDIENCE, keys: [keys.publicJwk] }],
      links: []
    },
    { jwt: async () => 'owner-jwt', storeMs: 20, log: (l) => logs.push(l), guestAsk: (a) => (asks.push(a), answer(a)) }
  )
  open.services.push(service)
  const exp = Date.now() + HOUR
  const token = async (id: string) => (await signer.sign({ doc: 'kdoc1', role: 'view', principal: `guest:${id}`, link: id }, 600)).token
  const linkOf = async (id: string, downloads?: GuestDownload[]) =>
    ({ linkId: id, item: { doc: 'kdoc1' }, role: 'view', expiresAt: exp, revokedAt: null, guest: { secretHash: hashSecret(LINK_SECRET), name: 'Dana Lee', title: 'Run of show', owner: 'Landon Hale', token: await token(id), tokenExp: exp, keyedAt: 0, ...(downloads ? { downloads } : {}) } }) as unknown as ServiceLink
  const links = { on: await linkOf('L1', ['docx', 'md']), off: await linkOf('L2') }
  service.setLinks([links.on, links.off])
  const base = `http://127.0.0.1:${service.port}`
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const download = async (id: string, format: string, more: Record<string, string> = {}) => post(`/g/${id}/download`, { format }, { Authorization: `Bearer ${await token(id)}`, ...more })
  return { service, asks, logs, links, post, download, socketPath }
}

const file = (name: string, text: string) => ({ name, type: 'text/markdown; charset=utf-8', data: Buffer.from(text).toString('base64') })

describe('POST /g/<id>/download', () => {
  it("says the formats on open, and hands a format the link allows as an attachment, made by main from the link's own ask", async () => {
    const r = await serviceRig(async () => file('Run of show – notes.md', '# Run of show\n'))
    const opened = (await (await r.post('/g/L1/open', { secret: LINK_SECRET })).json()) as { downloads: string[] }
    expect(opened.downloads).toEqual(['docx', 'md'])
    const res = await r.download('L1', 'md')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="Run of show _ notes.md"; filename*=UTF-8''${encodeURIComponent('Run of show – notes.md')}`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.text()).toBe('# Run of show\n')
    expect(r.asks).toEqual([{ what: 'download', linkId: 'L1', format: 'md' }])
  })

  it('answers 403 to a format the link does not allow, a link with none and a forged format, and asks main nothing', async () => {
    const r = await serviceRig(async () => file('x.md', 'x'))
    expect(((await (await r.post('/g/L2/open', { secret: LINK_SECRET })).json()) as { downloads: string[] }).downloads).toEqual([])
    for (const [id, format] of [['L1', 'pdf'], ['L2', 'md'], ['L1', 'xlsx'], ['L1', '../etc']] as const) {
      const res = await r.download(id, format)
      expect(res.status, `${id} ${format}`).toBe(403)
      expect(((await res.json()) as { error: string }).error).toBe(DOWNLOAD_REFUSALS.off)
    }
    expect(r.asks).toEqual([])
  })

  it('opens nothing without the link\'s own token, from another origin, or once the link is revoked', async () => {
    const r = await serviceRig(async () => file('x.md', 'x'))
    expect((await r.post('/g/L1/download', { format: 'md' })).status).toBe(403)
    expect((await r.post('/g/L1/download', { format: 'md' }, { Authorization: 'Bearer nonsense' })).status).toBe(403)
    // L2's token is not L1's.
    const other = await r.download('L2', 'md').then(() => r.post('/g/L1/download', { format: 'md' }, { Authorization: `Bearer ${(r.links.off as unknown as { guest: { token: string } }).guest.token}` }))
    expect(other.status).toBe(403)
    const foreign = await r.download('L1', 'md', { Origin: 'https://evil.example' })
    expect(foreign.status).toBe(403)
    expect(((await foreign.json()) as { error: string }).error).toBe('refused')
    r.service.setLinks([r.links.off])
    const revoked = await r.download('L1', 'md')
    expect(revoked.status).toBe(403)
    expect(((await revoked.json()) as { error: string }).error).toBe('gone')
    expect(r.asks).toEqual([])
  })

  it('takes ten a minute a link, then says to wait', async () => {
    const r = await serviceRig(async () => file('x.md', 'x'))
    for (let i = 0; i < 10; i++) expect((await r.download('L1', 'md')).status).toBe(200)
    const eleventh = await r.download('L1', 'md')
    expect(eleventh.status).toBe(429)
    expect(((await eleventh.json()) as { error: string }).error).toBe(DOWNLOAD_REFUSALS.busy)
  })

  it("says main's refusals in its words, a file past the cap as 413, and anything else as a plain failure it logs", async () => {
    let fail: Error = new Error(DOWNLOAD_REFUSALS.tooBig)
    const r = await serviceRig(async () => {
      throw fail
    })
    const big = await r.download('L1', 'docx')
    expect(big.status).toBe(413)
    expect(((await big.json()) as { error: string }).error).toBe(DOWNLOAD_REFUSALS.tooBig)
    fail = new Error('gone')
    expect((await r.download('L1', 'docx')).status).toBe(403)
    fail = new Error('libreoffice could not convert input.docx to pdf: exit 81')
    const broken = await r.download('L1', 'docx')
    expect(broken.status).toBe(503)
    expect(((await broken.json()) as { error: string }).error).toBe(DOWNLOAD_REFUSALS.failed)
    expect(r.logs.some((l) => l.includes('exit 81'))).toBe(true)
  })

  it('hands nothing over when the link was revoked while main made the file', async () => {
    let r: Awaited<ReturnType<typeof serviceRig>> | null = null
    r = await serviceRig(async () => {
      r!.service.setLinks([r!.links.off])
      return file('x.md', 'x')
    })
    const res = await r.download('L1', 'md')
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain('"x"')
  })
})

// ── the export a guest gets ────────────────────────────────────────────

function internal(socketPath: string, path: string, body: unknown): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString() || '{}') as Record<string, unknown>
        if ((res.statusCode ?? 500) >= 400) reject(new Error(String(parsed.error ?? res.statusCode)))
        else resolve(parsed)
      })
    })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}

/** A zip entry's bytes by name (stored or deflated), enough for a .docx's main part. */
function entry(zip: Buffer, name: string): string | null {
  for (let at = zip.indexOf('PK\x03\x04', 0, 'latin1'); at >= 0; at = zip.indexOf('PK\x03\x04', at + 4, 'latin1')) {
    const method = zip.readUInt16LE(at + 8)
    const size = zip.readUInt32LE(at + 18)
    const nameLength = zip.readUInt16LE(at + 26)
    const extra = zip.readUInt16LE(at + 28)
    if (zip.subarray(at + 30, at + 30 + nameLength).toString() !== name) continue
    const data = zip.subarray(at + 30 + nameLength + extra, at + 30 + nameLength + extra + size)
    return (method === 8 ? inflateRawSync(data) : data).toString('utf8')
  }
  return null
}

describe("the service's export for a guest", () => {
  it("leaves every suggestion out and reads none (`suggestions: false`), where the owner's own Word export counts an agent's as held", async () => {
    const r = await serviceRig(async () => null)
    await r.service.collab.writeMarkdown('kdoc1', 'owner', '# Run of show\n\nDoors open at 6:00 PM')
    const said = await internal(r.socketPath, '/internal/docs/write', { docId: 'kdoc1', markdown: '# Run of show\n\nDoors open at 6:00 PM\n\nZanzibar budget review', because: 'own', principal: 'agent:env_box:t1', fence: { sectors: 'all' } })
    expect(said.mode).toBe('branch')
    const his = await internal(r.socketPath, '/internal/formats/export', { docId: 'kdoc1', fence: { sectors: 'all' }, format: 'docx', threads: [], names: {}, title: 'Run of show' })
    expect(his.held).toBeGreaterThan(0)
    const guest = await internal(r.socketPath, '/internal/formats/export', { docId: 'kdoc1', fence: { sectors: 'all' }, format: 'docx', threads: [], names: {}, title: 'Run of show', suggestions: false })
    expect(guest.held).toBe(0)
    const xml = entry(Buffer.from(guest.data as string, 'base64'), 'word/document.xml')
    expect(xml).toContain('Doors open at 6:00 PM')
    expect(xml).not.toContain('Zanzibar')
  })
})

// ── his setting ────────────────────────────────────────────────────────

describe('work.guests.setDownloads', () => {
  async function runtimeRig() {
    const { GuestRuntime } = await import('./links')
    const r = mainRig({
      service: { internal: async () => ({ seen: {} }), token: async () => 'ok' },
      lifeos: { owner: () => ({ query: async () => ({ sector: 'life', title: 'Run of show' }), mutation: async () => null }) }
    })
    // The row reads shared already, as this host's own record says (store.ts marks): the link is sent at once.
    r.store.setMark('docs:kdoc1', true)
    const keys = await generateCollabKeys('k')
    const signer = await createCollabSigner({ privateJwk: keys.privateJwk, iss: 'tempcode:env_box' })
    const sent: ServiceLink[][] = []
    const rt = new GuestRuntime(r.ctx, () => ({ tokenSigner: () => signer, setLinks: (links) => void sent.push(links), setProject: () => {} }))
    return { ...r, rt, sent }
  }
  const told = (sent: ServiceLink[][], id: string) => (sent.at(-1)?.find((l) => l.linkId === id) as { guest?: { downloads?: string[] } } | undefined)?.guest?.downloads

  it('changes what a live link downloads and tells the service before it answers; a project link and a foreign format are refused', async () => {
    const r = await runtimeRig()
    const link = r.doc(['docx', 'pdf', 'md'])
    await r.rt.sync()
    expect(told(r.sent, link.id)).toEqual(['docx', 'pdf', 'md'])
    expect(await r.rt.setDownloads(link.id, ['pdf'])).toBe(true)
    expect(told(r.sent, link.id)).toEqual(['pdf'])
    expect((await r.rt.list()).find((l) => l.id === link.id)!.downloads).toEqual(['pdf'])
    expect(await r.rt.setDownloads(link.id, [])).toBe(true)
    expect(told(r.sent, link.id)).toBeUndefined()
    await expect(r.rt.setDownloads(link.id, ['xlsx'])).rejects.toThrow('A document downloads as Word, PDF or Markdown.')
    const project = r.doc([], { table: 'projects', role: 'view' })
    await expect(r.rt.setDownloads(project.id, ['pdf'])).rejects.toThrow('A project link takes no downloads.')
    r.store.revoke(link.id)
    expect(await r.rt.setDownloads(link.id, ['pdf'])).toBe(false)
  })

  it("refuses a thread's call: only his press changes what a guest takes away", async () => {
    const r = await runtimeRig()
    const link = r.doc(['md'])
    const { guests } = await import('.')
    const req = { method: 'work.guests.setDownloads', params: { linkId: link.id, downloads: ['docx', 'pdf', 'md'] } } as never
    await expect(guests.handle!(req, r.ctx, { kind: 'model', caps: [], sessionId: 's1' } as never)).rejects.toThrow('Only the owner changes a guest link')
    expect(r.store.get(link.id)!.downloads).toEqual(['md'])
  })

  it('a link made before downloads, and one made with none, allow none', async () => {
    const r = mainRig()
    r.db.prepare('UPDATE work_guest_links SET downloads = NULL').run()
    const link = r.doc([])
    expect(r.store.get(link.id)!.downloads).toEqual([])
    r.db.prepare(`INSERT INTO work_guest_links (id, secret_hash, name, source, title, role, created_at, expires_at) VALUES ('old', 'h', 'Sam', '{"at":"lifeos","table":"docs","id":"d"}', 'Old', 'view', 1, ?)`).run(Date.now() + HOUR)
    expect(r.store.get('old')!.downloads).toEqual([])
    expect(r.store.get('old')!.lastDownload).toBeNull()
  })
})
