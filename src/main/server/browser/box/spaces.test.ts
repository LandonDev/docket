import { mkdtempSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { setLookPorts, type LookPort } from '../../lookPorts'
import { startOriginProxy } from './originProxy'
import { boxOrigins, denied, previewGrant } from './fence'
import { boxSpaces, setBoxBrowser, wireBoxBrowser, type BoxRegistry } from './index'
import { findChromium } from './chromium'
import { BrowserSlots, browserWorkspace, profileRoot } from './spaces'
import { BoxContexts } from './contexts'
import { serveTestSite } from './testSite'

const origins = () => ({ listenerPorts: [], lanAddresses: [], remoteRoutes: [] })

describe('workspace browser boundaries', () => {
  it('takes the project’s own workspace, never a linked job or a missing project', () => {
    const store = {
      listWorkspaces: () => [{ id: 'repo', linkId: 'sync', createdAt: 1 }, { id: 'job', kind: 'work', sector: 'lab', createdAt: 2 }],
      getProject: (id: string) => id === 'p' ? { workspaceId: 'repo' } : null
    }
    expect(browserWorkspace({ projectId: 'p', workspaceId: 'job', linkFrom: { by: 'owner', host: 'h', workspaceId: 'job' } }, 'h', store)).toBe('code:sync')
    const project = { projectId: 'p', linkFrom: { by: 'thread' as const, host: 'h', workspaceId: 'job', projectSector: 'lab' } }
    const fenced = browserWorkspace(project, 'h', store)!
    expect(fenced).toMatch(/^fenced:/)
    expect(profileRoot('/dir', fenced)).not.toBe(profileRoot('/dir', 'code:sync'))
    expect(browserWorkspace({ ...project, linkFrom: { ...project.linkFrom, workspaceId: 'another' } }, 'h', store)).not.toBe(fenced)
    expect(browserWorkspace({ workspaceId: 'job', scope: 'work' }, 'h', store)).toBe('job:lab')
    expect(browserWorkspace({ workspaceId: 'job' }, 'h', store)).toBeUndefined()
    expect(browserWorkspace({ projectId: 'gone', workspaceId: 'job' }, 'h', store)).toBeUndefined()
    expect(browserWorkspace({ workspaceId: 'gone' }, 'h', store)).toBeUndefined()
  })

  it('reserves three starts, releases once, and never interprets a key as a path', () => {
    const slots = new BrowserSlots()
    const release = slots.reserve()
    slots.reserve()
    slots.reserve()
    expect(slots.reserve).toThrow(/Three/)
    release()
    release()
    slots.reserve()
    expect(slots.reserve).toThrow(/Three/)
    expect(profileRoot('/dir', '../../x')).toMatch(/^\/dir\/browser\/box\/[a-f0-9]{64}$/)
  })

  it('closes loopback, LAN, links, tailnet and each Docket listener even under a dev grant', () => {
    const all = boxOrigins(origins(), 3100, { port: 3200, scopedPorts: { t: 3201 } }, 3300)
    expect([...all.listenerPorts].sort()).toEqual([3100, 3200, 3201, 3300])
    for (const host of ['localhost', '127.0.0.2', '::1', '0.0.0.0', '::ffff:127.0.0.1', '169.254.169.254', '10.0.0.3', '100.64.0.1', 'fe80::1', 'fc00::1', '::ffff:0:10.0.0.3', '::ffff:0:169.254.169.254', '64:ff9b::10.0.0.3']) {
      expect(denied(host, 4100, all), host).toBe(true)
    }
    // the box's own public address, in every IPv6 spelling of it (browser/addresses.ts)
    const lan = { ...origins(), lanAddresses: ['93.184.216.34'] }
    for (const host of ['93.184.216.34', '::ffff:93.184.216.34', '::ffff:0:93.184.216.34', '64:ff9b::93.184.216.34']) expect(denied(host, 4100, lan), host).toBe(true)
    expect(denied('8.8.8.8', 443, lan)).toBe(false)
    for (const port of all.listenerPorts) {
      const grant = { port: { host: '127.0.0.1' as const, key: 'r', port, sessionId: 'a' }, current: () => true, verify: async () => true }
      expect(denied('127.0.0.1', port, all, grant)).toBe(true)
      expect(denied('127.0.0.1', port, origins(), grant)).toBe(false)
      expect(denied('127.0.0.1', port + 1, origins(), grant)).toBe(true)
    }
  })

  it('blocks all ports on the box’s public interfaces including mapped IPv4, IPv6 and DNS answers', async () => {
    const local = { ...origins(), lanAddresses: ['203.0.113.7', '2606:4700::7', '127.0.0.1'] }
    for (const host of ['203.0.113.7', '::ffff:203.0.113.7', '::FFFF:CB00:7107', '2606:4700:0:0:0:0:0:7']) {
      expect(denied(host, 3091, local)).toBe(true)
    }
    expect(denied('93.184.216.34', 443, local)).toBe(false)
    const grant = { port: { host: '127.0.0.1' as const, key: 'dev', port: 3091, sessionId: 'root' }, current: () => true, verify: async () => true }
    expect(denied('127.0.0.1', 3091, local, grant)).toBe(false)
    expect(denied('203.0.113.7', 3091, local, grant)).toBe(true)
    let addresses = ['203.0.113.7']
    const proxy = await startOriginProxy(() => ({ ...origins(), lanAddresses: addresses }), () => {}, undefined, async (host) => {
      if (host === 'box.example.org') return [{ address: '203.0.113.7', family: 4 }]
      addresses = ['203.0.113.8']
      return [{ address: '203.0.113.8', family: 4 }]
    })
    const refused = async (destination: number[]) => {
      const socket = createConnection(proxy.port, '127.0.0.1')
      try {
        socket.write(Buffer.from([5, 1, 0, 5, 1, 0, ...destination, 12, 19]))
        const reply: Buffer[] = []
        for await (const chunk of socket) reply.push(chunk)
        expect(Buffer.concat(reply)[3]).toBe(2)
      } finally { socket.destroy() }
    }
    try {
      for (const name of ['box.example.org', 'new.example.org']) {
        await refused([3, name.length, ...Buffer.from(name)])
      }
      await refused([1, 203, 0, 113, 7])
      await refused([4, ...Array(10).fill(0), 255, 255, 203, 0, 113, 7])
    } finally { proxy.close() }
  })

  it('checks the live app-tools port even if the ledger were to offer it, and cuts a connection when a port becomes private', async () => {
    const { registerAppMcpThread, appToolsListenerPort } = await import('../../appMcpHttp')
    const thread = await registerAppMcpThread('sample', { env: { TEMP_CODE_APP_TOKEN: 'test-only', TEMP_CODE_SESSION: 'sample' } })
    expect(appToolsListenerPort()).toBe(thread!.port)
    const site = await serveTestSite()
    const port = Number(new URL(site.url).port)
    let own = 0
    const grant = { port: { host: '127.0.0.1' as const, key: 'dev', port: thread!.port, sessionId: 'sample' }, current: () => true, verify: async () => true }
    const proxy = await startOriginProxy(() => boxOrigins(origins(), own, undefined, appToolsListenerPort()), () => {}, grant)
    const connect = async (to: number, status: number) => {
      const socket = createConnection(proxy.port, '127.0.0.1')
      const answer = new Promise<number>((resolve, reject) => {
        let bytes = Buffer.alloc(0)
        socket.on('error', reject)
        socket.on('data', (part) => {
          bytes = Buffer.concat([bytes, part])
          if (bytes.length >= 12) resolve(bytes[3]!)
        })
      })
      socket.write(Buffer.from([5, 1, 0, 5, 1, 0, 1, 127, 0, 0, 1, to >> 8, to & 255]))
      expect(await answer).toBe(status)
      return socket
    }
    try {
      const refused = await connect(thread!.port, 2)
      refused.destroy()
      grant.port.port = port
      const allowed = await connect(port, 0)
      const closed = once(allowed, 'close')
      own = port
      proxy.refresh()
      await closed
      expect(site.asked).toEqual([])
    } finally {
      thread!.close()
      proxy.close()
      await site.close()
    }
    expect(appToolsListenerPort()).toBeNull()
  })

  it.runIf(process.platform === 'linux' && !!findChromium())('isolates cookies, contexts and targets and refuses a fourth launch', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'b3-spaces-'))
    const site = await serveTestSite()
    const row: LookPort = { port: Number(new URL(site.url).port), host: '127.0.0.1', key: 'listener', sessionId: 'a' }
    setLookPorts({ read: () => [row], refresh: async () => {} })
    const keys: Record<string, string> = { a: 'one', b: 'two', c: 'three', d: 'four', sibling: 'one' }
    const carrier = wireBoxBrowser({
      dataDir, origins, workspaceOf: (id) => keys[id],
      registry: { get: (id: string) => ({ id }), rootSessionOf: (id: string) => id, onMeta() {}, onRemoved() {} } as unknown as BoxRegistry,
      store: { getSetting: () => null, setSetting() {}, settingsWithPrefix: () => new Map() }, log: () => {}
    })!
    const spaces = boxSpaces()!
    const jars = new BoxContexts(origins)
    try {
      const a = spaces.get('a')
      expect(spaces.get('sibling')).toBe(a)
      expect(() => spaces.get('missing')).toThrow(/verified/)
      const b = spaces.get('b')
      expect(b.browser.profile).not.toBe(a.browser.profile)
      expect(carrier.browser.profile).not.toBe(a.browser.profile)
      const [one, two] = await Promise.all([a.stage.ready(), b.stage.ready()])
      expect(a.browser.pid).not.toBe(b.browser.pid)
      await one.send('Storage.setCookies', { cookies: [{ name: 'private', value: 'workspace', url: 'https://example.test' }] })
      const cookies = async (cdp: typeof one, browserContextId?: string) => (await cdp.send<{ cookies: unknown[] }>('Storage.getCookies', { browserContextId })).cookies
      expect(await cookies(one)).toHaveLength(1)
      expect(await cookies(two)).toEqual([])
      const id = await a.stage.open('about:blank')
      await expect(two.send('Target.attachToTarget', { targetId: id, flatten: true })).rejects.toThrow()
      const fresh = await jars.acquire(one, 'a', true)
      const same = await jars.acquire(one, 'a', true)
      const other = await jars.acquire(one, 'sibling', true)
      expect(fresh.browserContextId).toBe(same.browserContextId)
      expect(other.browserContextId).not.toBe(fresh.browserContextId)
      expect(await cookies(one, fresh.browserContextId)).toEqual([])
      await fresh.close()
      expect(await cookies(one, same.browserContextId)).toEqual([])
      await same.close()
      expect((await one.send('Target.getBrowserContexts')).browserContextIds).not.toContain(fresh.browserContextId)
      await expect(previewGrant('b', row.port)).rejects.toThrow()
      const grant = await previewGrant('a', row.port)
      const preview = await jars.acquire(one, 'a', false, grant)
      const request = async (browserContextId?: string) => {
        const targetId = await a.stage.open('about:blank', 'page', browserContextId)
        const { sessionId } = await one.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
        return one.send('Page.navigate', { url: site.url }, sessionId)
      }
      expect((await request(preview.browserContextId)).errorText).toBeUndefined()
      expect((await request()).errorText).toBeTruthy()
      expect((await request(other.browserContextId)).errorText).toBeTruthy()
      setLookPorts(null)
      expect(await grant.verify()).toBe(false)
      keys.a = 'two'
      expect(spaces.get('a')).toBe(b)
      expect(a.scope.belongs('a')).toBe(false)
      await spaces.get('c').browser.endpoint()
      await expect(spaces.get('d').browser.endpoint()).rejects.toThrow(/Three/)
      await carrier.browser.endpoint()
      expect(carrier.browser.running).toBe(true)
      await expect(spaces.get('d').browser.endpoint()).rejects.toThrow(/Three/)
      await a.browser.stop()
      await spaces.get('d').browser.endpoint()
    } finally {
      jars.reset()
      setLookPorts(null)
      await spaces.previews.close()
      await carrier.browser.stop()
      setBoxBrowser(null)
      await site.close()
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 })
    }
  }, 60_000)
})
