// His local time: the lapse words below are read in US Eastern, as on the box.
process.env.TZ = 'America/New_York'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import { lapseLine, lapseStage, rowsForSector, type HealthReport, type HealthRow, type Lapse, type WorkScope } from '@shared/work'
import { openDb, Store } from '../db'
import type { Peers } from '../remote/peers'
import type { SessionRegistry } from '../sessions'
import type { WorkPartDeps } from './ctx'
import { checkHost, cleanRow, HEALTH_CHECK_MS, HEALTH_KEEP_MS, healthText, lapsesOf, redactLine } from './health'
import type { WorkCtx, WorkModule } from './modules'

const scopes = new Map<string, WorkScope>()
vi.mock('./scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./scope')>()),
  scopePart: (_ctx: WorkCtx, _deps: WorkPartDeps) => ({
    scopeOf: (id: string) => scopes.get(id) ?? null,
    mentionReach: () => null,
    createWorkspace: async () => {
      throw new Error('not in this test')
    },
    admitSession: () => {}
  })
}))
const { startWork } = await import('./ctx')

const DAY = 86_400_000
const row = (over: Partial<HealthRow> = {}): HealthRow => ({ id: 'mail.thing', pillar: 'mail', group: 'Mail', title: 'Thing', state: 'working', ...over })
const ctx = { host: 'env_box', log: () => {} } as unknown as WorkCtx
const never = new AbortController().signal

describe('checkHost', () => {
  it("gathers every pillar's rows, each held to its own pillar and one line", async () => {
    const modules = [
      { id: 'lifeos', health: { check: async () => [row({ id: 'lifeos.signin', pillar: 'mail', group: 'LifeOS', title: 'Sign-in', line: 'Signed in\n  as  him' })] } },
      { id: 'office', health: { check: async () => [row({ id: 'office.excel', group: 'Office', title: 'Excel', state: 'needs-you' })] } },
      { id: 'tasks' }
    ] as unknown as WorkModule[]
    const report = await checkHost(ctx, modules, new Map(), never, () => 42)
    expect(report).toEqual({
      host: 'env_box',
      at: 42,
      rows: [
        { id: 'lifeos.signin', pillar: 'lifeos', group: 'LifeOS', title: 'Sign-in', state: 'working', line: 'Signed in as him' },
        { id: 'office.excel', pillar: 'office', group: 'Office', title: 'Excel', state: 'needs-you' }
      ]
    })
  })

  it('turns a check that throws into one broken row and keeps the others', async () => {
    const modules = [
      { id: 'google', health: { check: async () => Promise.reject(new Error('quota')) } },
      { id: 'office', health: { check: async () => [row({ id: 'office.word' })] } }
    ] as unknown as WorkModule[]
    const { rows } = await checkHost(ctx, modules, new Map(), never)
    expect(rows.map((r) => [r.id, r.state, r.group, r.line])).toEqual([
      ['google.check', 'broken', 'Google', 'Did not answer: quota'],
      ['office.word', 'working', 'Mail', undefined]
    ])
  })

  it('gives up on a check that does not answer in time, and tells its signal', async () => {
    vi.useFakeTimers()
    try {
      let heard = false
      const modules = [
        {
          id: 'browser',
          health: {
            check: (_c: WorkCtx, signal: AbortSignal) =>
              new Promise<HealthRow[]>(() => signal.addEventListener('abort', () => (heard = true)))
          }
        }
      ] as unknown as WorkModule[]
      const pending = checkHost(ctx, modules, new Map(), never)
      await vi.advanceTimersByTimeAsync(HEALTH_CHECK_MS + 1)
      const { rows } = await pending
      expect(rows).toEqual([expect.objectContaining({ id: 'browser.check', state: 'broken', line: `Did not answer: no answer in ${HEALTH_CHECK_MS / 1000} s` })])
      expect(heard).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cuts off a pillar that ignores a signal already aborted, and answers at once', async () => {
    const gone = new AbortController()
    gone.abort()
    const modules = [{ id: 'office', health: { check: () => new Promise<HealthRow[]>(() => {}) } }] as unknown as WorkModule[]
    const { rows } = await checkHost(ctx, modules, new Map(), gone.signal)
    expect(rows).toEqual([expect.objectContaining({ id: 'office.check', line: 'Did not answer: cancelled' })])
  })

  it('lists a pillar that did not load as broken', async () => {
    const { rows } = await checkHost(ctx, [], new Map([['frameio', 'work: frameio did not load: no module']]), never)
    expect(rows).toEqual([expect.objectContaining({ id: 'frameio.check', group: 'Frame.io', state: 'broken', line: 'work: frameio did not load: no module' })])
  })
})

describe('cleanRow', () => {
  it('passes on only an allowed fix: never a send, a grant or the switch, nor a page it does not know', () => {
    expect(cleanRow(row({ fix: { kind: 'run', label: 'Sign out', method: 'work.lifeos.signOut' } }), 'lifeos').fix).toEqual({ kind: 'run', label: 'Sign out', method: 'work.lifeos.signOut' })
    // A run fix keeps the few short words it names (a tenant): Office's Sign out lost its tenant here and failed on every host.
    expect(cleanRow(row({ fix: { kind: 'run', label: 'Sign out', method: 'work.office.live.signOut', params: { tenant: 'purdue0' } } }), 'office').fix).toEqual({ kind: 'run', label: 'Sign out', method: 'work.office.live.signOut', params: { tenant: 'purdue0' } })
    // Nothing nested and nothing long rides a fix.
    expect(cleanRow(row({ fix: { kind: 'run', label: 'Sign out', method: 'work.office.live.signOut', params: { tenant: { $ne: '' } } } }), 'office').fix).toEqual({ kind: 'run', label: 'Sign out', method: 'work.office.live.signOut' })
    expect(cleanRow(row({ fix: { kind: 'run', label: 'Sign out', method: 'work.office.live.signOut', params: { tenant: 'x'.repeat(121) } } }), 'office').fix).toEqual({ kind: 'run', label: 'Sign out', method: 'work.office.live.signOut' })
    for (const method of ['work.outbox.send', 'work.outbox.grant', 'work.set'] as const) expect(cleanRow(row({ fix: { kind: 'run', label: 'Fix', method } }), 'mail').fix).toBeUndefined()
    expect(cleanRow(row({ fix: { kind: 'open', label: 'Open', url: 'javascript:alert(1)' } }), 'mail').fix).toBeUndefined()
    expect(cleanRow(row({ fix: { kind: 'page', label: 'Go', page: 'settings:anything' } }), 'mail').fix).toBeUndefined()
    expect(cleanRow(row({ fix: { kind: 'page', label: 'Pair…', page: 'settings:work' } }), 'office').fix).toEqual({ kind: 'page', label: 'Pair…', page: 'settings:work' })
  })

  it("carries a LifeOS row's state by its name, and no word that is not one", () => {
    expect(cleanRow(row({ lifeos: 'pairing' }), 'lifeos').lifeos).toBe('pairing')
    expect(cleanRow(row({ lifeos: 'asleep' as never }), 'lifeos')).not.toHaveProperty('lifeos')
  })

  it('blanks whatever looks like a secret in a line, whichever pillar wrote it', () => {
    const jwt = `eyJ${'a'.repeat(12)}.${'b'.repeat(12)}.${'c'.repeat(12)}`
    expect(redactLine(`refused ${jwt} with Bearer abc.def at https://x/cb?code=SECRET1&state=ok and lo_${'z'.repeat(12)}`)).toBe('refused [jwt] with Bearer [secret] at https://x/cb?code=[secret]&state=ok and [secret]')
    expect(cleanRow(row({ line: `401 for token=${'q'.repeat(20)}` }), 'mail').line).toBe('401 for token=[secret]')
  })

  it('drops what a row did not declare, reads an unknown state as broken and cuts a long line', () => {
    const dirty = { ...row({ line: 'x'.repeat(500) }), state: 'fine', secret: 'tok_123' } as unknown as HealthRow
    const clean = cleanRow(dirty, 'mail')
    expect(clean).not.toHaveProperty('secret')
    expect(clean.state).toBe('broken')
    expect(clean.line).toHaveLength(200)
  })
})

describe('lapses', () => {
  it('answers every pillar’s lapses soonest first, and leaves out one that throws', () => {
    const log = vi.fn()
    const modules = [
      { id: 'browser', health: { check: async () => [], lapses: (): Lapse[] => [{ id: 'browser.vm', pillar: 'mail', title: 'Windows evaluation', until: 300 }] } },
      { id: 'frameio', health: { check: async () => [], lapses: (): Lapse[] => [{ id: 'frameio.token', pillar: 'frameio', title: 'Frame.io', until: 100 }] } },
      {
        id: 'google',
        health: {
          check: async () => [],
          lapses: () => {
            throw new Error('bad file')
          }
        }
      }
    ] as unknown as WorkModule[]
    expect(lapsesOf({ ...ctx, log } as WorkCtx, modules).map((l) => [l.id, l.pillar, l.until])).toEqual([
      ['frameio.token', 'frameio', 100],
      ['browser.vm', 'browser', 300]
    ])
    expect(log).toHaveBeenCalledWith('google lapses: bad file')
  })

  it('is due 14 days before and again the day before, and stays due once past', () => {
    const now = Date.UTC(2027, 0, 1)
    expect(lapseStage(now + 20 * DAY, now)).toBeNull()
    expect(lapseStage(now + 14 * DAY, now)).toBe(0)
    expect(lapseStage(now + 3 * DAY, now)).toBe(0)
    expect(lapseStage(now + DAY / 2, now)).toBe(1)
    expect(lapseStage(now - DAY, now)).toBe(1)
  })

  it('reads in his words, in US time, today and tomorrow by the calendar', () => {
    const now = Date.UTC(2026, 10, 20, 15)
    const zone = 'America/Chicago'
    expect(lapseLine(Date.UTC(2027, 1, 17, 6, 22), now, zone)).toBe('Ends Feb 17, 2027, 12:22 AM Central')
    expect(lapseLine(Date.UTC(2026, 11, 3, 23), now, zone)).toBe('Ends Dec 3, 5:00 PM Central')
    expect(lapseLine(Date.UTC(2026, 10, 21, 5, 30), now, zone)).toBe('Ends today, 11:30 PM Central')
    expect(lapseLine(Date.UTC(2026, 10, 21, 14), now, zone)).toBe('Ends tomorrow, 8:00 AM Central')
    expect(lapseLine(Date.UTC(2026, 10, 19, 14), now, zone)).toBe('Ended Nov 19')
  })
})

describe('healthText', () => {
  it('keeps sync instants on the wire and names their zone when a thread reads them', () => {
    const at = Date.UTC(2026, 10, 24, 5, 30)
    const source = cleanRow(row({ line: 'Synced', at }), 'mail')
    expect(source).toMatchObject({ line: 'Synced', at })
    const reports = [{ name: 'Box', report: { host: 'box', at, rows: [source] } }]
    expect(healthText(reports, 'all', 'America/Chicago', at + 60_000)).toContain('Synced 11:30 PM Central')
    expect(healthText(reports, 'all', 'America/Chicago', at + 3_600_000)).toContain('Synced Nov 23')
  })

  const report: HealthReport = {
    host: 'env_box',
    at: 0,
    rows: [
      row({ id: 'lifeos.source:a', group: 'Mail and calendar', title: 'cosmic mail', sector: 'cosmic' }),
      row({ id: 'lifeos.source:b', group: 'Mail and calendar', title: 'purdue mail', sector: 'purdue', state: 'broken', line: 'Token expired' }),
      row({ id: 'office.outlook', group: 'Office', title: 'Outlook', state: 'needs-you', line: 'New Outlook cannot be scripted', fix: { kind: 'page', label: 'Sign in…', page: 'lifeos-sign-in' } })
    ]
  }

  it("shows a thread its own sector's rows and none of another's, worst first", () => {
    const text = healthText([{ name: 'This host', report }], 'purdue', 'America/Chicago')
    expect(text).not.toContain('cosmic mail')
    expect(text.split('\n')).toEqual([
      'This host',
      '- Mail and calendar / purdue mail: BROKEN. Token expired',
      '- Office / Outlook: NEEDS HIM. New Outlook cannot be scripted. fix: Sign in… (in the app)'
    ])
    expect(healthText([{ name: 'This host', report }], 'all', 'America/Chicago')).toContain('cosmic mail')
    expect(rowsForSector(report.rows, null).map((r) => r.id)).toEqual(['office.outlook'])
  })

  it('reads a personal row of no sector to a sectored thread as its group and state alone', () => {
    const outlook = row({ id: 'office.app:outlook', group: 'Office', title: 'Outlook', line: 'Open, signed in as a@purdue.edu', personal: true, fix: { kind: 'page', label: 'Pair…', page: 'settings:work' } })
    expect(rowsForSector([outlook], 'cosmic')).toEqual([{ id: 'office.app:outlook', pillar: 'mail', group: 'Office', title: 'Office', state: 'working' }])
    expect(healthText([{ name: 'This host', report: { host: 'h', at: 0, rows: [outlook] } }], 'cosmic', 'America/Chicago')).not.toContain('purdue')
    expect(rowsForSector([outlook], 'all')).toEqual([outlook])
  })

  it('says a host that is not linked now is offline, not broken', () => {
    expect(healthText([{ name: 'The Mac', offline: true }, { name: 'PC', error: 'Work is off on this host' }], 'all', 'America/Chicago')).toBe(
      'The Mac: offline (not checked; offline is not broken)\nPC: did not answer the check (Work is off on this host), so its connections are unknown, not broken. The owner can see that host in Settings → Hosts; try again later.'
    )
  })
})

describe('the mount', () => {
  let dir: string
  let db: ReturnType<typeof openDb>
  let work: ReturnType<typeof startWork>
  const sessions = new Map<string, SessionMeta>()
  const registry = { get: (id: string) => sessions.get(id) ?? null } as unknown as SessionRegistry
  const req = (method: string): ClientRequest => ({ id: '1', method, params: {} }) as ClientRequest
  const peers = {
    all: () => [
      { connected: true, env: { name: 'The Mac' }, request: async (method: string) => ({ host: 'env_mac', at: 1, rows: [row({ id: `${method}.far` })] }) },
      { connected: false, env: { name: 'PC' }, request: async () => Promise.reject(new Error('not connected')) }
    ]
  } as unknown as Peers
  const module = { id: 'office', ensure: () => {}, health: { check: async () => [row({ id: 'office.excel', title: 'Excel' })], lapses: () => [{ id: 'office.x', pillar: 'office', title: 'X', until: 5 }] } } as unknown as WorkModule

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tc-work-health-'))
    db = openDb(join(dir, 'test.db'))
    work = startWork({ db, store: new Store(db), registry, environmentId: 'env_box', dataDir: dir, peers, log: () => {} }, [module])
  })
  afterEach(() => {
    work.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('refuses both reads while Work is off', async () => {
    await expect(work.handle(req('work.health'), LOCAL_PRINCIPAL)).rejects.toThrow('Work is off on this host')
    await expect(work.handle(req('work.lapses'), LOCAL_PRINCIPAL)).rejects.toThrow('Work is off on this host')
  })

  it("answers this host's rows and lapses with Work on", async () => {
    await work.handle({ id: '1', method: 'work.set', params: { enabled: true } } as ClientRequest, LOCAL_PRINCIPAL)
    const health = await work.handle(req('work.health'), LOCAL_PRINCIPAL)
    expect(health.handled && (health.result as HealthReport).rows.map((r) => r.id)).toEqual(['office.excel'])
    const lapses = await work.handle(req('work.lapses'), LOCAL_PRINCIPAL)
    expect(lapses.handled && lapses.result).toEqual([{ id: 'office.x', pillar: 'office', title: 'X', until: 5 }])
  })

  it('runs each check once for asks that come together, answers the next ask from that report, and runs anew for his own Check again and after Work was off', async () => {
    let checks = 0
    let release: () => void = () => {}
    const slow = { id: 'office', ensure: () => {}, health: { check: async () => (checks++, await new Promise<void>((r) => (release = r)), [row({ id: 'office.excel', title: 'Excel' })]), lapses: () => [] } } as unknown as WorkModule
    work.close()
    work = startWork({ db, store: new Store(db), registry, environmentId: 'env_box', dataDir: dir, peers, log: () => {} }, [slow])
    const on = { id: '1', method: 'work.set', params: { enabled: true } } as ClientRequest
    await work.handle(on, LOCAL_PRINCIPAL)
    const three = [work.handle(req('work.health'), LOCAL_PRINCIPAL), work.handle(req('work.health'), LOCAL_PRINCIPAL), work.handle(req('work.health'), LOCAL_PRINCIPAL)]
    await new Promise((r) => setTimeout(r, 0))
    release()
    const answers = await Promise.all(three)
    expect(checks).toBe(1)
    expect(answers.map((a) => a.handled && (a.result as HealthReport).rows.map((r) => r.id))).toEqual([['office.excel'], ['office.excel'], ['office.excel']])
    // Within HEALTH_KEEP_MS: the report, no check.
    await work.handle(req('work.health'), LOCAL_PRINCIPAL)
    expect(checks).toBe(1)
    // His own Check again runs them anew.
    const fresh = work.handle({ id: '1', method: 'work.health', params: { fresh: true } } as ClientRequest, LOCAL_PRINCIPAL)
    await new Promise((r) => setTimeout(r, 0))
    release()
    await fresh
    expect(checks).toBe(2)
    // Work off and on again: nothing kept across it.
    await work.handle({ id: '1', method: 'work.set', params: { enabled: false } } as ClientRequest, LOCAL_PRINCIPAL)
    await work.handle(on, LOCAL_PRINCIPAL)
    const again = work.handle(req('work.health'), LOCAL_PRINCIPAL)
    await new Promise((r) => setTimeout(r, 0))
    release()
    await again
    expect(checks).toBe(3)
  })

  it('answers no report older than HEALTH_KEEP_MS', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      let checks = 0
      const counted = { id: 'office', ensure: () => {}, health: { check: async () => (checks++, [row({ id: 'office.excel', title: 'Excel' })]), lapses: () => [] } } as unknown as WorkModule
      work.close()
      work = startWork({ db, store: new Store(db), registry, environmentId: 'env_box', dataDir: dir, peers, log: () => {} }, [counted])
      await work.handle({ id: '1', method: 'work.set', params: { enabled: true } } as ClientRequest, LOCAL_PRINCIPAL)
      await work.handle(req('work.health'), LOCAL_PRINCIPAL)
      vi.setSystemTime(Date.now() + HEALTH_KEEP_MS - 1)
      await work.handle(req('work.health'), LOCAL_PRINCIPAL)
      expect(checks).toBe(1)
      vi.setSystemTime(Date.now() + 2)
      await work.handle(req('work.health'), LOCAL_PRINCIPAL)
      expect(checks).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lists work_connections to every Work thread, read-only, reading this host and each linked one', async () => {
    await work.handle({ id: '1', method: 'work.set', params: { enabled: true } } as ClientRequest, LOCAL_PRINCIPAL)
    const meta = { id: 't1', provider: 'claude', scope: 'work' } as SessionMeta
    sessions.set('t1', meta)
    scopes.set('t1', { sessionId: 't1', workspaceId: null, sector: null, host: 'env_box', away: false, routineRunId: null, shared: () => false })
    const listed = work.tools.listing(meta).find((t) => t.name === 'work_connections')
    expect(listed?.readOnly).toBe(true)
    const result = await work.tools.call(meta, 'work_connections', {}, never)
    const text = result.content[0]!.type === 'text' ? result.content[0]!.text : ''
    expect(text.split('\n')).toEqual(['This host', '- Mail / Excel: working', 'The Mac', '- Mail / Thing: working', 'PC: offline (not checked; offline is not broken)'])
  })
})

describe("a Work thread's first message (H6)", () => {
  let dir: string
  let db: ReturnType<typeof openDb>
  let work: ReturnType<typeof startWork>
  let checked: string[]
  const sessions = new Map<string, SessionMeta>()
  const registry = { get: (id: string) => sessions.get(id) ?? null } as unknown as SessionRegistry
  const pillar = (id: string, rows: HealthRow[]) => ({ id, ensure: () => {}, health: { check: async () => (checked.push(id), rows) } }) as unknown as WorkModule

  beforeEach(() => {
    checked = []
    dir = mkdtempSync(join(tmpdir(), 'tc-work-signin-'))
    db = openDb(join(dir, 'test.db'))
    work = startWork({ db, store: new Store(db), registry, environmentId: 'env_box', dataDir: dir, log: () => {} }, [
      pillar('browser', [row({ id: 'browser.site:outlook', title: 'Outlook on the web', state: 'needs-you' })]),
      pillar('lifeos', [row({ id: 'lifeos.signin', state: 'needs-you' })])
    ])
  })
  afterEach(() => {
    work.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('names the Microsoft sign-ins that need him, asking only the pillars that hold one; a code thread hears nothing', async () => {
    await work.handle({ id: '1', method: 'work.set', params: { enabled: true } } as ClientRequest, LOCAL_PRINCIPAL)
    const meta = { id: 't1', provider: 'claude', scope: 'work' } as SessionMeta
    sessions.set('t1', meta)
    scopes.set('t1', { sessionId: 't1', workspaceId: null, sector: null, host: 'env_box', away: false, routineRunId: null, shared: () => false })
    const line = await work.tools.firstNotice!(meta)
    expect(line).toContain("These need his sign-in now: Outlook on the web in the box's browser.")
    expect(checked).toEqual(['browser'])
    expect(await work.tools.firstNotice!({ id: 'c1', scope: 'code' } as SessionMeta)).toBeNull()
  })

  it("sends what is ready at its deadline: a slow Office check never drops the browser's fast answer (Sol R1-S14)", async () => {
    work.close()
    const slow = { id: 'office', ensure: () => {}, health: { check: () => (checked.push('office'), new Promise<never>(() => {})) } } as unknown as WorkModule
    work = startWork({ db, store: new Store(db), registry, environmentId: 'env_box', dataDir: dir, log: () => {} }, [
      pillar('browser', [row({ id: 'browser.site:outlook', title: 'Outlook on the web', state: 'needs-you' })]),
      slow
    ])
    await work.handle({ id: '1', method: 'work.set', params: { enabled: true } } as ClientRequest, LOCAL_PRINCIPAL)
    const meta = { id: 't1', provider: 'claude', scope: 'work' } as SessionMeta
    sessions.set('t1', meta)
    scopes.set('t1', { sessionId: 't1', workspaceId: null, sector: null, host: 'env_box', away: false, routineRunId: null, shared: () => false })
    const began = Date.now()
    const line = await work.tools.firstNotice!(meta)
    // inside the 3 s a first message waits for it (sessions.ts FIRST_NOTICE_MS)
    expect(Date.now() - began).toBeLessThan(3_000)
    expect(checked.sort()).toEqual(['browser', 'office'])
    expect(line).toContain("These need his sign-in now: Outlook on the web in the box's browser.")
  })
})
