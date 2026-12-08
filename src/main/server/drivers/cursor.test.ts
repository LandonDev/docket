import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { SendStoodDown } from './types'

/** Every cursor-agent process spawned, and a slash expansion held until a test lets it go. */
const spawned: string[][] = []
const expansion: { held: Promise<void> | null } = { held: null }

vi.mock('./binaries', () => ({ resolveBinary: async () => '/fake/cursor-agent', harnessEnv: async () => ({}) }))
vi.mock('../childPriority', () => ({
  spawnLowered: () => (_file: string, args: string[]) => {
    spawned.push(args)
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true, pid: 1 })
    return proc
  }
}))
vi.mock('../slash', () => ({
  expandSlashRefs: async (_provider: string, _cwd: string, text: string) => {
    if (expansion.held) await expansion.held
    return text
  }
}))

const { cursorDriver } = await import('./cursor')

const session = { id: 'cur-1', cwd: '/repo', provider: 'cursor', model: 'auto', reasoning: 'medium', permission: 'auto', nativeId: null } as unknown as SessionMeta

describe('the cursor driver and the last check', () => {
  it('a host send reads its last check at the process spawn: his Pause during the slash expansion spawns nothing and says nothing running (R27-S2)', async () => {
    const events: AgentEvent[] = []
    const handle = await cursorDriver.start({ session, emit: (e) => events.push(e), setNativeId: () => {}, requestApproval: async () => true })
    let release = (): void => {}
    expansion.held = new Promise<void>((r) => (release = r))
    let paused = false
    const outcome = handle.send('<host-restarted>go on</host-restarted>', [], { still: () => !paused }).then(
      () => 'sent',
      (err: unknown) => (err instanceof SendStoodDown ? 'stood down' : String(err))
    )
    // His Pause while the lookup is out: there is no process to kill yet.
    paused = true
    handle.interrupt()
    release()
    expect(await outcome).toBe('stood down')
    expect(spawned).toEqual([])
    expect(events.some((e) => e.type === 'status' && e.status === 'running')).toBe(false)
  })
})
