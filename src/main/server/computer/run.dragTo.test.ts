import { afterEach, describe, expect, it } from 'vitest'
import type { ComputerAction } from '@shared/computer/protocol'
import { DRAG_TO_HELD, DRAG_TO_UNSERVED } from '@shared/computer/stepLines'
import { tierVerdictSetting } from '@shared/computer/tools'
import { computerHarness, type ComputerHarness } from './runHarness'
import type { SessionTierGate } from './tierGate'

/** A drag that ends in another app's window (docs/computer-protocol.md §5.7), over the fake service: from TextEdit's window into Webby's. */
const harnesses: ComputerHarness[] = []
const asked: string[] = []
const gate: SessionTierGate = {
  admitted: () => false,
  frontAdmitted: () => true,
  request: async (ctx) => (asked.push(ctx.needed ?? 'session'), { admit: true }),
  run: (ctx, send) => send(ctx.tiers)
}
const make = (opts: Parameters<typeof computerHarness>[0] = {}): ComputerHarness => {
  const h = computerHarness({ gate, ...opts })
  harnesses.push(h)
  return h
}
afterEach(async () => {
  asked.length = 0
  for (const h of harnesses.splice(0)) await h.close()
})
const sent = (h: ComputerHarness) => h.requests().filter((r) => r.method === 'action.run' || r.method === 'action.batch')
const WEBBY = { pid: 17100, id: 171000 }
const drag = { app: 'TextEdit', action: 'left_click_drag', start_element: 3, element: 4, to_app: 'Webby' }

describe('a drag into another app', () => {
  it("sends the other app's pid and window, at the session tier alone, and reads that window after it", async () => {
    const h = make()
    await h.run('computer_observe', { app: 'TextEdit' })
    await h.run('computer_observe', { app: 'Webby' })
    const o = await h.run('computer_act', drag)
    const [act] = sent(h)
    expect(act.params.app).toEqual({ pid: 16800 })
    const action = act.params.action as ComputerAction & Record<string, unknown>
    expect(action.to).toEqual({ pid: WEBBY.pid, window: { id: WEBBY.id } })
    expect(action.to_app).toBeUndefined()
    expect(act.params.tiers).toContain('session')
    expect(asked).toEqual(['session'])
    expect(o.steps[0]).toBe('left_click_drag [3] to [4] in Webby · session · changed')
    expect(o.body).toMatch(/^app "Webby"/)
    // the read is Webby's: the next act there goes by it, and TextEdit is still TextEdit
    await h.run('computer_act', { app: 'Webby', action: 'left_click', element: 4 })
    expect(sent(h).at(-1)!.params.app).toEqual({ pid: WEBBY.pid })
    await h.run('computer_act', { app: 'TextEdit', action: 'left_click', element: 3 })
    expect(sent(h).at(-1)!.params.app).toEqual({ pid: 16800 })
    // a drag between windows says nothing of the drags inside one
    expect(h.rows.get(tierVerdictSetting('com.apple.TextEdit')) ?? '').not.toContain('drag')
  })

  it('names the window by to_window, in a batch too', async () => {
    const h = make()
    await h.run('computer_observe', { app: 'Webby' })
    await h.run('computer_batch', { app: 'TextEdit', actions: [{ action: 'left_click_drag', start_coordinate: [5, 5], coordinate: [50, 5], to_app: 'Webby', to_window: 'Web front' }] })
    expect((sent(h).at(-1)!.params.actions as ComputerAction[])[0]).toEqual({ action: 'left_click_drag', start_coordinate: [5, 5], coordinate: [50, 5], to: { pid: WEBBY.pid, window: { title: 'Web front' } } })
  })

  it("asks for a read of the other app before it takes one of its elements", async () => {
    const h = make()
    await h.run('computer_observe', { app: 'TextEdit' })
    const o = await h.run('computer_act', drag)
    expect(o.isError).toBe(true)
    expect(o.body).toContain('Webby')
    expect(sent(h)).toEqual([])
  })

  it("never drops on Docket's own window", async () => {
    const h = make({ resolveApp: undefined })
    await h.run('computer_observe', { app: 'TextEdit' })
    const o = await h.run('computer_act', { ...drag, element: undefined, coordinate: [5, 5], to_app: 'Docket' })
    expect(o.isError).toBe(true)
    expect(sent(h)).toEqual([])
  })

  it('says what to do instead where the service cannot', async () => {
    const h = make({ env: { FAKE_NO_DRAG_TO: '1' } })
    await h.run('computer_observe', { app: 'TextEdit' })
    await h.run('computer_observe', { app: 'Webby' })
    expect((await h.run('computer_act', drag)).body).toBe(DRAG_TO_UNSERVED)
    expect(sent(h)).toEqual([])
  })

  it('names both apps on the card, and the pointer', async () => {
    const h = make()
    h.set('t1', { permission: 'safe' })
    await h.run('computer_observe', { app: 'TextEdit' })
    await h.run('computer_observe', { app: 'Webby' })
    const pending = h.run('computer_act', drag)
    while (!h.cards.length) await new Promise((r) => setTimeout(r, 5))
    expect(h.cards[0].req.title).toMatch(/^Drag .* into Webby \(.*\) in TextEdit, .*using your pointer and keyboard$/)
    h.cards[0].decide(true)
    expect((await pending).isError).toBe(false)
  })

  it("in a job's thread a flagged drop is not made, since a held act is one window's", async () => {
    const h = make()
    await h.run('computer_observe', { app: 'TextEdit' })
    await h.run('computer_observe', { app: 'Webby' })
    const o = await h.sessions.run({ threadId: 't1', work: true } as never, 'computer_act', { ...drag, confirm: { kind: 'send', what: 'send the file' } })
    expect(o.body).toBe(DRAG_TO_HELD)
    expect(sent(h)).toEqual([])
  })
})
