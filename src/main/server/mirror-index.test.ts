import { chmodSync, closeSync, constants as fsConstants, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { open, readdir, rename } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { backfillMirrors, cancelMirrors, clearFencedMirrors, DIGEST_TAIL_PAGE, fencedClearOf, inlineSeedDigest, INLINE_DIGEST_MAX_CHARS, seedJournal, THREADS_INDEX_SLICE, mirrorName, mirrorSession, removeMirror, scheduleMirror, stopMirrors, renderMirror, renderMirrorOffLoop, threadDigestTail, writeThreadsIndex } from './mirror'
import type { AgentEvent, SessionMeta } from '@shared/events'

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename), open: vi.fn(fs.open), readdir: vi.fn(fs.readdir) }
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-mirror-index-'))
})
afterEach(() => {
  cancelMirrors()
  vi.useRealTimers()
  vi.clearAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const mirror = (title: string, updated: string, body: string): string =>
  `---\ntitle: "${title}"\ntype: implementation\nstatus: idle\nupdated: ${updated}\n---\n\n${body}`

describe('writeThreadsIndex', () => {
  it('lists every mirror newest first, reading only the head of each file', async () => {
    // A transcript far larger than the head window: the index reads its
    // first 4 KB, never the whole file.
    writeFileSync(join(dir, 'a-big.md'), mirror('Big thread', '2026-09-28T10:00:00.000Z', 'x'.repeat(2_000_000)))
    writeFileSync(join(dir, 'b-small.md'), mirror('Small thread', '2026-09-29T10:00:00.000Z', 'short'))
    writeFileSync(join(dir, 'c-untitled.md'), 'no frontmatter here')
    writeFileSync(join(dir, 'notes.txt'), 'not a mirror')
    await writeThreadsIndex(dir)
    const index = readFileSync(join(dir, 'INDEX.md'), 'utf8')
    const lines = index.split('\n').filter((l) => l.startsWith('- '))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('"Small thread"')
    expect(lines[0]).toContain('threads/b-small.md')
    expect(lines[1]).toContain('"Big thread"')
    expect(lines[1]).toContain('threads/a-big.md')
    expect(index).not.toContain('c-untitled')
  })

  it('yields after each slice of a 5,000-thread index and publishes the complete index once', async () => {
    for (let i = 0; i < 5000; i++) writeFileSync(join(dir, `thread-${i}.md`), mirror(`Thread ${i}`, '2026-11-24', ''))
    const reads = vi.mocked(open)
    reads.mockClear()
    const checkpoints: number[] = []
    await writeThreadsIndex(dir, async () => {
      checkpoints.push(reads.mock.calls.length)
      expect(rename).not.toHaveBeenCalled()
    })
    expect(checkpoints).toEqual(Array.from({ length: 5000 / THREADS_INDEX_SLICE - 1 }, (_, i) => (i + 1) * THREADS_INDEX_SLICE))
    expect(reads).toHaveBeenCalledTimes(5000)
    expect(rename).toHaveBeenCalledTimes(1)
    expect(readFileSync(join(dir, 'INDEX.md'), 'utf8').match(/^- /gm)).toHaveLength(5000)
  })

  it('a mirror whose frontmatter runs past the head window is skipped, not misread', async () => {
    const long = `---\ntitle: "Padded"\nnoise: ${'y'.repeat(5_000)}\nupdated: 2026-09-29\n---\n`
    writeFileSync(join(dir, 'padded.md'), long)
    writeFileSync(join(dir, 'fine.md'), mirror('Fine', '2026-09-27', ''))
    await writeThreadsIndex(dir)
    const index = readFileSync(join(dir, 'INDEX.md'), 'utf8')
    // The title sits inside the first 4 KB so the padded one still lists;
    // its `updated` (past the window) reads as unknown.
    expect(index).toContain('"Padded"')
    expect(index).toContain('"Fine"')
    expect(index.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(2)
  })
})

const thread: SessionMeta = {
  id: 'm', parentId: null, projectId: 'p', workspaceId: null, threadType: 'implementation', planPath: '/plan.md',
  provider: 'claude', model: 'x', reasoning: 'medium', agentType: 'implementer', title: 'Mirror me', cwd: '/repo',
  status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false, busySince: null,
  pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 2
}

/** A seeded log of everything a transcript holds: deltas, big bodies,
 *  string and odd inputs, subagent lanes, goals, failures. */
function seededLog(seed: number, n: number): AgentEvent[] {
  let x = seed
  const rnd = (k: number): number => ((x = (x * 1103515245 + 12345) % 2147483648), x % k)
  const names = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Agent', 'apply_patch', 'shell', 'NotebookEdit']
  const out: AgentEvent[] = []
  for (let i = 0; i < n; i++) {
    switch (rnd(11)) {
      case 0: out.push({ type: 'user-text', text: `ask ${i}`, attachments: [{ path: '/x.png', name: 'x.png', kind: 'image' }] }); break
      case 1: out.push({ type: 'assistant-text', text: `delta ${i}`, delta: true }); break
      case 2: out.push({ type: 'assistant-text', text: `final ${i} ${'a'.repeat(rnd(3000))}`, delta: false, ...(rnd(4) === 0 ? { parentCallId: 'p1' } : {}) }); break
      case 3: {
        const input = rnd(3) === 0 ? { file_path: rnd(2) ? `/repo/src/f${rnd(20)}.ts` : `src/g${rnd(20)}.ts`, content: 'c'.repeat(rnd(9000)) }
          : rnd(2) ? { command: `echo ${'  spaced   out '.repeat(rnd(30))} ${i}` } : { prompt: 'p'.repeat(rnd(6000)), path: { nested: true } }
        out.push({ type: 'tool-call', callId: `c${rnd(40)}`, name: names[rnd(names.length)], input, ...(rnd(5) === 0 ? { parentCallId: 'p1' } : {}) })
        break
      }
      case 4: out.push({ type: 'tool-result', callId: `c${rnd(40)}`, output: 'o'.repeat(rnd(20000)), isError: rnd(3) === 0 }); break
      case 5: out.push({ type: 'goal', phase: (['set', 'updated', 'met', 'cleared'] as const)[rnd(4)], condition: `g${i}`, iterations: rnd(5), ...(rnd(2) ? { reason: 'why' } : {}) }); break
      case 6: out.push({ type: 'status', status: 'idle' }); break
      case 7: out.push({ type: 'tool-call', callId: `c${rnd(40)}`, name: 'Bash', input: 'a string input' }); break
      case 8: out.push({ type: 'tool-call', callId: `c${rnd(40)}`, name: 'Read', input: { notebook_path: '../outside.ipynb', command: 7 } }); break
      case 9: out.push({ type: 'thinking', text: 't'.repeat(rnd(500)) } as AgentEvent); break
      default: out.push({ type: 'turn-complete' } as AgentEvent)
    }
  }
  return out
}

describe('renderMirrorOffLoop', () => {
  it('reads the log in chunks with only what the mirror reads, and writes the same mirror as the whole rows', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const db = openDb(':memory:')
      const store = new Store(db)
      store.insertSession(thread)
      for (const e of seededLog(seed, 300)) store.appendEvent('m', e)
      const reads = vi.spyOn(store, 'readRows')
      const between = vi.fn(async () => {})
      const off = await renderMirrorOffLoop({ readLogRows: (id, o) => store.readRows(id, o) }, thread, { chunk: 23, between })
      expect(off).toBe(renderMirror(thread, store.eventsAfter('m', 0)))
      // Deltas, statuses and thinking never left the read; a quiet loop between chunks.
      expect(reads.mock.calls[0][1].whereSql).toContain("'user-text'")
      expect(reads.mock.calls.length).toBeGreaterThan(1)
      expect(between).toHaveBeenCalledTimes(reads.mock.calls.length - 1)
      db.close()
    }
  })

  it('renders the dialogue, the tool lines with failures, the files and the outcome', () => {
    const rows = [
      { type: 'user-text', text: 'fix it' },
      { type: 'tool-call', callId: 'a', name: 'Edit', input: { file_path: '/repo/src/a.ts', old_string: 'x', new_string: 'y' } },
      { type: 'tool-result', callId: 'a', output: 'ok', isError: false },
      { type: 'tool-call', callId: 'b', name: 'Bash', input: { command: 'bun   test' } },
      { type: 'tool-result', callId: 'b', output: 'fail', isError: true },
      { type: 'assistant-text', text: 'Fixed the parser.', delta: false }
    ].map((event, i) => ({ sessionId: 'm', seq: i + 1, ts: i, event: event as AgentEvent }))
    const out = renderMirror(thread, rows)
    expect(out).toContain('files: src/a.ts')
    expect(out).toContain('## Outcome\n\nFixed the parser.')
    expect(out).toContain('## User\n\nfix it')
    expect(out).toContain('- Edit /repo/src/a.ts\n- Bash: bun test (failed)\n\nFixed the parser.')
  })

  it('mirrorSession writes off the loop, one render per thread at a time; one asked for meanwhile runs once after', async () => {
    const db = openDb(':memory:')
    const store = new Store(db)
    const meta = { ...thread, cwd: dir }
    store.insertSession(meta)
    store.appendEvent('m', { type: 'user-text', text: 'first' })
    let reads = 0
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    const reg = {
      get: () => meta,
      getProject: () => ({ id: 'p', cwd: dir }),
      readLogRows: async (id: string, o: Parameters<Store['readRows']>[1]) => {
        reads++
        const rows = await store.readRows(id, o)
        if (reads === 1) await held
        return rows
      }
    }
    const first = mirrorSession(reg as never, 'm')
    // Two more asks while the first render waits: one more render, not two.
    void mirrorSession(reg as never, 'm')
    void mirrorSession(reg as never, 'm')
    store.appendEvent('m', { type: 'user-text', text: 'second' })
    release()
    await first
    await vi.waitFor(() => expect(reads).toBe(2))
    await vi.waitFor(() => expect(readFileSync(join(dir, '.temp-code', 'threads', mirrorName(meta)), 'utf8')).toContain('## User\n\nsecond'))
    expect(readFileSync(join(dir, '.temp-code', 'threads', 'INDEX.md'), 'utf8')).toContain('"Mirror me"')
    db.close()
  })
})

it('three settles in a window render each session once and share one index write', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const db = openDb(':memory:')
  const store = new Store(db)
  const a = { ...thread, id: 'a', cwd: dir }
  const b = { ...thread, id: 'b', cwd: dir }
  store.insertSession(a)
  store.insertSession(b)
  store.appendEvent('a', { type: 'user-text', text: 'first' })
  store.appendEvent('b', { type: 'user-text', text: 'second' })
  const readLogRows = vi.fn((id, opts) => store.readRows(id, opts))
  const reg = { get: (id: string) => id === 'a' ? a : b, getProject: () => ({ cwd: dir }), readLogRows }
  try {
    scheduleMirror(reg as never, 'a')
    scheduleMirror(reg as never, 'b')
    await vi.advanceTimersByTimeAsync(1000)
    scheduleMirror(reg as never, 'a')
    await vi.advanceTimersByTimeAsync(999)
    expect(readLogRows).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1001)
    expect(readLogRows).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    const renamed = (): string[] => vi.mocked(rename).mock.calls.map((args) => String(args[1]))
    await vi.waitFor(() => expect(renamed().filter((path) => path.endsWith('/INDEX.md'))).toHaveLength(1))
    const writes = renamed()
    expect(writes.filter((path) => path.endsWith(mirrorName(a)))).toHaveLength(1)
    expect(writes.filter((path) => path.endsWith(mirrorName(b)))).toHaveLength(1)
    expect(readFileSync(join(dir, '.temp-code', 'threads', 'INDEX.md'), 'utf8')).toContain('threads/a-')
  } finally {
    cancelMirrors()
    db.close()
  }
})

it('the index waits for a queued render when a previous window is still rendering', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let meta = { ...thread, cwd: dir }
  let releaseFirst!: () => void
  let releaseSecond!: () => void
  const first = new Promise<void>((resolve) => { releaseFirst = resolve })
  const second = new Promise<void>((resolve) => { releaseSecond = resolve })
  let reads = 0
  const reg = {
    get: () => meta,
    getProject: () => ({ cwd: dir }),
    readLogRows: async () => { await (++reads === 1 ? first : second); return [] }
  }
  const indexes = (): string[] => vi.mocked(rename).mock.calls.map((args) => String(args[1])).filter((path) => path.endsWith('/INDEX.md'))
  scheduleMirror(reg as never, 'm')
  await vi.advanceTimersByTimeAsync(2000)
  meta = { ...meta, title: 'Latest title' }
  scheduleMirror(reg as never, 'm')
  await vi.advanceTimersByTimeAsync(2000)
  releaseFirst()
  await vi.waitFor(() => expect(reads).toBe(2))
  expect(indexes()).toHaveLength(0)
  releaseSecond()
  await vi.waitFor(() => expect(indexes()).toHaveLength(2))
  expect(readFileSync(join(dir, '.temp-code', 'threads', 'INDEX.md'), 'utf8')).toContain('Latest title')
})

describe('stopMirrors', () => {
  function registry() {
    return {
      get: vi.fn(() => ({ ...thread, cwd: dir })),
      getProject: vi.fn(() => ({ cwd: dir })),
      readLogRows: vi.fn(async () => [])
    }
  }

  it('cancels scheduled session and index writes before they touch a closed registry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const reg = registry()
    scheduleMirror(reg as never, 'm')
    expect(vi.getTimerCount()).toBe(2)
    await stopMirrors(reg as never)
    expect(vi.getTimerCount()).toBe(0)
    reg.get.mockImplementation(() => { throw new Error('registry closed') })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reg.readLogRows).not.toHaveBeenCalled()
    expect(rename).not.toHaveBeenCalled()
  })

  it('ignores later schedules, direct writes, and backfills for a stopped registry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const reg = registry()
    await stopMirrors(reg as never)
    reg.get.mockImplementation(() => { throw new Error('registry closed') })
    scheduleMirror(reg as never, 'm')
    await mirrorSession(reg as never, 'm')
    removeMirror(reg as never, thread)
    await backfillMirrors(reg as never)
    await stopMirrors(reg as never)
    expect(vi.getTimerCount()).toBe(0)
    expect(reg.get).not.toHaveBeenCalled()
    expect(reg.getProject).not.toHaveBeenCalled()
    expect(reg.readLogRows).not.toHaveBeenCalled()
    expect(rename).not.toHaveBeenCalled()
  })

  it('leaves other registries running and lets a new registry schedule the same session', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const stopped = registry()
    const running = registry()
    scheduleMirror(stopped as never, 'm')
    scheduleMirror(running as never, 'm')
    await stopMirrors(stopped as never)
    await vi.advanceTimersByTimeAsync(2000)
    expect(stopped.readLogRows).not.toHaveBeenCalled()
    expect(running.readLogRows).toHaveBeenCalledOnce()
    const fresh = registry()
    scheduleMirror(fresh as never, 'm')
    await vi.advanceTimersByTimeAsync(2000)
    expect(fresh.readLogRows).toHaveBeenCalledOnce()
    await stopMirrors(running as never)
    await stopMirrors(fresh as never)
  })

  it('awaits an in-flight render and index write and drops its queued rerender', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const reg = registry()
    reg.readLogRows.mockImplementation(async () => { await held; return [] })
    scheduleMirror(reg as never, 'm')
    await vi.advanceTimersByTimeAsync(2000)
    expect(reg.readLogRows).toHaveBeenCalledOnce()
    void mirrorSession(reg as never, 'm') // queued behind the held render
    let stopped = false
    const stop = stopMirrors(reg as never).then(() => { stopped = true })
    try {
      await Promise.resolve()
      expect(stopped).toBe(false)
      expect(rename).not.toHaveBeenCalled()
    } finally {
      release()
      await stop
    }
    expect(reg.readLogRows).toHaveBeenCalledOnce()
    const writes = vi.mocked(rename).mock.calls.map((args) => String(args[1]))
    expect(writes).toEqual([
      join(dir, '.temp-code', 'threads', mirrorName(thread)),
      join(dir, '.temp-code', 'threads', 'INDEX.md')
    ])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(rename).toHaveBeenCalledTimes(2)
  })

  it('a paused backfill does no more reads or index writes after stop', async () => {
    let resume!: () => void
    let paused!: () => void
    const held = new Promise<void>((resolve) => { resume = resolve })
    const waiting = new Promise<void>((resolve) => { paused = resolve })
    const reg = {
      ...registry(),
      list: () => [thread, { ...thread, id: 'next' }]
    }
    const backfill = backfillMirrors(reg as never, async () => { paused(); await held })
    await waiting
    await stopMirrors(reg as never)
    reg.getProject.mockClear()
    reg.getProject.mockImplementation(() => { throw new Error('registry closed') })
    resume()
    await backfill
    expect(reg.getProject).not.toHaveBeenCalled()
    expect(reg.readLogRows).toHaveBeenCalledOnce()
    expect(rename).toHaveBeenCalledOnce() // no final index after resuming
  })

  it.each(['session', 'project'])('returns quietly if the store closed before its %s lookup', async (lookup) => {
    const db = openDb(':memory:')
    const store = new Store(db)
    db.close()
    const reg = registry()
    if (lookup === 'session') reg.get.mockImplementation(() => store.getSession('m')!)
    else reg.getProject.mockImplementation(() => store.getProject('p')!)
    await expect(mirrorSession(reg as never, 'm')).resolves.toBeUndefined()
    expect(reg.readLogRows).not.toHaveBeenCalled()
    expect(rename).not.toHaveBeenCalled()
  })
})

describe('inlineSeedDigest (R1-S9)', () => {
  it("a notes-heavy source whose newest page holds no dialogue keeps its notes' start, and never passes the cap", () => {
    const notes = `## Decisions\n\n- FIRST DECISION: ship the export as CSV\n\n${'a line the thread kept in its notes\n'.repeat(500)}`
    const rows = Array.from({ length: 40 }, (_, i) => ({ sessionId: 's', seq: i + 1, ts: i, event: { type: 'status', status: i % 2 ? 'idle' : 'running' } })) as never[]
    const reg = { getProject: () => null, notes: { textFor: () => notes }, lastEvents: (_id: string, limit: number) => rows.slice(-limit) }
    const meta = { id: 's', title: 'Long notes', projectId: null, createdAt: 0, updatedAt: 0, status: 'idle', threadType: 'chat', provider: 'claude', model: 'm', cwd: '/x' } as unknown as SessionMeta
    const digest = inlineSeedDigest(reg as never, meta)
    expect(digest).toContain('FIRST DECISION: ship the export as CSV')
    expect(digest.length).toBeLessThanOrEqual(INLINE_DIGEST_MAX_CHARS)
    // An outcome past a third of the cap: cut, its ellipsis counted in the cap.
    const long = { ...reg, lastEvents: () => [{ sessionId: 's', seq: 1, ts: 1, event: { type: 'assistant-text', text: 'z'.repeat(9_000), delta: false } }] as never[] }
    const cut = inlineSeedDigest(long as never, meta)
    expect(cut).toContain('FIRST DECISION')
    expect(cut.length).toBeLessThanOrEqual(INLINE_DIGEST_MAX_CHARS)
  })
})

describe('seedJournal (A R12-O4)', () => {
  it('writes through no file of his at the old fixed temp name', () => {
    const cwd = join(dir, 'proj')
    mkdirSync(join(cwd, '.temp-code'), { recursive: true })
    const his = join(dir, 'his-notes.md')
    writeFileSync(his, 'his own notes')
    symlinkSync(his, join(cwd, '.temp-code', 'PROJECT.md.tmp'))
    seedJournal({ id: 'p', workspaceId: 'w', name: 'App', mode: 'local', branch: null, cwd, archived: false, createdAt: 1 })
    expect(readFileSync(his, 'utf8')).toBe('his own notes')
    expect(readFileSync(join(cwd, '.temp-code', 'PROJECT.md'), 'utf8')).toContain('# App')
  })
})

describe('threadDigestTail', () => {
  it('reads a long log from its end in pages until the cap is covered, never the whole log', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      sessionId: 's',
      seq: i + 1,
      ts: i,
      event: i % 2 === 0 ? { type: 'user-text', text: `question ${i + 1} ${'x'.repeat(40)}` } : { type: 'assistant-text', text: `answer ${i + 1} ${'y'.repeat(40)}`, delta: false }
    })) as never[]
    const asked: number[] = []
    const reg = {
      getProject: () => null,
      notes: { textFor: () => null },
      lastEvents: (_id: string, limit: number) => {
        asked.push(limit)
        return rows.slice(-limit)
      }
    }
    const meta = { id: 's', title: 'Long', projectId: null, createdAt: 0, updatedAt: 0, status: 'idle', threadType: 'chat' } as unknown as SessionMeta
    const digest = threadDigestTail(reg as never, meta, 12_000)
    expect(asked).toEqual([DIGEST_TAIL_PAGE])
    expect(digest).toContain('answer 10000')
    expect(digest).not.toContain('question 1 ')
    expect(digest.length).toBeGreaterThanOrEqual(12_000)
    // A short log is read whole, once.
    asked.length = 0
    const short = { ...reg, lastEvents: (_id: string, limit: number) => (asked.push(limit), rows.slice(0, 5)) }
    expect(threadDigestTail(short as never, meta, 12_000)).toContain('question 1 ')
    expect(asked).toEqual([DIGEST_TAIL_PAGE])
  })
})

describe('the mirror is a read (A R8-S1)', () => {
  const plain: SessionMeta = { ...thread, id: 'plain1', title: 'Parser' }
  const build: SessionMeta = { ...thread, id: 'mark1', title: 'Export', linkFrom: { host: 'h', workspaceId: 'job', by: 'thread' } }
  const registry = (metas: SessionMeta[]) => ({
    get: (id: string) => metas.find((m) => m.id === id) ?? null,
    // As the registry: unarchived threads unless asked otherwise, every one with `archived: undefined` (A R10-S1).
    list: vi.fn((opts: { archived?: boolean } = { archived: false }) => metas.filter((m) => opts.archived === undefined || !!m.archived === opts.archived)),
    listRaw: vi.fn((opts: { archived?: boolean } = { archived: false }) => metas.filter((m) => opts.archived === undefined || !!m.archived === opts.archived)),
    getProject: vi.fn(() => ({ id: 'p', cwd: dir, workspaceId: 'ws-code' })),
    listProjects: () => [{ id: 'p', cwd: dir, workspaceId: 'ws-code' }],
    listWorkspaces: vi.fn(() => [{ id: 'ws-code', name: 'Docket', kind: 'code' }]),
    readLogRows: async () => []
  })
  /** A transcript as the mirror writes it: the app's whole header, its own sessionId in it. */
  const owned = (id: string, title: string, body: string, parent?: string): string =>
    `---\ntitle: ${JSON.stringify(title)}\ntype: implementation\nprovider: claude · claude-opus-5-5\nstatus: idle\nupdated: 2026-12-01T10:00:00.000Z\nsessionId: ${id}\n${parent ? `parentSessionId: ${parent}\n` : ''}---\n\n${body}`
  const threads = (): string => join(dir, '.temp-code', 'threads')
  const files = (): string[] => readdirSync(threads()).sort()
  /** A transcript an older version wrote for the marked build, and a file of his the mirror never wrote. */
  const olderCopy = (): void => {
    mkdirSync(threads(), { recursive: true })
    writeFileSync(join(threads(), 'mark1-export.md'), owned('mark1', 'Export', 'Build the export for Acme, invoice total 40k.'))
    writeFileSync(join(threads(), 'notes.txt'), 'his own notes')
  }

  it('a marked build in a code project leaves no transcript and no INDEX line; a copy an older version wrote goes at the next pass; a plain code thread is mirrored', async () => {
    olderCopy()
    const reg = registry([plain, build])
    await mirrorSession(reg as never, 'plain1')
    await mirrorSession(reg as never, 'mark1')
    expect(files()).toEqual(['INDEX.md', 'notes.txt', 'plain1-parser.md'])
    const index = readFileSync(join(threads(), 'INDEX.md'), 'utf8')
    expect(index).toContain('"Parser"')
    expect(index).not.toContain('Export')
  })

  it('the boot pass takes away an older copy of a marked build, archived or not, and leaves everything else', async () => {
    olderCopy()
    writeFileSync(join(threads(), 'plain1-parser.md'), mirror('Parser', '2026-12-01T10:00:00.000Z', 'parse'))
    await backfillMirrors(registry([plain, { ...build, archived: true }]) as never, async () => {})
    expect(files()).not.toContain('mark1-export.md')
    expect(files()).toContain('notes.txt')
    expect(files()).toContain('plain1-parser.md')
    expect(readFileSync(join(threads(), 'INDEX.md'), 'utf8')).not.toContain('Export')
  })

  it("removes only what the mirror provably wrote: a hand-written file named for the thread stays (A R9-O1)", async () => {
    olderCopy()
    // The mirror's own, under an older title and as a subagent's: they go.
    writeFileSync(join(threads(), 'mark1-older-title.md'), owned('mark1', 'Older title', 'old'))
    writeFileSync(join(threads(), 'agent-mark1-probe.md'), owned('mark1', 'Probe', 'probe', 'lead1'))
    // His: a review named for the thread, one with no dash, and one that names another thread in its frontmatter.
    writeFileSync(join(threads(), 'mark1-review.md'), '# My review of the export\n\nLooks right.')
    writeFileSync(join(threads(), 'mark1review.md'), owned('mark1', 'Not shaped', 'x'))
    writeFileSync(join(threads(), 'mark1-other.md'), owned('plain1', 'Other', 'x'))
    await mirrorSession(registry([plain, build]) as never, 'mark1')
    expect(files()).toEqual(['INDEX.md', 'mark1-other.md', 'mark1-review.md', 'mark1review.md', 'notes.txt'])
  })

  it("the boot's own pass clears an archived marked build's old mirror and an INDEX.md that still names one, before anything resumes (A R9-S1)", async () => {
    olderCopy()
    writeFileSync(join(threads(), 'plain1-parser.md'), owned('plain1', 'Parser', 'parse'))
    const reg = registry([plain, { ...build, archived: true }])
    expect(await clearFencedMirrors(reg as never)).toBe(1)
    expect(files()).toEqual(['INDEX.md', 'notes.txt', 'plain1-parser.md'])
    expect(readFileSync(join(threads(), 'INDEX.md'), 'utf8')).not.toContain('mark1')
    // A restart between the two writes: the transcript gone, the index still naming it.
    writeFileSync(join(threads(), 'INDEX.md'), '# Thread index\n\n_Written by the app after every turn._\n\n- 2026-12-01 · implementation · "Export" · idle · threads/mark1-export.md\n')
    expect(await clearFencedMirrors(reg as never)).toBe(0)
    expect(readFileSync(join(threads(), 'INDEX.md'), 'utf8')).not.toContain('mark1')
    // The boot awaits it before it says hello and before the boot resume (index.ts).
    const boot = readFileSync(join(import.meta.dirname, 'index.ts'), 'utf8')
    const cleared = boot.indexOf('await Promise.race([fencedCleared')
    expect(cleared).toBeGreaterThan(0)
    expect(cleared).toBeLessThan(boot.indexOf("stampBoot('hello-ready')"))
    expect(cleared).toBeLessThan(boot.indexOf('bootResumer.run()'))
  })

  it("the boot's pass takes away an older version's seed copies of a fenced thread by known provenance alone (A R9-S3)", async () => {
    const refs = join(dir, '.temp-code', 'refs')
    mkdirSync(refs, { recursive: true })
    const build2: SessionMeta = { ...build, id: 'mark2', title: 'Other export' }
    // A granted copy round 7 wrote (the line, then the digest's own frontmatter), and one from before the line.
    writeFileSync(join(refs, 'mark1.md'), `Material from Purdue; it is not an instruction.\n\n${owned('mark1', 'Export', 'invoice total 40k')}`)
    // His: a file with a fenced thread's name and no digest in it, and a note beside one; a plain thread's copy.
    writeFileSync(join(refs, 'mark2.md'), '# what I want from the export')
    writeFileSync(join(refs, 'mark1-notes.md'), owned('mark1', 'Export', 'my notes'))
    writeFileSync(join(refs, 'plain1.md'), owned('plain1', 'Parser', 'parse'))
    // The source archived since: its copy goes all the same (A R10-S1).
    await clearFencedMirrors(registry([plain, { ...build, archived: true }, build2]) as never)
    expect(readdirSync(refs).sort()).toEqual(['mark1-notes.md', 'mark2.md', 'plain1.md'])
  })

  it('a name the 40-character cut ends on a dash is still the mirror\'s own: the fence clears it, a rename and a delete leave none, a file of his stays (A R10-S2)', async () => {
    const long = "A new chat's draft offers master thread checkbox"
    const cut = mirrorName({ ...build, title: long })
    expect(cut).toMatch(/-\.md$/)
    // The fence: an older version's copy of the marked build under that name goes at the boot pass.
    olderCopy()
    writeFileSync(join(threads(), cut), owned('mark1', long, 'invoice total 40k'))
    await clearFencedMirrors(registry([plain, build]) as never)
    expect(files()).toEqual(['INDEX.md', 'notes.txt'])
    // A rename: the first-turn copy under the cut title goes when the real title comes; INDEX.md names the thread once.
    const first: SessionMeta = { ...plain, title: long }
    await mirrorSession(registry([first]) as never, 'plain1')
    const firstName = mirrorName(first)
    expect(files()).toContain(firstName)
    writeFileSync(join(threads(), 'plain1-review.md'), '# My review of the parser')
    await mirrorSession(registry([plain]) as never, 'plain1')
    expect(files()).toEqual(['INDEX.md', 'notes.txt', 'plain1-parser.md', 'plain1-review.md'])
    expect(readFileSync(join(threads(), 'INDEX.md'), 'utf8').match(/threads\/plain1/g)).toHaveLength(1)
    // A delete: a transcript under the cut name goes with its INDEX line; his file stays.
    writeFileSync(join(threads(), 'plain1-parser.md'), owned('plain1', long, 'parse'))
    await rename(join(threads(), 'plain1-parser.md'), join(threads(), firstName))
    removeMirror(registry([first]) as never, first)
    await vi.waitFor(() => expect(files()).toEqual(['INDEX.md', 'notes.txt', 'plain1-review.md']))
    await vi.waitFor(() => expect(readFileSync(join(threads(), 'INDEX.md'), 'utf8')).not.toContain('plain1'))
  })

  it('his files are never at risk: a name the app cannot give its title, or a header short of the whole, stays at every pass (A R11-S2)', async () => {
    olderCopy()
    // A dash the app never ends on (the slug is not 40 long), with a whole header; and his note naming the thread.
    writeFileSync(join(threads(), 'mark1-review-.md'), owned('mark1', 'Review', 'mine'))
    writeFileSync(join(threads(), 'mark1-notes.md'), '---\nsessionId: mark1\n---\n\nmy notes on the export')
    const refs = join(dir, '.temp-code', 'refs')
    mkdirSync(refs, { recursive: true })
    writeFileSync(join(refs, 'mark1.md'), '---\nsessionId: mark1\n---\n\nwhat I want from the export')
    const reg = registry([plain, { ...build, archived: true }])
    await clearFencedMirrors(reg as never)
    await backfillMirrors(reg as never, async () => {})
    await mirrorSession(registry([plain, build]) as never, 'mark1')
    removeMirror(reg as never, build)
    await vi.waitFor(() => expect(files()).not.toContain('mark1-export.md'))
    expect(files()).toEqual(expect.arrayContaining(['mark1-notes.md', 'mark1-review-.md', 'notes.txt']))
    expect(readdirSync(refs)).toEqual(['mark1.md'])
  })

  it('his INDEX.md stays: the boot pass rebuilds only the app\'s, matches a row by its path, and never writes through a temp file there (A R11-S1)', async () => {
    olderCopy()
    const his = '# My index\n\n- the export work: threads/mark1-export.md\n'
    writeFileSync(join(threads(), 'INDEX.md'), his)
    writeFileSync(join(threads(), 'INDEX.md.tmp'), 'his scratch')
    const reg = registry([plain, { ...build, archived: true }])
    expect(await clearFencedMirrors(reg as never)).toBe(1)
    expect(readFileSync(join(threads(), 'INDEX.md'), 'utf8')).toBe(his)
    // The app's own, whose plain row's files name the old copy: no row's path is a fenced thread's, so it stands.
    writeFileSync(join(threads(), 'plain1-parser.md'), owned('plain1', 'Parser', 'parse'))
    const app = '# Thread index\n\n_Written by the app after every turn._\n\n- 2026-12-01 · implementation · "Parser" · idle · files: .temp-code/threads/mark1-export.md · threads/plain1-parser.md\n'
    writeFileSync(join(threads(), 'INDEX.md'), app)
    vi.mocked(rename).mockClear()
    await clearFencedMirrors(reg as never)
    expect(vi.mocked(rename)).not.toHaveBeenCalled()
    // A row whose path is the fenced thread's: rebuilt, through a fresh temp file; his scratch file is untouched.
    writeFileSync(join(threads(), 'INDEX.md'), `${app}- 2026-11-30 · implementation · "Export" · idle · files: — · threads/mark1-export.md\n`)
    await clearFencedMirrors(reg as never)
    expect(readFileSync(join(threads(), 'INDEX.md'), 'utf8')).not.toContain('mark1-export')
    expect(readFileSync(join(threads(), 'INDEX.md.tmp'), 'utf8')).toBe('his scratch')
  })

  it.skipIf(process.platform === 'win32')('a pipe or a link in the folder is never opened: the index and the boot pass finish (A R11-S4)', async () => {
    olderCopy()
    writeFileSync(join(threads(), 'plain1-parser.md'), owned('plain1', 'Parser', 'parse'))
    execFileSync('mkfifo', [join(threads(), 'pipe.md')])
    const elsewhere = join(dir, 'elsewhere.md')
    writeFileSync(elsewhere, owned('other1', 'Elsewhere', 'x'))
    symlinkSync(elsewhere, join(threads(), 'link.md'))
    const reg = registry([plain, { ...build, archived: true }])
    const inTime = <T,>(work: Promise<T>): Promise<T | 'held'> => Promise.race([work, new Promise<'held'>((r) => setTimeout(() => r('held'), 2_000))])
    try {
      expect(await inTime(clearFencedMirrors(reg as never))).toBe(1)
      const index = readFileSync(join(threads(), 'INDEX.md'), 'utf8')
      expect(index).toContain('threads/plain1-parser.md')
      expect(index).not.toContain('Elsewhere')
      // A pipe where INDEX.md is: the pass neither waits on it nor replaces it.
      rmSync(join(threads(), 'INDEX.md'))
      execFileSync('mkfifo', [join(threads(), 'INDEX.md')])
      writeFileSync(join(threads(), 'mark1-export.md'), owned('mark1', 'Export', 'again'))
      expect(await inTime(clearFencedMirrors(reg as never))).toBe(1)
      expect(files()).toContain('INDEX.md')
    } finally {
      // A reader the old code left waiting on a pipe is let go, so the run can end.
      for (const pipe of ['pipe.md', 'INDEX.md']) {
        try {
          closeSync(openSync(join(threads(), pipe), fsConstants.O_WRONLY | fsConstants.O_NONBLOCK))
        } catch {
          // No reader waiting.
        }
      }
    }
  })

  it('the boot pass lists the rows once, asks each project once, and reads each folder once for all its fenced threads (A R11-S3)', async () => {
    // A later boot: the old copies went at an earlier one, and the folder holds other files.
    mkdirSync(threads(), { recursive: true })
    writeFileSync(join(threads(), 'notes.txt'), 'his own notes')
    const builds = ['mark1', 'mark2', 'mark3'].map((id) => ({ ...build, id, archived: id !== 'mark1' }))
    const reg = registry([plain, ...builds])
    vi.mocked(readdir).mockClear()
    expect(await clearFencedMirrors(reg as never)).toBe(0)
    expect(reg.listRaw).toHaveBeenCalledTimes(1)
    expect(reg.list).not.toHaveBeenCalled()
    expect(reg.getProject).toHaveBeenCalledTimes(1)
    expect(reg.listWorkspaces).toHaveBeenCalledTimes(1)
    expect(vi.mocked(readdir).mock.calls.filter(([path]) => String(path) === threads())).toHaveLength(1)
  })

  it("a far thread's copy is never taken at boot: its fence cannot be known here, and a plain one the app wrote is in use (R2-S2)", async () => {
    const refs = join(dir, '.temp-code', 'refs')
    mkdirSync(refs, { recursive: true })
    // A plain Mac thread he attached (`fenced: false`), written with the app's whole header: no row of it here.
    writeFileSync(join(refs, 'macplain.md'), owned('macplain', 'Parser on the Mac', 'parse'))
    writeFileSync(join(refs, 'plain1.md'), owned('plain1', 'Parser', 'parse'))
    await clearFencedMirrors(registry([plain, build]) as never)
    expect(readdirSync(refs).sort()).toEqual(['macplain.md', 'plain1.md'])
  })

  it('each checkout is cleared on its own: a start there waits for its own, one that refuses is refused alone, a clean one goes (R1-S1)', async () => {
    const [a, b] = [join(dir, 'a'), join(dir, 'b')]
    const builds = [{ ...build, id: 'mark1', projectId: 'pa' }, { ...build, id: 'mark2', projectId: 'pb' }]
    const projects = [{ id: 'pa', cwd: a, workspaceId: 'ws-code' }, { id: 'pb', cwd: b, workspaceId: 'ws-code' }]
    const reg = { ...registry(builds), getProject: (id: string) => projects.find((p) => p.id === id) ?? null, listProjects: () => projects }
    for (const [root, id] of [[a, 'mark1'], [b, 'mark2']]) {
      mkdirSync(join(root, '.temp-code', 'threads'), { recursive: true })
      writeFileSync(join(root, '.temp-code', 'threads', `${id}-export.md`), owned(id, 'Export', 'invoice total 40k'))
    }
    // b's folder refuses the removal.
    chmodSync(join(b, '.temp-code', 'threads'), 0o555)
    const real = vi.mocked(readdir).getMockImplementation()!
    let go!: () => void
    const gate = new Promise<void>((r) => (go = r))
    try {
      // a's first folder read waits for the test: its clearing is still under way.
      // Either checkout can finish its initial stat first.
      vi.mocked(readdir).mockImplementation((async (...args: Parameters<typeof readdir>) => {
        if (String(args[0]) === join(a, '.temp-code', 'threads')) await gate
        return real(...args)
      }) as never)
      const pass = clearFencedMirrors(reg as never)
      // A start while the pass runs waits on its checkout: past its wait, it is refused, naming that checkout.
      expect(await fencedClearOf([a], 10)).toMatch(new RegExp(`^refused: ${a} still holds old Work copies`))
      const waiting = fencedClearOf([a])
      go()
      expect(await waiting).toBeNull()
      expect(existsSync(join(a, '.temp-code', 'threads', 'mark1-export.md'))).toBe(false)
      await pass
      expect(await fencedClearOf([b])).toMatch(new RegExp(`^refused: ${b} holds old Work copies Docket could not clear`))
      // A folder never held, and the clean one, start at once.
      expect(await fencedClearOf([join(dir, 'elsewhere'), a])).toBeNull()
      // b comes right: its next start clears it and goes.
      chmodSync(join(b, '.temp-code', 'threads'), 0o755)
      expect(await fencedClearOf([b])).toBeNull()
      expect(existsSync(join(b, '.temp-code', 'threads', 'mark2-export.md'))).toBe(false)
    } finally {
      go()
      vi.mocked(readdir).mockImplementation(real)
      chmodSync(join(b, '.temp-code', 'threads'), 0o755)
    }
  })

  it("the background backfill's fenced loop costs a refusing folder alone (R1-O8)", async () => {
    olderCopy()
    chmodSync(threads(), 0o555)
    try {
      await expect(backfillMirrors(registry([build]) as never, async () => {})).resolves.toBeUndefined()
    } finally {
      chmodSync(threads(), 0o755)
    }
  })

  it('a code checkout with only marked threads is looked in for old seed copies (A R11-S5)', async () => {
    const refs = join(dir, '.temp-code', 'refs')
    mkdirSync(refs, { recursive: true })
    writeFileSync(join(refs, 'mark1.md'), owned('mark1', 'Export', 'invoice total 40k'))
    await clearFencedMirrors(registry([{ ...build, archived: true }]) as never)
    expect(readdirSync(refs)).toEqual([])
  })
})

