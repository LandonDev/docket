// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { MacBridgeRequest } from '@server/shared/contract-macbridge'
import type { FarAsk } from '@server/shared/farAsks'

/**
 * Asks answered from afar (D1a): an ask waiting on another of his computers is a toast named by that computer,
 * leading with the asker's host, the whole command and the thread that asks; Allow and Deny go through the box.
 */

type Shown = FarAsk & { via: string }
let asks: Shown[] = []
const decided: unknown[][] = []
vi.mock('../lib/farAsks', () => ({
  startFarAsks: () => {},
  useFarAsks: () => asks,
  decideFarAsk: async (...args: unknown[]) => {
    decided.push(args)
  }
}))
const toasts = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: toasts.toast }))

const { FarAskToasts } = await import('./MacBridgeCards')

const ask = (computer: string, id: string, over: Partial<MacBridgeRequest> = {}): Shown => ({
  computer,
  computerName: computer === 'env_mini' ? 'Mac mini' : '16-inch',
  target: 'own',
  floor: null,
  via: 'env_box',
  request: { id, environmentId: 'env_box', hostName: 'box', sessionId: 's1', threadTitle: 'Fix the gate', kind: 'run', method: 'mac.run', argv: ['bun', 'test'], cwd: '/Users/me/app', createdAt: 1, expiresAt: 600_000, status: 'pending', ...over }
})

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((ok) => setTimeout(ok, 0))
  })
}

afterEach(() => {
  cleanup()
  toasts.toast.mockClear()
  toasts.toast.dismiss.mockClear()
  decided.length = 0
})

describe('FarAskToasts', () => {
  it("names the computer the ask waits on, shows the asker and the command, and answers through the box", async () => {
    asks = [ask('env_mini', 'a1'), ask('env_mini', 'a2', { createdAt: 2 }), ask('env_16', 'b1')]
    render(<FarAskToasts />)
    await flush()
    expect(toasts.toast.mock.calls.map((c) => c[0])).toEqual(['box wants to run on Mac mini', 'box wants to run on 16-inch'])
    const [, options] = toasts.toast.mock.calls[0]!
    expect(options).toMatchObject({ id: 'far-ask:env_mini:a1', duration: Infinity, action: { label: 'Allow' }, cancel: { label: 'Deny' } })
    const text = render(<>{options.description}</>).container.textContent
    expect(text).toContain('bun test')
    expect(text).toContain('in /Users/me/app')
    expect(text).toContain('Fix the gate, and 1 more')
    options.action.onClick()
    options.cancel.onClick()
    await flush()
    expect(decided).toEqual([
      [asks[0], true],
      [asks[0], false]
    ])
  })

  it('dismisses a toast once its ask is answered or gone', async () => {
    asks = [ask('env_mini', 'a1')]
    const view = render(<FarAskToasts />)
    await flush()
    asks = []
    view.rerender(<FarAskToasts />)
    await flush()
    expect(toasts.toast.dismiss).toHaveBeenCalledWith('far-ask:env_mini:a1')
  })
})
