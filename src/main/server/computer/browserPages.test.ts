import { afterEach, expect, it } from 'vitest'
import { computerHarness, type ComputerHarness } from './runHarness'

// No call is refused for the page a browser shows (removed 2026-12-08, docs/computer-protocol.md §25.12): the host
// never asks the service for a tab's address, and sends none for it to hold a step to, so an old service checks nothing.

const open: ComputerHarness[] = []
afterEach(async () => {
  for (const harness of open.splice(0)) await harness.close()
})
function make(url?: string): ComputerHarness {
  const h = computerHarness({ env: url ? { FAKE_BROWSER_URL: url } : {} })
  open.push(h)
  return h
}

const cases = [
  ['a browser window with no readable address', undefined, { app: 'Webby', window: 'Web front' }],
  ['an Electron app', undefined, { app: 'Electrony' }],
  ['a background tab', undefined, { app: 'Webby', window: 'Web report' }],
  ['a page on a Docket address', 'http://127.0.0.1:7677/ui', { app: 'Webby', window: 'Web front' }]
] as const

it.each(cases)('reads and acts on %s, in a Code and a Work thread', async (_name, url, target) => {
  for (const scope of ['code', 'work'] as const) {
    const h = make(url)
    h.set('t1', { scope, permission: 'auto' })
    const read = await h.run('computer_observe', target)
    expect(read.isError, read.body ?? undefined).toBe(false)
    const act = await h.run('computer_act', { ...target, action: 'key', text: 'Tab' })
    expect(act.isError, act.body ?? undefined).toBe(false)
    const requests = h.requests()
    expect(requests.some((req) => req.method === 'state.get')).toBe(true)
    expect(requests.some((req) => req.method === 'action.run' || req.method === 'action.batch')).toBe(true)
    expect(requests.map((req) => req.method)).not.toContain('browser.target')
    for (const req of requests) {
      expect(req.params).not.toHaveProperty('browserUrl')
      expect(req.params).not.toHaveProperty('browserInputBudget')
    }
  }
})

it('selects a background tab a call names and goes on', async () => {
  const h = make()
  h.set('t1', { scope: 'code', permission: 'auto' })
  const read = await h.run('computer_observe', { app: 'Webby', window: 'Web report' })
  expect(read.isError, read.body ?? undefined).toBe(false)
  expect(read.body).toContain('Web report - Webby')
})
