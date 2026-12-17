import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkspaceMeta } from '@shared/domain'
import { openDb, Store } from '../../db'
import { ensureBindings, ownerTag, saveBinding } from '../lifeos/bindings'
import { claimPass, jobsOn, secondCopies } from './rule'
import { HomeStore, localJobs } from './store'

const row = (id: string, fields: Partial<WorkspaceMeta> = {}): WorkspaceMeta =>
  ({ id, kind: 'work', name: 'Purdue', sector: 'purdue', path: '/' + id, git: false, createdAt: 1, ...fields })
const box = { home: 'box', name: 'The box' }
const mac = { home: 'mac', name: 'Mini' }
const sector = 's_' + 'a'.repeat(24)
const account = { issuer: 'here', ownerId: 'owner', session: 'session' }
let db: ReturnType<typeof openDb>
let store: Store

beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
})
afterEach(() => db.close())

describe('one home per sector', () => {
  it('seeds the box on boot, keeps the winner across restarts and names it on refusal', () => {
    store.insertWorkspace(row('p'))
    const map = new HomeStore(db, 'box', box.name, store.listWorkspaces())
    expect(map.claim({ ...mac, sector: 'purdue' })).toEqual({ ok: false, error: 'refused: the job for purdue already lives on The box.' })
    const next = { ...mac, sector: 'life' }
    expect(map.claim(next)).toEqual({ ok: true, row: next })
    expect(map.claim(next)).toEqual({ ok: true, row: next })
    const reopened = new HomeStore(db, 'box', box.name, [row('life', { sector: 'life' })])
    expect(reopened.list()).toEqual([next, { ...box, sector: 'purdue' }])
    expect(reopened.claim({ ...box, sector: 'life' })).toMatchObject({ ok: false, error: expect.stringContaining('Mini') })
  })

  it('names the computer as it is now and keeps the stored name when it goes away', () => {
    let name: string | null = 'Renamed box'
    const map = new HomeStore(db, 'box', box.name, [row('p')], () => name)
    expect(map.claim({ ...mac, sector: 'purdue' })).toMatchObject({ ok: false, error: expect.stringContaining('Renamed box') })
    name = null
    expect(map.list()[0].name).toBe(box.name)
  })

  it('keeps home marks on Work alone, and ignores stand-ins, unbound rows and code with a sector', () => {
    store.insertWorkspace(row('stand', { home: 'mac' }))
    store.insertWorkspace(row('code', { kind: 'code', home: 'mac' }))
    store.insertWorkspace(row('none', { sector: null }))
    const rows = store.listWorkspaces()
    expect(rows.map(w => w.home)).toEqual(['mac', undefined, undefined])
    expect(new HomeStore(db, 'box', box.name, rows).list()).toEqual([])
  })

  it('reports a second copy even before the home appears in the scan and never changes it', () => {
    const rows = Object.freeze([Object.freeze(row('p2', { linkId: 'wl_old', name: 'Different name' })), row('other', { sector: 'life' })])
    const copies = jobsOn('mini', rows, () => undefined)
    const jobs = [...copies, ...jobsOn('box', [row('p')], () => undefined)]
    const before = structuredClone(jobs)
    expect(claimPass('box', box.name, [], jobs)).toEqual({
      seeds: [{ ...box, sector: 'purdue' }],
      copies: [{ computer: 'mini', workspaceId: 'p2', sector: 'purdue', home: 'box' }]
    })
    expect(jobs).toEqual(before)
  })

  it('matches custom jobs by the stored issuer and owner, never by key alone', () => {
    ensureBindings(db)
    store.insertWorkspace(row('job', { sector }))
    saveBinding(db, 'job', sector, account)
    const rows = store.listWorkspaces()
    const map = new HomeStore(db, 'box', box.name, rows)
    const sectorOwner = ownerTag(account)
    expect(map.list()).toEqual([{ ...box, sector, sectorOwner }])
    expect(map.claim({ ...mac, sector })).toMatchObject({ ok: false })
    expect(map.claim({ ...box, sector, sectorOwner: ownerTag({ ...account, issuer: 'elsewhere' }) })).toMatchObject({ ok: false })
    const copies = localJobs(db, 'mini', rows)
    expect(secondCopies(map.list(), copies)).toHaveLength(1)
    expect(secondCopies(map.list(), [{ ...copies[0], sectorOwner: undefined }, { ...copies[0], sectorOwner: 'other' }])).toEqual([])
  })
})
