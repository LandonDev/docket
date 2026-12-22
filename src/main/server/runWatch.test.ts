import { describe, expect, it } from 'vitest'
import { RunLifeSchema } from '@shared/events'
import { COUNT_REFRESH_MS, LAST_OUTPUT_REFRESH_MS, PLACES_HOLD_MS, RunWatch, readableFor, readableLog, resolveLogPath, type RunWatchDeps, type WatchedItem } from './runWatch'

const MIN = 60_000

/** A watch over fake files and a clock the test moves. */
function rig(items: WatchedItem[], over: Partial<RunWatchDeps> = {}) {
  const files = new Map<string, { size: number; mtimeMs: number; text?: string }>()
  const changes: string[][] = []
  const clock = { now: 0 }
  const watch = new RunWatch({
    items: () => items,
    ownFile: (item) => `/tmp/claude/tasks/${item.id}.output`,
    cwdOf: () => '/repo',
    dirOf: () => '/repo',
    started: () => undefined,
    stat: async (path) => files.get(path) ?? null,
    tail: async (path) => files.get(path)?.text ?? '',
    onChange: (ids) => changes.push(ids),
    now: () => clock.now,
    tempRoots: ['/tmp'],
    ...over
  })
  const write = (path: string, text = 'x'): void => {
    const prev = files.get(path)
    files.set(path, { size: (prev?.size ?? 0) + text.length, mtimeMs: clock.now, text })
  }
  const at = async (now: number): Promise<void> => {
    clock.now = now
    await watch.tick()
  }
  return { watch, files, changes, clock, write, at }
}

const shell = (over: Partial<WatchedItem> = {}): WatchedItem => ({ sessionId: 's', id: 't1', label: 'Run the suite', kind: 'shell', startedAt: 0, ...over })
const OWN = '/tmp/claude/tasks/t1.output'

describe('RunWatch', () => {
  it('says an item it can see has not printed yet, and its first output at once', async () => {
    const item = shell()
    const r = rig([item])
    await r.at(5_000)
    expect(r.changes).toEqual([['s']])
    expect(r.watch.lifeOf(item)).toEqual({})
    r.clock.now = 8_000
    r.write(OWN)
    await r.at(10_000)
    expect(r.changes).toEqual([['s'], ['s']])
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 8_000, lastFrom: 'Output' })
  })

  it('pushes a command that prints all the time once a minute, never once a line', async () => {
    const item = shell()
    const r = rig([item])
    for (let t = 5_000; t <= 5_000 + 2 * LAST_OUTPUT_REFRESH_MS; t += 5_000) {
      r.clock.now = t - 1_000
      r.write(OWN)
      await r.at(t)
    }
    // The first output, then one refresh a minute.
    expect(r.changes.length).toBe(3)
  })

  it('calls an item quiet after ten minutes of silence, and working again when it prints', async () => {
    const item = shell()
    const r = rig([item])
    r.clock.now = 1_000
    r.write(OWN)
    await r.at(5_000)
    await r.at(1_000 + 10 * MIN - 1)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
    await r.at(1_000 + 10 * MIN)
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 1_000, lastFrom: 'Output', quietSince: 1_000 })
    r.clock.now = 12 * MIN
    r.write(OWN)
    await r.at(12 * MIN + 5_000)
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 12 * MIN, lastFrom: 'Output' })
  })

  it('reads the log a command sends its output to, by name, and counts its growth as life', async () => {
    const item = shell({ command: 'bunx vitest run > /tmp/psugg/suite10.log 2>&1' })
    const r = rig([item])
    expect(r.watch.sourcesOf(item)).toEqual([{ name: 'suite10.log', path: '/tmp/psugg/suite10.log' }])
    r.clock.now = 2_000
    r.write('/tmp/psugg/suite10.log')
    await r.at(5_000)
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 2_000, lastFrom: 'suite10.log' })
  })

  it('says which source its last output is of: the newer of a log and its own output, 70 s apart, is Output', async () => {
    const item = shell({ label: 'Build', command: 'bun run build >> /tmp/b/build.log' })
    const r = rig([item])
    r.clock.now = 10_000
    r.write('/tmp/b/build.log', 'bundling\n')
    await r.at(12_000)
    expect(r.watch.lifeOf(item)).toMatchObject({ lastOutputAt: 10_000, lastFrom: 'build.log' })
    // A warning on stderr, the harness's Output, 70 s later.
    r.clock.now = 80_000
    r.write(OWN, 'warning: large chunk\n')
    await r.at(82_000)
    expect(r.watch.lifeOf(item)).toMatchObject({ lastOutputAt: 80_000, lastFrom: 'Output' })
    expect(r.watch.sourcesOf(item).map((src) => src.name)).toEqual(['build.log'])
  })

  it("judges a wait loop by the file it watches, never by its own output", async () => {
    const item = shell({ label: 'Waiting for test.log', command: "until grep -q '^exit' /tmp/s7r4/test.log; do sleep 5; done" })
    const r = rig([item])
    r.clock.now = 1_000
    r.write(OWN)
    await r.at(5_000)
    expect(r.watch.lifeOf(item)).toEqual({ watches: 'test.log' })
    r.clock.now = 5 * MIN
    r.write('/tmp/s7r4/test.log', '[79 / 94] TempCodeClientTests-product\n')
    await r.at(5 * MIN + 5_000)
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 5 * MIN, lastFrom: 'test.log', count: { done: 79, total: 94 }, watches: 'test.log' })
    await r.at(16 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBe(5 * MIN)
  })

  it('says when the file a wait joins was last written, though that was before the wait began, and holds Quiet its usual delay', async () => {
    // A check writes its first lines at 9:00 (0) and goes silent; the wait on it starts at 9:08.
    const item = shell({ label: 'Waiting for check.log', command: 'until /usr/bin/grep -q "^exit:" /tmp/check.log 2>/dev/null; do sleep 10; done', startedAt: 8 * MIN })
    const empty = shell({ id: 't2', label: 'Waiting for ready', command: 'until test -s /tmp/ready; do sleep 10; done', startedAt: 8 * MIN })
    const r = rig([item, empty])
    r.write('/tmp/check.log', 'checking 3 projects\n')
    r.files.set('/tmp/ready', { size: 0, mtimeMs: MIN })
    await r.at(8 * MIN + 5_000)
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 0, lastFrom: 'check.log', watches: 'check.log' })
    expect(r.watch.lifeOf(empty)).toEqual({ lastOutputAt: MIN, lastFrom: 'ready', watches: 'ready' })
    // Quiet waits its delay from the wait's own start, then says the file's real age.
    await r.at(17 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
    await r.at(38 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBe(0)
  })

  it('never calls a wait loop with no file quiet, nor a monitor, nor a server', async () => {
    const loop = shell({ id: 'a', label: 'Wait for the sessions build', command: 'until git fetch -q origin; do sleep 120; done' })
    const monitor = shell({ id: 'b', kind: 'monitor', label: 'count monitor' })
    const server = shell({ id: 'c', label: 'Serve the marked build on :3066', command: 'bun run preview' })
    const r = rig([loop, monitor, server])
    r.clock.now = 1_000
    r.write('/tmp/claude/tasks/c.output')
    r.write('/tmp/claude/tasks/b.output')
    await r.at(5_000)
    await r.at(3 * 60 * MIN)
    for (const item of [loop, monitor, server]) expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
  })

  it('never calls a command quiet for its own empty output when its output goes where the host cannot read', async () => {
    // Each prints steadily into a log the host cannot read or name; its own output stays empty for the whole run.
    for (const command of [
      'bun run gate > "$LOG" 2>&1',
      'bun run gate > ~/gate.log 2>&1',
      'bun run build > /dev/null 2>&1',
      'cd $W && bun run build > build.log 2>&1',
      'bun run gate > /srv/elsewhere/.temp-code/gate.log 2>&1'
    ]) {
      const item = shell({ id: command, command })
      const r = rig([item], { ownFile: () => OWN })
      r.clock.now = 0
      r.files.set(OWN, { size: 0, mtimeMs: 0 })
      await r.at(5_000)
      await r.at(45 * MIN)
      expect(r.watch.lifeOf(item), command).toBeUndefined()
    }
  })

  it('names no log for a line it does not read whole, and never calls it quiet when that line sends output away', async () => {
    // A directory change: the host cannot say which build.log the redirect means, so it shows Output and, since
    // the output goes somewhere it did not read, it never judges the run quiet.
    const item = shell({ command: 'cd .claude/worktrees/x && bun run build > build.log 2>&1' })
    const r = rig([item])
    expect(r.watch.sourcesOf(item)).toEqual([])
    r.files.set(OWN, { size: 0, mtimeMs: 0 })
    await r.at(5_000)
    await r.at(45 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
  })

  it('never calls a build quiet whose stderr goes to a path the host cannot name, though its stdout file is readable and empty', async () => {
    const item = shell({ command: 'cargo build > out/build.out 2> "$CARGO_LOG"' })
    const r = rig([item], { stat: async (path) => (path === '/repo/out/build.out' || path === OWN ? { size: 0, mtimeMs: 0 } : null) })
    await r.at(5_000)
    await r.at(45 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
  })

  it('never calls a command quiet for a log it may not look at: a refused log is not a silent one', async () => {
    const item = shell({ command: 'bun run build > out/build.log 2>&1' })
    // The log is there and the guarded open refuses it (a link out of the checkout); its own output stays empty.
    const r = rig([item], { stat: async (path) => (path === '/repo/out/build.log' ? 'unseen' : path === OWN ? { size: 0, mtimeMs: 0 } : null) })
    await r.at(5_000)
    await r.at(45 * MIN)
    expect(r.watch.lifeOf(item)).toBeUndefined()
  })

  it('never calls a command quiet while one of its known output streams is hidden, though an empty stream beside it is readable', async () => {
    const item = shell({ command: 'bun run build > out/build.log 2> out/err.log' })
    // stdout goes to a log the guarded open refuses; stderr to a readable file that stays empty, as stderr does.
    const r = rig([item], {
      stat: async (path) => (path === '/repo/out/build.log' ? 'unseen' : path === '/repo/out/err.log' || path === OWN ? { size: 0, mtimeMs: 0 } : null)
    })
    await r.at(5_000)
    await r.at(45 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
  })

  it('never calls a command quiet whose stdout goes to a path the host cannot name, though its readable stderr file stays empty', async () => {
    const item = shell({ command: 'bun run build > "$BUILD_LOG" 2> out/build.err' })
    const r = rig([item], { stat: async (path) => (path === '/repo/out/build.err' || path === OWN ? { size: 0, mtimeMs: 0 } : null) })
    await r.at(5_000)
    await r.at(45 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
  })

  it('never calls a wait on two logs quiet from the one gone still: it names neither and shows its Output', async () => {
    const item = shell({ label: 'Wait for both builds', command: 'until grep -q READY linux.log mac.log; do sleep 5; done' })
    const r = rig([item], { stat: async (path) => (path === '/repo/linux.log' ? { size: 10, mtimeMs: 0 } : null) })
    expect(r.watch.sourcesOf(item)).toEqual([])
    await r.at(5_000)
    await r.at(45 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
  })

  it('never calls a wait quiet for a marker file it has never seen: it is old until the file appears', async () => {
    const item = shell({ label: 'Wait for the build', command: 'until [ -f /tmp/build.done ]; do sleep 30; done' })
    const r = rig([item])
    await r.at(5_000)
    await r.at(45 * MIN)
    expect(r.watch.lifeOf(item)).toEqual({ watches: 'build.done' })
    // Once it is there, the wait is judged by it as by any watched file.
    r.clock.now = 46 * MIN
    r.write('/tmp/build.done')
    await r.at(46 * MIN + 5_000)
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 46 * MIN, lastFrom: 'build.done', watches: 'build.done' })
  })

  it('asks the host whether a silent item serves before calling it quiet', async () => {
    const item = shell({ label: 'Tracker fixtures on 3137', callId: 'c9' })
    const r = rig([item], { serves: (i) => i.callId === 'c9', ownFile: () => OWN })
    r.clock.now = 1_000
    r.write(OWN)
    await r.at(5_000)
    await r.at(40 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBeUndefined()
  })

  it("says a command of the open turn has not started when the harness names no task for it in a minute", async () => {
    const item = shell({ id: 'call:c1', callId: 'c1', foreground: true })
    const r = rig([item], { started: () => false, ownFile: () => null })
    await r.at(59_000)
    expect(r.watch.lifeOf(item)).toBeUndefined()
    await r.at(60_000)
    expect(r.watch.lifeOf(item)).toEqual({ notStarted: true })
    expect(r.changes).toEqual([['s']])
  })

  it('never says so for a harness that cannot tell, and nothing at all of an item whose output it cannot see', async () => {
    const item = shell({ id: 'call:c1', callId: 'c1', foreground: true })
    const r = rig([item], { started: () => undefined, ownFile: () => null })
    await r.at(5 * MIN)
    expect(r.watch.lifeOf(item)).toBeUndefined()
    expect(r.changes).toEqual([])
  })

  it('keeps one life for a command that moves to the background', async () => {
    const before = shell({ id: 'call:c1', callId: 'c1', foreground: true })
    const items = [before]
    const r = rig(items, { ownFile: () => OWN })
    r.clock.now = 1_000
    r.write(OWN)
    await r.at(5_000)
    // The harness lists it as a task now: another id, the same call.
    const after = shell({ id: 'bwttibj2c', callId: 'c1' })
    items[0] = after
    await r.at(10_000)
    expect(r.watch.lifeOf(after)).toEqual({ lastOutputAt: 1_000, lastFrom: 'Output' })
  })

  it('moves a count on the wire at most every fifteen seconds', async () => {
    const item = shell()
    const r = rig([item])
    r.clock.now = 1_000
    r.write(OWN, 'test 1 of 800\n')
    await r.at(5_000)
    expect(r.watch.lifeOf(item)?.count).toEqual({ done: 1, total: 800 })
    r.clock.now = 9_000
    r.write(OWN, 'test 40 of 800\n')
    await r.at(10_000)
    expect(r.watch.lifeOf(item)?.count).toEqual({ done: 1, total: 800 })
    r.clock.now = 5_000 + COUNT_REFRESH_MS
    r.write(OWN, 'test 90 of 800\n')
    await r.at(5_000 + COUNT_REFRESH_MS)
    expect(r.watch.lifeOf(item)?.count).toEqual({ done: 90, total: 800 })
  })

  it("puts whole milliseconds on the wire, whatever fraction a file's time has", async () => {
    const item = shell()
    const r = rig([item])
    r.files.set(OWN, { size: 10, mtimeMs: 1_234.567 })
    await r.at(5_000)
    await r.at(1_234 + 11 * MIN)
    const life = r.watch.lifeOf(item)!
    expect(RunLifeSchema.safeParse(life).success).toBe(true)
    expect(life).toEqual({ lastOutputAt: 1_235, lastFrom: 'Output', quietSince: 1_235 })
  })

  it('keeps the count a tool printed last when plain lines follow it', async () => {
    const item = shell()
    const r = rig([item])
    r.clock.now = 1_000
    r.write(OWN, '[79 / 94] TempCodeClientTests-product\n')
    await r.at(5_000)
    r.clock.now = 30_000
    r.write(OWN, 'linking\nstill linking\nand more\nand more\nand more\nand more\nand more\n')
    await r.at(30_000)
    expect(r.watch.lifeOf(item)?.count).toEqual({ done: 79, total: 94 })
  })

  it("reads an item again when its command arrives late: a wait loop's life is then the file it watches", async () => {
    const before = shell({ id: 'w1', label: 'Wait for the gate to finish' })
    const items = [before]
    const r = rig(items, { ownFile: () => '/tmp/claude/tasks/w1.output' })
    r.clock.now = 1_000
    r.write('/tmp/claude/tasks/w1.output')
    await r.at(5_000)
    expect(r.watch.lifeOf(before)).toEqual({ lastOutputAt: 1_000, lastFrom: 'Output' })
    // The turn's end names its command: it only waits, and its own output said nothing of the gate.
    const after = { ...before, command: 'until grep -q "^EXIT" /tmp/p/gate.log; do sleep 20; done' }
    items[0] = after
    await r.at(10_000)
    expect(r.watch.sourcesOf(after)).toEqual([{ name: 'gate.log', path: '/tmp/p/gate.log', watched: true }])
    expect(r.watch.lifeOf(after)).toEqual({ watches: 'gate.log' })
  })

  it('pushes when only the list of places to read from changes', async () => {
    const before = shell()
    const items = [before]
    const r = rig(items)
    await r.at(5_000)
    expect(r.changes.length).toBe(1)
    // The command is known late and names a log nothing has written yet: its life says the same, its sources do not.
    items[0] = { ...before, command: 'bunx vitest run > /tmp/p/suite.log 2>&1' }
    await r.at(10_000)
    expect(r.watch.lifeOf(items[0])).toEqual({})
    expect(r.changes.length).toBe(2)
    await r.at(15_000)
    expect(r.changes.length).toBe(2)
  })

  it("keeps what it saw of a command's log when the harness's own file for it is known late", async () => {
    const item = shell({ id: 'call:c1', callId: 'c1', foreground: true, command: 'swift build > /tmp/p/build.log 2>&1' })
    let own: string | null = null
    const r = rig([item], { ownFile: () => own })
    r.clock.now = 1_000
    r.write('/tmp/p/build.log', '[79 / 94] Compiling\n')
    await r.at(5_000)
    r.clock.now = 3 * MIN
    r.write('/tmp/p/build.log', '[80 / 94] Compiling\n')
    await r.at(3 * MIN + 5_000)
    own = '/tmp/claude/tasks/b1.output'
    await r.at(3 * MIN + 10_000)
    expect(r.watch.lifeOf(item)).toEqual({ lastOutputAt: 3 * MIN, lastFrom: 'build.log', count: { done: 80, total: 94 } })
    // The longest gap it saw still sets how long a silence is normal: quiet at ten minutes, not sooner or never.
    await r.at(13 * MIN)
    expect(r.watch.lifeOf(item)?.quietSince).toBe(3 * MIN)
  })

  it('forgets an item that is gone, and says the threads its clock rider names', async () => {
    const items = [shell()]
    const r = rig(items, { onTick: () => ({ changed: ['other'], more: false }) })
    await r.at(5_000)
    expect(r.changes).toEqual([['other', 's']])
    items.length = 0
    await r.at(10_000)
    expect(r.watch.lifeOf(shell())).toBeUndefined()
  })
})

describe('a log a command names', () => {
  it('resolves against the folder, and is left alone when it cannot be known', () => {
    expect(resolveLogPath('/tmp/a.log', '/repo')).toBe('/tmp/a.log')
    expect(resolveLogPath('out/run.log', '/repo')).toBe('/repo/out/run.log')
    expect(resolveLogPath('out/run.log', null)).toBeNull()
    expect(resolveLogPath('$W/test.log', '/repo')).toBeNull()
    expect(resolveLogPath('~/x.log', '/repo')).toBeNull()
  })

  it("is read only under the thread's folder or a temp folder", () => {
    expect(readableLog('/repo/out/run.log', '/repo', ['/tmp'])).toBe(true)
    expect(readableLog('/tmp/p11-8/gate.log', '/repo', ['/tmp'])).toBe(true)
    expect(readableLog('/etc/passwd', '/repo', ['/tmp'])).toBe(false)
    expect(readableLog('/repo-other/x.log', '/repo', ['/tmp'])).toBe(false)
    expect(readableLog('/home/me/.ssh/id_ed25519', '/repo', ['/tmp'])).toBe(false)
  })

  it("is read under the folder's real path when the thread's folder is a link, and never beside it", async () => {
    const real = (path: string): string | null => (path === '/home/me/repo' ? '/mnt/disk/repo' : null)
    const row = { cwd: '/home/me/repo', nativeId: 's' }
    expect(await readableFor('/mnt/disk/repo/out/test.log', row, ['/tmp'], real)).toBe(true)
    expect(await readableFor('/mnt/disk/other/test.log', row, ['/tmp'], real)).toBe(false)
    expect(await readableFor('/mnt/disk/repo/out/test.log', null, ['/tmp'], real)).toBe(false)
  })

  it('is found by either spelling of a linked folder: the thread\'s own, or its real path', () => {
    const r = rig([], { cwdOf: () => '/home/me/repo', dirOf: () => '/home/me/repo', realOf: (path) => (path === '/home/me/repo' ? '/mnt/disk/repo' : path) })
    const names = (command: string): string[] => r.watch.sourcesOf(shell({ id: command, command })).map((src) => src.path)
    expect(names('bun test > out/test.log 2>&1')).toEqual(['/home/me/repo/out/test.log'])
    expect(names('bun test > /mnt/disk/repo/out/test.log 2>&1')).toEqual(['/mnt/disk/repo/out/test.log'])
    expect(names('bun test > /mnt/disk/other/test.log 2>&1')).toEqual([])
  })

  it("keeps the places of an item it does not watch for a few seconds: a thread's decoration asks them of each run and reads the disk once", () => {
    let resolved = 0
    const r = rig([], { cwdOf: () => '/home/me/repo', dirOf: () => '/home/me/repo', realOf: (path) => (resolved++, path) })
    const ended = shell({ id: 'done-1', command: 'bun test > out/test.log 2>&1' })
    const first = r.watch.sourcesOf(ended)
    expect(first).toEqual([{ name: 'test.log', path: '/home/me/repo/out/test.log' }])
    for (let i = 0; i < 50; i++) expect(r.watch.sourcesOf(ended)).toBe(first)
    expect(resolved).toBe(1)
    // Another command, or the same one from another directory, is another item's places.
    expect(r.watch.sourcesOf(shell({ id: 'done-2', command: 'bun test > out/other.log 2>&1' })).map((src) => src.name)).toEqual(['other.log'])
    expect(resolved).toBe(2)
    // Past the hold they are worked out again.
    r.clock.now = PLACES_HOLD_MS
    expect(r.watch.sourcesOf(ended)).toEqual(first)
    expect(resolved).toBe(3)
  })

  it('an item under watch answers from what the watch holds, never the kept places', async () => {
    let resolved = 0
    const item = shell({ command: 'bun test > /tmp/p/suite.log 2>&1' })
    const r = rig([item], { realOf: (path) => (resolved++, path) })
    await r.at(1000)
    const before = resolved
    expect(r.watch.sourcesOf(item).map((src) => src.name)).toEqual(['suite.log'])
    expect(resolved).toBe(before)
  })

  it("opens nothing through a task folder a thread turned into a link", async () => {
    const uid = process.getuid?.()
    if (uid === undefined) return
    // The file's real path is where the link points; the folder derived under the temp root is not there.
    const real = (path: string): string | null => path
    expect(await readableFor('/home/me/.ssh/b1.output', { cwd: '/srv/x', nativeId: 's' }, [], real)).toBe(false)
    // A temp root that is itself a link (macOS's /tmp) is followed: the folder is derived under its real path.
    const linked = (path: string): string | null => (path === '/tmp' ? '/private/tmp' : path)
    expect(await readableFor(`/private/tmp/claude-${uid}/-srv-x/s/tasks/b1.output`, { cwd: '/srv/x', nativeId: 's' }, [], linked)).toBe(true)
    expect(await readableFor(`/private/tmp/claude-${uid}/-srv-x/other/tasks/b1.output`, { cwd: '/srv/x', nativeId: 's' }, [], linked)).toBe(false)
  })

  it("is read in the folder the harness keeps this session's task files in, wherever its temp folder is", async () => {
    const was = process.env.CLAUDE_CODE_TMPDIR
    process.env.CLAUDE_CODE_TMPDIR = '/var/claude-tmp'
    try {
      const real = (path: string): string | null => path
      const uid = process.getuid?.()
      if (uid === undefined) return
      const own = `/var/claude-tmp/claude-${uid}/-srv-x/s/tasks/b1.output`
      expect(await readableFor(own, { cwd: '/srv/x', nativeId: 's' }, ['/tmp'], real)).toBe(true)
      // Another session's folder beside it is not this thread's.
      expect(await readableFor(`/var/claude-tmp/claude-${uid}/-srv-x/other/tasks/b1.output`, { cwd: '/srv/x', nativeId: 's' }, ['/tmp'], real)).toBe(false)
    } finally {
      if (was === undefined) delete process.env.CLAUDE_CODE_TMPDIR
      else process.env.CLAUDE_CODE_TMPDIR = was
    }
  })
})
