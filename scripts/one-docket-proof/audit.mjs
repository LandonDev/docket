import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { root, read, rpc, runMode, save } from './data.mjs'
import { isHeld } from './line.mjs'

// A window's folder with no revoked.json. Its runner holds <name>.lock while it lives.
export function unfinished(base) {
  return readdirSync(base, { withFileTypes: true })
    .filter(
      (item) =>
        /^window-[1-9]\d{3,4}$/.test(item.name) &&
        (item.isDirectory() || item.isSymbolicLink()) &&
        !existsSync(base + '/' + item.name + '/revoked.json')
    )
    .map((item) => ({ name: item.name, live: isHeld(base + '/' + item.name + '.lock') }))
}

// Other windows may be open. A dead run that still owes its revocation blocks every new one.
export function checkWindows(base) {
  for (const { name, live } of unfinished(base))
    if (!live)
      throw Error('Unfinished ' + name + '. Run proof sweep, then proof audit ' + name + '.')
}

const shellQuote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"

// A run owns the key its pairing made and any key under its own client name,
// whatever that key holds. No other run's key counts for it or against it.
export function inspect(db, run, now = Date.now()) {
  const started = run?.started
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
    if (typeof run.client !== 'string' || !run.client.startsWith('od-'))
      throw Error('Invalid run client')
    const made = run.pairing ? 'pairing:' + run.pairing : null
    const own = db
      .prepare(
        `SELECT caps, audience, revoked_at AS revokedAt FROM remote_keys
          WHERE created_at >= ? AND (name = ? OR created_by = ?)`
      )
      .all(started, run.client, made)
    report.started = started
    report.keys = own.map((row) => ({
      caps: row.caps,
      audience: row.audience,
      revoked: row.revokedAt !== null
    }))
    report.liveKeys = own.filter((row) => row.revokedAt === null).length
    // The gate reads a key's row, so a row that holds read alone could ask for no write.
    report.wideKeys = own.filter((row) => row.caps !== 'read' || row.audience !== 'client').length
    report.livePairings = db
      .prepare(
        `SELECT count(*) n FROM remote_pairings WHERE created_at >= ? AND consumed_at IS NULL AND expires_at > ?
          AND (name = ? OR id = ?)`
      )
      .get(started, now, run.client, run.pairing ?? null).n
    report.otherKeys = keys.length - report.liveKeys
  }
  return report
}

export function audit(run) {
  if (run?.mode === 'copy' || run?.mode === 'pair') return { mode: run.mode, skipped: true }
  if (run && (run.mode !== 'window' || !Number.isSafeInteger(run.started)))
    throw Error('Invalid window run')
  const db = new DatabaseSync('/srv/agents/temp-code-data/docket.db', { readOnly: true })
  try {
    db.exec('BEGIN')
    return inspect(db, run)
  } finally {
    db.close()
  }
}

// Every process of this user that still carries the run: its launcher by name, its app by profile.
export function processes(name, proc = '/proc', self = process.pid) {
  const marks = ['OD_RUN=' + name, 'TEMP_CODE_USER_DATA=' + root + '/' + name + '/data']
  const found = []
  for (const pid of readdirSync(proc)) {
    if (!/^\d+$/.test(pid) || Number(pid) === self) continue
    try {
      const path = proc + '/' + pid + '/environ'
      const { uid, gid } = statSync(path)
      if (uid !== process.getuid() || gid !== process.getgid()) continue
      const env = readFileSync(path, 'utf8').split('\0')
      if (marks.some((mark) => env.includes(mark))) found.push(Number(pid))
    } catch (error) {
      if (!['ESRCH', 'ENOENT', 'EACCES'].includes(error.code)) throw error
    }
  }
  return found
}

export function checkRun(dir, run) {
  const report = audit(run)
  if (run.mode === 'window') report.processes = processes(run.name ?? 'window-' + run.port).length
  save(dir + '/audit.json', report)
  if (report.liveKeys || report.livePairings)
    throw Error('Proof credentials remain. Inspect audit.json and retry stop.')
  if (report.wideKeys) throw Error('A proof key held more than read. Inspect audit.json.')
  if (report.processes) throw Error('Proof processes remain. Inspect audit.json and retry stop.')
}

// Every live proof key with the run that holds it. A key with no live run is an orphan.
export function census(base, proofKeys) {
  const runs = new Map()
  for (const { name, live } of unfinished(base)) {
    try {
      runs.set(read(base + '/' + name + '/run.json').client, { name, live })
    } catch {}
  }
  const open = []
  const orphans = []
  for (const key of proofKeys) {
    const run = runs.get(key.name)
    if (run?.live) open.push({ name: key.name, createdAt: key.createdAt, run: run.name })
    else orphans.push({ ...key, run: run?.name ?? null })
  }
  return { open, orphans }
}

if (process.argv[1] === import.meta.filename) {
  const [action, arg, id] = process.argv.slice(2)
  if (action === 'revoke') {
    const key = audit().proofKeys.find((k) => k.id === id && String(k.createdAt) === arg)
    if (!key) throw Error('No matching active proof key')
    rpc('remote.keys.revoke', { id })
    if (audit().proofKeys.some((k) => k.id === id)) throw Error('Key still active')
  } else if (arg) {
    runMode(arg)
    const run = read(root + '/' + arg + '/run.json')
    const report = audit(run)
    if (run.mode === 'window') report.processes = processes(arg).length
    console.log(JSON.stringify(report, null, 2))
    if (report.liveKeys || report.livePairings || report.wideKeys || report.processes)
      process.exitCode = 1
  } else {
    // Windows that are open hold live keys. Only a key no live run holds fails the audit.
    const { count, proofKeys } = audit()
    const report = { count, ...census(root, proofKeys) }
    console.log(JSON.stringify(report, null, 2))
    if (report.orphans.length) process.exitCode = 1
  }
}
