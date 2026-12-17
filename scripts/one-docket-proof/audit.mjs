import { existsSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { root, read, rpc, save } from './data.mjs'

export function checkWindows(base) {
  for (const item of readdirSync(base, { withFileTypes: true })) {
    if (
      item.name.startsWith('window-') &&
      (item.isDirectory() || item.isSymbolicLink()) &&
      !existsSync(base + '/' + item.name + '/revoked.json')
    )
      throw Error(
        'Unfinished ' + item.name + '. Run proof audit and proof stop ' + item.name + ' first.'
      )
  }
}

const shellQuote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"

export function inspect(db, started, now = Date.now()) {
  if (started !== undefined && (!Number.isSafeInteger(started) || started <= 0))
    throw Error('Invalid start')
  const keys = db
    .prepare(
      "SELECT id, name, created_at AS createdAt FROM remote_keys WHERE revoked_at IS NULL AND name GLOB 'od-*'"
    )
    .all()
  const proofKeys = keys.map(({ id, name, createdAt }) => ({
    id,
    name,
    createdAt,
    revoke:
      shellQuote(import.meta.dirname + '/proof') + ' revoke ' + createdAt + ' ' + shellQuote(id)
  }))
  const report = { proofKeys, count: keys.length }
  if (started !== undefined) {
    report.started = started
    report.liveKeys = db
      .prepare('SELECT count(*) n FROM remote_keys WHERE created_at >= ? AND revoked_at IS NULL')
      .get(started).n
    report.livePairings = db
      .prepare(
        'SELECT count(*) n FROM remote_pairings WHERE created_at >= ? AND consumed_at IS NULL AND expires_at > ?'
      )
      .get(started, now).n
  }
  return report
}

function audit(started) {
  const db = new DatabaseSync('/srv/agents/temp-code-data/docket.db', { readOnly: true })
  try {
    db.exec('BEGIN')
    return inspect(db, started)
  } finally {
    db.close()
  }
}

export function checkRun(dir, run) {
  if (!Number.isSafeInteger(run.started)) throw Error('Missing run start')
  const report = audit(run.started)
  save(dir + '/audit.json', report)
  if (report.liveKeys || report.livePairings)
    throw Error(
      'Live credentials created since launch remain. Inspect audit.json. Do not revoke unrelated credentials.'
    )
}

if (process.argv[1] === import.meta.filename) {
  const [action, arg, id] = process.argv.slice(2)
  if (action === 'revoke') {
    const key = audit().proofKeys.find((k) => k.id === id && String(k.createdAt) === arg)
    if (!key) throw Error('No matching active proof key')
    rpc('remote.keys.revoke', { id })
    if (audit().proofKeys.some((k) => k.id === id)) throw Error('Key still active')
  } else {
    if (arg && !/^(box-copy|window-[1-9]\d{3,4})$/.test(arg))
      throw Error('Expected run directory name')
    const report = audit(arg ? read(root + '/' + arg + '/run.json').started : undefined)
    console.log(JSON.stringify(report, null, 2))
    if (report.count || report.liveKeys || report.livePairings) process.exitCode = 1
  }
}
