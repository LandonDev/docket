import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseBenchArgs } from './lib/benchRun'
import { awayCodeOf, choreRefusal, hidIdleSeconds, mergeChores, renderChores, ScreenTally } from './lib/choreBench'
import { choreForm, choreSlow, formPage, replyPage, slowPage, startChoreServer } from './lib/choreServer'
import { CHORE_TASKS, checkDialog, checkForm, checkPeople, checkSlider, checkSlow, checkStayedBehind, movedToTop, peoplePlan, SLIDER_ROWS } from './lib/choreTasks'
import { runFault, type BenchReport, type BenchRun } from './lib/computerBench'
import { parseChoreArgs, wayArgs } from './e2e-computer-chores'

const dirs: string[] = []
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

describe('the chore set', () => {
  it('has the eleven chores, unique ids, every one checked on disk', () => {
    expect(CHORE_TASKS.map((t) => t.id)).toEqual([
      'chore-form-chrome',
      'chore-form-aside',
      'chore-form-bg-tab',
      'chore-electron-dialog',
      'chore-paste-reply',
      'chore-save-panel',
      'chore-finder-rename',
      'chore-menu-bar',
      'chore-slider-drag',
      'chore-contact',
      'chore-slow-page'
    ])
  })

  it('judges the form field by field, from what the page posted', () => {
    const want = choreForm(7, 'abc')
    const sent = { kind: 'form' as const, at: 1, ...want, agree: true }
    expect(checkForm([sent], want).ok).toBe(true)
    expect(checkForm([], want)).toEqual({ ok: false, detail: 'the form was never submitted' })
    expect(checkForm([{ ...sent, team: '', agree: false }], want).detail).toBe('submitted with team "", the terms box unticked')
    // the last submit counts
    expect(checkForm([{ ...sent, invite: '' }, sent], want).ok).toBe(true)
  })

  it('fails the background tab once its form became the selected tab', () => {
    expect(checkStayedBehind([{ kind: 'visible', at: 1, page: 'form', state: 'hidden' }]).ok).toBe(true)
    expect(checkStayedBehind([{ kind: 'visible', at: 1, page: 'form', state: 'hidden' }, { kind: 'visible', at: 2, page: 'form', state: 'visible' }]).ok).toBe(false)
  })

  it('fails a slow report saved before it was ready', () => {
    const code = choreSlow(3, 'n').code
    expect(checkSlow([{ kind: 'slow-start', at: 1 }, { kind: 'slow-ready', at: 5 }, { kind: 'slow-save', at: 6, code }], code).ok).toBe(true)
    expect(checkSlow([{ kind: 'slow-start', at: 1 }, { kind: 'slow-save', at: 2, code }], code).detail).toBe('saved before the report was ready')
    expect(checkSlow([{ kind: 'slow-save', at: 2, code }], code).detail).toBe('Generate report was never pressed')
  })

  it('reads the scratch apps by their state files', () => {
    expect(checkDialog({ answer: 'Replace', reference: 'R-AB', saved: 1 }, { answer: 'Replace', code: 'R-AB' }).ok).toBe(true)
    expect(checkDialog({ answer: 'Replace', reference: 'R-AB', saved: 0 }, { answer: 'Replace', code: 'R-AB' }).detail).toBe('the reference was never saved')
    const row = 'Delta'
    expect(checkSlider({ volume: 71, order: movedToTop(SLIDER_ROWS, row), applied: 2 }, { volume: 70, row }).ok).toBe(true)
    expect(checkSlider({ volume: 60, order: movedToTop(SLIDER_ROWS, row), applied: 1 }, { volume: 70, row }).detail).toBe('applied with volume 60')
    const plan = peoplePlan(9)
    expect(checkPeople({ people: [plan.add, plan.start[2], { ...plan.change }] }, plan).ok).toBe(true)
    expect(checkPeople({ people: plan.start }, plan).ok).toBe(false)
    expect(checkPeople(null, plan).detail).toBe('the app wrote no state')
  })

  it('serves its pages and keeps what they post on the disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chore-server-'))
    dirs.push(dir)
    const server = await startChoreServer(dir)
    try {
      const page = await fetch(server.url('form', 'n1', 4))
      expect(await page.text()).toContain('TC chores form n1')
      await fetch(`http://127.0.0.1:${server.port}/record/n1`, { method: 'POST', body: JSON.stringify({ kind: 'reply', text: 'hi' }) })
      expect(server.records('n1')).toMatchObject([{ kind: 'reply', text: 'hi' }])
      expect((await fetch(`http://127.0.0.1:${server.port}/record/..%2Fx`, { method: 'POST', body: '{}' })).status).toBe(404)
    } finally {
      await server.close()
    }
    expect(formPage(1, 'n')).toContain('Copy invite code')
    expect(replyPage('n')).toContain('Click to reply')
    expect(slowPage(1, 'n')).toContain(String(choreSlow(1, 'n').delayMs))
  })
})

describe('the chore bench', () => {
  it('refuses unless Away for Code is on and the Mac is idle and unlocked', () => {
    const ready = { awayCode: true, idleSeconds: 200, locked: false, asleep: false }
    expect(choreRefusal(ready)).toBeNull()
    expect(choreRefusal({ ...ready, awayCode: false })).toMatch(/Away from computer is off for Code/)
    expect(choreRefusal({ ...ready, awayCode: null })).toMatch(/could not be read/)
    expect(choreRefusal({ ...ready, idleSeconds: 119 })).toMatch(/idle gate/)
    expect(choreRefusal({ ...ready, asleep: true })).toMatch(/asleep/)
  })

  it('reads Away for Code from the settings row, an older row by `enabled`', () => {
    expect(awayCodeOf(JSON.stringify({ enabled: false, code: true, work: false, at: 1, by: 'mac' }))).toBe(true)
    expect(awayCodeOf(JSON.stringify({ enabled: true, at: 1, by: 'mac' }))).toBe(true)
    // by workspace: one repo's own switch is not every Code workspace, and one repo turned off under "all" is not either
    const mark = (on: boolean, at: number) => ({ on, at, by: 'mac' })
    const state = (all: boolean, spaces: Record<string, boolean>) =>
      JSON.stringify({ enabled: false, at: 1, by: 'mac', all: { code: mark(all, 1), work: mark(false, 1) }, spaces: Object.fromEntries(Object.entries(spaces).map(([key, on]) => [key, mark(on, 2)])) })
    expect(awayCodeOf(state(false, { 'code:link-a': true }))).toBe(false)
    expect(awayCodeOf(state(true, {}))).toBe(true)
    expect(awayCodeOf(state(true, { 'code:link-a': false }))).toBe(false)
    expect(awayCodeOf(state(true, { 'job:studio': false }))).toBe(true)
    expect(awayCodeOf(JSON.stringify({ enabled: true, code: false, at: 1, by: 'mac' }))).toBe(false)
    expect(awayCodeOf(null)).toBe(false)
    expect(awayCodeOf('{nope')).toBeNull()
  })

  it('reads the idle time from ioreg', () => {
    expect(hidIdleSeconds('    | |   "HIDIdleTime" = 125000000000\n')).toBe(125)
    expect(hidIdleSeconds('nothing')).toBeNull()
  })

  it('counts each take of the front and each stretch of pointer motion', () => {
    const t = new ScreenTally()
    for (const s of [
      { front: 1, x: 0, y: 0 },
      { front: 2, x: 5, y: 0 },
      { front: 2, x: 9, y: 0 },
      { front: 1, x: 9, y: 0 },
      { front: 3, x: 9, y: 0 },
      { front: 2, x: 20, y: 4 }
    ])
      t.sample(s)
    expect(t.result()).toEqual({ frontTakes: 3, pointerMoves: 2, samples: 6 })
  })

  it('holds all three ways to one rule: off-route fails, the front is counted, never a failure', () => {
    const run = { otherTools: [], calls: [], stepBudget: 1, front: { before: '', after: '', bounced: false, personActive: false, benchInFront: true }, faultRule: 'chores' as const }
    expect(runFault(run)).toBeNull()
    expect(runFault({ ...run, otherTools: ['Bash'] })).toBe('off-route: Bash')
    expect(runFault({ ...run, faultRule: 'field' })).toBe('took the front')
  })

  it('takes --set chores as a hand run on either host, and --report-to', () => {
    const a = parseBenchArgs(['--set', 'chores', '--host', 'box', '--round', 'r1', '--report-to', '/tmp/x.json'])
    expect(a).toMatchObject({ set: 'chores', host: 'box', round: 'r1', reportTo: '/tmp/x.json', session: true })
    expect(() => parseBenchArgs(['--gate', '--set', 'chores'])).toThrow(/hand run/)
  })

  it('runs each way with its own bench arguments', () => {
    expect(parseChoreArgs(['--ways', 'mac,codex'])).toMatchObject({ ways: ['mac', 'codex'] })
    expect(() => parseChoreArgs(['--ways', 'phone'])).toThrow(/--ways/)
    expect(() => parseChoreArgs(['--tasks', 'chore-nope'])).toThrow(/no chore task/)
    const o = { round: 'r', reportTo: '/o.json', tasks: null, models: ['claude-opus-5-5'] }
    expect(wayArgs('mac', o)).toEqual(['--set', 'chores', '--round', 'r', '--report-to', '/o.json', '--models', 'claude-opus-5-5'])
    expect(wayArgs('box', o)).toContain('--host')
    expect(wayArgs('codex', o)).toEqual(['--set', 'chores', '--reference', 'codex', '--round', 'r', '--report-to', '/o.json'])
  })

  it('merges the ways into one result, a hole a named cell, and one table', () => {
    const run = (task: string, outcome: BenchRun['outcome'], screen?: BenchRun['screen']): BenchRun => ({
      model: 'gpt-6.1-sol',
      provider: 'codex',
      task,
      taskVersion: 1,
      attempt: 1,
      outcome,
      faultRule: 'chores',
      stepBudget: 9,
      queuedMs: 0,
      wallMs: 12_340,
      thinkMs: 0,
      calls: [],
      otherTools: [],
      cards: [],
      front: { before: '', after: '', bounced: false, personActive: false, benchInFront: false },
      ...(screen ? { screen } : {})
    })
    const report = (mode: BenchReport['mode'], hostKind: 'mac' | 'box' | undefined, runs: BenchRun[]): BenchReport => ({
      version: 1,
      set: 'chores',
      startedAt: 1_000,
      endedAt: 2_000,
      commit: 'abcdef123',
      clean: true,
      mode,
      ...(hostKind ? { hostKind } : {}),
      host: { macos: '', chip: '', load1: 0 },
      models: [{ model: 'gpt-6.1-sol' }],
      runs,
      unrun: []
    })
    const result = mergeChores(
      [report('hand', undefined, [run('a', 'passed', { frontTakes: 0, pointerMoves: 0, samples: 9 })]), report('reference', undefined, [run('a', 'passed', { frontTakes: 2, pointerMoves: 3, samples: 9 }), run('b', 'failed')])],
      { tasks: ['a', 'b'], missing: [{ way: 'box', reason: 'no clone' }] }
    )
    expect(result.cells.find((c) => c.way === 'mac' && c.task === 'b')).toMatchObject({ outcome: 'missing' })
    expect(result.totals).toEqual([
      { way: 'mac', model: 'gpt-6.1-sol', passed: 1, runs: 1, calls: 0, seconds: 12, frontTakes: 0, pointerMoves: 0 },
      { way: 'codex', model: 'gpt-6.1-sol', passed: 1, runs: 2, calls: 0, seconds: 25, frontTakes: 2, pointerMoves: 3 }
    ])
    const table = renderChores(result)
    expect(table).toContain("| a | pass · 0 calls · 12.3 s · front 0 · pointer 0 | pass · 0 calls · 12.3 s · front 2 · pointer 3 |")
    expect(table).toContain('| b | not run | FAIL · 0 calls · 12.3 s |')
    expect(table).toContain('Docket, box thread did not run: no clone')
    expect(() => mergeChores([{ ...report('hand', undefined, []), set: 'field' }], { tasks: [] })).toThrow(/no chore report/)
  })
})
