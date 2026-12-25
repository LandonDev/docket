import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyAccounts, type AccountsSnapshot } from '@shared/accounts'

/** The stats worker as main sees it: how many started, and what each was sent. */
const stats = vi.hoisted(() => ({ started: 0, posted: [] as { type: string; account?: string }[] }))
const dir = vi.hoisted(() => ({ path: '' }))

vi.mock('node:worker_threads', async (original) => ({
  ...(await original<typeof import('node:worker_threads')>()),
  Worker: class {
    constructor() {
      stats.started++
    }
    postMessage(message: { type: string }): void {
      stats.posted.push(message)
    }
    on(): void {}
    unref(): void {}
  }
}))
vi.mock('electron', () => ({ app: { getPath: () => dir.path }, BrowserWindow: { getAllWindows: () => [] }, ipcMain: {}, net: {}, safeStorage: {}, session: {}, shell: {} }))
vi.mock('./aliax/signInWatch', () => ({ watchSignIns: () => {} }))
vi.mock('./aliax/staticTokens', () => ({ StaticTokens: class { start(): void {} } }))

beforeEach(() => {
  dir.path = mkdtempSync(join(tmpdir(), 'tc-usage-record-'))
  stats.started = 0
  stats.posted = []
  vi.resetModules()
  vi.stubEnv('HOME', dir.path)
  vi.stubEnv('TEMP_CODE_USER_DATA', dir.path)
  vi.stubEnv('TEMP_CODE_ALIAX_DATA_DIR', join(dir.path, 'aliax'))
  // The box runs under a virtual display: a display alone makes no desktop.
  vi.stubEnv('DISPLAY', ':99')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir.path, { recursive: true, force: true })
})

/** One provider read, one app event and one rebuilt snapshot, through the app's own hooks. Answers the headroom's samples. */
async function readUsage(headless: '0' | '1'): Promise<string[]> {
  vi.stubEnv('TEMP_CODE_HEADLESS', headless)
  const { configureAliax } = await import('./aliax')
  const { registerAliaxPages } = await import('./aliaxPages')
  const { usageSamples } = await import('./server/usageSamples')
  const { hooks } = await import('aliax-core/config')
  const headroom: string[] = []
  const listeners: ((snapshot: AccountsSnapshot) => void)[] = []
  configureAliax('env_test')
  usageSamples.current = (_service, account, window) => headroom.push(`${account} ${window.label}`)
  registerAliaxPages({ accounts: { nudge() {}, onChange: (l: (s: AccountsSnapshot) => void) => listeners.push(l), mint: null }, accountSync: {} } as never)

  hooks().onUsageSample?.({ service: 'codex', account: 'read', label: '5h', usedPercent: 10 })
  hooks().onAppEvent?.('switch', 'codex', 'switched')
  const snapshot = emptyAccounts()
  snapshot.providers.claude.reports = [{ profileName: 'polled', windows: [{ label: '5h', usedPercent: 20 }] }]
  for (const listener of listeners) listener(snapshot)
  return headroom
}

// The first import of the main process's modules is cold, 13 s on a loaded host: hence the long limits.
it('a headless host keeps no usage record: no stats worker starts, and the headroom still hears every read', async () => {
  expect(await readUsage('1')).toEqual(['read 5h'])
  expect(stats).toEqual({ started: 0, posted: [] })
}, 120_000)

it('a desktop records every read, app event and rebuilt snapshot in one stats worker', async () => {
  expect(await readUsage('0')).toEqual(['read 5h'])
  expect(stats.started).toBe(1)
  expect(stats.posted.map((m) => `${m.type} ${m.account}`)).toEqual(['sample read', 'appEvent switched', 'sample polled'])
}, 120_000)
