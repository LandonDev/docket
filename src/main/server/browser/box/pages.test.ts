import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { ComputerSocket } from '../../computer/rpc'
import { setLookPorts } from '../../lookPorts'
import { browser } from '../../work/browser'
import { ensureCanvasTables } from '../../work/canvas/store'
import { DriveStore } from '../../work/browser/drive'
import { outbox } from '../../work/outbox'
import { cast, makeRig, type Rig } from '../../work/outbox/rig'
import { browserHooks } from '../hooks'
import { BOX_TOOL_NAMES } from '../shapes'
import { findChromium } from './chromium'
import { boxDriveChanged, boxPageTools, boxSpaces, LEGACY_BOX_TOOLS, setBoxBrowser, wireBoxBrowser, type BoxRegistry, type BoxBrowserHost } from './index'
import { bounded } from './pages'
import { configureOpenServers, type OpenServersDeps } from '../../openServers'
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
  let narrowed = false
  const work = 't-work'
  const code = 't-code'
  const run = async (name: string, args: Record<string, unknown>) => {
    const result = await rig.work.tools.call(rig.sessions.get(work)!, name, args, new AbortController().signal)
    return result.content.map((p) => p.type === 'text' ? p.text : '').join('\n')
  }
  const ref = (text: string, label: string) => Number(/\[(\d+)\]/.exec(text.split('\n').find((l) => l.includes(label)) ?? '')?.[1])
  beforeAll(async () => {
    rig = await makeRig({ modules: [outbox, {
      ...browser, callRefusal: (_ctx, call) => narrowed && call.sessionId === work && call.tool === 'browser_open' ? 'narrowed' : null
    }] })
    cast(rig)
    ensureCanvasTables(rig.deps.db)
    site = await serveTestSite({
      ...SITE_PAGES,
      '/mask': '<title>Sign in</title><input type="password" aria-label="Password" value="mock-typed-secret"><p>mock-typed-secret</p><script>document.title="mock-typed-secret"</script>',
      '/files': '<title>Files</title><input type="file" aria-label="Choose file" onchange="fetch(\'/uploaded\', { method: \'POST\', body: this.files[0] })"><button onclick="p.click()">Upload and post</button><input id="p" type="file" hidden onchange="fetch(\'/posted\', { method: \'POST\' })"><button onclick="q.click()">Add maps</button><input id="q" type="file" hidden onchange="fetch(\'/mapped\', { method: \'POST\' })">',
      '/shop': '<title>Checkout</title><label>Coupon <input id="c"></label><button onclick="if(c.value===\'SPRING20\')t.textContent=\'Total $64.00\'">Apply</button><p id="t">Total $80.00</p>'
    })
    port = Number(new URL(site.url).port)
    setLookPorts({ read: () => [work, code].map((sessionId) => ({ host: '127.0.0.1' as const, port, sessionId, key: sessionId })), refresh: async () => {} })
    const { bridgeCallRefusal } = await import('../../apptools')
    carrier = wireBoxBrowser({
      reviewCaller: (sessionId, appToken) => bridgeCallRefusal('app.computer', { sessionId, appToken }) === null,
      dataDir: rig.dir, workTools: () => rig.work.tools, workspaceOf: (id) => rig.sessions.get(id)?.workspaceId ?? undefined,
      origins: () => ({ listenerPorts: [], lanAddresses: [], remoteRoutes: [] }),
      registry: {
        get: (id: string) => rig.sessions.get(id) ?? null, rootSessionOf: (id: string) => rig.sessions.get(id)?.parentId ?? id,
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

  it('runs an upload at once with nothing held, for a job and a code thread; one that posts as it is chosen waits for his press', async () => {
    const file = join(rig.dir, 'map.txt')
    writeFileSync(file, 'one')
    writeFileSync(join(rig.dir, '.env'), 'KEY=1')
    const facts = browserHooks.facts
    browserHooks.facts = { workspaceKey: () => undefined, own: () => false, roots: () => [rig.dir], downloads: () => '', pictures: () => join(rig.dir, 'pictures') }
    try {
      // the rig's job is Purdue, whose fence he has not opened: no upload here, as before
      const shut = await run('browser_open', { port, path: '/files' })
      expect(await run('browser_act', { steps: [{ do: 'upload', ref: ref(shut, 'Choose file'), paths: [file] }] })).toContain('uploads nothing')
      configureOpenServers({ jobOf: () => ({ id: 'ws-1', sector: 'cosmic' }), settings: () => ({}) } as unknown as OpenServersDeps)
      site.posts.length = 0
      const settled = async () => (await new Promise((r) => setTimeout(r, 300)), site.posts)
      const waited = (await rig.waiting()).length
      for (const thread of [work, code]) {
        const call = (args: Record<string, unknown>) => browserHooks.box!.call(thread, 'browser_act', args)
        const read = await browserHooks.box!.call(thread, 'browser_open', { port, path: '/files' })
        expect(await call({ steps: [{ do: 'upload', ref: ref(read, 'Choose file'), paths: [file] }, { do: 'upload', ref: ref(read, 'Add maps'), paths: [file] }] })).toMatch(/upload \[\d+\] "map.txt"/)
        expect(await settled()).toEqual(['/uploaded', '/mapped'])
        expect(await call({ steps: [{ do: 'upload', ref: ref(read, 'Choose file'), paths: [join(rig.dir, '.env')] }] })).toContain('a file that holds a key or a sign-in is never uploaded')
        site.posts.length = 0
        await browserHooks.box!.call(thread, 'browser_pages', { close: /p\d+/.exec(read)![0] })
      }
      expect(await rig.waiting()).toHaveLength(waited)
      const read = await run('browser_open', { port, path: '/files' })
      const step = { do: 'upload', ref: ref(read, 'Upload and post'), paths: [file] }
      expect(await run('browser_act', { steps: [step] })).toMatch(/Held as item \d+: Post: "map.txt" to button "Upload and post"/)
      expect(await settled()).toEqual([])
      writeFileSync(file, 'two')
      const first = (await rig.waiting()).at(0)!
      expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: first.ref })).toMatchObject({ state: 'stale' })
      expect(await run('browser_act', { steps: [step] })).toMatch(/Held as item/)
      const second = (await rig.waiting()).at(0)!
      expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: second.ref })).toMatchObject({ state: 'sent' })
      expect(await settled()).toEqual(['/posted'])
    } finally {
      browserHooks.facts = facts
      configureOpenServers(null)
    }
  }, 60000)

  it('limits Work reviewers to the root’s already open pages while its Work grant lasts', async () => {
    const { bridgeMcpConfig, setAppBridge, setAppToolsRegistry, setAppWork } = await import('../../apptools')
    const { bridgeFor } = await import(join(import.meta.dirname, '../../../../../scripts/app-mcp-bridge.mjs'))
    const box = browserHooks.box!
    const reviewer = 'review'
    const row = { ...rig.sessions.get(work)!, id: reviewer, parentId: work, agentType: 'reviewer' as const }
    rig.sessions.set(reviewer, row)
    setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
    setAppToolsRegistry({ get: (id: string) => rig.sessions.get(id) ?? null, sisterOf: () => null } as never)
    setAppWork({ tools: rig.work.tools })
    const env = () => bridgeMcpConfig(reviewer)!.env as Record<string, string>
    const of = rig.work.tools.of.bind(rig.work.tools)
    let granted = false
    const mount = vi.spyOn(rig.work.tools, 'of').mockImplementation((session) => {
      const current = of(session)
      return current && !granted ? { ...current, tools: current.tools.filter((t) => t.name !== 'browser_open') } : current
    })
    try {
      expect(box.offered(reviewer)).toBe(false)
      expect(box.list(reviewer)).toEqual([])
      expect(env().TEMP_CODE_BROWSER_TOKEN).toBeUndefined()
      expect(env().TEMP_CODE_BROWSER_REVIEW).toBeUndefined()
      expect(await box.call(reviewer, 'browser_read', {})).toMatch(/^refused:/)
      granted = true
      const first = await run('browser_open', { port, path: '/shop' })
      expect(first).toContain('Checkout')
      const page = /p\d+/.exec(first)![0]
      expect(box.offered(reviewer)).toBe(true)
      expect(box.list(reviewer).map((t) => t.name)).toEqual(['browser_read', 'browser_pages'])
      expect(() => box.tokenFor(reviewer)).toThrow()
      const config = env()
      expect(config.TEMP_CODE_BROWSER_TOKEN).toBeUndefined()
      expect(config.TEMP_CODE_WORK_TOKEN).toBeUndefined()
      expect(config.TEMP_CODE_BROWSER_REVIEW).toBe('1')
      expect(box.check(reviewer, 'wrong')).toBe(false)
      expect(await box.call(reviewer, 'browser_open', { url: 'https://example.org' })).toMatch(/^refused:/)
      expect(await box.call(reviewer, 'browser_act', { steps: [] })).toMatch(/^refused:/)
      expect(await box.call(reviewer, 'browser_pages', { close: 'p1' })).toMatch(/^refused:/)
      const socket = new ComputerSocket(null)
      const bridge = bridgeFor(config, async (method: string, p: Parameters<ComputerSocket['call']>[0]) =>
        method === 'app.computerTools' ? socket.tools(p) : socket.call(p))
      const read = async () => (await bridge.reply({ id: 7, method: 'tools/call', params: { name: 'browser_read', arguments: {} } })).result.content[0].text
      expect(await read()).toContain('Coupon')
      bridge.close()
      expect(await run('browser_open', { port, path: '/mask' })).toContain('Password')
      expect(await box.call(reviewer, 'browser_read', { page })).toContain('Coupon')
      expect(await run('browser_read', {})).toContain('Password')
      const pending = box.call(reviewer, 'browser_read', { page })
      narrowed = true
      expect(await pending).toMatch(/^refused:/)
      expect(box.offered(reviewer)).toBe(false)
      narrowed = false
      rig.sessions.set(reviewer, { ...row, workspaceId: 'other' })
      expect(box.offered(reviewer)).toBe(false)
      rig.sessions.set(reviewer, row)
      granted = false
      expect(await box.call(reviewer, 'browser_read', {})).toMatch(/^refused:/)
    } finally {
      narrowed = false
      mount.mockRestore()
      setAppWork(null)
      setAppBridge(null)
      setAppToolsRegistry(null as never)
      rig.sessions.delete(reviewer)
    }
  }, 30000)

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
    expect(listed.map((t: { name: string }) => t.name)).toEqual(BOX_TOOL_NAMES)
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

  it('reports Back from the current Chromium history index without leaking earlier addresses', async () => {
    const box = browserHooks.box!
    const first = await box.call(code, 'browser_open', { port, path: '/shop?private=skip' })
    expect(first).toContain('Coupon')
    const page = /p\d+/.exec(first)![0]
    const list = () => box.call(code, 'browser_pages', {})
    try {
      expect(await list()).not.toContain('Back available')
      expect(await box.call(code, 'browser_open', { port, page, path: '/mask' })).toContain('Password')
      const second = await list()
      expect(second).toContain('Back available')
      expect(second).not.toMatch(/shop|private|mock-typed-secret/)
      expect(await box.call(code, 'browser_act', { page, steps: [{ do: 'back' }] })).not.toMatch(/^refused:/)
      const back = await list()
      expect(back).toContain('Checkout')
      expect(back).not.toContain('Back available')
      expect(back).not.toContain('private')
    } finally { await box.call(code, 'browser_pages', { close: page }) }
  }, 30000)

  it('revokes access for a missing workspace even when the bridge cached the listing', async () => {
    const box = browserHooks.box!
    const saved = rig.sessions.get(code)!
    const token = box.tokenFor(code)
    try {
      rig.sessions.set(code, { ...saved, workspaceId: null })
      expect(box.offered(code)).toBe(false)
      expect(box.list(code)).toEqual([])
      expect(() => box.tokenFor(code)).toThrow()
      expect(new ComputerSocket(null).tools({ sessionId: code, token }).tools).toEqual([])
      expect(await box.call(code, 'browser_read', {})).toMatch(/^refused:/)
    } finally { rig.sessions.set(code, saved) }
  })

  it('assigns distinct preview ids to one viewer across workspaces', async () => {
    const spaces = boxSpaces()!
    const viewer = { connection: {}, send() {} }
    const start = async (threadId: string) => {
      const h = spaces.get(threadId)
      const dir = join(h.scope.root, 'import')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, 'logins.json')
      writeFileSync(file, '{"cookies":[]}')
      const read = await h.sessions.run({ threadId, permission: () => 'auto' }, 'computer_observe', { app: 'Chromium', screenshot: false })
      expect(read.isError, read.body ?? undefined).toBe(false)
      expect(existsSync(file)).toBe(true)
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
    expect(bridge.tools(caller).tools.map((t) => t.name)).toEqual(BOX_TOOL_NAMES)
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

  it('keeps a submit of the job’s thread in a repo for his press too, and refuses one of a marked thread that carries no job', async () => {
    const saved = rig.sessions.get(code)!
    const mark = { by: 'thread' as const, host: 'env_box', workspaceId: 'ws-purdue' }
    const opened: string[] = []
    const run = async (name: string, args: Record<string, unknown>) => {
      const answer = await boxPageTools().find((t) => t.name === name)!.run(args, { sessionId: code, signal: new AbortController().signal } as never)
      return (answer.content as { text: string }[])[0]!.text
    }
    try {
      for (const [linkFrom, says] of [[{ ...mark, projectSector: 'purdue' }, /Held as item \d+: Submit in Chromium/], [mark, /cannot be kept for the owner's press/]] as const) {
        rig.sessions.set(code, { ...saved, linkFrom })
        const text = await run('browser_open', { path: '/review?name=Dana&amount=7', page: 'new' })
        expect(await run('browser_act', { steps: [{ do: 'click', ref: ref(text, 'button "Submit expense"') }] })).toMatch(says)
        opened.push(/\b(p\d+) · box/.exec(text)![1]!)
      }
      const item = (await rig.waiting()).find((i) => i.sessionId === code)!
      const before = site.posts.length
      expect(await rig.rpc<OutboxItem>('work.outbox.send', { ref: item.ref })).toMatchObject({ state: 'sent' })
      expect(site.posts).toHaveLength(before + 1)
      for (const close of opened) await run('browser_pages', { close })
    } finally {
      rig.sessions.set(code, saved)
    }
  }, 60_000)
})
