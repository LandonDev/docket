import { describe, expect, it } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import { ThreadForwardRelay } from './threadForward'

const BOX = 'env_box'
const MINI = 'env_mini'
const LAPTOP = 'env_laptop'
const GIVER = 'env_giver'
const PC = 'env_pc'

const caller = (env: string) => ({ environmentId: env, sessionId: 'asker-thread', title: 'T', permission: 'auto' as const })
const startArgs = { threadType: 'chat', provider: 'claude', firstMessage: 'hi', cwd: '/x', workRoot: '/' }

function setup() {
  const settings = new Map<string, string>()
  const kinds: Record<string, HostKind> = { [MINI]: 'own', [LAPTOP]: 'own', [GIVER]: 'giver', [PC]: 'given' }
  const up = new Set([MINI, LAPTOP, GIVER, PC])
  const calls: { host: string; method: string; params: Record<string, unknown> }[] = []
  let made = 0
  const relay = new ThreadForwardRelay({
    environmentId: BOX,
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
    kindOf: (id) => kinds[id] ?? null,
    links: {
      refusal: (id) => (up.has(id) ? null : `host offline: ${id} has no live link to this host`),
      call: async <T,>(host: string, method: string, params: unknown): Promise<T> => {
        if (!up.has(host)) throw new Error('offline')
        calls.push({ host, method, params: params as Record<string, unknown> })
        return (method === 'thread.start' || method === 'thread.spawn' ? { sessionId: `t${++made}` } : { ok: true }) as T
      }
    },
    log: () => {}
  })
  return { relay, settings, kinds, up, calls }
}

describe('ThreadForwardRelay (the box carries a call between his computers, lane E4)', () => {
  it('carries a start with the asker named, keeps who asked, and lets the asker reach only that thread', async () => {
    const { relay, calls } = setup()
    const started = (await relay.forward(LAPTOP, { target: MINI, method: 'thread.start', params: { caller: caller(LAPTOP), args: startArgs } })) as { sessionId: string }
    expect(calls[0]).toMatchObject({ host: MINI, method: 'thread.start', params: { forwarded: { environmentId: LAPTOP, kind: 'own' } } })
    expect(relay.askerOf(MINI, started.sessionId)).toBe(LAPTOP)
    await relay.forward(LAPTOP, { target: MINI, method: 'thread.wait', params: { caller: caller(LAPTOP), args: { sessionId: started.sessionId } } })
    expect(calls.at(-1)?.method).toBe('thread.wait')
    // Another of his computers does not reach it, nor any thread the box carried nothing for.
    await expect(relay.forward(GIVER, { target: MINI, method: 'thread.send', params: { caller: caller(GIVER), args: { sessionId: started.sessionId, message: 'x' } } })).rejects.toThrow('not a thread this computer started')
    await expect(relay.forward(LAPTOP, { target: MINI, method: 'thread.list', params: { caller: caller(LAPTOP), args: { sessionIds: [started.sessionId, 'mine-there'] } } })).rejects.toThrow('mine-there')
  })

  it('refuses a given asker or target, the asker itself, the box, a caller naming another computer, and a second hop', async () => {
    const { relay, calls } = setup()
    const start = (asker: string, target: string, extra: Record<string, unknown> = {}) =>
      relay.forward(asker, { target, method: 'thread.start', params: { caller: caller(asker), args: startArgs, ...extra } })
    await expect(start(PC, MINI)).rejects.toThrow('only his own computers')
    await expect(start(LAPTOP, PC)).rejects.toThrow('given computer')
    await expect(start(LAPTOP, LAPTOP)).rejects.toThrow('itself')
    await expect(start(LAPTOP, BOX)).rejects.toThrow('own link')
    await expect(start('env_unknown', MINI)).rejects.toThrow('does not know this computer')
    await expect(relay.forward(LAPTOP, { target: MINI, method: 'thread.start', params: { caller: caller(MINI), args: startArgs } })).rejects.toThrow('another computer as its caller')
    await expect(start(LAPTOP, MINI, { forwarded: { environmentId: GIVER, kind: 'giver' } })).rejects.toThrow('goes no further')
    await expect(relay.forward(LAPTOP, { target: MINI, method: 'thread.join', params: { caller: caller(LAPTOP), args: {} } })).rejects.toThrow('not carried')
    await expect(start(LAPTOP, MINI, { args: { ...startArgs, work: { kind: 'probe' } } })).rejects.toThrow('Work ask')
    expect(calls).toHaveLength(0)
  })

  it('a target out of reach reads as offline to the asker', async () => {
    const { relay, up } = setup()
    up.delete(MINI)
    await expect(relay.forward(LAPTOP, { target: MINI, method: 'thread.start', params: { caller: caller(LAPTOP), args: startArgs } })).rejects.toThrow(/^host offline: .*the box/)
  })

  it('a start under its caller id keeps the id before the call, so a resend reaches it and no other computer takes it', async () => {
    const { relay } = setup()
    const params = (env: string) => ({ caller: caller(env), args: { ...startArgs, childId: 'kid1' } })
    await relay.forward(LAPTOP, { target: MINI, method: 'thread.start', params: params(LAPTOP) })
    expect(relay.askerOf(MINI, 'kid1')).toBe(LAPTOP)
    await relay.forward(LAPTOP, { target: MINI, method: 'thread.start', params: params(LAPTOP) })
    await expect(relay.forward(GIVER, { target: MINI, method: 'thread.start', params: params(GIVER) })).rejects.toThrow("another computer's thread")
  })

  it('a report hops back once, only to the asker of a carried thread; a settle for an asker away waits on the box', async () => {
    const { relay, calls, up } = setup()
    const { sessionId } = (await relay.forward(LAPTOP, { target: MINI, method: 'thread.start', params: { caller: caller(LAPTOP), args: startArgs } })) as { sessionId: string }
    const settle = { from: MINI, sessionId, parentSessionId: null, title: 'T', status: 'idle' }
    await relay.forward(MINI, { target: LAPTOP, method: 'crossHost.settled', params: settle })
    expect(calls.at(-1)).toMatchObject({ host: LAPTOP, method: 'crossHost.settled', params: settle })
    // Not to another computer, not about a thread the box did not carry, not in another's name.
    await expect(relay.forward(MINI, { target: GIVER, method: 'crossHost.settled', params: settle })).rejects.toThrow('did not start that thread')
    await expect(relay.forward(MINI, { target: LAPTOP, method: 'crossHost.settled', params: { ...settle, sessionId: 'other' } })).rejects.toThrow('did not start that thread')
    await expect(relay.forward(GIVER, { target: LAPTOP, method: 'crossHost.settled', params: settle })).rejects.toThrow('names another computer')
    // The asker is away: the settle is kept, the newest per thread, and goes when it registers again.
    up.delete(LAPTOP)
    const before = calls.length
    expect(await relay.forward(MINI, { target: LAPTOP, method: 'crossHost.settled', params: { ...settle, status: 'running' } })).toEqual({ ok: true })
    expect(await relay.forward(MINI, { target: LAPTOP, method: 'crossHost.settled', params: settle })).toEqual({ ok: true })
    await expect(relay.forward(MINI, { target: LAPTOP, method: 'crossHost.landing', params: { ...settle, masterId: 'm' } })).rejects.toThrow(/^host offline/)
    expect(calls).toHaveLength(before)
    await relay.registered(LAPTOP)
    expect(calls).toHaveLength(before)
    up.add(LAPTOP)
    await relay.registered(LAPTOP)
    expect(calls.slice(before)).toEqual([{ host: LAPTOP, method: 'crossHost.settled', params: settle }])
    await relay.registered(LAPTOP)
    expect(calls.slice(before)).toHaveLength(1)
  })
})
