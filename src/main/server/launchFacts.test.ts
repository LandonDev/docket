import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configure, type ServiceView } from 'aliax-core'
import { flushLaunchFacts, keepLaunchFactsIn, readLaunchFact, writeLaunchFact } from './launchFacts'
import { AccountsService } from './accounts'
import { HeadroomStore } from './headroom'
import type { AccountsSnapshot } from '@shared/accounts'

/**
 * A launch answers windows from what the last launch kept (launchFacts.ts) while the slow reads behind it run:
 * the accounts picture (accounts.ts `answer`) and the doctor's rows (binaries.ts runDoctor).
 */

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-launch-facts-'))
  keepLaunchFactsIn(() => dir)
})
afterEach(() => {
  keepLaunchFactsIn(null)
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('launch facts', () => {
  it('keeps the newest value for the next launch, and reads none of another version', () => {
    writeLaunchFact('doctor', 1, { claude: 'old' })
    writeLaunchFact('doctor', 1, { claude: 'new' })
    expect(readLaunchFact('doctor', 1)).toBeNull()
    flushLaunchFacts()
    expect(readLaunchFact('doctor', 1)).toEqual({ claude: 'new' })
    expect(readLaunchFact('doctor', 2)).toBeNull()
    expect(existsSync(join(dir, 'launch-facts', 'doctor.json.tmp'))).toBe(false)
  })

  it('writes a second later by itself', async () => {
    vi.useFakeTimers()
    writeLaunchFact('jdks', 1, [])
    vi.advanceTimersByTime(1_000)
    vi.useRealTimers()
    await vi.waitFor(() => expect(JSON.parse(readFileSync(join(dir, 'launch-facts', 'jdks.json'), 'utf8'))).toEqual({ version: 1, value: [] }))
  })

  it('keeps nothing on a host that never named a place', () => {
    keepLaunchFactsIn(null)
    writeLaunchFact('doctor', 1, { claude: 'x' })
    flushLaunchFacts()
    expect(readLaunchFact('doctor', 1)).toBeNull()
    expect(existsSync(join(dir, 'launch-facts'))).toBe(false)
  })
})

describe('the accounts picture at launch', () => {
  let vaultDir: string
  beforeEach(() => {
    vaultDir = mkdtempSync(join(tmpdir(), 'tc-launch-vault-'))
    configure({ dataDir: vaultDir, secrets: { mode: 'fileKey' }, fetch: async () => { throw new Error('unexpected network') } })
  })
  afterEach(() => rmSync(vaultDir, { recursive: true, force: true }))

  function host() {
    let release!: () => void
    const slow = new Promise<void>((r) => (release = r))
    const headroom = new HeadroomStore({ environmentId: 'box', now: () => 0 })
    const svc = new AccountsService({
      vaultPresent: () => true, locked: () => false, owner: () => 'temp-code', now: () => 0,
      listServices: async () => {
        await slow
        return [{ id: 'claude-code', profiles: [{ name: 'now@x.com', createdAt: 0, active: true }] }] as ServiceView[]
      },
      pinned: () => null, headroom: () => headroom,
      usage: async () => [],
      markStale: () => {}
    })
    return { svc, release }
  }

  it("answers the last launch's picture at once, builds behind it and keeps the new one", async () => {
    const first = host()
    first.release()
    await first.svc.list()
    // A first launch with nothing kept waits for its build; the picture it pushes is kept.
    const pushed: AccountsSnapshot[] = []
    first.svc.onChange((s) => pushed.push(s))
    await first.svc.rebuildNow()
    flushLaunchFacts()
    const kept = readLaunchFact<AccountsSnapshot>('accounts', 1)
    expect(kept?.providers.claude.profiles.map((p) => p.name)).toEqual(['now@x.com'])
    first.svc.stop()

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const next = host()
    next.svc.start()
    const answer = await next.svc.answer()
    expect(answer.providers.claude.profiles.map((p) => p.name)).toEqual(['now@x.com'])
    // Every provider is there, as the wire expects, though nothing built yet.
    expect(answer.providers.codex).toBeDefined()
    // Routing never reads the kept picture: its read waits for the build.
    let routed = false
    const routing = next.svc.list().then(() => (routed = true))
    await Promise.resolve()
    expect(routed).toBe(false)
    next.release()
    await routing
    expect(await next.svc.answer()).toBe(await next.svc.list())
    next.svc.stop()
  })
})

describe("the doctor's rows at launch", () => {
  it.skipIf(process.platform === 'win32')("answers the last launch's rows and runs no --version before the launch settles", async () => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const facts = await import('./launchFacts')
    facts.keepLaunchFactsIn(() => dir)
    facts.writeLaunchFact('doctor', 1, { claude: { found: true, path: '/kept/claude', version: '9.9.9' } })
    facts.flushLaunchFacts()
    const execFile = vi.fn()
    vi.doMock('node:child_process', async () => ({ ...(await vi.importActual<object>('node:child_process')), execFile }))
    const { runDoctor } = await import('./drivers/binaries')
    const rows = await runDoctor()
    expect(rows.claude).toEqual({ found: true, path: '/kept/claude', version: '9.9.9' })
    expect(await runDoctor()).toBe(rows)
    expect(execFile).not.toHaveBeenCalled()
    vi.doUnmock('node:child_process')
    facts.keepLaunchFactsIn(null)
  })
})

describe("the doctor's Java row at launch", () => {
  it("answers the JDKs the last launch found until this one's search, held until the launch settles, ends", async () => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const facts = await import('./launchFacts')
    facts.keepLaunchFactsIn(() => dir)
    facts.writeLaunchFact('jdks', 1, [{ name: 'JavaSE-21', path: '/kept/jdk', version: 21 }])
    facts.flushLaunchFacts()
    const budget = await import('./spawnBudget')
    const search = vi.spyOn(budget, 'execFileBudgeted')
    const { javaDoctor } = await import('./lsp')
    expect(await javaDoctor()).toMatchObject({ found: true, path: '/kept/jdk', version: '21' })
    expect(search).not.toHaveBeenCalled()
    facts.keepLaunchFactsIn(null)
  })
})
