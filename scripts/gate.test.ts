import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { endGroups, STEPS, TIER_PATHS, LANE_AFTER, formatReport, gateDir, matchPath, parseArgs, readStoredHash, runSteps, selectSteps, shouldSkipTypecheck, storeHash, tiersForPaths, typecheckHash, type Step, macOnlySkips, judgeReport, spawnStep, stepArgs, atPublishSkips, fmtCap, SOAK_CAP_MS, BUILD_WAIT_MS, proofCap, STORE_MEASURED_MS, STORE_CAP_MS, COMPUTER_MEASURED_MS, COMPUTER_CAP_MS, buildBarrier, gate, screenOnlySkips, EVERY_ROW_PATHS, rowTouched, rowSkips, readRowsGreen, storeRowsGreen, proofLines, proofsPhaseLine, fmtPhase, PASSED_BEFORE, SECOND_TRY_PASSED, SECOND_TRY_FAILED, whenAskedSkips, askedSkips, ASK_COMPUTER, computerChange, readDue, GUARD_TESTS, rerunVerdict, type Report, commitPathSkips, computerDueLine, failedTests, unrunFiles, judgeFiles } from './gate'
import { failedTestsOf } from '../src/shared/gate'
import { SCREEN_ROWS } from '../src/shared/computerProofsDue'
import { BENCH_TIMING } from './lib/computerBench'
import { parseProofLine } from '../src/shared/releasePhases'
import { readRecord } from './lib/gateRecord'

describe('the step list', () => {

  it('has unique names, a tier and a lane on every step, and the hook-facing steps in the commit tier', () => {
    const names = STEPS.map((s) => s.name)
    expect(new Set(names).size).toBe(names.length)
    for (const s of STEPS) {
      expect(['commit', 'publish']).toContain(s.tier)
      expect(s.lane).toBeTruthy()
    }
    const commit = STEPS.filter((s) => s.tier === 'commit').map((s) => s.name)
    expect(commit).toEqual(expect.arrayContaining(['typecheck', 'vitest', 'build', 'bundle-size']))
    // The bundle-size check reads out/, so it follows the build in the build lane.
    const build = STEPS.find((s) => s.name === 'build')!
    const size = STEPS.find((s) => s.name === 'bundle-size')!
    expect(size.lane).toBe(build.lane)
    expect(STEPS.indexOf(size)).toBeGreaterThan(STEPS.indexOf(build))
    const publish = STEPS.filter((s) => s.tier === 'publish').map((s) => s.name)
    expect(publish).toEqual(expect.arrayContaining(['renderer-soak', 'renderer-soak-chat', 'renderer-soak-typing', 'renderer-soak-scroll', 'renderer-soak-reconnect', 'renderer-soak-idle', 'renderer-soak-nav', 'renderer-soak-long', 'e2e-remote-fence', 'e2e-addons', 'e2e-addon-grants', 'e2e-skills-store', 'e2e-skills-drivers', 'hub', 'ios', 'ios-client', 'computer-swift', 'e2e-tc-computer', 'e2e-computer-bridge', 'e2e-computer-preview', 'computer-bench']))
    // The soaks read out/ too: in the build lane after the build and its size check, so they never race them,
    // one scene after the other, each failing on its CPU bound (no report-only flag).
    const soak = STEPS.find((s) => s.name === 'renderer-soak')!
    const chat = STEPS.find((s) => s.name === 'renderer-soak-chat')!
    const typing = STEPS.find((s) => s.name === 'renderer-soak-typing')!
    expect(soak).toMatchObject({ tier: 'publish', lane: build.lane, mac: true, cmd: 'bun', args: ['scripts/measure-renderer-soak.ts', '--gate'] })
    expect(chat).toMatchObject({ tier: 'publish', lane: build.lane, mac: true, cmd: 'bun', args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'chat'] })
    expect(STEPS.indexOf(soak)).toBeGreaterThan(STEPS.indexOf(size))
    expect(STEPS.indexOf(chat)).toBeGreaterThan(STEPS.indexOf(soak))
    // The typing scene last in the lane, on its own rule (no CPU bound to report).
    expect(typing).toMatchObject({ tier: 'publish', lane: build.lane, mac: true, cmd: 'bun', args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'typing'] })
    expect(STEPS.indexOf(typing)).toBeGreaterThan(STEPS.indexOf(chat))
    // The scroll scene after it, the same lane.
    const nav = STEPS.find((s) => s.name === 'renderer-soak-nav')!
    expect(nav).toMatchObject({ tier: 'publish', lane: build.lane, mac: true, cmd: 'bun', args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'nav'] })
    expect(TIER_PATHS).toContainEqual(expect.objectContaining({ pattern: 'scripts/lib/soakNav.ts', tier: 'publish' }))
    const scroll = STEPS.find((s) => s.name === 'renderer-soak-scroll')!
    expect(scroll).toMatchObject({ tier: 'publish', lane: build.lane, mac: true, cmd: 'bun', args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'scroll'] })
    expect(STEPS.indexOf(scroll)).toBeGreaterThan(STEPS.indexOf(typing))
    expect(STEPS.filter((s) => s.hashSkip).map((s) => s.name)).toEqual(['typecheck'])
  })

  it('selects by tier, honours --only and --skip, and refuses an unknown name', () => {
    expect(selectSteps({ tiers: new Set(['commit']) }).map((s) => s.name)).toEqual(['typecheck', 'vitest', 'guards', 'build', 'bundle-size', 'boot-built', 'computer-win', 'sheet-typing'])
    expect(selectSteps({ tiers: new Set(['publish']) }).map((s) => s.name)).toEqual(['renderer-soak', 'renderer-soak-chat', 'renderer-soak-typing', 'renderer-soak-scroll', 'renderer-soak-reconnect', 'renderer-soak-idle', 'renderer-soak-nav', 'renderer-soak-long', 'e2e-remote-fence', 'e2e-addons', 'e2e-addon-grants', 'e2e-skills-store', 'e2e-skills-drivers', 'hub', 'ios', 'ios-client', 'computer-swift', 'e2e-tc-computer', 'e2e-computer-bridge', 'e2e-computer-preview', 'computer-bench'])
    expect(selectSteps({ tiers: new Set(['commit', 'publish']) }).length).toBe(STEPS.length)
    expect(selectSteps({ tiers: new Set(['commit']), only: ['vitest'] }).map((s) => s.name)).toEqual(['vitest'])
    expect(selectSteps({ tiers: new Set(['commit']), skip: ['vitest'] }).map((s) => s.name)).toEqual(['typecheck', 'guards', 'build', 'bundle-size', 'boot-built', 'computer-win', 'sheet-typing'])
    expect(() => selectSteps({ tiers: new Set(['commit']), only: ['nope'] })).toThrow(/no gate step named nope/)
  })

  it('parses the CLI', () => {
    expect(parseArgs([])).toMatchObject({ tiers: new Set(['commit']), full: false, verbose: false })
    expect(parseArgs(['--tier', 'all', '--since', 'release-3', '--full', '-v', '--skip', 'vitest,build'])).toMatchObject({
      tiers: new Set(['commit', 'publish']),
      since: 'release-3',
      full: true,
      verbose: true,
      skip: ['vitest', 'build']
    })
    expect(parseArgs(['--tier=publish']).tiers).toEqual(new Set(['publish']))
    expect(() => parseArgs(['--tier', 'weekly'])).toThrow(/--tier must be/)
    expect(() => parseArgs(['--bogus'])).toThrow(/unknown argument/)
  })
})

describe('the Mac-only steps', () => {
  it('skips the renderer soak, hub, ios and ios-client off macOS with a note, and nothing on it', () => {
    expect([...macOnlySkips(STEPS, 'linux').keys()]).toEqual(['renderer-soak', 'renderer-soak-chat', 'renderer-soak-typing', 'renderer-soak-scroll', 'renderer-soak-reconnect', 'renderer-soak-idle', 'renderer-soak-nav', 'renderer-soak-long', 'hub', 'ios', 'ios-client', 'computer-swift', 'e2e-tc-computer', 'e2e-computer-bridge', 'e2e-computer-preview', 'computer-bench'])
    expect(macOnlySkips(STEPS, 'linux').get('ios')).toBe('needs the Mac; release:publish runs it there')
    expect(macOnlySkips(STEPS, 'darwin').size).toBe(0)
    expect(STEPS.filter((s) => s.mac).every((s) => s.tier === 'publish')).toBe(true)
  })
})

describe('the screen steps', () => {
  const names = ['e2e-tc-computer', 'e2e-computer-bridge', 'e2e-computer-preview', 'computer-bench']
  const note = 'the Mac is locked or asleep; run it by hand when unlocked'
  // a thread's own shell on a Mac carries Docket's keep-awake setting, which lets the read wake a dark display
  beforeEach(() => vi.stubEnv('TEMP_CODE_KEEP_AWAKE', ''))
  afterEach(() => vi.unstubAllEnvs())

  it('marks only the four publish screen proofs; the Swift tests still run', () => {
    expect(STEPS.filter((s) => s.screen).map((s) => s.name)).toEqual(names)
    expect(STEPS.filter((s) => s.screen).every((s) => s.mac && s.tier === 'publish')).toBe(true)
    expect(STEPS.find((s) => s.name === 'computer-swift')?.screen).toBeUndefined()
  })

  it.each([
    ['locked', () => ({ locked: true, asleep: false })],
    ['asleep', () => ({ locked: false, asleep: true })],
    ['unreadable', () => null],
    ['failed', () => { throw new Error('screen read failed') }]
  ] as const)('reads once and skips screen rows when %s, keeping the other rows', async (_name, read) => {
    const reader = vi.fn(read)
    const skipped = screenOnlySkips(STEPS, reader, 'darwin')
    expect(reader).toHaveBeenCalledTimes(1)
    expect([...skipped]).toEqual(names.map((name) => [name, note]))
    const ran: string[] = []
    const report = await runSteps(STEPS.filter((s) => s.screen || s.name === 'computer-swift'), async (step) => {
      ran.push(step.name)
      return { exitCode: 0, tail: '' }
    }, {}, skipped)
    expect(ran).toEqual(['computer-swift'])
    expect(report.ok).toBe(true)
    for (const name of names) expect(formatReport(report)).toContain(`${name}`)
    expect(formatReport(report)).toMatch(/skipped {2}the Mac is locked or asleep; run it by hand when unlocked/)
  })

  it('runs all screen rows when unlocked', async () => {
    const reader = vi.fn(() => ({ locked: false, asleep: false }))
    const skipped = screenOnlySkips(STEPS, reader, 'darwin')
    expect(reader).toHaveBeenCalledTimes(1)
    expect(skipped.size).toBe(0)
    const ran: string[] = []
    const report = await runSteps(STEPS.filter((s) => s.screen), async (step) => {
      ran.push(step.name)
      return { exitCode: 0, tail: '' }
    }, {}, skipped)
    expect(ran).toEqual(names)
    expect(report.ok).toBe(true)
  })

  it('never checks off macOS, for the commit tier, or without screen rows', () => {
    const reader = vi.fn(() => { throw new Error('must not check') })
    expect(screenOnlySkips(STEPS, reader, 'linux').size).toBe(0)
    expect(screenOnlySkips(selectSteps({ tiers: new Set(['commit']) }), reader, 'darwin').size).toBe(0)
    expect(screenOnlySkips(STEPS.filter((s) => !s.screen), reader, 'darwin').size).toBe(0)
    expect(reader).not.toHaveBeenCalled()
  })

  it('uses the skip map in the gate runner before starting lanes', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-screen-'))
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo })
      const reader = vi.fn(() => ({ locked: true, asleep: false }))
      const steps: Step[] = [
        { name: 'screen', tier: 'publish', lane: 'computer', mac: true, screen: true, cmd: process.execPath, args: ['-e', 'process.exit(9)'], why: '' },
        { name: 'compile', tier: 'publish', lane: 'swift', mac: true, cmd: process.execPath, args: ['-e', ''], why: '' }
      ]
      // Asked for: the screen is read, and the lock skips the row.
      const report = await gate({ repo, tiers: new Set(['publish']), full: false, verbose: false, computer: true, steps, platform: 'darwin', readScreen: reader })
      expect(reader).toHaveBeenCalledTimes(1)
      expect(report.ok).toBe(true)
      expect(report.results).toEqual([
        expect.objectContaining({ name: 'screen', outcome: 'skipped', note }),
        expect.objectContaining({ name: 'compile', outcome: 'passed' })
      ])
      expect(JSON.parse(readFileSync(join(gateDir(repo), 'last-run.json'), 'utf8')).steps[0]).toMatchObject({ name: 'screen', outcome: 'skipped', note })
    } finally {
      output.mockRestore()
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('the rows that drive his screen run only when asked', () => {
  const screenRows = STEPS.filter((s) => s.screen).map((s) => s.name)

  it('are left out unless --computer or an --only that names one, whatever pulled their tier in', () => {
    expect([...askedSkips(STEPS, {}).keys()].sort()).toEqual(screenRows.sort())
    expect([...askedSkips(STEPS, {}).values()]).toEqual(screenRows.map(() => ASK_COMPUTER))
    expect(ASK_COMPUTER).toBe('not run, ask with --computer')
    expect(askedSkips(STEPS, { computer: true }).size).toBe(0)
    expect([...askedSkips(STEPS, { only: ['e2e-tc-computer'] }).keys()].sort()).toEqual(screenRows.filter((n) => n !== 'e2e-tc-computer').sort())
    expect(parseArgs(['--tier', 'publish', '--computer']).computer).toBe(true)
    expect(parseArgs(['--tier', 'publish']).computer).toBeUndefined()
  })

  it("the gate runner leaves them out without reading the screen, and the report says how to ask", async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-asked-'))
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo })
      const reader = vi.fn(() => ({ locked: false, asleep: false }))
      const steps: Step[] = [
        { name: 'screen', tier: 'publish', lane: 'computer', mac: true, screen: true, cmd: process.execPath, args: ['-e', 'process.exit(9)'], why: '' },
        { name: 'compile', tier: 'publish', lane: 'swift', mac: true, cmd: process.execPath, args: ['-e', ''], why: '' }
      ]
      const report = await gate({ repo, tiers: new Set(['publish']), full: false, verbose: false, steps, platform: 'darwin', readScreen: reader })
      expect(reader).not.toHaveBeenCalled()
      expect(report.ok).toBe(true)
      expect(report.results).toEqual([expect.objectContaining({ name: 'screen', outcome: 'skipped', note: ASK_COMPUTER }), expect.objectContaining({ name: 'compile', outcome: 'passed' })])
    } finally {
      output.mockRestore()
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('names the changed computer code for the due line; nothing outside it makes them due', () => {
    expect(computerChange(['src/main/server/computer/run.ts', 'native/tc-computer/Sources/A.swift', 'README.md'])).toBe('src/main/server/computer/run.ts and 1 more')
    expect(computerChange(['src/shared/computer/wire.ts'])).toBe('src/shared/computer/wire.ts')
    // scripts/gate.ts and the bridge's remote code pulled the rows in for 477: not the computer code, so nothing is due.
    expect(computerChange(['scripts/gate.ts', 'src/main/server/remote/macBridge.ts'])).toBeNull()
    expect(computerChange(null)).toBeNull()
    expect(STEPS.filter((s) => s.screen).map((s) => s.name)).toEqual([...SCREEN_ROWS])
  })

  it("a publish marks them due for the night in one line, and the night's run settles it: red stays red, green clears it", async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-due-'))
    const output = vi.spyOn(console, 'log').mockImplementation(() => {})
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    const git = (...args: string[]): void => void execFileSync('git', args, { cwd: repo, env })
    const said = (): string[] => output.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('proof '))
    const rows = (exit: (name: string) => number): Step[] =>
      SCREEN_ROWS.map((name) => ({ name, tier: 'publish', lane: 'computer', screen: true, cmd: process.execPath, args: ['-e', `process.exit(${exit(name)})`], why: '', paths: ['native/tc-computer/**'] }))
    const run = (opts: { computer?: boolean; exit?: (name: string) => number }) =>
      gate({ repo, tiers: new Set(['publish']), full: false, verbose: false, steps: rows(opts.exit ?? (() => 0)), platform: 'linux', afterRelease: 'v1.0.475', computer: opts.computer })
    try {
      git('init', '-q', '-b', 'master')
      writeFileSync(join(repo, 'package.json'), '{"version":"1.0.476"}')
      git('add', '-A')
      git('commit', '-q', '-m', 'a')
      git('tag', 'v1.0.475')
      mkdirSync(join(repo, 'native/tc-computer'), { recursive: true })
      writeFileSync(join(repo, 'native/tc-computer/A.swift'), '')
      git('add', '-A')
      git('commit', '-q', '-m', 'b')
      const dir = gateDir(repo)

      // The publish leaves them for asking, marks them due and says when they run: a skip, not red.
      await run({})
      expect(said()).toEqual(['proof – computer-proofs due: native/tc-computer/A.swift changed since v1.0.475; they run when Away is on for Code and the Mac is idle and unlocked'])
      expect(parseProofLine(said()[0])).toMatchObject({ row: 'computer-proofs', outcome: 'skipped' })
      expect(readDue(dir)).toMatchObject({ version: '1.0.476', release: 'v1.0.475', what: 'native/tc-computer/A.swift' })

      // The night's run asks for them; one red marks the record red for 1.0.476.
      output.mockClear()
      await run({ computer: true, exit: (name) => (name === 'e2e-computer-bridge' ? 3 : 0) })
      expect(readDue(dir)?.red).toMatchObject({ for: '1.0.476', rows: ['e2e-computer-bridge'] })
      // The next publish says it red, with the row's log: the publish's reader takes it as a red row.
      output.mockClear()
      await run({})
      const red = said()[0]
      expect(red).toBe(`proof ✗ computer-proofs red on v1.0.476: e2e-computer-bridge, log ${join(dir, 'logs', 'e2e-computer-bridge.log')}`)
      expect(parseProofLine(red)).toMatchObject({ row: 'computer-proofs', outcome: 'failed', log: join(dir, 'logs', 'e2e-computer-bridge.log') })

      // Every row green clears it, and the rows passed at HEAD.
      await run({ computer: true })
      expect(readDue(dir)).toBeNull()
      expect(Object.keys(readRowsGreen(dir)).sort()).toEqual([...SCREEN_ROWS].sort())
    } finally {
      output.mockRestore()
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('the computer bench row and the caps', () => {
  const bench = STEPS.find((s) => s.name === 'computer-bench')!

  it('is a publish step on the Mac in its own lane, with a cap, never pulled into a commit hook', () => {
    expect(bench).toMatchObject({ tier: 'publish', mac: true, lane: 'computer', onlyAtPublish: true, cmd: 'bun', args: ['run', 'script:e2e-computer-bench', '--', '--gate'] })
    // Last in its lane, after the Mac's TC Probe proofs.
    expect(STEPS.filter((s) => s.lane === 'computer').at(-1)).toBe(bench)
    expect(bench.capMs).toBe(15 * 60_000)
    // The script's own deadline leaves it a minute inside the cap to report and clean up.
    expect(BENCH_TIMING.budgetMs).toBeLessThan(bench.capMs!)
  })

  it('gives every soak row its cap', () => {
    const soaks = STEPS.filter((s) => s.name.startsWith('renderer-soak'))
    expect(soaks).toHaveLength(8)
    for (const s of soaks) expect(s.capMs, s.name).toBe(SOAK_CAP_MS)
    expect(SOAK_CAP_MS).toBe(12 * 60_000)
  })

  it('skips an onlyAtPublish step when changed paths alone pulled its tier, and keeps it when the tier was asked for', async () => {
    expect([...atPublishSkips(STEPS, new Set(['publish']))]).toEqual([['computer-bench', 'runs at publish']])
    expect(atPublishSkips(STEPS, new Set()).size).toBe(0)
    const publish = selectSteps({ tiers: new Set(['publish']) })
    const ran: string[] = []
    const report = await runSteps(
      publish.filter((s) => s.name === 'computer-bench' || s.name === 'e2e-remote-fence'),
      async (s) => {
        ran.push(s.name)
        return { exitCode: 0, tail: '' }
      },
      {},
      atPublishSkips(publish, new Set(['publish']))
    )
    expect(ran).toEqual(['e2e-remote-fence'])
    expect(report.ok).toBe(true)
    expect(formatReport(report)).toMatch(/– computer-bench\s+skipped {2}runs at publish/)
  })

  it('says a cap in minutes, seconds or milliseconds', () => {
    expect(fmtCap(15 * 60_000)).toBe('15m')
    expect(fmtCap(90_000)).toBe('90s')
    expect(fmtCap(300)).toBe('300ms')
  })

  it('kills a step past its cap and fails it with the cap’s line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-gate-cap-'))
    try {
      const sleeper: Step = { name: 'sleeper', tier: 'publish', cmd: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], lane: 'x', why: '', capMs: 300 }
      const quick: Step = { name: 'quick', tier: 'publish', cmd: process.execPath, args: ['-e', ''], lane: 'y', why: '', capMs: 60_000 }
      const t0 = Date.now()
      const report = await runSteps([sleeper, quick], spawnStep({ repo: dir, logDir: join(dir, 'logs'), verbose: false }))
      expect(Date.now() - t0).toBeLessThan(5000)
      expect(report.ok).toBe(false)
      const by = Object.fromEntries(report.results.map((r) => [r.name, r]))
      expect(by.sleeper).toMatchObject({ outcome: 'failed', note: 'passed its 300ms cap' })
      expect(by.quick.outcome).toBe('passed')
      expect(formatReport(report)).toMatch(/✗ sleeper .* failed {2}passed its 300ms cap/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the store and computer proofs', () => {
  const STORE = ['e2e-addons', 'e2e-addon-grants', 'e2e-skills-store', 'e2e-skills-drivers']
  const MAC = ['e2e-tc-computer', 'e2e-computer-bridge', 'e2e-computer-preview']

  it('runs each as a publish row through its script entry with --gate, under a cap', () => {
    for (const name of [...STORE, ...MAC]) {
      const s = STEPS.find((x) => x.name === name)!
      expect(s, name).toMatchObject({ tier: 'publish', cmd: 'bun', args: ['run', `script:${name}`, '--', '--gate'] })
      expect(s.capMs, name).toBeGreaterThan(BUILD_WAIT_MS)
      expect(s.capMs! % 60_000, name).toBe(0)
      expect(s.onlyAtPublish, name).toBeUndefined()
    }
  })

  it('caps a proof at the build wait plus three times its measured time, rounded up to the minute', () => {
    expect(proofCap(133_000)).toBe(BUILD_WAIT_MS + 7 * 60_000)
    expect(proofCap(60_000)).toBe(BUILD_WAIT_MS + 3 * 60_000)
    for (const [name, ms] of Object.entries(STORE_MEASURED_MS)) expect(STORE_CAP_MS[name as keyof typeof STORE_CAP_MS]).toBe(proofCap(ms))
    for (const [name, ms] of Object.entries(COMPUTER_MEASURED_MS)) expect(COMPUTER_CAP_MS[name as keyof typeof COMPUTER_CAP_MS]).toBe(proofCap(ms))
  })
})

describe('the build barrier', () => {
  // gate() prints its status and report; the tests read its results instead.
  beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it('holds only a run that selects the build, after bundle-size when it runs', () => {
    expect(buildBarrier(selectSteps({ tiers: new Set(['publish']) }), '/g')).toBeNull()
    expect(buildBarrier(selectSteps({ tiers: new Set(['commit', 'publish']) }), '/g')).toEqual({ file: '/g/build.done', after: 'bundle-size' })
    expect(buildBarrier(selectSteps({ tiers: new Set(['commit']), skip: ['bundle-size'] }), '/g')).toEqual({ file: '/g/build.done', after: 'build' })
  })

  it("removes last run's build.done, names it to every step and touches it once the size check passes", async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-barrier-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo })
      const dir = gateDir(repo)
      mkdirSync(dir, { recursive: true })
      // Last run's file: a proof that read it would start before this run's build.
      writeFileSync(join(dir, 'build.done'), 'stale\n')
      const seen = join(repo, 'seen.txt')
      const node = (body: string): string[] => ['-e', body]
      const steps: Step[] = [
        // The build checks the stale file is gone before it "builds".
        { name: 'build', tier: 'commit', lane: 'build', why: '', cmd: process.execPath, args: node("if (require('fs').existsSync(process.env.TEMP_CODE_SOAK_BUILD_DONE)) process.exit(3); setTimeout(() => {}, 300)") },
        { name: 'bundle-size', tier: 'commit', lane: 'build', why: '', cmd: process.execPath, args: node("if (require('fs').existsSync(process.env.TEMP_CODE_SOAK_BUILD_DONE)) process.exit(4)") },
        // A proof in another lane: it starts at once, waits for the file, and records what it saw.
        {
          name: 'proof',
          tier: 'publish',
          lane: 'e2e',
          why: '',
          cmd: process.execPath,
          args: node(
            `const fs = require('fs'); const f = process.env.TEMP_CODE_SOAK_BUILD_DONE; const t = setInterval(() => { if (fs.existsSync(f)) { clearInterval(t); fs.writeFileSync(${JSON.stringify(seen)}, f) } }, 20)`
          )
        }
      ]
      const report = await gate({ repo, tiers: new Set(['commit', 'publish']), full: false, verbose: false, steps })
      expect(report.results.map((r) => [r.name, r.outcome])).toEqual([
        ['build', 'passed'],
        ['bundle-size', 'passed'],
        ['proof', 'passed']
      ])
      expect(readFileSync(seen, 'utf8')).toBe(join(dir, 'build.done'))
      expect(existsSync(join(dir, 'build.done'))).toBe(true)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('leaves a run without the build on the caller’s variable', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-nobarrier-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo })
      const seen = join(repo, 'seen.txt')
      const step: Step = { name: 'proof', tier: 'publish', lane: 'e2e', why: '', cmd: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(seen)}, process.env.TEMP_CODE_SOAK_BUILD_DONE ?? 'unset')`] }
      const before = process.env.TEMP_CODE_SOAK_BUILD_DONE
      process.env.TEMP_CODE_SOAK_BUILD_DONE = '/stage/build.done'
      try {
        await gate({ repo, tiers: new Set(['publish']), full: false, verbose: false, steps: [step] })
      } finally {
        if (before === undefined) delete process.env.TEMP_CODE_SOAK_BUILD_DONE
        else process.env.TEMP_CODE_SOAK_BUILD_DONE = before
      }
      expect(readFileSync(seen, 'utf8')).toBe('/stage/build.done')
      expect(existsSync(join(gateDir(repo), 'build.done'))).toBe(false)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('tier selection by path', () => {
  it('matches globs across segments and within one', () => {
    expect(matchPath('ios/**', 'ios/TempCode/Sources/A.swift')).toBe(true)
    expect(matchPath('ios/**', 'ios/Package.swift')).toBe(true)
    expect(matchPath('ios/**', 'bios/x')).toBe(false)
    expect(matchPath('src/shared/contract*.ts', 'src/shared/contract-crosshost.ts')).toBe(true)
    expect(matchPath('src/shared/contract*.ts', 'src/shared/contracts/a.ts')).toBe(false)
    expect(matchPath('**/*.json', 'package.json')).toBe(true)
    expect(matchPath('**/*.json', 'a/b/c.json')).toBe(true)
    expect(matchPath('**/*.json', 'a/b/c.jsonl')).toBe(false)
  })

  it('pulls the publish tier in for the paths it guards and nothing else', () => {
    const guarded = [
      'ios/TempCodeContract/Sources/TempCodeContract/Generated/Wire.swift',
      'scripts/gen-swift-contract.ts',
      'src/shared/wireSchemas.ts',
      'src/main/server/remote/fence.ts',
      'infra/hub/src/index.ts',
      'native/tc-computer/Sources/ComputerProtocol/Generated/Types.swift',
      'src/shared/computer/protocol.ts',
      'scripts/gen-swift-computer.ts'
    ]
    for (const path of guarded) {
      expect(tiersForPaths([path]).get('publish'), path).toEqual([path])
    }
    for (const path of ['src/main/index.ts', 'src/renderer/src/App.tsx', 'docs/box.md', 'package.json', 'scripts/release.ts']) {
      expect(tiersForPaths([path]).size, path).toBe(0)
    }
    const mixed = tiersForPaths(['CLAUDE.md', 'ios/a.swift', 'infra/hub/wrangler.toml'])
    expect(mixed.get('publish')).toEqual(['ios/a.swift', 'infra/hub/wrangler.toml'])
  })

})

describe('the typecheck hash skip', () => {
  it('skips only when not forced and the stored hash equals the tree hash', () => {
    expect(shouldSkipTypecheck({ full: false, hash: 'a', stored: 'a' })).toBe(true)
    expect(shouldSkipTypecheck({ full: true, hash: 'a', stored: 'a' })).toBe(false)
    expect(shouldSkipTypecheck({ full: false, hash: 'a', stored: 'b' })).toBe(false)
    expect(shouldSkipTypecheck({ full: false, hash: 'a', stored: undefined })).toBe(false)
  })

  it('hashes a checkout whose index and status each exceed 1 MiB', () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-'))
    const git = (args: string[], input?: string): string =>
      execFileSync('git', args, { cwd: repo, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 })
    try {
      git(['init', '-q'])
      // Stage one empty blob under many names. Missing worktree files also give us a large status.
      const blob = git(['hash-object', '-w', '--stdin'], '').trim()
      const prefix = 'src/' + 'x'.repeat(180)
      const entries = Array.from({ length: 6000 }, (_, i) => `100644 ${blob}\t${prefix}-${i}.ts\n`)
      git(['update-index', '--index-info'], entries.join(''))
      expect(Buffer.byteLength(git(['ls-files', '-s']))).toBeGreaterThan(1024 * 1024)
      expect(Buffer.byteLength(git(['status', '--porcelain', '--untracked-files=all']))).toBeGreaterThan(1024 * 1024)
      expect(typecheckHash(repo)).toMatch(/^[a-f0-9]{64}$/)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('changes with a committed, a modified, an untracked and a deleted .ts or .json file, and not with a .md', () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-'))
    const git = (...args: string[]): string =>
      execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'g', GIT_AUTHOR_EMAIL: 'g@x', GIT_COMMITTER_NAME: 'g', GIT_COMMITTER_EMAIL: 'g@x' } })
    try {
      git('init', '-q')
      mkdirSync(join(repo, 'src'))
      writeFileSync(join(repo, 'src/a.ts'), 'export const a = 1\n')
      writeFileSync(join(repo, 'tsconfig.json'), '{}\n')
      writeFileSync(join(repo, 'README.md'), 'hi\n')
      git('add', '.')
      git('commit', '-qm', 'one')
      const clean = typecheckHash(repo)
      expect(typecheckHash(repo)).toBe(clean)

      writeFileSync(join(repo, 'README.md'), 'changed\n')
      expect(typecheckHash(repo)).toBe(clean)

      writeFileSync(join(repo, 'src/a.ts'), 'export const a = 2\n')
      const modified = typecheckHash(repo)
      expect(modified).not.toBe(clean)
      git('add', '.')
      git('commit', '-qm', 'two')
      expect(typecheckHash(repo)).toBe(modified)

      writeFileSync(join(repo, 'src/b.tsx'), 'export const b = 1\n')
      const untracked = typecheckHash(repo)
      expect(untracked).not.toBe(modified)
      rmSync(join(repo, 'src/b.tsx'))
      expect(typecheckHash(repo)).toBe(modified)

      rmSync(join(repo, 'tsconfig.json'))
      expect(typecheckHash(repo)).not.toBe(modified)

      const dir = gateDir(repo)
      expect(dir).toBe(join(repo, '.git', 'temp-code-gate'))
      expect(readStoredHash(dir)).toBeUndefined()
      storeHash(dir, modified)
      expect(readStoredHash(dir)).toBe(modified)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('the parallel runner', () => {
  const step = (name: string, lane: string, tier: 'commit' | 'publish' = 'commit'): Step => ({
    name,
    tier,
    lane,
    cmd: 'true',
    args: [],
    why: name
  })

  it('runs lanes at once and a lane in order', async () => {
    const steps = [step('a1', 'a'), step('a2', 'a'), step('b1', 'b')]
    const started: string[] = []
    const order: string[] = []
    let release!: () => void
    const gateA1 = new Promise<void>((r) => (release = r))
    const report = await runSteps(steps, async (s) => {
      started.push(s.name)
      if (s.name === 'a1') await gateA1
      order.push(s.name)
      // b1 finishing lets a1 go: a1 can only finish after b1 if the lanes ran at once.
      if (s.name === 'b1') release()
      return { exitCode: 0, tail: '' }
    })
    // b1 ran while a1 waited; a2 waited for a1.
    expect(started.slice(0, 2).sort()).toEqual(['a1', 'b1'])
    expect(order.indexOf('b1')).toBeLessThan(order.indexOf('a1'))
    expect(order.indexOf('a2')).toBeGreaterThan(order.indexOf('a1'))
    expect(report.ok).toBe(true)
    expect(report.results.map((r) => [r.name, r.outcome])).toEqual([
      ['a1', 'passed'],
      ['a2', 'passed'],
      ['b1', 'passed']
    ])
  })

  it('starts the computer lane only after the build lane, where the soaks run, has finished', async () => {
    expect(LANE_AFTER).toEqual({ computer: 'build' })
    const steps = [step('renderer-soak', 'build'), step('renderer-soak-scroll', 'build'), step('e2e-tc-computer', 'computer'), step('e2e-remote-fence', 'e2e')]
    const log: string[] = []
    const report = await runSteps(steps, async (s) => {
      log.push(`start ${s.name}`)
      await new Promise((r) => setTimeout(r, s.lane === 'build' ? 20 : 5))
      log.push(`end ${s.name}`)
      return { exitCode: 0, tail: '' }
    })
    expect(report.ok).toBe(true)
    // the e2e lane still runs beside the soaks; the computer lane waits for the last soak
    expect(log.indexOf('start e2e-remote-fence')).toBeLessThan(log.indexOf('end renderer-soak'))
    expect(log.indexOf('start e2e-tc-computer')).toBeGreaterThan(log.indexOf('end renderer-soak-scroll'))
    // with no build lane selected the computer lane starts at once
    const alone = await runSteps([step('e2e-tc-computer', 'computer')], async () => ({ exitCode: 0, tail: '' }))
    expect(alone.results[0].outcome).toBe('passed')
  })

  it('does not start the computer lane after a soak failed', async () => {
    const report = await runSteps([step('renderer-soak', 'build'), step('e2e-tc-computer', 'computer')], async (s) => ({ exitCode: s.lane === 'build' ? 1 : 0, tail: 'boom' }))
    expect(report.results.map((r) => [r.name, r.outcome])).toEqual([['renderer-soak', 'failed'], ['e2e-tc-computer', 'not run']])
  })

  it('names a passed step’s flakes from its output, in the result and the report', async () => {
    const tail = ['✓ fallbacks 7 2380ms', 'flake: fallbacks leg, fallbacks 7: a scroll moves the bar: the bar moved', 'report: /tmp/tc-computer-proof/report.json'].join('\n')
    const report = await runSteps([step('e2e-tc-computer', 'computer'), step('plain', 'b')], async (s) => ({ exitCode: 0, tail: s.name === 'plain' ? '✓ all' : tail }))
    expect(report.ok).toBe(true)
    expect(report.results[0]).toMatchObject({ outcome: 'passed', flakes: ['fallbacks leg, fallbacks 7: a scroll moves the bar: the bar moved'], note: '1 flake' })
    expect(report.results[1].flakes).toBeUndefined()
    expect(formatReport(report)).toContain('      flake: fallbacks leg, fallbacks 7: a scroll moves the bar: the bar moved')
  })

  it('reports the failed step with its exit code and tail, stops the running ones and never starts the rest', async () => {
    const steps = [step('tsc', 'tsc'), step('vitest', 'vitest'), step('build', 'build'), step('size', 'build')]
    const finished: string[] = []
    const report = await runSteps(
      steps,
      (s, signal) =>
        new Promise((resolve) => {
          if (s.name === 'vitest') {
            setTimeout(() => resolve({ exitCode: 1, tail: 'FAIL src/x.test.ts > boom' }), 10)
            return
          }
          if (s.name === 'tsc') {
            resolve({ exitCode: 0, tail: '' })
            return
          }
          // build runs until aborted, like a real child killed with SIGTERM.
          signal.addEventListener('abort', () => resolve({ exitCode: null, tail: 'killed' }), { once: true })
        }),
      { onFinish: (r) => finished.push(`${r.name}:${r.outcome}`) }
    )
    expect(report.ok).toBe(false)
    const by = Object.fromEntries(report.results.map((r) => [r.name, r]))
    expect(by.tsc.outcome).toBe('passed')
    expect(by.vitest).toMatchObject({ outcome: 'failed', exitCode: 1, tail: 'FAIL src/x.test.ts > boom' })
    expect(by.build.outcome).toBe('stopped')
    expect(by.size.outcome).toBe('not run')
    expect(finished).toContain('vitest:failed')
    const text = formatReport(report)
    expect(text).toContain('✗ vitest')
    expect(text).toContain('exit 1')
    expect(text).toContain('FAIL src/x.test.ts > boom')
    expect(text).toContain('■ build')
    expect(text).toContain('· size')
    expect(text).toMatch(/gate failed: vitest/)
  })

  it('treats a thrown spawn error as a failure of that step', async () => {
    const report = await runSteps([step('x', 'x')], async () => {
      throw new Error('spawn ENOENT')
    })
    expect(report.results[0]).toMatchObject({ outcome: 'failed', exitCode: null, tail: 'spawn ENOENT' })
  })

})

describe('the vitest step and its JSON report', () => {
  const report = (over: Record<string, unknown>) => ({ numTotalTests: 3, numPassedTests: 3, numFailedTests: 0, testResults: [], ...over })

  it('the vitest step writes the JSON report beside its log, after the default reporter', () => {
    const vitest = STEPS.find((s) => s.name === 'vitest')!
    expect(vitest.json).toBe(true)
    expect(stepArgs(vitest, '/g/logs')).toEqual({
      args: ['vitest', 'run', '--reporter=default', '--reporter=json', '--outputFile=/g/logs/vitest.json'],
      jsonFile: '/g/logs/vitest.json'
    })
    expect(stepArgs(STEPS.find((s) => s.name === 'typecheck')!, '/g/logs')).toEqual({ args: ['run', 'typecheck'], jsonFile: null })
  })

  it('a green exit is itself, report or not', () => {
    expect(judgeReport(0, 'ok', null)).toEqual({ exitCode: 0, tail: 'ok' })
    expect(judgeReport(0, 'ok', report({ success: false }))).toEqual({ exitCode: 0, tail: 'ok' })
  })

  it('a reporter that died after a green run passes the step on the report, and the tail says so', () => {
    const r = judgeReport(1, '', report({ success: true }))
    expect(r.exitCode).toBe(0)
    expect(r.tail).toBe('vitest exited 1 after the tests ran; its JSON report says all 3 passed, so the step passes')
    expect(judgeReport(null, 'RUN v3', report({ success: true })).tail).toBe('RUN v3\nvitest exited by signal after the tests ran; its JSON report says all 3 passed, so the step passes')
  })

  it("a run whose reporter printed its summary keeps its exit: the JSON report does not count an unhandled error", () => {
    const summary = 'Test Files  530 passed (530)\n      Tests  4966 passed (4966)\n     Errors  1 error'
    expect(judgeReport(1, summary, report({ success: true }))).toEqual({ exitCode: 1, tail: summary })
    // The summary seen earlier in the output, evicted from the kept tail by later lines: the exit still stands.
    expect(judgeReport(1, 'shutdown line', report({ success: true }), true)).toEqual({ exitCode: 1, tail: 'shutdown line' })
    expect(judgeReport(1, 'shutdown line', report({ success: true }), false).exitCode).toBe(0)
  })

  it('spawnStep reads the summary off whole lines: one split across two chunks still keeps the exit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-gate-spawn-'))
    try {
      // A vitest stand-in: a green JSON report, the summary written in two chunks, an unhandled error, exit 1.
      const script = [
        "const out = process.argv.find((a) => a.startsWith('--outputFile=')).slice('--outputFile='.length)",
        "require('fs').writeFileSync(out, JSON.stringify({ success: true, numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, testResults: [] }))",
        "process.stdout.write(' Test ')",
        "setTimeout(() => process.stdout.write('Files  1 passed (1)\\n     Errors  1 error\\n', () => process.exit(1)), 80)"
      ].join('\n')
      // `--` ends node's own option parsing: the reporter flags the step appends reach the script.
      const step: Step = { name: 'vitest', tier: 'commit', cmd: process.execPath, args: ['-e', script, '--'], lane: 'vitest', why: '', json: true }
      const run = spawnStep({ repo: dir, logDir: join(dir, 'logs'), verbose: false })
      const { exitCode, tail } = await run(step, new AbortController().signal)
      expect(exitCode).toBe(1)
      expect(tail).toContain('Errors  1 error')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a red report names its failures when the output printed nothing, and keeps the output when it did', () => {
    const red = report({
      success: false,
      numFailedTests: 1,
      testResults: [{ name: 'src/x.test.ts', assertionResults: [{ fullName: 'x > boom', status: 'failed' }, { fullName: 'x > fine', status: 'passed' }] }]
    })
    expect(judgeReport(1, '', red)).toEqual({ exitCode: 1, tail: 'vitest printed nothing; its JSON report lists 1 failed\nFAIL src/x.test.ts > x > boom' })
    expect(judgeReport(1, 'FAIL x > boom\n(details)', red)).toEqual({ exitCode: 1, tail: 'FAIL x > boom\n(details)' })
  })

  it('no report and no output names the workers that never started; output without a report stands', () => {
    expect(judgeReport(1, '  \n', null)).toEqual({
      exitCode: 1,
      tail: 'vitest printed nothing and wrote no report: its workers never started (the host at its pids cap, or the pool could not spawn)'
    })
    expect(judgeReport(null, '', null).exitCode).toBe(1)
    expect(judgeReport(2, 'Error: Channel closed', null)).toEqual({ exitCode: 2, tail: 'Error: Channel closed' })
  })
})

describe('the whole suite runs only when asked for', () => {
  beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  const note = 'the building thread runs it before it lands (--full or --only vitest to run it here)'

  it('leaves vitest out of a plain tier run, and runs it under --full or an --only that names it', () => {
    expect(STEPS.find((s) => s.name === 'vitest')).toMatchObject({ tier: 'commit', whenAsked: true })
    // Typing in a sheet is held by real keys in real Chromium on every commit, in a lane of its own.
    expect(STEPS.find((s) => s.name === 'sheet-typing')).toMatchObject({ tier: 'commit', lane: 'sheet-typing', args: ['scripts/sheet-typing-guard.ts'] })
    expect(STEPS.filter((s) => s.whenAsked).map((s) => s.name)).toEqual(['vitest'])
    const commit = selectSteps({ tiers: new Set(['commit']) })
    expect([...whenAskedSkips(commit, { full: false })]).toEqual([['vitest', note]])
    expect(whenAskedSkips(commit, { full: true }).size).toBe(0)
    expect(whenAskedSkips(selectSteps({ tiers: new Set(['commit']), only: ['vitest'] }), { full: false, only: ['vitest'] }).size).toBe(0)
    expect(whenAskedSkips(commit, { full: false, only: ['typecheck', 'vitest'] }).size).toBe(0)
  })

  it('the gate reports the step skipped with its note, and runs it under --full', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-asked-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo })
      const ran = join(repo, 'ran.txt')
      const steps: Step[] = [
        { name: 'vitest', tier: 'commit', lane: 'vitest', why: '', whenAsked: true, cmd: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(ran)}, 'yes')`] },
        { name: 'build', tier: 'commit', lane: 'build', why: '', cmd: process.execPath, args: ['-e', ''] }
      ]
      const plain = await gate({ repo, tiers: new Set(['commit']), full: false, verbose: false, steps })
      expect(plain.ok).toBe(true)
      expect(plain.results.map((r) => [r.name, r.outcome, r.note])).toEqual([
        ['vitest', 'skipped', note],
        ['build', 'passed', undefined]
      ])
      expect(existsSync(ran)).toBe(false)
      const full = await gate({ repo, tiers: new Set(['commit']), full: true, verbose: false, steps })
      expect(full.results[0].outcome).toBe('passed')
      expect(existsSync(ran)).toBe(true)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('a vitest row whose only faults are timeouts', () => {
  const green = { numTotalTests: 298, numPassedTests: 298, numFailedTests: 0, numFailedTestSuites: 0, success: true }
  const errors = (...lines: string[]) =>
    [
      ' Test Files  39 passed (39)',
      '⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯',
      `Vitest caught ${lines.length} unhandled error${lines.length > 1 ? 's' : ''} during the test run.`,
      ...lines.flatMap((l) => ['⎯⎯⎯⎯ Unhandled Error ⎯⎯⎯⎯', l, ' ❯ Object.onTimeoutError node_modules/vitest/dist/chunks/rpc.-pEldfrD.js:53:10'])
    ].join('\n')
  const timeout = 'Error: [vitest-worker]: Timeout calling "onTaskUpdate"'

  it('runs again when every failed test failed on its time alone, or a file on a hook\'s time, with or without RPC timeouts', () => {
    const slow = { fullName: 'x > slow', status: 'failed', failureMessages: ['Error: Test timed out in 20000ms.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".'] }
    const timed = { numTotalTests: 3, numPassedTests: 2, numFailedTests: 1, numFailedTestSuites: 1, success: false, testResults: [{ name: '/r/x.test.ts', status: 'failed', assertionResults: [slow, { fullName: 'x > fine', status: 'passed' }] }] }
    expect(rerunVerdict(1, ' Test Files  1 failed (1)', timed)).toBe('rerun')
    expect(rerunVerdict(1, errors(timeout), timed)).toBe('rerun')
    const hook = { numTotalTests: 3, numPassedTests: 3, numFailedTests: 0, numFailedTestSuites: 1, success: false, testResults: [{ name: '/r/y.test.ts', status: 'failed', message: 'Error: Hook timed out in 20000ms.', assertionResults: [] }] }
    expect(rerunVerdict(1, '', hook)).toBe('rerun')
    // A real failure beside the timeout, a file that would not load, a count the report does not show: no rerun.
    const wrong = { ...slow, fullName: 'x > wrong', failureMessages: ['AssertionError: expected 1 to be 2'] }
    expect(rerunVerdict(1, '', { ...timed, numFailedTests: 2, testResults: [{ ...timed.testResults[0], assertionResults: [slow, wrong] }] })).toBe('fail')
    expect(rerunVerdict(1, '', { ...hook, testResults: [{ ...hook.testResults[0], message: "Error: Cannot find module './gone'" }] })).toBe('fail')
    expect(rerunVerdict(1, '', { ...timed, numFailedTests: 2 })).toBe('fail')
    expect(rerunVerdict(1, '', { ...timed, testResults: [{ ...timed.testResults[0], assertionResults: [{ ...slow, failureMessages: [] }] }] })).toBe('fail')
    // A test past its time beside an unhandled error that is not an RPC timeout: no rerun.
    expect(rerunVerdict(1, errors('ReferenceError: window is not defined'), timed)).toBe('fail')
  })

  it('fails on a test or file that failed, a missing or empty report, or a green exit', () => {
    expect(rerunVerdict(1, errors(timeout), { ...green, numFailedTests: 1 })).toBe('fail')
    expect(rerunVerdict(1, errors(timeout), { ...green, numFailedTestSuites: 1 })).toBe('fail')
    expect(rerunVerdict(1, errors(timeout), null)).toBe('fail')
    expect(rerunVerdict(1, errors(timeout), { ...green, numTotalTests: 0 })).toBe('fail')
    expect(rerunVerdict(0, errors(timeout), green)).toBe('fail')
  })

  it('fails on any other unhandled error, a timeout carrying one, or a source error', () => {
    expect(rerunVerdict(1, errors(timeout, 'ReferenceError: window is not defined'), green)).toBe('fail')
    expect(rerunVerdict(1, errors('ReferenceError: window is not defined'), green)).toBe('fail')
    expect(rerunVerdict(1, errors('Error: [vitest-worker]: Timeout calling "onUnhandledError" with "boom"'), green)).toBe('fail')
    expect(rerunVerdict(1, errors('Error: [vitest-worker]: Timeout calling "fetch" with "[\\"/x.ts\\"]"'), green)).toBe('fail')
    expect(rerunVerdict(1, `${errors(timeout)}\nVitest found 1 error not related to your test files.`, green)).toBe('fail')
    expect(rerunVerdict(1, 'Error: Channel closed', green)).toBe('fail')
  })

  it('runs the row once more, and the second run decides', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-rerun-'))
    const counter = join(dir, 'n')
    // A fake vitest: the first run prints the timeout and fails, the second fails the same way.
    const script = join(dir, 'fake.sh')
    writeFileSync(
      script,
      `n=$(cat ${counter} 2>/dev/null || echo 0); echo $((n+1)) > ${counter}\nfor a in "$@"; do case $a in --outputFile=*) printf '%s' '${JSON.stringify(green)}' > "\${a#--outputFile=}";; esac; done\nprintf '%s\\n' ' Test Files  39 passed (39)' 'Vitest caught 1 unhandled error during the test run.' '${timeout}'\nexit 1\n`
    )
    const step = { name: 'guards', cmd: 'sh', args: [script], json: true } as unknown as Step
    const run = spawnStep({ repo: dir, logDir: join(dir, 'logs'), verbose: false })
    const r = await run(step, new AbortController().signal)
    expect(readFileSync(counter, 'utf8').trim()).toBe('2')
    expect(r.exitCode).toBe(1)
    expect(r.tail.split('\n')[0]).toContain('runs once more')
    expect(readFileSync(join(dir, 'logs', 'guards.log'), 'utf8')).toContain('--- run again ---')
  })
})

describe('the guards row', () => {
  it('runs every repo-rule test in its own lane beside the build, and a plain commit tier keeps it', () => {
    const guards = STEPS.find((s) => s.name === 'guards')!
    expect(guards).toMatchObject({ tier: 'commit', lane: 'guards', env: { NODE_ENV: 'test', TEMP_CODE_TEST_TURNS: '1' } })
    expect(guards.whenAsked).toBeUndefined()
    expect(guards.args).toEqual(['vitest', 'run', ...GUARD_TESTS])
    expect(whenAskedSkips(selectSteps({ tiers: new Set(['commit']) }), { full: false }).has('guards')).toBe(false)
  })

  it('names files that exist, and every guard test the tree holds', () => {
    const root = join(__dirname, '..')
    for (const f of GUARD_TESTS) expect(existsSync(join(root, f)), f).toBe(true)
    const tracked = execFileSync('git', ['ls-files', ':(glob)src/renderer/src/lib/*Guard.test.ts', ':(glob)src/renderer/src/lib/*Fence.test.ts', ':(glob)scripts/*guard*.test.ts', ':(glob)scripts/*Guard*.test.ts'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n')
      .filter(Boolean)
    expect(tracked.filter((f) => !(GUARD_TESTS as readonly string[]).includes(f))).toEqual([])
  })
})

describe('a guard that did not run, and a red one by name', () => {
  const repo = '/work/repo'
  const ran = (file: string, status = 'passed') => ({ name: `${repo}/${file}`, status: 'passed', assertionResults: [{ fullName: 'holds', status }] })

  it('the guards row names its files, and the repo declares it as its `guards` script: what a landing runs', () => {
    expect(STEPS.find((s) => s.name === 'guards')!.files).toBe(GUARD_TESTS)
    expect(STEPS.filter((s) => s.files).map((s) => s.name)).toEqual(['guards'])
    const scripts = (JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    expect(scripts.guards).toBe('bun scripts/gate.ts --tier commit --only guards')
    expect(selectSteps({ tiers: new Set(['commit']), only: ['guards'] }).map((s) => s.name)).toEqual(['guards'])
  })

  it('unrunFiles: a file the report lacks, and one whose every test was skipped, did not run', () => {
    const report = { success: true, testResults: [ran('a.test.ts'), ran('b.test.ts', 'skipped'), ran('extra.test.ts')] }
    expect(unrunFiles(['a.test.ts'], report, repo)).toEqual([])
    expect(unrunFiles(['a.test.ts', 'b.test.ts', 'c.test.ts'], report, repo)).toEqual(['b.test.ts', 'c.test.ts'])
    // A file is its own path, never another's ending.
    expect(unrunFiles(['test.ts'], report, repo)).toEqual(['test.ts'])
    expect(unrunFiles(['a.test.ts'], null, repo)).toBeNull()
    expect(unrunFiles(['a.test.ts'], { success: true }, repo)).toBeNull()
  })

  it('judgeFiles: green with every file run stays green; a file that did not run, or no report, is red and says which', () => {
    const step = { name: 'guards', files: ['a.test.ts', 'b.test.ts'] }
    const green = { exitCode: 0, tail: 'Test Files  2 passed (2)' }
    expect(judgeFiles(step, green, { success: true, testResults: [ran('a.test.ts'), ran('b.test.ts')] }, repo)).toBe(green)
    const one = judgeFiles(step, green, { success: true, testResults: [ran('a.test.ts')] }, repo)
    expect(one.exitCode).toBe(1)
    expect(one.tail).toBe('Test Files  2 passed (2)\nError: guards exited green, but 1 of its 2 files ran no test: b.test.ts. A rule file that did not run holds nothing: no pass')
    const none = judgeFiles(step, { exitCode: 0, tail: '' }, null, repo)
    expect(none).toEqual({ exitCode: 1, tail: 'Error: guards exited green but its report could not be read, so none of its 2 files is known to have run: no pass' })
    // A red run keeps its exit and names the files that did not run beside its failures; a row that names no files is not read.
    const red = { exitCode: 1, tail: 'FAIL' }
    expect(judgeFiles(step, red, null, repo)).toBe(red)
    expect(judgeFiles(step, red, { success: false, testResults: [ran('a.test.ts')] }, repo)).toEqual({ exitCode: 1, tail: 'FAIL\nError: also, 1 of its 2 files ran no test: b.test.ts.' })
    expect(judgeFiles({ name: 'vitest' }, green, null, repo)).toBe(green)
    // Many: six by name, the rest counted.
    const many = { name: 'guards', files: Array.from({ length: 9 }, (_, i) => `f${i}.test.ts`) }
    expect(judgeFiles(many, green, { success: true, testResults: [] }, repo).tail).toContain('9 of its 9 files ran no test: f0.test.ts, f1.test.ts, f2.test.ts, f3.test.ts, f4.test.ts, f5.test.ts, and 3 more.')
  })

  it("failedTests: each failed test by its file and name with the first line of what it threw, a file that would not load by its own message", () => {
    const report = {
      success: false,
      testResults: [
        ran('fine.test.ts'),
        {
          name: `${repo}/scripts/claudeMdBudget.test.ts`,
          status: 'failed',
          assertionResults: [
            { fullName: 'CLAUDE.md holds to its byte budget', status: 'failed', failureMessages: ['AssertionError: expected 40112 to be less than or equal to 40000\n    at scripts/claudeMdBudget.test.ts:12:3'] },
            { fullName: 'CLAUDE.md names its docs', status: 'passed' }
          ]
        },
        { name: `${repo}/scripts/broken.test.ts`, status: 'failed', message: "Error: Cannot find module './gone'\n    at x", assertionResults: [] }
      ]
    }
    expect(failedTests(report, repo)).toEqual([
      "failed tests (vitest's report):",
      'FAIL scripts/claudeMdBudget.test.ts > CLAUDE.md holds to its byte budget',
      '  AssertionError: expected 40112 to be less than or equal to 40000',
      'FAIL scripts/broken.test.ts',
      "  Error: Cannot find module './gone'"
    ])
    expect(failedTests({ success: true, testResults: [ran('fine.test.ts')] }, repo)).toEqual([])
    expect(failedTests(null, repo)).toEqual([])
    // Six by name, the rest counted.
    const lots = { success: false, testResults: [{ name: `${repo}/x.test.ts`, status: 'failed', assertionResults: Array.from({ length: 11 }, (_, i) => ({ fullName: `t${i}`, status: 'failed', failureMessages: ['boom'] })) }] }
    const lines = failedTests(lots, repo)
    expect(lines).toHaveLength(1 + 12 + 1)
    expect(lines.at(-1)).toBe('and 5 more')
  })

  it('spawnStep: a red row ends its tail with the failed tests, past a long diff; a green row whose file did not run is red', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-gate-guards-')))
    try {
      // A vitest stand-in: the report it is told to write, then output, then its exit.
      const standIn = (report: object, out: string, code: number): string =>
        [
          "const out = process.argv.find((a) => a.startsWith('--outputFile=')).slice('--outputFile='.length)",
          `require('fs').writeFileSync(out, JSON.stringify(${JSON.stringify(report)}))`,
          `process.stdout.write(${JSON.stringify(out)}, () => process.exit(${code}))`
        ].join('\n')
      const row = (script: string): Step => ({ name: 'guards', tier: 'commit', cmd: process.execPath, args: ['-e', script, '--'], lane: 'guards', why: '', json: true, files: ['a.test.ts', 'b.test.ts'] })
      const at = (file: string, status: string, extra: object = {}) => ({ name: join(dir, file), status: status === 'failed' ? 'failed' : 'passed', assertionResults: [{ fullName: 'the rule > holds', status, ...extra }] })
      const run = spawnStep({ repo: dir, logDir: join(dir, 'logs'), verbose: false })
      const signal = new AbortController().signal

      // Red: vitest's FAIL line sits above a diff longer than the kept tail; the report's names come after it.
      const diff = Array.from({ length: 80 }, (_, i) => `  - line ${i}`).join('\n')
      const red = await run(
        row(standIn({ success: false, numTotalTests: 2, numFailedTests: 1, testResults: [at('a.test.ts', 'passed'), at('b.test.ts', 'failed', { failureMessages: ['AssertionError: expected 110 to be less than or equal to 100'] })] }, ` FAIL  b.test.ts > the rule > holds\n${diff}\n Test Files  1 failed | 1 passed (2)\n`, 1)),
        signal
      )
      expect(red.exitCode).toBe(1)
      expect(red.tail).not.toContain(' FAIL  b.test.ts')
      expect(red.tail.split('\n').slice(-4)).toEqual([
        "failed tests (vitest's report):",
        'FAIL b.test.ts > the rule > holds',
        '  AssertionError: expected 110 to be less than or equal to 100',
        `(full log: ${join(dir, 'logs', 'guards.log')})`
      ])

      // Green, every file run: green.
      const green = await run(row(standIn({ success: true, numTotalTests: 2, numPassedTests: 2, testResults: [at('a.test.ts', 'passed'), at('b.test.ts', 'passed')] }, ' Test Files  2 passed (2)\n', 0)), signal)
      expect(green.exitCode).toBe(0)

      // Green, but b never ran (vitest found no such file and ran the rest): red, by name.
      const silent = await run(row(standIn({ success: true, numTotalTests: 1, numPassedTests: 1, testResults: [at('a.test.ts', 'passed')] }, ' Test Files  1 passed (1)\n', 0)), signal)
      expect(silent.exitCode).toBe(1)
      expect(silent.tail).toContain('Error: guards exited green, but 1 of its 2 files ran no test: b.test.ts.')

      // Green with no report at all (a tool that printed and left): red.
      const blind = await run(row("process.stdout.write('ok\\n')"), signal)
      expect(blind.exitCode).toBe(1)
      expect(blind.tail).toContain('its report could not be read')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('the gate run on a red row prints what a landing reads back: the row, the failed tests, the last line', async () => {
    const report: Report = { ok: false, ms: 41_000, results: [{ name: 'guards', outcome: 'failed', ms: 41_000, exitCode: 1, tail: ["failed tests (vitest's report):", 'FAIL scripts/claudeMdBudget.test.ts > CLAUDE.md holds to its byte budget', '  AssertionError: expected 40112 to be less than or equal to 40000'].join('\n') }] }
    const printed = formatReport(report)
    expect(failedTestsOf(printed)).toEqual(['scripts/claudeMdBudget.test.ts > CLAUDE.md holds to its byte budget'])
    expect(printed.split('\n').at(-1)).toBe('gate failed: guards in 41s')
  })
})

describe('the proofs after a release', () => {
  const row = (name: string, paths: string[], lane = 'e2e'): Step => ({ name, tier: 'publish', lane, cmd: 'true', args: [], why: name, paths })
  const publishRows = STEPS.filter((s) => s.tier === 'publish')

  it('gives every publish row its ground, and every path that pulls the publish tier into a commit lands in some row', () => {
    for (const s of publishRows) expect(s.paths?.length, s.name).toBeGreaterThan(0)
    for (const rule of TIER_PATHS.filter((r) => r.tier === 'publish')) {
      // the rule's own pattern, as a path it names (a glob's literal stem stands for it)
      const sample = rule.pattern.replace('**', 'x/y.ts').replace('*', 'x')
      expect(publishRows.some((s) => rowTouched(s, [sample])), rule.pattern).toBe(true)
    }
  })

  it('covers every script a row runs: its entry and each scripts/ file it imports, however deep', () => {
    const root = join(__dirname, '..')
    const read = (f: string): string => readFileSync(join(root, f), 'utf8')
    const resolveImport = (from: string, spec: string): string | null => {
      const base = join(from, '..', spec)
      for (const c of [base, `${base}.ts`, `${base}.mjs`]) if (existsSync(join(root, c)) && /\.(ts|mjs)$/.test(c)) return c
      return null
    }
    // every script the row's command names, through package.json's runners (bundle-server, proof-bun)
    const entriesOf = (s: Step): string[] => {
      const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
      const words = s.args.flatMap((a) => (pkg.scripts[a] ?? a).split(/\s+/))
      return words.filter((w) => /^scripts\/[\w./-]+\.(ts|mjs)$/.test(w) && !w.startsWith('scripts/.out/'))
    }
    const missing: string[] = []
    for (const s of publishRows) {
      const seen = new Set<string>()
      const queue = entriesOf(s)
      while (queue.length) {
        const f = queue.pop()!
        if (seen.has(f) || !f.startsWith('scripts/')) continue
        seen.add(f)
        for (const m of read(f).matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) {
          const r = resolveImport(f, m[1])
          if (r) queue.push(r)
        }
      }
      missing.push(...[...seen].filter((f) => !rowTouched(s, [f])).map((f) => `${s.name} runs ${f}`))
    }
    expect(missing).toEqual([])
  })

  it('runs a row when its own paths or a path every row reads changed, and leaves it out otherwise', () => {
    const fence = STEPS.find((s) => s.name === 'e2e-remote-fence')!
    const soak = STEPS.find((s) => s.name === 'renderer-soak')!
    expect(rowTouched(fence, ['src/main/server/remote/fence.ts'])).toBe(true)
    expect(rowTouched(fence, ['src/renderer/src/App.tsx', 'docs/box.md'])).toBe(false)
    expect(rowTouched(soak, ['src/renderer/src/App.tsx'])).toBe(true)
    // the version bump every release makes is no row's change
    for (const s of publishRows) expect(rowTouched(s, ['package.json', 'docs/release-gate.md', 'PROJECT.md']), s.name).toBe(false)
    for (const p of EVERY_ROW_PATHS) for (const s of publishRows) expect(rowTouched(s, [p]), `${s.name} ${p}`).toBe(true)
  })

  it('selects the rows a release touched, keeps a red row running until it passes, and runs all with no release to count from', () => {
    const steps = [row('fence', ['src/main/server/remote/**']), row('hub', ['infra/hub/**']), row('ios', ['ios/**']), { ...row('vitest', []), tier: 'commit' as const }]
    const changed: Record<string, string[]> = {
      'v1.0.362': ['infra/hub/src/index.ts', 'package.json'],
      // the fence passed long ago, before the remote change that went red at the last release
      old: ['src/main/server/remote/fence.ts', 'infra/hub/src/index.ts', 'package.json']
    }
    const skips = rowSkips(steps, 'v1.0.362', { fence: 'old', ios: 'gone' }, (sha) => sha === 'old', (ref) => changed[ref] ?? [])
    expect([...skips]).toEqual([['ios', 'no change to its paths since v1.0.362']])
    // a ref git cannot read counts as every path changed
    expect(rowSkips(steps, 'v1.0.362', {}, () => false, () => null).size).toBe(0)
    expect(rowSkips(steps, '', {}, () => false, () => []).size).toBe(0)
    // a row's last pass newer than the release, with nothing since, leaves it out
    expect(rowSkips([row('hub', ['infra/hub/**'])], 'v1.0.362', { hub: 'newer' }, () => true, (ref) => (ref === 'newer' ? [] : ['infra/hub/a.ts'])).get('hub')).toBe(
      'no change to its paths since its last pass at newer'
    )
  })

  it('runs a commit row with paths only when one changed since --since, and always when run by hand', () => {
    const steps = [{ ...row('computer-win', ['native/tc-computer-win/**']), tier: 'commit' as const }, { ...row('build', []), tier: 'commit' as const, paths: undefined }]
    expect([...commitPathSkips(steps, 'abc1234567', ['src/a.ts'])]).toEqual([['computer-win', 'no change to its paths since abc123456']])
    expect(commitPathSkips(steps, 'abc1234567', ['native/tc-computer-win/src/act.rs']).size).toBe(0)
    expect(commitPathSkips(steps, 'abc1234567', ['scripts/gate.ts']).size).toBe(0)
    expect(commitPathSkips(steps, undefined, null).size).toBe(0)
    const win = STEPS.find((s) => s.name === 'computer-win')
    expect(win).toMatchObject({ tier: 'commit', cmd: 'sh', args: ['scripts/computer-win-test.sh'] })
    expect(win?.paths).toContain('native/tc-computer-win/**')
  })

  it('the Windows service\'s row runs on every path its crate reads: its own, and those its sources name outside it', () => {
    const steps = STEPS.filter((s) => s.name === 'computer-win')
    const runs = (path: string): boolean => commitPathSkips(steps, 'release-1', [path]).size === 0
    const crate = join(__dirname, '../native/tc-computer-win')
    const files = execFileSync('git', ['ls-files', '--', '.'], { cwd: crate, encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.rs'))
    const outside = files.flatMap((f) => [...readFileSync(join(crate, f), 'utf8').matchAll(/"((?:\.\.\/)+[^"]+)"/g)].map((m) => relative(join(__dirname, '..'), join(crate, m[1]))))
    expect(outside).toContain('src/main/server/computer/fixtures/wire')
    for (const path of [...outside.map((p) => `${p}/a.json`), 'native/tc-computer-win/src/main.rs', 'native/tc-computer-win/Cargo.lock', 'scripts/computer-win-test.sh']) expect([path, runs(path)]).toEqual([path, true])
    expect(runs('src/main/server/batch.ts')).toBe(false)
  })

  it('keeps each publish row’s last pass by HEAD, and never a commit row’s', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-gate-green-'))
    try {
      const steps = [row('fence', []), row('hub', []), { ...row('vitest', []), tier: 'commit' as const }]
      storeRowsGreen(dir, 'aaa', [{ name: 'fence', outcome: 'passed', ms: 1 }, { name: 'hub', outcome: 'failed', ms: 1 }, { name: 'vitest', outcome: 'passed', ms: 1 }], steps)
      storeRowsGreen(dir, 'bbb', [{ name: 'hub', outcome: 'passed', ms: 1 }], steps)
      expect(readRowsGreen(dir)).toEqual({ fence: 'aaa', hub: 'bbb' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('runs every other row after a failure, then the failed row once more alone, and says how its second try went', async () => {
    const steps = [row('a', [], 'x'), row('b', [], 'y'), row('c', [], 'x'), row('d', [], 'z')]
    const tries = new Map<string, number>()
    const log: string[] = []
    let running = 0
    let aloneOk = true
    const retried: string[] = []
    const report = await runSteps(
      steps,
      async (s) => {
        const n = (tries.get(s.name) ?? 0) + 1
        tries.set(s.name, n)
        running++
        if (n === 2 && running > 1) aloneOk = false
        await new Promise((r) => setTimeout(r, 5))
        running--
        log.push(`${s.name}#${n}`)
        // a fails once and passes; d fails twice
        if (s.name === 'a') return { exitCode: n === 1 ? 1 : 0, tail: '' }
        if (s.name === 'd') return { exitCode: 1, tail: `boom ${n}` }
        return { exitCode: 0, tail: '' }
      },
      { onRetry: (s, first) => retried.push(`${s.name}:${first.outcome}`) },
      new Map(),
      { retry: true }
    )
    // c ran after a failed in its own lane; both retries came after every first try, alone
    expect(log.slice(0, 4).sort()).toEqual(['a#1', 'b#1', 'c#1', 'd#1'])
    expect(log.slice(4)).toEqual(['a#2', 'd#2'])
    expect(aloneOk).toBe(true)
    expect(retried).toEqual(['a:failed', 'd:failed'])
    expect(report.ok).toBe(false)
    const by = Object.fromEntries(report.results.map((r) => [r.name, r]))
    expect(by.a).toMatchObject({ outcome: 'passed', note: SECOND_TRY_PASSED })
    expect(by.c.outcome).toBe('passed')
    expect(by.d).toMatchObject({ outcome: 'failed', note: SECOND_TRY_FAILED, tail: 'boom 2' })
    expect(formatReport(report)).toContain(`a  `)
  })

  it('says which rows need a word and how the proofs phase ended', () => {
    const report = (results: Report['results'], ok = true): Report => ({ ok, ms: 125_000, results })
    const untouched = new Set(['hub', 'ios'])
    const mixed = report(
      [
        { name: 'fence', outcome: 'passed', ms: 1 },
        { name: 'addons', outcome: 'passed', ms: 1, note: SECOND_TRY_PASSED },
        { name: 'skills', outcome: 'failed', ms: 1, exitCode: 1, note: SECOND_TRY_FAILED },
        { name: 'tc', outcome: 'skipped', ms: 0, note: 'the screen is locked' },
        { name: 'hub', outcome: 'skipped', ms: 0, note: 'no change to its paths since v1.0.362' }
      ],
      false
    )
    expect(proofLines(mixed, '/g/logs', 'v1.0.362', untouched)).toEqual([
      `proof ✓ addons ${SECOND_TRY_PASSED}`,
      `proof ✗ skills ${SECOND_TRY_FAILED}, log /g/logs/skills.log`,
      'proof – tc the screen is locked'
    ])
    expect(proofsPhaseLine(mixed)).toBe('phase ✗ proofs 2m5s')
    const none = report([{ name: 'hub', outcome: 'skipped', ms: 0 }, { name: 'ios', outcome: 'skipped', ms: 0 }])
    expect(proofLines(none, '/g/logs', 'v1.0.362', untouched)).toEqual(["proof – no row's paths changed since v1.0.362"])
    expect(proofsPhaseLine(none)).toBe('phase – proofs skipped')
    expect(proofsPhaseLine(report([{ name: 'fence', outcome: 'passed', ms: 1 }]))).toBe('phase ✓ proofs 2m5s')
    expect(fmtPhase(42_000)).toBe('42s')
    expect(fmtPhase(71_000)).toBe('1m11s')
  })

  it('takes --after-release, with an empty ref for every row, and --reuse', () => {
    expect(parseArgs(['--reuse']).reuse).toBe(true)
    expect(parseArgs(['--tier', 'publish', '--after-release', 'v1.0.362']).afterRelease).toBe('v1.0.362')
    expect(parseArgs(['--after-release=']).afterRelease).toBe('')
    expect(parseArgs(['--tier', 'publish']).afterRelease).toBeUndefined()
  })

  it('runs only the touched rows in a real repo and prints the proofs phase', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-gate-after-'))
    const out: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((l: unknown) => void out.push(String(l)))
    try {
      const g = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
      g('init', '-q')
      g('config', 'user.email', 't@t')
      g('config', 'user.name', 't')
      mkdirSync(join(repo, 'infra/hub'), { recursive: true })
      writeFileSync(join(repo, 'infra/hub/a.ts'), '1')
      g('add', '.')
      g('commit', '-qm', 'one')
      g('tag', 'v1.0.1')
      writeFileSync(join(repo, 'infra/hub/a.ts'), '2')
      g('commit', '-qam', 'two')
      const steps: Step[] = [
        { ...row('hub', ['infra/hub/**']), cmd: process.execPath, args: ['-e', ''] },
        { ...row('ios', ['ios/**']), cmd: process.execPath, args: ['-e', 'process.exit(1)'] }
      ]
      const report = await gate({ repo, tiers: new Set(['publish']), full: false, verbose: false, steps, afterRelease: 'v1.0.1' })
      expect(report.results.map((r) => [r.name, r.outcome])).toEqual([['hub', 'passed'], ['ios', 'skipped']])
      expect(out[0]).toBe('phase › proofs')
      expect(out.at(-1)).toMatch(/^phase ✓ proofs \d+s$/)
      expect(readRowsGreen(gateDir(repo))).toEqual({ hub: g('rev-parse', 'HEAD').trim() })
      // the next release, with nothing new, runs no row and says so
      out.length = 0
      const again = await gate({ repo, tiers: new Set(['publish']), full: false, verbose: false, steps, afterRelease: 'HEAD' })
      expect(again.results.every((r) => r.outcome === 'skipped')).toBe(true)
      expect(out.slice(-2)).toEqual(["proof – no row's paths changed since HEAD", 'phase – proofs skipped'])
    } finally {
      spy.mockRestore()
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('--reuse: the rows this checkout\'s record holds', () => {
  let repo: string
  let spy: ReturnType<typeof vi.spyOn>
  const g = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  /** A row that adds a line to its own file, or fails when told; `build` writes out/, a proof notes the build it was told to wait for. */
  const step = (name: string, tier: 'commit' | 'publish', lane: string, js = ''): Step => ({
    name, tier, lane, why: 'x', cmd: process.execPath,
    args: ['-e', `const fs = require('fs'); fs.appendFileSync('.git/ran', '${name} ' + (process.env.TEMP_CODE_SOAK_BUILD_DONE ? 'waits' : 'reads') + '\\n'); ${js}`],
    ...(tier === 'publish' ? { paths: ['ios/**'] } : {})
  })
  const steps = [step('types', 'commit', 'tsc'), step('build', 'commit', 'build', "fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/a', 'x')"), step('proof', 'publish', 'e2e')]
  const run = (opts: Partial<Parameters<typeof gate>[0]> = {}) => gate({ repo, tiers: new Set(['commit']), full: false, verbose: false, steps, ...opts })
  const ran = (): string[] => {
    const file = join(repo, '.git/ran')
    const lines = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').sort() : []
    rmSync(file, { force: true })
    return lines
  }
  beforeEach(() => {
    // Under a real gate this file is itself a row, told to wait for that gate's build.
    vi.stubEnv('TEMP_CODE_SOAK_BUILD_DONE', undefined)
    spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    repo = mkdtempSync(join(tmpdir(), 'tc-gate-reuse-'))
    g('init', '-q')
    g('config', 'user.email', 't@t')
    g('config', 'user.name', 't')
    mkdirSync(join(repo, 'ios'))
    writeFileSync(join(repo, '.gitignore'), 'out\n')
    g('add', '.')
    g('commit', '-qm', 'one')
    g('tag', 'release-1')
    writeFileSync(join(repo, 'ios/a.swift'), '')
    g('add', '.')
    g('commit', '-qm', 'two')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    spy.mockRestore()
    rmSync(repo, { recursive: true, force: true })
  })

  it('runs only what the record lacks, a proof reading the build that is there, and records both', async () => {
    await run()
    expect(ran()).toEqual(['build waits', 'types waits'])
    const report = await run({ since: 'release-1', reuse: true })
    expect(report.results.map((r) => [r.name, r.outcome, r.note])).toEqual([['types', 'skipped', PASSED_BEFORE], ['build', 'skipped', PASSED_BEFORE], ['proof', 'passed', undefined]])
    expect(ran()).toEqual(['proof reads'])
    expect(readRecord(gateDir(repo))).toMatchObject({ commit: g('rev-parse', 'HEAD'), rows: ['build', 'proof', 'types'] })
    await run({ since: 'release-1', reuse: true })
    expect(ran()).toEqual([])
  })

  it('runs every row under --full, without --reuse, and on another commit', async () => {
    await run()
    ran()
    await run({ reuse: true, full: true })
    expect(ran()).toHaveLength(2)
    await run()
    expect(ran()).toHaveLength(2)
    g('commit', '-q', '--allow-empty', '-m', 'three')
    await run({ reuse: true })
    expect(ran()).toHaveLength(2)
  })

  it('a red run leaves no record, the one before it gone', async () => {
    await run()
    expect(readRecord(gateDir(repo))).not.toBeNull()
    await run({ steps: [...steps.slice(0, 2), step('late', 'commit', 'late', 'process.exit(1)')] })
    expect(readRecord(gateDir(repo))).toBeNull()
  })
})

describe('stopping the gate', () => {
  it("ends what a step started even when the step's own process went first and a worker of its ignored the signal", async () => {
    if (process.platform === 'win32') return
    const dir = mkdtempSync(join(tmpdir(), 'tc-gate-groups-'))
    const pidFile = join(dir, 'worker.pid')
    // The leader dies on SIGTERM; its worker ignores it and has no pipe left open to anyone.
    // (The worker writes its own pid: `$$` in a subshell is still the leader's.)
    const child = spawn('sh', ['-c', `(trap '' TERM; exec sh -c 'echo $$ > ${pidFile}; exec sleep 30') >/dev/null 2>&1 &\nwait`], { detached: true, stdio: 'ignore' })
    const groups = new Set([child.pid!])
    await vi.waitFor(() => expect(existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim()).toBeTruthy())
    const worker = Number(readFileSync(pidFile, 'utf8'))
    expect(worker).not.toBe(child.pid)
    // The signal alone does not end it: the leader goes, the worker stays.
    process.kill(-child.pid!, 'SIGTERM')
    await new Promise((r) => setTimeout(r, 150))
    expect(() => process.kill(worker, 0)).not.toThrow()
    await endGroups(groups, 'SIGTERM', 400)
    await new Promise((r) => setTimeout(r, 100))
    expect(() => process.kill(worker, 0)).toThrow()
    rmSync(dir, { recursive: true, force: true })
  })
})
