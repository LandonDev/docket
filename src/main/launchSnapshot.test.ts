import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LaunchSnapshotWriter, ROWS_WAIT_MS, buildLaunchSnapshot, launchSnapshotPath, paintsBeforeServer, readLaunchSnapshot, type LaunchSources } from './launchSnapshot'
import { openDb, Store } from './server/db'
import { MIRROR_MAX_SESSIONS, type LaunchMirrorSnapshot } from '../shared/launchMirror'
import {
  LAUNCH_SNAPSHOT_MAX_BYTES,
  LAUNCH_THREAD_ROWS,
  parseLaunchSnapshot,
  screenThreadIds,
  serializeLaunchSnapshot,
  type LaunchDraft,
  type LaunchRow,
  type LaunchSnapshot
} from '../shared/launchSnapshot'

const row = (sessionId: string, seq: number, text = 'x'): LaunchRow => ({ sessionId, seq, ts: 1000 + seq, event: { type: 'text', text } })
const rows = (sessionId: string, from: number, to: number): LaunchRow[] => Array.from({ length: to - from + 1 }, (_, i) => row(sessionId, from + i))
const layout = (active: string, ...tabs: [string, unknown][]): unknown => ({
  activeTabId: active,
  tabs: tabs.map(([id, node]) => ({ kind: 'session', id, layout: node, focusedId: '', editorPanes: [], terminalPanes: [] })),
  sessions: [],
  projectCwd: '~'
})
const leaf = (id: string) => ({ type: 'leaf', id })
const split = (...children: unknown[]) => ({ type: 'split', id: 'sp', dir: 'row', children, sizes: children.map(() => 1 / children.length) })

/** A host's thread list: `count` threads of about a kilobyte each, as a busy computer's are. */
const list = (count: number, hosts = ['local']): LaunchMirrorSnapshot => ({
  environments: [],
  hosts: hosts.map((environmentId) => ({
    environmentId,
    cursor: { seq: 1, generation: 'g' },
    workspaces: [],
    projects: [],
    sessions: Array.from({ length: count }, (_, i) => ({ id: `${environmentId}-${i}`, archived: false, updatedAt: i, title: 't'.repeat(1_100) })),
    writtenAt: 1
  }))
})

const snapshot = (over: Partial<LaunchSnapshot> = {}): LaunchSnapshot => ({
  v: 1,
  version: '1.0.5',
  workOn: false,
  mirror: { environments: [], hosts: [] },
  windows: { main: layout('t1', ['t1', leaf('s1')]) },
  threads: [{ meta: { id: 's1', title: 'One' }, rows: rows('s1', 1, 3), moreBefore: false }],
  ...over
})

/** The same, as the writer holds it: each layout its saved text. */
const asDraft = ({ windows, ...rest }: LaunchSnapshot): LaunchDraft => ({ ...rest, windows: Object.fromEntries(Object.entries(windows).map(([slot, value]) => [slot, JSON.stringify(value)])) })

describe('parseLaunchSnapshot', () => {
  it('reads none written by another version, another format or no object', () => {
    expect(parseLaunchSnapshot(snapshot(), '1.0.6')).toBeNull()
    expect(parseLaunchSnapshot({ ...snapshot(), v: 2 }, '1.0.5')).toBeNull()
    expect(parseLaunchSnapshot(null, '1.0.5')).toBeNull()
    expect(parseLaunchSnapshot([], '1.0.5')).toBeNull()
  })

  it('drops a thread whose rows skip a seq, and rows of another thread', () => {
    const torn = { meta: { id: 's2' }, rows: [row('s2', 1), row('s2', 3)], moreBefore: false }
    const mixed = { meta: { id: 's3' }, rows: [row('s3', 1), row('s9', 2), row('s3', 2)], moreBefore: true }
    const read = parseLaunchSnapshot(snapshot({ threads: [torn, mixed] as never }), '1.0.5')
    expect(read?.threads).toEqual([{ meta: { id: 's3' }, rows: [row('s3', 1), row('s3', 2)], moreBefore: true }])
  })

  it('reads a bad mirror as none, keeping the rest', () => {
    const read = parseLaunchSnapshot({ ...snapshot(), mirror: { hosts: 'no' } }, '1.0.5')
    expect(read?.mirror).toBeNull()
    expect(read?.threads).toHaveLength(1)
  })
})

describe('screenThreadIds', () => {
  it('takes the active tab of each window, the focused slot first, at most the limit', () => {
    const windows = {
      main: layout('b', ['a', leaf('s1')], ['b', split(leaf('s2'), leaf('s3'))]),
      w2: layout('c', ['c', leaf('s4')])
    }
    expect(screenThreadIds(windows, 'w2', 2)).toEqual(['s4', 's2'])
    expect(screenThreadIds(windows, 'main', 5)).toEqual(['s2', 's3', 's4'])
  })

  it('falls back to the first tab when the active one is gone, and skips a broken layout', () => {
    expect(screenThreadIds({ main: layout('gone', ['a', leaf('s1')]), w2: { tabs: 'no' } }, null)).toEqual(['s1'])
  })
})

describe('serializeLaunchSnapshot', () => {
  it('sheds the oldest rows first and marks older rows remaining', () => {
    const big = snapshot({ threads: [{ meta: { id: 's1' }, rows: rows('s1', 1, 40).map((r) => ({ ...r, event: { t: 'y'.repeat(500) } })), moreBefore: false }] })
    const body = serializeLaunchSnapshot(asDraft(big), 8_000)
    expect(body).not.toBeNull()
    expect(Buffer.byteLength(body!, 'utf8')).toBeLessThanOrEqual(8_000)
    const thread = JSON.parse(body!).threads[0]
    expect(thread.moreBefore).toBe(true)
    expect(thread.rows.at(-1).seq).toBe(40)
    expect(thread.rows[0].seq).toBeGreaterThan(1)
  })

  it('drops the threads before giving up, and never a layout, however many tabs it holds', () => {
    const heavy = snapshot({ windows: { main: { pad: 'z'.repeat(4_000) } }, threads: [{ meta: { id: 's1', pad: 'z'.repeat(4_000) }, rows: rows('s1', 1, 3), moreBefore: false }] })
    const cut = vi.fn()
    const body = JSON.parse(serializeLaunchSnapshot(asDraft(heavy), 1_000, cut) ?? 'null')
    expect(body).toMatchObject({ threads: [], windows: heavy.windows })
    expect(cut.mock.calls).toEqual([[expect.stringMatching(/^bytes=4\d{3} rows=3 threads=1$/)]])
    expect(serializeLaunchSnapshot(asDraft(heavy), 10)).toBeNull()
  })

  it('a window with 3,400 tabs keeps its layout and the rows on screen', () => {
    const many = snapshot({ windows: { main: layout('t7', ...Array.from({ length: 3_400 }, (_, i): [string, unknown] => [`t${i}`, { ...leaf(`s${i}`), pad: 'z'.repeat(500) }])) } })
    const cut = vi.fn()
    const body = serializeLaunchSnapshot(asDraft(many), undefined, cut)
    expect(Buffer.byteLength(body!, 'utf8')).toBeGreaterThan(LAUNCH_SNAPSHOT_MAX_BYTES)
    expect(JSON.parse(body!)).toEqual(many)
    expect(cut).not.toHaveBeenCalled()
  })

  it('keeps the thread list whole outside the ceiling, with the layouts and rows beside it: 4,000 threads', () => {
    const big = snapshot({ mirror: list(MIRROR_MAX_SESSIONS, ['local', 'env_box']) })
    const body = serializeLaunchSnapshot(asDraft(big))
    expect(Buffer.byteLength(body!, 'utf8')).toBeGreaterThan(LAUNCH_SNAPSHOT_MAX_BYTES)
    expect(JSON.parse(body!)).toEqual(big)
  })

  it('still sheds the oldest rows first beside a list over the ceiling, and never the list', () => {
    const heavy = rows('s1', 1, 40).map((r) => ({ ...r, event: { t: 'y'.repeat(500) } }))
    const big = snapshot({ mirror: list(50), threads: [{ meta: { id: 's1' }, rows: heavy, moreBefore: false }] })
    const read = parseLaunchSnapshot(JSON.parse(serializeLaunchSnapshot(asDraft(big), 8_000)!), '1.0.5')
    expect(read?.mirror).toEqual(big.mirror)
    expect(read?.windows).toEqual(big.windows)
    const thread = read!.threads[0]!
    expect(thread.moreBefore).toBe(true)
    expect(thread.rows.at(-1)?.seq).toBe(40)
    expect(thread.rows[0]!.seq).toBeGreaterThan(1)
  })
})

describe('buildLaunchSnapshot', () => {
  const SAVED = JSON.stringify(layout('t', ['t', split(leaf('s1'), leaf('far'))]))
  const sources = (over: Partial<LaunchSources> = {}): LaunchSources => ({
    version: '1.0.5',
    workOn: true,
    mirror: null,
    slots: ['main', 'w2'],
    focused: 'main',
    layout: (slot) => (slot === 'main' ? { text: SAVED, value: JSON.parse(SAVED) } : null),
    meta: (id) => (id === 'far' ? null : { id, title: id }),
    rows: (id, limit) => rows(id, 1, 100).slice(-limit),
    ...over
  })

  it('keeps each slot with a layout and the newest rows of this host’s threads on screen', () => {
    const built = buildLaunchSnapshot(sources())
    // The saved text itself, not a new one made from what it says.
    expect(built.windows).toEqual({ main: SAVED })
    expect(built.threads.map((t) => t.meta.id)).toEqual(['s1'])
    expect(built.threads[0].rows).toHaveLength(LAUNCH_THREAD_ROWS)
    expect(built.threads[0].rows.at(-1)?.seq).toBe(100)
    expect(built.threads[0].moreBefore).toBe(true)
    expect(built.workOn).toBe(true)
  })

  it('a layout damaged in the database costs that window alone: the file is whole, with the others in it', () => {
    const store = new Store(openDb(':memory:'))
    store.setWorkspaceSnapshot(JSON.parse(SAVED), 'w2')
    store.setSetting('renderer.workspaceSnapshot.v1', SAVED.slice(0, -9))
    const body = serializeLaunchSnapshot(buildLaunchSnapshot(sources({ layout: (slot) => store.workspaceLayout(slot) })))
    const read = parseLaunchSnapshot(JSON.parse(body!), '1.0.5')
    expect(read?.windows).toEqual({ w2: JSON.parse(SAVED) })
    expect(read?.threads.map((t) => t.meta.id)).toEqual(['s1'])
  })

  it('says no older rows when the thread is short', () => {
    const built = buildLaunchSnapshot(sources({ rows: (id) => rows(id, 1, 5) }))
    expect(built.threads[0]).toMatchObject({ moreBefore: false, rows: rows('s1', 1, 5) })
  })
})

describe('paintsBeforeServer', () => {
  it('holds the server for the paint only with a layout and a thread list from the file or the database', () => {
    const crashed = snapshot({ mirror: null })
    expect(paintsBeforeServer(snapshot(), snapshot().mirror)).toBe(true)
    expect(paintsBeforeServer(crashed, list(1))).toBe(true)
    expect(paintsBeforeServer(crashed, null)).toBe(false)
    expect(paintsBeforeServer(snapshot({ windows: {} }), list(1))).toBe(false)
    expect(paintsBeforeServer(null, list(1))).toBe(false)
  })
})

describe('the file', () => {
  it('reads what the writer wrote, renaming a whole file into place', () => {
    const dir = mkdtempSync(join(tmpdir(), 'launch-snapshot-'))
    const writer = new LaunchSnapshotWriter({ path: launchSnapshotPath(dir), collect: () => asDraft(snapshot()) })
    expect(writer.finish()).toBe(true)
    expect(readdirSync(dir)).toEqual(['launch-snapshot.json'])
    expect(readLaunchSnapshot(dir, '1.0.5')).toEqual(snapshot())
    expect(readLaunchSnapshot(dir, '1.0.4')).toBeNull()
  })

  it('reads a missing or torn file as none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'launch-snapshot-'))
    expect(readLaunchSnapshot(dir, '1.0.5')).toBeNull()
    writeFileSync(launchSnapshotPath(dir), '{"v":1,"vers')
    expect(readLaunchSnapshot(dir, '1.0.5')).toBeNull()
  })

  it('writes once after a burst of touches, without the list; the last write has it, and a touch after it writes nothing', () => {
    const timers: (() => void)[] = []
    const write = vi.fn<(path: string, body: string) => void>()
    const lists = (): (LaunchMirrorSnapshot | null)[] => write.mock.calls.map(([, body]) => (JSON.parse(body) as LaunchSnapshot).mirror)
    const writer = new LaunchSnapshotWriter({
      path: '/x/launch-snapshot.json',
      collect: (whole) => asDraft(snapshot({ mirror: whole ? list(1) : null })),
      write,
      rename: vi.fn(),
      setTimer: (fn) => (timers.push(fn), {}),
      clearTimer: vi.fn()
    })
    writer.touch()
    writer.touch()
    expect(timers).toHaveLength(1)
    timers[0]()
    expect(lists()).toEqual([null])
    writer.touch()
    expect(writer.finish()).toBe(true)
    expect(lists()).toEqual([null, list(1)])
    // A window's last save, or a signal after the quit, comes too late.
    writer.touch()
    expect(timers).toHaveLength(2)
    expect(writer.finish()).toBe(false)
    expect(write).toHaveBeenCalledTimes(2)
  })

  /** A writer on a clock of the test's own: its bodies, and what it holds. */
  const clocked = (held: () => LaunchDraft) => {
    vi.useFakeTimers()
    const bodies: string[] = []
    const writer = new LaunchSnapshotWriter({ path: '/x/launch-snapshot.json', collect: held, write: (_, body) => void bodies.push(body), rename: vi.fn() })
    return { writer, bodies }
  }

  it('rows alone wait at most 10 s, with a touch each second too, and the thread list’s own changes write nothing', () => {
    let last = 0
    const { writer, bodies } = clocked(() => asDraft(snapshot({ threads: [{ meta: { id: 's1' }, rows: rows('s1', 1, last), moreBefore: false }] })))
    // A thread at work for a minute, each second a row and a change of the list.
    for (last = 1; last <= 60; last++) {
      writer.touch(ROWS_WAIT_MS)
      vi.advanceTimersByTime(1_000)
    }
    expect(bodies.map((body) => (JSON.parse(body) as LaunchSnapshot).threads[0]!.rows.length)).toEqual([10, 20, 30, 40, 50, 60])
    // The list goes on changing, the rows on screen do not.
    last = 60
    for (let s = 0; s < 60; s++) {
      writer.touch(ROWS_WAIT_MS)
      vi.advanceTimersByTime(1_000)
    }
    expect(bodies).toHaveLength(6)
    vi.useRealTimers()
  })

  it('a layout saved while the rows wait is written after 0.25 s, with the rows of that moment', () => {
    let last = 1
    let active = 'a'
    const { writer, bodies } = clocked(() => asDraft(snapshot({ windows: { main: layout(active) }, threads: [{ meta: { id: 's1' }, rows: rows('s1', 1, last), moreBefore: false }] })))
    writer.touch(ROWS_WAIT_MS)
    vi.advanceTimersByTime(3_000)
    ;[last, active] = [7, 'b']
    writer.touch()
    vi.advanceTimersByTime(249)
    expect(bodies).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(bodies.map((body) => JSON.parse(body))).toEqual([expect.objectContaining({ windows: { main: layout('b') }, threads: [expect.objectContaining({ rows: rows('s1', 1, 7) })] })])
    // The rows' own wait went with it: nothing is left to write.
    vi.advanceTimersByTime(ROWS_WAIT_MS)
    expect(bodies).toHaveLength(1)
    vi.useRealTimers()
  })

  it('a file that would hold what it holds is not written; the quit always writes, and one that failed is tried again', () => {
    let broken = true
    const write = vi.fn()
    const rename = vi.fn(() => {
      if (broken) throw new Error('disk')
    })
    const timers: (() => void)[] = []
    const writer = new LaunchSnapshotWriter({ path: '/x/launch-snapshot.json', collect: () => asDraft(snapshot({ mirror: null })), write, rename, setTimer: (fn) => (timers.push(fn), {}) })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const routine = (): void => (writer.touch(), timers.pop()!())
    routine()
    broken = false
    routine()
    expect(write).toHaveBeenCalledTimes(2)
    routine()
    routine()
    expect(write).toHaveBeenCalledTimes(2)
    expect(writer.finish()).toBe(true)
    expect(write).toHaveBeenCalledTimes(3)
    error.mockRestore()
  })

  it('with three computers at the cap, the threads and layouts stay at a routine write and at quit, and nothing is said', () => {
    const three = list(MIRROR_MAX_SESSIONS, ['local', 'env_box', 'env_far'])
    const shown = {
      windows: { main: layout('t', ['t', split(leaf('s1'), leaf('s2'))]), w2: layout('t', ['t', leaf('s1')]) },
      threads: ['s1', 's2'].map((id) => ({ meta: { id }, rows: rows(id, 1, LAUNCH_THREAD_ROWS), moreBefore: true }))
    }
    const timers: (() => void)[] = []
    const bodies: string[] = []
    const note = vi.fn()
    const writer = new LaunchSnapshotWriter({
      path: '/x/launch-snapshot.json',
      collect: (whole) => asDraft(snapshot({ ...shown, mirror: whole ? three : null })),
      write: (_, body) => void bodies.push(body),
      rename: vi.fn(),
      setTimer: (fn) => (timers.push(fn), {}),
      note
    })
    writer.touch()
    timers[0]!()
    writer.finish()
    const [routine, quit] = bodies.map((body) => parseLaunchSnapshot(JSON.parse(body), '1.0.5'))
    expect(routine).toEqual(snapshot({ ...shown, mirror: null }))
    expect(quit).toEqual(snapshot({ ...shown, mirror: three }))
    expect(Buffer.byteLength(bodies[1]!, 'utf8')).toBeGreaterThan(3 * LAUNCH_SNAPSHOT_MAX_BYTES)
    expect(note).not.toHaveBeenCalled()
  })

  it('says a cut with what went and its size, and a failed write by its code, each at most once an hour', () => {
    const heavy = { meta: { id: 's1' }, rows: rows('s1', 1, 40).map((r) => ({ ...r, event: { t: 'y'.repeat(100_000) } })), moreBefore: false }
    const timers: (() => void)[] = []
    const note = vi.fn()
    let at = 0
    let n = 0
    let full = false
    const writer = new LaunchSnapshotWriter({
      path: '/x/launch-snapshot.json',
      // Each one differs, or it would not be written.
      collect: () => asDraft(snapshot({ threads: [heavy], windows: { main: n++ } })),
      write: () => {
        if (full) throw Object.assign(new Error("ENOSPC: '/x/launch-snapshot.json'"), { code: 'ENOSPC' })
      },
      rename: vi.fn(),
      setTimer: (fn) => (timers.push(fn), {}),
      note,
      now: () => at
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const routine = (): void => (writer.touch(), timers.pop()!())
    routine()
    routine()
    expect(note.mock.calls).toEqual([[expect.stringMatching(/^cut bytes=400\d{4} rows=30 threads=0$/)]])
    full = true
    routine()
    routine()
    expect(note.mock.calls.slice(1)).toEqual([['failed ENOSPC']])
    at = 60 * 60_000
    routine()
    expect(note).toHaveBeenCalledTimes(4)
    error.mockRestore()
  })

  it('never throws: a failed write leaves the last file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'launch-snapshot-'))
    const path = launchSnapshotPath(dir)
    new LaunchSnapshotWriter({ path, collect: () => asDraft(snapshot()) }).finish()
    const before = readFileSync(path, 'utf8')
    const failing = new LaunchSnapshotWriter({ path, collect: () => asDraft(snapshot({ version: '9' })), rename: () => { throw new Error('disk') } })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(failing.finish()).toBe(false)
    error.mockRestore()
    expect(readFileSync(path, 'utf8')).toBe(before)
    expect(new LaunchSnapshotWriter({ path, collect: () => null }).finish()).toBe(false)
  })
})
