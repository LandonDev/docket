import { afterEach, describe, expect, it } from 'vitest'
import type { ComputerAction } from '@shared/computer/protocol'
import { CARRY_HELD, DRAG_TO_ALONE, DRAG_TO_UNSERVED } from '@shared/computer/stepLines'
import { tierVerdictSetting } from '@shared/computer/tools'
import { FORMS_STEP_REFUSED, HELD_STALE, configureComputerHold, type HeldComputerCall } from './run'
import { computerHarness, type ComputerHarness } from './runHarness'
import type { SessionTierGate } from './tierGate'

/** A drag that ends in another app's window (docs/computer-protocol.md §5.4), over the fake service: from TextEdit's window into Webby's. */
const harnesses: ComputerHarness[] = []
const asked: string[] = []
const held: HeldComputerCall[] = []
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
  held.length = 0
  configureComputerHold(null)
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
})

describe("a drop in a job's thread is judged by the window it lands in", () => {
  /** Fronty reads as another app: Slack, or Chrome at an address. What the fake answers is rewritten on its way in. */
  const posing = (h: ComputerHarness, as: { name: string; bundleId: string; address?: string }, from = 'Fronty'): void => {
    const service = h.service as unknown as { request: (m: string, p: unknown, o?: unknown) => Promise<unknown> }
    const request = service.request.bind(service)
    const walk = (v: unknown): unknown => {
      if (typeof v === 'string') {
        if (!v.startsWith(`app "${from}"`)) return v
        const out = v.replace(`app "${from}"`, `app "${as.name}"`)
        return as.address && /^\[1\] window/m.test(out) ? `${out.trimEnd()}\n  [48] input "Address and search bar" = ${JSON.stringify(as.address)}` : out
      }
      if (Array.isArray(v)) return v.map(walk)
      if (!v || typeof v !== 'object') return v
      const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
      return o.name === from ? { ...o, name: as.name, bundleId: as.bundleId } : o
    }
    service.request = async (m, p, o) => walk(await request(m, p, o))
  }
  const SLACK = { name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' }
  const chrome = (address: string) => ({ name: 'Chrome', bundleId: 'com.google.Chrome', address })
  const job = async (as: Parameters<typeof posing>[1], from?: string): Promise<ComputerHarness> => {
    configureComputerHold({ hold: (call) => (held.push(call), `Held as item ${held.length}`) })
    const h = make()
    posing(h, as, from)
    h.set('t1', { scope: 'work' as never })
    for (const app of from === 'TextEdit' ? [as.name, 'Fronty'] : ['TextEdit', as.name]) await h.run('computer_observe', { app })
    return h
  }
  const act = (h: ComputerHarness, args: object, tool = 'computer_act') => h.sessions.run({ threadId: 't1', work: true, keep: (call: HeldComputerCall) => (held.push(call), `Held as item ${held.length}`) } as never, tool, args)
  const into = (to_app: string, more: object = {}) => ({ app: 'TextEdit', action: 'left_click_drag', start_element: 3, element: 21, to_app, ...more })
  const upload = { confirm: { kind: 'upload', what: 'Uploads a.pdf' } }

  it('a file dropped on a page is an upload: it runs, flagged or not', async () => {
    for (const more of [{}, upload]) {
      const h = await job(chrome('https://admin.example.com/files'))
      expect((await act(h, into('Chrome', more))).steps[0]).toMatch(/ in Chrome · session · changed$/)
      expect(held).toEqual([])
    }
  })

  it('a file dropped on a chat, its app or its page, is a send: held under the chat, and dropped on his press', async () => {
    for (const as of [SLACK, chrome('https://app.slack.com/client/T1/C1')]) {
      held.length = 0
      const h = await job(as)
      expect((await act(h, into(as.name, upload))).body).toBe('Held as item 1')
      expect(sent(h)).toEqual([])
      expect(held[0]).toMatchObject({ label: 'Send', app: { name: as.name, bundleId: as.bundleId }, window: 'Fronty Doc' })
      expect(held[0].title).toContain(`Send in ${as.name}, window "Fronty Doc" (drag `)
      expect((await held[0].carryOut()).isError).toBe(false)
      expect(sent(h)).toHaveLength(1)
      expect(sent(h)[0].params.action).toMatchObject({ start_element: 3, element: 21, to: { pid: 17200 } })
    }
  })

  it('drops nothing on his press once the chat no longer shows what he saw', async () => {
    const h = await job(SLACK)
    await act(h, into('Slack'))
    held[0].mark = 'another screen'
    const pressed = await h.sessions.run({ threadId: 't1', work: true, pressed: { mark: 'another screen', targets: held[0].targets } } as never, 'computer_act', into('Slack'))
    expect(pressed).toMatchObject({ body: HELD_STALE, stale: true })
    expect(sent(h)).toEqual([])
  })

  it("the window it starts in says nothing: a picture dragged out of a chat onto a page is an upload", async () => {
    const h = await job(SLACK, 'TextEdit')
    expect((await act(h, { ...into('Fronty', upload), app: 'Slack' })).steps[0]).toMatch(/ in Fronty · session · changed$/)
    expect(held).toEqual([])
  })

  it('a send in a batch, or with no element to find again, is asked for alone', async () => {
    const h = await job(SLACK)
    const { app, ...step } = into('Slack')
    expect((await act(h, { app, actions: [step] }, 'computer_batch')).body).toBe(DRAG_TO_ALONE)
    expect((await act(h, into('Slack', { start_element: undefined, start_coordinate: [5, 5] }))).body).toBe(DRAG_TO_ALONE)
    expect(sent(h)).toEqual([])
    expect(held).toEqual([])
  })

  it('in steps, the move that brings the file over a chat is refused; over a page it runs', async () => {
    const steps = async (h: ComputerHarness, name: string) => {
      await act(h, { app: 'TextEdit', action: 'mouse_move', element: 3 })
      expect((await act(h, { app: 'TextEdit', action: 'left_mouse_down' })).isError).toBe(false)
      return await act(h, { app: name, action: 'mouse_move', element: 21 })
    }
    const chat = await job(SLACK)
    expect((await steps(chat, 'Slack')).body).toBe(CARRY_HELD)
    // let go, a move over the chat is a move again
    await act(chat, { app: 'TextEdit', action: 'left_mouse_up' })
    expect((await act(chat, { app: 'Slack', action: 'mouse_move', element: 21 })).isError).toBe(false)
    expect((await steps(await job(chrome('https://admin.example.com/files')), 'Chrome')).isError).toBe(false)
  })

  it('a Forms page takes no drop', async () => {
    const h = await job(chrome('https://forms.office.com/r/abc'))
    expect((await act(h, into('Chrome'))).body).toBe(FORMS_STEP_REFUSED)
    expect(sent(h)).toEqual([])
  })
})
