// Standalone. Run on the stopped scratch profile only. No path or URL arguments.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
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

export function checkProfile(db, info, installed) {
  identity(info)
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

if (process.argv[1] === import.meta.filename) {
  const action = process.argv[2]
  const dir = homedir() + '/Library/Application Support/temp-code-od-proof'
  const file = dir + '/docket.db'
  if (process.platform !== 'darwin' || !['scrub', 'preflight', 'install', 'check'].includes(action))
    throw Error('Use scrub, preflight, install or check on the scratch Mac')
  for (const path of [file, file + '-shm', file + '-wal', file + '-journal']) {
    if (path !== file && !existsSync(path)) continue
    if (realpathSync(path) !== path || statSync(path).nlink !== 1)
      throw Error('Expected a private profile copy')
  }
  let info
  try {
    info = JSON.parse(readFileSync(0, 'utf8'))
  } catch {
    throw Error('Missing copy response')
  }
  const db = new DatabaseSync(file, { readOnly: action === 'check' || action === 'preflight' })
  try {
    if (action === 'scrub' || action === 'install') prepare(db, info, action === 'install')
    else checkProfile(db, info, action === 'check')
  } finally {
    db.close()
  }
  if (action === 'check') {
    const hello = await fetch(origin + '/api/hello', {
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    })
    if (!hello.ok || (await hello.json()).environmentId !== info.environmentId)
      throw Error('Tunnel does not reach the copy')
  }
  console.log('Proof profile ' + action + ' passed')
}
