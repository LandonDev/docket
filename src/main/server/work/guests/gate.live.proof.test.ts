import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createCollabSigner, generateCollabKeys, TEMPCODE_COLLAB_AUDIENCE } from 'work-kit/collab-server'
import type { GuestGate } from '@shared/work/guestAccess'
import { startChromium, startStandin, type Standin } from '../../../../../scripts/lib/meetProof'
import type { WorkCtx } from '../modules'
import { servicePaths } from '../service/config'
import { startFakeConvex, type FakeConvex } from '../service/fakeConvex'
import { startWorkService, type RunningService } from '../service/serve'
import { ensureGuestCodeTables } from './codes'
import { GuestRuntime } from './links'
import { Page } from './proofPage'
import { ensureGuestTables } from './store'

// GATE_PROOF=1 GATE_HOSTED=<hosted build> GATE_LIFEOS=<checkout> GATE_SHOTS=<dir> NODE_ENV=test bunx vitest run src/main/server/work/guests/gate.live.proof.test.ts
const DOC = 'kdocproof'
const title = 'Spring rehearsal'
const content = 'Bring the green folders.'
const domain: GuestGate = { kind: 'domain', domains: ['example.com'] }
const email = 'dana@example.com'
const name = 'Dana Lee'
const codeField = '[autocomplete=one-time-code]'
const wrong = 'That code is not right. 4 tries left.'
const unavailable = 'We can’t send a code right now.'
const removed = 'You no longer have access to this'
const says = (words: string) => `document.body.innerText.includes(${JSON.stringify(words)})`

async function fill(page: Page, selector: string, value: string) {
  await page.eval(`(() => {const input = document.querySelector('${selector}'); input.focus(); input.select()})()`)
  await page.type(value)
}
async function ask(page: Page, address: string, visitor = name) {
  await fill(page, '[data-key=name]', visitor)
  await fill(page, '[data-key=email]', address)
  await page.eval("document.querySelector('form button[type=submit]').click()")
}
async function shut(page: Page) {
  const text = await page.eval<string>('document.body.textContent')
  expect(text).not.toContain(title)
  expect(text).not.toContain(content)
  expect(await page.eval("!!document.querySelector('.ProseMirror')")).toBe(false)
}
async function opened(page: Page, visitor: string) {
  await page.until('the document', `document.querySelector('.ProseMirror')?.innerText.includes('${content}')`)
  expect(await page.eval("document.querySelector('header').innerText")).toContain(title)
  expect(await page.eval(`document.querySelector('header [role=img][aria-label="${visitor}"]')?.title`)).toBe(visitor)
  expect(await page.eval("!!document.querySelector('[data-key=email], [autocomplete=one-time-code]')")).toBe(false)
}
async function reload(page: Page) {
  // Wait for a new document before checking for anything that was also on the old page.
  const start = await page.eval<number>('performance.timeOrigin')
  await page.send('Page.reload')
  await page.until('reload', `performance.timeOrigin !== ${start}`)
}

for (const width of [1280, 390])
  describe.skipIf(process.env.GATE_PROOF !== '1').sequential(`A guest proving an address at ${width}px`, () => {
    let dir: string
    let db: DatabaseSync
    let convex: FakeConvex
    let service: RunningService
    let rt: GuestRuntime
    let life: Standin
    let seed: { sector: string; mail: { address: string } }
    let browser: Awaited<ReturnType<typeof startChromium>>
    let fresh: typeof browser
    const pages: Page[] = []
    const create = (access: GuestGate, bySession: string | null = null) =>
      rt.create({ source: { at: 'lifeos', table: 'docs', id: DOC }, title, name: 'Rehearsal team', role: 'edit', expiresAt: Date.now() + 86400000, bySession, access })
    let link: Awaited<ReturnType<typeof create>>
    let guest: Page
    let digits: string

    beforeAll(async () => {
      const { GATE_HOSTED, GATE_LIFEOS, GATE_SHOTS } = process.env
      if (!GATE_HOSTED || !GATE_LIFEOS || !GATE_SHOTS) throw new Error('Set GATE_HOSTED, GATE_LIFEOS and GATE_SHOTS')
      Page.shots = GATE_SHOTS
      mkdirSync(Page.shots, { recursive: true })
      dir = mkdtempSync(join(tmpdir(), 'gate-proof-'))
      life = await startStandin(GATE_LIFEOS, dir)
      seed = await life.own('seed')
      convex = await startFakeConvex()
      convex.docs.set(DOC, { _id: DOC, sector: seed.sector, seq: 0, title, shared: false, markdown: '', plain: '' })
      const keys = await generateCollabKeys('proof')
      const signer = await createCollabSigner({ privateJwk: keys.privateJwk, iss: 'tempcode:env_box' })
      const data = join(dir, 'data')
      mkdirSync(data)
      service = await startWorkService(
        {
          port: 0,
          socketPath: servicePaths(data).socketPath,
          secret: 's'.repeat(43),
          dataDir: join(data, 'work-service'),
          hostedDir: GATE_HOSTED,
          host: 'env_box',
          lifeos: { here: true, url: convex.url },
          trusted: [{ by: 'host', iss: 'tempcode:env_box', aud: TEMPCODE_COLLAB_AUDIENCE, keys: [keys.publicJwk] }],
          links: [],
        },
        { jwt: async () => 'owner-jwt', log: () => {}, guestAsk: (ask) => rt.answerAsk(ask) },
      )
      const base = `http://127.0.0.1:${service.port}`
      vi.stubEnv('TEMP_CODE_WORK_PUBLIC_ORIGIN', base)
      db = new DatabaseSync(':memory:')
      db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
      db.prepare('INSERT INTO settings VALUES (?, ?)').run('work.ownerName', 'Pat Lee')
      ensureGuestTables(db)
      ensureGuestCodeTables(db)
      const ctx = {
        db,
        host: 'env_box',
        log: () => {},
        push: () => {},
        service: { url: (route: string) => base + route, token: async () => 'ok', internal: async () => ({ seen: {} }) },
        lifeos: { owner: () => ({ query: async (_fn: string, a: { id: string }) => convex.docs.get(a.id), mutation: async () => null }) },
      } as unknown as WorkCtx
      rt = new GuestRuntime(ctx, () => ({ tokenSigner: () => signer, setLinks: (links) => service.setLinks(links), setProject: (id, project) => service.setProject(id, project) }))
      rt.mailer = {
        ready: (sector) => life.call('query', 'guestPublic:ready', { sector }),
        send: (o) => life.call('mutation', 'guestPublic:sendCode', o),
        state: (mailId) => life.call('query', 'guestPublic:mailState', { mailId }),
      }
      await service.collab.writeMarkdown(DOC, 'owner', content)
      browser = await startChromium()
      fresh = await startChromium()
    }, 120000)

    afterAll(async () => {
      for (const page of pages) page.close()
      vi.unstubAllEnvs()
      await Promise.all([browser?.stop(), fresh?.stop(), life?.stop(), service?.stop()])
      await convex?.close()
      db?.close()
      if (dir) rmSync(dir, { recursive: true, force: true })
      expect(pages.flatMap((p) => p.logs.filter((line) => line.startsWith('exception:')))).toEqual([])
    }, 20000)

    async function visit(url: string, profile = browser) {
      expect(new URL(url).origin).toBe(`http://127.0.0.1:${service.port}`)
      const page = await Page.open(profile.debug)
      pages.push(page)
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width === 390 })
      await page.go(url)
      await page.until('the email field', "!!document.querySelector('[data-key=email]')")
      // The service counts code requests per visitor across links.
      await page.send('Network.setExtraHTTPHeaders', { headers: { 'CF-Connecting-IP': `203.0.113.${(width === 390 ? 100 : 10) + pages.length}` } })
      return page
    }
    const shot = (page: Page, state: string) => page.shot(`${width}-${state}`)
    const outbox = () =>
      life.own<{ count: number; rows: { system: string; message: { to: { address: string }[]; text: string } }[] }>('table', { table: 'outbox', order: 'desc', limit: 1 })
    async function mail(before: number, address: string) {
      const { count, rows } = await outbox()
      expect(count).toBe(before + 1)
      const row = rows[0]!
      expect(row.system).toBe('guest-code')
      expect(row.message.to).toEqual([{ address }])
      const code = /\b\d{6}\b/.exec(row.message.text)?.[0]
      if (!code) throw new Error('No six digits in the code mail')
      return code
    }
    async function codeStep(page: Page, address: string, named = false) {
      await page.until('the code', `!!document.querySelector('${codeField}')`)
      const text = await page.eval<string>('document.body.innerText')
      expect(text).toContain(address)
      expect(text).toContain(named ? 'If this address can open the link, a code is on its way.' : 'A code is on its way to this address.')
      await shut(page)
      return text.replace(address, 'address').replace(/0:\d\d/, 'timer')
    }
    it('shows the domain and hides the document', async () => {
      link = await create(domain)
      guest = await visit(link.url)
      expect(await guest.eval('document.body.innerText')).toContain('An address at example.com.')
      expect(await guest.eval('document.title')).not.toContain(title)
      await shut(guest)
      await shot(guest, 'gate')
    })
    it('marks an outside address and queues no mail', async () => {
      const before = await outbox()
      await ask(guest, 'dana@example.org')
      await guest.until('email error', `document.querySelector('[data-key=email]').ariaInvalid === 'true' && ${says('Use an address at example.com.')}`)
      expect((await outbox()).count).toBe(before.count)
      await shot(guest, 'refused')
    })
    it('queues one code for an address at the domain', async () => {
      const before = await outbox()
      const state = vi.spyOn(rt.mailer, 'state')
      await ask(guest, email)
      await codeStep(guest, email)
      digits = await mail(before.count, email)
      await shot(guest, 'code')
      // Let the page poll once so a failed mailState call cannot hide behind the queued fallback.
      await vi.waitFor(() => expect(state).toHaveResolvedWith('queued'), { timeout: 8000 })
    }, 12000)
    it('counts the tries left after a wrong code and keeps the document shut', async () => {
      await fill(guest, codeField, digits === '000000' ? '111111' : '000000')
      await guest.until('four tries left', says(wrong))
      await shut(guest)
      await shot(guest, 'wrong')
    })
    it('opens the document under the name the guest gave', async () => {
      await fill(guest, codeField, digits)
      await opened(guest, name)
      await shot(guest, 'opened')
    }, 20000)
    it('keeps the pass on reload and asks again in a fresh browser', async () => {
      await reload(guest)
      await opened(guest, name)
      await shot(guest, 'reload')
      const other = await visit(link.url, fresh)
      await shut(other)
      await shot(other, 'fresh')
    }, 35000)
    it('shows the same code step to both visitors but mails and admits only the named one', async () => {
      const listed = 'sam@example.com'
      const other = 'lee@example.com'
      const made = await create({ kind: 'emails', emails: [listed] })
      const before = await outbox()
      const outsider = await visit(made.url, fresh)
      await ask(outsider, other, 'Lee Chen')
      const words = await codeStep(outsider, other, true)
      await shot(outsider, 'unlisted')
      expect((await outbox()).count).toBe(before.count)
      const invited = await visit(made.url)
      await ask(invited, listed, 'Sam Chen')
      expect(await codeStep(invited, listed, true)).toBe(words)
      await shot(invited, 'listed')
      const code = await mail(before.count, listed)
      await fill(outsider, codeField, code)
      await outsider.until('wrong code', says(wrong))
      await shut(outsider)
      await shot(outsider, 'unlisted-wrong')
      await fill(invited, codeField, code)
      await opened(invited, 'Sam Chen')
      await shot(invited, 'listed-open')
    }, 40000)
    it('cannot send for a link a thread made before the owner sends it', async () => {
      const made = await create({ kind: 'emails', emails: [email] }, 'thread1')
      const page = await visit(made.url)
      const before = await outbox()
      await ask(page, email)
      await page.until('cannot send', says(unavailable))
      expect((await outbox()).count).toBe(before.count)
      await shut(page)
      await shot(page, 'thread')
    }, 20000)
    it('ends the open page when the owner removes the guest and stays shut on reload', async () => {
      await guest.send('Page.bringToFront')
      const pass = await guest.eval<string>(`localStorage.getItem('tc-guest-pass:${link.link.id}')`)
      const at = Date.now()
      const person = rt.store.personByKey(link.link.id, email)!
      expect(await rt.removePerson(link.link.id, person.id)).toBe(true)
      await guest.until('access ended', says(removed), 5000)
      await shut(guest)
      const elapsed = Date.now() - at
      await shot(guest, 'removed')
      const denied = await fetch(new URL('/g/' + link.link.id + '/open', link.url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: new URL(link.url).hash.slice(3), pass }),
      })
      const body = await denied.json()
      console.log({ width, elapsed, status: denied.status, body })
      // The tab stops naming the item with the page.
      expect(await guest.eval('document.title')).not.toContain(title)
      expect(denied.status).toBe(403)
      expect(body).toEqual({ error: 'removed' })
      await reload(guest)
      await guest.until('no access', `!!document.querySelector('[data-key=email]') || ${says(removed)}`)
      await shut(guest)
      await shot(guest, 'removed-reload')
    }, 25000)
    it('cannot send once the job loses its sending account', async () => {
      const made = await create(domain)
      const page = await visit(made.url, fresh)
      const before = await outbox()
      await life.own('run', { path: 'mail:upsertAccount', args: { provider: 'imap', address: seed.mail.address, label: 'Proof' } })
      expect(await rt.mailer.ready(seed.sector)).toEqual({ ready: false, why: 'account' })
      await ask(page, 'alex@example.com', 'Alex Chen')
      await page.until('cannot send', says(unavailable))
      expect((await outbox()).count).toBe(before.count)
      await shut(page)
      await shot(page, 'no-sender')
    }, 20000)
  })
