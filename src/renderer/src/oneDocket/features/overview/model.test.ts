import { expect, it } from 'vitest'
import type { CatalogSnapshot } from '../../ports'
import type { ActivityRow } from '../activity/activity'
import { dataset, groupBy, initial, select, timeline } from './model'

const now = 5_000_000
const box = { host: 'server', environmentId: 'server', name: 'Studio Box', state: 'online', asOf: now } as const
const workspace = { host: box.host, workspaceId: 'a' }
const copy = { host: 'mac', workspaceId: 'b' }
const linked = { host: 'mac', workspaceId: 'a' }
const catalog = {
  workspaces: [
    { copies: [workspace, copy], key: ['shared'], label: 'Research' },
    { copies: [linked], key: ['job'], label: 'School' }
  ],
  projects: [{ copies: [{ ...workspace, projectId: 'p' }], label: 'Drafts' }]
} as unknown as CatalogSnapshot
function activity(id: string, extra: Partial<ActivityRow> = {}): ActivityRow {
  return {
    ref: { host: 'server', sessionId: id },
    title: id,
    status: 'done',
    scope: 'code',
    workspace,
    updatedAt: now,
    readAt: 0,
    pendingChildren: [],
    ...extra
  } as ActivityRow
}
const run = activity('first', {
  status: 'running',
  provider: 'codex',
  model: 'gpt-6.1-sol',
  project: { ...workspace, projectId: 'p' },
  latestStep: 'Testing fonts',
  linkFrom: linked,
  activeElapsed: 600000,
  forecast: { at: now + 300000 } as ActivityRow['forecast']
})
const done = activity('report', { workspace: copy, ref: { host: 'mac', sessionId: 'report' } })
const pins = [2, 5, 2].map((seq) => ({ ref: { ...done.ref, seq }, ts: seq, available: true }))
const rows = [
  run,
  run,
  done,
  activity('report', { readAt: now }),
  activity('ask', { status: 'waiting' }),
  activity('wait', { status: 'queued' }),
  activity('child', { parentId: 'first' }),
  activity('notes', { workspace: null, scope: 'work', updatedAt: 1 }),
  activity('hi', { workspace: null, housed: true })
]
const data = dataset({ version: 1, revision: 0, hosts: [box], rows }, catalog, { version: 1, hosts: [], pins, changes: [] }, {}, 0)
it('groups explicit copies, separates loose homes, and counts a linked thread just once', () => {
  expect(data.spaces.map((s) => s.name)).toEqual(['Research', 'School', 'Work Chats', 'Chats'])
  expect(groupBy(data.items, (i) => i.space.key).get('["shared"]')).toHaveLength(5)
  expect(select(data.items, { ...initial, scope: '["job"]' }, now).selected.map((i) => i.row)).toEqual([run])
})
it('keeps saves by host and event, independent of the native unread rule', () => {
  const { counts } = select(data.items, initial, now)
  expect(counts).toEqual({ All: 7, Running: 1, Unread: 2, Waiting: 1, 'Needs you': 1, Finished: 4, 'Review later': 1 })
  const { selected } = select(data.items, { ...initial, filter: 'Review later' }, now)
  expect(selected.map((i) => i.row)).toEqual([done])
  expect(selected[0].pins.map((p) => p.ref.seq)).toEqual([5, 2])
  const seen = dataset(
    { version: 1, revision: 1, hosts: [], rows: [done] },
    undefined,
    { version: 1, hosts: [], pins, changes: [] },
    { report: now },
    0
  )
  expect(seen.items[0]).toMatchObject({ unread: false, pins: [pins[1], pins[0]] })
})
it('searches the model label and id, actual host, command and catalog names', () => {
  for (const query of ['SOL Studio Box', 'gpt-6.1-sol server', 'drafts testing school', 'research fonts']) {
    const { selected, counts } = select(data.items, { ...initial, query }, now)
    expect(selected.map((i) => i.row)).toEqual([run])
    expect(counts.All).toBe(1)
  }
})
it('keeps active work in a time range and leaves the input in provider order', () => {
  expect(select(data.items, { ...initial, minutes: 30 }, now + 3600000).selected).toHaveLength(3)
  expect(select(data.items, { ...initial, sort: 'Oldest' }, now).selected[0].row.title).toBe('notes')
  expect(data.items[0].row).toBe(run)
})
it('clips elapsed time and forecasts to the axis and never invents a finish', () => {
  const item = data.items[0]
  expect(timeline(item, now, 30)).toMatchObject({ elapsed: 1 / 3, forecast: 1 / 6 })
  expect(timeline(item, now, 5)).toMatchObject({ elapsed: 2 / 3, forecast: 1 / 3 })
  expect(timeline({ ...item, row: { ...run, forecast: null } }, now, 5).forecast).toBe(0)
  expect(timeline(data.items[1], now, 5).completed).toBe(2 / 3)
})
it('drops the future stripe when the host goes stale, even if the last snapshot had an estimate', () => {
  const item = data.items[0]
  expect(timeline({ ...item, host: { ...box, state: 'stale' } }, now, 30).forecast).toBe(0)
})
