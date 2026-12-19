import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GateQueue, KEEP_MS, Kept, LeftQueue, lineOf, type GateWait } from './gateQueue'

const deferred = <T>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((ok, no) => {
    resolve = ok
    reject = no
  })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('GateQueue', () => {
  it('runs one at a time in order', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const a = deferred<void>()
    const b = deferred<void>()
    const ra = q.run('a', async () => {
      order.push('a:start')
      await a.promise
      order.push('a:end')
      return 'A'
    })
    const rb = q.run('b', async () => {
      order.push('b:start')
      await b.promise
      order.push('b:end')
      return 'B'
    })
    await tick()
    expect(order).toEqual(['a:start'])
    expect(q.labels).toEqual(['a', 'b'])
    a.resolve()
    await tick()
    expect(order).toEqual(['a:start', 'a:end', 'b:start'])
    b.resolve()
    expect(await ra).toBe('A')
    expect(await rb).toBe('B')
    expect(q.busy).toBe(false)
    expect(q.labels).toEqual([])
  })

  it('tells a waiter its position and who is ahead, and again as the line moves', async () => {
    const q = new GateQueue()
    const a = deferred<void>()
    const b = deferred<void>()
    const waits: GateWait[] = []
    const first: GateWait[] = []
    void q.run('a', () => a.promise, (w) => first.push(w))
    void q.run('b', () => b.promise)
    const rc = q.run('c', async () => 'C', (w) => waits.push(w))
    expect(first).toEqual([])
    expect(waits).toEqual([{ position: 2, ahead: ['a', 'b'] }])
    a.resolve()
    await tick()
    expect(waits.at(-1)).toEqual({ position: 1, ahead: ['b'] })
    b.resolve()
    expect(await rc).toBe('C')
  })

  it('a failure answers its caller and the next run still goes', async () => {
    const q = new GateQueue()
    const ra = q.run('a', async () => {
      throw new Error('red')
    })
    const rb = q.run('b', async () => 'B')
    await expect(ra).rejects.toThrow('red')
    expect(await rb).toBe('B')
    expect(q.busy).toBe(false)
  })

  it('names the thread a run waits for, how many are ahead, and tells each move', async () => {
    const q = new GateQueue()
    const moves: string[][] = []
    q.onChange((owners) => moves.push(owners))
    const a = deferred<void>()
    const b = deferred<void>()
    const ra = q.run('land a', () => a.promise, undefined, 'A')
    const rb = q.run('land b', () => b.promise, undefined, 'B')
    const rc = q.run('gate', async () => undefined)
    await Promise.resolve()
    await Promise.resolve()
    expect(q.aheadOf('A')).toBeNull()
    expect(q.aheadOf('B')).toBe(1)
    a.resolve()
    await ra
    await Promise.resolve()
    expect(q.aheadOf('B')).toBeNull()
    b.resolve()
    await rb
    await rc
    // Queued A, queued B, A started, A ended, B started, B ended: each told with the owners on the queue.
    expect(moves.slice(0, 2)).toEqual([['A'], ['B', 'A']])
    expect(moves.filter((owners) => owners.length).at(-1)).toEqual(['B'])
    // A run with no thread of its own (a batch's step) is a move too: told, with whoever is still on the queue.
    expect([...moves[2]].sort()).toEqual(['A', 'B'])
    expect(moves.at(-1)).toEqual([])
  })

  it('a run whose signal aborts while it waits leaves the line at once: those behind move up and its turn runs nothing', async () => {
    const q = new GateQueue()
    const moves: string[][] = []
    q.onChange((owners) => moves.push(owners))
    const a = deferred<void>()
    const ran: string[] = []
    const heard: number[] = []
    const stop = new AbortController()
    const ra = q.run('land a', () => a.promise, undefined, 'A')
    const rb = q.run('land b', async () => void ran.push('b'), undefined, 'B', stop.signal)
    const rc = q.run('land c', async () => void ran.push('c'), (w) => heard.push(w.position), 'C')
    await Promise.resolve()
    await Promise.resolve()
    expect(q.aheadOf('C')).toBe(2)
    // The runs ahead of C, in the order they will go: the one that runs with how long it has, then the waiter.
    expect(q.aheadRuns('C')).toEqual([{ label: 'land a', owner: 'A', running: expect.any(Number) }, { label: 'land b', owner: 'B' }])
    expect(q.aheadRuns('A')).toBeNull()
    // The whole line, as a landing that joined now would find it: the one running, then every waiter.
    expect(q.line('')).toEqual([{ label: 'land a', owner: 'A', running: expect.any(Number) }, { label: 'land b', owner: 'B' }, { label: 'land c', owner: 'C' }])
    stop.abort()
    await expect(rb).rejects.toBeInstanceOf(LeftQueue)
    expect(q.labels).toEqual(['land a', 'land c'])
    expect(q.aheadOf('B')).toBeNull()
    expect(q.aheadOf('C')).toBe(1)
    expect(heard).toEqual([2, 1])
    expect(moves.at(-1)).toEqual(['B', 'A', 'C'])
    a.resolve()
    await ra
    await rc
    expect(ran).toEqual(['c'])
    expect(q.busy).toBe(false)
    // A signal already aborted never joins the line; one that aborts after the run began changes nothing.
    await expect(q.run('land d', async () => void ran.push('d'), undefined, 'D', stop.signal)).rejects.toBeInstanceOf(LeftQueue)
    const late = new AbortController()
    const e = deferred<void>()
    const re = q.run('land e', () => e.promise.then(() => 'E'), undefined, 'E', late.signal)
    await Promise.resolve()
    await Promise.resolve()
    late.abort()
    e.resolve()
    expect(await re).toBe('E')
    expect(ran).toEqual(['c'])
  })

  it('answers for a run by its own key: two runs under one label are two runs, and a run just started says so to whoever is told of it', async () => {
    const q = new GateQueue()
    const a = deferred<void>()
    const b = deferred<void>()
    // Two masters with the same title each queue Tests: one label, two keys.
    const heard: unknown[] = []
    q.onChange(() => heard.push(q.stateOf('n/tests')))
    const ra = q.run('Tests Batch', () => a.promise, undefined, undefined, undefined, 'm/tests')
    const rb = q.run('Tests Batch', () => b.promise, undefined, undefined, undefined, 'n/tests')
    await tick()
    expect(q.stateOf('m/tests')).toMatchObject({ running: expect.any(Number) })
    expect(q.stateOf('n/tests')).toEqual({ ahead: 1 })
    // The label names neither: a run given a key is asked for by it.
    expect(q.stateOf('Tests Batch')).toBeNull()
    a.resolve()
    await ra
    await tick()
    // The second run's start was in place when its start was told: it ran no time yet, and was never "not on the queue".
    const atStart = heard.find((state) => !!state && typeof state === 'object' && 'running' in state) as { running: number }
    expect(atStart.running).toBeLessThan(20)
    b.resolve()
    await rb
    await tick()
    // From the moment it joined to the moment it ended, every move told found it on the queue.
    expect(heard[0]).toBeNull()
    expect(heard.at(-1)).toBeNull()
    expect(heard.slice(1, -1)).not.toContain(null)
  })

  it('tells how long each run took once it ends, its wait in line not counted', async () => {
    const q = new GateQueue()
    const runs: { label: string; owner?: string; ms: number }[] = []
    const off = q.onRun((run) => runs.push(run))
    const a = deferred<void>()
    const ra = q.run('land a', () => a.promise, undefined, 'A')
    const rb = q.run('gate', async () => undefined)
    await tick()
    expect(runs).toEqual([])
    await new Promise((r) => setTimeout(r, 30))
    // While it runs, its owner can be told how long it has run; nobody else is running.
    expect(q.runningFor('A')).toBeGreaterThanOrEqual(25)
    expect(q.runningFor('B')).toBeNull()
    // By label, for a batch's step: the one running and for how long, the one waiting and behind how many.
    expect((q.stateOf('land a') as { running: number }).running).toBeGreaterThanOrEqual(25)
    expect(q.stateOf('gate')).toEqual({ ahead: 1 })
    expect(q.stateOf('nothing')).toBeNull()
    a.resolve()
    await ra
    await rb
    expect(runs.map((r) => [r.label, r.owner])).toEqual([['land a', 'A'], ['gate', undefined]])
    expect(runs[0].ms).toBeGreaterThanOrEqual(25)
    // The second waited the whole of the first and ran in no time.
    expect(runs[1].ms).toBeLessThan(20)
    expect(q.runningFor('A')).toBeNull()
    off()
    // A listener that throws does not take the run's answer with it.
    q.onRun(() => {
      throw new Error('listener')
    })
    expect(await q.run('later', async () => 'ok')).toBe('ok')
    expect(runs).toHaveLength(2)
  })
  it('a kept turn goes to its follower ahead of every waiter, and to nobody else', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const gate = deferred<void>()
    const kept = new Kept()
    const g = q.run('gate', () => gate.promise.then(() => void order.push('gate')), undefined, undefined, undefined, 'm/gate', { what: 'gate', keep: kept })
    const land = q.run('land a', async () => void order.push('land a'), undefined, 'A', undefined, undefined, { what: 'land' })
    await tick()
    expect(q.behind('A')).toBe('gate')
    gate.resolve()
    await g
    await tick()
    // The gate ended and its follower is not queued yet: the line stands still for it.
    expect(order).toEqual(['gate'])
    expect(q.aheadOf('A')).toBe(1)
    const release = q.run('release', async () => void order.push('release'), undefined, undefined, undefined, 'm/release', { what: 'release', follow: kept })
    await Promise.all([release, land])
    expect(order).toEqual(['gate', 'release', 'land a'])
    expect(q.busy).toBe(false)
  })

  it('a follower queued while its gate still runs stands first in the line', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const gate = deferred<void>()
    const kept = new Kept()
    const g = q.run('gate', () => gate.promise, undefined, undefined, undefined, undefined, { what: 'gate', keep: kept })
    const land = q.run('land a', async () => void order.push('land a'), undefined, 'A')
    const release = q.run('release', async () => void order.push('release'), undefined, undefined, undefined, undefined, { what: 'release', follow: kept })
    await tick()
    expect(q.labels).toEqual(['gate', 'release', 'land a'])
    gate.resolve()
    await Promise.all([g, release, land])
    expect(order).toEqual(['release', 'land a'])
  })

  it('a kept turn let go, or one nobody follows for a minute, moves the line on', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const kept = new Kept()
    await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { keep: kept })
    const a = q.run('land a', async () => void order.push('a'))
    await tick()
    expect(order).toEqual([])
    kept.release()
    await a
    expect(order).toEqual(['a'])
    // Let go before its run ends: nothing is held at all.
    const early = new Kept()
    early.release()
    await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { keep: early })
    await q.run('land b', async () => void order.push('b'))
    expect(order).toEqual(['a', 'b'])
    // A follower that never comes (its caller broke): the line waits KEEP_MS, no longer.
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const lost = new Kept()
      await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { keep: lost })
      const c = q.run('land c', async () => void order.push('c'))
      await vi.advanceTimersByTimeAsync(KEEP_MS - 1)
      expect(order).toEqual(['a', 'b'])
      await vi.advanceTimersByTimeAsync(2)
      await c
      expect(order).toEqual(['a', 'b', 'c'])
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })
  it('a listener that throws stops nothing: the run answers its caller and the next run goes', async () => {
    const q = new GateQueue()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      q.onChange(() => {
        throw new Error('a listener broke')
      })
      const ran: string[] = []
      const a = q.run('a', async () => void ran.push('a'))
      const b = q.run('b', async () => void ran.push('b'), () => {
        throw new Error('a wait listener broke')
      })
      await Promise.all([a, b])
      expect(ran).toEqual(['a', 'b'])
      expect(q.busy).toBe(false)
    } finally {
      warn.mockRestore()
    }
  })

  it('a kept turn whose follower is not queued yet still counts as a run ahead, and says a release is coming', async () => {
    const q = new GateQueue()
    const kept = new Kept()
    await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { what: 'gate', keep: kept })
    const land = q.run('land a', async () => undefined, undefined, 'A', undefined, undefined, { what: 'land' })
    await tick()
    expect(q.aheadOf('A')).toBe(1)
    expect(q.behind('A')).toBe('release')
    expect(q.busy).toBe(true)
    kept.release()
    await land
    expect(q.busy).toBe(false)
  })
})

describe('GateQueue: a line per repo', () => {
  it("two repos' landings run side by side; each repo's still go one at a time, in order", async () => {
    const q = new GateQueue()
    const order: string[] = []
    const ends = new Map<string, ReturnType<typeof deferred<void>>>()
    const land = (name: string, line: string) => {
      const end = deferred<void>()
      ends.set(name, end)
      return q.run(name, async () => {
        order.push(`${name}:start`)
        await end.promise
        order.push(`${name}:end`)
      }, undefined, name, undefined, undefined, { what: 'land', line })
    }
    const runs = [land('docket-1', '/srv/docket/.git'), land('sky-1', '/srv/sky/.git'), land('docket-2', '/srv/docket/.git'), land('sky-2', '/srv/sky/.git')]
    await tick()
    // One run of each repo at once: Sky's landing does not wait behind Docket's.
    expect(order).toEqual(['docket-1:start', 'sky-1:start'])
    // Each waiter is told of its own repo's line alone.
    expect(q.aheadOf('docket-2')).toBe(1)
    expect(q.aheadRuns('docket-2')?.map((r) => r.label)).toEqual(['docket-1'])
    expect(q.aheadRuns('sky-2')?.map((r) => r.label)).toEqual(['sky-1'])
    expect(q.behind('sky-2')).toBe('land')
    expect(q.line('/srv/sky/.git').map((r) => r.label)).toEqual(['sky-1', 'sky-2'])
    expect(q.line('/srv/lifeos/.git')).toEqual([])
    ends.get('sky-1')!.resolve()
    await tick()
    expect(order).toEqual(['docket-1:start', 'sky-1:start', 'sky-1:end', 'sky-2:start'])
    // Within Docket the order holds: its second landing waits until its first has ended.
    expect(q.aheadOf('docket-2')).toBe(1)
    ends.get('docket-1')!.resolve()
    await tick()
    expect(order.slice(-2)).toEqual(['docket-1:end', 'docket-2:start'])
    ends.get('docket-2')!.resolve()
    ends.get('sky-2')!.resolve()
    await Promise.all(runs)
    expect(q.busy).toBe(false)
  })

  it("a waiter's position counts its own repo's runs only", async () => {
    const q = new GateQueue()
    const hold = deferred<void>()
    const waits: GateWait[] = []
    const running = [q.run('sky gate', () => hold.promise, undefined, undefined, undefined, undefined, { line: 'sky' }), q.run('lifeos land', () => hold.promise, undefined, 'l', undefined, undefined, { line: 'lifeos' })]
    const first = q.run('land a', () => hold.promise, undefined, 'a', undefined, undefined, { line: 'docket' })
    const second = q.run('land b', () => hold.promise, (w) => waits.push(w), 'b', undefined, undefined, { line: 'docket' })
    await tick()
    expect(waits.at(-1)).toEqual({ position: 1, ahead: ['land a'] })
    expect(q.stateOf('land b')).toEqual({ ahead: 1 })
    expect(q.runningFor('l')).not.toBeNull()
    hold.resolve()
    await Promise.all([...running, first, second])
  })

  it("a batch's gate keeps its turn in its own repo's line; another repo's landing goes on meanwhile", async () => {
    const q = new GateQueue()
    const order: string[] = []
    const kept = new Kept()
    const gate = q.run('gate', async () => void order.push('gate'), undefined, undefined, undefined, undefined, { what: 'gate', keep: kept, line: 'docket' })
    await tick()
    const docketLanding = q.run('land d', async () => void order.push('land d'), undefined, 'd', undefined, undefined, { what: 'land', line: 'docket' })
    const skyLanding = q.run('land s', async () => void order.push('land s'), undefined, 's', undefined, undefined, { what: 'land', line: 'sky' })
    await skyLanding
    await gate
    await tick()
    // Docket's line stands still for its release; Sky's landing did not wait for it.
    expect(order).toEqual(['gate', 'land s'])
    expect(q.behind('d')).toBe('release')
    await q.run('release', async () => void order.push('release'), undefined, undefined, undefined, undefined, { what: 'release', follow: kept, line: 'docket' })
    await docketLanding
    expect(order).toEqual(['gate', 'land s', 'release', 'land d'])
  })

  it('two worktrees of one repo share its line; two repos never do', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tc-gate-lines-'))
    try {
      const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' })
      for (const repo of ['a', 'b']) {
        git(root, 'init', '-q', repo)
        git(join(root, repo), '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one')
      }
      git(join(root, 'a'), 'worktree', 'add', '-q', join(root, 'a-wt'))
      const a = await lineOf(join(root, 'a'))
      expect(a).toBe(realpathSync(join(root, 'a', '.git')))
      expect(await lineOf(join(root, 'a-wt'))).toBe(a)
      expect(await lineOf(join(root, 'b'))).not.toBe(a)
      // A folder deeper in the repo, and a worktree of a bare repo, name the repo's git dir too.
      expect(await lineOf(join(root, 'a-wt'))).toBe(a)
      git(root, 'clone', '-q', '--bare', join(root, 'b'), join(root, 'c.git'))
      execFileSync('git', ['--git-dir', join(root, 'c.git'), 'worktree', 'add', '-q', join(root, 'c-wt')], { stdio: 'ignore' })
      expect(await lineOf(join(root, 'c-wt'))).toBe(realpathSync(join(root, 'c.git')))
      // A separate git dir whose name ends in a space: the checkout and its worktree still share one line.
      git(root, 'init', '-q', '--separate-git-dir', join(root, 'store '), join(root, 'd'))
      git(join(root, 'd'), '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one')
      git(join(root, 'd'), 'worktree', 'add', '-q', join(root, 'd-wt'))
      expect(await lineOf(join(root, 'd'))).toBe(realpathSync(join(root, 'store ')))
      expect(await lineOf(join(root, 'd-wt'))).toBe(await lineOf(join(root, 'd')))
      // A `.git` that is a link to a worktree's own git dir: the shared repo's line, as git says.
      git(root, 'init', '-q', join(root, 'e'))
      git(join(root, 'e'), '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one')
      git(join(root, 'e'), 'worktree', 'add', '-q', join(root, 'e-wt'))
      mkdirSync(join(root, 'e-link'))
      symlinkSync(join(root, 'e', '.git', 'worktrees', 'e-wt'), join(root, 'e-link', '.git'))
      expect(await lineOf(join(root, 'e-link'))).toBe(realpathSync(join(root, 'e', '.git')))
      // An empty `.git` folder below a repo is not a repo: git finds the one above, and so does the line.
      mkdirSync(join(root, 'a', 'sub', '.git'), { recursive: true })
      expect(await lineOf(join(root, 'a', 'sub'))).toBe(a)
      // Nor is one with only a HEAD: git asks for objects and refs too.
      mkdirSync(join(root, 'a', 'sub2', '.git'), { recursive: true })
      writeFileSync(join(root, 'a', 'sub2', '.git', 'HEAD'), 'ref: refs/heads/master\n')
      expect(await lineOf(join(root, 'a', 'sub2'))).toBe(a)
      // Each layout as git itself resolves it.
      const gits = (cwd: string) => realpathSync(execFileSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).replace(/\n$/, ''))
      for (const cwd of ['a', 'a-wt', join('a', 'sub'), join('a', 'sub2'), 'c-wt', 'd', 'd-wt', 'e-link']) expect(await lineOf(join(root, cwd)), cwd).toBe(gits(join(root, cwd)))
      // The answer is git's own.
      expect(await lineOf(join(root, 'a-wt'))).toBe(realpathSync(execFileSync('git', ['-C', join(root, 'a-wt'), 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim()))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('GateQueue: a place in line across a restart', () => {
  const memoryStore = () => {
    const settings = new Map<string, string>()
    return {
      settings,
      getSetting: (k: string) => settings.get(k) ?? null,
      setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)),
      settingsWithPrefix: (p: string) => new Map([...settings].filter(([k]) => k.startsWith(p)))
    }
  }

  it('a landing that waited when the host stopped goes ahead of one that joined after the restart', async () => {
    const store = memoryStore()
    const before = new GateQueue()
    before.keepIn(store)
    const hold = deferred<void>()
    void before.run('land a', () => hold.promise, undefined, 'a', undefined, undefined, { line: 'docket' })
    void before.run('land b', () => hold.promise, undefined, 'b', undefined, undefined, { line: 'docket' })
    await tick()
    // a runs, b waits: only b's place is written.
    expect([...store.settings.keys()]).toEqual(['gate:waiting:b'])
    before.freeze()
    // The host stops; a new process reads the place back.
    const after = new GateQueue()
    after.keepIn(store)
    const order: string[] = []
    const first = after.run('land x', async () => void order.push('x'), undefined, 'x', undefined, undefined, { line: 'docket' })
    await tick()
    // x joined after the restart: it waits while b's older place may still come back.
    expect(order).toEqual([])
    const newcomer = after.run('land c', async () => void order.push('c'), undefined, 'c', undefined, undefined, { line: 'docket' })
    // b comes back (its landing rebuilt at boot): it takes its old place, ahead of both.
    const back = after.run('land b', async () => void order.push('b'), undefined, 'b', undefined, undefined, { line: 'docket' })
    await Promise.all([first, newcomer, back])
    expect(order).toEqual(['b', 'x', 'c'])
    // A run that started drops its place.
    expect(store.settings.has('gate:waiting:b')).toBe(false)
  })

  it("a place is its own repo's: in another line it counts for nothing", async () => {
    const store = memoryStore()
    store.setSetting('gate:waiting:b', JSON.stringify({ line: 'sky', seq: 1 }))
    const q = new GateQueue()
    q.keepIn(store)
    const hold = deferred<void>()
    void q.run('land x', () => hold.promise, undefined, 'x', undefined, undefined, { line: 'docket' })
    void q.run('land c', () => hold.promise, undefined, 'c', undefined, undefined, { line: 'docket' })
    void q.run('land b', () => hold.promise, undefined, 'b', undefined, undefined, { line: 'docket' })
    await tick()
    expect(q.aheadRuns('b')?.map((r) => r.label)).toEqual(['land x', 'land c'])
    hold.resolve()
  })

  it('a newcomer waits behind a place that may still come back, until the boot settles; then the place is forgotten', async () => {
    vi.useFakeTimers()
    try {
      const store = memoryStore()
      store.setSetting('gate:waiting:gone', JSON.stringify({ line: 'docket', seq: 1 }))
      store.setSetting('gate:waiting:junk', 'not json')
      const q = new GateQueue()
      q.keepIn(store, 10_000)
      expect(store.settings.has('gate:waiting:junk')).toBe(false)
      let ran = false
      const late = q.run('land c', async () => void (ran = true), undefined, 'c', undefined, undefined, { line: 'docket' })
      // Another repo's line is not held by it.
      let other = false
      await q.run('land s', async () => void (other = true), undefined, 's', undefined, undefined, { line: 'sky' })
      expect(other).toBe(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(ran).toBe(false)
      // Held behind the place, c's own place is kept: a second restart now still finds it.
      expect(store.settings.has('gate:waiting:c')).toBe(true)
      // The boot has brought back what it brings back: a grace for setup, then the place is forgotten and c goes.
      q.settle(500)
      await vi.advanceTimersByTimeAsync(500)
      await late
      expect(ran).toBe(true)
      expect(store.settings.has('gate:waiting:gone')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('with no settle, the places are forgotten at the limit all the same', async () => {
    vi.useFakeTimers()
    try {
      const store = memoryStore()
      store.setSetting('gate:waiting:gone', JSON.stringify({ line: 'docket', seq: 1 }))
      const q = new GateQueue()
      q.keepIn(store, 1000)
      let ran = false
      const late = q.run('land c', async () => void (ran = true), undefined, 'c', undefined, undefined, { line: 'docket' })
      await vi.advanceTimersByTimeAsync(1000)
      await late
      expect(ran).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a batch's step keeps its place by its key, and a kept turn's follower still goes first", async () => {
    const store = memoryStore()
    store.setSetting('gate:waiting:m/gate', JSON.stringify({ line: 'docket', seq: 1 }))
    const q = new GateQueue()
    q.keepIn(store)
    const order: string[] = []
    const kept = new Kept()
    // Joined since the boot: held behind the step's older place.
    const other = q.run('a gate', async () => void order.push('other gate'), undefined, undefined, undefined, 'n/gate', { what: 'gate', keep: kept, line: 'docket' })
    const newcomer = q.run('land c', async () => void order.push('c'), undefined, 'c', undefined, undefined, { line: 'docket' })
    await tick()
    expect(order).toEqual([])
    // The batch's step comes back: it goes first, then the line as it was, the other gate's release right after it.
    const step = q.run('gate', async () => void order.push('kept gate'), undefined, undefined, undefined, 'm/gate', { what: 'gate', line: 'docket' })
    const release = q.run('release', async () => void order.push('release'), undefined, undefined, undefined, 'n/release', { what: 'release', follow: kept, line: 'docket' })
    await Promise.all([other, newcomer, step, release])
    expect(order).toEqual(['kept gate', 'other gate', 'release', 'c'])
  })

  it('a host closing leaves the places as they were', async () => {
    const store = memoryStore()
    const q = new GateQueue()
    q.keepIn(store)
    const hold = deferred<void>()
    const stop = new AbortController()
    void q.run('land a', () => hold.promise, undefined, 'a', undefined, undefined, { line: 'docket' })
    const waiting = q.run('land b', () => hold.promise, undefined, 'b', stop.signal, undefined, { line: 'docket' }).catch((e: unknown) => e)
    await tick()
    q.freeze()
    stop.abort()
    expect(await waiting).toBeInstanceOf(LeftQueue)
    expect(store.settings.has('gate:waiting:b')).toBe(true)
    hold.resolve()
  })
})

describe("GateQueue: the line's holder takes the landings behind it into its turn", () => {
  const memoryStore = () => {
    const settings = new Map<string, string>()
    return {
      settings,
      getSetting: (k: string) => settings.get(k) ?? null,
      setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)),
      settingsWithPrefix: (p: string) => new Map([...settings].filter(([k]) => k.startsWith(p)))
    }
  }
  /** A line `docket` with `a` running and the rest waiting, each run recording when it starts. */
  const lined = async (q: GateQueue, owners: string[], signals: Record<string, AbortSignal> = {}) => {
    const hold = deferred<string>()
    const started: string[] = []
    const waits = new Map<string, GateWait>()
    const runs = new Map<string, Promise<unknown>>()
    runs.set('a', q.run('land a', () => (started.push('a'), hold.promise), undefined, 'a', undefined, undefined, { what: 'land', line: 'docket' }))
    for (const owner of owners) {
      runs.set(owner, q.run(`land ${owner}`, async () => (started.push(owner), `${owner} ran`), (w) => waits.set(owner, w), owner, signals[owner], undefined, { what: 'land', line: 'docket' }))
    }
    await tick()
    return { hold, started, waits, runs }
  }

  it('a run taken waits no more and never runs: it ends with the answer the holder gives it, and those behind move up', async () => {
    const q = new GateQueue()
    const ended: { owner?: string; label: string }[] = []
    q.onRun((run) => ended.push({ owner: run.owner, label: run.label }))
    const { hold, started, waits, runs } = await lined(q, ['b', 'c', 'd'])
    expect(q.aheadOf('d')).toBe(3)
    const [b, c] = q.take('docket', 'a', ['b', 'c'])
    expect([b.owner, c.owner]).toEqual(['b', 'c'])
    // In the holder's turn: not waiting, and its check has been running since it was taken.
    expect(q.aheadOf('b')).toBeNull()
    expect(q.runningFor('b')).not.toBeNull()
    expect(q.labels).toEqual(['land a', 'land b', 'land c', 'land d'])
    // The one left behind stands right behind the turn, and hears it.
    expect(q.aheadOf('d')).toBe(1)
    expect(waits.get('d')).toEqual({ position: 1, ahead: ['land a'] })
    expect(q.line('docket').map((r) => r.owner)).toEqual(['a', 'd'])
    b.done('landed with a')
    c.done('landed with a too')
    expect(await runs.get('b')).toBe('landed with a')
    expect(await runs.get('c')).toBe('landed with a too')
    expect(q.runningFor('b')).toBeNull()
    expect(ended.map((e) => e.owner)).toEqual(['b', 'c'])
    hold.resolve('a ran')
    expect(await runs.get('a')).toBe('a ran')
    expect(await runs.get('d')).toBe('d ran')
    // Neither rider's own run ever started.
    expect(started).toEqual(['a', 'd'])
    expect(q.busy).toBe(false)
  })

  it('a run put back takes the place it had, ahead of one that joined after it, and runs at its own turn', async () => {
    const q = new GateQueue()
    const { hold, started, runs } = await lined(q, ['b', 'c', 'd'])
    // c is passed over (it cannot share): b and d ride.
    const [b, d] = q.take('docket', 'a', ['b', 'd'])
    expect(q.line('docket').map((r) => r.owner)).toEqual(['a', 'c'])
    d.back()
    b.back()
    // By when each joined: b, c, d, whatever order they came back in.
    expect(q.line('docket').map((r) => r.owner)).toEqual(['a', 'b', 'c', 'd'])
    expect(q.aheadOf('d')).toBe(3)
    // Put back, an answer for it is no answer: its own turn gives one.
    b.done('too late')
    hold.resolve('a ran')
    expect(await runs.get('b')).toBe('b ran')
    expect(await runs.get('d')).toBe('d ran')
    expect(started).toEqual(['a', 'b', 'c', 'd'])
  })

  it('a turn that ends with a run still taken loses none: it goes back to waiting and runs', async () => {
    const q = new GateQueue()
    const { hold, started, runs } = await lined(q, ['b', 'c'])
    q.take('docket', 'a', ['b', 'c'])
    hold.resolve('a ran')
    expect(await runs.get('b')).toBe('b ran')
    expect(await runs.get('c')).toBe('c ran')
    expect(started).toEqual(['a', 'b', 'c'])
  })

  it('a run whose signal aborted while it was taken leaves when it is put back, and one put back can still leave the line', async () => {
    const q = new GateQueue()
    const [stopB, stopC] = [new AbortController(), new AbortController()]
    const { hold, started, runs } = await lined(q, ['b', 'c'], { b: stopB.signal, c: stopC.signal })
    const settled = { b: runs.get('b')!.catch((e: unknown) => e), c: runs.get('c')!.catch((e: unknown) => e) }
    const [b, c] = q.take('docket', 'a', ['b', 'c'])
    stopB.abort()
    // Taken, the signal is the holder's to read: nothing leaves by itself.
    expect(q.labels).toEqual(['land a', 'land b', 'land c'])
    b.back()
    expect(await settled.b).toBeInstanceOf(LeftQueue)
    c.back()
    expect(q.aheadOf('c')).toBe(1)
    stopC.abort()
    expect(await settled.c).toBeInstanceOf(LeftQueue)
    expect(q.labels).toEqual(['land a'])
    hold.resolve('a ran')
    await runs.get('a')
    expect(started).toEqual(['a'])
  })

  it("only the run that holds the line takes, only plain waiters are taken, and another repo's line is not reached", async () => {
    const q = new GateQueue()
    const { hold, runs } = await lined(q, ['b'])
    const kept = new Kept()
    const gate = q.run('gate Batch', async () => 'gate ran', undefined, 'g', undefined, undefined, { what: 'gate', keep: kept, line: 'docket' })
    const release = q.run('release Batch', async () => 'release ran', undefined, 'r', undefined, undefined, { what: 'release', follow: kept, line: 'docket' })
    const other = q.run('land z', async () => 'z ran', undefined, 'z', undefined, undefined, { line: 'sky' })
    await tick()
    expect(q.take('docket', 'b', ['a'])).toEqual([])
    expect(q.take('sky', 'a', ['b'])).toEqual([])
    expect(q.take('docket', 'a', ['g', 'r', 'z', 'nobody']).map((r) => r.owner)).toEqual([])
    expect(q.take('docket', 'a', ['b']).map((r) => r.owner)).toEqual(['b'])
    hold.resolve('a ran')
    expect(await runs.get('b')).toBe('b ran')
    expect(await gate).toBe('gate ran')
    expect(await release).toBe('release ran')
    expect(await other).toBe('z ran')
  })

  it("a taken run's place across a restart is kept until it is done: a host that stops mid-way finds it in line again", async () => {
    const store = memoryStore()
    const q = new GateQueue()
    q.keepIn(store)
    const { hold, runs } = await lined(q, ['b', 'c'])
    expect([...store.settings.keys()].sort()).toEqual(['gate:waiting:b', 'gate:waiting:c'])
    const [b, c] = q.take('docket', 'a', ['b', 'c'])
    expect([...store.settings.keys()].sort()).toEqual(['gate:waiting:b', 'gate:waiting:c'])
    b.done('landed')
    expect([...store.settings.keys()]).toEqual(['gate:waiting:c'])
    c.back()
    expect([...store.settings.keys()]).toEqual(['gate:waiting:c'])
    expect(await runs.get('b')).toBe('landed')
    hold.resolve('a ran')
    expect(await runs.get('c')).toBe('c ran')
    expect([...store.settings.keys()]).toEqual([])
  })
})
