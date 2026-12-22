import { audit, census, checkWindows, inspect, processes, unfinished } from './audit.mjs'
import { lockNow } from './line.mjs'
import { closeSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { merge } from './dump.mjs'
import { belongs, readOnly, skipSetup } from './window.mjs'
import { settle, space, verifyBoot } from './data.mjs'
import { verify } from './bridge.mjs'
import { jobFolder, verifyPeer } from './pair.mjs'
import { awaySteps, kind, KIND_COUNTS, KIND_ROW, KINDS, kindThread, PLAIN_COUNTS, PLAIN_ROW, PLAIN_TURN, plainTools, steps } from './drive.mjs'
import { awaySaid, blocksSaid, invoke, scriptId } from './scripted.mjs'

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

  it("moves a thread's own mark to the copy's id with the links, and leaves another computer's mark alone", () => {
    const db = new DatabaseSync(':memory:')
    pendingDatabase(db)
    db.exec(`ALTER TABLE sessions ADD COLUMN link_from TEXT;
      UPDATE sessions SET link_from='{"host":"box","workspaceId":"job","by":"thread","projectSector":"garden"}' WHERE status='idle';
      UPDATE sessions SET link_from='{"host":"mac","workspaceId":"job","by":"thread"}' WHERE status='running';`)
    settle(db, 'box', 'copy')
    const hosts = db.prepare("SELECT json_extract(link_from,'$.host') host, json_extract(link_from,'$.projectSector') sector, count(*) n FROM sessions WHERE link_from IS NOT NULL GROUP BY 1,2 ORDER BY 1").all()
    expect(hosts).toEqual([
      { host: 'copy', sector: 'garden', n: 1 },
      { host: 'mac', sector: null, n: 1 }
    ])
    db.close()
  })

  it('closes a review that was mid-round or waiting when the copy was taken: none parks a report at boot', () => {
    const db = new DatabaseSync(':memory:')
    pendingDatabase(db)
    db.exec(`CREATE TABLE reviews (id TEXT PRIMARY KEY, state TEXT NOT NULL, ended_at INTEGER);
      INSERT INTO reviews VALUES ('reading', 'reading', NULL), ('waiting', 'waiting', NULL), ('passed', 'passed', 5), ('stopped', 'stopped', 6);`)
    settle(db, 'box', 'copy')
    const rows = db.prepare('SELECT id, state, ended_at IS NOT NULL ended FROM reviews ORDER BY id').all()
    expect(rows).toEqual([
      { id: 'passed', state: 'passed', ended: 1 },
      { id: 'reading', state: 'stopped', ended: 1 },
      { id: 'stopped', state: 'stopped', ended: 1 },
      { id: 'waiting', state: 'stopped', ended: 1 }
    ])
    expect(db.prepare("SELECT ended_at FROM reviews WHERE id = 'passed'").get()).toEqual({ ended_at: 5 })
    db.close()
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

  it('owns a key by this run’s pairing or client name, whatever the key holds', () => {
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
    // A key of ours that holds more than read is still ours: revoke must not pass over it.
    expect(belongs({ ...row, caps: ['read', 'operate'] }, run)).toBe(true)
    expect(belongs({ ...row, audience: 'mcp' }, run)).toBe(true)
    expect(belongs({ ...row, createdAt: 22 }, run)).toBe(true)
    for (const change of [
      { createdAt: 19 },
      { createdBy: 'pairing:def' },
      { createdBy: 'pairing:undefined' }
    ])
      expect(belongs({ ...row, ...change }, run)).toBe(false)
    // Another run's key shares only the od- prefix.
    expect(belongs({ ...row, name: 'od-other', createdBy: 'pairing:else' }, run)).toBe(false)
    expect(belongs({ ...row, createdBy: 'pairing:undefined' }, { ...run, pairing: undefined })).toBe(false)
  })

  it('calls a key read-only only when read is all it holds, as a client', () => {
    const row = { caps: ['read'], audience: 'client' }
    expect(readOnly(row)).toBe(true)
    for (const change of [
      { caps: ['read', 'operate'] },
      { caps: ['admin'] },
      { caps: [] },
      { audience: 'mcp' }
    ])
      expect(readOnly({ ...row, ...change })).toBe(false)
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

  it('starts only a named thread type, a chat by default, and a master as a chat born pinned', () => {
    expect(kind()).toBe('chat')
    expect(KINDS).toEqual(['chat', 'research', 'planning', 'project-plan', 'implementation', 'prototype', 'master'])
    for (const type of KINDS) expect(kind(type)).toBe(type)
    for (const type of ['orchestration', 'Chat', '', 'chat; rm', null, {}, ['chat']]) expect(() => kind(type as never)).toThrow('Unsupported thread type')
  })

  it('names a thread of the copy for the one-kind report by its id alone, and reads its stamp with no name or path', () => {
    expect(kindThread(undefined)).toBeUndefined()
    expect(kindThread('')).toBeUndefined()
    expect(kindThread('5990cb60-aaaa_BBBB')).toBe('5990cb60-aaaa_BBBB')
    for (const id of ["x' OR 1=1", '../data', 'a b', 'x'.repeat(65), 7, {}, ['x']]) expect(() => kindThread(id as never)).toThrow('Unsupported thread id')
    // What the report reads of his rows: counts and flags, never a title, a cwd or the kept text.
    for (const sql of [KIND_ROW, KIND_COUNTS, PLAIN_ROW, PLAIN_COUNTS]) expect(sql).not.toMatch(/title|cwd|name\b|k\.instructions(?! IS NOT NULL)(?!\))/)
  })

  it("reports a plain thread's tools as counts and flags, and its proof turn sends nothing", () => {
    expect(plainTools(['files_make', 'doc_write', 'outbox_request', 'mail_offer', 'files_list'])).toEqual({ count: 5, files_make: true, doc_write: true, outbox_request: true, mail_offer: true, screens: 0 })
    expect(plainTools(['files_list', 'windows_apps', 'browser_open', 'box_browser_act', 'teams_reply'])).toMatchObject({ count: 5, files_make: false, screens: 3 })
    // the turn makes one document in the job's own folder and reads: no send, post, share or booking is in it
    expect(PLAIN_TURN.map((s) => s.tool)).toEqual(['files_places', 'files_make', 'files_list', 'outbox_list'])
  })

  it('lets Away cross as a read or one flip, on the copy or its paired computer, and nothing else of the host', () => {
    const ok = [
      { host: 'box', method: 'away.get', params: {} },
      { host: 'own', method: 'away.get', params: { places: true } },
      { host: 'box', method: 'away.set', params: { space: { key: 'job:studio', on: true } } },
      { host: 'own', method: 'away.set', params: { enabled: false } },
      { host: 'box', method: 'away.set', params: { code: true } }
    ]
    expect(awaySteps(ok)).toEqual(ok)
    const step = (over: object) => [{ host: 'box', method: 'away.set', params: { enabled: true }, ...over }]
    for (const input of [
      null,
      [],
      Array(13).fill(ok[0]),
      step({ host: 'live' }),
      step({ method: 'away.apply' }),
      step({ method: 'session.send' }),
      step({ method: 'work.outbox.send' }),
      step({ extra: 1 }),
      step({ params: null }),
      step({ params: {} }),
      step({ params: { enabled: 'yes' } }),
      step({ params: { enabled: true, code: true } }),
      step({ params: { state: { enabled: true } } }),
      step({ params: { space: { key: 'job:studio' } } }),
      step({ params: { space: { key: 7, on: true } } }),
      step({ params: { space: { key: 'job:studio', on: true, by: 'x' } } }),
      step({ method: 'away.get', params: { sessionId: 's1' } }),
      step({ method: 'away.get', params: { workspaceId: 'w1' } }),
      step({ method: 'away.get', params: { places: false } })
    ])
      expect(() => awaySteps(input)).toThrow()
  })

  it("reads what a turn was told of Away from its own text: the last block's state, or none", () => {
    const text = (value: string) => [{ type: 'text', text: value }]
    expect(awaySaid(text('proof-turn-x'))).toBeNull()
    expect(awaySaid(text('<away state="on">\nThe person is away.\n</away>\nproof-turn-x'))).toBe('on')
    expect(awaySaid(text('<away state="off">back</away>'))).toBe('off')
    expect(awaySaid([...text('<away state="on">a</away>'), ...text('<away state="off">b</away>')])).toBe('off')
    expect(awaySaid([{ type: 'image', text: '<away state="on">' }])).toBeNull()
    expect(awaySaid(undefined)).toBeNull()
  })

  it("reads the batch and project blocks from a turn's own text, whole, and null where the host sent none", () => {
    const text = (value: string) => [{ type: 'text', text: value }]
    expect(blocksSaid(text('proof-turn-x'))).toEqual({ batch: null, project: null })
    expect(blocksSaid(text('<project-context>\nP\n</project-context>\n\n<batch-context>\nB\n</batch-context>\n\nproof-turn-x'))).toEqual({
      batch: '<batch-context>\nB\n</batch-context>',
      project: '<project-context>\nP\n</project-context>'
    })
    expect(blocksSaid([{ type: 'image', text: '<batch-context>B</batch-context>' }])).toEqual({ batch: null, project: null })
    expect(blocksSaid(undefined)).toEqual({ batch: null, project: null })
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
  it('blocks new windows only while a dead one has not recorded its revocation', () => {
    const base = mkdtempSync(join(tmpdir(), 'proof-window-'))
    try {
      writeFileSync(join(base, 'window-12345.lock'), '')
      mkdirSync(join(base, 'window-12345'))
      expect(() => checkWindows(base)).toThrow('window-12345')
      // A window that is open holds its lock: it stops no other window.
      const held = lockNow(join(base, 'window-12345.lock'))
      expect(held).not.toBeNull()
      expect(unfinished(base)).toEqual([{ name: 'window-12345', live: true }])
      expect(() => checkWindows(base)).not.toThrow()
      closeSync(held!)
      expect(() => checkWindows(base)).toThrow('window-12345')
      writeFileSync(join(base, 'window-12345/revoked.json'), '{}')
      expect(() => checkWindows(base)).not.toThrow()
      expect(unfinished(base)).toEqual([])
    } finally {
      rmSync(base, { recursive: true })
    }
  })
  it('skips the live database for both offline modes', () => {
    for (const mode of ['copy', 'pair']) expect(audit({ mode })).toEqual({ mode, skipped: true })
  })
  it('audits a run for its own key alone, with other windows open', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE remote_keys(id,name,audience,caps,created_at,revoked_at,created_by);
    INSERT INTO remote_keys VALUES
      ('old','od-old','client','read',5,NULL,'pairing:x'),
      ('other','regular','client','admin,read',20,NULL,'pairing:else'),
      ('sibling','od-sibling-00','client','read',21,NULL,'pairing:theirs'),
      ('used','od-done','client','read',21,22,'pairing:y');
    CREATE TABLE remote_pairings(id,name,created_at,consumed_at,expires_at);
    INSERT INTO remote_pairings VALUES ('a','od-old',19,NULL,100),('b','other',20,NULL,100),
      ('c','od-used',21,22,100),('d','od-expired',22,NULL,50),('theirs','od-sibling-00',21,NULL,100);`)
    const run = { started: 20, client: 'od-mine-11', pairing: 'mine' }
    // Two other proof keys are live. Neither is this run's, so its audit is clean.
    expect(inspect(db, run, 50)).toMatchObject({
      count: 2,
      proofKeys: [
        { id: 'old', revoke: expect.stringContaining("revoke 5 'old'") },
        { id: 'sibling' }
      ],
      keys: [],
      liveKeys: 0,
      wideKeys: 0,
      livePairings: 0,
      otherKeys: 2
    })
    // Its own key counts by client name, and by its pairing under any other name.
    db.exec(`INSERT INTO remote_keys VALUES ('e','od-mine-11','client','read',23,NULL,'pairing:z'),
        ('f','renamed','client','read',24,NULL,'pairing:mine');
      INSERT INTO remote_pairings VALUES ('mine','renamed',24,NULL,100),('g','od-mine-11',25,NULL,100)`)
    expect(inspect(db, run, 51)).toMatchObject({ count: 3, liveKeys: 2, wideKeys: 0, livePairings: 2 })
    // Revoked, it leaves nothing live, and the sibling's key still does not count.
    db.exec(`UPDATE remote_keys SET revoked_at=30 WHERE id IN ('e','f');
      UPDATE remote_pairings SET consumed_at=30 WHERE id IN ('mine','g')`)
    expect(inspect(db, run, 52)).toMatchObject({
      count: 2,
      liveKeys: 0,
      livePairings: 0,
      keys: [
        { caps: 'read', audience: 'client', revoked: true },
        { caps: 'read', audience: 'client', revoked: true }
      ]
    })
    // A key of its own that ever held more than read fails the audit even after its revocation.
    db.exec(`INSERT INTO remote_keys VALUES ('w','od-mine-11','client','operate,read',26,31,'pairing:mine')`)
    expect(inspect(db, run, 53)).toMatchObject({ liveKeys: 0, wideKeys: 1 })
    expect(() => inspect(db, { started: 20, pairing: 'mine' }, 53)).toThrow('client')
    db.close()
  })
  it('tells an open window’s key from an orphan in the audit of every run', () => {
    const base = mkdtempSync(join(tmpdir(), 'proof-census-'))
    try {
      for (const [name, client] of [
        ['window-19643', 'od-a-00'],
        ['window-19644', 'od-b-11'],
        ['window-19645', 'od-c-22']
      ]) {
        mkdirSync(join(base, name))
        writeFileSync(join(base, name, 'run.json'), JSON.stringify({ client }))
        writeFileSync(join(base, name + '.lock'), '')
      }
      writeFileSync(join(base, 'window-19645/revoked.json'), '{}')
      const held = lockNow(join(base, 'window-19643.lock'))
      const key = (name: string) => ({ id: name, name, createdAt: 1, revoke: 'x' })
      const keys = ['od-a-00', 'od-b-11', 'od-c-22', 'od-lost-33'].map(key)
      const report = census(base, keys)
      expect(report.open).toEqual([{ name: 'od-a-00', createdAt: 1, run: 'window-19643' }])
      // Dead and unrevoked, finished yet live, and with no folder at all: each is an orphan.
      expect(report.orphans.map((k) => [k.name, k.run])).toEqual([
        ['od-b-11', 'window-19644'],
        ['od-c-22', null],
        ['od-lost-33', null]
      ])
      closeSync(held!)
    } finally {
      rmSync(base, { recursive: true })
    }
  })
  it('finds a run’s processes by its name and its profile, never its own', () => {
    const proc = mkdtempSync(join(tmpdir(), 'proof-proc-'))
    try {
      const add = (pid: number, env: string[]) => {
        mkdirSync(join(proc, String(pid)))
        writeFileSync(join(proc, String(pid), 'environ'), env.join('\0') + '\0')
      }
      add(10, ['OD_RUN=window-19643'])
      add(11, ['TEMP_CODE_USER_DATA=/srv/agents/home/.one-docket-proof/window-19643/data'])
      add(12, ['OD_RUN=window-19644'])
      add(13, ['OD_KEEP=window-19643'])
      add(14, ['OD_RUN=window-19643'])
      mkdirSync(join(proc, 'self'))
      expect(processes('window-19643', proc, 14)).toEqual([10, 11])
      expect(processes('window-19645', proc, 14)).toEqual([])
    } finally {
      rmSync(proc, { recursive: true })
    }
  })
})
