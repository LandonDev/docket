import { afterEach, describe, expect, it } from 'vitest'
import { ComputerActionSchema } from '@shared/computer/protocol'
import { WAIT_UNTIL_IN_BATCH, WAIT_UNTIL_UNSERVED } from '@shared/computer/stepLines'
import type { HeldTimings } from '@shared/computer/heldCalls'
import { MacThreadTokens } from '../macTools'
import type { ComputerHost } from './mcp'
import { ComputerRpc } from './rpc'
import { computerHarness, type ComputerHarness } from './runHarness'

// §7.1: a wait for a thing. The fake answers it FAKE_UNTIL_MS after the request, else at its duration.
const harnesses: ComputerHarness[] = []
const rpcs: ComputerRpc[] = []
const make = (env: Record<string, string> = {}): ComputerHarness => {
  const h = computerHarness({ env })
  harnesses.push(h)
  return h
}
afterEach(async () => {
  for (const r of rpcs.splice(0)) r.close()
  for (const h of harnesses.splice(0)) await h.close()
})
const methods = (h: ComputerHarness): string[] => h.requests().map((r) => r.method).filter((m) => m === 'action.run' || m === 'state.get')

describe('wait with until', () => {
  it('ends when the thing happens, then reads the window: the wait itself sends no read', async () => {
    const h = make({ FAKE_UNTIL_MS: '50' })
    const out = await h.run('computer_act', { app: 'TextEdit', action: 'wait', duration: 30, until: 'shown', named: 'Signed in' })
    expect(out.isError).toBe(false)
    expect(out.steps[0]).toMatch(/^wait up to 30 s until "Signed in" shows · happened after 0\.\d s$/)
    expect(out.body).toContain('app "TextEdit"')
    expect(methods(h)).toEqual(['action.run', 'state.get'])
    const run = h.requests().find((r) => r.method === 'action.run')!
    expect(run.params).toMatchObject({ action: { action: 'wait', duration: 30, until: 'shown', named: 'Signed in' }, observe: { mode: 'none' } })
    expect(run.params.wait).toMatchObject({ maxMs: 30_000 })
  })

  it('at its limit says it is still not there, with the window as it stands', async () => {
    const h = make({ FAKE_UNTIL_MS: '60000' })
    const out = await h.run('computer_act', { app: 'TextEdit', action: 'wait', duration: 0.3, until: 'title' })
    expect(out.isError).toBe(false)
    expect(out.steps[0]).toMatch(/^wait up to 0\.3 s until the title changes · still not there after 0\.3 s$/)
    expect(out.body).toContain('app "TextEdit"')
  })

  it('a window that opened is where the read goes, and the thread binds it', async () => {
    const h = make()
    const out = await h.run('computer_act', { app: 'TextEdit', action: 'wait', duration: 5, until: 'window' })
    expect(out.steps[0]).toMatch(/^wait up to 5 s until a window opens · happened after 0 s · opened window "Opened"$/)
    const read = h.requests().filter((r) => r.method === 'state.get').at(-1)!
    expect(read.params.window).toEqual({ id: 1581 + 7 })
    await h.run('computer_observe', { app: 'TextEdit' })
    expect(h.requests().filter((r) => r.method === 'state.get').at(-1)!.params.window).toEqual({ id: 1581 + 7 })
  })

  it('a service that does not speak it refuses in plain words and sends nothing', async () => {
    const h = make({ FAKE_NO_WAIT_UNTIL: '1' })
    const out = await h.run('computer_act', { app: 'TextEdit', action: 'wait', duration: 5, until: 'change' })
    expect(out).toMatchObject({ isError: true, body: WAIT_UNTIL_UNSERVED })
    expect(methods(h)).toEqual([])
  })

  it('runs alone: a batch with it is refused before anything runs', async () => {
    const h = make()
    const out = await h.run('computer_batch', { app: 'TextEdit', actions: [{ action: 'left_click', element: 21 }, { action: 'wait', duration: 5, until: 'change' }] })
    expect(out.isError).toBe(true)
    expect(out.body).toContain(WAIT_UNTIL_IN_BATCH)
    expect(methods(h)).toEqual([])
  })

  it('a plain wait is as it was: one request, its own read', async () => {
    const h = make()
    const out = await h.run('computer_act', { app: 'TextEdit', action: 'wait', duration: 1 })
    expect(out.isError).toBe(false)
    expect(methods(h)).toEqual(['action.run'])
  })
})

describe('the action shape', () => {
  const ok = (a: unknown): boolean => ComputerActionSchema.safeParse(a).success
  it('takes named only with shown or gone, and needs it there', () => {
    expect(ok({ action: 'wait', duration: 5, until: 'shown', named: 'Done' })).toBe(true)
    expect(ok({ action: 'wait', duration: 5, until: 'gone', named: 'Loading' })).toBe(true)
    expect(ok({ action: 'wait', duration: 5, until: 'change' })).toBe(true)
    expect(ok({ action: 'wait', duration: 5, until: 'shown' })).toBe(false)
    expect(ok({ action: 'wait', duration: 5, until: 'title', named: 'x' })).toBe(false)
    expect(ok({ action: 'wait', duration: 5, named: 'x' })).toBe(false)
    expect(ok({ action: 'wait', duration: 5, until: 'soon' })).toBe(false)
    expect(ok({ action: 'left_click', element: 3, until: 'change' })).toBe(false)
  })
})

describe('a long wait on the bridge (pending.ts)', () => {
  const quick: HeldTimings = { answerMs: 150, waitMs: 150, unreadMs: 60_000 }
  function bridged(env: Record<string, string>) {
    const h = make(env)
    h.set('t1', { permission: 'auto' })
    const tokens = new MacThreadTokens(null, 'computer')
    const host: ComputerHost = { available: () => true, sessions: h.sessions, service: h.service, tokens }
    const rpc = new ComputerRpc(host, undefined, null, { timings: quick })
    rpcs.push(rpc)
    return { h, socket: rpc.socket(), token: tokens.tokenFor('t1') }
  }

  it('answers held while it waits, keeps waiting unread, and computer_result gives the result with its read', async () => {
    const { h, socket, token } = bridged({ FAKE_UNTIL_MS: '700' })
    const args = { app: 'TextEdit', action: 'wait', duration: 30, until: 'gone', named: 'Loading' }
    const first = await socket.call({ sessionId: 't1', token, call: 1, tool: 'computer_act', args, images: 'none' })
    expect(first.isError).toBe(false)
    expect(first.text).toMatch(/^Held after 0s: Waiting until "Loading" is gone, up to 30s\. .*computer_result with id "c1"/)
    // the wait went out, and runs with nobody reading; the read after it has not
    expect(methods(h)).toEqual(['action.run'])
    const still = await socket.call({ sessionId: 't1', token, call: 2, tool: 'computer_result', args: { id: 'c1' }, images: 'none' })
    expect(still.text).toMatch(/^Still held, \d+s: Waiting until "Loading" is gone, up to 30s\. Call computer_result again/)
    // it ends while nobody reads: the read waits for a reader
    await new Promise((r) => setTimeout(r, 800))
    expect(methods(h)).toEqual(['action.run'])
    const done = await socket.call({ sessionId: 't1', token, call: 3, tool: 'computer_result', args: { id: 'c1' }, images: 'none' })
    expect(done.isError).toBe(false)
    expect(done.text).toMatch(/^wait up to 30 s until "Loading" is gone · happened after 0\.7 s/)
    expect(done.text).toContain('app "TextEdit"')
    expect(methods(h)).toEqual(['action.run', 'state.get'])
  })

  it('the next other computer call cancels the wait', async () => {
    const { h, socket, token } = bridged({ FAKE_UNTIL_MS: '60000' })
    await socket.call({ sessionId: 't1', token, call: 1, tool: 'computer_act', args: { app: 'TextEdit', action: 'wait', duration: 60, until: 'change' }, images: 'none' })
    const next = await socket.call({ sessionId: 't1', token, call: 2, tool: 'computer_observe', args: { app: 'TextEdit' }, images: 'none' })
    expect(next.text.split('\n')[0]).toMatch(/^Cancelled c1 \(wait/)
    expect(h.requests().some((r) => r.method === '$/cancel')).toBe(true)
  })
})
