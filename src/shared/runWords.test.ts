import { describe, expect, it } from 'vitest'
import {
  QUIET_FLOOR_MS,
  QUIET_NEVER_MS,
  commandName,
  commandShape,
  countOf,
  endedWords,
  headItem,
  isServer,
  isCommandLabel,
  isWaiter,
  landingWords,
  lifeWords,
  lineFact,
  quietSince,
  quietWords,
  runLabel,
  leadOf,
  olderWatchLine,
  runPhrase,
  type RunSeen
} from './runWords'

const MIN = 60_000
const WRAPPED = "export TEMP_CODE_THREAD='v-RSpZNi7loQ' TEMP_CODE_CALL='toolu_012Z' TEMP_CODE_INSTANCE='c38ad5eb6269'; renice -n 10 -p $$ >/dev/null 2>&1; ionice -c 3 -p $$ >/dev/null 2>&1; "

describe('commandShape', () => {
  it('reads a wait loop and the file it watches', () => {
    const shape = commandShape("until grep -q '^exit' /tmp/s7r4/test.log; do sleep 5; done")
    expect(shape.waiter).toBe(true)
    expect(shape.watches).toEqual(['/tmp/s7r4/test.log'])
    expect(shape.writes).toEqual([])
  })

  it('reads a loop with no file as a waiter alone', () => {
    const shape = commandShape('until git fetch -q origin; git log --oneline origin/master | grep -q "Computer sessions"; do sleep 120; done')
    expect(shape.waiter).toBe(true)
    expect(shape.watches).toEqual([])
  })

  it('reads a follower and its file', () => {
    const shape = commandShape('tail -n0 -f /tmp/p11-8/local.log | grep -E --line-buffered "milestone|FAIL"')
    expect(shape.follower).toBe(true)
    expect(shape.waiter).toBe(false)
    expect(shape.watches).toEqual(['/tmp/p11-8/local.log'])
  })

  it('reads where work sends its output, never a device or a descriptor', () => {
    const shape = commandShape('bun run gate --tier commit > /tmp/p11-8/gate.log 2>&1; echo EXIT $?')
    expect(shape.waiter).toBe(false)
    expect(shape.writes).toEqual(['/tmp/p11-8/gate.log'])
    expect(shape.program).toBe('bun run gate')
    expect(commandShape('make 2>/dev/null >/dev/null').writes).toEqual([])
    expect(commandShape('bun test | tee -a out/run.log').writes).toEqual(['out/run.log'])
  })

  it('reads where its standard output goes, which logs it adds to, and a relative log under the folder it moved to', () => {
    expect(commandShape('bun run gate > "$LOG" 2>&1').stdout).toEqual(['$LOG'])
    expect(commandShape('bun run build > /dev/null 2>&1').stdout).toEqual(['/dev/null'])
    expect(commandShape('make 2>/dev/null').stdout).toEqual([])
    expect(commandShape('make >&2; make > /dev/stderr').stdout).toEqual([])
    expect(commandShape('bun test 2>&1 | tee -a out/run.log')).toMatchObject({ stdout: [], writes: ['out/run.log'], appends: ['out/run.log'] })
    expect(commandShape('cd .claude/worktrees/x && bun run build > build.log 2>&1').writes).toEqual(['.claude/worktrees/x/build.log'])
    expect(commandShape('cd /srv/a && cd b && make >> out/m.log')).toMatchObject({ writes: ['/srv/a/b/out/m.log'], appends: ['/srv/a/b/out/m.log'] })
    // A folder that cannot be told names no file.
    expect(commandShape('cd $W && make > m.log').writes).toEqual(['$W/m.log'])
    expect(commandShape('cd - && make > m.log').writes).toEqual(['$OLDPWD/m.log'])
    // A log named before the move stays where it was.
    expect(commandShape('make > a.log; cd sub').writes).toEqual(['a.log'])
  })

  it("watches only the files a wait reads as files, never a word of its search pattern", () => {
    expect(commandShape('until grep -q build.out gate.log; do sleep 5; done').watches).toEqual(['gate.log'])
    expect(commandShape('until grep -q "artifacts/app.zip uploaded" /tmp/deploy.log; do sleep 30; done').watches).toEqual(['/tmp/deploy.log'])
    expect(commandShape('until grep -m 1 -e done.txt out/run.log; do sleep 5; done').watches).toEqual(['out/run.log'])
    expect(commandShape('while ! test -s out/result.json; do sleep 10; done').watches).toEqual(['out/result.json'])
    expect(commandShape('tail -n 50 -f build.log | grep --line-buffered error.log').watches).toEqual(['build.log'])
    // A loop that names a file only inside what it prints reads none.
    expect(commandShape('while true; do echo waiting for gate.log; sleep 5; done').watches).toEqual([])
    // A search form with an option the host cannot tell from an operand names no file: the wait shows its Output.
    expect(commandShape("until rg -q --glob '*.log' ready.log gate.log; do sleep 5; done").watches).toEqual([])
    expect(commandShape("until grep -q --include='*.log' ready.log gate.log; do sleep 5; done").watches).toEqual([])
    expect(commandShape('until grep -qE -m1 "ready" gate.log; do sleep 5; done').watches).toEqual(['gate.log'])
    expect(commandShape('tail -n +1 -F out/run.log').watches).toEqual(['out/run.log'])
  })

  it('names the program past a queue, a clock and an environment', () => {
    expect(commandShape('NODE_ENV=test timeout 3000 bunx vitest run > /tmp/suite.log 2>&1').program).toBe('bunx vitest run')
    expect(commandShape('cd /srv/x && /srv/agents/work/temp-code/.temp-code/bin/heavy --tc bun run typecheck:web').program).toBe('bun run typecheck:web')
    expect(commandShape('taskset -c 0-5 next build').program).toBe('next build')
    expect(commandShape('./mvnw -o -Pwith-tests test').program).toBe('mvnw')
  })

  it('reads a bare sleep', () => {
    expect(commandShape('sleep 45')).toMatchObject({ waiter: true, sleeps: 45 })
    expect(commandShape('sleep 5m').sleeps).toBe(300)
  })

  it('reads through the guard prefix', () => {
    expect(commandShape(`${WRAPPED}while true; do grep -q DONE /tmp/a.status && break; sleep 60; done`).watches).toEqual(['/tmp/a.status'])
  })
})

describe('commandName', () => {
  it('names the thing a loop waits for, never the loop', () => {
    expect(commandName("until grep -q '^exit' /tmp/s7r4/test.log; do sleep 5; done")).toBe('Waiting for test.log')
    expect(commandName('until git fetch -q origin; do sleep 120; done')).toBe('Waiting in a loop')
    expect(commandName('while true; do curl -s http://localhost:5173/health && break; sleep 5; done')).toBe('Waiting for localhost:5173')
    expect(commandName('tail -n0 -f /tmp/p11-8/local.log | grep x')).toBe('Following local.log')
    expect(commandName('sleep 45')).toBe('Waiting 45s')
  })

  it('names work by its program and its log', () => {
    expect(commandName('NODE_ENV=test bunx vitest run > /tmp/psugg/suite10.log 2>&1')).toBe('Running bunx vitest run (suite10.log)')
    expect(commandName('bun run typecheck')).toBe('Running bun run typecheck')
  })

  it('never shows the guard prefix', () => {
    expect(commandName(`${WRAPPED}bun run build`)).toBe('Running bun run build')
  })
})

describe('runLabel', () => {
  it('keeps the words the model wrote', () => {
    expect(runLabel('Run the whole suite, the build and the bundle check on the rebased tree', 'x')).toBe('Run the whole suite, the build and the bundle check on the rebased tree')
  })

  it('drops a note that it runs in the background', () => {
    expect(runLabel('Type check and tests (background)', undefined)).toBe('Type check and tests')
    expect(runLabel('Run flows chunk 2 in background', undefined)).toBe('Run flows chunk 2')
    expect(runLabel('Start the rig from its kept run (tracked background)', undefined)).toBe('Start the rig from its kept run')
  })

  it('names a command the CLI used as the label', () => {
    const command = "until grep -q '^exit' /tmp/s7r4/test.log; do sleep 5; done"
    expect(runLabel(`${WRAPPED}${command}`, undefined)).toBe('Waiting for test.log')
    expect(runLabel(command, command)).toBe('Waiting for test.log')
    expect(runLabel(undefined, 'bun run build')).toBe('Running bun run build')
    expect(runLabel('background task', undefined)).toBe('background task')
  })

  it('knows a command label from a description', () => {
    expect(isCommandLabel('Wait for the gate to finish', 'until grep -q "^EXIT" /tmp/gate.log; do sleep 20; done')).toBe(false)
    expect(isCommandLabel(`${WRAPPED}ls`, undefined)).toBe(true)
  })
})

describe('runPhrase', () => {
  it('turns the first verb', () => {
    expect(runPhrase('Run the commit-tier gate')).toEqual({ lead: 'Running', about: 'the commit-tier gate' })
    expect(runPhrase("Wait for M0's passed line on unify")).toEqual({ lead: 'Waiting', about: "for M0's passed line on unify" })
    expect(runPhrase('Build and check the bundle on the final rebase')).toEqual({ lead: 'Building', about: 'and check the bundle on the final rebase' })
    expect(runPhrase('Serve build 6 on the private port')).toEqual({ lead: 'Serving', about: 'build 6 on the private port' })
  })

  it('turns the verbs a description most often begins with, and leaves a word that is as often a name', () => {
    expect(runPhrase('Compile the phone app')).toEqual({ lead: 'Compiling', about: 'the phone app' })
    expect(runPhrase('Typecheck both projects')).toEqual({ lead: 'Typechecking', about: 'both projects' })
    expect(runPhrase('Commit the fix by path')).toEqual({ lead: 'Committing', about: 'the fix by path' })
    expect(runPhrase('Set up the scratch checkout')).toEqual({ lead: 'Setting', about: 'up the scratch checkout' })
    expect(runPhrase('Grep the log for failures')).toEqual({ lead: 'Searching', about: 'the log for failures' })
    expect(runPhrase('Release gate on HEAD')).toEqual({ lead: 'Running', about: 'release gate on HEAD' })
    expect(runPhrase('Bundle size check')).toEqual({ lead: 'Running', about: 'bundle size check' })
  })

  it('says Running for a start, which goes on running', () => {
    expect(runPhrase('Start the fixture dev server on port 3034')).toEqual({ lead: 'Running', about: 'the fixture dev server on port 3034' })
    expect(runPhrase('Restart the rig bridge')).toEqual({ lead: 'Running', about: 'the rig bridge' })
  })

  it('keeps any other label whole after Running', () => {
    expect(runPhrase('Whole suite then bundle check')).toEqual({ lead: 'Running', about: 'whole suite then bundle check' })
    expect(runPhrase('PR #65 deploy poll (ribbon gate marker)')).toEqual({ lead: 'Running', about: 'PR #65 deploy poll (ribbon gate marker)' })
    expect(runPhrase('Build 6 server')).toEqual({ lead: 'Running', about: 'build 6 server' })
  })

  it('reads a name a command was given as it is', () => {
    expect(runPhrase('Waiting for test.log')).toEqual({ lead: 'Waiting', about: 'for test.log' })
    expect(runPhrase('Running bunx vitest run (suite10.log)')).toEqual({ lead: 'Running', about: 'bunx vitest run (suite10.log)' })
  })
})

describe('isWaiter', () => {
  it('goes by the command, then the label', () => {
    expect(isWaiter({ label: 'Wait for the gate to finish' })).toBe(true)
    expect(isWaiter({ label: 'x', command: 'tail -f /tmp/a.log' })).toBe(true)
    expect(isWaiter({ label: 'Run the commit-tier gate', command: 'bun run gate > /tmp/gate.log' })).toBe(false)
  })
})

describe('isServer', () => {
  it('knows a server by what it does or the port it names, never by the bare word', () => {
    expect(isServer({ label: 'Serve the marked build on :3066' })).toBe(true)
    expect(isServer({ label: "Run the tracker's fixture dev server on port 3137, capped" })).toBe(true)
    expect(isServer({ label: 'x', command: 'cd web && bun run dev' })).toBe(true)
    expect(isServer({ label: 'x', command: 'next dev --port 3047 > /tmp/s.log' })).toBe(true)
    expect(isServer({ label: 'Build the server' })).toBe(false)
    expect(isServer({ label: 'Restart the rig bridge', command: './bridge.sh restart' })).toBe(false)
    expect(isServer({ label: 'Run the whole suite', command: 'bunx vitest run' })).toBe(false)
  })
})

describe('quietSince', () => {
  const seen = (over: Partial<RunSeen>): RunSeen => ({ startedAt: 0, hasFile: true, waiterAlone: false, longestGapMs: 0, ...over })

  it('is not quiet under ten minutes of silence', () => {
    expect(quietSince(seen({ lastGrowthAt: 0 }), QUIET_FLOOR_MS - 1)).toBeNull()
    expect(quietSince(seen({ lastGrowthAt: 0 }), QUIET_FLOOR_MS)).toBe(0)
  })

  it('allows three of its own longest gap', () => {
    const slow = seen({ lastGrowthAt: 20 * MIN, longestGapMs: 6 * MIN })
    expect(quietSince(slow, 20 * MIN + 17 * MIN)).toBeNull()
    expect(quietSince(slow, 20 * MIN + 18 * MIN)).toBe(20 * MIN)
  })

  it('waits thirty minutes on an item that never printed', () => {
    expect(quietSince(seen({}), QUIET_NEVER_MS - 1)).toBeNull()
    expect(quietSince(seen({}), QUIET_NEVER_MS)).toBe(0)
  })

  it('is never quiet for a waiter with no file, or an item with none', () => {
    expect(quietSince(seen({ waiterAlone: true, hasFile: false }), 5 * 60 * MIN)).toBeNull()
    expect(quietSince(seen({ hasFile: false }), 5 * 60 * MIN)).toBeNull()
  })
})

describe('lineFact', () => {
  it('says the count while output is fresh, else when it last printed, and nothing when the host saw none', () => {
    expect(lineFact({ lastOutputAt: 1_000, count: { done: 428, total: 1471 } }, 3_000)).toEqual({ text: '428 of 1471', warn: false })
    expect(lineFact({ lastOutputAt: 1_000 }, 3_000)).toEqual({ text: 'last output just now', warn: false })
    // A command that prints without a stop is refreshed on the wire once a minute: it never reads "1m ago" between.
    expect(lineFact({ lastOutputAt: 0 }, 75_000)).toEqual({ text: 'last output just now', warn: false })
    expect(lineFact({ lastOutputAt: 0, count: { done: 79, total: 94 } }, 6 * MIN)).toEqual({ text: 'last output 6m ago', warn: false })
    expect(lineFact({}, 5 * MIN)).toBeNull()
    expect(lineFact(null, 5 * MIN)).toBeNull()
  })

  it('says in amber that it has gone quiet, and a wait by the file it watches', () => {
    expect(lineFact({ lastOutputAt: 0, quietSince: 0, count: { done: 79, total: 94 } }, 11 * MIN)).toEqual({ text: 'no output for 11m', warn: true })
    expect(lineFact({ quietSince: 0, neverPrinted: true }, 31 * MIN)).toEqual({ text: 'no output in 31m', warn: true })
    expect(lineFact({ watches: 'test.log', lastOutputAt: 0 }, 4 * MIN)).toEqual({ text: 'written 4m ago', warn: false })
    // The count in the file a wait watches is another command's: the wait says only that the file was written.
    expect(lineFact({ watches: 'test.log', lastOutputAt: 1_000, count: { done: 428, total: 1471 } }, 3_000)).toEqual({ text: 'written just now', warn: false })
    expect(lineFact({ watches: 'test.log', lastOutputAt: 0, quietSince: 0 }, 11 * MIN)).toEqual({ text: 'not written for 11m', warn: true })
    // A command that never started says so in its lead, not here.
    expect(lineFact({ notStarted: true }, 5 * MIN)).toBeNull()
  })
})

describe('lifeWords', () => {
  it('says one fact, in whole minutes', () => {
    expect(lifeWords({ lastOutputAt: 100 }, 100 + 2_000)).toBe('Last output just now')
    expect(lifeWords({ lastOutputAt: 0 }, 4 * MIN + 30_000)).toBe('Last output 4m ago')
    expect(lifeWords({ lastOutputAt: 0, quietSince: 0 }, 11 * MIN)).toBe('No output for 11m')
    expect(lifeWords({ quietSince: 0 }, 31 * MIN)).toBe('No output in 31m')
    expect(lifeWords({ notStarted: true }, 0)).toBe('Not started')
    expect(lifeWords({ watches: 'gate.log' }, 0)).toBe('Watches gate.log')
    // A wait prints nothing of its own: its fact is the file it watches, and when that was last written.
    expect(lifeWords({ watches: 'gate.log', lastOutputAt: 100 }, 100 + 2_000)).toBe('gate.log written just now')
    expect(lifeWords({ watches: 'gate.log', lastOutputAt: 0 }, 4 * MIN)).toBe('gate.log written 4m ago')
    expect(lifeWords({ watches: 'test.log', lastOutputAt: 0, quietSince: 0 }, 11 * MIN)).toBe('test.log not written for 11m')
    expect(lifeWords({}, 0)).toBe('No output yet')
    // The host sees no file of its output: nothing true to say.
    expect(lifeWords(undefined, 0)).toBeNull()
  })

  it('gives the status line its quiet fact only when quiet', () => {
    expect(quietWords({ lastOutputAt: 0 }, 5 * MIN)).toBeNull()
    expect(quietWords({ lastOutputAt: 0, quietSince: 0 }, 11 * MIN)).toBe('no output for 11m')
  })

  it('says how an item ended', () => {
    expect(endedWords('finished', 0, 3 * MIN)).toBe('Finished 3m ago')
    expect(endedWords('failed', 0, 20_000)).toBe('Failed just now')
    expect(endedWords('stopped', 0, 65 * MIN)).toBe('Stopped 1h 5m ago')
  })
})

describe('countOf', () => {
  it('reads the count a tool printed last', () => {
    expect(countOf('[78 / 94] Compiling LinePhaseTests.swift\n[79 / 94] TempCodeClientTests-product\n')).toEqual({ done: 79, total: 94 })
    expect(countOf('test 212 of 800 passed')).toEqual({ done: 212, total: 800 })
    expect(countOf('\x1b[32m✓\x1b[0m Generating static pages (57/57) in 2.6s')).toEqual({ done: 57, total: 57 })
  })

  it('reads no date, path, ratio or backwards pair as a count', () => {
    expect(countOf('started 12/07/2026 at 03:40')).toBeNull()
    expect(countOf('wrote src/3/4/index.ts')).toBeNull()
    expect(countOf('ratio 1.5/2')).toBeNull()
    expect(countOf('retry 5/3')).toBeNull()
    expect(countOf('step 1/1')).toBeNull()
    expect(countOf('')).toBeNull()
  })

  it('looks only at the last few lines', () => {
    expect(countOf(`[1/9] a\n${'x\n'.repeat(10)}`)).toBeNull()
  })
})

describe('headItem', () => {
  const item = (id: string, label: string, startedAt: number, over: object = {}) => ({ id, label, startedAt, ...over })

  it('names the oldest item doing work, never a waiter or a follower', () => {
    const items = [item('w', 'Wait for the gate to finish', 1), item('f', 'follow', 2, { command: 'tail -f /tmp/a.log' }), item('g', 'Run the commit-tier gate', 3)]
    expect(headItem(items)?.id).toBe('g')
  })

  it('names a quiet or not-started item first', () => {
    const items = [item('g', 'Run the gate', 1), item('q', 'Run the build', 2, { quietSince: 5 })]
    expect(headItem(items)?.id).toBe('q')
    expect(headItem([item('g', 'Run the gate', 1), item('n', 'Read the reply', 2, { notStarted: true })])?.id).toBe('n')
  })

  it('names the oldest when every item waits, and none with nothing', () => {
    expect(headItem([item('b', 'Wait for B', 2), item('a', 'Wait for A', 1)])?.id).toBe('a')
    expect(headItem([])).toBeNull()
  })
})

describe('landingWords', () => {
  it('leads with Landing and says the stage', () => {
    expect(landingWords({ name: 'review' })).toBe('Landing, in review')
    expect(landingWords({ name: 'queue', ahead: 2 })).toBe('Landing, behind 2 in the queue')
    expect(landingWords({ name: 'queue', ahead: 0 })).toBe('Landing, next in the queue')
    expect(landingWords({ name: 'gate' })).toBe('Landing, running the checks')
    expect(landingWords({ name: 'merge' })).toBe('Landing, merging')
  })
})

describe('leadOf', () => {
  it("splits a busy line at its lead", () => {
    expect(leadOf('Running whole suite then bundle check')).toEqual({ lead: 'Running', about: 'whole suite then bundle check' })
    expect(leadOf('Waiting on Review the payment flow')).toEqual({ lead: 'Waiting on', about: 'Review the payment flow' })
    expect(leadOf('Waiting for test.log')).toEqual({ lead: 'Waiting', about: 'for test.log' })
    expect(leadOf('Landing, behind 2 in the queue')).toEqual({ lead: 'Landing', about: 'behind 2 in the queue' })
    expect(leadOf("Not started: read the run's final reply")).toEqual({ lead: 'Not started:', about: "read the run's final reply" })
    // An older host's line, the two run together.
    expect(leadOf("Not started Read the run's final reply")).toEqual({ lead: 'Not started', about: "Read the run's final reply" })
  })

  it('finds none in a sentence of another kind', () => {
    expect(leadOf('Blocked, A errored')).toEqual({ lead: null, about: 'Blocked, A errored' })
    expect(leadOf('Gate running since 14:02')).toEqual({ lead: null, about: 'Gate running since 14:02' })
    expect(leadOf(null)).toEqual({ lead: null, about: '' })
  })

  it("puts Waiting on before an older host's bare subject, never before a sentence", () => {
    expect(olderWatchLine('3 subagents')).toBe('Waiting on 3 subagents')
    expect(olderWatchLine('Review the perf pass')).toBe('Waiting on Review the perf pass')
    expect(olderWatchLine('Blocked, A errored')).toBe('Blocked, A errored')
    expect(olderWatchLine('Gate running since 14:02')).toBe('Gate running since 14:02')
    expect(olderWatchLine('Waiting for test.log')).toBe('Waiting for test.log')
    expect(olderWatchLine(null)).toBe('Waiting on background work')
  })
})

/**
 * Every reading of a command or a label here runs on the host's main thread, at every look at a thread. On
 * 2026-12-07 the loop test took 40 s on a 56 KB command (cubic): each reading must be linear in what it reads, and
 * read no more than its cap, whatever text a tool hands it.
 */
describe('a long command or label', () => {
  const N = 500_000
  const rep = (s: string): string => s.repeat(Math.ceil(N / s.length)).slice(0, N)
  const texts: Record<string, string> = {
    loops: rep('for x in a; do echo y; done\n'),
    'loops on one line': rep('while true do echo y done '),
    tails: rep('tail '),
    'tails with flags': rep('tail -x '),
    redirects: rep('> '),
    'redirected words': rep('>a'),
    tees: rep('tee '),
    'quotes left open': rep('> "a'),
    'cd lists': rep('cd a; '),
    spaces: ' '.repeat(N),
    'spaces before a note': rep('   ,  i'),
    dots: rep('a.'),
    paths: rep('/a'),
    addresses: rep('http://'),
    'a shell wrapper left open': `bash -c "${rep('x')}'`,
    wrappers: rep('env A=1 '),
    'serve words': rep('run '),
    counts: rep('1 of '),
    'colour codes': rep('\x1b[0;'),
    'a sleep of spaces': `sleep ${rep(' ')}`,
    'status words': rep('Running x ')
  }
  const readings: Record<string, (text: string) => unknown> = {
    commandShape: (t) => commandShape(t),
    commandName: (t) => commandName(t),
    runLabel: (t) => runLabel(t, t),
    'runLabel from its command': (t) => runLabel(undefined, t),
    isCommandLabel: (t) => isCommandLabel(t, t),
    runPhrase: (t) => runPhrase(t),
    isWaiter: (t) => isWaiter({ label: t, command: t }),
    isServer: (t) => isServer({ label: t, command: t }),
    countOf: (t) => countOf(t),
    leadOf: (t) => leadOf(t),
    olderWatchLine: (t) => olderWatchLine(t)
  }
  for (const [reading, read] of Object.entries(readings)) {
    it(`${reading} reads 500 KB of any text in under 50 ms`, () => {
      const slow: string[] = []
      for (const [name, text] of Object.entries(texts)) {
        // The best of three: a busy machine may hold one run, never a cubic pattern.
        let best = Infinity
        for (let i = 0; i < 3 && best >= 50; i++) {
          const t = performance.now()
          read(text)
          best = Math.min(best, performance.now() - t)
        }
        if (best >= 50) slow.push(`${name} ${Math.round(best)} ms`)
      }
      expect(slow).toEqual([])
    })
  }

  it('still reads a loop that sleeps, and a tail that follows, as before', () => {
    expect(commandShape('until grep -q done /tmp/x.log; do sleep 5; done').waiter).toBe(true)
    expect(commandShape('for i in 1 2; do echo $i; done; sleep 1').waiter).toBe(true)
    expect(commandShape('for i in 1 2; do echo $i; done').waiter).toBe(false)
    expect(commandShape('sleep 1; for i in 1 2; do echo; done').waiter).toBe(false)
    expect(commandShape('cat a | tail -n 50 -f run.log').follower).toBe(true)
    expect(commandShape('tail -n 5 run.log; ls -f').follower).toBe(false)
    expect(commandShape('tail tail -F x.log').follower).toBe(true)
    expect(runPhrase('Run the gate (background)')).toEqual(runPhrase('Run the gate'))
    expect(runLabel('Watch the build, in the background  ', 'x')).toBe('Watch the build')
  })
})
