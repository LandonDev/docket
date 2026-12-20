import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { localUrl, openClient, remoteSocketUrl, type ProbeClient } from '../../../scripts/lib/connectProbe'
import type { Capability } from '@shared/capabilities'
import { ownerText, windowText } from '@shared/windowProof'
import type { RunningServer } from './index'
import { notHisWords } from './localCaller'

/** What main hands its own window over IPC, and what an isolated copy's launcher names (src/main/ownerKey.ts). */
const SECRET = 'this-boot-window-secret'
const OWNER_KEY = 'this-copy-owner-key-0123456789'

let server: RunningServer
let root: string
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'local-caller-'))
  vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
  writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html>')
  const { startServer } = await import('./index')
  // His desktop with a window, and Work never loaded: a Work press is refused at the door or never answered.
  server = await startServer(join(root, 'app.db'), {
    claimShim: false, remotePort: 0, appPath: root, desktop: true, windowSecret: SECRET, ownerKey: OWNER_KEY, operator: () => false, workAfter: new Promise<void>(() => {})
  })
}, 60_000)

afterAll(async () => {
  await server?.close()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
})

type Answer = { ok?: boolean; error?: unknown } | null
const errorOf = (a: Answer): string => String(a?.error ?? '')

it('refuses every press a bare local socket makes and lets his window, a copy\'s owner and a paired key of his through', async () => {
  const master = await server.registry.create({ cwd: root }, { eager: false })
  const clients: ProbeClient[] = []
  const open = async (path = '', word?: string): Promise<ProbeClient> => {
    const c = await openClient(`${localUrl(server)}${path}`, 10000, { hello: true })
    if (word) c.say(word)
    clients.push(c)
    return c
  }
  const key = async (caps: Capability[], audience: 'client' | 'mcp' = 'client'): Promise<ProbeClient> => {
    const { token } = await server.remoteAuth.createKey({ name: caps.join('+'), audience, caps, createdBy: 'local' })
    const c = await openClient(await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token), 10000, { hello: true })
    clients.push(c)
    return c
  }
  const ask = async (c: ProbeClient, method: string, params: unknown): Promise<Answer> => (await c.request(method, params, 3000)).frame as Answer

  // A press of each kind, with params a window would send; Work's are refused at the door, before Work is asked.
  const presses: [string, unknown][] = [
    ['work.outbox.send', { id: 'held-1' }],
    ['work.outbox.decide', { id: 'held-1', verdict: 'approve' }],
    ['work.outbox.grant', { workspaceId: 'w', tool: 't' }],
    ['work.addons.list', { workspaceId: 'w' }],
    ['work.addons.propose', { workspaceId: 'w', addonId: 'a' }],
    ['work.addons.grant', { workspaceId: 'w', addonId: 'a' }],
    ['work.addons.revoke', { workspaceId: 'w', addonId: 'a' }],
    ['work.outbox.setForWork', { addonId: 'a', forWork: true }],
    ['work.outbox.setRules', { addonId: 'a', rules: { send: 'runs' } }],
    ['work.links.set', { workspaceId: 'w', links: [] }],
    ['work.rules.add', { workspaceId: 'w', text: 'x' }],
    ['work.mail.send', { draftId: 'd' }],
    ['work.home.fold', { workspaceId: 'w' }],
    ['session.approve', { sessionId: master.id, requestId: 'r', allow: true }],
    ['session.answer', { sessionId: master.id, requestId: 'r', answers: [['just go']] }],
    ['computer.drive', { computer: 'mac', driver: 'agent' }],
    ['batch.setRules', { masterId: master.id, rules: {} }],
    ['session.setThreadRules', { sessionId: master.id, threadRules: null }],
    ['remote.pairings.create', { name: 'p', audience: 'client', caps: ['read', 'operate', 'approve'] }],
    ['session.clearNeed', { items: [{ sessionId: master.id, own: 'waiting' }] }],
    ['addons.set', { addon: { name: 'x' } }],
    ['userServers.set', { name: 'lifeos', rule: 'off' }],
    ['project.setPreamble', { projectId: 'p', preamble: 'x', enabled: true }],
    ['workspace.setPreamble', { workspaceId: 'w', preamble: 'x', enabled: true }],
    ['session.move', { sessionId: master.id, to: 'env_elsewhere' }],
    ['away.set', { away: true }],
    ['rules.set', { rules: {} }],
    ['remote.keys.create', { name: 'k', audience: 'client', caps: ['read', 'admin'] }],
    ['remote.keys.create', { name: 'k', audience: 'client', caps: ['read', 'operate'] }],
    ['devices.setGiver', { keyId: 'k', name: 'n' }]
  ]
  try {
    const bare = await open()
    const thread = await open(`/?thread=${master.id}`)
    for (const [method, params] of presses) {
      expect(errorOf(await ask(bare, method, params)), method).toBe(notHisWords(method))
      expect(errorOf(await ask(thread, method, params)), method).toBe(notHisWords(method))
    }
    // A wrong word changes nothing, and the socket still reads.
    const guesser = await open('', windowText('guess'))
    guesser.say(ownerText('guess'))
    expect(errorOf(await ask(guesser, 'away.set', { away: true }))).toBe(notHisWords('away.set'))
    expect(await ask(guesser, 'session.list', {})).toMatchObject({ ok: true })
    // A thread's socket that learned the window's word is still the thread's.
    thread.say(windowText(SECRET))
    expect(errorOf(await ask(thread, 'away.set', { away: true }))).toBe(notHisWords('away.set'))

    // His window, and a proof on a copy that says its owner key: past the door on every press that answers here.
    const window = await open('', windowText(SECRET))
    const owner = await open('', ownerText(OWNER_KEY))
    for (const c of [window, owner])
      for (const [method, params] of presses.filter(([m]) => !m.startsWith('work.')))
        expect(errorOf(await ask(c, method, params)), method).not.toBe(notHisWords(method))
  } finally {
    for (const c of clients) c.close()
  }

  // The phone and his other desktops press through their keys as before; a key that may not approve, or the MCP facade's, does not.
  try {
    const phone = await key(['read', 'operate', 'approve'])
    for (const method of ['batch.setRules', 'session.setThreadRules'])
      expect(errorOf(await ask(phone, method, method === 'batch.setRules' ? { masterId: master.id, rules: {} } : { sessionId: master.id, threadRules: null })), method).not.toContain('is the owner\'s own press')
    const operator = await key(['read', 'operate'])
    expect(errorOf(await ask(operator, 'batch.setRules', { masterId: master.id, rules: {} }))).toBe(notHisWords('batch.setRules'))
  } finally {
    for (const c of clients) c.close()
  }
}, 60_000)

it("asks his own press of a batch's steps and a thread's rules, which the table leaves to operate", async () => {
  const master = await server.registry.create({ cwd: root }, { eager: false })
  const clients: ProbeClient[] = []
  try {
    const bare = await openClient(localUrl(server), 10000, { hello: true })
    const window = await openClient(localUrl(server), 10000, { hello: true })
    window.say(windowText(SECRET))
    clients.push(bare, window)
    const rules = { masterId: master.id, rules: { summary: 'Ship it' } }
    expect(errorOf((await bare.request('batch.setRules', rules, 3000)).frame as Answer)).toBe(notHisWords('batch.setRules'))
    expect(errorOf((await bare.request('session.setThreadRules', { sessionId: master.id, threadRules: null }, 3000)).frame as Answer)).toBe(notHisWords('session.setThreadRules'))
    expect(errorOf((await window.request('session.setThreadRules', { sessionId: master.id, threadRules: null }, 3000)).frame as Answer)).not.toContain('owner\'s own press')
  } finally {
    for (const c of clients) c.close()
  }
}, 30_000)

it("writes a bare socket's message as the app's, never his: a copy to his masters is refused it", async () => {
  const master = await server.registry.create({ cwd: root }, { eager: false })
  const clients: ProbeClient[] = []
  try {
    const bare = await openClient(localUrl(server), 10000, { hello: true })
    const window = await openClient(localUrl(server), 10000, { hello: true })
    window.say(windowText(SECRET))
    clients.push(bare, window)
    const also = { sessionId: master.id, text: 'hello' }
    expect(errorOf((await bare.request('session.alsoSend', also, 3000)).frame as Answer)).toContain('only the owner sends a copy to his masters')
    expect(errorOf((await window.request('session.alsoSend', also, 3000)).frame as Answer)).not.toContain('only the owner sends a copy to his masters')
  } finally {
    for (const c of clients) c.close()
  }
}, 30_000)

it('lets a bare socket make a key that only reads, and that key presses nothing', async () => {
  const master = await server.registry.create({ cwd: root }, { eager: false })
  const clients: ProbeClient[] = []
  try {
    const bare = await openClient(localUrl(server), 10000, { hello: true })
    clients.push(bare)
    const made = (await bare.request('remote.keys.create', { name: 'shell', audience: 'client', caps: ['read'] }, 3000)).frame as { ok?: boolean; result?: { token: string } }
    expect(made.ok).toBe(true)
    const reader = await openClient(await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, made.result!.token), 10000, { hello: true })
    clients.push(reader)
    for (const [method, params] of [
      ['session.answer', { sessionId: master.id, requestId: 'r', answers: [['just go']] }],
      ['session.send', { sessionId: master.id, text: 'hi' }],
      ['away.set', { away: true }],
      ['remote.keys.create', { name: 'k2', audience: 'client', caps: ['read', 'approve'] }]
    ] as const) {
      const answer = (await reader.request(method, params, 3000)).frame as Answer
      expect(answer?.ok, method).toBe(false)
      expect(errorOf(answer), method).toMatch(/^forbidden/)
    }
  } finally {
    for (const c of clients) c.close()
  }
}, 30_000)
