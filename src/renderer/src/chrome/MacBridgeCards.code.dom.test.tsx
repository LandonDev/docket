// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { MacBridgeRequest } from '@server/shared/contract-macbridge'
import { dialogsChunk } from '../surfaces/chunks'

/**
 * A box thread's code card on this Mac (shared/computer/codeCard.ts, remote/macComputer.ts askCode): the bridge card
 * in B8's words, whose first press is Enter code… and opens B8's dialog with the window's picture; the code goes to
 * this Mac alone (`macBridge.code`), never as a decision. Deny stands. A thread not on screen gets a toast whose
 * Enter code… opens the same dialog where he is.
 */

let requests: MacBridgeRequest[] = []
const decided: unknown[][] = []
const given: unknown[][] = []
vi.mock('../lib/macBridge', async (original) => ({
  ...(await original<typeof import('../lib/macBridge')>()),
  startMacBridge: () => () => {},
  useMacBridgeRequests: () => requests,
  useAllMacBridgeRequests: () => requests,
  decideMacBridge: async (...args: unknown[]) => {
    decided.push(args)
  },
  giveMacBridgeCode: async (...args: unknown[]) => {
    given.push(args)
    return { taken: true }
  }
}))
vi.mock('../lib/macBridgeRules', async (original) => ({
  ...(await original<typeof import('../lib/macBridgeRules')>()),
  loadMacBridgeRules: async () => {},
  startMacBridgeRules: () => () => {}
}))
vi.mock('../lib/fs', async (original) => ({
  ...(await original<typeof import('../lib/fs')>()),
  fileMedia: vi.fn(async () => ({ kind: 'image', url: 'blob:window' }))
}))
vi.mock('../stores/workspace', () => ({
  useWorkspaceTabs: (pick: (s: unknown) => unknown) => pick({ tabs: [{ id: 't', layout: [] }], activeTabId: 't' })
}))
vi.mock('../lib/layout', () => ({ leafIds: (layout: string[]) => layout }))
const toasts = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: toasts.toast }))

const { MacBridgeToasts } = await import('./MacBridgeCards')
const { MacBridgeThreadCards } = await import('./MacBridgeThreadCards')

const CODE = '482913'
const card: MacBridgeRequest = {
  id: 'mb_1',
  environmentId: 'env_box',
  hostName: 'box',
  sessionId: 's1',
  threadTitle: 'Sign in to Cloudflare',
  kind: 'computer',
  method: 'mac.computer',
  computer: { app: 'Google Chrome', window: 'Cloudflare', actions: [] },
  code: { app: 'Google Chrome', site: 'Cloudflare', field: 'text field "Code"', picture: { path: '/mac/computer/bridged/0004.jpg', width: 1280, height: 800 } },
  createdAt: 1,
  expiresAt: 600_000,
  status: 'pending'
}

beforeAll(() => dialogsChunk.load(), 30_000)
afterEach(() => {
  cleanup()
  requests = []
  decided.length = 0
  given.length = 0
  toasts.toast.mockClear()
})

describe("a box thread's code card on this Mac", () => {
  it('names the site, the field and the app, and sends his code to this Mac alone', async () => {
    requests = [card]
    render(<MacBridgeThreadCards environmentId="env_box" sessionId="s1" />)
    expect(screen.getByText('Enter the code for Cloudflare')).toBeTruthy()
    expect(screen.getByText('text field "Code" in Google Chrome')).toBeTruthy()
    // the site is the title's: no window fact says it again, and no Allow
    expect(screen.queryByText(/window "Cloudflare"/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Enter code…' }))
    expect(await screen.findByText('Enter the code')).toBeTruthy()
    expect(screen.getByText('Cloudflare in Google Chrome')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('img[src*="window"]')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: CODE } })
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }))
    await waitFor(() => expect(given).toEqual([['mb_1', CODE]]))
    // the code never rides a decision
    expect(decided).toEqual([])
  })

  it('Deny is a decision and sends no code', async () => {
    requests = [card]
    render(<MacBridgeThreadCards environmentId="env_box" sessionId="s1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(decided).toEqual([['mb_1', false, false]]))
    expect(given).toEqual([])
  })

  it("a thread not on screen gets a toast whose Enter code… opens the dialog where he is, and it goes with the card", async () => {
    requests = [card]
    const view = render(<MacBridgeToasts />)
    await waitFor(() => expect(toasts.toast).toHaveBeenCalled())
    const [title, opts] = toasts.toast.mock.calls.at(-1) as [string, { action: { label: string; onClick: () => void }; cancel: { label: string } }]
    expect(title).toBe('Enter the code for Cloudflare')
    expect(opts.action.label).toBe('Enter code…')
    expect(opts.cancel.label).toBe('Deny')
    await act(async () => opts.action.onClick())
    expect(await screen.findByText('Enter the code')).toBeTruthy()
    expect(decided).toEqual([])
    // the card lapsed on the Mac: its dialog leaves with it
    requests = []
    view.rerender(<MacBridgeToasts />)
    await waitFor(() => expect(screen.queryByText('Enter the code')).toBeNull())
  })
})
