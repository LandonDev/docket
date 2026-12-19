// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { registry } from '../../../lib/connection'
import { masterFeed } from '../../../lib/masters'
import { sessionStore } from '../../../lib/tcserver/store'
import { threadKey } from '../../navigation/routes'
import type { Item } from './model'
import { Tile } from './Tile'
import { Panel } from './Panel'
import { boardRows } from './MiniBoard'
import { facts } from './facts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
function item(title: string, status = 'running'): Item {
  const ref = { host: 'server', sessionId: title }
  return {
    key: threadKey(ref),
    space: { name: 'Garden' },
    host: { state: 'online' },
    state: 'Running',
    group: 'Running',
    row: { title, status, ref, threadType: 'chat', provider: 'codex', model: 'gpt-6.3-astra' },
    pins: [],
    children: [],
    pending: [],
    earlier: []
  } as unknown as Item
}
const props = { visible: true, now: 1234, open: vi.fn(), inspect: vi.fn() }
it('uses the latest posted status and says each distinct line once', () => {
  const a = item('Names')
  a.row.busyWith = { line: 'Checking' } as Item['row']['busyWith']
  a.row.latestStep = 'Checking'
  expect(facts(a)).toMatchObject({ status: undefined, busy: 'Checking' })
  expect(facts(a, undefined, 'Published')).toMatchObject({ status: 'Published', busy: 'Checking' })
  for (const text of ['Names', 'Running', 'Checking']) expect(facts(a, undefined, text).status).toBeUndefined()
  a.row.status = 'waiting'
  a.row.latestStep = 'Confirm'
  expect(facts(a, undefined, 'Confirm')).toMatchObject({ mark: 'waiting', reason: 'Confirm', status: undefined })
  a.row.wait = { kind: 'limit' }
  expect(facts(a).reason).toContain('limit')
})
it('leaves a thread finished in an earlier pass off the mini board, and keeps one of then that still needs him', () => {
  const a = item('Guide')
  a.row.isMaster = true
  a.children = [item('Old', 'done'), item('Broken', 'error'), item('Tonight', 'done'), item('Working')]
  a.earlier = [a.children[0].key, a.children[1].key]
  expect(boardRows(a).map((r) => r.title).sort()).toEqual(['Broken', 'Tonight', 'Working'])
  a.earlier = []
  expect(boardRows(a)).toHaveLength(4)
})
it('shows master needs from the matching host, counts pending rows and previews children', () => {
  const a = item('Guide')
  a.row.isMaster = true
  a.children = [item('Last', 'done'), item('Slow'), item('First', 'waiting'), item('Fast')]
  a.children[1].row.forecast = { at: 5000 } as Item['row']['forecast']
  a.children[3].row.forecast = { at: 4000 } as Item['row']['forecast']
  a.pending = [{ title: 'Pending', ref: item('Pending').row.ref, status: 'queued' }]
  const masters = ['other', 'server'].map((hostId) => ({
    hostId,
    brief: { id: 'Guide', needs: [], threads: [{ status: 'waiting', title: hostId }] }
  }))
  vi.spyOn(masterFeed, 'getSnapshot').mockReturnValue({ masters } as unknown as ReturnType<typeof masterFeed.getSnapshot>)
  expect(boardRows(a).map((r) => r.title)).toEqual(['First', 'Fast', 'Slow', 'Pending', 'Last'])
  const view = render(<Tile {...props} item={a} />)
  expect(view.getByText('server needs you')).toBeTruthy()
  expect([...view.container.querySelectorAll('dd')].map((node) => node.textContent)).toEqual(['1', '2', '1', '1'])
  expect(view.container.querySelector('.ov-kid')).toBeNull()
  view.rerender(<Panel {...props} item={a} />)
  fireEvent.click(view.getByLabelText('Preview Pending'))
  expect(props.inspect).toHaveBeenCalledWith(a.pending[0].ref)
  expect(props.open).not.toHaveBeenCalled()
  expect(view.container.querySelector('.ov-tail')).toBeTruthy()
})
it('shows a forecast only while connected and leaves actions on separate buttons', () => {
  const a = item('Map')
  a.row.forecast = { at: 5000 } as Item['row']['forecast']
  a.row.estimatedPercent = 45
  const view = render(<Tile {...props} item={a} />)
  expect(view.getByText('45%')).toBeTruthy()
  fireEvent.click(view.getByLabelText('Preview Map'))
  expect(props.inspect).toHaveBeenCalledWith(a.row.ref)
  view.rerender(<Tile {...props} item={{ ...a, host: undefined }} />)
  expect(view.queryByText('45%')).toBeNull()
  expect(view.getByText('Offline')).toBeTruthy()
})

it('seats Clear before Preview in the head of a brief and a panel that need him, for the whole family', async () => {
  const request = vi.fn(async () => ({}))
  vi.spyOn(registry, 'holds').mockReturnValue(true)
  vi.spyOn(registry, 'link').mockReturnValue({ request } as never)
  vi.spyOn(sessionStore, 'environmentOf').mockReturnValue('server')
  const a = item('Guide')
  const kid = item('Kid', 'waiting')
  kid.row.clear = [{ ref: kid.row.ref, own: 'waiting' }]
  a.children = [kid]
  const open = vi.fn()
  const view = render(<Tile {...props} open={open} item={a} />)
  expect(view.queryByRole('button', { name: /^Clear Needs you/ })).toBeNull()
  for (const Shape of [Tile, Panel]) {
    view.rerender(<Shape {...props} open={open} item={{ ...a, state: 'Needs you' }} />)
    const clear = view.getByRole('button', { name: 'Clear Needs you for Guide' })
    expect(clear.compareDocumentPosition(view.getByLabelText('Preview Guide')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }
  fireEvent.click(view.getByRole('button', { name: 'Clear Needs you for Guide' }))
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  expect(request).toHaveBeenCalledWith('session.clearNeed', { items: [{ sessionId: 'Kid', own: 'waiting' }] }, { retry: false })
  expect(open).not.toHaveBeenCalled()
})

it('uses three briefs for the first read and replaces the bones with the answer', async () => {
  const { bonesReady } = await import('../../../components/bones')
  const { Results } = await import('./Grid')
  await bonesReady()
  const view = render(<Results loading>Ready</Results>)
  expect(view.container.querySelector('[aria-busy="true"]')).toBeTruthy()
  expect(view.queryByText('Ready')).toBeNull()
  view.rerender(<Results loading={false}>Ready</Results>)
  expect(view.getByText('Ready')).toBeTruthy()
})

it('shows a finished row’s available result once in both tile sizes', () => {
  const a = item('Checks', 'done')
  a.state = 'Finished'
  a.row.updatedAt = 1234
  a.row.latestStep = 'All labels read cleanly'
  const view = render(<Tile {...props} item={a} />)
  expect(view.getAllByText('All labels read cleanly')).toHaveLength(1)
  view.rerender(<Panel {...props} item={a} />)
  expect(view.getAllByText('All labels read cleanly')).toHaveLength(1)
})

it('puts the workspace glyph, its name and the project in the same place line of a panel and a brief', () => {
  const a = { ...item('Names'), project: 'Seeds' } as Item
  for (const tail of [<div key="tail" />, undefined]) {
    const view = render(<Tile item={a} {...props}>{tail}</Tile>)
    const place = view.container.querySelector('.ov-place > .ov-space')!
    expect(place.firstElementChild?.tagName.toLowerCase()).toBe('svg')
    expect(place.querySelector('.ov-space-name')?.textContent).toBe('Garden')
    expect(place.querySelector('.ov-project')?.textContent).toBe('Seeds')
    view.unmount()
  }
  const view = render(<Tile item={{ ...a, project: 'Garden' }} {...props} />)
  expect(view.container.querySelector('.ov-space')?.textContent).toBe('Garden')
  view.unmount()
})

it('puts a repo’s mark before the project word of the place line and none on a thread of the tab’s own project', () => {
  const mark = { kind: 'code', key: 'code:wl_a', label: 'Site', copies: [], leader: { id: 'a' } } as unknown as Item['mark']
  const view = render(<Tile {...props} item={{ ...item('Build'), project: 'Site', mark }} />)
  const place = view.container.querySelector('.ov-place')!
  expect(place.querySelector<HTMLElement>('[data-project-mark]')?.dataset.projectMark).toBe('code:wl_a')
  expect(place.querySelector('.ov-project')?.previousElementSibling?.matches('[data-project-mark]')).toBe(true)
  view.rerender(<Tile {...props} item={item('Build')} />)
  expect(view.container.querySelector('[data-project-mark]')).toBeNull()
})
