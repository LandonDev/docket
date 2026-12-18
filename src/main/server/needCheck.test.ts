import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { Batches } from './batch'
import { runNeedCheck } from './needCheck'

function world() {
  const cwd = mkdtempSync(join(tmpdir(), 'needs-you-'))
  const master = { id: 'm', isMaster: true, threadType: 'chat', permission: 'auto', cwd, status: 'watching' } as SessionMeta
  const settings = new Map<string, string>()
  let changed: (m: SessionMeta) => void
  const append = vi.fn()
  const cleared = vi.fn()
  const engine = (environmentId = 'box') => {
    const b = new Batches({
      environmentId,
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
  it.each([{ archived: true }, { isMaster: false }])('clears on %j and never runs, even after restore', async (patch) => {
    const w = world()
    onTestFinished(w.close)
    w.raise('touch ran')
    w.change(patch)
    expect(w.b.get('m').needs).toEqual([])
    w.change({ archived: false, isMaster: true })
    await w.b.checkNeeds()
    expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
  })
  it.each([
    { permission: 'safe' },
    { permission: 'edits' },
    { scope: 'work' },
    { linkFrom: { by: 'thread', projectSector: 'a' } },
    { projectPress: true },
    { agentType: 'reviewer' },
    { threadRules: { conduct: { selfShell: false } } }
  ])('refuses and revokes a command on %j', async (patch) => {
    const w = world()
    onTestFinished(w.close)
    w.raise('touch ran')
    w.change(patch as Partial<SessionMeta>)
    expect(w.raise('touch forbidden')).toMatch(/^refused/)
    w.change({ permission: 'auto', scope: 'code', linkFrom: undefined, projectPress: undefined, agentType: 'orchestrator', threadRules: null })
    await w.b.checkNeeds()
    expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
    expect(w.b.get('m').needs).toHaveLength(1)
  })
  it('does not run a copied command on a different host', async () => {
    const w = world()
    onTestFinished(w.close)
    w.raise('touch ran')
    w.b.dispose()
    const other = w.engine('mac')
    onTestFinished(() => other.dispose())
    await other.checkNeeds()
    expect(existsSync(join(w.cwd, 'ran'))).toBe(false)
  })
  it('kills a hung process group and discards output', async () => {
    const w = world()
    onTestFinished(w.close)
    const met = await runNeedCheck(
      'm',
      { cwd: w.cwd, host: 'box', command: "trap '' TERM; (sleep 1; touch escaped) & wait" },
      new AbortController().signal,
      250
    )
    expect(met).toBe(false)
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
