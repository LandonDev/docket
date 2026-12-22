import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

export const root = '/srv/agents/home/.one-docket-proof'
export function runMode(name) {
  if (/^window-[1-9]\d{3,4}$/.test(name)) return 'window'
  const match = /^(copy|pair)-[a-z0-9][a-z0-9-]{0,19}$/.exec(name)
  if (!match) throw Error('Expected a named proof run')
  return match[1]
}

// A proof client's name, and so its key's: od-, the thread that opened it when
// there is one, and twenty random digits. A hostname takes no underscore.
export const CLIENT = /^od-(?:[A-Za-z0-9-]{1,39}-)?[a-f0-9]{20}$/
export function clientName(thread) {
  if (thread !== undefined && !/^[A-Za-z0-9_-]{1,39}$/.test(thread)) throw Error('Invalid thread')
  const slug = thread ? thread.replaceAll('_', '-') + '-' : ''
  return 'od-' + slug + randomBytes(10).toString('hex')
}

const live = '/srv/agents/temp-code-data'
export const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
// The live service's own process, as it wrote it. Read, never signalled.
export function servicePid() {
  try {
    const { pid } = read(live + '/server.json')
    return Number.isSafeInteger(pid) && pid > 1 ? pid : null
  } catch {
    return null
  }
}
export function save(path, value) {
  const tmp = path + '.' + randomBytes(8).toString('hex')
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  renameSync(tmp, path)
}

export function rpc(method, params = {}, data = live) {
  // Only public pairing metadata crosses argv. The pairing code stays in memory.
  const result = execFileSync(
    '/usr/bin/node',
    [import.meta.dirname + '/../box/tc-local.mjs', method, JSON.stringify(params)],
    {
      env: { TEMP_CODE_USER_DATA: data, TC_LOCAL_TIMEOUT_MS: '12000' },
      timeout: 15000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }
  )
  return JSON.parse(result)
}

// Match the Outbox's waiting rows in work/outbox/store.ts, including retries.
const pending = {
  settings:
    " WHERE key IN ('fleet.wants','fleet.asked') OR key GLOB 'landing:rearm:*' OR key GLOB 'landing:promised:*' OR key GLOB 'gate:waiting:*' OR key GLOB 'review:run:*'",
  resume_after_boot: '',
  owed_starts: '',
  saved_queues: '',
  parked_reports: '',
  limit_stops: '',
  limit_resumes: '',
  device_offers: '',
  device_removals: '',
  device_rekeys: '',
  work_mail_nudge_routines: '',
  work_held_acts:
    " WHERE state IN ('held','live','failed','sending','scheduled') OR (state='stale' AND dismissed_at IS NULL)",
  work_outbox_requests: " WHERE state='open'"
}

export function verifyQuiet(db) {
  const counts = {}
  for (const [table, filter] of Object.entries({
    ...pending,
    sessions:
      " WHERE status IN ('running','starting','watching','waiting','queued') OR owes_first=1",
    work_routines: ' WHERE enabled != 0'
  })) {
    const { n } = db.prepare('SELECT count(*) n FROM ' + table + filter).get()
    if (n !== 0) throw Error('Pending work after boot in ' + table)
    counts[table] = n
  }
  for (const { value } of db.prepare("SELECT value FROM settings WHERE key GLOB 'batch:*'").all()) {
    const b = JSON.parse(value)
    if (
      b.armed !== false ||
      b.phase ||
      b.gateCall ||
      b.deployWatch ||
      b.landingDebts?.length ||
      (b.steps ?? []).some((s) => s.status === 'running')
    )
      throw Error('Pending batch work')
  }
  return counts
}

export function verifyBoot(db, environments) {
  if (!Array.isArray(environments) || environments.length) throw Error('Copy has saved routes')
  return { environments: 0, ...verifyQuiet(db) }
}

export function settle(db, oldId, id) {
  db.exec('BEGIN')
  for (const [table, filter] of Object.entries(pending)) db.exec('DELETE FROM ' + table + filter)
  // Deleting parked_reports alone is not enough. A stopped member can
  // wake its master and park a fresh report when the registry boots.
  // Keep the threads, master flags and timeline, without live membership.
  db.exec(`
    UPDATE sessions SET master_id=NULL WHERE master_id IS NOT NULL;
    DELETE FROM settings WHERE
      key IN ('crossHost.starting','crossHost.unsaid','crossHost.owedLandings',
              'crossHost.childrenOwed','crossHost.archiveOwed')
      OR key GLOB 'crossHost.batch.*' OR key GLOB 'crossHost.children.*'
      OR key GLOB 'crossHost.holder.*' OR key GLOB 'crossHost.owner.*'
      OR key GLOB 'crossHost.gaveUp.*' OR key GLOB 'crossHost.settleOwed.*'
      OR key GLOB 'crossHost.forwardOwed.*';`)
  // batch.parseRow also restores older afterDeploy and landingOwed records.
  const update = db.prepare('UPDATE settings SET value=? WHERE key=?')
  for (const { key, value } of db
    .prepare("SELECT key,value FROM settings WHERE key GLOB 'batch:*'")
    .all()) {
    const batch = JSON.parse(value)
    batch.armed = false
    for (const field of [
      'phase',
      'afterDeploy',
      'gateCall',
      'deployWatch',
      'landingDebts',
      'landingOwed',
      'landedLate',
      'held',
      'holds',
      'pending',
      'ranChildren',
      'blocked'
    ])
      delete batch[field]
    for (const step of batch.steps ?? []) if (step.status === 'running') step.status = 'skipped'
    update.run(JSON.stringify(batch), key)
  }
  db.exec(`
    UPDATE sessions SET status='stopped',busy_since=NULL,owes_first=0
      WHERE status IN ('running','starting','watching','waiting','queued') OR owes_first=1;
    UPDATE work_routines SET enabled=0;
    DELETE FROM settings WHERE key GLOB 'remote.environments.*' OR key IN
      ('remote.learnedOrigin','remote.publicOrigin','remote.enabled');
    UPDATE remote_keys SET hash=NULL, salt=NULL, webhook_url=NULL, webhook_secret=NULL;
    DELETE FROM remote_pairings;
    DELETE FROM remote_sessions;
    DELETE FROM remote_push_activities;
    DELETE FROM remote_push;`)
  // A review cut mid-round closes at boot on what was reported and parks its report for the thread
  // (src/main/server/reviews/engine.ts `boot`); a waiting one arms its timer. Neither runs on a copy.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reviews'").get())
    db.prepare("UPDATE reviews SET state='stopped', ended_at=COALESCE(ended_at, ?) WHERE state IN ('reading','waiting')").run(Date.now())
  remapLinks(db, oldId, id)
  db.exec('COMMIT')
}

export function remapLinks(db, oldId, id) {
  for (const col of ['work_host', 'code_host', 'sector_owner']) {
    db.prepare('UPDATE work_links_rows SET ' + col + '=? WHERE ' + col + '=?').run(id, oldId)
  }
  // A thread's own mark names its job's computer too (`sessions.link_from`). Left at the old id, every thread
  // the box started across a link reads on the copy as another computer's and loses its job. Another
  // computer's mark keeps its id.
  if (db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name='link_from'").get())
    db.prepare("UPDATE sessions SET link_from=json_set(link_from,'$.host',?) WHERE link_from IS NOT NULL AND json_extract(link_from,'$.host')=?").run(id, oldId)
}

export function space(bytes, hot, wal, location = root) {
  if (
    ![bytes, hot, wal].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    bytes < hot + wal + 10 * 1024 ** 3
  )
    throw Error('Need space for docket.db, its WAL and 10 GiB under ' + location)
}

export function snapshot() {
  const name = process.env.OD_RUN
  if (runMode(name) === 'window') throw Error('No database copy for windows')
  const dir = root + '/' + name + '/data'
  const free = execFileSync('df', ['-B1', '--output=avail', dir], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .at(-1)
  const hot = live + '/docket.db'
  space(
    Number(free),
    statSync(hot).size,
    statSync(hot + '-wal', { throwIfNoEntry: false })?.size ?? 0
  )
  const file = dir + '/docket.db'
  const source = new DatabaseSync(live + '/docket.db', { readOnly: true })
  try {
    source.prepare('VACUUM main INTO ?').run(file)
  } finally {
    source.close()
  }
  const id = 'env_' + randomBytes(16).toString('base64url')
  const db = new DatabaseSync(file)
  try {
    settle(db, read(live + '/environment.json').id, id)
  } finally {
    db.close()
  }
  save(dir + '/environment.json', { id, createdAt: Date.now() })
}
