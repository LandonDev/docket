import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { basename, dirname } from 'node:path'
import { read } from './data.mjs'

// A copy's owner key (src/main/ownerKey.ts): the app's local socket takes no caller for the owner by its port
// alone, so each instance of a run is launched with a key of its own and this kit's sockets say it. The key
// exists only on a copy: an app on his own data takes none. One per instance, made at its launch, kept beside
// its data for the run's later commands (drive, away, batch), readable by the run's owner alone.
export const ownerKeyFile = (dir) => dir + '/owner.key'
export function mintOwnerKey(dir) {
  const key = randomBytes(24).toString('hex')
  writeFileSync(ownerKeyFile(dir), key + '\n', { mode: 0o600 })
  return key
}
const ownerKey = (dir) => readFileSync(ownerKeyFile(dir), 'utf8').trim()

// All calls here run inside the namespace. Never pass setup material on argv.
export function client(dir) {
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const { port } = read(dir + '/data/server.json')
      const socket = new WebSocket('ws://127.0.0.1:' + port + '/')
      const owner = '#owner ' + ownerKey(dir)
      const timeout = setTimeout(() => finish(Error(method + ' timed out')), 30000)
      function finish(error, value) {
        clearTimeout(timeout)
        socket.close()
        if (error) reject(error)
        else resolve(value)
      }
      socket.onopen = () => {
        socket.send(owner)
        socket.send(JSON.stringify({ method, params, id: 'proof' }))
      }
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data)
        if (msg.id !== 'proof') return
        if (msg.ok) finish(null, msg.result)
        else finish(Error(method + ': ' + msg.error))
      }
      socket.onerror = () => finish(Error('Socket failed for ' + method))
    })
}

export async function until(label, check) {
  const end = Date.now() + 45000
  while (Date.now() < end) {
    const result = await check()
    if (result) return result
    await sleep(350)
  }
  throw Error(label + ' timed out')
}

export function vault(dir) {
  mkdirSync(dir + '/work', { recursive: true })
  mkdirSync(dir + '/aliax/secrets', { recursive: true })
  writeFileSync(dir + '/aliax/vault.key', randomBytes(32).toString('hex') + '\n', {
    flag: 'wx',
    mode: 0o600
  })
  writeFileSync(dir + '/aliax/profiles.json', '{}', { flag: 'wx' })
}

export function jobFolder(path) {
  if (dirname(path) !== '/srv/agents/work/Work' || ['.', '..'].includes(basename(path)))
    throw Error('Job outside the scratch Work mount')
  return basename(path)
}

export function verifyPeer({ binding, saved, id, jobs, work }) {
  if (
    binding?.computerKind !== 'own' ||
    binding.state !== 'active' ||
    saved.length !== 1 ||
    saved[0].id !== id ||
    jobs !== 0 ||
    work !== true
  )
    throw Error('Expected one own link, Work on, zero jobs')
}

export async function join(dir, port, launch) {
  const box = client(dir)
  const origin = 'http://127.0.0.1:' + port
  const id = (await box('remote.status')).environmentId
  if (id !== read(dir + '/data/environment.json').id) throw Error('Wrong copy')
  const own = client(dir + '/own')
  const giver = client(dir + '/giver')
  let closeGiver
  for (const name of ['giver', 'own']) {
    const base = dir + '/' + name
    for (const folder of ['data', 'home']) mkdirSync(base + '/' + folder, { recursive: true })
    vault(base)
    const close = launch(base, name)
    if (name === 'giver') closeGiver = close
    await until(name + ' boot', () => existsSync(base + '/data/server.json'))
  }
  const envId = (await own('remote.status')).environmentId
  await own('host.name.set', { name: 'Proof peer' })
  await giver('host.name.set', { name: 'Setup giver' })
  const label = 'Setup giver'
  const key = await box('remote.keys.create', {
    name: label,
    audience: 'client',
    caps: ['read', 'operate', 'approve', 'admin']
  })
  await box('devices.setGiver', { keyId: key.key.id, name: label })
  await giver('remote.environments.add', { url: origin, key: key.token, name: 'Copy' })
  await until(
    'Giver registration',
    async () => (await box('devices.giver')).giver?.identity?.signPublic
  )
  await until('Giver link', async () => (await giver('devices.computers')).box)
  const { link, pairingId } = await giver('devices.setup.make', {
    name: 'Proof peer',
    items: { accounts: false, lifeos: false, reader: false, folders: false },
    workspaces: [],
    kind: { kind: 'own' }
  })
  if (!link.startsWith(origin + '/setup#v1.')) throw Error('Setup link points outside the copy')
  await own('devices.setup.peek', { link })
  await own('devices.setup.start', { link })
  const words = await until(
    'Peer confirmation',
    async () => (await own('devices.setup.state'))?.words
  )
  const offer = await until('Giver confirmation', async () =>
    (await giver('devices.setup.links')).links.find(
      (l) => l.pairingId === pairingId && l.state === 'asking'
    )
  )
  if (words.length !== 3 || JSON.stringify(words) !== JSON.stringify(offer.words))
    throw Error('Setup words differ')
  const allowed = await giver('devices.setup.allow', { pairingId })
  if (!allowed.ok || allowed.envId !== envId) throw Error('Unexpected peer')
  await until('Active binding', async () =>
    (await box('devices.list')).bindings.some(
      (b) => b.envId === envId && b.computerKind === 'own' && b.state === 'active'
    )
  )
  await own('devices.setup.run', { op: 'leave', left: true })
  await own('work.set', { enabled: true })
  await until('Peer registration', async () =>
    (await box('hosts.facts')).hosts.some(
      (h) => h.environmentId === envId && h.link === 'up' && h.kind === 'own'
    )
  )
  const binding = (await box('devices.list')).bindings.find((b) => b.envId === envId)
  const saved = await own('remote.environments.list')
  const jobs = (await own('workspace.list')).filter((w) => w.kind === 'work').length
  const work = (await own('work.get')).enabled
  verifyPeer({ binding, saved, id, jobs, work })
  await giver('remote.environments.remove', { id })
  await box('remote.keys.revoke', { id: key.key.id })
  closeGiver()
  await until('Only the own peer online', async () => {
    const online = (await box('hosts.facts')).hosts.filter((h) => !h.own && h.link === 'up')
    return online.length === 1 && online[0].environmentId === envId && online[0].kind === 'own'
  })
  console.log('Verified peer', binding.computerKind, binding.state, { work, jobs })
  return { envId, kind: binding.computerKind, state: binding.state, work, jobs }
}
