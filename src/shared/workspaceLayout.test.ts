import { expect, it } from 'vitest'
import { mergeWorkspaceLayout as merge, parseWorkspaceLayout, WorkspaceLayoutSchema } from './workspaceLayout'

const yes = { at: 10, value: true }
const no = { at: 12, value: false }
const job = 'job:abc'

it('keeps the latest order, visibility and each individual star, including removals', () => {
  const a = { order: { at: 8, value: [job] }, workspaces: { [job]: { hidden: no, favorites: { mail: yes, tasks: yes } } } }
  const b = { order: { at: 11, value: [] }, workspaces: { [job]: { hidden: yes, favorites: { mail: no, files: yes } }, chats: { hidden: yes } } }
  const result = merge(a, b)
  expect(result).toEqual({
    order: b.order,
    workspaces: { [job]: { hidden: no, favorites: { mail: no, tasks: yes, files: yes } }, chats: { hidden: yes } }
  })
  expect(merge(b, a)).toEqual(result)
  expect(merge(result, a)).toBe(result)
  expect(merge(result, JSON.parse(JSON.stringify(result)))).toBe(result)
  expect(a.workspaces[job].favorites.mail).toBe(yes)
})

it('breaks equal-time ties the same way at both ends', () => {
  const a = { order: { at: 8, value: [job] }, workspaces: { chats: { hidden: yes } } }
  const b = { order: { at: 8, value: ['chats'] }, workspaces: { chats: { hidden: { ...yes, value: false } } } }
  expect(merge(a, b)).toEqual(merge(b, a))
  for (const id of ['code:local:w', 'job:web:w']) {
    expect(WorkspaceLayoutSchema.safeParse({ order: { at: 5, value: [id] } }).success).toBe(false)
    expect(WorkspaceLayoutSchema.safeParse({ workspaces: { [id]: { hidden: yes } } }).success).toBe(false)
  }
})

it('rejects malformed writes and recovers intact rows from storage', () => {
  const bad = { order: { at: 1, value: [job, job] }, workspaces: {
    [job]: { favorites: { mail: yes } }, chats: { hidden: { at: -1, value: false } }, unknown: { hidden: yes }
  } }
  expect(WorkspaceLayoutSchema.safeParse(bad).success).toBe(false)
  expect(parseWorkspaceLayout(bad)).toEqual({ workspaces: { [job]: { favorites: { mail: yes } } } })
  expect(parseWorkspaceLayout(null)).toEqual({})
  expect(WorkspaceLayoutSchema.safeParse({ workspaces: { [job]: { favorites: { constructor: yes } } } }).success).toBe(false)
})

it('uses the newest stamp for the 90-day boundary and keeps active fields regardless of age', () => {
  const age = 90 * 86_400_000
  const old = { workspaces: { [job]: { hidden: no, favorites: { mail: yes, files: no } }, chats: { hidden: no } } }
  const exactly = { order: { at: no.at + age, value: [job] } }
  expect(merge(old, exactly).workspaces).toEqual(old.workspaces)
  const later = { order: { at: no.at + age + 1, value: [job] } }
  const clean = merge(old, later)
  expect(clean).toEqual({ ...later, workspaces: { [job]: { favorites: { mail: yes } } } })
  expect(merge(later, old)).toEqual(clean)
  expect(merge(clean, old)).toBe(clean)
  expect(parseWorkspaceLayout({ ...later, ...old })).toEqual(clean)
  const recent = { workspaces: { workChats: { favorites: { mail: { at: later.order.at, value: true } } } } }
  expect(merge(old, recent).workspaces?.chats).toBeUndefined()
})

it('keeps a star for an equal-time choice', () => {
  const star = { workspaces: { [job]: { favorites: { mail: yes } } } }
  const removed = { workspaces: { [job]: { favorites: { mail: { ...yes, value: false } } } } }
  expect(merge(star, removed)).toEqual(star)
  expect(merge(removed, star)).toEqual(star)
})

it('bounds received records and retains the same most recent rows after a union in either direction', () => {
  const keys = Array.from({ length: 513 }, (_, i) => 'job:' + i)
  const rows = (ids: string[]) => Object.fromEntries(ids.map(id => [id, { hidden: yes }]))
  expect(WorkspaceLayoutSchema.safeParse({ order: { value: keys, at: 1 } }).success).toBe(false)
  expect(WorkspaceLayoutSchema.safeParse({ workspaces: rows(keys) }).success).toBe(false)
  const a = { workspaces: rows(keys.slice(0, 512)) }
  const b = { workspaces: { 'job:z': { hidden: no } } }
  const merged = merge(a, b)
  expect(merged).toEqual(merge(b, a))
  expect(merged.workspaces?.['job:z']).toEqual({ hidden: no })
  expect(Object.keys(merged.workspaces!)).toHaveLength(512)
  expect(WorkspaceLayoutSchema.safeParse(merged).success).toBe(true)
})

it('converges after exchanging retained fields even when only one merge order evicted a row', () => {
  const active = { hidden: { at: 20, value: true } }
  const filler = Object.fromEntries(Array.from({ length: 511 }, (_, i) => ['job:' + i, active]))
  const a = { workspaces: { ...filler, [job]: { hidden: yes } } }
  const b = { workspaces: { chats: active } }
  const c = { workspaces: { [job]: { favorites: { files: { at: 30, value: true } } } } }
  const first = merge(merge(a, b), c)
  const second = merge(a, merge(b, c))
  const third = merge(merge(c, a), b)
  expect(first.workspaces?.[job]).toEqual(c.workspaces[job])
  expect(second.workspaces?.[job]?.hidden).toEqual(yes)
  const final = merge(merge(first, second), third)
  expect(final.workspaces?.[job]).toEqual({ ...c.workspaces[job], hidden: yes })
  expect(Object.keys(final.workspaces!)).toHaveLength(512)
  for (const local of [first, second, third]) {
    expect(merge(local, final)).toEqual(final)
    expect(merge(final, local)).toBe(final)
  }
})

it('bounds saved link history, rejects window IDs and merges departures by time', () => {
  const wire = 'code:pc:w'
  const association = { at: 10, value: 'code:wl_first' }
  const prior = { links: { [wire]: association } }
  const removed = { links: { [wire]: { at: 11, value: null } } }
  expect(merge(prior, removed)).toEqual(removed)
  expect(merge(removed, prior)).toBe(removed)
  expect(parseWorkspaceLayout(prior, false, 9)).toEqual({})
  expect(merge(removed, { order: { at: 12 + 90 * 86_400_000, value: [] } }).links).toBeUndefined()
  for (const id of ['code:local:w', 'code:web:w', 'job:pc:w', 'code:wl_other']) {
    expect(WorkspaceLayoutSchema.safeParse({ links: { [id]: association } }).success).toBe(false)
  }
  const links = Object.fromEntries(Array.from({ length: 513 }, (_, i) => ['code:pc:' + i, association]))
  expect(WorkspaceLayoutSchema.safeParse({ links }).success).toBe(false)
  expect(Object.keys(parseWorkspaceLayout({ links }).links!)).toHaveLength(512)
})

it('merges colour and mascot separately and keeps a reset after compacting a hidden flag', () => {
  const a = { workspaces: { [job]: { color: { value: '#abc123', at: 30 }, mascot: { value: 'ghost', at: 10 }, hidden: no } } }
  const b = { workspaces: { [job]: { color: { value: 3, at: 20 }, mascot: { value: null, at: 40 } } } }
  const result = merge(a, b)
  expect(result).toEqual(merge(b, a))
  expect(result.workspaces?.[job]).toMatchObject({ color: a.workspaces[job].color, mascot: b.workspaces[job].mascot })
  const aged = merge(result, { order: { at: 1e12, value: [job] } })
  expect(aged.workspaces?.[job]).toEqual({ color: a.workspaces[job].color, mascot: b.workspaces[job].mascot })
  expect(merge(aged, a)).toBe(aged)
  expect(parseWorkspaceLayout(aged, false, 35).workspaces?.[job]).toEqual({ color: a.workspaces[job].color })
})

it('keeps a project colour an older release stored: it parses, merges and syncs, though no window reads it', () => {
  const repo = 'code:wl_first'
  const old = { workspaces: { [repo]: { color: { value: 7, at: 30 }, mascot: { value: 'ghost', at: 10 } }, [job]: { color: { value: '#abc123', at: 5 } } } }
  expect(WorkspaceLayoutSchema.safeParse(old).success).toBe(true)
  expect(parseWorkspaceLayout(old)).toEqual(old)
  // A newer computer writes the mascot alone; the stored colour rides through the merge either way round.
  const newer = { workspaces: { [repo]: { mascot: { value: 'cat', at: 40 } } } }
  const result = merge(old, newer)
  expect(result).toEqual(merge(newer, old))
  expect(result.workspaces?.[repo]).toEqual({ color: old.workspaces[repo].color, mascot: newer.workspaces[repo].mascot })
  expect(result.workspaces?.[job]).toEqual(old.workspaces[job])
})

it('rejects paths and invalid colours on the layout wire', () => {
  for (const [field, value] of [['mascot', '/tmp/icon'], ['color', 'red'], ['color', 99]]) {
    expect(WorkspaceLayoutSchema.safeParse({ workspaces: { [job]: { [field]: { value, at: 10 } } } }).success).toBe(false)
  }
})

it('keeps the newest light or dark choice per workspace and drops a future one', () => {
  const a = { workspaces: { [job]: { scheme: { value: 'light' as const, at: 30 } } } }
  const b = { workspaces: { [job]: { scheme: { value: 'dark' as const, at: 20 }, hidden: no } } }
  const result = merge(a, b)
  expect(result).toEqual(merge(b, a))
  expect(result.workspaces?.[job]?.scheme).toEqual(a.workspaces[job].scheme)
  expect(merge(result, merge({}, { order: { at: 1e12, value: [job] } })).workspaces?.[job]).toEqual({ scheme: a.workspaces[job].scheme })
  expect(parseWorkspaceLayout(a, false, 25).workspaces).toBeUndefined()
  expect(WorkspaceLayoutSchema.safeParse({ workspaces: { [job]: { scheme: { value: 'dim', at: 10 } } } }).success).toBe(false)
})

it('carries a closed limit line by its newest close, bounds them and drops what is malformed or long over', () => {
  const day = 86_400_000
  const a = { notices: { 'limit:claude:personal': { at: 10, value: '[false,5,"t1"]' } } }
  const b = { notices: { 'limit:claude:personal': { at: 12, value: '[true,null,"t1"]' }, 'limit:codex:work': { at: 11, value: '[false,7,"t2"]' } } }
  const result = merge(a, b)
  expect(result).toEqual(b)
  expect(merge(b, a)).toEqual(result)
  expect(merge(result, JSON.parse(JSON.stringify(result)))).toBe(result)
  expect(WorkspaceLayoutSchema.safeParse(result).success).toBe(true)
  expect(parseWorkspaceLayout({ notices: {
    'limit:claude:personal': { at: 10, value: 'x' }, update: { at: 10, value: 'x' }, watch: { at: 10, value: 'x' },
    signIn: { at: 10, value: 'codex' }, 'limit:late': { at: 99, value: 'x' }, 'limit:empty': { at: 10, value: '' },
    'limit:long': { at: 10, value: 'x'.repeat(8193) }
  } }, false, 50)).toEqual({ notices: { 'limit:claude:personal': { at: 10, value: 'x' } } })
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`limit:claude:${i}`, { at: i + 1, value: 'x' }]))
  const kept = Object.keys(merge({}, { notices: many }).notices ?? {})
  expect(kept).toHaveLength(32)
  expect(kept).toContain('limit:claude:39')
  expect(kept).not.toContain('limit:claude:7')
  const old = { notices: { 'limit:claude:old': { at: 1, value: 'x' } }, order: { at: 91 * day, value: [job] } }
  expect(merge({}, old)).toEqual({ order: old.order })
})

it("carries a tab's side column: the newest order and the newest folds, each alone, and a record without them changes neither", () => {
  const place = 'code:wl_1'
  const row = (fields: object) => parseWorkspaceLayout({ workspaces: { [job]: fields } })
  const mine = row({ places: { value: [place, job], at: 10 }, folds: { value: { [place]: 'running' }, at: 10 } })
  expect(mine.workspaces?.[job]).toEqual({ places: { value: [place, job], at: 10 }, folds: { value: { [place]: 'running' }, at: 10 } })
  // A computer that does not know the fields sends the row without them: its hidden flag joins, they stay.
  const old = row({ hidden: { value: true, at: 20 } })
  const merged = merge(mine, old)
  expect(merged.workspaces?.[job]).toMatchObject({ hidden: { value: true, at: 20 }, places: { at: 10 }, folds: { value: { [place]: 'running' } } })
  expect(merge(old, mine)).toEqual(merged)
  // A replay is the same object, so neither a socket nor a window echoes it.
  expect(merge(merged, mine)).toBe(merged)
  // Each field has its own clock: a newer fold leaves the order, an older order loses.
  const later = merge(merged, row({ folds: { value: { [place]: 'closed', [job]: 'open' }, at: 30 }, places: { value: [job], at: 5 } }))
  expect(later.workspaces?.[job]).toMatchObject({ folds: { value: { [place]: 'closed', [job]: 'open' }, at: 30 }, places: { value: [place, job], at: 10 } })
  // A row that holds only these is kept through compaction.
  expect(row({ folds: { value: { [place]: 'closed' }, at: 1 } }).workspaces?.[job]?.folds?.value).toEqual({ [place]: 'closed' })
  // One bad entry is dropped alone: a fold this build does not know, a place no other computer can name, a kind
  // of key a newer computer added, a place listed twice. The rest of the field stays, and the rest of the row.
  const lenient = row({
    hidden: { value: true, at: 3 },
    folds: { value: { [place]: 'half', [job]: 'open', 'project:new': 'closed', 'code:local:w': 'closed' }, at: 1 },
    places: { value: [place, 'project:new', place, 'code:local:w', job], at: 2 }
  })
  expect(lenient.workspaces?.[job]).toEqual({
    hidden: { value: true, at: 3 }, folds: { value: { [job]: 'open' }, at: 1 }, places: { value: [place, job], at: 2 }
  })
  // A field that is no such thing at all is dropped alone too.
  expect(row({ hidden: { value: true, at: 3 }, folds: { value: 'closed', at: 1 }, places: 7 }).workspaces?.[job]).toEqual({ hidden: { value: true, at: 3 } })
  expect(row({ folds: 'x', places: { value: [place], at: 'now' } })).toEqual({})
  // A choice stamped later than the sender's clock allows is dropped, as any other field is.
  expect(parseWorkspaceLayout({ workspaces: { [job]: { folds: { value: { [place]: 'closed' }, at: 10 } } } }, false, 5)).toEqual({})
  expect(WorkspaceLayoutSchema.safeParse(later).success).toBe(true)
})
