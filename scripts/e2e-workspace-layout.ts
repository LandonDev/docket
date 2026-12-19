// bun scripts/e2e-workspace-layout.ts [path/to/catalog.json]
// Two desktops and a box using the real server, peer links and scratch databases.
// No builds, provider credentials, production data directories or external ports.
import './lib/asOwner'
import { ownerEnv, ownerKey } from './lib/ownerKey'
import { Database } from 'bun:sqlite'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { WorkspaceLayout } from '../src/shared/workspaceLayout'

if (process.argv[2] === '--host') {
  const dataDir = process.env.TEMP_CODE_USER_DATA!
  if (!/\/tc-layout-[^/]+\/(giver|pc|box)$/.test(dataDir)) throw new Error('Missing scratch directory')
  const { configure } = await import('aliax-core')
  configure({
    dataDir: join(dataDir, 'aliax'),
    fetch: async () => { throw new Error('No provider access in layout proof') },
    secrets: { mode: 'fileKey', path: join(dataDir, 'aliax', 'vault.key') },
    appName: 'layout-proof'
  })
  const { startServer } = await import('../src/main/server/index')
  const { publishLocalPort } = await import('../src/main/headless')
  const server = await startServer(join(dataDir, 'scratch.db'), { dataDir, claimShim: false, ownerKey: ownerKey() })
  publishLocalPort(dataDir, server.port)
  await new Promise<void>(resolve => process.once('SIGTERM', resolve))
  await server.close()
  process.exit(0)
}

const root = mkdtempSync(join(tmpdir(), 'tc-layout-'))
const hosts = ['box', 'giver', 'pc'] as const
type Host = typeof hosts[number]
const children = new Map<Host, ReturnType<typeof Bun.spawn>>()
const port = await new Promise<number>(resolve => {
  const listener = createServer()
  listener.listen(0, '127.0.0.1', () => {
    const { port } = listener.address() as { port: number }
    listener.close(() => resolve(port))
  })
})
const origin = `http://127.0.0.1:${port}`

async function until(label: string, check: () => Promise<boolean>) {
  const end = Date.now() + 45_000
  while (Date.now() < end) {
    if (await check()) return
    await Bun.sleep(150)
  }
  throw new Error('Timed out waiting for ' + label)
}

async function launch(name: Host) {
  const data = join(root, name)
  for (const sub of ['home', 'tmp', 'work']) mkdirSync(join(data, sub), { recursive: true })
  rmSync(join(data, 'server.json'), { force: true })
  const child = Bun.spawn([process.execPath, '--preload', './scripts/lib/electron-stub.ts', import.meta.path, '--host'], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...ownerEnv(), HOME: join(data, 'home'), PATH: process.env.PATH, TMPDIR: join(data, 'tmp'), SHELL: '/bin/bash',
      TEMP_CODE_USER_DATA: data, TEMP_CODE_ALIAX_DATA_DIR: join(data, 'aliax'), TEMP_CODE_WORK_ROOT: join(data, 'work'),
      TEMP_CODE_REMOTE_PORT: name === 'box' ? String(port) : '0',
      TEMP_CODE_BUILD_PLATFORM: name === 'giver' ? 'darwin' : name === 'pc' ? 'win32' : 'linux',
      TEMP_CODE_NO_PROVIDER_CLI: '1', TEMP_CODE_HEADLESS: '1', TEMP_CODE_E2E_DEVICES: '1',
      TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:9', NODE_ENV: 'production', WINVM_DIR: join(data, 'no-vm')
    },
    stdout: Bun.file(join(root, name + '.log')), stderr: Bun.file(join(root, name + '.err'))
  })
  children.set(name, child)
  await until(name + ' started', async () => {
    if (child.exitCode !== null) throw new Error(name + ' exited early')
    return existsSync(join(data, 'server.json'))
  })
}

async function stop(name: Host) {
  const child = children.get(name)
  if (!child) return
  if (child.exitCode === null) {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    await child.exited
    clearTimeout(timer)
  }
  children.delete(name)
}

function rpc<T>(name: Host, method: string, params: unknown = {}): Promise<T> {
  const { port } = JSON.parse(readFileSync(join(root, name, 'server.json'), 'utf8'))
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`)
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => socket.close(), 15_000)
    socket.onopen = () => socket.send(JSON.stringify({ id: 'layout', method, params }))
    socket.onmessage = event => {
      const frame = JSON.parse(String(event.data))
      if (frame.id !== 'layout') return
      if (frame.ok) resolve(frame.result)
      else reject(new Error(`${name} ${method}: ${frame.error}`))
      socket.close()
    }
    socket.onclose = () => {
      clearTimeout(timer)
      reject(new Error(name + ' closed during ' + method))
    }
  })
}

const get = (host: Host) => rpc<{ workspaceLayout: WorkspaceLayout; follow: boolean }>(host, 'workspaceLayout.get')
const put = (host: Host, workspaceLayout: WorkspaceLayout) => rpc(host, 'workspaceLayout.set', { workspaceLayout })
async function agree(expected: WorkspaceLayout) {
  await until('all three records to agree', async () =>
    (await Promise.all(hosts.map(get))).every(answer => isDeepStrictEqual(answer.workspaceLayout, expected)))
}

async function pair() {
  const mint = (name: string, caps: string[]) => rpc<{ token: string; key: { id: string } }>('box', 'remote.keys.create', { name, audience: 'client', caps })
  const giver = await mint('giver', ['read', 'operate', 'approve', 'admin'])
  await rpc('box', 'devices.setGiver', { keyId: giver.key.id, name: 'giver' })
  await rpc('giver', 'remote.environments.add', { url: origin, key: giver.token, name: 'box' })
  await until('giver claim', async () => !!(await rpc<{ giver?: { identity?: unknown } }>('box', 'devices.giver')).giver?.identity)
  const pc = await mint('pc', ['read'])
  const identity = (name: Host) => rpc<{ envId: string; identity: { signPublic: string } }>(name, 'devices.proof', { op: 'identity' })
  const { envId, identity: device } = await identity('pc')
  const owner = await identity('giver')
  const box = await rpc<{ environmentId: string }>('box', 'remote.status')
  await rpc('giver', 'devices.proof', { op: 'give', args: { envId, keyId: pc.key.id, identity: device, generation: 1, name: 'pc' } })
  await rpc('pc', 'devices.proof', { op: 'pin', args: {
    giver: { signPublic: owner.identity.signPublic, name: 'giver', envId: owner.envId },
    box: { envId: box.environmentId, origin }, boxKey: pc.token, generation: 1, name: 'box'
  } })
  return { envId, boxId: box.environmentId }
}

// Open a real window socket through the PC's proved peer link. Keep it open
// across a write, then use another response on that socket as a barrier.
async function excluded(boxId: string, role: string, change: WorkspaceLayout) {
  await until(role + ' manifest', async () =>
    (await rpc<{ state?: { kind?: string } }>('pc', 'devices.proof', { op: 'state' })).state?.kind === role)
  const { ticket } = await rpc<{ ticket: string }>('pc', 'remote.environments.ticket', { id: boxId, url: origin })
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?ticket=${encodeURIComponent(ticket)}`)
  let pushes = 0
  socket.addEventListener('message', event => {
    if (JSON.parse(String(event.data)).push === 'workspaceLayout') pushes++
  })
  async function refused(method: string, params: unknown = {}) {
    const id = crypto.randomUUID()
    const reply = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no answer to ' + method)), 5000)
      socket.onmessage = event => {
        const frame = JSON.parse(String(event.data))
        if (frame.id !== id) return
        clearTimeout(timer)
        if (frame.ok || frame.result || !/forbidden|refused/.test(frame.error)) reject(new Error(role + ' expected refusal of ' + method))
        else resolve()
      }
    })
    socket.send(JSON.stringify({ id, method, params }))
    await reply
  }
  try {
    await until(role + ' window connected', async () => socket.readyState === WebSocket.OPEN)
    await refused('workspaceLayout.get')
    await refused('workspaceLayout.set', { workspaceLayout: { order: { at: 999, value: [] } } })
    await assert.rejects(get('pc'), /forbidden/)
    await assert.rejects(put('pc', change), /forbidden/)
    await put('box', change)
    await refused('workspaceLayout.get')
    assert.equal(pushes, 0)
    const db = new Database(join(root, 'pc', 'scratch.db'), { readonly: true })
    try {
      for (const key of ['workspaceLayout', 'workspaceLayout.own'])
        assert.equal(db.query('SELECT value FROM settings WHERE key = ?').get(key), null)
    } finally {
      db.close()
    }
    console.log('PASS', role, 'PC refused on box and locally, no push and no stored copy')
  } finally {
    socket.close()
  }
}

try {
  let keys = ['job:example', 'code:wl_example']
  if (process.argv[2]) {
    const { tabsFromDump } = await import('./one-docket-tabs')
    const dump = await Bun.file(process.argv[2]).json()
    keys = tabsFromDump(dump).map(tab => tab.key)
    console.log(Object.keys(dump.computers).length, 'computer entries,', keys.length, 'tab keys')
  }
  const job = keys.find(k => k.startsWith('job:'))!
  const code = keys.find(k => k.startsWith('code:'))!
  assert(job && code)
  await Promise.all(hosts.map(launch))
  const { envId, boxId } = await pair()
  const setKind = (kind: object) => rpc('giver', 'devices.setKind', { envId, kind })
  const first = { order: { at: 10, value: keys }, workspaces: { [job]: { favorites: { mail: { at: 11, value: true } } } } }
  await excluded(boxId, 'given', { order: { at: 5, value: [job] } })
  await setKind({ kind: 'own' })
  await until('own PC may edit', async () => get('pc').then(answer => !answer.follow, () => false))
  await put('giver', first)
  await agree(first)
  console.log('PASS order and star reach the second desktop')
  const wire = 'code:env_proof:workspace'
  const linked = 'code:wl_proof'
  await put('pc', { order: { at: 12, value: [wire, job] }, workspaces: { [wire]: { hidden: { at: 13, value: true } } } })
  await until('wire choice on giver', async () => !!(await get('giver')).workspaceLayout.workspaces?.[wire])
  const { snapshot } = await import('../src/renderer/src/oneDocket/features/layout/snapshot')
  const record = (await get('giver')).workspaceLayout
  for (const current of [linked, wire, 'code:wl_again'] as const) {
    const { view } = snapshot(record, current === wire ? new Map() : new Map([[wire, current]]), false)
    assert.equal(view.order[0], current)
    assert(view.hidden.has(current))
  }
  console.log('PASS wire key follows live link, unlink and relink')
  await stop('box')
  const reversed = { at: 3_600_021, value: [...keys].reverse() }
  const hidden = { at: 22, value: true }
  const mail = { at: 23, value: false }
  const files = { at: 24, value: true }
  await put('giver', { order: reversed, workspaces: { [job]: { favorites: { mail } } } })
  await put('pc', { order: { at: 20, value: [job] }, workspaces: { [code]: { hidden }, [job]: { favorites: { files } } } })
  assert.deepEqual((await get('giver')).workspaceLayout.order, reversed)
  assert.deepEqual((await get('pc')).workspaceLayout.workspaces?.[code].hidden, hidden)
  console.log('PASS both desktops retain independent changes with the box stopped')
  const beforeRestart = (await get('pc')).workspaceLayout
  await stop('pc')
  await launch('pc')
  assert.deepEqual(await get('pc'), { workspaceLayout: beforeRestart, follow: true })
  await assert.rejects(put('pc', first), /forbidden/)
  console.log('PASS a box-down restart shows the last order, stars and hidden tabs read-only')
  await launch('box')
  await until('fresh own confirmation', async () => get('pc').then(answer => !answer.follow, () => false))
  console.log('PASS confirmed ownership restores editing after restart')
  const expected = { order: reversed, workspaces: { [job]: { favorites: { mail, files } }, [code]: { hidden }, [wire]: { hidden: { at: 13, value: true } } } }
  await agree(expected)
  console.log('PASS reconnect keeps the order an hour ahead, unstar, independent star and hidden tab')
  await stop('pc')
  await setKind({ kind: 'managed', by: 'Example', sector: 'example' })
  await stop('box')
  await launch('pc')
  // Until the box answers, the PC still has its recent own confirmation.
  assert.deepEqual(await get('pc'), { workspaceLayout: expected, follow: true })
  await assert.rejects(put('pc', first), /forbidden/)
  console.log('PASS cached access stays read-only until the box reports the demotion')
  await launch('box')
  const shown = { hidden: { at: 25, value: false } }
  await excluded(boxId, 'managed', { workspaces: { [code]: shown } })
  await until('owner still sees the change', async () =>
    isDeepStrictEqual((await get('giver')).workspaceLayout, { ...expected, workspaces: { ...expected.workspaces, [code]: shown } }))
} catch (error) {
  for (const host of hosts) {
    const err = join(root, host + '.err')
    if (existsSync(err)) console.error(host, readFileSync(err, 'utf8').slice(-1000))
  }
  throw error
} finally {
  await Promise.all(hosts.map(stop))
  rmSync(root, { recursive: true, force: true })
}
