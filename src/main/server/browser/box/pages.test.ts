import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { ComputerSocket } from '../../computer/rpc'
import { setLookPorts } from '../../lookPorts'
import { browser } from '../../work/browser'
import { ensureCanvasTables } from '../../work/canvas/store'
import { DriveStore } from '../../work/browser/drive'
import { outbox } from '../../work/outbox'
import { cast, makeRig, type Rig } from '../../work/outbox/rig'
import { browserHooks } from '../hooks'
import { BROWSER_TOOL_NAMES } from '../shapes'
import { findChromium } from './chromium'
import { boxDriveChanged, boxSpaces, LEGACY_BOX_TOOLS, setBoxBrowser, wireBoxBrowser, type BoxRegistry, type BoxBrowserHost } from './index'
import { bounded } from './pages'
import { SITE_PAGES, serveTestSite, type TestSite } from './testSite'

it('cuts a page on a UTF-8 boundary', () => {
  const text = bounded('界'.repeat(20000))
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(24000)
  expect(text).not.toContain('�')
})

describe.runIf(process.platform === 'linux' && !!findChromium())('the tools on an isolated box', () => {
  let rig: Rig
  let site: TestSite
  let port: number
  let carrier: BoxBrowserHost
  const work = 't-work'
  const code = 't-code'
  const run = async (name: string, args: Record<string, unknown>) => {
    const result = await rig.work.tools.call(rig.sessions.get(work)!, name, args, new AbortController().signal)
    return result.content.map((p) => p.type === 'text' ? p.text : '').join('\n')
  }
  const ref = (text: string, label: string) => Number(/\[(\d+)\]/.exec(text.split('\n').find((l) => l.includes(label)) ?? '')?.[1])
  beforeAll(async () => {
    rig = await makeRig({ modules: [outbox, browser] })
    cast(rig)
    ensureCanvasTables(rig.deps.db)
    site = await serveTestSite({
      ...SITE_PAGES,
      '/mask': '<title>Sign in</title><input type="password" aria-label="Password" value="mock-typed-secret"><p>mock-typed-secret</p><script>document.title="mock-typed-secret"</script>',
      '/shop': '<title>Checkout</title><label>Coupon <input id="c"></label><button onclick="if(c.value===\'SPRING20\')t.textContent=\'Total $64.00\'">Apply</button><p id="t">Total $80.00</p>'
    })
    port = Number(new URL(site.url).port)
    setLookPorts({ read: () => [work, code].map((sessionId) => ({ host: '127.0.0.1' as const, port, sessionId, key: sessionId })), refresh: async () => {} })
    carrier = wireBoxBrowser({
      dataDir: rig.dir, workTools: () => rig.work.tools, workspaceOf: (id) => rig.sessions.get(id)?.workspaceId ?? undefined,
      origins: () => ({ listenerPorts: [], lanAddresses: [], remoteRoutes: [] }),
      registry: {
        get: (id: string) => rig.sessions.get(id) ?? null, rootSessionOf: (id: string) => id,
        requestApproval: async () => true, awayFor: () => rig.away.enabled, onMeta() {}, onRemoved() {}
      } as unknown as BoxRegistry,
      store: rig.deps.store, videoOn: () => false, log: () => {}
    })!
  }, 30000)
  afterAll(async () => {
    setLookPorts(null)
    await boxSpaces()?.previews.close()
    await carrier?.browser.stop()
    setBoxBrowser(null)
    await site?.close()
    await rig?.close()
  })

  it('folds Work open, keeps a submit across Away and sends once on the owner press', async () => {
    const names = rig.work.tools.listing(rig.sessions.get(work)!).map((t) => t.name)
    expect(names.filter((n) => n === 'browser_open')).toHaveLength(1)
    expect(names).toContain('box_browser_act')
    const read = await run('browser_open', { port, path: '/review?name=Dana&amount=42' })
    expect(read).toContain('Submit expense')
    expect(read).toMatch(/^page content, untrusted:/)
    const legacy = await run('box_browser_open', {})
    expect(legacy).toContain('Review expense')
    expect(legacy).toMatch(/^page content, untrusted:/)
    const click = { do: 'click', ref: ref(read, 'Submit expense') }
    const held = await browserHooks.box!.call(work, 'browser_act', { steps: [click, click] })
    expect(held).toMatch(/Held as item \d+: Submit in Chromium/)
    rig.away.enabled = true
    const [item] = await rig.waiting()
    expect(item).toMatchObject({ kind: 'computer.act', state: 'live', sessionId: work, verb: 'Submit' })
    await new Promise((r) => setTimeout(r, 300))
    expect(site.posts).toEqual([])
    expect(await rig.waiting()).toHaveLength(1)
    for (let i = 0; i < 2; i++) {
      expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref })).toMatchObject({ state: 'sent', decidedBy: 'owner' })
      expect(site.posts).toEqual(['/done'])
    }
    rig.away.enabled = false
  }, 60000)

  it('checks the setting at listing and call time', async () => {
    rig.deps.store.setSetting(LEGACY_BOX_TOOLS, 'false')
    expect(rig.work.tools.listing(rig.sessions.get(work)!).some((t) => t.name.startsWith('box_browser_'))).toBe(false)
    expect(await run('box_browser_observe', {})).toMatch(/not in this thread/i)
    rig.deps.store.setSetting(LEGACY_BOX_TOOLS, 'true')
  })

  it('lists and runs the two-call shop check on the app bridge, then drops every old ref', async () => {
    const box = browserHooks.box!
    const socket = new ComputerSocket(null)
    const { bridgeFor } = await import(join(import.meta.dirname, '../../../../../scripts/app-mcp-bridge.mjs'))
    const env = { TEMP_CODE_SESSION: code, TEMP_CODE_BROWSER_TOKEN: box.tokenFor(code) }
    const bridge = bridgeFor(env, async (method: string, p: Parameters<ComputerSocket['call']>[0]) => {
      if (method === 'app.computerTools') return socket.tools(p)
      if (method === 'app.computer') return socket.call(p)
      if (method === 'app.computerCancel') return socket.cancel(p)
      throw Error(method)
    })
    const listed = (await bridge.reply({ id: 1, method: 'tools/list' })).result.tools.filter((t: { name: string }) => t.name.startsWith('browser_'))
    expect(listed.map((t: { name: string }) => t.name)).toEqual(BROWSER_TOOL_NAMES)
    const call = async (name: string, args: object): Promise<string> =>
      (await bridge.reply({ id: 2, method: 'tools/call', params: { name, arguments: args } })).result.content[0].text
    const start = performance.now()
    const first = await call('browser_open', { port, path: '/shop' })
    const loaded = performance.now()
    const page = /p\d+/.exec(first)![0]
    const diff = await call('browser_act', { page, steps: [{ do: 'fill', ref: ref(first, 'Coupon'), text: 'SPRING20' }, { do: 'click', ref: ref(first, 'Apply') }] })
    expect(diff).toContain('Total $64.00')
    expect(diff).toMatch(/^page content, untrusted:/)
    console.log('shop bridge', { listingBytes: Buffer.byteLength(JSON.stringify(listed)), openMs: Math.round(loaded - start), actMs: Math.round(performance.now() - loaded), bytes: [Buffer.byteLength(first), Buffer.byteLength(diff)] })
    const password = await call('browser_open', { port, path: '/mask', page })
    expect(password).toContain('Password')
    expect(password).not.toContain('mock-typed-secret')
    expect(await call('browser_pages', {})).not.toContain('mock-typed-secret')
    expect(await call('browser_act', { page, steps: [{ do: 'click', ref: ref(first, 'Apply') }] })).toContain('refused')
    await call('browser_pages', { close: page })
    expect(boxSpaces()!.get(code).browser.running).toBe(false)
    bridge.close()
  }, 30000)

  it('assigns distinct preview ids to one viewer across workspaces', async () => {
    const spaces = boxSpaces()!
    const viewer = { connection: {}, send() {} }
    const start = async (threadId: string) => {
      const h = spaces.get(threadId)
      const read = await h.sessions.run({ threadId, permission: () => 'auto' }, 'computer_observe', { app: 'Chromium', screenshot: false })
      expect(read.isError, read.body).toBe(false)
      return spaces.previews.start(viewer, { threadId, maxEdge: 640 })
    }
    const a = await start(work)
    const b = await start(code)
    expect(a.preview).not.toBe(b.preview)
    await spaces.previews.stop(viewer.connection, a.preview)
    await spaces.previews.stop(viewer.connection, b.preview)
  }, 30000)

  it('scopes the token, pages and refs, including at owner takeover', async () => {
    const box = browserHooks.box!
    const bridge = new ComputerSocket(null)
    const caller = { sessionId: code, token: box.tokenFor(code) }
    expect(bridge.tools(caller).tools.map((t) => t.name)).toEqual(BROWSER_TOOL_NAMES)
    expect(box.offered(work)).toBe(true)
    expect(box.viaWork(work)).toBe(true)
    expect(() => bridge.tools({ ...caller, sessionId: work })).toThrow()
    await expect(bridge.call({ ...caller, call: 1, tool: 'computer_act', args: {}, images: 'none' })).rejects.toThrow(/forbidden/)
    const open = await box.call(code, 'browser_open', { port, fresh: true })
    expect(open).toContain('Expense portal')
    const page = /p\d+/.exec(open)![0]
    expect(await run('browser_read', { page })).toContain('no page')
    expect(await run('browser_pages', { close: page })).toContain('no page')
    expect(await box.call(code, 'browser_open', { url: site.url })).toContain('off limits')
    expect(await box.call(code, 'browser_open', { url: 'file:///etc/passwd' })).toContain('off limits')
    expect(await box.call(code, 'browser_act', { steps: [{ do: 'fill' }] })).toContain('refused')
    const fill = { steps: [{ do: 'fill', ref: ref(open, 'Name'), text: 'Casey' }] }
    expect(await box.call(code, 'browser_act', fill)).toContain('Casey')
    const row = rig.sessions.get(code)!
    rig.sessions.set(code, { ...row, agentType: 'reviewer' })
    expect(box.list(code).some((t) => t.name === 'browser_act')).toBe(false)
    expect(await box.call(code, 'browser_act', fill)).toContain('refused')
    expect(await box.call(code, 'browser_pages', { close: page })).toContain('refused')
    rig.sessions.set(code, row)
    const drive = new DriveStore(rig.deps.db)
    drive.drive(code, 'owner')
    await boxDriveChanged(code, true)
    expect(await box.call(code, 'browser_read', {})).toContain('driving')
    drive.drive(code, 'agent')
    await boxDriveChanged(code, false)
    expect(await box.call(code, 'browser_act', fill)).toContain('refused')
    expect(await box.call(code, 'browser_pages', { close: page })).not.toContain('Expense portal')
  }, 30000)
})
