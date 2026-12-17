// The launch script calls these helpers on the scratch profile only.
import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'
import { lstatSync, realpathSync } from 'node:fs'
import { read, save, remapLinks, settle, verifyQuiet } from './data.mjs'
import { mappedObject, redirectPaths, verifyLists } from './mac-paths.mjs'
import { DatabaseSync } from 'node:sqlite'

const origin = 'http://127.0.0.1:18643'
const routes = [{ url: 'ws://127.0.0.1:18643/ws', kind: 'loopback' }]
const prefix = 'remote.environments.'
const origins = "key IN ('remote.learnedOrigin','remote.publicOrigin')"
const saved = "key LIKE 'remote.environments.%'"
const mirror =
  'SELECT environment_id, environment FROM launch_mirror_hosts WHERE environment IS NOT NULL'
const digest = (key) => createHash('sha256').update(key).digest('hex')
function identity({ liveId, environmentId }) {
  if (!liveId || !environmentId || liveId === environmentId)
    throw Error('Missing or unsafe copy identity')
}

function route(row) {
  if (JSON.stringify(row.routes) !== JSON.stringify(routes))
    throw Error('Route outside proof tunnel')
}

// Both aliases in src/shared/publicHosts.ts reach the same public tunnel.
// Also keep any site-specific tunnel host before removing its saved row.
const publicHosts = ['tempcode.landonhale.com', 'docket.landonhale.com']

function captureHosts(db, info, run) {
  const hosts = new Set(run.hosts ?? [])
  const remember = (raw) => {
    if (!raw) return
    const host = new URL(raw).hostname.toLowerCase()
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) hosts.add(host)
  }
  for (const { value } of db
    .prepare('SELECT value FROM settings WHERE key=?')
    .all(prefix + info.liveId)) {
    for (const route of JSON.parse(value).routes ?? []) remember(route.url)
  }
  for (const { value } of db.prepare('SELECT value FROM settings WHERE ' + origins).all())
    remember(value)
  run.hosts = [...hosts]
}

function rejectLive(value, info, hosts) {
  const text = String(value).toLowerCase()
  for (const token of [info.liveId, ...publicHosts, ...hosts])
    if (text.includes(token.toLowerCase())) throw Error('Live box reference in proof data')
}

function snapshot(dir, info, action, hosts) {
  const file = dir + '/launch-snapshot.json'
  const stat = lstat(file)
  if (!stat) return
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Unexpected launch snapshot path')
  let value = read(file)
  if (action === 'scrub' || action === 'install') {
    if (action === 'scrub')
      value = mappedObject(
        dir,
        JSON.parse(JSON.stringify(value).replaceAll(info.liveId, info.environmentId))
      )
    if (value.mirror) {
      value.mirror.environments = value.mirror.environments.map(({ id, name, platform, via }) => {
        if (id !== info.environmentId && via !== info.environmentId)
          throw Error('Unknown snapshot host')
        return {
          id,
          name,
          platform,
          via,
          routes,
          keyId: action === 'install' ? info.keyId : undefined
        }
      })
    }
    save(file, value)
  }
  rejectLive(JSON.stringify(value), info, hosts)
  for (const e of value.mirror?.environments ?? []) {
    if (e.id !== info.environmentId && e.via !== info.environmentId)
      throw Error('Unexpected snapshot host')
    route(e)
  }
}

export function checkProfile(db, info, installed, hosts = []) {
  identity(info)
  for (const { value } of db.prepare('SELECT value FROM settings').iterate()) {
    // Settings can contain nested JSON, including escaped macOS paths.
    const text = String(value)
      .replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\+\//g, '/')
    rejectLive(text, info, hosts)
    if (/\/Users\/|~\//i.test(text) || text.includes(userInfo().homedir + '/'))
      throw Error('Home path in Mac settings')
  }
  const { environmentId: id, keyId } = info
  if (
    db
      .prepare(
        'SELECT 1 FROM settings WHERE ' + origins + " OR key IN ('devices.given','devices.wipe')"
      )
      .get()
  )
    throw Error('Unexpected origin or device binding')
  const rows = db.prepare('SELECT key,value FROM settings WHERE ' + saved).all()
  if (rows.length !== (installed ? 1 : 0)) throw Error('Unexpected saved host count')
  for (const row of rows) {
    const value = JSON.parse(row.value)
    if (
      row.key !== prefix + id ||
      value.sealed ||
      !keyId ||
      !value.key?.startsWith('tc_' + keyId + '.') ||
      digest(value.key) !== info.digest
    )
      throw Error('Expected the freshly issued copy key')
    route(value)
  }
  for (const row of db.prepare(mirror).all()) {
    const far = JSON.parse(row.environment)
    if (
      far.id !== row.environment_id ||
      far.via !== id ||
      far.keyId !== (installed ? keyId : undefined)
    )
      throw Error('Unexpected mirror host')
    route(far)
  }
}

export function prepare(db, info, install) {
  identity(info)
  const { liveId, environmentId: id, token, keyId, caps } = info
  db.exec('BEGIN IMMEDIATE')
  try {
    if (install) {
      checkProfile(db, info, false)
      db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run(
        prefix + id,
        JSON.stringify({
          name: 'Box copy',
          platform: 'linux',
          keyName: 'Proof Mac',
          addedAt: Date.now(),
          routes,
          caps,
          key: token
        })
      )
    } else {
      db.exec('DELETE FROM settings WHERE ' + saved + ' OR ' + origins)
      for (const table of ['launch_mirror_hosts', 'launch_mirror_sessions'])
        db.prepare('UPDATE ' + table + ' SET environment_id=? WHERE environment_id=?').run(
          id,
          liveId
        )
    }
    for (const row of db.prepare(mirror).all()) {
      const far = JSON.parse(row.environment)
      if (far.via !== liveId && far.via !== id) throw Error('Unrecognized mirror relay')
      const next = {
        id: far.id,
        name: far.name,
        platform: far.platform,
        routes,
        via: id,
        keyId: install ? keyId : undefined
      }
      db.prepare('UPDATE launch_mirror_hosts SET environment=? WHERE environment_id=?').run(
        JSON.stringify(next),
        row.environment_id
      )
    }
    checkProfile(db, info, install)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

const lstat = (path) => lstatSync(path, { throwIfNoEntry: false })

export function privateDatabase(dir, writing) {
  if (realpathSync(dir) !== dir) throw Error('Unexpected scratch path')
  if (writing && lstat(dir + '/SingletonLock'))
    throw Error('Scratch profile has a single-instance lock')
  for (const name of ['docket.db', 'docket-cold.db']) {
    const file = dir + '/' + name
    for (const path of [file, file + '-shm', file + '-wal', file + '-journal']) {
      const stat = lstat(path)
      if (!stat && path !== dir + '/docket.db') continue
      if (!stat?.isFile() || stat.nlink !== 1) throw Error('Expected private database files')
      if (writing && (path.endsWith('-wal') || path.endsWith('-journal')))
        throw Error('Scratch database has a WAL or journal')
    }
  }
}

export function checkIdentity(dir, run, info) {
  const file = dir + '/environment.json'
  if (!lstat(file)?.isFile() || lstat(file).nlink !== 1) throw Error('Unsafe identity file')
  const { id } = read(file)
  if (
    !/^env_[A-Za-z0-9_-]{22}$/.test(id) ||
    id !== run.macId ||
    !run.sourceId ||
    id === run.sourceId ||
    id === info.liveId ||
    id === info.environmentId
  )
    throw Error('Expected a fresh Mac identity')
}

// Both writers refuse locks before opening SQLite. Read checks can also run
// after launch, against the app's own WAL. Never close or delete that WAL.
export function profileStep(action, dir, run, info) {
  identity(info)
  const writing = action === 'scrub' || action === 'install'
  privateDatabase(dir, writing)
  checkIdentity(dir, run, info)
  const db = new DatabaseSync(dir + '/docket.db', { readOnly: !writing })
  try {
    if (writing) db.exec('PRAGMA journal_mode=DELETE')
    if (action === 'scrub') {
      captureHosts(db, info, run)
      settle(db, run.sourceId, run.macId)
      db.prepare('UPDATE settings SET value=replace(value,?,?) WHERE instr(value,?)>0').run(
        info.liveId,
        info.environmentId,
        info.liveId
      )
      remapLinks(db, info.liveId, info.environmentId)
      redirectPaths(db, dir)
      prepare(db, info, false)
    }
    verifyLists(dir, {
      workspaces: db.prepare('SELECT path FROM workspaces').all(),
      projects: db.prepare('SELECT cwd FROM projects').all()
    })
    const pending = verifyQuiet(db)
    if (action === 'install') prepare(db, info, true)
    checkProfile(db, info, action === 'install' || action === 'check', run.hosts)
    snapshot(dir, info, action, run.hosts ?? [])
    return pending
  } finally {
    db.close()
  }
}

export async function checkTunnel(info) {
  identity(info)
  const hello = await fetch(origin + '/api/hello', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  })
  if (!hello.ok || (await hello.json()).environmentId !== info.environmentId)
    throw Error('Tunnel does not reach the copy')
}
