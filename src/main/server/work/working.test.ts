import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { CanvasItem, CanvasSource } from '@shared/work/canvas'
import { landedWorking } from '../historyImport'
import { WorkingKeeper, addonTouch, harnessEdits, parseWorking, refOf, type WorkingDeps, type WorkingTouch } from './working'

const row = (id: string, parentId: string | null, scope: 'work' | 'code' = 'work'): SessionMeta => ({ id, parentId, scope }) as SessionMeta
const sheet: CanvasSource = { at: 'lifeos', table: 'sheets', id: 'S1' }
const doc: CanvasSource = { at: 'file', host: 'box', path: '/w/Plan.tcdoc' }
const item = (id: string, kind: CanvasItem['kind'], source: CanvasSource): CanvasItem =>
  ({ id, sessionId: 'root', workspaceId: 'ws', kind, title: id, source, state: 'open', position: 0, rev: 0, createdAt: 0, updatedAt: 0 }) as CanvasItem

/** A host of rows, a stored column per row, a pane and what was published. */
function host(rows: SessionMeta[] = [row('root', null), row('kid', 'root'), row('grandkid', 'kid')]) {
  const sessions = new Map(rows.map((r) => [r.id, r]))
  const stored = new Map<string, string | null>()
  const pane: CanvasItem[] = []
  const published: string[][] = []
  let on = true
  let version = 0
  const deps: WorkingDeps = {
    session: (id) => sessions.get(id) ?? null,
    stored: (id) => stored.get(id) ?? null,
    store: (id, json) => void stored.set(id, json),
    version: () => version,
    paneOf: (id) => {
      let at = id
      while (sessions.get(at)?.parentId) at = sessions.get(at)!.parentId!
      return at
    },
    children: (id) => [...sessions.values()].filter((r) => r.parentId === id).map((r) => r.id),
    paneItems: () => pane,
    publish: (ids) => void published.push(ids),
    enabled: () => on,
    now: () => 1_000
  }
  return {
    deps,
    sessions,
    stored,
    pane,
    published,
    keeper: () => new WorkingKeeper(deps),
    off: () => void (on = false),
    bump: () => void (version += 1)
  }
}

describe("a Work subagent's record on its host", () => {
  it('keeps what a subagent touched and puts refs and kinds on its row, never a source', () => {
    const h = host()
    const k = h.keeper()
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    const working = k.working('kid')!
    expect(working.things).toEqual([{ ref: refOf('sheet', sheet), kind: 'sheet', effect: 'write' }])
    expect(JSON.stringify(working)).not.toContain('S1')
    expect(h.published).toEqual([['kid']])
    expect(JSON.parse(h.stored.get('kid')!)[0].source).toEqual(sheet)
  })

  it("finds the thing's item in the root's pane when it is seated there, and again when the pane's list changes", () => {
    const h = host()
    const k = h.keeper()
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    expect(k.working('kid')!.things[0].item).toBeUndefined()
    h.pane.push(item('i-sheet', 'sheet', sheet))
    k.paneChanged('root')
    expect(k.working('kid')!.things[0].item).toBe('i-sheet')
    expect(h.published).toEqual([['kid'], ['kid']])
    h.pane.length = 0
    k.paneChanged('root')
    expect(k.working('kid')!.things[0].item).toBeUndefined()
  })

  it("knows a thread's own item by its id", () => {
    const h = host()
    h.pane.push(item('mine', 'document', { at: 'thread' }))
    const k = h.keeper()
    k.touch('kid', { kind: 'document', source: { at: 'thread' }, item: 'mine', effect: 'write' })
    expect(k.working('kid')!.things[0].item).toBe('mine')
    k.touch('kid', { kind: 'document', source: { at: 'thread' }, effect: 'write' })
    expect(k.working('kid')!.things).toHaveLength(1)
  })

  it('publishes nothing for an equal report, and only the subagent that changed', () => {
    const h = host()
    const k = h.keeper()
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    k.touch('grandkid', { kind: 'file', source: doc, effect: 'read' })
    expect(h.published).toEqual([['kid'], ['grandkid']])
  })

  it('tells every touch to its listeners, an equal one too, with where it landed', () => {
    const h = host()
    h.pane.push(item('i-sheet', 'sheet', sheet))
    const k = h.keeper()
    const heard: WorkingTouch[] = []
    k.onTouch((t) => heard.push(t))
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    k.touch('kid', { kind: 'document', source: doc, effect: 'write' }, { block: 3 })
    k.touch('kid', { kind: 'document', source: doc, effect: 'write' }, { block: 4 })
    expect(heard.map((t) => [t.sessionId, t.pane, t.item ?? null, t.where ?? null])).toEqual([
      ['kid', 'root', 'i-sheet', null],
      ['kid', 'root', null, { block: 3 }],
      ['kid', 'root', null, { block: 4 }]
    ])
    expect(heard[0].at).toBe(1_000)
  })

  it('reads its record again after a restart, and resolves each ref to its thing', () => {
    const h = host()
    h.keeper().touch('kid', { kind: 'sheet', source: sheet, effect: 'suggest' })
    h.pane.push(item('i-sheet', 'sheet', sheet))
    const again = h.keeper()
    const ref = refOf('sheet', sheet)
    expect(again.working('kid')!.things).toEqual([{ ref, kind: 'sheet', item: 'i-sheet', effect: 'suggest' }])
    expect(again.thing('kid', ref)?.source).toEqual(sheet)
  })

  it('reads a row with no record as none, and drops what does not parse', () => {
    const h = host()
    expect(h.keeper().working('kid')).toBeNull()
    h.stored.set('kid', 'not json')
    expect(h.keeper().working('kid')).toBeNull()
    const good = { ref: 'r1', kind: 'sheet', effect: 'write', source: sheet }
    h.stored.set('kid', JSON.stringify([{ ref: 'bad', kind: 'nope', effect: 'write', source: sheet }, good, { ...good, ref: 'r2', source: { at: 'thread' } }]))
    expect(h.keeper().working('kid')!.things.map((t) => t.ref)).toEqual(['r1'])
  })

  it('reads every record again once a move or an import rewrote rows', () => {
    const h = host()
    const k = h.keeper()
    expect(k.working('kid')).toBeNull()
    h.stored.set('kid', JSON.stringify([{ ref: 'r1', kind: 'sheet', effect: 'write', source: sheet }]))
    expect(k.working('kid')).toBeNull()
    h.bump()
    expect(k.working('kid')!.things[0].ref).toBe('r1')
  })

  it('records nothing for a root, a code subagent, or a subagent whose parent row is not on this host', () => {
    const h = host([row('root', null), row('code', 'root', 'code'), row('far', 'elsewhere'), row('kid', 'root')])
    const k = h.keeper()
    for (const id of ['root', 'code', 'far']) k.touch(id, { kind: 'sheet', source: sheet, effect: 'write' })
    expect(h.stored.size).toBe(0)
    expect(h.published).toEqual([])
    expect(k.records('kid')).toBe(true)
    expect(k.records('far')).toBe(false)
  })

  it('records nothing while Work is off, and keeps what it had', () => {
    const h = host()
    const k = h.keeper()
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    h.off()
    k.touch('kid', { kind: 'file', source: doc, effect: 'write' })
    expect(k.working('kid')!.things.map((t) => t.kind)).toEqual(['sheet'])
  })

  it("keeps a copy's seat when its thing is touched again", () => {
    const h = host()
    const k = h.keeper()
    k.touch('kid', { kind: 'file', source: doc, effect: 'write' })
    const ref = refOf('file', doc)
    k.seated('kid', ref, 'i-copy', 5)
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    k.touch('kid', { kind: 'file', source: doc, effect: 'suggest' })
    expect(k.thing('kid', ref)).toMatchObject({ seat: 'i-copy', seatAt: 5, effect: 'suggest' })
  })

  it('forgets a deleted thread', () => {
    const h = host()
    const k = h.keeper()
    k.touch('kid', { kind: 'sheet', source: sheet, effect: 'write' })
    h.stored.delete('kid')
    k.forget(['kid'])
    expect(k.working('kid')).toBeNull()
  })

  it('gives one thing one ref across restarts, and refs that say nothing of their source', () => {
    expect(refOf('sheet', sheet)).toBe(refOf('sheet', { id: 'S1', table: 'sheets', at: 'lifeos' } as CanvasSource))
    expect(refOf('sheet', sheet)).not.toBe(refOf('document', sheet))
    expect(refOf('file', doc)).not.toContain('Plan')
    expect(refOf('document', { at: 'thread' }, 'a')).not.toBe(refOf('document', { at: 'thread' }, 'b'))
  })
})

describe('a record landing on another host', () => {
  it('keeps LifeOS rows, Google files and a thread\'s own items, and drops paths and other hosts\' things', () => {
    const kept = (source: CanvasSource) => ({ ref: refOf('sheet', source, 'i'), kind: 'sheet', effect: 'write', source, item: 'i' })
    const things = [
      kept(sheet),
      kept({ at: 'google', account: 'a', fileId: 'f', mime: 'x' }),
      kept({ at: 'thread' }),
      kept(doc),
      kept({ at: 'browser', host: 'mac', sessionId: 's' }),
      kept({ at: 'microsoft', host: 'mac', app: 'excel', name: 'B', ref: { kind: 'path', path: '/B.xlsx' } })
    ]
    const landed = parseWorking(landedWorking(JSON.stringify(things)))
    expect(landed.map((t) => t.source.at)).toEqual(['lifeos', 'google', 'thread'])
    expect(landedWorking(JSON.stringify([kept(doc)]))).toBeNull()
    expect(landedWorking(null)).toBeNull()
    expect(landedWorking('{')).toBeNull()
  })
})

describe("a LifeOS add-on call's answer (addonTouch)", () => {
  const answer = (body: unknown, isError = false) => ({ content: [{ type: 'text', text: typeof body === 'string' ? body : JSON.stringify(body) }], ...(isError ? { isError } : {}) })
  const outbox = (id: string): CanvasSource => ({ at: 'lifeos', table: 'outbox', id })

  it('reads a new draft, a rewrite and an update as a draft written, with its subject', () => {
    expect(addonTouch('draft_mail', answer({ id: 'o1', subject: 'Pay sheet', body: '…' }))).toEqual({ kind: 'mail', source: outbox('o1'), effect: 'write', title: 'Pay sheet' })
    expect(addonTouch('draft_mail', answer({ id: 'o2' }))).toEqual({ kind: 'mail', source: outbox('o2'), effect: 'write' })
    expect(addonTouch('update_mail_draft', answer({ id: 'o1', applied: true, round: 3, overruled: ['his words stand'] }))).toMatchObject({ source: outbox('o1'), effect: 'write' })
  })

  it('reads documents and sheets, a suggestion as one', () => {
    expect(addonTouch('add_doc', answer({ id: 'kd1' }))).toEqual({ kind: 'document', source: { at: 'lifeos', table: 'docs', id: 'kd1' }, effect: 'write' })
    expect(addonTouch('update_project_doc', answer({ updated: 'pd1', mode: 'branch' }))?.effect).toBe('suggest')
    expect(addonTouch('update_project_doc', answer({ updated: 'pd1', mode: 'direct' }))).toEqual({ kind: 'document', source: { at: 'lifeos', table: 'projectDocs', id: 'pd1' }, effect: 'write' })
    expect(addonTouch('write_sheet_range', answer({ id: 'S1', mode: 'suggest' }))?.effect).toBe('suggest')
    expect(addonTouch('write_sheet_range', answer({ id: 'S1', mode: 'direct' }))?.effect).toBe('write')
    expect(addonTouch('suggest_sheet_cells', answer({ id: 'S1' }))?.effect).toBe('suggest')
  })

  it('records nothing for an error, an answer with no id, one it cannot read, or another tool', () => {
    expect(addonTouch('draft_mail', answer('A second reply in this thread is refused', true))).toBeNull()
    expect(addonTouch('draft_mail', answer({ subject: 'no id' }))).toBeNull()
    expect(addonTouch('draft_mail', answer('not json'))).toBeNull()
    expect(addonTouch('draft_mail', answer([1, 2]))).toBeNull()
    expect(addonTouch('draft_mail', { content: [] })).toBeNull()
    expect(addonTouch('send_mail', answer({ id: 'o1' }))).toBeNull()
  })

  it("is the subagent's draft, found in the pane whether the mail watcher seats it before or after, and not once he closed it", () => {
    const after = host()
    const k = after.keeper()
    k.touch('kid', addonTouch('draft_mail', answer({ id: 'o1', subject: 'Pay sheet' }))!)
    expect(k.working('kid')!.things[0]).toMatchObject({ kind: 'mail', effect: 'write' })
    expect(k.working('kid')!.things[0].item).toBeUndefined()
    after.pane.push(item('i-draft', 'mail', outbox('o1')))
    k.paneChanged('root')
    expect(k.working('kid')!.things[0].item).toBe('i-draft')
    after.pane.length = 0
    k.paneChanged('root')
    expect(k.working('kid')!.things[0].item).toBeUndefined()
    const before = host()
    before.pane.push(item('i-draft', 'mail', outbox('o1')))
    const k2 = before.keeper()
    k2.touch('kid', addonTouch('update_mail_draft', answer({ id: 'o1', applied: true }))!)
    expect(k2.working('kid')!.things[0].item).toBe('i-draft')
  })
})

describe("a harness's own edit in the job's folder (harnessEdits)", () => {
  it('keeps a file inside the folder that a pane can show, and nothing outside it or of no kind', () => {
    expect(harnessEdits('/w/Purdue', ['/w/Purdue/Plan.md', 'notes/Budget.xlsx', '/w/Purdue/../Other/x.md', '/elsewhere/y.md', '/w/Purdue/run.sh'])).toEqual([
      { path: '/w/Purdue/Plan.md', name: 'Plan.md', kind: 'document' },
      { path: '/w/Purdue/notes/Budget.xlsx', name: 'Budget.xlsx', kind: 'sheet' }
    ])
    expect(harnessEdits('/w/Purdue', ['/w/PurdueX/a.md'])).toEqual([])
  })
})
