import { afterEach, describe, expect, it } from 'vitest'
import { AX_WALK } from '@shared/computer/protocol'
import { tierVerdictSetting } from '@shared/computer/tools'
import { computerHarness, type ComputerHarness } from './runHarness'

/**
 * The failures that led in real use (docs/computer-protocol.md "Slow apps", "Windows found again"), over the fake.
 *
 * "Slow apps": an app that did not answer the service's first questions in time is asked
 * once more inside the same call, after a pause and with a longer wait, and is remembered as slow, so its later calls
 * wait longer from the start. The fake's Sleepy answers the service's own `timeout` to its first request at the
 * default wait (FAKE_SLEEPY_TIMEOUTS more with that set).
 */

const harnesses: ComputerHarness[] = []
const make = (opts: Parameters<typeof computerHarness>[0] = {}): ComputerHarness => {
  const h = computerHarness(opts)
  harnesses.push(h)
  return h
}
afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.close()
})
const reads = (h: ComputerHarness) => h.requests().filter((r) => r.method === 'state.get')
const slowAt = (h: ComputerHarness): number | undefined => JSON.parse(h.rows.get(tierVerdictSetting('dev.fake.sleepy')) ?? '{}').slowAt

describe('slow apps', () => {
  it('asks a slow app once more with the longer wait, answers the read, and remembers the app', async () => {
    const h = make()
    const o = await h.run('computer_observe', { app: 'Sleepy' })
    expect(o.isError).toBe(false)
    const [first, second] = reads(h)
    expect(first.params.axTimeoutMs).toBeUndefined()
    expect(second.params.axTimeoutMs).toBe(AX_WALK.slowTimeoutMs)
    expect(slowAt(h)).toBeTypeOf('number')
    // the next call waits longer from its first question
    await h.run('computer_observe', { app: 'Sleepy' })
    expect(reads(h)).toHaveLength(3)
    expect(reads(h)[2].params.axTimeoutMs).toBe(AX_WALK.slowTimeoutMs)
  })

  it('an act is asked once more too, since the service ran none of it', async () => {
    const h = make()
    const o = await h.run('computer_act', { app: 'Sleepy', action: 'key', text: 'Tab' })
    expect(o.isError).toBe(false)
    expect(h.requests().filter((r) => r.method === 'action.run')).toHaveLength(2)
  })

  it('fails after the one retry, in words that say it was asked twice', async () => {
    const h = make({ env: { FAKE_SLEEPY_TIMEOUTS: '5', FAKE_NO_FEATURES: '1' } })
    const o = await h.run('computer_observe', { app: 'Sleepy' })
    expect(o.isError).toBe(true)
    expect(h.text(o)).toContain('Sleepy did not answer within 2 s and may be hung; it was asked again after a longer wait and still did not answer')
    // an older service is never sent the field it does not speak, and is asked once more all the same
    expect(reads(h)).toHaveLength(2)
    expect(reads(h).every((r) => r.params.axTimeoutMs === undefined)).toBe(true)
  })

  it('a closing read the app did not answer is read again, and the app remembered', async () => {
    const h = make({ env: { FAKE_SLEEPY_TIMEOUTS: '0', FAKE_SLEEPY_CLOSING: '1' } })
    const o = await h.run('computer_act', { app: 'Sleepy', action: 'key', text: 'Tab' })
    expect(o.isError).toBe(false)
    expect(o.body).toMatch(/^app "Sleepy" · window "Sleepy"/)
    expect(reads(h)).toHaveLength(1)
    expect(reads(h)[0].params.axTimeoutMs).toBe(AX_WALK.slowTimeoutMs)
    expect(slowAt(h)).toBeTypeOf('number')
  })

  it('a stop during the pause asks no more', async () => {
    const h = make({ env: { FAKE_SLEEPY_TIMEOUTS: '5' } })
    const stop = new AbortController()
    const call = h.run('computer_observe', { app: 'Sleepy' }, 't1', { signal: stop.signal })
    await new Promise((r) => setTimeout(r, 300))
    stop.abort()
    await call
    expect(reads(h)).toHaveLength(1)
  })
})

describe('windows found again', () => {
  it('a part of a title the window answered to before still names it after the title moved', async () => {
    const h = make()
    await h.run('computer_observe', { app: 'Renamey' })
    // the first type autosaves "Untitled" as "Draft.txt"
    await h.run('computer_act', { app: 'Renamey', action: 'type', text: 'a' })
    const o = await h.run('computer_observe', { app: 'Renamey', window: 'Untit' })
    expect(o.isError).toBe(false)
    expect(o.body).toMatch(/^app "Renamey" · window "Draft.txt"/)
  })
})
