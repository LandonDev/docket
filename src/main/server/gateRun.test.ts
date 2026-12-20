import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { failedGateStep, failedTestsOf, gateFailureDetail, gateLine, gateReason, isErrorLine, typecheckErrorCount } from '@shared/gate'
import { STOP_GRACE_MS, TSC_SEED_ENV, bunBinary, declaresGuards, declaresGuardsAt, guardsIn, gateCommand, gateEnv, nodeBinary, parseGateStub, runGateStep, tailOf } from './gateRun'
import { TSC_SEED_ENV as SEED_WORD } from '../../../scripts/lib/tscSeed'

describe('gateRun', () => {
  it('names each step\'s command', () => {
    expect(gateCommand({ step: 'typecheck' })).toEqual(['run', 'typecheck'])
    // A landing's guards: the repo's own script of that name, as its typecheck is.
    expect(gateCommand({ step: 'guards' })).toEqual(['run', 'guards'])
    expect(gateCommand({ step: 'gate', since: 'abc' })).toEqual(['scripts/gate.ts', '--tier', 'commit', '--since', 'abc'])
    expect(gateCommand({ step: 'release', notesFile: '/tmp/x/notes.txt', push: true })).toEqual(['scripts/release.ts', '--notes-file', '/tmp/x/notes.txt', '--push'])
    expect(gateCommand({ step: 'release', notesFile: '/tmp/x/notes.txt' })).toEqual(['scripts/release.ts', '--notes-file', '/tmp/x/notes.txt'])
    expect(gateCommand({ step: 'release', notesFile: '/tmp/x/notes.txt', push: true, branch: 'master', expect: 'abc' })).toEqual(['scripts/release.ts', '--notes-file', '/tmp/x/notes.txt', '--push', '--expect', 'master@abc'])
    expect(gateCommand({ step: 'release', notesFile: '/n', push: true, branch: 'master', expect: 'abc', greenFrom: '/trees/repo/batch-gate' })).toEqual(['scripts/release.ts', '--notes-file', '/n', '--push', '--expect', 'master@abc', '--green-from', '/trees/repo/batch-gate'])
    expect(gateCommand({ step: 'release', notesFile: '/tmp/x/notes.txt', push: true, branch: 'master', expect: 'abc', boxVersion: '1.0.473' })).toEqual([
      'scripts/release.ts', '--notes-file', '/tmp/x/notes.txt', '--push', '--expect', 'master@abc', '--box-version', '1.0.473'
    ])
  })

  it('a stub rule decides the run by step and branch, lines reach the listener, nothing spawns', async () => {
    const stub = JSON.stringify([
      { step: 'typecheck', branch: 'b', ok: false, log: 'src/a.ts(1,1): error TS2322: no\nFound 1 error.' },
      { step: 'gate', ok: true, log: '✓ typecheck 1s\n✓ vitest 2s\n✓ build 3s' }
    ])
    const lines: string[] = []
    const red = await runGateStep({ cwd: '/nowhere', step: 'typecheck', branch: 'b', stub, onLine: (l) => lines.push(l) })
    expect(red.ok).toBe(false)
    expect(red.log).toContain('error TS2322')
    expect(lines).toHaveLength(2)
    const green = await runGateStep({ cwd: '/nowhere', step: 'typecheck', branch: 'a', stub })
    expect(green.ok).toBe(true)
    const gate = await runGateStep({ cwd: '/nowhere', step: 'gate', branch: 'master', stub })
    expect(gate.ok).toBe(true)
    expect(gate.log.split('\n').at(-1)).toBe('✓ build 3s')
  })

  // POSIX: Windows has no /usr/bin to stand bun ahead of, and the stub child is a sh script.
  it.skipIf(process.platform === 'win32')("the child's env drops the hook's GIT_* and puts bun's directory ahead of a PATH without it", () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-gate-env-'))
    const bin = join(home, '.bun', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'bun'), '#!/bin/sh\n')
    chmodSync(join(bin, 'bun'), 0o755)
    const env = gateEnv({ HOME: home, PATH: '/usr/bin', GIT_DIR: '/x/.git', GIT_INDEX_FILE: '/x/index', KEEP: '1' })
    // bun first, then node's directory when the PATH has none (the installed
    // app's PATH); a node already under /usr/bin (the box) is left where it is.
    const node = nodeBinary({ PATH: '/usr/bin' })
    const nodeDir = node ? dirname(node) : ''
    expect(env.PATH).toBe(nodeDir && nodeDir !== '/usr/bin' ? `${bin}:${nodeDir}:/usr/bin` : `${bin}:/usr/bin`)
    expect(env.GIT_DIR).toBeUndefined()
    expect(env.GIT_INDEX_FILE).toBeUndefined()
    expect(env.KEEP).toBe('1')
    // Only the landing's own step says its checkout leaves the typecheck seed new worktrees start from; a word
    // inherited from outside is dropped.
    expect(env[TSC_SEED_ENV]).toBeUndefined()
    expect(gateEnv({ HOME: home, PATH: '/usr/bin' }, true)[TSC_SEED_ENV]).toBe('1')
    expect(gateEnv({ HOME: home, PATH: '/usr/bin', [TSC_SEED_ENV]: '1' })[TSC_SEED_ENV]).toBeUndefined()
    expect(TSC_SEED_ENV).toBe(SEED_WORD)
    // Already on the PATH: left where it is.
    const already = ['/usr/bin', nodeDir, bin].filter(Boolean).join(':')
    expect(gateEnv({ HOME: home, PATH: already }).PATH).toBe(already)
  })

  it.skipIf(process.platform === 'win32')('keeps the first error line past the tail, from a stub and from a child', async () => {
    const early = 'src/early.ts(1,1): error TS2322: early'
    const log = [early, ...Array.from({ length: 300 }, (_, i) => `line ${i}`)].join('\n')
    const stub = JSON.stringify([{ step: 'typecheck', ok: false, log }])
    const red = await runGateStep({ cwd: '/nowhere', step: 'typecheck', branch: 'b', stub })
    expect(red.log).not.toContain(early)
    expect(red.firstError).toBe(early)
    // A child that prints the same: the runner keeps the line while it streams.
    const home = mkdtempSync(join(tmpdir(), 'tc-gate-first-'))
    const bin = join(home, '.bun', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'bun'), `#!/bin/sh\necho '${early}'\ni=0\nwhile [ $i -lt 300 ]; do echo "line $i"; i=$((i+1)); done\nexit 1\n`)
    chmodSync(join(bin, 'bun'), 0o755)
    const child = await runGateStep({ cwd: home, step: 'typecheck', branch: 'b', env: { ...process.env, HOME: home, BUN_INSTALL: join(home, '.bun') } })
    expect(child.ok).toBe(false)
    expect(child.log).not.toContain(early)
    expect(child.firstError).toBe(early)
  })

  it('an aborted signal ends the run: the child is killed and the run answers red with a cancelled line', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-gate-stop-'))
    const bin = join(home, '.bun', 'bin')
    mkdirSync(bin, { recursive: true })
    // The step starts work of its own, as `bun run typecheck` starts its compilers.
    const pidFile = join(home, 'worker.pid')
    writeFileSync(join(bin, 'bun'), `#!/bin/sh\nsleep 30 &\necho $! > ${pidFile}\necho started\nwait\n`)
    chmodSync(join(bin, 'bun'), 0o755)
    const stop = new AbortController()
    const started = Date.now()
    const run = runGateStep({
      cwd: home,
      step: 'typecheck',
      branch: 'b',
      env: { ...process.env, HOME: home, BUN_INSTALL: join(home, '.bun') },
      signal: stop.signal,
      onLine: () => stop.abort()
    })
    const result = await run
    expect(result.ok).toBe(false)
    expect(result.log).toContain('typecheck cancelled')
    expect(Date.now() - started).toBeLessThan(STOP_GRACE_MS)
    // The whole group went, not the wrapper alone.
    const worker = Number(readFileSync(pidFile, 'utf8'))
    await new Promise((r) => setTimeout(r, 100))
    expect(() => process.kill(worker, 0)).toThrow()
    // A signal already aborted never lets the step run on.
    const again = await runGateStep({ cwd: home, step: 'typecheck', branch: 'b', env: { ...process.env, HOME: home, BUN_INSTALL: join(home, '.bun') }, signal: stop.signal })
    expect(again.ok).toBe(false)
    expect(again.log).toContain('typecheck cancelled')
  })

  it('a step past its time limit is stopped as a whole group, as a cancelled one is: nothing of it runs on in the checkout', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-gate-late-'))
    const bin = join(home, '.bun', 'bin')
    mkdirSync(bin, { recursive: true })
    const pidFile = join(home, 'worker.pid')
    writeFileSync(join(bin, 'bun'), `#!/bin/sh\nsleep 30 &\necho $! > ${pidFile}\necho started\nwait\n`)
    chmodSync(join(bin, 'bun'), 0o755)
    const started = Date.now()
    const result = await runGateStep({ cwd: home, step: 'typecheck', branch: 'b', env: { ...process.env, HOME: home, BUN_INSTALL: join(home, '.bun') }, timeoutMs: 400 })
    expect(result.ok).toBe(false)
    expect(result.log).toContain('typecheck timed out')
    expect(Date.now() - started).toBeLessThan(STOP_GRACE_MS)
    const worker = Number(readFileSync(pidFile, 'utf8'))
    await new Promise((r) => setTimeout(r, 100))
    expect(() => process.kill(worker, 0)).toThrow()
  })

  it('a step that answers green on its way out after the time limit is still red', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-gate-late-green-'))
    const bin = join(home, '.bun', 'bin')
    mkdirSync(bin, { recursive: true })
    // It catches the stop and exits 0, as a runner that "finishes cleanly" on SIGTERM does.
    writeFileSync(join(bin, 'bun'), `#!/bin/sh\ntrap 'exit 0' TERM\necho started\nsleep 30 &\nwait\n`)
    chmodSync(join(bin, 'bun'), 0o755)
    const result = await runGateStep({ cwd: home, step: 'typecheck', branch: 'b', env: { ...process.env, HOME: home, BUN_INSTALL: join(home, '.bun') }, timeoutMs: 300 })
    expect(result.exitCode).toBe(0)
    expect(result.ok).toBe(false)
    expect(result.log).toContain('typecheck timed out')
  })

  it('a bad stub is ignored', () => {
    expect(parseGateStub('nope')).toBeNull()
    expect(parseGateStub(null)).toBeNull()
    expect(parseGateStub('[{"step":"gate","ok":true},{"x":1}]')).toEqual([{ step: 'gate', ok: true }])
  })

  it('keeps the tail', () => {
    expect(tailOf('a\n\nb\nc', 2)).toBe('b\nc')
  })
})

describe('guards at a landing', () => {
  it('a repo declares guards by a `guards` script in its package.json, and by nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-guards-declared-'))
    const pkg = (v: unknown): void => writeFileSync(join(dir, 'package.json'), typeof v === 'string' ? v : JSON.stringify(v))
    // No package.json: a repo of another kind.
    expect(declaresGuards(dir)).toBe(false)
    pkg({ scripts: { typecheck: 'tsc --noEmit', test: 'vitest' } })
    expect(declaresGuards(dir)).toBe(false)
    pkg({ scripts: { typecheck: 'tsc --noEmit', guards: 'bun scripts/gate.ts --tier commit --only guards' } })
    expect(declaresGuards(dir)).toBe(true)
    // An empty script, a script that is not text, no scripts, a file that will not parse: none declared.
    pkg({ scripts: { guards: '  ' } })
    expect(declaresGuards(dir)).toBe(false)
    pkg({ scripts: { guards: true } })
    expect(declaresGuards(dir)).toBe(false)
    pkg({ name: 'x' })
    expect(declaresGuards(dir)).toBe(false)
    pkg('{ not json')
    expect(declaresGuards(dir)).toBe(false)
  })

  it('a commit of the repo declares them or not, as git reads its package.json', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-guards-at-'))
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' }
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'master')
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { guards: 'vitest run rules' } }))
    git('add', '.')
    git('commit', '-q', '-m', 'with')
    const withThem = git('rev-parse', 'HEAD')
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: {} }))
    git('commit', '-q', '-am', 'without')
    expect(await declaresGuardsAt(repo, withThem)).toBe(true)
    expect(await declaresGuardsAt(repo, 'HEAD')).toBe(false)
    expect(await declaresGuardsAt(repo, 'no-such-ref')).toBe(false)
    expect(await declaresGuardsAt(join(repo, 'gone'), 'HEAD')).toBe(false)
    expect(guardsIn('{ not json')).toBe(false)
  })

  it('this repo declares them: its guards script is the gate\'s guards row', () => {
    expect(declaresGuards(join(__dirname, '..', '..', '..'))).toBe(true)
  })

  it('a stub rule decides a guards run by its own step, apart from the typecheck beside it', async () => {
    const stub = JSON.stringify([{ step: 'guards', branch: 'feature', ok: false, log: 'FAIL scripts/x.test.ts > the rule' }])
    const guards = await runGateStep({ cwd: '/nowhere', step: 'guards', branch: 'feature', stub })
    expect(guards).toMatchObject({ ok: false, exitCode: 1, firstError: 'FAIL scripts/x.test.ts > the rule' })
    expect((await runGateStep({ cwd: '/nowhere', step: 'typecheck', branch: 'feature', stub })).ok).toBe(true)
    expect((await runGateStep({ cwd: '/nowhere', step: 'guards', branch: 'other', stub })).log).toBe('stub: guards passed on other')
  })

  it('guards that cannot start are red and say so: the runner never answers a pass for a tool that is not there', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-guards-missing-'))
    // The repo declares guards and its script names a tool this machine lacks.
    const bin = join(home, '.bun', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'bun'), '#!/bin/sh\necho "error: script \\"guards\\" exited with code 127: no-such-tool: command not found" >&2\nexit 127\n')
    chmodSync(join(bin, 'bun'), 0o755)
    const ran = await runGateStep({ cwd: home, step: 'guards', branch: 'b', env: { ...process.env, HOME: home, BUN_INSTALL: join(home, '.bun') } })
    expect(ran).toMatchObject({ ok: false, exitCode: 127 })
    expect(ran.log).toContain('no-such-tool: command not found')
    expect(ran.firstError).toContain('exited with code 127')
    // A folder that is not there: the step could not start at all.
    const gone = await runGateStep({ cwd: join(home, 'gone'), step: 'guards', branch: 'b', env: { ...process.env, HOME: home, BUN_INSTALL: join(home, '.bun') } })
    expect(gone.ok).toBe(false)
    expect(gone.log).toMatch(/could not start guards/)
  })

  it('failedTestsOf reads back the tests a gate log lists from vitest\'s report', () => {
    const log = ['--- guards (last lines) ---', ' Test Files  2 failed | 50 passed (52)', "failed tests (vitest's report):", 'FAIL scripts/a.test.ts > one', '  AssertionError: expected 2 to be 1', 'FAIL scripts/b.test.ts > two > three', '  Error: nope', 'and 3 more', '(full log: /x/guards.log)', '--- end guards ---'].join('\n')
    expect(failedTestsOf(log)).toEqual(['scripts/a.test.ts > one', 'scripts/b.test.ts > two > three'])
    // A FAIL line of vitest's own, outside the list, is not one of them.
    expect(failedTestsOf(' FAIL  scripts/a.test.ts > one\nAssertionError: x')).toEqual([])
    expect(failedTestsOf('')).toEqual([])
  })
})

describe('gate lines', () => {
  it('counts typecheck errors and names the failed gate step', () => {
    expect(typecheckErrorCount('x\nFound 3 errors in 2 files.')).toBe(3)
    expect(typecheckErrorCount('a.ts(1,1): error TS1 x\nb.ts(2,2): error TS2 y')).toBe(2)
    expect(typecheckErrorCount('clean')).toBe(0)
    expect(failedGateStep('✓ typecheck 2s passed\n✗ vitest 40s failed')).toBe('vitest')
    expect(failedGateStep('✓ typecheck 2s')).toBeNull()
    // The ✗ line pushed out of the kept lines by a long tail: the gate's last line still names the step.
    expect(failedGateStep('  - a diff line\n--- end guards ---\n\ngate failed: guards, build in 41s')).toBe('guards')
    expect(gateLine({ step: 'gate', branch: 'feature', ok: false, log: '--- end guards ---\ngate failed: guards in 41s', at: 1 })).toBe('Gate failed on feature, at guards')
  })
  it('says why a gate failed: the step, else the last line of the log', () => {
    expect(gateReason('✓ typecheck 2s passed\n✗ vitest 40s failed\n')).toBe('at vitest')
    // A raw log line never becomes the reason: it stays in the log.
    expect(gateReason('$ bun scripts/gate.ts\nerror: Module not found "scripts/gate.ts"\n\n')).toBeNull()
    expect(gateReason('\x1b[31m  fatal: not a git repository  \x1b[0m')).toBeNull()
    expect(gateReason('  \n')).toBeNull()
  })
  it('gateFailureDetail: the failing step and its first error line, by precedence, never a duration', () => {
    const gateLog = [
      'gate: commit tier, 3 steps: typecheck, vitest, build',
      '✓ typecheck 12s passed',
      '✗ vitest 40s failed',
      '--- vitest (last lines) ---',
      ' ❯ src/x.test.ts (3 tests | 1 failed) 40ms',
      ' FAIL  src/x.test.ts > suite > name',
      'AssertionError: expected 1 to be 2',
      '--- end vitest ---',
      'gate failed: vitest in 1m 12s'
    ].join('\n')
    // The step's printed tail wins over the runner's first error line.
    expect(gateFailureDetail('gate', gateLog, 'src/early.ts(1,1): error TS1 early')).toBe('vitest: src/x.test.ts > suite > name')
    // No printed tail: the log's first error line; the gate's own ✗ line is never it.
    expect(gateFailureDetail('gate', '✗ vitest 40s failed\nFAIL x.test.ts', null)).toBe('vitest: x.test.ts')
    // The step from the final line, the error from the runner.
    expect(gateFailureDetail('gate', 'gate failed: build in 2m', 'error: Module not found "x"')).toBe('build: error: Module not found "x"')
    // Nothing finer than the row's own step failed: the line alone, never
    // the row's name again ("Gate  gate: …", "Release  release: …").
    expect(gateFailureDetail('gate', 'something odd\n', null)).toBe('something odd')
    const missing = 'error: Module not found "scripts/gate.ts"'
    expect(gateFailureDetail('gate', missing, missing)).toBe(missing)
    expect(gateFailureDetail('typecheck', 'x\nFound 2 errors.', 'src/a.ts(1,1): error TS2322: no')).toBe('src/a.ts(1,1): error TS2322: no')
    expect(gateFailureDetail('release', '\x1b[31mfatal: not a git repository\x1b[0m', null)).toBe('fatal: not a git repository')
    expect(gateFailureDetail('release', '', null)).toBe('failed')
    expect(gateFailureDetail('gate', '✗ vitest 40s failed', null)).toBe('vitest failed')
    // The runner's own mark and a test's time are the row's glyph and time column.
    expect(gateFailureDetail('gate', '✗ vitest 40s failed\n  × suite > rounds the total 12ms', null)).toBe('vitest: suite > rounds the total')
    const long = gateFailureDetail('typecheck', '', 'e'.repeat(400))
    expect(long.length).toBe(160)
    expect(long.endsWith('…')).toBe(true)
    expect(isErrorLine('✗ vitest 40s failed')).toBe(false)
    expect(isErrorLine('AssertionError: x')).toBe(true)
    expect(isErrorLine('  × suite > name 12ms')).toBe(true)
    expect(isErrorLine('✓ typecheck 2s passed')).toBe(false)
  })
  it('reads as one line', () => {
    expect(gateLine({ step: 'typecheck', branch: 'b', ok: false, log: 'Found 3 errors.', at: 1 })).toBe('Typecheck failed on b, 3 errors')
    expect(gateLine({ step: 'typecheck', branch: 'b', ok: true, log: '', at: 1 })).toBe('Typecheck passed on b')
    expect(gateLine({ step: 'gate', branch: 'master', ok: false, log: '✗ vitest 1s failed', at: 1 })).toBe('Gate failed on master, at vitest')
    expect(gateLine({ step: 'release', branch: 'master', ok: false, log: '', at: 1 })).toBe('Release failed on master')
  })
})

describe('the gate tools on win32', () => {
  it("finds node.exe on Windows' Path and bun.exe under ~/.bun", () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-gate-win-'))
    writeFileSync(join(dir, 'node.exe'), '')
    mkdirSync(join(dir, '.bun', 'bin'), { recursive: true })
    writeFileSync(join(dir, '.bun', 'bin', 'bun.exe'), '')
    expect(nodeBinary({ Path: `C:\\nowhere;${dir}` }, 'win32')).toBe(join(dir, 'node.exe'))
    expect(bunBinary({ HOME: dir }, 'win32')).toBe(join(dir, '.bun', 'bin', 'bun.exe'))
  })
})
