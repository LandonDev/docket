import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { WorkspaceLink } from '@shared/contract-work-links'
import type { WorkspaceMeta } from '@shared/domain'
import type { Caller, WorkCtx } from '../modules'
import { setHostRead } from '../peer'
import { setLinksHost } from './host'
import { copiesFor, serveLinkAsk, setLink } from './index'
import { keySectorsOf, linked, linksLiveElsewhere, ONLY_HE_LINKS } from './rule'
import { addLink, allLinks, ensureLinksRows, replaceCopies } from './store'

const ws = (id: string, o: Partial<WorkspaceMeta> = {}): WorkspaceMeta => ({ id, name: id, path: `/w/${id}`, ...o }) as WorkspaceMeta

function mount(here = 'box', workspaces: WorkspaceMeta[] = [ws('job', { kind: 'work', sector: 'purdue', name: 'Purdue' }), ws('code', { name: 'Site', linkId: 'L1' })]) {
  const db = new DatabaseSync(':memory:')
  ensureLinksRows(db)
  const ctx = { db, host: here, log: () => {}, push: () => {} } as unknown as WorkCtx
  setLinksHost(ctx, { workspaces: () => workspaces, hostName: (id) => (id === 'box' ? 'The box' : id === 'mac' ? 'Mac' : id) })
  return { db, ctx }
}

const him: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }
const row = (o: Partial<WorkspaceLink> = {}): WorkspaceLink => ({
  id: 'r1',
  workHost: 'box',
  workWorkspaceId: 'job',
  workName: 'Purdue',
  workSector: 'purdue',
  codeHost: 'box',
  codeWorkspaceId: 'code',
  codeLinkId: 'L1',
  codeName: 'Site',
  madeAt: 1,
  ...o
})

describe('workspace links: the row and the rule', () => {
  it('a thread, a peer host or an MCP key never links; his press does', async () => {
    const { ctx, db } = mount()
    const params = { workWorkspaceId: 'job', code: { host: 'box', workspaceId: 'code' }, linked: true }
    for (const by of [
      { kind: 'model', caps: [], sessionId: 's1' },
      { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], peer: 'mac' },
      { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'mcp' },
      { kind: 'remote', caps: ['read'], audience: 'client' }
    ] as Caller[])
      await expect(setLink(ctx, params, by)).rejects.toThrow(ONLY_HE_LINKS)
    expect(allLinks(db)).toEqual([])
    const { links } = await setLink(ctx, params, him)
    expect(links).toMatchObject([{ workWorkspaceId: 'job', workSector: 'purdue', codeWorkspaceId: 'code', codeLinkId: 'L1', codeName: 'Site' }])
    await setLink(ctx, { ...params, linked: false }, him)
    expect(allLinks(db)).toEqual([])
  })

  it('a code workspace linked across hosts is one: a second press from its other copy changes nothing, and either id is linked', async () => {
    const { ctx, db } = mount()
    await setLink(ctx, { workWorkspaceId: 'job', code: { host: 'box', workspaceId: 'code' }, linked: true }, him)
    await setLink(ctx, { workWorkspaceId: 'job', code: { host: 'mac', workspaceId: 'mac-code', linkId: 'L1', name: 'Site' }, linked: true }, him)
    const rows = allLinks(db)
    expect(rows).toHaveLength(1)
    expect(linked(rows, { host: 'box', workspaceId: 'job' }, { host: 'mac', workspaceId: 'mac-code', linkId: 'L1' })).toBe(true)
    expect(linked(rows, { host: 'box', workspaceId: 'code', linkId: 'L1' }, { host: 'box', workspaceId: 'job' })).toBe(true)
    expect(linked(rows, { host: 'box', workspaceId: 'job' }, { host: 'mac', workspaceId: 'other', linkId: 'L2' })).toBe(false)
    // unlinked from the other copy, the one row goes
    await setLink(ctx, { workWorkspaceId: 'job', code: { host: 'mac', workspaceId: 'mac-code', linkId: 'L1' }, linked: false }, him)
    expect(allLinks(db)).toEqual([])
  })

  it('refuses a link that does not start from a job, or names a job as code', async () => {
    const { ctx } = mount()
    await expect(setLink(ctx, { workWorkspaceId: 'code', code: { host: 'box', workspaceId: 'job' }, linked: true }, him)).rejects.toThrow('Site is not a Work workspace')
    const two = mount('box', [ws('job', { kind: 'work', name: 'Purdue' }), ws('job2', { kind: 'work', name: 'Cosmic' })])
    await expect(setLink(two.ctx, { workWorkspaceId: 'job', code: { host: 'box', workspaceId: 'job2' }, linked: true }, him)).rejects.toThrow('Cosmic is a Work workspace')
  })

  it("on a code host, a set for a far job's links is refused with its host's name, offline or not", async () => {
    const { ctx, db } = mount('mac', [ws('mac-code', { name: 'Site', linkId: 'L1' })])
    replaceCopies(db, 'mac', 'box', [row()])
    const params = { workWorkspaceId: 'job', code: { host: 'mac', workspaceId: 'mac-code' }, linked: false }
    await expect(setLink(ctx, params, him)).rejects.toThrow(linksLiveElsewhere('Purdue', 'The box', true))
    expect(linksLiveElsewhere('Purdue', 'The box', true)).toBe('refused: links of Purdue live on The box; it is offline')
    setHostRead(ctx, { hosts: () => ['box'], read: async () => ({}) as never })
    await expect(setLink(ctx, params, him)).rejects.toThrow(linksLiveElsewhere('Purdue', 'The box', false))
  })

  it("a job's home answers every repo of a job that may name the asker's, one with no link id too, and no other job's", async () => {
    const { ctx, db } = mount()
    const link = (job: string, codeHost: string, repo: string, codeLinkId: string | null) =>
      addLink(db, { workHost: 'box', workWorkspaceId: job, workName: job, workSector: null, codeHost, codeWorkspaceId: repo, codeLinkId, codeName: repo })
    link('job', 'mac', 'mac-code', 'L1')
    link('job', 'pc', 'pc-code', null)
    link('job2', 'pc', 'other', null)
    const rows = (await serveLinkAsk(Object.assign(ctx, { enabled: () => true }), 'mac', { op: 'rows' }, new AbortController().signal)) as { codeWorkspaceId: string }[]
    expect(rows.map((r) => r.codeWorkspaceId).sort()).toEqual(['mac-code', 'pc-code'])
  })

  it('the code host keeps a copy of the rows of each job that names its workspaces, replaced at each pull', () => {
    const { ctx, db } = mount('mac', [ws('mac-code', { name: 'Site', linkId: 'L1' })])
    const host = { workspaces: () => [ws('mac-code', { linkId: 'L1' })] }
    const answered = [row(), row({ id: 'r2', codeWorkspaceId: 'x', codeLinkId: 'L9' }), row({ id: 'r3', workHost: 'pc' }), row({ id: 'r4', workWorkspaceId: 'job2', codeWorkspaceId: 'x', codeLinkId: 'L9' })]
    // the job's other repo comes along; a job that names nothing here does not
    const copies = copiesFor(ctx, host, 'box', answered)
    expect(copies.map((r) => r.id)).toEqual(['r1', 'r2'])
    expect(replaceCopies(db, 'mac', 'box', copies)).toBe(true)
    expect(replaceCopies(db, 'mac', 'box', copies)).toBe(false)
    expect(replaceCopies(db, 'mac', 'box', [])).toBe(true)
    expect(allLinks(db)).toEqual([])
    // a host never takes its own rows as a copy
    addLink(db, { workHost: 'mac', workWorkspaceId: 'j', workName: 'J', workSector: null, codeHost: 'mac', codeWorkspaceId: 'mac-code', codeLinkId: 'L1', codeName: 'Site' })
    expect(replaceCopies(db, 'mac', 'mac', [])).toBe(false)
    expect(allLinks(db)).toHaveLength(1)
  })

  it("a linked code workspace's key holds every job's sector and none of its own; with no link, its own stands", () => {
    const rows = [row(), row({ id: 'r2', workWorkspaceId: 'job2', workSector: 'cosmic' }), row({ id: 'r3', workWorkspaceId: 'job3', workSector: 'purdue' })]
    expect(keySectorsOf({ id: 'code', linkId: 'L1', sector: 'life', work: false }, rows, 'box')).toEqual(['cosmic', 'purdue'])
    // the same workspace's copy on the Mac, by its link id
    expect(keySectorsOf({ id: 'mac-code', linkId: 'L1', sector: null, work: false }, rows, 'mac')).toEqual(['cosmic', 'purdue'])
    expect(keySectorsOf({ id: 'other', sector: 'life', work: false }, rows, 'box')).toEqual(['life'])
    expect(keySectorsOf({ id: 'other', sector: null, work: false }, rows, 'box')).toEqual([])
    // a job's own key is its sector, whatever names it
    expect(keySectorsOf({ id: 'job', sector: 'purdue', work: true }, rows, 'box')).toEqual(['purdue'])
  })
})

it('does not add a rest row if the repo acquired a job since the proposal', async () => {
  const { ctx, db } = mount()
  const proposal = { id: 'p', index: 0, job: 'Purdue', sector: 'purdue', rest: true }
  const params = { workWorkspaceId: 'job', code: { host: 'box', workspaceId: 'code', name: 'Site', linkId: 'L1' }, linked: true }
  replaceCopies(db, 'box', 'mac', [row({ workHost: 'mac', workWorkspaceId: 'elsewhere' })])
  await expect(setLink(ctx, { ...params, proposal }, him)).rejects.toThrow('changed')
  expect(allLinks(db)).toHaveLength(1)
  db.close()
})

it('records only a grant created by the press, and Undo cannot revoke a replacement', async () => {
  const { ctx, db } = mount()
  const proposal = { id: 'p', index: 0, job: 'Purdue', sector: 'purdue', rest: false }
  const params = { workWorkspaceId: 'job', code: { host: 'box', workspaceId: 'code', name: 'Site', linkId: 'L1' }, linked: true }
  await expect(setLink(ctx, { ...params, proposal }, { kind: 'model', caps: [], sessionId: 's' })).rejects.toThrow(ONLY_HE_LINKS)
  await expect(setLink(ctx, { ...params, proposal: { ...proposal, job: 'Changed' } }, him)).rejects.toThrow('changed')
  const first = await setLink(ctx, { ...params, proposal }, him)
  const undo = first.links[0].id
  expect(first.receipts).toEqual([{ index: 0, grant: undo }])
  expect((await setLink(ctx, { ...params, proposal: { ...proposal, id: 'another' } }, him)).receipts).toEqual([])
  const remove = { ...params, proposal: { ...proposal, undo }, linked: false }
  expect((await setLink(ctx, remove, him)).links).toEqual([])
  await expect(setLink(ctx, { ...params, proposal }, him)).rejects.toThrow('changed')
  const replacement = await setLink(ctx, params, him)
  await expect(setLink(ctx, remove, him)).rejects.toThrow('changed')
  expect(allLinks(db)).toEqual(replacement.links)
  db.close()
})
