import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetUnsavedHosts, readBootMirror } from './bootMirror'
import { openDb, Store } from './server/db'
import { LaunchSnapshotWriter, launchSnapshotPath, paintsBeforeServer, readLaunchSnapshot } from './launchSnapshot'
import { LaunchMirror } from './server/launchMirror'

let dir: string
/** The writer left open by `seeded`: its -wal and -shm are there, as after an app that quit without a clean close. */
let writer: ReturnType<typeof openDb> | null = null
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-boot-mirror-'))
})
afterEach(() => {
  writer?.close()
  writer = null
  rmSync(dir, { recursive: true, force: true })
})

const summary = (id: string, updatedAt: number) => ({ id, archived: false, updatedAt, title: id })

async function seeded(o: { workOn?: boolean; close?: boolean } = {}): Promise<string> {
  const path = join(dir, 'docket.db')
  const db = openDb(path)
  const store = new Store(db)
  const mirror = new LaunchMirror(db)
  await mirror.write({ environmentId: 'local', full: true, upserts: [summary('a', 1), summary('b', 2)], removed: [], workspaces: [], projects: [], cursor: { seq: 7, generation: 'g1' } })
  await mirror.write({ environmentId: 'env_gone', full: true, upserts: [summary('c', 3)], removed: [], workspaces: [], projects: [], cursor: null })
  if (o.workOn) store.setSetting('work', JSON.stringify({ enabled: true }))
  if (o.close) db.close()
  else writer = db
  return path
}

describe('the boot read of the launch mirror', () => {
  it('answers the mirror of every saved host through a read-only connection, newest first, before the server opens the file', async () => {
    const path = await seeded()
    const opened: { readOnly?: boolean }[] = []
    const read = readBootMirror(path, (p) => {
      const options = { readOnly: true }
      opened.push(options)
      return new DatabaseSync(p, options)
    })
    expect(opened).toEqual([{ readOnly: true }])
    expect(read.workOn).toBe(false)
    expect(read.snapshot?.environments).toEqual([])
    // a host no longer saved is left out of the answer, and left in the file for the server to forget
    expect(read.snapshot?.hosts.map((h) => [h.environmentId, h.sessions.map((s) => s.id), h.cursor])).toEqual([['local', ['b', 'a'], { seq: 7, generation: 'g1' }]])
    const db = openDb(path)
    expect(new LaunchMirror(db).hostIds().sort()).toEqual(['env_gone', 'local'])
    db.close()
  })

  it('lists a far computer after the box it rides while the box is saved, and the server keeps it only then (C4)', async () => {
    const path = join(dir, 'docket.db')
    const db = openDb(path)
    const store = new Store(db)
    const mirror = new LaunchMirror(db)
    const routes = [{ url: 'wss://box.example/ws', kind: 'tunnel' as const }]
    store.setSetting('remote.environments.env_box', JSON.stringify({ name: 'The box', key: 'tc_k.s', routes, addedAt: 1 }))
    await mirror.write({ environmentId: 'env_mini', environment: { id: 'env_mini', name: 'Mac mini', routes, via: 'env_box', platform: 'darwin' }, full: true, upserts: [summary('m', 4)], cursor: null })
    // A write that names another id, or no box, carries no environment.
    await mirror.write({ environmentId: 'env_pc', environment: { id: 'env_other', name: 'PC', routes, via: 'env_box' }, full: true, upserts: [], cursor: null })
    await mirror.write({ environmentId: 'env_lone', environment: { id: 'env_lone', name: 'Lone', routes }, full: true, upserts: [], cursor: null })
    writer = db
    const read = readBootMirror(path)
    expect(read.snapshot?.environments.map((e) => [e.id, e.via ?? null])).toEqual([['env_box', null], ['env_mini', 'env_box']])
    expect(read.snapshot?.hosts.map((h) => h.environmentId)).toEqual(['env_mini'])
    expect(forgetUnsavedHosts(mirror, () => ['local', 'env_box'])).toBe(true)
    expect(mirror.hostIds()).toEqual(['env_mini'])
    expect(forgetUnsavedHosts(mirror, () => ['local'])).toBe(true)
    expect(mirror.hostIds()).toEqual([])
  })

  it('a boot after a crash paints from the file’s layouts and the database’s list; after a clean quit, from the file alone', async () => {
    const path = await seeded()
    const mirror = new LaunchMirror(writer!)
    const timers: (() => void)[] = []
    const file = new LaunchSnapshotWriter({
      path: launchSnapshotPath(dir),
      collect: (whole) => ({ v: 1, version: '1', workOn: false, mirror: whole ? mirror.snapshot([]) : null, windows: { main: '{"tabs":[]}' }, threads: [] }),
      setTimer: (fn) => (timers.push(fn), {}),
      clearTimer: () => {}
    })
    file.touch()
    timers[0]!()
    // killed here: the write-ahead log is still there
    const crashed = readLaunchSnapshot(dir, '1')
    const fromDatabase = readBootMirror(path).snapshot
    expect(crashed?.mirror).toBeNull()
    expect(fromDatabase?.hosts[0]?.sessions.map((s) => s.id)).toEqual(['b', 'a'])
    expect(paintsBeforeServer(crashed, fromDatabase)).toBe(true)
    // quit instead: the database closes clean and answers nothing, and the file has the list
    file.finish()
    writer!.close()
    writer = null
    expect(readBootMirror(path).snapshot).toBeNull()
    expect(readLaunchSnapshot(dir, '1')?.mirror).toEqual(fromDatabase)
  })

  it('says whether Work is on for this host, so its code loads at once only then', async () => {
    expect(readBootMirror(await seeded({ workOn: true })).workOn).toBe(true)
  })

  it('a first launch has nothing to read: no snapshot, nothing made', () => {
    const path = join(dir, 'docket.db')
    expect(readBootMirror(path)).toEqual({ snapshot: null, workOn: false })
    expect(() => statSync(path)).toThrow()
  })

  it('a database with no mirror tables yet answers no snapshot, and the window waits for the server', () => {
    const path = join(dir, 'docket.db')
    writer = openDb(path)
    expect(readBootMirror(path).snapshot).toBeNull()
  })

  it('forgetting the hosts no longer saved is best effort: a failed delete returns false and throws nothing', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    let asked = 0
    const failing = { forgetExcept: () => { asked++; throw new Error('database is locked') } }
    expect(forgetUnsavedHosts(failing, () => ['local'])).toBe(false)
    expect(asked).toBe(1)
    const kept: string[][] = []
    expect(forgetUnsavedHosts({ forgetExcept: (keep) => void kept.push([...keep]) }, () => ['local', 'env_box'])).toBe(true)
    expect(kept).toEqual([['local', 'env_box']])
    errors.mockRestore()
  })

  it('a WAL file closed cleanly, its -wal and -shm gone, is not opened: no snapshot, and no new file beside it', async () => {
    const path = await seeded({ close: true })
    const before = readdirSync(dir).sort()
    expect(before.filter((name) => name.startsWith('docket.db'))).toEqual(['docket.db'])
    let opened = 0
    expect(readBootMirror(path, (p) => (opened++, new DatabaseSync(p, { readOnly: true })))).toEqual({ snapshot: null, workOn: false })
    expect(opened).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(before)
  })
})

