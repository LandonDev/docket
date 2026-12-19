import { audit, checkWindows, inspect } from './audit.mjs'
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { merge } from './dump.mjs'
import { belongs, skipSetup } from './window.mjs'
import { settle, space, verifyBoot } from './data.mjs'
import { verify } from './bridge.mjs'
import { jobFolder, verifyPeer } from './pair.mjs'
import { awaySteps, kind, KINDS, steps } from './drive.mjs'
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

  it('starts only a named thread type, a chat by default, and a master as a chat born pinned', () => {
    expect(kind()).toBe('chat')
    expect(KINDS).toEqual(['chat', 'research', 'planning', 'project-plan', 'implementation', 'prototype', 'master'])
    for (const type of KINDS) expect(kind(type)).toBe(type)
    for (const type of ['orchestration', 'Chat', '', 'chat; rm', null, {}, ['chat']]) expect(() => kind(type as never)).toThrow('Unsupported thread type')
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
