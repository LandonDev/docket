import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { FileBy } from './files'
import { judgeFile, serversBarred, type FileReach } from './threads'

const row = (o: Partial<SessionMeta>): SessionMeta => ({ id: 't', parentId: null, scope: 'code', cwd: '/x', ...o }) as SessionMeta

describe('which threads may use Servers', () => {
  const rows = new Map<string, SessionMeta>()
  const barred = (r: SessionMeta, managed = false): boolean => (rows.set(r.id, r), serversBarred(r, (id) => rows.get(id), managed))
  it('every plain thread and its subagents, and none on a computer someone else manages', () => {
    expect(barred(row({ id: 'plain' }))).toBe(false)
    expect(barred(row({ id: 'kid', parentId: 'plain' }))).toBe(false)
    expect(barred(row({ id: 'plain' }), true)).toBe(true)
  })
  it('none inside a fence that carries no job, nor a subagent of one', () => {
    const fenced = row({ id: 'fenced', linkFrom: { host: 'h', workspaceId: 'w', by: 'thread' } })
    expect(barred(fenced)).toBe(true)
    expect(barred(row({ id: 'under', parentId: 'fenced' }))).toBe(true)
  })
})

describe("a copy's files on this computer", () => {
  let root: string
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'dst-')))
    for (const d of ['managed', 'mine', 'his', 'history']) mkdirSync(join(root, d))
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  it('go as far as who asks may, and never to a key or the app’s data', () => {
    const reach: FileReach = {
      managed: () => [join(root, 'managed')], threadRoots: (id) => (id === 'gone' ? [] : [join(root, 'mine')]), fenced: (id) => id !== 'code',
      denied: [join(root, 'history')], secret: (p) => p.endsWith('id_ed25519'), holds: (p) => p === root
    }
    const may = (by: FileBy, ...at: string[]): boolean => {
      try {
        judgeFile(reach, join(root, ...at), by)
        return true
      } catch (err) {
        expect(err).toMatchObject({ code: 'no-permission' })
        return false
      }
    }
    const [desk, phone, code, job, gone] = [{ who: 'owner', wide: true }, { who: 'owner', wide: false }, { who: 'agent', sessionId: 'code' }, { who: 'agent', sessionId: 'job' }, { who: 'agent', sessionId: 'gone' }] as FileBy[]
    const table = (by: FileBy): boolean[] => ['managed', 'mine', 'his'].map((d) => may(by, d, 'f'))
    expect([desk, phone, code, job, gone].map(table)).toEqual([[true, true, true], [true, false, false], [true, true, false], [false, true, false], [false, false, false]])
    for (const by of [desk, phone, code, job]) expect([may(by, 'history', 'x'), may(by, 'mine', 'id_ed25519'), may(by)]).toEqual([false, false, false])
  })
})
