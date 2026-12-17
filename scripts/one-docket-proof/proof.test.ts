import { request } from 'node:http'
import { macSocket } from './mac-key.mjs'
import { audit, checkWindows, inspect } from './audit.mjs'
import {
  cpSync,
  existsSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { appOrigin, scanStorage } from './mac-storage.mjs'
import { helperPath } from './revision.mjs'
import { redirect, verifyLists, windowLists } from './mac-paths.mjs'
import { macEnv, booted, verifySsh } from './mac.mjs'
import { copyProfile, scratchName, verifyEntries } from './mac-copy.mjs'
import { prepare, checkProfile, profileStep, privateDatabase } from './mac-profile.mjs'
import { describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { merge } from './dump.mjs'
import { belongs, skipSetup } from './window.mjs'
import { settle, space, verifyBoot } from './data.mjs'
import { verify } from './bridge.mjs'
import { jobFolder, verifyPeer } from './pair.mjs'
import { steps } from './drive.mjs'
import { invoke, scriptId } from './scripted.mjs'

it('enables the layout switch only in the read-only window launch environment', () => {
  const launcher = readFileSync(new URL('./inside.mjs', import.meta.url), 'utf8')
  expect(launcher).toContain("const copy = mode !== 'window'")
  expect(launcher).toMatch(/!copy && \{[^}]*TEMP_CODE_ONE_DOCKET_PROOF: '1'/)
  expect(launcher.match(/TEMP_CODE_ONE_DOCKET_PROOF/g)).toHaveLength(1)
})

function pendingDatabase(db: DatabaseSync) {
  const clear = [
    'resume_after_boot',
    'owed_starts',
    'saved_queues',
    'limit_stops',
    'limit_resumes',
    'device_offers',
    'device_removals',
    'device_rekeys',
    'work_mail_nudge_routines',
    'remote_pairings',
    'remote_sessions',
    'remote_push_activities',
    'remote_push'
  ]
  for (const t of clear) db.exec(`CREATE TABLE ${t}(id); INSERT INTO ${t} VALUES(1);`)
  db.exec(`CREATE TABLE parked_reports(session_id TEXT PRIMARY KEY,reports TEXT NOT NULL);
      INSERT INTO parked_reports VALUES('master','[{"text":"<batch-report>blocked</batch-report>"}]');
      CREATE TABLE remote_keys(id,hash,salt,webhook_url,webhook_secret);
      INSERT INTO remote_keys VALUES(1,'hash','salt','url','secret');
      CREATE TABLE work_held_acts(state,dismissed_at);
      INSERT INTO work_held_acts VALUES ('held',NULL),('live',NULL),('failed',NULL),('scheduled',NULL),('sending',NULL),('stale',NULL),('sent',NULL);
      CREATE TABLE work_outbox_requests(state);
      INSERT INTO work_outbox_requests VALUES('open'),('answered');
      CREATE TABLE work_routines(enabled); INSERT INTO work_routines VALUES(1);
      CREATE TABLE sessions(status,busy_since,owes_first);
      INSERT INTO sessions VALUES('running',1,1),('starting',1,0),('watching',1,0),('waiting',1,0),('queued',1,0),('idle',NULL,0);
      ALTER TABLE sessions ADD COLUMN master_id TEXT;
      CREATE TABLE settings(key,value); INSERT INTO settings(key) VALUES('remote.environments.a'),('remote.publicOrigin'),('fleet.wants'),('fleet.asked'),('work.enabled'),('landing:rearm:a'),('landing:promised:b'),('gate:waiting:c'),('review:run:d');
      INSERT INTO settings VALUES('batch:a','{"armed":true,"phase":{},"ranChildren":[],"blocked":{},"steps":[{"status":"running"},{"status":"passed"}]}');
      CREATE TABLE work_links_rows(work_host,code_host,sector_owner);
      INSERT INTO work_links_rows VALUES('box','other','box'),('other','box',NULL);`)
  return [...clear, 'parked_reports']
}

describe('box proof', () => {
  it('fails closed if df fails or reports less than the hot file, WAL and ten GiB', () => {
    const minimum = 10 * 1024 ** 3
    expect(() => space(minimum + 29, 20, 10)).toThrow()
    expect(() => space(minimum, 1, 0)).toThrow()
    expect(() => space(minimum, 0, NaN)).toThrow()
    expect(() => space(minimum + 30, 20, 10)).not.toThrow()
    for (const n of [NaN, 0, minimum - 1]) expect(() => space(n, 0, 0)).toThrow()
  })

  it('removes pending work, strips copied secrets and maps only local links', () => {
    const db = new DatabaseSync(':memory:')
    const clear = pendingDatabase(db)
    settle(db, 'box', 'copy')
    settle(db, 'box', 'copy')
    for (const t of clear) expect(db.prepare('SELECT * FROM ' + t).all()).toHaveLength(0)
    expect(db.prepare('SELECT * FROM remote_keys').all()).toEqual([
      { id: 1, hash: null, salt: null, webhook_url: null, webhook_secret: null }
    ])
    expect(
      db
        .prepare(
          "SELECT * FROM sessions WHERE status='stopped' AND busy_since IS NULL AND owes_first=0"
        )
        .all()
    ).toHaveLength(5)
    expect(db.prepare("SELECT * FROM sessions WHERE status='idle'").all()).toHaveLength(1)
    expect(db.prepare('SELECT * FROM work_routines').get()).toEqual({ enabled: 0 })
    expect(db.prepare('SELECT key FROM settings').all()).toEqual([
      { key: 'work.enabled' },
      { key: 'batch:a' }
    ])
    const row = db.prepare("SELECT value FROM settings WHERE key='batch:a'").get()
    expect(JSON.parse(String(row?.value))).toEqual({
      armed: false,
      steps: [{ status: 'skipped' }, { status: 'passed' }]
    })
    expect(db.prepare('SELECT * FROM work_links_rows').all()).toEqual([
      { work_host: 'copy', code_host: 'other', sector_owner: 'copy' },
      { work_host: 'other', code_host: 'copy', sector_owner: null }
    ])
    expect(verifyBoot(db, []).work_held_acts).toBe(0)
    expect(db.prepare('SELECT state FROM work_held_acts').all()).toEqual([{ state: 'sent' }])
    expect(db.prepare('SELECT state FROM work_outbox_requests').all()).toEqual([
      { state: 'answered' }
    ])
    expect(() => verifyBoot(db, [{}])).toThrow('routes')
    db.exec('INSERT INTO device_rekeys VALUES(1)')
    expect(() => verifyBoot(db, [])).toThrow('device_rekeys')
    db.close()
  })

  it('detaches members only in the snapshot and still rejects new parked reports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'od-batch-'))
    const source = new DatabaseSync(':memory:')
    try {
      pendingDatabase(source)
      source.exec(`ALTER TABLE sessions ADD COLUMN is_master INTEGER DEFAULT 0;
        UPDATE sessions SET is_master=1 WHERE status='idle';
        UPDATE sessions SET master_id='master' WHERE status IN ('running','queued');
        INSERT INTO settings VALUES('batch:master','{"masterId":"master","armed":true,"held":["child"],"holds":{"child":{}},"pending":["child"],"landingOwed":["gate"],"landingDebts":[{}],"landedLate":true,"gateCall":"started","afterDeploy":"deploy","deployWatch":{},"landed":["finished"],"steps":[{"kind":"land","status":"running"}]}');`)
      for (const key of [
        'crossHost.starting',
        'crossHost.unsaid',
        'crossHost.owedLandings',
        'crossHost.childrenOwed',
        'crossHost.archiveOwed',
        'crossHost.batch.master',
        'crossHost.children.master',
        'crossHost.holder.child',
        'crossHost.owner.child',
        'crossHost.gaveUp.child',
        'crossHost.settleOwed.child',
        'crossHost.forwardOwed.child'
      ])
        source.prepare("INSERT INTO settings VALUES(?, '[]')").run(key)
      const file = join(dir, 'snapshot.db')
      source.prepare('VACUUM main INTO ?').run(file)
      const copy = new DatabaseSync(file)
      try {
        settle(copy, 'box', 'copy')
        expect(verifyBoot(copy, [])).toMatchObject({
          parked_reports: 0,
          owed_starts: 0,
          saved_queues: 0,
          settings: 0
        })
        expect(
          copy
            .prepare(
              'SELECT count(*) n, count(master_id) members, sum(is_master) masters FROM sessions'
            )
            .get()
        ).toEqual({ n: 6, members: 0, masters: 1 })
        expect(copy.prepare("SELECT key FROM settings WHERE key GLOB 'crossHost.*'").all()).toEqual(
          []
        )
        const batch = copy.prepare("SELECT value FROM settings WHERE key='batch:master'").get()
        expect(JSON.parse(String(batch?.value))).toEqual({
          masterId: 'master',
          armed: false,
          landed: ['finished'],
          steps: [{ kind: 'land', status: 'skipped' }]
        })
        expect(source.prepare('SELECT count(master_id) n FROM sessions').get()).toEqual({ n: 2 })
        expect(source.prepare('SELECT session_id FROM parked_reports').get()).toEqual({
          session_id: 'master'
        })
        copy.exec("INSERT INTO parked_reports VALUES('master','[{}]')")
        expect(() => verifyBoot(copy, [])).toThrow('parked_reports')
      } finally {
        copy.close()
      }
    } finally {
      source.close()
      rmSync(dir, { recursive: true })
    }
  })

  it('refuses a nonlocal socket, an absent listener, peer logs, a grant change or a resume', () => {
    const safe = {
      port: 12345,
      active: 0,
      resumes: 0,
      log: '[remote] listening on 127.0.0.1:12345',
      sockets:
        'tcp LISTEN 0 511 127.0.0.1:12345 0.0.0.0:*\ntcp ESTAB 0 0 127.0.0.1:4444 127.0.0.1:5555'
    }
    expect(() => verify(safe)).not.toThrow()
    for (const change of [
      { port: 5556 },
      { active: 1 },
      { resumes: 2 },
      { log: '[peers] peer: connected over tunnel' },
      { log: 'the grant is removed' },
      { log: 'deleted here' },
      { sockets: safe.sockets.replace('127.0.0.1:12345', '0.0.0.0:12345') },
      { sockets: safe.sockets.replace('127.0.0.1:5555', '192.0.2.1:5555') }
    ])
      expect(() => verify({ ...safe, ...change })).toThrow()
  })

  it('selects only this run’s read key by time and pairing even with another client label', () => {
    const run = { started: 20, client: 'od-unique', pairing: 'abc', keyCreatedAt: 21 }
    const row = {
      name: 'client device',
      createdAt: 21,
      createdBy: 'pairing:abc',
      caps: ['read'],
      audience: 'client'
    }
    expect(belongs(row, run)).toBe(true)
    expect(belongs({ ...row, name: run.client, createdBy: undefined }, run)).toBe(true)
    for (const change of [
      { createdAt: 19 },
      { createdAt: 22 },
      { createdBy: 'pairing:def' },
      { caps: ['read', 'operate'] },
      { audience: 'mcp' }
    ])
      expect(belongs({ ...row, ...change }, run)).toBeFalsy()
  })

  it('keeps partial database parts and replaces box data without accepting duplicate computers', () => {
    const part = { 'workspace.list': [{ id: 'w' }], 'project.list': [], environmentId: 'a' }
    const box = {
      'workspace.list': [],
      'project.list': [],
      'hosts.facts': { hosts: [{ own: true, environmentId: 'b' }], order: [] },
      'work.links.list': { links: [] }
    }
    const previous = { computers: { first: part, box: {} } }
    const extra = { ...part, environmentId: 'c' }
    const merged = merge(previous, box, [['second', extra]])
    expect(merged.computers).toEqual({ box, first: part, second: extra })
    for (const entry of [
      ['box', extra],
      ['second', part],
      ['bad', {}],
      ['bad', { ...extra, 'work.links.list': [] }],
      ['__proto__', extra]
    ])
      expect(() => merge(previous, box, [entry])).toThrow()
    expect(previous.computers.box).toEqual({})
  })
})

it('dismisses only the first-run setup prompt', () => {
  const click = vi.fn()
  const button = { textContent: 'Cancel', click }
  vi.stubGlobal('document', {
    querySelector: (q: string) => (q === '[data-setup-skip]' ? button : null)
  })
  try {
    skipSetup()
    expect(click).not.toHaveBeenCalled()
    button.textContent = 'Skip'
    skipSetup()
    expect(click).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('a second computer in the copy network', () => {
  it('requires one active own link to the copy and Work on with no jobs', () => {
    const binding = { computerKind: 'own', state: 'active' }
    const peer = { binding, id: 'copy', saved: [{ id: 'copy' }], jobs: 0, work: true }
    expect(() => verifyPeer(peer)).not.toThrow()
    for (const change of [
      { binding: undefined },
      { binding: { ...binding, computerKind: 'give' } },
      { binding: { ...binding, state: 'pending' } },
      { saved: [{ id: 'other' }] },
      { saved: [...peer.saved, { id: 'other' }] },
      { jobs: 1 },
      { work: false }
    ])
      expect(() => verifyPeer({ ...peer, ...change })).toThrow()
  })

  it('creates scratch job folders only for direct children of the Work mount', () => {
    const base = '/srv/agents/work/Work/'
    expect(jobFolder(base + 'some job')).toBe('some job')
    for (const path of [base, base + '.', base + '..', base + 'a/b', base + '../a', '/tmp/a'])
      expect(() => jobFolder(path)).toThrow()
  })

  it('accepts only a turn nonce and a bounded script of proof tools', () => {
    const nonce = 'ac'.repeat(16)
    expect(scriptId([{ type: 'text', text: 'proof-turn-' + nonce }])).toBe(nonce)
    for (const text of ['proof-turn-../other', 'proof-turn-' + nonce + '1', 'unrelated'])
      expect(() => scriptId([{ type: 'text', text }])).toThrow()
    const list = [{ tool: 'files_list', args: { place: 'folder' } }]
    expect(steps(list)).toEqual(list)
    for (const input of [
      null,
      {},
      [{ tool: 'app_start_thread' }],
      [{ tool: ['files_list'] }],
      Array(21).fill(list[0])
    ])
      expect(() => steps(input)).toThrow()
  })

  it('calls only offered tools on the app bridge and stops on the first tool error', async () => {
    const entry = { url: 'http://127.0.0.1:12345/mcp' }
    const list = { tools: [{ name: 'files_list' }] }
    const failed = { isError: true }
    const calls: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: RequestInit) => {
        expect(url).toBe(entry.url)
        expect(options.redirect).toBe('error')
        const { method, params } = JSON.parse(String(options.body))
        calls.push([method, params])
        return Response.json({ result: method === 'tools/list' ? list : failed })
      })
    )
    try {
      await expect(invoke({ url: 'http://192.0.2.1:12345/mcp' }, [])).rejects.toThrow('local')
      await expect(invoke(entry, [{ tool: 'files_other' }])).rejects.toThrow('not offered')
      const step = { tool: 'files_list', args: { place: 'folder' } }
      const report = await invoke(entry, [step, step])
      expect(report.results).toEqual([{ tool: step.tool, result: failed }])
      expect(calls).toEqual([
        ['tools/list', {}],
        ['tools/list', {}],
        ['tools/call', { name: step.tool, arguments: step.args }]
      ])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('proof credential recovery', () => {
  it('blocks other ports until a crashed window has recorded revocation', () => {
    const base = mkdtempSync(join(tmpdir(), 'proof-window-'))
    try {
      writeFileSync(join(base, 'window-12345.lock'), '')
      mkdirSync(join(base, 'window-12345'))
      expect(() => checkWindows(base)).toThrow('window-12345')
      writeFileSync(join(base, 'window-12345/revoked.json'), '{}')
      expect(() => checkWindows(base)).not.toThrow()
    } finally {
      rmSync(base, { recursive: true })
    }
  })
  it('skips the live database for both offline modes', () => {
    for (const mode of ['copy', 'pair']) expect(audit({ mode })).toEqual({ mode, skipped: true })
  })
  it('counts proof credentials and the run pairing even with a different name', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE parked_reports(session_id TEXT PRIMARY KEY,reports TEXT NOT NULL);
      INSERT INTO parked_reports VALUES('master','[{"text":"<batch-report>blocked</batch-report>"}]');
      CREATE TABLE remote_keys(id,name,created_at,revoked_at,created_by);
    INSERT INTO remote_keys VALUES('old','od-old',5,NULL,NULL),('other','regular',20,NULL,'pairing:else'),('used','od-done',21,22,NULL);
    CREATE TABLE remote_pairings(id,name,created_at,consumed_at,expires_at);
    INSERT INTO remote_pairings VALUES ('a','od-old',19,NULL,100),('b','other',20,NULL,100),('c','od-used',21,22,100),('d','od-expired',22,NULL,50);`)
    const run = { started: 20, pairing: 'mine' }
    expect(inspect(db, run, 50)).toMatchObject({
      count: 1,
      proofKeys: [{ id: 'old', revoke: expect.stringContaining("revoke 5 'old'") }],
      liveKeys: 0,
      livePairings: 0
    })
    db.exec(`INSERT INTO remote_keys VALUES ('e','od-proof',23,NULL,NULL),('f','renamed',24,NULL,'pairing:mine');
      INSERT INTO remote_pairings VALUES ('mine','renamed',24,NULL,100),('g','od-proof',25,NULL,100)`)
    expect(inspect(db, run, 51)).toMatchObject({ count: 2, liveKeys: 2, livePairings: 2 })
    db.close()
  })
})

describe('offline Mac profile', () => {
  const token = 'tc_fresh.test'
  const info = {
    liveId: 'old',
    environmentId: 'copy',
    keyId: 'fresh',
    token,
    digest: createHash('sha256').update(token).digest('hex'),
    caps: ['read']
  }
  function profile() {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE settings(key PRIMARY KEY,value);
      INSERT INTO settings VALUES('remote.environments.old','{}'),('remote.learnedOrigin','https://example.invalid');
      CREATE TABLE launch_mirror_hosts(environment_id PRIMARY KEY, environment);
      INSERT INTO launch_mirror_hosts VALUES('old',NULL),('peer','{"id":"peer","via":"old","routes":[{"url":"wss://example.invalid/ws"}]}');
      CREATE TABLE launch_mirror_sessions(environment_id);
      INSERT INTO launch_mirror_sessions VALUES('old');`)
    return db
  }
  it('requires a scrub before installing, changes mirror identity and rejects fallback routes', () => {
    const db = profile()
    expect(() => prepare(db, info, true)).toThrow('origin')
    prepare(db, info, false)
    checkProfile(db, info, false)
    expect(db.prepare('SELECT environment_id FROM launch_mirror_sessions').get()).toEqual({
      environment_id: 'copy'
    })
    prepare(db, info, true)
    checkProfile(db, info, true)
    expect(() => checkProfile(db, { ...info, digest: 'wrong' }, true)).toThrow('freshly issued')
    db.exec(
      `UPDATE settings SET value=json_insert(value,'$.routes[#]',json('{"url":"wss://example.invalid/ws"}'))`
    )
    expect(() => checkProfile(db, info, true)).toThrow('Route')
    db.close()
  })
  it('refuses the live identity, extra hosts, mirror routes and sealed bindings', () => {
    const db = profile()
    expect(() => prepare(db, { ...info, environmentId: 'old' }, false)).toThrow('identity')
    prepare(db, info, false)
    db.exec(`INSERT INTO settings VALUES ('remote.environments.other','{}')`)
    expect(() => prepare(db, info, true)).toThrow('host count')
    db.exec(
      `DELETE FROM settings; UPDATE launch_mirror_hosts SET environment=json_set(environment,'$.routes[0].url','wss://example.invalid/ws') WHERE environment IS NOT NULL`
    )
    expect(() => checkProfile(db, info, false)).toThrow('Route')
    db.exec(`INSERT INTO settings VALUES('devices.given','{}')`)
    expect(() => prepare(db, info, false)).toThrow('binding')
    db.close()
  })
})

it('keeps Mac key issuance on the copy and rotates only its own last key', async () => {
  const base = mkdtempSync(join(tmpdir(), 'proof-socket-'))
  let id = 'other'
  let seq = 0
  const calls: string[] = []
  const server = await macSocket(
    base,
    'copy',
    (method: string, params: { id?: string }, dir: string) => {
      if (dir !== base + '/data') throw Error('wrong profile')
      if (method === 'remote.status') return { environmentId: id }
      calls.push(method + (params.id ?? ''))
      if (method === 'remote.keys.create')
        return { token: 'test' + ++seq, key: { id: 'k' + seq, caps: ['read'] } }
    }
  )
  const query = (method: string, path: string) =>
    new Promise<{ status?: number; body: string }>((resolve, reject) => {
      request({ socketPath: base + '/mac.sock', method, path }, (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode, body }))
      })
        .on('error', reject)
        .end()
    })
  try {
    expect((await query('POST', '/key')).status).toBe(400)
    id = 'copy'
    expect((await query('POST', '/other')).status).toBe(400)
    expect(JSON.parse((await query('POST', '/key')).body).token).toBe('test1')
    expect(JSON.parse((await query('GET', '/info')).body)).not.toHaveProperty('token')
    expect(JSON.parse((await query('POST', '/key')).body).token).toBe('test2')
    expect(calls).toEqual(['remote.keys.create', 'remote.keys.revokek1', 'remote.keys.create'])
  } finally {
    server.close()
    rmSync(base, { recursive: true })
  }
})

describe('Mac launch without a device', () => {
  const sourceId = 'env_' + 'a'.repeat(22)
  const token = 'tc_new.test'
  const info = {
    liveId: 'old',
    environmentId: 'copy',
    token,
    keyId: 'new',
    digest: createHash('sha256').update(token).digest('hex'),
    caps: ['read']
  }
  const clone = (src: string, to: string) => cpSync(src, to, { recursive: true })
  it('copies only hot data with an open writer and refuses an unsafe scratch profile', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'proof-mac-')))
    const source = join(root, 'Docket')
    mkdirSync(source)
    symlinkSync(source, join(root, 'temp-code'))
    const db = new DatabaseSync(join(source, 'docket.db'))
    try {
      db.exec('PRAGMA journal_mode=WAL')
      pendingDatabase(db)
      db.exec(`INSERT INTO settings VALUES('batch:old','{"armed":true}');
        INSERT INTO work_links_rows VALUES('old','other','old');
        UPDATE settings SET value='https://relay.invalid' WHERE key='remote.publicOrigin';
        CREATE TABLE workspaces(path,work_settings);
        INSERT INTO workspaces VALUES('/Users/test/work','{"folder":"/Users/test/office"}');
        CREATE TABLE projects(cwd);
        INSERT INTO projects VALUES('/Users/test/work'),('/Volumes/shared/folder');
        ALTER TABLE sessions ADD COLUMN cwd;
        ALTER TABLE sessions ADD COLUMN plan_path;
        UPDATE sessions SET cwd='/Users/test/work',plan_path='/Users/test/plan';
        CREATE TABLE work_files_copies(path,dir,copy);
        INSERT INTO work_files_copies VALUES('doc','/Users/test/work','/Users/test/doc');
        CREATE TABLE launch_mirror_hosts(environment_id,environment,workspaces,projects);
        INSERT INTO launch_mirror_hosts VALUES('old',NULL,'[{"path":"/Users/test/work"}]','[]');
        CREATE TABLE launch_mirror_sessions(environment_id,summary);
        INSERT INTO launch_mirror_sessions VALUES('old','{"cwd":"/Users/test/work"}');`)
      const cold = new DatabaseSync(join(source, 'docket-cold.db'))
      cold.exec('CREATE TABLE history(n); INSERT INTO history VALUES(1)')
      cold.close()
      writeFileSync(join(source, 'environment.json'), JSON.stringify({ id: sourceId }))
      symlinkSync('host-123', join(source, 'SingletonLock'))
      for (const name of [
        'Cookies',
        'Partitions',
        'Network',
        'harness',
        'vault',
        'keys',
        'Login Data',
        'unexpected'
      ])
        writeFileSync(join(source, name), 'no')
      mkdirSync(join(source, 'Local Storage', 'leveldb'), { recursive: true })
      const storage = Buffer.concat([
        journalRecord(appOrigin),
        journalRecord('http://localhost:5173')
      ])
      writeFileSync(join(source, 'Local Storage', 'leveldb', '000123.log'), storage)
      writeFileSync(join(source, 'Local Storage', 'leveldb', 'Cookies'), 'no')
      symlinkSync(source, join(source, 'Local Storage', 'leveldb', '000124.log'))
      for (const name of ['Preferences', 'window-state.json'])
        writeFileSync(join(source, name), '{}')
      const snapshot = {
        mirror: { environments: [{ id: 'old', routes: [{ url: 'wss://relay.invalid/ws' }] }] },
        threads: [{ meta: { cwd: '/Users/test/work' } }]
      }
      writeFileSync(join(source, 'launch-snapshot.json'), JSON.stringify(snapshot))
      const dir = join(root, scratchName)
      expect(() => copyProfile(root, clone, () => ({ bavail: 10 * 1024 ** 3, bsize: 1 }))).toThrow(
        '10 GiB'
      )
      expect(existsSync(dir)).toBe(false)
      const run = copyProfile(root, clone, () => ({ bavail: 20 * 1024 ** 3, bsize: 1 }))
      expect(run.disk.walSize).toBeGreaterThan(0)
      expect(run.macId).not.toBe(sourceId)
      for (const profile of [dir, source])
        expect(readFileSync(join(profile, 'Local Storage', 'leveldb', '000123.log'))).toEqual(
          storage
        )
      for (const name of ['Preferences', 'window-state.json'])
        expect(readFileSync(join(dir, name), 'utf8')).toBe('{}')
      expect(existsSync(join(dir, 'docket-cold.db'))).toBe(false)
      for (const name of [
        'Cookies',
        'Partitions',
        'Network',
        'harness',
        'vault',
        'keys',
        'Login Data',
        'unexpected',
        '.od-proof/keys',
        'Local Storage/leveldb/Cookies'
      ]) {
        const bad = join(dir, name)
        expect(existsSync(bad)).toBe(false)
        writeFileSync(bad, 'no')
        expect(() => verifyEntries(dir)).toThrow('Unexpected')
        unlinkSync(bad)
      }
      verifyEntries(dir)
      expect(() => profileStep('scrub', dir, { ...run, sourceId: run.macId }, info)).toThrow(
        'fresh Mac'
      )
      for (const name of ['SingletonLock', 'docket.db-wal', 'docket-cold.db-wal']) {
        const path = join(dir, name)
        if (name === 'SingletonLock') symlinkSync('host-123', path)
        else writeFileSync(path, '')
        for (const action of ['scrub', 'install'])
          expect(() => profileStep(action, dir, run, info)).toThrow(/lock|WAL/)
        unlinkSync(path)
      }
      profileStep('scrub', dir, run, info)
      profileStep('preflight', dir, run, info)
      profileStep('install', dir, run, info)
      expect(profileStep('check', dir, run, info)).toMatchObject({
        sessions: 0,
        work_routines: 0,
        work_held_acts: 0,
        owed_starts: 0
      })
      expect(db.prepare('SELECT COUNT(*) n FROM resume_after_boot').get()).toEqual({ n: 1 })
      expect(db.prepare("SELECT count(*) n FROM sessions WHERE status='running'").get()).toEqual({
        n: 1
      })
      const scratch = new DatabaseSync(join(dir, 'docket.db'))
      try {
        const rootPath = redirect(dir, '/Users/test/work')
        for (const col of [
          'path FROM workspaces',
          'cwd FROM projects',
          'cwd FROM sessions',
          'dir FROM work_files_copies'
        ]) {
          expect(Object.values(scratch.prepare('SELECT ' + col + ' LIMIT 1').get()!)[0]).toBe(
            rootPath
          )
        }
        expect(existsSync(rootPath)).toBe(false)
        expect(
          scratch.prepare('SELECT summary FROM launch_mirror_sessions').get()?.summary
        ).toContain(rootPath)
        for (const value of [
          JSON.stringify({ batch: { worktree: '/Users/test/work' } }),
          '~/checkout',
          String.raw`{"pick":"\/Users\/test\/repo"}`,
          String.raw`{"path":"\u002fUsers\u002ftest"}`
        ]) {
          scratch.prepare("INSERT INTO settings VALUES('pick',?)").run(value)
          expect(() => profileStep('check', dir, run, info)).toThrow('Home path')
          scratch.exec("DELETE FROM settings WHERE key='pick'")
        }
        const file = join(dir, 'launch-snapshot.json')
        const saved = JSON.parse(readFileSync(file, 'utf8'))
        expect(saved.threads[0].meta.cwd).toEqual(rootPath)
        expect(saved.mirror.environments[0].id).toBe('copy')
        for (const token of [
          'old',
          'relay.invalid',
          'docket.landonhale.com',
          'TEMPcode.landonhale.com'
        ]) {
          writeFileSync(file, JSON.stringify({ ...saved, other: token }))
          expect(() => profileStep('check', dir, run, info)).toThrow('Live box')
          writeFileSync(file, JSON.stringify(saved))
          scratch
            .prepare("INSERT INTO settings VALUES('hidden',?)")
            .run(JSON.stringify({ url: token }))
          expect(() => profileStep('check', dir, run, info)).toThrow('Live box')
          scratch.exec("DELETE FROM settings WHERE key='hidden'")
        }
        expect(
          scratch.prepare("SELECT work_host FROM work_links_rows WHERE sector_owner='copy'").get()
        ).toEqual({ work_host: 'copy' })
        for (const [sql, pattern] of [
          ['UPDATE work_routines SET enabled=1', 'work_routines'],
          ["UPDATE sessions SET status='starting'", 'sessions'],
          ["UPDATE settings SET value='{}' WHERE key='batch:old'", 'batch'],
          ["INSERT INTO work_outbox_requests VALUES('open')", 'work_outbox_requests'],
          ['INSERT INTO resume_after_boot VALUES(1)', 'resume_after_boot']
        ]) {
          scratch.exec(sql)
          expect(() => profileStep('check', dir, run, info)).toThrow(pattern)
          profileStep('scrub', dir, run, info)
          profileStep('install', dir, run, info)
        }
      } finally {
        scratch.close()
      }
      writeFileSync(join(dir, 'environment.json'), JSON.stringify({ id: sourceId }))
      expect(() => profileStep('check', dir, run, info)).toThrow('fresh Mac')
      symlinkSync(join(source, 'docket.db'), join(dir, 'docket.db-shm'))
      expect(() => privateDatabase(dir, false)).toThrow('private database')
    } finally {
      db.close()
      rmSync(root, { recursive: true })
    }
  })
  it('rejects outside list paths and extra home references', () => {
    const dir = '/Users/test/Library/Application Support/temp-code-od-proof'
    const path = redirect(dir, '/Users/test/checkout')
    const lists = { workspaces: [{ path }], projects: [{ cwd: path }] }
    expect(verifyLists(dir, lists, '/Users/test')).toEqual({ workspaces: 1, projects: 1 })
    expect(() => verifyLists(dir, { ...lists, projects: [{ cwd: '/Users/test/repo' }] })).toThrow(
      'checkout'
    )
    expect(() =>
      verifyLists(
        dir,
        { ...lists, workspaces: [{ path, extra: '/Users/test/docs' }] },
        '/Users/test'
      )
    ).toThrow('Home')
  })
  it('checks the local runtime lists and refuses another debug endpoint', async () => {
    const dir = '/private/proof'
    const path = redirect(dir, '/Users/test/path')
    let extra = false
    let target = 'ws://127.0.0.1:19777/devtools/page/1'
    let cwd = path
    vi.stubGlobal('fetch', async () =>
      Response.json([
        { url: appOrigin + '/index.html?place=0', type: 'page', webSocketDebuggerUrl: target },
        ...(extra ? [{ url: 'about:blank', type: 'page' }] : [])
      ])
    )
    vi.stubGlobal(
      'WebSocket',
      class {
        onopen?: () => void
        onmessage?: (event: { data: string }) => void
        constructor() {
          queueMicrotask(() => this.onopen?.())
        }
        send(raw: string) {
          const frame = JSON.parse(raw)
          expect(frame.params.expression).toContain('workspace.list')
          expect(frame.params.expression).toContain('project.list')
          expect(frame.params.expression).toContain('window.api.getServerPort()')
          this.onmessage?.({
            data: JSON.stringify({
              id: 1,
              result: {
                result: { value: { port: 18645, workspaces: [{ path }], projects: [{ cwd }] } }
              }
            })
          })
        }
        close() {}
      }
    )
    try {
      await expect(windowLists(19777, dir, 18645)).resolves.toEqual({ workspaces: 1, projects: 1 })
      await expect(windowLists(19777, dir, 7677)).rejects.toThrow('Wrong scratch server port')
      extra = true
      await expect(windowLists(19777, dir)).rejects.toThrow('Unexpected proof page')
      extra = false
      cwd = '/Users/test/path'
      await expect(windowLists(19777, dir)).rejects.toThrow('checkout')
      target = 'ws://other.invalid/devtools/page/1'
      await expect(windowLists(19777, dir)).rejects.toThrow('proof page')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('only uses a commit-specific helper and refuses configured SSH commands and forwards', () => {
    const rev = 'a'.repeat(40)
    expect(helperPath(rev)).toContain('/mac-helper-' + rev + '/proof')
    expect(helperPath(rev)).not.toContain('/mac-rehearsal-box/')
    expect(() => helperPath('master')).toThrow()
    const config = 'hostname box\npermitlocalcommand no\nclearallforwardings no'
    expect(() => verifySsh(config)).not.toThrow()
    for (const key of ['localcommand', 'RemoteForward', 'localforward', 'dynamicforward']) {
      expect(() => verifySsh(config + '\n ' + key + ' something')).toThrow('SSH')
    }
    expect(() => verifySsh('')).toThrow('SSH')
  })
  it('builds a fresh environment and requires the expected port, completed boot and clean logs', () => {
    const env = macEnv('/proof', 19333)
    expect(env).toMatchObject({
      TEMP_CODE_USER_DATA: '/proof',
      TEMP_CODE_ALIAX_DATA_DIR: '/proof/.od-proof/aliax',
      TEMP_CODE_DEBUG_PORT: '19333',
      TEMP_CODE_REMOTE_PORT: '0',
      TEMP_CODE_NO_PROVIDER_CLI: '1',
      TEMP_CODE_ONE_DOCKET_PROOF: '1'
    })
    expect(
      Object.keys(env).some((k) => /^TEMP_CODE_(HUB_|APNS_|THREAD|INSTANCE|CALL)/.test(k))
    ).toBe(false)
    const clean =
      'DevTools listening on ws://127.0.0.1:19333/devtools/browser/example\n[boot] 100 server-returned'
    expect(booted(clean, 19333)).toBe(true)
    expect(booted(clean, 19334)).toBe(false)
    expect(booted('[boot] 100 server-returned', 19333)).toBe(false)
    for (const line of ['the grant is removed', 'Deleted here'])
      expect(() => booted(clean + line, 19333)).toThrow('Grant')
  })
})

// Small binary fixtures with a real record checksum. Values can contain
// arbitrary URLs without affecting which origin owns the key.
function checksum(bytes: Buffer) {
  let crc = -1
  for (const b of bytes) {
    crc ^= b
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0x82f63b78 : 0)
  }
  crc = ~crc
  const result = Buffer.alloc(4)
  result.writeUInt32LE((((crc >>> 15) | (crc << 17)) + 0xa282ead8) >>> 0)
  return result
}

function journalRecord(origin: string) {
  return journalKey('_' + origin + '\0layout')
}

function journalKey(name: string) {
  const key = Buffer.from(name)
  const value = Buffer.from('https://example.invalid')
  const body = Buffer.concat([
    Buffer.from([1]),
    Buffer.alloc(8),
    Buffer.from([1, 0, 0, 0, 1, key.length]),
    key,
    Buffer.from([value.length]),
    value
  ])
  return Buffer.concat([checksum(body), Buffer.from([body.length - 1, 0]), body])
}

function storageTable(origin: string) {
  function block(key: Buffer, value: Buffer) {
    const body = Buffer.concat([
      Buffer.from([0, key.length, value.length]),
      key,
      value,
      Buffer.from([0, 0, 0, 0, 1, 0, 0, 0])
    ])
    // Raw Snappy block with one literal.
    const encoded = Buffer.concat([
      Buffer.from([body.length, (body.length - 1) << 2]),
      body,
      Buffer.from([1])
    ])
    return Buffer.concat([encoded, checksum(encoded)])
  }
  const data = block(
    Buffer.concat([Buffer.from('META:' + origin), Buffer.alloc(8)]),
    Buffer.from([0])
  )
  const index = block(Buffer.from('k'), Buffer.from([0, data.length - 5]))
  const footer = Buffer.alloc(48)
  footer[2] = data.length
  footer[3] = index.length - 5
  footer.write('57fb808b247547db', 40, 'hex')
  return Buffer.concat([data, index, footer])
}

it('shortens each host label over 32 characters in counts and junk diagnostics only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-labels-'))
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const log = join(dir, '000001.log')
    const short = 's'.repeat(32)
    const long = 'abcdefghijkl' + 'x'.repeat(21)
    const other = 'abcdefghijkl' + 'y'.repeat(21)
    const records = Buffer.concat([
      journalRecord('https://' + short + ':5173'),
      journalRecord('https://' + long + '.' + other + ':5173'),
      journalRecord('https://' + other + '.' + long + ':5173')
    ])
    writeFileSync(log, records)
    scanStorage(dir)
    expect(report.mock.calls).toEqual([
      ['Local Storage https://' + short + ':5173 keys=1'],
      ['Local Storage https://abcdefghijkl…33.abcdefghijkl…33:5173 keys=1'],
      ['Local Storage https://abcdefghijkl…33.abcdefghijkl…33:5173 keys=1']
    ])
    expect(readFileSync(log)).toEqual(records)
    writeFileSync(log, journalKey('_https://' + long))
    expect(() => scanStorage(dir)).toThrow(
      'Unknown Local Storage key prefix "_https://abcdefghijkl…33"'
    )
  } finally {
    report.mockRestore()
    rmSync(dir, { recursive: true })
  }
})

it('counts distinct data keys by origin and reports a printable junk prefix without values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-origins-'))
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const log = join(dir, '000001.log')
    const dev = 'http://localhost:5173'
    const records = Buffer.concat([
      journalKey('VERSION'),
      journalRecord(appOrigin),
      journalRecord(dev),
      journalRecord(appOrigin),
      journalKey('METAACCESS:' + dev),
      journalKey('_' + dev + '\0another')
    ])
    writeFileSync(log, records)
    expect(scanStorage(dir).size).toBe(1)
    expect(report.mock.calls).toEqual([
      ['Local Storage ' + appOrigin + ' keys=1'],
      ['Local Storage ' + dev + ' keys=2']
    ])
    report.mockClear()
    scanStorage(dir, false)
    expect(report).not.toHaveBeenCalled()
    const junk = 'junk\n\0\x1b' + 'a'.repeat(33) + 'not-in-prefix'
    writeFileSync(log, Buffer.concat([records, journalKey(junk)]))
    expect(() => scanStorage(dir)).toThrow(
      new Error('000001.log: Unknown Local Storage key prefix "junk...' + 'a'.repeat(33) + '"')
    )
    expect(report.mock.calls).toEqual([
      ['Local Storage ' + appOrigin + ' keys=1'],
      ['Local Storage ' + dev + ' keys=2']
    ])
    for (const key of [
      'META:',
      'METAACCESS:',
      '_\0missing',
      '_http://localhost:5173',
      'META:bad\nkey',
      'VERSIONX'
    ]) {
      writeFileSync(log, journalKey(key))
      expect(() => scanStorage(dir)).toThrow('Unknown Local Storage key prefix')
    }
  } finally {
    report.mockRestore()
    rmSync(dir, { recursive: true })
  }
})

it('accepts file and web origins but still rejects damaged journals and compressed tables', () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-storage-'))
  try {
    const log = join(dir, '000001.log'),
      table = join(dir, '000002.ldb')
    writeFileSync(log, Buffer.concat([journalRecord(appOrigin), journalRecord('file://')]))
    writeFileSync(table, storageTable('https://example.invalid'))
    expect(scanStorage(dir).size).toBe(2)
    const bad = storageTable(appOrigin)
    bad[4] ^= 1
    writeFileSync(table, bad)
    expect(() => scanStorage(dir)).toThrow('000002.ldb: Cannot verify Local Storage')
    const badLog = journalRecord('http://localhost:5174')
    badLog[0] ^= 1
    writeFileSync(log, badLog)
    expect(() => scanStorage(dir)).toThrow('000001.log: Cannot verify Local Storage')
    writeFileSync(log, journalRecord(appOrigin))
    writeFileSync(table, storageTable(appOrigin).subarray(0, -1))
    expect(() => scanStorage(dir)).toThrow()
    unlinkSync(table)
    writeFileSync(log, journalRecord(appOrigin).subarray(0, -2))
    expect(() => scanStorage(dir)).toThrow()
  } finally {
    rmSync(dir, { recursive: true })
  }
})
