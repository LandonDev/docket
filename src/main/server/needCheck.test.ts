import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { Batches, handleBatch } from './batch'
import * as runner from './needCheck'

function world() {
  const cwd = mkdtempSync(join(tmpdir(), 'needs-you-'))
  const master = { id: 'm', isMaster: true, threadType: 'chat', permission: 'auto', cwd, status: 'watching' } as SessionMeta
  const settings = new Map<string, string>()
  let changed: (m: SessionMeta) => void
  const append = vi.fn()
  const cleared = vi.fn()
  let now = Date.now()
  const engine = (environmentId = 'box', hardware = 'physical') => {
    const b = new Batches({
      environmentId,
      hardware,
      now: () => now,
      needCleared: cleared,
      registry: {
        get: () => master,
        getProject: () => null,
        batchChildren: () => [],
        append,
        onMeta(fn) {
          changed = fn
          return () => {}
        }
      },
      store: {
        getSetting: (k) => settings.get(k) ?? null,
        setSetting: (k, v) => {
          if (v) settings.set(k, v)
        },
        settingsWithPrefix: () => settings
      }
    })
    b.attach()
    return b
  }
  const b = engine()
  return {
    cwd,
    b,
    engine,
    append,
    cleared,
    master,
    tick: (ms: number) => (now += ms),
    change: (patch: Partial<SessionMeta>) => changed(Object.assign(master, patch)),
    raise: (check: string) => b.needsYouTool(master, { title: 'Sign in', check }),
    close: () => {
      b.dispose()
      rmSync(cwd, { recursive: true, force: true })
    }
  }
}

describe('the local check for a need', () => {
  it('runs in the thread folder, keeps a nonzero result and clears only the met item after restart', async () => {
    const w = world()
    onTestFinished(w.close)
    expect(w.raise('test -f signed-in')).toMatch(/^raised/)
    w.b.needsYouTool(w.master, { title: 'Publish' })
    expect(JSON.stringify(w.b.get('m'))).not.toContain('signed-in')
    expect(JSON.stringify(w.b.peek('m'))).not.toContain('signed-in')
    await w.b.checkNeeds()
    expect(w.b.get('m').needs).toHaveLength(2)
    w.b.dispose()
    const next = w.engine()
    onTestFinished(() => next.dispose())
    writeFileSync(join(w.cwd, 'signed-in'), '')
    await Promise.all([next.checkNeeds(), next.checkNeeds()])
    expect(next.get('m').needs?.map((n) => n.title)).toEqual(['Publish'])
    expect(w.cleared).toHaveBeenCalledOnce()
    const wake = next.needNews('m')!
    expect(wake.text).toMatch(/cleared.*Sign in/)
    expect(next.needNews('m')?.text).toEqual(wake.text)
    wake.heard()
    expect(next.needNews('m')?.text).not.toContain('Sign in')
    expect(w.append).toHaveBeenCalledWith('m', expect.objectContaining({ message: expect.stringContaining('Sign in') }))
  })
  it.each([{ archived: true }, { isMaster: false }, { parentId: 'parent' }])('clears on %j and never runs, even after restore', async (patch) => {
    const w = world()
    onTestFinished(w.close)
    w.raise('touch ran')
    w.change(patch)
    expect(w.b.get('m').needs).toEqual([])
    expect(w.raise('touch ran')).toMatch(/^refused/)
    w.change({ archived: false, isMaster: true, parentId: null })
    await w.b.checkNeeds()
    expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
  })
  it.each([
    { permission: 'safe' },
    { permission: 'edits' },
    { scope: 'work' },
    { linkFrom: { by: 'thread', projectSector: 'a' } },
    { projectPress: true },
    { farStarter: 'project' },
    { agentType: 'reviewer' },
    { threadRules: { conduct: { selfShell: false } } }
  ])('refuses and revokes a command on %j', async (patch) => {
    const w = world()
    onTestFinished(w.close)
    w.raise('touch ran')
    w.change(patch as Partial<SessionMeta>)
    expect(w.raise('touch forbidden')).toMatch(/^refused/)
    w.change({
      permission: 'auto',
      scope: 'code',
      linkFrom: undefined,
      projectPress: undefined,
      farStarter: undefined,
      agentType: 'orchestrator',
      threadRules: null
    })
    await w.b.checkNeeds()
    expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
    expect(w.b.get('m').needs).toHaveLength(1)
  })
  it.each([
    ['mac', 'physical'],
    ['box', 'other-hardware'],
    ['box', '']
  ])('rejects copied checks on %s with stamp %s', async (host, stamp) => {
    const w = world()
    onTestFinished(w.close)
    w.raise('touch ran')
    w.b.dispose()
    const other = w.engine(host, stamp)
    if (!stamp) expect(other.needsYouTool(w.master, { title: 'x', check: 'true' })).toMatch(/^refused/)
    onTestFinished(() => other.dispose())
    await other.checkNeeds()
    expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
  })
  it('kills a hung process group and discards output', async () => {
    const w = world()
    onTestFinished(w.close)
    const met = await runner.runNeedCheck(
      'm',
      { cwd: w.cwd, host: 'box', hardware: 'physical', command: "trap '' TERM; (sleep 1; touch escaped) & wait" },
      new AbortController().signal,
      250
    )
    expect(met).toBe('timeout')
    await new Promise((resolve) => setTimeout(resolve, 1100))
    expect(existsSync(join(w.cwd, 'escaped'))).toBe(false)
  })
  it('cancels an in-flight check on dismissal without clearing a replacement', async () => {
    const w = world()
    onTestFinished(w.close)
    w.raise('sleep 5')
    const pending = w.b.checkNeeds()
    w.b.clearNeed('m', w.b.get('m').needs![0].id)
    w.raise('exit 0')
    await pending
    expect(w.b.get('m').needs).toHaveLength(1)
    expect(w.append).not.toHaveBeenCalled()
  })
})

it('revokes a check on a folder change even if the master moves back', async () => {
  const w = world()
  onTestFinished(w.close)
  w.raise('touch ran')
  w.change({ cwd: tmpdir() })
  w.change({ cwd: w.cwd })
  await w.b.checkNeeds()
  expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
  expect(w.b.get('m').needs).toHaveLength(1)
})

it('expires the item before its check can run', async () => {
  const w = world()
  onTestFinished(w.close)
  w.b.needsYouTool(w.master, { title: 'Sign in', check: 'touch ran', expiresInMinutes: 1 })
  w.tick(60_000)
  await w.b.checkNeeds()
  expect(w.b.get('m').needs).toEqual([])
  expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
})

it('keeps the request but drops even an unexpired command at 24 hours across restart', async () => {
  const w = world()
  onTestFinished(w.close)
  w.raise('touch ran')
  w.b.needsYouTool(w.master, { title: 'Publish', check: 'touch ran', expiresInMinutes: 1500 })
  w.b.dispose()
  w.tick(86_400_000)
  const next = w.engine()
  onTestFinished(() => next.dispose())
  await next.checkNeeds()
  expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
  expect(next.get('m').needs).toHaveLength(2)
  expect(next.needNews('m')?.text).toContain('Publish')
})

it.each(['timeout', 'launch error'] as const)('stops after the third %s across a restart and tells the master once', async (result) => {
  const w = world()
  onTestFinished(w.close)
  const run = vi.spyOn(runner, 'runNeedCheck').mockResolvedValue(result)
  onTestFinished(() => run.mockRestore())
  w.raise('test -f signed-in')
  await w.b.checkNeeds()
  await w.b.checkNeeds()
  expect(w.b.needNews('m')?.text).not.toContain('three errors')
  w.b.dispose()
  const next = w.engine()
  onTestFinished(() => next.dispose())
  await next.checkNeeds()
  await next.checkNeeds()
  expect(run).toHaveBeenCalledTimes(3)
  const news = next.needNews('m')!
  expect(news.text).toContain(result === 'timeout' ? 'timed out' : 'could not start')
  news.heard()
  expect(next.needNews('m')?.text).not.toContain('three errors')
  expect(next.get('m').needs).toHaveLength(1)
})

it('logs each run on one line with an 80-character command prefix and no output', async () => {
  const w = world()
  onTestFinished(w.close)
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  onTestFinished(() => log.mockRestore())
  w.raise('echo "$PWD"\nexit 8 # ' + 'x'.repeat(80) + 'tail')
  for (let n = 0; n < 4; n++) await w.b.checkNeeds()
  const lines = log.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith('[need-check]'))
  expect(lines).toHaveLength(4)
  expect(lines[0]).toContain('thread=m item=' + w.b.get('m').needs![0].id)
  expect(lines[0]).toMatch(/echo .*exit 8 \d+ms$/)
  expect(lines[0]).not.toContain(w.cwd)
  expect(lines[0]).not.toContain('tail')
  expect(lines[0]).not.toContain('\n')
})

it('only adds the command to private board answers and deltas, without touching the shared item', async () => {
  const w = world()
  onTestFinished(w.close)
  w.b.needsYouTool(w.master, { title: 'Sign in', detail: 'On this Mac', check: 'test -f signed-in' })
  const get = (desktop: boolean) => handleBatch(
    { id: '1', method: 'batch.board', params: { masterId: 'm' } } as never, w.b,
    { batchChildren: () => [] }, undefined, undefined, undefined, desktop ? s => w.b.desktopBoard(s) : undefined
  )
  const shared = w.b.get('m')
  const shown = 'On this Mac — Check runs test -f signed-in'
  expect(JSON.stringify(await get(true))).toContain(shown)
  expect(w.b.desktopBoard(shared).needs?.[0].detail).toBe(shown)
  expect(shared.needs?.[0].detail).toBe('On this Mac')
  expect(JSON.stringify(await get(false))).not.toContain('signed-in')
  expect(w.b.needNews('m')?.text).not.toContain('signed-in')
  w.tick(86_400_000)
  expect(JSON.stringify(await get(true))).not.toContain('signed-in')
})
