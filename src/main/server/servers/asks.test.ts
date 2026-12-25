import type { ServerRun, ServerWait } from '@shared/contract-servers'
import { describe, expect, it } from 'vitest'
import { askLine, askOf, endedLine, ServerAsks } from './asks'
import { runWord } from './toolText'

const state = { servers: [{ id: 'server_a', name: 'web-1' }] } as unknown as Parameters<typeof askLine>[1]
const ask = (o: Partial<ServerWait>) => {
  const wait: ServerWait = { id: 'wait_1', act: 'run', serverIds: ['server_a'], exactly: 'uptime', sessionId: 't1', askedAt: 1, ...o }
  return { wait, line: askLine(wait, state) }
}

describe('askOf: what a phone may answer from the notice', () => {
  it('is an act the notice shows whole, and his one-time yes', () => {
    expect(askOf(ask({}))).toBe('wait_1')
    expect(askOf(ask({ act: 'owner', serverIds: [], exactly: 'Restart web-1 now?' }))).toBe('wait_1')
  })
  it('is never a password, nor words that are cut, folded or that hide', () => {
    expect(askOf(ask({ act: 'secret', of: { at: 'server', id: 'server_a' }, exactly: 'Password for root' }))).toBeUndefined()
    expect(askOf(ask({ exactly: 'x'.repeat(400) }))).toBeUndefined()
    expect(askOf(ask({ exactly: 'uptime\nrm -rf /srv' }))).toBeUndefined()
    expect(askOf(ask({ exactly: 'cat <in >out' }))).toBeUndefined()
    expect(askOf(ask({ exactly: 's\u0443stemctl stop nginx' }))).toBeUndefined()
    expect(askOf(ask({ act: 'write', exactly: '/etc/motd\n+hello' }))).toBeUndefined()
  })
  it('goes with the notice of a new wait', () => {
    const raised: (string | undefined)[][] = []
    const asks = new ServerAsks({ raise: (...a) => void raised.push(a), mark: () => {} })
    asks.set([])
    asks.set([ask({})])
    expect(raised).toEqual([['t1', 'Run on web-1: uptime', 'wait_1']])
  })
})

describe('a command that was stopped and may still run', () => {
  it('is told to its thread as such, and as stopped alone where it ended', () => {
    const run = { id: 'run_1', serverId: 'server_a', command: 'sleep 9', state: 'stopped', waitId: null, exit: null, signal: null, error: 'It may still run there.', startedAt: 0, endedAt: 4000 } as unknown as ServerRun
    expect(runWord(run)).toBe('stopped, 4.0 s: It may still run there')
    expect(runWord({ ...run, error: null })).toBe('stopped, 4.0 s')
    expect(endedLine({ runs: [run], transfer: null }, state)).toContain('ended: was stopped: It may still run there. Its output')
  })
})
