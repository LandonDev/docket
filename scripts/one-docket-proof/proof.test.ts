import { describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { merge } from './dump.mjs'
import { belongs, skipSetup } from './window.mjs'
import { settle, space } from './data.mjs'
import { verify } from './bridge.mjs'

describe('box proof', () => {
  it('fails closed if df fails or reports under ten GiB', () => {
    const minimum = 10 * 1024 ** 3
    expect(() => space(minimum)).not.toThrow()
    for (const n of [NaN, 0, minimum - 1]) expect(() => space(n)).toThrow()
  })

  it('removes pending work and dials, keeps keys and maps only local links', () => {
    const db = new DatabaseSync(':memory:')
    const clear = [
      'resume_after_boot',
      'owed_starts',
      'saved_queues',
      'parked_reports',
      'limit_stops',
      'limit_resumes',
      'remote_pairings',
      'remote_sessions',
      'remote_push_activities',
      'remote_push'
    ]
    for (const t of [...clear, 'remote_keys'])
      db.exec(`CREATE TABLE ${t}(id); INSERT INTO ${t} VALUES(1);`)
    db.exec(`CREATE TABLE work_routines(enabled); INSERT INTO work_routines VALUES(1);
      CREATE TABLE sessions(status,busy_since,owes_first);
      INSERT INTO sessions VALUES('running',1,1),('starting',1,0),('watching',1,0),('waiting',1,0),('queued',1,0),('idle',NULL,0);
      CREATE TABLE settings(key); INSERT INTO settings VALUES('remote.environments.a'),('remote.publicOrigin'),('work.enabled');
      CREATE TABLE work_links_rows(work_host,code_host,sector_owner);
      INSERT INTO work_links_rows VALUES('box','other','box'),('other','box',NULL);`)
    settle(db, 'box', 'copy')
    settle(db, 'box', 'copy')
    for (const t of clear) expect(db.prepare('SELECT * FROM ' + t).all()).toHaveLength(0)
    expect(db.prepare('SELECT * FROM remote_keys').all()).toHaveLength(1)
    expect(
      db
        .prepare(
          "SELECT * FROM sessions WHERE status='stopped' AND busy_since IS NULL AND owes_first=0"
        )
        .all()
    ).toHaveLength(5)
    expect(db.prepare("SELECT * FROM sessions WHERE status='idle'").all()).toHaveLength(1)
    expect(db.prepare('SELECT * FROM work_routines').get()).toEqual({ enabled: 0 })
    expect(db.prepare('SELECT key FROM settings').all()).toEqual([{ key: 'work.enabled' }])
    expect(db.prepare('SELECT * FROM work_links_rows').all()).toEqual([
      { work_host: 'copy', code_host: 'other', sector_owner: 'copy' },
      { work_host: 'other', code_host: 'copy', sector_owner: null }
    ])
    db.close()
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
