import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

export const root = '/srv/agents/home/.one-docket-proof'
const live = '/srv/agents/temp-code-data'
export const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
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

const digest = (rows) => createHash('sha256').update(JSON.stringify(rows)).digest('hex')

export function audit() {
  const db = new DatabaseSync(live + '/docket.db', { readOnly: true })
  try {
    db.exec('BEGIN')
    const settings = db.prepare('SELECT key,value FROM settings ORDER BY key').all()
    return {
      at: new Date().toISOString(),
      work_links_rows: db
        .prepare('SELECT count(*) n,max(made_at) latest FROM work_links_rows')
        .get(),
      settings: { n: settings.length, sha256: digest(settings) },
      sessions: {
        ...db.prepare('SELECT count(*) n,max(updated_at) latest FROM sessions').get(),
        marks: digest(
          db.prepare('SELECT id,read_at,unread_version FROM sessions ORDER BY id').all()
        )
      }
    }
  } finally {
    db.close()
  }
}

export function settle(db, oldId, id) {
  db.exec(`BEGIN;
    DELETE FROM resume_after_boot;
    DELETE FROM owed_starts;
    DELETE FROM saved_queues;
    DELETE FROM parked_reports;
    DELETE FROM limit_stops;
    DELETE FROM limit_resumes;
    UPDATE sessions SET status='stopped',busy_since=NULL,owes_first=0
      WHERE status IN ('running','starting','watching','waiting','queued') OR owes_first=1;
    UPDATE work_routines SET enabled=0;
    DELETE FROM settings WHERE key GLOB 'remote.environments.*' OR key IN
      ('remote.learnedOrigin','remote.publicOrigin','remote.enabled');
    DELETE FROM remote_pairings;
    DELETE FROM remote_sessions;
    DELETE FROM remote_push_activities;
    DELETE FROM remote_push;`)
  for (const col of ['work_host', 'code_host', 'sector_owner']) {
    db.prepare('UPDATE work_links_rows SET ' + col + '=? WHERE ' + col + '=?').run(id, oldId)
  }
  db.exec('COMMIT')
}

export function space(bytes) {
  if (!(bytes >= 10 * 1024 ** 3)) throw Error('Need at least 10 GiB free under ' + root)
}

export function snapshot() {
  const dir = root + '/box-copy/data'
  const free = execFileSync('df', ['-B1', '--output=avail', dir], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .at(-1)
  space(Number(free))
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

if (process.argv[1] === import.meta.filename) console.log(JSON.stringify(audit()))
