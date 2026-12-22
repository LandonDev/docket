/** bun --preload ./scripts/lib/electron-stub.ts scripts/e2e-work-home.ts [copy/catalog.json]
 * Two scratch servers with real sockets. The optional dump is read only by the parent. */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { WorkspaceMeta } from '../src/shared/domain'
import type { HomeList } from '../src/shared/contract-work-home'
import { claimPass, jobsOn } from '../src/main/server/work/home/rule'
import { rpcAt } from './lib/pcRig'
import { ownerEnv, ownerKey } from './lib/ownerKey'

function scan(path: string) {
  const { computers } = JSON.parse(readFileSync(path, 'utf8')) as {
    computers: Record<string, { 'workspace.list': WorkspaceMeta[]; 'hosts.facts'?: { hosts: unknown[] } }>
  }
  const jobs = Object.entries(computers).flatMap(([id, data]) => jobsOn(id, data['workspace.list'], () => undefined))
  const hosts = computers.box['hosts.facts']!.hosts
  assert.equal(hosts.length, 6)
  const before = JSON.stringify(jobs)
  const { seeds, copies } = claimPass('box', 'Box', [], jobs)
  assert.equal(jobs.length, 6)
  assert.equal(seeds.length, 6)
  assert(seeds.every(row => row.home === 'box'))
  assert.equal(copies.length, 0)
  assert.equal(JSON.stringify(jobs), before)
  console.log('Copy:', hosts.length, 'computers in host facts, workspace lists from', Object.keys(computers).join(', '))
  console.log(jobs.length, 'jobs,', seeds.length, 'homes on the box,', copies.length, 'second copies in those lists')
  const purdue = jobs.find(job => job.sector === 'purdue')!
  const second = Object.freeze({ ...purdue, computer: 'other' })
  assert.deepEqual(claimPass('box', 'Box', seeds, [...jobs, second]).copies, [{ ...second, home: 'box' }])
  console.log('Added one in-memory copy to the scan. Reported once, unchanged.')
  return computers
}

type Host = { port: number; remote: number }
async function serve() {
  const dir = process.env.TEMP_CODE_USER_DATA!
  const { configure } = await import('aliax-core')
  configure({
    dataDir: join(dir, 'aliax'), fetch: async () => { throw new Error('No account access in this proof') },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' }, appName: 'work-home-test'
  })
  const { startServer } = await import('../src/main/server/index')
  if (process.env.PROOF_JOBS) {
    const { openDb, Store } = await import('../src/main/server/db')
    const db = openDb(join(dir, 'app.db'))
    try {
      const store = new Store(db)
      const rows: WorkspaceMeta[] = JSON.parse(process.env.PROOF_JOBS)
      for (const [i, row] of rows.entries()) {
        const path = join(dir, 'jobs', 'Work', String(i))
        mkdirSync(path, { recursive: true })
        store.insertWorkspace({ ...row, path, git: false })
      }
    } finally {
      db.close()
    }
  }
  const server = await startServer(join(dir, 'app.db'), { claimShim: false, remotePort: 0, appPath: dir, dataDir: dir, ownerKey: ownerKey() })
  server.store.setSetting('workspace.root', join(dir, 'jobs'))
  const stop = async () => {
    await server.close()
    process.exit(0)
  }
  process.once('SIGTERM', stop)
  process.stdin.once('end', stop).resume()
  console.log('READY ' + JSON.stringify({ port: server.port, remote: server.remote!.port }))
}

async function pair(copy?: ReturnType<typeof scan>) {
  const root = mkdtempSync(join(tmpdir(), 'work-home-'))
  const children: ChildProcess[] = []
  let registered!: () => void
  const ready = new Promise<void>(resolve => { registered = resolve })
  const deadline = AbortSignal.timeout(45_000)
  const timedOut = new Promise<never>((_, reject) => {
    deadline.addEventListener('abort', () => reject(new Error('Scratch computers did not link in time')))
  })
  const start = (platform: string) => new Promise<Host>((resolve, reject) => {
    const dir = join(root, platform)
    mkdirSync(dir)
    // Carry only job metadata. Every path, key and account stays out of both scratch profiles.
    const rows = copy?.[platform === 'linux' ? 'box' : 'macbook14']['workspace.list']
      .filter(w => w.kind === 'work')
      .map(({ id, name, kind, sector, createdAt, home }) => ({ id, name, kind, sector, createdAt, home }))
    const child = spawn(process.execPath, ['--preload', './scripts/lib/electron-stub.ts', import.meta.path, '--serve'], {
      env: {
        PROOF_JOBS: JSON.stringify(rows),
        ...ownerEnv(),
        PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: dir, NODE_ENV: 'test', TEMP_CODE_HEADLESS: '1',
        TEMP_CODE_BUILD_PLATFORM: platform, TEMP_CODE_USER_DATA: dir, TEMP_CODE_ALIAX_DATA_DIR: join(dir, 'aliax'), WINVM_DIR: join(dir, 'winvm'),
        TEMP_CODE_NO_PROVIDER_CLI: '1', TEMP_CODE_WARM_HARNESS: '0', TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:9'
      }
    })
    children.push(child)
    child.stderr.pipe(process.stderr, { end: false })
    child.once('error', reject)
    child.once('exit', code => reject(new Error(`${platform} exited before startup (${code})`)))
    createInterface({ input: child.stdout }).on('line', line => {
      if (line.startsWith('READY ')) resolve(JSON.parse(line.slice(6)))
      if (platform === 'linux' && line.includes(' registered (offers ')) registered()
    })
  })
  try {
    const [box, mac] = await Promise.race([Promise.all([start('linux'), start('darwin')]), timedOut])
    const create = (host: Host, sector: string) => rpcAt<WorkspaceMeta>(host.port, 'workspace.create', { kind: 'work', sector })
    const list = (host: Host) => rpcAt<HomeList>(host.port, 'work.home.list')
    await rpcAt(box.port, 'host.name.set', { name: 'Proof Box' })
    await rpcAt(mac.port, 'host.name.set', { name: 'Proof Mac' })
    for (const host of [box, mac]) await rpcAt(host.port, 'work.set', { enabled: true })
    if (!copy) await create(box, 'purdue')
    await assert.rejects(create(mac, 'purdue'), /offline/)
    const key = await rpcAt(box.port, 'remote.keys.create', { name: 'Proof Mac', audience: 'client', caps: ['admin', 'approve', 'operate', 'read'] })
    await rpcAt(box.port, 'devices.setGiver', { keyId: key.key.id, name: 'Proof Mac' })
    await rpcAt(mac.port, 'remote.environments.add', { url: `http://127.0.0.1:${box.remote}`, name: 'Proof Box', key: key.token })
    await Promise.race([ready, timedOut])
    await assert.rejects(create(mac, 'purdue'), /already lives on Proof Box/)
    assert.equal((await rpcAt<WorkspaceMeta[]>(mac.port, 'workspace.list')).filter(w => w.kind === 'work').length, 0)
    console.log('Purdue refused offline and then by name on Proof Box. No Work row on the Mac.')
    if (copy) {
      const map = await list(box)
      const { environmentId } = await rpcAt(box.port, 'remote.status')
      assert.equal(map.homes.length, 6)
      assert(map.homes.every(row => row.home === environmentId))
      assert.deepEqual(await list(mac), map)
      console.log('With copied Work rows, both servers read six homes on the box.')
      return
    }
    const blocked = join(root, 'darwin', 'jobs', 'Work')
    mkdirSync(join(root, 'darwin', 'jobs'), { recursive: true })
    writeFileSync(blocked, 'block mkdir')
    await assert.rejects(create(mac, 'ref'), /ENOTDIR|not a directory/)
    assert.equal((await list(box)).homes.length, 1)
    rmSync(blocked)
    console.log('A failed folder create on the Mac returned its claim to the box.')
    const job = await create(mac, 'ref')
    assert.equal(job.sector, 'ref')
    assert(!job.linkId)
    const { environmentId } = await rpcAt(mac.port, 'remote.status')
    const map = await list(box)
    assert.equal(map.homes.length, 2)
    assert.equal(map.homes.find(row => row.sector === 'ref')?.home, environmentId)
    assert.deepEqual(await list(mac), map)
    await assert.rejects(create(box, 'ref'), /already lives on Proof Mac/)
    console.log('Both lists agree. The new job belongs to Proof Mac. Proof Box refused the reverse duplicate.')
    const release = () => rpcAt(box.port, 'work.home.release', { sector: 'ref', home: environmentId })
    assert.equal(map.homes.find(row => row.sector === 'ref')?.status, undefined)
    await assert.rejects(release(), /still lives on Proof Mac/)
    await rpcAt(mac.port, 'workspace.delete', { workspaceId: job.id })
    assert.equal((await list(box)).homes.find(row => row.sector === 'ref')?.status, 'missing')
    assert.deepEqual(await release(), { released: true })
    assert.equal((await list(mac)).homes.length, 1)
    await create(box, 'ref')
    console.log('Proof Mac blocked release while it held the job. After deletion the box saw missing, released and reclaimed it.')
  } finally {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode) return
      const exit = once(child, 'exit')
      child.kill('SIGTERM')
      const force = setTimeout(() => child.kill('SIGKILL'), 5000)
      await exit
      clearTimeout(force)
    }))
    rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--serve') await serve()
else {
  if (process.argv[2]) await pair(scan(process.argv[2]))
  await pair()
}
