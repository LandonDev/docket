import { describe, expect, it } from 'vitest'
import type { SetupStepRow } from './contract-devices'
import type { Readiness, ReadyRow } from './readiness'
import { readRun, runCount, runDone, runLine, runRows, runTitle, type RunFacts } from './setupRun'
import type { SyncStatus } from './syncStatus'

const steps = (allow: SetupStepRow['state'] = 'done'): SetupStepRow[] => [
  { step: 'link', state: 'done' },
  { step: 'allow', state: allow },
  { step: 'accounts', state: 'waiting' }
]
const rec = (kind: string, state: SyncStatus['state'], at: number | null = 1, detail: string | null = null): SyncStatus => ({ kind, host: 'pc', state, at, tried: at, pending: null, detail })
const row = (check: ReadyRow['check'], state: ReadyRow['state'], line = `${check} line`): ReadyRow => ({ check, title: check, state, line })
const ready = (...rows: ReadyRow[]): Readiness => ({ platform: 'darwin', rows, at: 1 })
const none: RunFacts = { kind: null, sync: null, readiness: null }

describe('runRows', () => {
  it('keeps the link steps first, then the kind, waiting on Ready for work it has not read', () => {
    const rows = runRows(steps('working'), none)
    expect(rows.map((r) => r.step)).toEqual(['link', 'allow', 'kind', 'accounts', 'ready'])
    expect(rows.find((r) => r.step === 'kind')?.state).toBe('waiting')
    expect(rows.at(-1)).toEqual({ step: 'ready', state: 'waiting' })
  })

  it('says the kind the manifest gave, and works on it once allowed', () => {
    expect(runRows(steps(), none).find((r) => r.step === 'kind')?.state).toBe('working')
    expect(runRows(steps(), { ...none, kind: 'own' }).find((r) => r.step === 'kind')).toEqual({ step: 'kind', state: 'done', line: 'Yours alone' })
  })

  it('makes a row of each synced kind on, done once a round went through', () => {
    const rows = runRows(steps(), { ...none, kind: 'own', sync: [rec('memory', 'in-step'), rec('harness', 'syncing', null), rec('rules', 'off'), rec('skills', 'failed', 1, 'The box refused.'), rec('away', 'offline', null)] })
    const sync = rows.filter((r) => r.step.startsWith('sync:'))
    expect(sync).toEqual([
      { step: 'sync:memory', state: 'done' },
      { step: 'sync:harness', state: 'working' },
      { step: 'sync:skills', state: 'failed', reason: 'The box refused.' },
      { step: 'sync:away', state: 'waiting' }
    ])
  })

  it('a behind leg that went through once is done: the first round is what setup asks', () => {
    expect(runRows(steps(), { ...none, sync: [rec('code', 'behind', 5)] }).find((r) => r.step === 'sync:code')?.state).toBe('done')
  })

  it('folds readiness into tools, grants, checkouts and the keeper, and ends on Ready for work', () => {
    const rows = runRows(steps(), {
      kind: 'own',
      sync: [],
      readiness: ready(row('bun', 'ready'), row('gh', 'needs'), row('git', 'needs'), row('accessibility', 'needs', 'Open System Settings › Privacy'), row('screenRecording', 'ready'), row('keeper', 'ready'), row('fileVault', 'none'), row('sleep', 'needs'))
    })
    expect(rows.find((r) => r.step === 'tools')).toEqual({ step: 'tools', state: 'needs', line: 'Missing: gh, git' })
    expect(rows.find((r) => r.step === 'grants')).toEqual({ step: 'grants', state: 'needs', line: 'Open System Settings › Privacy' })
    expect(rows.find((r) => r.step === 'keeper')?.state).toBe('done')
    expect(rows.some((r) => r.step === 'checkouts')).toBe(false)
    // Ready for work counts only what no row above says: the tools and the grant are theirs.
    expect(rows.at(-1)).toEqual({ step: 'ready', state: 'needs', line: '1 check needs you' })
  })

  it("names the checks a press fixes, never a fix's params, and none on a row that needs hands there", () => {
    const fix = (method: NonNullable<ReadyRow['fix']>['method'], params: Record<string, unknown> = {}) => ({ fix: { method, params, label: 'Press' } })
    const rows = runRows(steps(), {
      kind: 'own',
      sync: [],
      readiness: ready(
        { ...row('bun', 'needs'), ...fix('host.tools.install', { tool: 'bun' }) },
        { ...row('gh', 'needs'), ...fix('host.tools.install', { tool: 'gh' }) },
        row('git', 'needs'),
        { ...row('node', 'ready'), ...fix('host.tools.install', { tool: 'node' }) },
        { ...row('ghAuth', 'needs'), ...fix('host.gh.login') },
        { ...row('checkouts', 'needs'), ...fix('project.cloneAll', { projects: [{ linkId: 'a', remote: 'https://github.com/x/a' }] }) },
        row('accessibility', 'needs', 'Open System Settings › Privacy'),
        { ...row('keeper', 'needs'), ...fix('keeper.set', { on: true }) }
      )
    })
    expect(rows.find((r) => r.step === 'tools')).toEqual({ step: 'tools', state: 'needs', line: 'Missing: bun, gh, git', fixes: ['bun', 'gh'] })
    expect(rows.find((r) => r.step === 'ghAuth')?.fixes).toEqual(['ghAuth'])
    expect(rows.find((r) => r.step === 'checkouts')?.fixes).toEqual(['checkouts'])
    expect(rows.find((r) => r.step === 'keeper')?.fixes).toEqual(['keeper'])
    expect(rows.find((r) => r.step === 'grants')).toEqual({ step: 'grants', state: 'needs', line: 'Open System Settings › Privacy' })
    expect(JSON.stringify(rows)).not.toContain('github.com')
  })

  it('gives a given computer no tools, GitHub sign-in or checkouts, and holds none of them against it', () => {
    const rows = runRows(
      steps().map((s) => ({ ...s, state: 'done' as const })),
      { kind: 'given', sync: [], readiness: ready(row('gh', 'needs'), row('ghAuth', 'needs'), row('checkouts', 'needs'), row('keeper', 'ready')) }
    )
    expect(rows.map((r) => r.step)).toEqual(['link', 'allow', 'kind', 'accounts', 'keeper', 'ready'])
    expect(runDone(rows)).toBe(true)
  })

  it('Ready for work waits while an earlier row is unfinished, a named check that needs him among them', () => {
    expect(runRows(steps(), { kind: 'own', sync: [], readiness: ready(row('keeper', 'ready')) }).at(-1)).toEqual({ step: 'ready', state: 'waiting' })
    const done = steps().map((s) => ({ ...s, state: 'done' as const }))
    expect(runRows(done, { kind: 'own', sync: [], readiness: ready(row('gh', 'needs')) }).at(-1)).toEqual({ step: 'ready', state: 'waiting' })
  })
})

describe('the count and the line', () => {
  it('counts skipped rows as done and says "Setting up, n of m" until done or left', () => {
    const rows = [
      { step: 'link' as const, state: 'done' as const },
      { step: 'keeper' as const, state: 'skipped' as const },
      { step: 'ready' as const, state: 'waiting' as const }
    ]
    expect(runCount(rows)).toEqual({ done: 2, total: 3 })
    expect(runLine({ rows })).toBe('Setting up, 2 of 3')
    expect(runLine({ rows, leftAt: 5 })).toBeNull()
    expect(runLine({ rows: rows.map((r) => ({ ...r, state: 'done' as const })) })).toBeNull()
    expect(runLine(null)).toBeNull()
  })
})

describe('runTitle', () => {
  it('names the giver on Allow and a synced kind in its own words', () => {
    expect(runTitle('allow', 'MacBook Pro')).toBe('Allow on MacBook Pro')
    expect(runTitle('sync:memory', 'x')).toBe("Agents' memory")
    expect(runTitle('ready', 'x')).toBe('Ready for work')
  })
})

describe('readRun', () => {
  it('drops a row it cannot read and keeps the rest; refuses a record without its fields', () => {
    const run = readRun({ envId: 'pc', name: 'PC', giver: 'Mac', startedAt: 1, at: 2, rows: [{ step: 'link', state: 'done' }, { step: 'x', state: 'later-state' }] })
    expect(run?.rows).toEqual([{ step: 'link', state: 'done' }])
    expect(readRun({ envId: 'pc' })).toBeNull()
  })

  it("reads a record from before the presses, and keeps a row's fixes", () => {
    const head = { envId: 'pc', name: 'PC', giver: 'Mac', startedAt: 1, at: 2 }
    expect(readRun({ ...head, rows: [{ step: 'tools', state: 'needs', line: 'Missing: gh' }] })?.rows[0].fixes).toBeUndefined()
    expect(readRun({ ...head, rows: [{ step: 'tools', state: 'needs', fixes: ['gh'] }] })?.rows[0].fixes).toEqual(['gh'])
    expect(readRun(null)).toBeNull()
  })
})
