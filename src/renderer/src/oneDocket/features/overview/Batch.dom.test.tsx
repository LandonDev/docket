// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { BatchEta } from '@server/shared/contract-eta'
import { dueClock, noFinishWords } from '@shared/etaWords'
import { TooltipProvider } from '../../../components/ui/tooltip'
import { registry } from '../../../lib/connection'
import { devRenders } from '../../../lib/devRenders'
import { sessionStore } from '../../../lib/tcserver/store'
import { HeadCells } from '../../../surfaces/threads/master/boardTimes'
import { selectActivity, type ActivityRow, type ActivitySnapshot } from '../activity/activity'
import { ActivityLine } from '../sidebar/ActivityLine'
import { CLEAR_NO_REACH } from '../clearNeed'
import { activityRoots } from '../sidebar/scope'
import { Batch } from './Batch'
import { dataset, needing, type Item } from './model'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const now = Date.UTC(2026, 11, 19, 21, 42)
const minute = 60000
const host = { host: 'box', environmentId: 'box', name: 'Box', state: 'online', asOf: now } as const
const ref = (sessionId: string) => ({ host: 'box', sessionId })
// What the host answers for the board (`eta.board`): the batch's finish and how far through its work the pass is.
const batch: BatchEta = {
  finish: { at: now + 38 * minute, low: now + 30 * minute, high: now + 55 * minute, asOf: now - 3 * minute, basis: { from: 'history', samples: 9 } },
  progress: { worked: 109 * minute, total: 200 * minute, rate: 1 },
  coming: []
}
function row(id: string, extra: Partial<ActivityRow> = {}): ActivityRow {
  return {
    ref: ref(id), environmentId: 'box', workspace: { host: 'box', workspaceId: 'Garden' }, title: id, status: 'done',
    threadType: 'implementation', createdAt: now - 90 * minute, updatedAt: now - minute, readAt: now, pendingChildren: [], ...extra
  } as ActivityRow
}
const member = (id: string, extra: Partial<ActivityRow> = {}) => row(id, { master: ref('Lead'), ...extra })
const time = (minutes: number) => ({ at: now + minutes * minute, low: now, high: now + 2 * minutes * minute, asOf: now }) as ActivityRow['forecast']
// The rows as the window holds them: a master's time is its batch's finish with the batch's progress (eta.summaries).
function rows(lead: Partial<ActivityRow> = {}): ActivityRow[] {
  return [
    row('Lead', {
      isMaster: true, status: 'running', latestStep: 'Six chapters are set and two are in review.',
      // The batch was last all done an hour ago: a thread at rest before then is an earlier pass's.
      passFloor: now - 60 * minute,
      forecast: { ...batch.finish!, progress: batch.progress } as ActivityRow['forecast'],
      pendingChildren: [{ ref: ref('Cover'), title: 'Cover', status: 'running' }, { ref: ref('Errata'), title: 'Errata', status: 'queued' }],
      ...lead
    }),
    member('Slow', { status: 'running', latestStep: 'Drawing the maps', forecast: time(40), busySince: now - 30 * minute }),
    member('Quick', { status: 'running', latestStep: 'Checking names', forecast: time(5), busySince: now - 10 * minute }),
    member('Asks', { status: 'waiting', needsYou: true, latestStep: 'Which licence?', clear: [{ ref: ref('Asks'), own: 'waiting' }] }),
    member('Queued', { status: 'queued' }),
    member('Landed'),
    member('Earlier', { updatedAt: now - 80 * minute })
  ]
}
// The window's own clock on the rows, as the activity port applies it.
function snapshot(lead: Partial<ActivityRow> = {}): ActivitySnapshot {
  const raw: ActivitySnapshot = { version: 1, revision: 1, hosts: [host], rows: rows(lead) }
  return { ...raw, rows: selectActivity(raw, {}, now) }
}
const items = (lead: Partial<ActivityRow> = {}) => dataset(snapshot(lead), undefined, undefined, {}, 0)
const acts = () => ({ open: vi.fn(), pick: vi.fn(), inspect: vi.fn() })
function mount(item: Item, extra: Partial<React.ComponentProps<typeof Batch>> = {}) {
  const props = acts()
  const view = render(<TooltipProvider><Batch item={item} now={now} visible picked={[]} bar={false} {...props} {...extra} /></TooltipProvider>)
  return { ...view, ...props, block: view.container.querySelector<HTMLElement>('.ov-batch')! }
}

it('says the batch’s percent and finish as the board’s own head cells say them', () => {
  const lead = items().items[0]
  // The board's head, from the board's own answer.
  const board = render(<TooltipProvider><HeadCells eta={batch} now={now} /></TooltipProvider>)
  const percent = board.container.querySelector('[data-head-percent]')!.textContent!
  const clock = dueClock(batch.finish!.at, now)
  expect(board.container.textContent).toContain(clock)
  expect(percent).toMatch(/^\d+%$/)
  board.unmount()
  const { block } = mount(lead)
  const line = block.querySelector('.ov-batch-progress')!
  expect(line.querySelector('strong')!.textContent).toBe('Estimated progress ' + percent)
  expect(line.querySelector<HTMLElement>('.ov-bar > span')!.style.width).toBe(percent)
  expect(line.textContent).toContain('~' + clock)
  // The pass's count in words, once: the thread done in an earlier pass is no part of it. Nothing else is on the line.
  expect(line.textContent).toBe('1/7 threads' + 'Estimated progress ' + percent + 'Estimated finish ~' + clock)
})

it('fills the bar by the host’s percent for a pass of unequal threads, not by the threads done', () => {
  // One of seven is done; the host says the pass is far along.
  const far = { ...batch.progress!, worked: 180 * minute }
  const lead = items({ forecast: { ...batch.finish!, progress: far } as ActivityRow['forecast'] }).items[0]
  const { block } = mount(lead)
  const filled = block.querySelector<HTMLElement>('.ov-bar > span')!.style.width
  expect(lead.pass).toEqual({ done: 1, total: 7 })
  expect(Number.parseInt(filled)).toBeGreaterThan(85)
  expect(block.querySelector('.ov-batch-progress strong')!.textContent).toBe('Estimated progress ' + filled)
})

it('draws no bar and no percent with no estimate, and says No finish yet with why in its tip', () => {
  // A thread of the batch has no estimate: the host holds the batch's finish.
  const held = { title: 'Slow', more: 0, why: 'no-time' } as const
  const { block, unmount } = mount(items({ forecast: null, heldBy: held }).items[0])
  const line = block.querySelector('.ov-batch-progress')!
  // An empty track would read as nought: there is none.
  expect(line.querySelector('.ov-bar')).toBeNull()
  expect(line.querySelector('strong')).toBeNull()
  expect(line.textContent).toBe('1/7 threads' + 'No finish yet')
  expect(line.querySelector('[data-no-finish]')!.getAttribute('aria-description')).toBe(noFinishWords(held))
  unmount()
  // With no finish and nothing said to hold it, the line is the count alone: no time is made up.
  const bare = mount(items({ forecast: null }).items[0])
  expect(bare.block.querySelector('.ov-batch-progress')!.textContent).toBe('1/7 threads')
  expect(bare.block.querySelector('.ov-bar')).toBeNull()
  bare.unmount()
  // A computer out of reach says its one word where the time would stand.
  const off = mount({ ...items({ forecast: null, heldBy: held }).items[0], host: { state: 'offline' } })
  expect(off.block.querySelector('.ov-batch-progress')!.textContent).toBe('1/7 threads' + 'Offline')
})

it('reads its progress line as the side column’s card does for the same master, word for word', () => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const held = { title: 'Slow', more: 0, why: 'no-time' } as const
  for (const lead of [{}, { forecast: null, heldBy: held }] as Partial<ActivityRow>[]) {
    const data = items(lead)
    const master = data.items[0]
    const block = mount(master)
    const said = block.block.querySelector('.ov-batch-progress')!.textContent
    const bar = block.block.querySelector('.ov-bar')?.getAttribute('data-progress') ?? null
    block.unmount()
    // The same row as the tab's side column holds it.
    const side = activityRoots(undefined, snapshot(lead), undefined, {}, 0).get(master.key)!
    const card = render(
      <TooltipProvider>
        <ActivityLine item={side} offline={false} current={false} showHost={false} section="" expanded={false} toggle={() => {}} open={() => {}} />
      </TooltipProvider>
    )
    const fold = card.container.querySelector('.local-batch')!
    expect(fold.querySelector('.local-pair')!.textContent).toBe(said)
    expect(fold.querySelector('.local-progress')?.getAttribute('data-progress') ?? null).toBe(bar)
    card.unmount()
  }
})

it('says a waiting master with no finish as the side column’s card does: what it needs beside its mark, its step, and No finish yet on the progress line alone', () => {
  const held = { title: 'Slow', more: 0, why: 'no-time' } as const
  const mine = [{ ref: ref('Lead'), own: 'waiting' as const }]
  const leads: Partial<ActivityRow>[] = [
    // Its own turn waits on him.
    { status: 'waiting', needsYou: true, clear: mine },
    // An agent of its own asks.
    { needsYou: true, askNeed: 'Reviewer asks: which licence?', clear: mine }
  ]
  for (const lead of leads.map((each) => ({ ...each, forecast: null, heldBy: held }))) {
    const data = items(lead)
    const master = data.items[0]
    const own = needing(data.items, data.spaces).find((need) => need.item.key === master.key)!
    const { block, unmount } = mount(master, { own })
    const facts = block.querySelector('.ov-batch-facts')!
    const said = facts.querySelector(':scope > [data-slot="status-mark"]')!.textContent! + facts.querySelector('[data-master-line]')!.textContent
    const progress = block.querySelector('.ov-batch-progress')!.textContent
    unmount()
    expect(said).not.toContain('No finish yet')
    expect(progress).toContain('No finish yet')
    const side = activityRoots(undefined, snapshot(lead), undefined, {}, 0).get(master.key)!
    for (const lifted of [false, true]) {
      const card = render(
        <TooltipProvider>
          <ActivityLine item={side} offline={false} current={false} showHost={false} section="" expanded={false} toggle={() => {}} open={() => {}} lifted={lifted} />
        </TooltipProvider>
      )
      const details = card.container.querySelector('.local-details')!
      // Under the group's heading the mark stands with no word: the heading says Needs you.
      const mark = lifted ? 'Needs you' + details.querySelector('.local-need')!.textContent : details.querySelector(':scope > [data-slot="status-mark"]')!.textContent!
      const step = details.querySelector(':scope > .line-clamp-2')?.textContent ?? ''
      expect(mark + step).toBe(said)
      expect(card.container.querySelector('.local-batch .local-pair')!.textContent).toBe(progress)
      card.unmount()
    }
  }
})

it('draws Clear off with why, on the master’s own need and on a thread’s row, where this window may not clear', () => {
  // No link to the threads’ computer: the shared control says so (features/clearNeed.tsx).
  const data = items({ status: 'waiting', needsYou: true, clear: [{ ref: ref('Lead'), own: 'waiting' }] })
  const lead = data.items[0]
  const { block } = mount(lead, { own: needing(data.items, data.spaces).find((need) => need.item.key === lead.key)! })
  for (const name of ['Lead', 'Asks']) {
    const clear = within(block).getByRole('button', { name: 'Clear Needs you for ' + name }) as HTMLButtonElement
    expect(clear.getAttribute('aria-disabled')).toBe('true')
    expect(clear.disabled).toBe(false)
    expect(clear.getAttribute('aria-description')).toBe(CLEAR_NO_REACH)
  }
  // A thread with no need has no Clear, on or off.
  expect(within(block).queryByRole('button', { name: 'Clear Needs you for Slow' })).toBeNull()
})

it('lists the threads at work as the board groups them, and none that wait their turn or are at rest', () => {
  const { block } = mount(items().items[0])
  const list = within(block).getByRole('list', { name: 'Threads at work in Lead' })
  const titles = [...list.querySelectorAll('.ov-chip .ov-title')].map((node) => node.textContent)
  // The one that needs him, then the ones at work in the order their runs began, then the one with no row yet.
  expect(titles).toEqual(['Asks', 'Slow', 'Quick', 'Cover'])
  for (const gone of ['Queued', 'Landed', 'Earlier', 'Errata']) expect(within(block).queryByText(gone)).toBeNull()
  // Each says its step and its own time.
  const quick = within(list).getByText('Quick').closest('.ov-chip')!
  expect(quick.textContent).toContain('Checking names')
  expect(quick.textContent).toContain('~' + dueClock(now + 5 * minute, now))
})

it('says a need once, on the thread that has it, and in the head only when it is the master’s own', async () => {
  const data = items()
  const lead = data.items[0]
  expect(lead.state).toBe('Needs you')
  const { block, unmount } = mount(lead)
  expect(block.textContent!.match(/Needs you/g)).toHaveLength(1)
  expect(within(block).getByText('Asks').closest('.ov-chip')!.textContent).toContain('Which licence?')
  expect(block.querySelector('.ov-batch-head [data-slot="status-mark"]')).toBeNull()
  unmount()
  // The master's own failed step: its head says it, in the board's words.
  const own = mount(lead, { own: { item: lead, words: 'Gate failed' } })
  expect(own.block.querySelector('.ov-batch-head')!.textContent).toContain('Gate failed')
  // With no brief the thread listed under it is not said again by its master.
  expect(needing(data.items, data.spaces).map((need) => need.item.row.title)).toEqual(['Asks'])
})

it('clears a thread’s need from its own row, for that thread alone', async () => {
  const request = vi.fn(async () => ({}))
  vi.spyOn(registry, 'holds').mockReturnValue(true)
  vi.spyOn(registry, 'link').mockReturnValue({ request } as never)
  vi.spyOn(sessionStore, 'environmentOf').mockReturnValue('box')
  const { block, open, pick } = mount(items().items[0])
  expect(within(block).queryByRole('button', { name: 'Clear Needs you for Lead' })).toBeNull()
  fireEvent.click(within(block).getByRole('button', { name: 'Clear Needs you for Asks' }))
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  expect(request).toHaveBeenCalledWith('session.clearNeed', { items: [{ sessionId: 'Asks', own: 'waiting' }] }, { retry: false })
  expect(open).not.toHaveBeenCalled()
  expect(pick).not.toHaveBeenCalled()
})

it('opens the master on a press of the block, picks a thread on a press of its row, and peeks by Space', () => {
  const lead = items().items[0]
  const quick = lead.children.find((child) => child.row.title === 'Quick')!
  const { block, open, pick, inspect, rerender } = mount(lead)
  fireEvent.click(block.querySelector('.ov-batch-head .ov-hit')!)
  expect(open).toHaveBeenCalledWith(lead)
  const chip = within(block).getByText('Quick').closest('button')!
  expect(chip.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(chip)
  expect(pick).toHaveBeenCalledWith(quick.key)
  fireEvent.keyDown(chip, { key: ' ' })
  expect(inspect).toHaveBeenCalledWith(quick.row.ref)
  // A thread with no row yet has no transcript to hold: its press peeks.
  fireEvent.click(within(block).getByText('Cover').closest('button')!)
  expect(inspect).toHaveBeenLastCalledWith(ref('Cover'))
  expect(pick).toHaveBeenCalledOnce()
  // Picked, its row is pressed and keeps its name alone: its panel under the block says the step and the time.
  rerender(<TooltipProvider><Batch item={lead} now={now} visible picked={[quick.key]} bar={false} open={open} pick={pick} inspect={inspect} /></TooltipProvider>)
  const pressed = within(block).getByText('Quick').closest('button')!
  expect(pressed.getAttribute('aria-pressed')).toBe('true')
  expect(pressed.textContent).toBe('Quick')
  expect(within(block).getByText('Slow').closest('button')!.textContent).toContain('Drawing the maps')
})

it('draws again only for a change of its own data', () => {
  const first = items().items[0]
  const props = acts()
  const view = render(<Batch item={first} now={now} visible picked={[]} bar={false} {...props} />)
  const before = devRenders.overviewBatch
  // The same facts in new objects, as a push that changed another thread hands over.
  view.rerender(<Batch item={items().items[0]} now={now} visible picked={[]} bar={false} {...props} />)
  expect(devRenders.overviewBatch).toBe(before)
  view.rerender(<Batch item={items({ latestStep: 'Seven chapters are set.' }).items[0]} now={now} visible picked={[]} bar={false} {...props} />)
  expect(devRenders.overviewBatch).toBe(before + 1)
  // Changing an unrendered rested child does not re-render the batch block.
  const quietChild = items({ latestStep: 'Seven chapters are set.' }).items[0]
  quietChild.children = quietChild.children.map((c) => (c.row.title === 'Landed' ? { ...c, row: { ...c.row, title: 'Landed renamed' } } : c))
  view.rerender(<Batch item={quietChild} now={now} visible picked={[]} bar={false} {...props} />)
  expect(devRenders.overviewBatch).toBe(before + 1)
  // Gaining a saved result pin on the master or a shown batch thread MUST re-render the block.
  const pin = { ref: { ...ref('Lead'), seq: 1 }, ts: now } as Item['pins'][number]
  const pinnedHead = { ...quietChild, pins: [pin] }
  view.rerender(<Batch item={pinnedHead} now={now} visible picked={[]} bar={false} {...props} />)
  expect(devRenders.overviewBatch).toBe(before + 2)
  const pinnedChild = {
    ...pinnedHead,
    children: pinnedHead.children.map((c) => (c.row.title === 'Quick' ? { ...c, pins: [{ ...pin, ref: { ...ref('Quick'), seq: 2 } }] } : c))
  }
  view.rerender(<Batch item={pinnedChild} now={now} visible picked={[]} bar={false} {...props} />)
  expect(devRenders.overviewBatch).toBe(before + 3)
})

it('names a thread’s repo on its row only where it is another than its master’s', () => {
  const lead = { ...items().items[0], project: 'seed-catalogue' }
  lead.children = lead.children.map((child) => ({ ...child, project: child.row.title === 'Slow' ? 'garden-site' : 'seed-catalogue' }))
  const { block } = mount(lead)
  const place = (name: string) => within(block).getByText(name).closest('.ov-chip')!.querySelector('.ov-space')?.textContent
  // The master's own line says its repo once; a thread in that repo does not say it again.
  expect(block.querySelector('.ov-batch-facts .ov-space')!.textContent).toBe('seed-catalogue')
  expect(place('Quick')).toBeUndefined()
  expect(place('Slow')).toBe('garden-site')
})

it('says the master’s newest status line where its row has no words of its own, and the row’s where it has', () => {
  // At rest over a working batch, with no post since its turn began: the row carries no step.
  const quiet = items({ latestStep: null }).items[0]
  const none = mount(quiet)
  expect(none.block.querySelector('[data-master-line]')).toBeNull()
  none.unmount()
  const told = mount(quiet, { line: 'Research is in; five screen builds continue.' })
  expect(told.block.querySelector('[data-master-line]')!.textContent).toBe('Research is in; five screen builds continue.')
  told.unmount()
  // With words on its row the block says those, as the side column does.
  const own = mount(items().items[0], { line: 'An older line' })
  expect(own.block.querySelector('[data-master-line]')!.textContent).toBe('Six chapters are set and two are in review.')
})
