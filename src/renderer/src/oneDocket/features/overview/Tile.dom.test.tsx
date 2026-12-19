// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { registry } from '../../../lib/connection'
import { sessionStore } from '../../../lib/tcserver/store'
import { threadKey } from '../../navigation/routes'
import type { Item } from './model'
import { Tile } from './Tile'
import { Panel } from './Panel'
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
    working: true,
    batch: { count: '', all: null },
    pass: { done: 0, total: 0 },
    inPass: []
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

it('names under the title only what the workspace heading cannot: the project in a panel and a brief, and nothing for a thread with none', () => {
  const a = { ...item('Names'), project: 'Seeds' } as Item
  for (const tail of [<div key="tail" />, undefined]) {
    const view = render(<Tile item={a} {...props}>{tail}</Tile>)
    const place = view.container.querySelector('.ov-place > .ov-space')!
    // The heading over the panel names the workspace: the line holds the project alone.
    expect(place.querySelector('.ov-space-name')).toBeNull()
    expect(place.textContent).toBe('Seeds')
    view.unmount()
  }
  const view = render(<Tile item={{ ...a, project: 'Garden' }} {...props} />)
  expect(view.container.querySelector('.ov-space')).toBeNull()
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
