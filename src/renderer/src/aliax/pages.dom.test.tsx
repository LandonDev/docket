import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expectModalShape } from '@renderer/chrome/modalShape.testkit'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ServiceView, UsageReport } from 'aliax-core/shared/types'
import type { StatsBundle } from '@shared/aliaxStats'
import { emptyAccounts, type AccountsSnapshot } from '@server/shared/accounts'
import type { Link } from '@renderer/lib/tcserver/store'
import type { ServerPush } from '@renderer/lib/tcserver/types'
import { registry } from '@renderer/lib/connection'
import { accountsStore } from '@renderer/stores/accounts'
import { meterFor } from '@shared/usageMeter'
import { AccountsPage, StatsPage } from './pages'
import { clockTime } from '@renderer/lib/duration'

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))

// jsdom has no layout, so ResponsiveContainer would measure 0×0 and draw nothing.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 800, height: 300 }}>{children}</div>
    )
  }
})

const HOUR = 3_600_000
const now = Date.now()

const services = (): ServiceView[] => [
  {
    id: 'claude-code',
    name: 'Claude Code',
    installed: true,
    canAddAccount: true,
    canSaveCurrent: false,
    switchTargets: [],
    profiles: [{ name: 'a@x.com', email: 'a@x.com', nickname: 'Main', createdAt: 1, active: true }]
  },
  {
    id: 'codex',
    name: 'Codex',
    installed: true,
    canAddAccount: true,
    canSaveCurrent: false,
    switchTargets: [],
    profiles: []
  }
]

const report: UsageReport = {
  profileName: 'a@x.com',
  windows: [{ label: '5h', usedPercent: 30, resetsAt: now + 2.5 * HOUR, periodMs: 5 * HOUR }]
}

function snapshot(): AccountsSnapshot {
  const s = emptyAccounts()
  s.updatedAt = 1
  s.providers.claude = {
    pinned: 'a@x.com',
    owner: 'aliax',
    profiles: [{ name: 'a@x.com', createdAt: 1, active: true }],
    reports: [report]
  }
  return s
}

const emptyBundle = (): StatsBundle => ({
  generatedAt: now,
  totals: { turns: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, eph_1h: 0, eph_5m: 0 },
  pace: [],
  bySurface: [],
  byModel: [],
  byProject: [],
  byBranch: [],
  byTool: [],
  byEffort: [],
  stopReasons: [],
  daily: [],
  cacheDaily: [],
  worstCache: [],
  heatmap: [],
  sessionLengths: [],
  events: [],
  switchesDaily: [],
  utilisation: [],
  modelDaily: [],
  flow: []
})

/** A test may hold the usage refresh a forced reload runs, to see the page mid-removal. */
let heldRefresh: Promise<unknown> | null = null

class FakeLink implements Link {
  environmentId = 'local'
  profile = 'local' as const
  connected = true
  request<T>(method: string): Promise<T> {
    if (method === 'accounts.list') return Promise.resolve(snapshot() as T)
    if (method === 'accounts.refresh' && heldRefresh) return heldRefresh.then(() => snapshot() as T)
    return Promise.reject(new Error(`unexpected ${method}`))
  }
  listeners: ((push: ServerPush) => void)[] = []
  push(value: ServerPush): void { for (const listener of this.listeners) listener(value) }
  onPush(listener: (push: ServerPush) => void): () => void {
    this.listeners.push(listener)
    return () => { this.listeners = this.listeners.filter(l => l !== listener) }
  }
  onOpen(): () => void {
    return () => {}
  }
  onClose() {
    return () => {}
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

let aliax: { [K in keyof Window['aliax']]: ReturnType<typeof vi.fn> }

beforeEach(async () => {
  aliax = {
    listServices: vi.fn(async () => services()),
    capture: vi.fn(async () => ({ ok: true })),
    activate: vi.fn(async () => ({ ok: true })),
    remove: vi.fn(async () => ({ ok: true })),
    loginStart: vi.fn(async () => ({ ok: true })),
    loginCancel: vi.fn(async () => {}),
    addKey: vi.fn(async () => ({ ok: true, name: 'Meta key …LJYq' })),
    updateProfile: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => {}),
    startFresh: vi.fn(async () => ({ ok: true })),
    onAccountsChanged: vi.fn(() => () => {}),
    stats: vi.fn(async () => emptyBundle()),
    statsStatus: vi.fn(async () => ({ indexing: false, filesDone: 0, filesTotal: 0, rows: 0 })),
    statsReindex: vi.fn(async () => ({ ok: true }))
  }
  ;(window as unknown as { aliax: typeof aliax }).aliax = aliax
  const link = new FakeLink()
  vi.spyOn(registry, 'primary').mockReturnValue(link as unknown as ReturnType<typeof registry.primary>)
  accountsStore.attach(link)
  await flush()
})

afterEach(() => {
  heldRefresh = null
  cleanup()
  toasts.success.mockReset()
  toasts.error.mockReset()
  vi.unstubAllGlobals()
  accountsStore.reset()
  vi.restoreAllMocks()
})

describe('AccountsPage', () => {
  it('a vault that does not open says so in one line, and Start fresh asks once before it runs', async () => {
    const link = registry.primary() as unknown as FakeLink
    render(<AccountsPage />)
    await act(flush)
    expect(screen.queryByText('The vault on this computer does not open.')).toBeNull()
    const locked = snapshot()
    locked.updatedAt = 2
    locked.vaultLock = 'unwrap'
    await act(async () => { link.push({ push: 'accounts', snapshot: locked }) })
    expect(screen.getByText('The vault on this computer does not open.')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start fresh' })) })
    expect(aliax.startFresh).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('alertdialog')
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Start fresh' })); await flush() })
    expect(aliax.startFresh).toHaveBeenCalledTimes(1)
  })

  it("a given computer past its lease says so in one line, and nothing while it is current", async () => {
    const link = registry.primary() as unknown as FakeLink
    render(<AccountsPage />)
    await act(flush)
    const since = new Date(2026, 10, 3, 9).getTime()
    const current = snapshot()
    current.updatedAt = 2
    current.given = { paused: false, giver: "Landon's MacBook", since }
    await act(async () => { link.push({ push: 'accounts', snapshot: current }) })
    expect(screen.queryByText(/^Paused/)).toBeNull()
    const paused = snapshot()
    paused.updatedAt = 3
    paused.given = { paused: true, giver: "Landon's MacBook", since }
    await act(async () => { link.push({ push: 'accounts', snapshot: paused }) })
    const day = new Date(since).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    expect(screen.getByText(`Paused since ${day}, when Landon's MacBook was last in touch`)).toBeTruthy()
  })

  it('the existing refresh reports each failed host once and leaves the control usable', async () => {
    const refresh = vi.spyOn(accountsStore, 'refresh').mockRejectedValue(new Error('Box: key revoked\nMac: timeout\nBox: key revoked'))
    render(<AccountsPage />)
    await act(flush)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); await flush() })
    expect(refresh).toHaveBeenCalledWith('local', 'claude')
    expect(toasts.error.mock.calls.map(c => c[0])).toEqual(['Box: key revoked', 'Mac: timeout'])
    expect(screen.getByRole('button', { name: 'Refresh' }).hasAttribute('disabled')).toBe(false)
  })

  it("the title line holds one ghost small button, its verb alone with no icon, and the button pressed is the one that spins", async () => {
    let release: () => void = () => {}
    vi.spyOn(accountsStore, 'refresh').mockImplementation(() => new Promise<void>((resolve) => (release = resolve)) as never)
    render(<AccountsPage />)
    await act(flush)
    const actions = document.querySelector('[data-slot=page-actions]')!
    const button = within(actions as HTMLElement).getByRole('button', { name: 'Refresh' })
    expect(actions.children).toHaveLength(1)
    expect(button.getAttribute('data-variant')).toBe('ghost')
    expect(button.className).toContain('h-7')
    expect(button.querySelector('svg')).toBeNull()
    // The word ends at the button's edge, on the column's line, not centred in the room its busy state keeps.
    expect(button.querySelector('[data-slot=busy-label] > span')!.className).toContain('justify-end')
    await act(async () => { fireEvent.click(button); await flush() })
    expect(button.querySelector('[data-slot=busy-label]')!.hasAttribute('data-busy')).toBe(true)
    await act(async () => { release(); await flush() })
    expect(button.querySelector('[data-slot=busy-label]')!.hasAttribute('data-busy')).toBe(false)
  })

  it("a first read that fails says Couldn't load accounts, never the loading bones, and Refresh, the page's one verb, loads the rows", async () => {
    aliax.listServices.mockRejectedValueOnce(new Error('vault: EACCES'))
    render(<AccountsPage />)
    await act(flush)
    const line = screen.getByText("Couldn't load accounts")
    expect(line.closest('[role=alert]')!.className).toContain('text-destructive')
    expect(document.body.textContent).not.toContain('EACCES')
    expect(screen.queryByLabelText('Loading')).toBeNull()
    // One verb for the one read: no Retry on the line under Refresh.
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); await flush(); await flush() })
    expect(screen.queryByText("Couldn't load accounts")).toBeNull()
    expect(screen.getByRole('region', { name: 'Claude Code' })).toBeTruthy()
  })

  it('a later read that fails keeps the rows on screen and says so, Refresh its one way to read again', async () => {
    render(<AccountsPage />)
    await act(flush)
    expect(screen.getByRole('region', { name: 'Claude Code' })).toBeTruthy()
    aliax.listServices.mockRejectedValueOnce(new Error('timeout'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); await flush() })
    expect(screen.getByText("Couldn't load accounts")).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Claude Code' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('the five-minute poll only reads views and never clears cooldowns through a manual refresh', async () => {
    vi.useFakeTimers()
    try {
      const refresh = vi.spyOn(accountsStore, 'refresh')
      render(<AccountsPage />)
      await act(async () => { await Promise.resolve() })
      await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000) })
      expect(aliax.listServices).toHaveBeenCalledTimes(2)
      expect(refresh).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it('a recovery push removes Limited and restores the rail meter without reloading views', async () => {
    const link = registry.primary() as unknown as FakeLink
    render(<AccountsPage />)
    await act(flush)
    const limited = snapshot()
    limited.updatedAt = 2
    limited.providers.claude.reports = [{ profileName: 'a@x.com', windows: [{ label: '5h', usedPercent: 100 }, { label: 'Weekly', usedPercent: 100 }] }]
    limited.providers.claude.headroom = { 'a@x.com': { room: null, ratePerMin: 0, seenAt: now, throttledUntil: now + HOUR } }
    await act(async () => { link.push({ push: 'accounts', snapshot: limited }) })
    expect(screen.getAllByText('Limited').length).toBeGreaterThan(0)
    expect(meterFor('claude', accountsStore.get('local').snapshot, now)!.limited).not.toBeNull()
    const recovered = snapshot()
    recovered.updatedAt = 3
    await act(async () => { link.push({ push: 'accounts', snapshot: recovered }) })
    expect(screen.queryByText('Limited')).toBeNull()
    expect(meterFor('claude', accountsStore.get('local').snapshot, now)!.withRoom).toBe(1)
    expect(aliax.listServices).toHaveBeenCalledTimes(1)
  })

  it('renders each service section with the live usage from the shared snapshot', async () => {
    render(<AccountsPage />)
    await act(flush)

    expect(screen.getByRole('heading', { level: 1, name: 'Accounts' })).toBeTruthy()
    // The page explains nothing: the title stands alone, with no line under it.
    expect(screen.queryByText('The sign-ins and keys threads route through.')).toBeNull()
    expect(document.querySelector('[data-slot="page"] header p')).toBeNull()
    expect(screen.getByText('Claude Code')).toBeTruthy()
    expect(screen.getByText('Codex')).toBeTruthy()
    expect(screen.getByText('Main')).toBeTruthy()

    const bar = screen.getByRole('progressbar', { name: /^5h: 70 percent left, resets / })
    expect(bar.getAttribute('data-fill')).toBe('muted')
    const fill = bar.querySelector('[data-slot="progress-indicator"]') as HTMLElement
    expect(fill.style.transform).toBe('translateX(-30%)')

    // One read on mount; the snapshot and the mount do not both fire it.
    expect(aliax.listServices).toHaveBeenCalledTimes(1)
  })

  const addClaude = async () => {
    render(<AccountsPage />)
    await act(flush)
    const section = screen.getByRole('region', { name: 'Claude Code' })
    await act(async () => {
      fireEvent.click(within(section).getByRole('button', { name: 'Add account' }))
    })
    await act(flush)
  }

  it("Meta's Add key… opens the key dialog, saves through addKey and toasts the name", async () => {
    aliax.listServices.mockResolvedValue([
      ...services(),
      { id: 'meta', name: 'Meta Model API', installed: true, canAddAccount: false, canSaveCurrent: false, switchTargets: [], profiles: [] }
    ])
    render(<AccountsPage />)
    await act(flush)
    const section = screen.getByRole('region', { name: 'Meta Model API' })
    expect(within(section).queryByRole('button', { name: 'Sign in' })).toBeNull()
    expect(within(section).queryByRole('button', { name: 'Add account' })).toBeNull()
    await act(async () => {
      fireEvent.click(within(section).getByRole('button', { name: 'Add key…' }))
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Add Meta key')).toBeTruthy()
    fireEvent.change(within(dialog).getByLabelText('Key'), { target: { value: 'LLM_1607_secret' } })
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    })
    await act(flush)
    expect(aliax.addKey).toHaveBeenCalledWith({ serviceId: 'meta', name: undefined, key: 'LLM_1607_secret' })
    expect(toasts.success).toHaveBeenCalledWith('Added Meta key …LJYq')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a cancelled sign-in closes the dialog and says nothing', async () => {
    aliax.loginStart.mockResolvedValue({ ok: false, error: 'cancelled' })
    await addClaude()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toasts.error).not.toHaveBeenCalled()
    expect(toasts.success).not.toHaveBeenCalled()
  })

  it('a failed sign-in keeps the dialog with the error and Try again, never a toast', async () => {
    aliax.loginStart.mockResolvedValue({ ok: false, error: "Couldn't reach claude.ai" })
    await addClaude()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText("Couldn't reach claude.ai")).toBeTruthy()
    // The instruction leaves with the wait: nothing is left to finish in the window.
    expect(within(dialog).queryByText('Finish in the window that opened')).toBeNull()
    expect(toasts.error).not.toHaveBeenCalled()
    // The one dialog shape, its error the 12px red line every dialog says.
    expectModalShape(dialog)
    expect(within(dialog).getByText("Couldn't reach claude.ai").className).toContain('text-xs')
    aliax.loginStart.mockReturnValue(new Promise(() => {}))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    await act(flush)
    expect(aliax.loginStart).toHaveBeenCalledTimes(2)
    expect(aliax.loginStart).toHaveBeenLastCalledWith('claude-code', undefined)
    expect(within(screen.getByRole('dialog')).getByText('Finish in the window that opened')).toBeTruthy()
    expect(within(screen.getByRole('dialog')).queryByText('Waiting for sign-in')).toBeNull()
  })

  it("says a one-year token, a convert-all tally and a failed switch in the page's own words, never main's", async () => {
    heldRefresh = Promise.resolve()
    aliax.convertStatic = vi.fn(async () => ({ ok: true, name: 'a@x.com', notes: ['one-year token saved, lapses 11/26/2027'] }))
    render(<AccountsPage />)
    await act(flush)
    const section = screen.getByRole('region', { name: 'Claude Code' })
    const openRowMenu = async () => {
      await act(async () => { fireEvent.click(within(section).getByRole('button', { name: 'More actions for Main' })) })
    }
    await openRowMenu()
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Replace with a one-year token' })) })
    await act(flush)
    expect(toasts.success).toHaveBeenLastCalledWith('One-year token saved for Main')
    aliax.convertStatic.mockResolvedValue({ ok: false, error: 'no claude.ai session is stored for this account' })
    await openRowMenu()
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Replace with a one-year token' })) })
    await act(flush)
    expect(toasts.error).toHaveBeenLastCalledWith("Couldn't make a one-year token for Main")
    // A sign-in the person closed says nothing.
    toasts.error.mockReset()
    aliax.convertStatic.mockResolvedValue({ ok: false, error: 'cancelled' })
    await openRowMenu()
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Replace with a one-year token' })) })
    await act(flush)
    expect(toasts.error).not.toHaveBeenCalled()
    // Every account: main's tally as one comma sentence; any other error in the page's words.
    aliax.convertStatic.mockResolvedValue({ ok: false, error: '2 of 3 converted, 1 needs a sign-in', notes: ['2 of 3 converted', '1 needs a sign-in'] })
    await act(async () => { fireEvent.click(within(section).getByRole('button', { name: 'Claude Code actions' })) })
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Convert all to one-year tokens' })) })
    await act(flush)
    expect(toasts.error).toHaveBeenLastCalledWith('2 of 3 converted, 1 needs a sign-in')
    aliax.convertStatic.mockResolvedValue({ ok: false, error: 'a conversion is already running' })
    await act(async () => { fireEvent.click(within(section).getByRole('button', { name: 'Claude Code actions' })) })
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Convert all to one-year tokens' })) })
    await act(flush)
    expect(toasts.error).toHaveBeenLastCalledWith("Couldn't make the one-year tokens")
    // A refused switch names the account, never "unknown profile".
    aliax.loginStart.mockResolvedValue({ ok: true, name: 'a@x.com' })
    await act(async () => { fireEvent.click(within(section).getByRole('button', { name: 'Add account' })) })
    await act(flush)
    const [, options] = toasts.success.mock.calls.at(-1) as [string, { action: { onClick: () => void } }]
    aliax.activate.mockResolvedValue({ ok: false, error: 'unknown profile' })
    await act(async () => { options.action.onClick() })
    await act(flush)
    expect(toasts.error).toHaveBeenLastCalledWith("Couldn't switch to Main")
    expect(JSON.stringify([...toasts.error.mock.calls, ...toasts.success.mock.calls])).not.toMatch(/unknown profile|lapses|already running/)
  })

  it("a failed Codex sign-in says so in plain words in the dialog, never the CLI's exit or path", async () => {
    aliax.loginStart.mockResolvedValue({ ok: false, error: 'spawn /opt/homebrew/bin/codex ENOENT' })
    render(<AccountsPage />)
    await act(flush)
    const section = screen.getByRole('region', { name: 'Codex' })
    await act(async () => { fireEvent.click(within(section).getByRole('button', { name: 'Add account' })) })
    await act(flush)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText("Couldn't sign in to Codex").className).toContain('text-destructive')
    expect(dialog.textContent).not.toMatch(/ENOENT|homebrew|exited/)
    expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('a refreshed sign-in says Updated, and a new one Added with Switch to it', async () => {
    aliax.loginStart.mockResolvedValue({ ok: true, name: 'Main', notes: ['Sign-in refreshed'] })
    await addClaude()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toasts.success).toHaveBeenCalledWith('Updated Main', { description: undefined })
    cleanup()

    aliax.loginStart.mockResolvedValue({ ok: true, name: 'New', notes: ['Saved without its claude.ai session'] })
    await addClaude()
    const [text, options] = toasts.success.mock.calls.at(-1) as [string, { description?: string; action?: { label: string } }]
    expect(text).toBe('Added New')
    expect(options.description).toBe('Saved without its claude.ai session')
    expect(options.action?.label).toBe('Switch to it')
  })
})

describe('AccountsPage, removing an account', () => {
  const withSpare = (): ServiceView[] => {
    const list = services()
    list[0].profiles.push({ name: 'b@x.com', email: 'b@x.com', nickname: 'Spare', createdAt: 2, active: false })
    return list
  }
  const askRemoveSpare = async () => {
    aliax.listServices.mockResolvedValue(withSpare())
    render(<AccountsPage />)
    await act(flush)
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Spare' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    return screen.getByRole('alertdialog')
  }

  it('asks first, naming the account, and only its Remove removes', async () => {
    const dialog = await askRemoveSpare()
    expect(within(dialog).getByText('Remove Spare?')).toBeTruthy()
    expect(within(dialog).getByText('Its saved sign-in is deleted. Signing in again brings it back.')).toBeTruthy()
    expect(aliax.remove).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    })
    expect(aliax.remove).toHaveBeenCalledWith('claude-code', 'b@x.com')
  })

  it("a refusal is the confirm's red line, and the confirm stays", async () => {
    aliax.remove.mockResolvedValue({ ok: false, error: 'The account is in use' })
    const dialog = await askRemoveSpare()
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    })
    await act(flush)
    expect(screen.getByRole('alertdialog').textContent).toContain('The account is in use')
    expect((within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(false)
    expect(toasts.error).not.toHaveBeenCalled()
  })

  it('the confirm outlives its row: the list lands without the account, and the dialog still plays its exit', async () => {
    let release = () => {}
    heldRefresh = new Promise<void>((resolve) => (release = resolve))
    const dialog = await askRemoveSpare()
    // The removal re-reads the list, which no longer has Spare.
    aliax.listServices.mockResolvedValue(services())
    const ended: boolean[] = []
    // jsdom runs no animation, so the exit's mark is the popup turning closed while it is still mounted.
    const watch = new MutationObserver(() => ended.push(dialog.hasAttribute('data-closed')))
    watch.observe(dialog, { attributes: true })
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    })
    await act(flush)
    // The row is gone; the confirm is still on screen, its verb spinning.
    expect(screen.queryByRole('button', { name: 'More actions for Spare' })).toBeNull()
    expect(screen.getByRole('alertdialog')).toBe(dialog)
    expect(dialog.getAttribute('aria-busy')).toBe('true')
    await act(async () => {
      release()
      await flush()
    })
    await act(flush)
    expect(toasts.success).toHaveBeenCalledWith('Removed')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    watch.disconnect()
    // It closed itself (its exit, then onDone), never by leaving with its row.
    expect(ended).toContain(true)
  })
})

describe('StatsPage', () => {
  it('says there is nothing to show for an empty bundle', async () => {
    render(<StatsPage />)
    await act(flush)
    await act(flush)
    expect(aliax.stats).toHaveBeenCalled()
    expect(screen.getByRole('heading', { level: 1, name: 'Stats' })).toBeTruthy()
    expect(screen.getByText('Nothing to show yet')).toBeTruthy()
    expect(screen.getByText(/^No Claude Code or Codex session logs on this (computer|Mac)\.$/)).toBeTruthy()
  })

  it('the title line holds Reindex alone, a ghost small button with no icon', async () => {
    render(<StatsPage />)
    await act(flush)
    const actions = document.querySelector('[data-slot=page-actions]')!
    expect(actions.children).toHaveLength(1)
    const button = within(actions as HTMLElement).getByRole('button', { name: 'Reindex' })
    expect(button.getAttribute('data-variant')).toBe('ghost')
    expect(button.className).toContain('h-7')
    expect(button.querySelector('svg')).toBeNull()
    expect(button.textContent).toBe('Reindex')
    expect(button.querySelector('[data-slot=busy-label] > span')!.className).toContain('justify-end')
  })

  it('counts a Reindex as it runs, and says a refused one in red with its reason on hover alone', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      render(<StatsPage />)
      await act(flush)
      await act(flush)
      // The first pass is done: the poll has stopped.
      await act(async () => { vi.advanceTimersByTime(2600) })
      await act(flush)
      let finish: (r: { ok: false; error: string }) => void = () => {}
      aliax.statsReindex.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }) as never)
      aliax.statsStatus.mockResolvedValue({ indexing: true, filesDone: 40, filesTotal: 900, rows: 10 })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reindex' })) })
      await act(async () => { vi.advanceTimersByTime(2600) })
      await act(flush)
      expect(screen.getByText('Indexing 40 of 900 session logs')).toBeTruthy()
      aliax.statsStatus.mockResolvedValue({ indexing: false, filesDone: 900, filesTotal: 900, rows: 10 })
      await act(async () => { finish({ ok: false, error: 'SQLITE_BUSY: database is locked' }) })
      await act(flush)
      const line = screen.getByText("Couldn't reindex")
      expect(line.className).toContain('text-destructive')
      expect(document.body.textContent).not.toContain('SQLITE_BUSY')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a Reindex over drawn charts draws the sections\' bones until it lands, then the new charts', async () => {
    const b = emptyBundle()
    b.totals = { ...b.totals, turns: 40 }
    b.daily = [{ day: '2026-10-08', claude: 3000, codex: 1000 }]
    aliax.stats.mockResolvedValue(b)
    render(<StatsPage />)
    await act(flush)
    await act(flush)
    expect(document.querySelector('[aria-busy=true]')).toBeNull()
    let finish: (r: { ok: true }) => void = () => {}
    aliax.statsReindex.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }) as never)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reindex' })) })
    expect(document.querySelector('[aria-busy=true]')).toBeTruthy()
    expect(document.querySelector('[data-section-skeleton="Daily output"]')).toBeTruthy()
    await act(async () => { finish({ ok: true }) })
    await act(flush)
    expect(document.querySelector('[aria-busy=true]')).toBeNull()
  })

  it('says how far indexing has got, and Reindex reindexes', async () => {
    aliax.statsStatus.mockResolvedValue({ indexing: true, filesDone: 120, filesTotal: 3400, rows: 0 })
    render(<StatsPage />)
    await act(flush)
    await act(flush)
    // The page's line alone says the progress; a first index is a load, not an empty page.
    expect(screen.getAllByText('Indexing 120 of 3,400 session logs')).toHaveLength(1)
    expect(document.querySelector('[aria-busy=true]')).toBeTruthy()
    expect(screen.queryByText('Nothing to show yet')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reindex' }))
    })
    expect(aliax.statsReindex).toHaveBeenCalledTimes(1)
  })

  it('says no count while the pass has none yet: never "0 of 0"', async () => {
    aliax.statsStatus.mockResolvedValue({ indexing: true, filesDone: 0, filesTotal: 0, rows: 0 })
    render(<StatsPage />)
    await act(flush)
    await act(flush)
    expect(screen.getAllByText('Indexing session logs…')).toHaveLength(1)
    expect(document.body.textContent).not.toContain('0 of 0')
  })

  it('says a stats worker that is gone in one red line, never that there are no session logs', async () => {
    aliax.stats.mockResolvedValue({ ...emptyBundle(), unavailable: 'exited (1)' })
    render(<StatsPage />)
    await act(flush)
    await act(flush)
    const line = screen.getByText("Couldn't load the stats")
    expect(line.className).toContain('text-destructive')
    // The worker's own words are the tooltip's alone.
    expect(document.body.textContent).not.toContain('exited (1)')
    expect(line.closest('p')!.className).toContain('text-xs')
    expect(screen.queryByText('No Claude Code or Codex session logs on this machine.')).toBeNull()
    expect(screen.queryByText('Nothing to show yet')).toBeNull()
    expect(screen.getByRole('button', { name: 'Reindex' })).toBeTruthy()
  })

  it('renders every chart from a populated bundle', async () => {
    const b = emptyBundle()
    b.totals = { turns: 40, input: 9000, output: 4000, cache_read: 80000, cache_write: 6000, eph_1h: 3000, eph_5m: 3000 }
    b.pace = [
      {
        service: 'claude-code',
        label: '5h',
        cycles: 4,
        nowFrac: 0.5,
        nowPercent: 30,
        normalPercent: 40,
        projectedPercent: 60,
        exhaustsAtFrac: null,
        periodMs: 5 * HOUR,
        points: [
          { frac: 0, hours: 0, p25: 0, median: 0, p75: 0, current: 0 },
          { frac: 0.5, hours: 2.5, p25: 20, median: 40, p75: 60, current: 30 }
        ]
      }
    ]
    b.bySurface = [{ name: 'CLI', value: 30 }, { name: 'App', value: 10 }]
    b.byModel = [{ name: 'claude-opus-5-5', value: 3000, turns: 30 }, { name: 'gpt-5-5', value: 1000, turns: 10 }]
    b.byProject = [{ name: 'temp-code', value: 4000, turns: 40 }]
    b.byBranch = [{ name: 'master', value: 4000 }]
    b.byTool = [{ name: 'Bash', value: 20, kind: 'builtin' }]
    b.byEffort = [{ name: 'high', value: 40 }]
    b.stopReasons = [{ name: 'tool_use', value: 30 }, { name: 'end_turn', value: 10 }]
    b.daily = [{ day: '2026-10-08', claude: 3000, codex: 1000 }, { day: '2026-10-09', claude: 2000, codex: 500 }]
    b.cacheDaily = [{ day: '2026-10-08', hit: 90 }, { day: '2026-10-09', hit: 85 }]
    b.worstCache = [{ session: 's1', project: 'temp-code', hit: 40, output: 500 }]
    b.heatmap = [{ dow: 1, hour: 10, value: 5 }]
    b.sessionLengths = [{ bucket: '<5m', value: 3 }]
    b.events = [{ kind: 'switch', value: 2 }]
    b.switchesDaily = [{ day: '2026-10-09', value: 2 }]
    b.utilisation = [{ account: 'a@x.com', label: 'Main', peak: 80, avg: 40 }]
    b.modelDaily = [{ day: '2026-10-09', model: 'claude-opus-5-5', value: 3000 }]
    b.flow = [{ surface: 'CLI', model: 'claude-opus-5-5', project: 'temp-code', value: 30 }]
    aliax.stats.mockResolvedValue(b)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Panels mount their chart once near the viewport; here every panel is.
    class SeenObserver {
      constructor(private cb: IntersectionObserverCallback) {}
      observe(): void {
        this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      disconnect(): void {}
    }
    vi.stubGlobal('IntersectionObserver', SeenObserver)

    const { container } = render(<StatsPage />)
    await act(flush)
    await act(flush)
    expect(screen.queryByText('Nothing to show yet')).toBeNull()
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings).toEqual([
      'Pace',
      'Daily output',
      'Model mix',
      'Top projects',
      'Cache hit rate',
      'Busiest hours',
      'Tools used'
    ])
    expect(screen.queryByText('Least headroom')).toBeNull()
    expect(screen.queryByText('Subscriptions')).toBeNull()
    // The window it counts, and the time alone today (dayTime), never a weekday on the day itself.
    const line = screen.getByText(/^40 turns in the last 30 days, updated /)
    expect(line.textContent).toBe(`40 turns in the last 30 days, updated ${clockTime(b.generatedAt)}`)
    expect(container.querySelectorAll('[data-chart]').length).toBe(6)
    expect(errors).not.toHaveBeenCalled()
  })
})
