import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hostRoads, replaceLink } from './identityReplace'

let dir: string
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const STAMP = 'c'.repeat(64)

describe('hostRoads', () => {
  it('lists the hosts this data holds a plain key for, never a sealed one', () => {
    dir = mkdtempSync(join(tmpdir(), 'replace-'))
    const path = join(dir, 'docket.db')
    const db = new DatabaseSync(path)
    db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
    put.run('remote.environments.env_box', JSON.stringify({ name: 'The box', key: 'tc_k.s', routes: [{ url: 'wss://box.example/ws', kind: 'tunnel' }], addedAt: 1 }))
    put.run('remote.environments.env_given', JSON.stringify({ name: 'Given', sealed: true, routes: [{ url: 'wss://other.example/ws', kind: 'tunnel' }], addedAt: 2 }))
    db.close()
    expect(hostRoads(path)).toEqual([{ name: 'The box', key: 'tc_k.s', urls: ['wss://box.example/ws'] }])
  })

  it('has none where the database cannot be read', () => {
    dir = mkdtempSync(join(tmpdir(), 'replace-'))
    expect(hostRoads(join(dir, 'missing.db'))).toEqual([])
  })
})

describe('replaceLink', () => {
  const me = { environmentId: 'env_aaaaaaaaaaaaaaaaaaaaaa', hardware: STAMP, model: 'Mac16,5', name: 'MacBook Pro' }

  it('is null with no road', () => {
    dir = mkdtempSync(join(tmpdir(), 'replace-'))
    expect(replaceLink([], me)).toBeNull()
  })

  it('asks each route in turn until one answers, with this machine’s stamp', async () => {
    dir = mkdtempSync(join(tmpdir(), 'replace-'))
    const calls: [string, string, unknown][] = []
    const link = replaceLink([{ name: 'box', key: 'k', urls: ['wss://a/ws', 'wss://b/ws'] }], me, async (url, _key, method, params) => {
      calls.push([url, method, params])
      if (url === 'wss://a/ws') throw new Error('offline')
      return method === 'identity.replace.state' ? { state: 'waiting' } : { state: 'waiting' }
    })!
    expect(await link.state()).toBe('waiting')
    await link.request()
    expect(calls.map(([url, method]) => `${url} ${method}`)).toEqual([
      'wss://a/ws identity.replace.state',
      'wss://b/ws identity.replace.state',
      'wss://a/ws identity.replace.request',
      'wss://b/ws identity.replace.request'
    ])
    expect(calls[3][2]).toEqual({ environmentId: me.environmentId, hardware: STAMP, model: 'Mac16,5', name: 'MacBook Pro' })
  })

  it('throws the last failure when no host answers', async () => {
    dir = mkdtempSync(join(tmpdir(), 'replace-'))
    const link = replaceLink([{ name: 'box', key: 'k', urls: ['wss://a/ws'] }], me, async () => {
      throw new Error('offline')
    })!
    await expect(link.request()).rejects.toThrow('offline')
  })
})
