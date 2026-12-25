import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { endGroup, END_GRACE_MS } from './endGroup'

const gone = (): never => {
  throw Object.assign(new Error('no such process'), { code: 'ESRCH' })
}

describe('ending a proof’s child', () => {
  it('returns as soon as the group is gone', async () => {
    const sent: [number, string | number][] = []
    let slept = 0
    const how = await endGroup({ pid: 40 }, {
      kill: (pid, s) => {
        sent.push([pid, s])
        if (s === 0 && slept >= 50) gone()
      },
      sleep: async (ms) => void (slept += ms)
    })
    expect(how).toBe('gone')
    expect(slept).toBe(50)
    expect(sent.map(([, s]) => s)).toEqual(['SIGTERM', 0, 0])
    expect(new Set(sent.map(([pid]) => pid))).toEqual(new Set([-40]))
  })

  it('kills what is left when the grace ends', async () => {
    const sent: (string | number)[] = []
    let slept = 0
    expect(await endGroup({ pid: 40 }, { kill: (_, s) => void sent.push(s), sleep: async (ms) => void (slept += ms) })).toBe('killed')
    expect(slept).toBe(END_GRACE_MS)
    expect(sent.at(-1)).toBe('SIGKILL')
  })

  it('has nothing to do for a child that never started or is gone', async () => {
    expect(await endGroup(undefined)).toBe('gone')
    expect(await endGroup({ pid: 40 }, { kill: gone })).toBe('gone')
  })

  it.skipIf(process.platform === 'win32')('ends a real group, one that ignores SIGTERM too', async () => {
    const quick = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    expect(await endGroup(quick)).toBe('gone')
    const stubborn = spawn('sh', ['-c', "trap '' TERM; echo up; while :; do sleep 0.05; done"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
    await new Promise((r) => stubborn.stdout.once('data', r))
    const exit = new Promise((r) => stubborn.once('exit', (_, s) => r(s)))
    expect(await endGroup(stubborn, { graceMs: 100 })).toBe('killed')
    expect(await exit).toBe('SIGKILL')
  })
})
