import { afterEach, describe, expect, it, vi } from 'vitest'
import { forwardKey, lookPorts, lookPortsOf, lookPortsSource, refreshLookPorts, rowHost, setLookPorts, setLookWithdraw, type LookListener, withdrawLookEndpoint } from './lookPorts'

afterEach(() => setLookPorts(null))

const row = (id: string, port: number | string, pid: number | null | undefined, over: { removedAt?: number | null; sessionId?: string } = {}) => ({ id, identifier: String(port), sessionId: over.sessionId ?? 's1', pid, removedAt: over.removedAt })
const on = (port: number, pid: number, address: string): LookListener => ({ port, pid, address })

describe('the ports a look may run live at (lookPortsOf)', () => {
  it("is a row whose own process listens on the port now, keyed by the row and that process, filed under its thread", () => {
    expect(lookPortsOf([row('r1', 5173, 100, { sessionId: 'proto' })], [on(5173, 100, '127.0.0.1')], [])).toEqual([{ port: 5173, host: '127.0.0.1', key: 'row-r1-100', sessionId: 'proto' }])
  })

  it('is no row with no pid, a row gone, a row whose pid does not listen there, or a row that names no port', () => {
    const listeners = [on(5173, 100, '127.0.0.1'), on(6006, 200, '127.0.0.1')]
    expect(lookPortsOf([row('r1', 5173, null), row('r1b', 5173, undefined), row('r2', 6006, 200, { removedAt: 9 }), row('r3', 5173, 300), row('r4', 'web', 100)], listeners, [])).toEqual([])
    // Its pid listens, but on another port.
    expect(lookPortsOf([row('r5', 5174, 100)], listeners, [])).toEqual([])
  })

  it.each(['0.0.0.0', '*', '[::]'])("is not a row on 127.0.0.1 with a stranger on %s on the same port", (address) => {
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 100, '127.0.0.1'), on(5173, 999, address)], [])).toEqual([])
  })

  it('is not a row on [::1] with a stranger on [::]', () => {
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 100, '[::1]'), on(5173, 999, '[::]')], [])).toEqual([])
  })

  it('a row on [::1] alone is reached at [::1]', () => {
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 100, '[::1]')], [])).toEqual([{ port: 5173, host: '[::1]', key: 'row-r1-100', sessionId: 's1' }])
  })

  it('a row on 127.0.0.1 with a stranger on [::1] alone is still reached at 127.0.0.1', () => {
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 100, '127.0.0.1'), on(5173, 999, '[::1]')], [])).toEqual([{ port: 5173, host: '127.0.0.1', key: 'row-r1-100', sessionId: 's1' }])
  })

  it("a stranger on another interface's address is out of reach of loopback", () => {
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 100, '127.0.0.1'), on(5173, 999, '192.168.1.4')], [])).toHaveLength(1)
  })

  it("a worker under the row's process sharing its socket is the row's own; one under another root is not", () => {
    const parents = new Map([
      [101, 100],
      [102, 101],
      [500, 400],
    ])
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 100, '127.0.0.1'), on(5173, 102, '0.0.0.0')], [], [], parents)).toEqual([{ port: 5173, host: '127.0.0.1', key: 'row-r1-100', sessionId: 's1' }])
    // The row's own pid need not be a listener when its worker is.
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 101, '127.0.0.1')], [], [], parents)).toHaveLength(1)
    expect(lookPortsOf([row('r1', 5173, 100)], [on(5173, 100, '127.0.0.1'), on(5173, 500, '*')], [], [], parents)).toEqual([])
  })

  it('a forward is its Mac port on 127.0.0.1, keyed by the forward and its port; one with no port is none', () => {
    expect(
      lookPortsOf(
        [],
        [],
        [
          { id: 'box-f1', macPort: 5174, sessionId: 'proto' },
          { id: 'box-f2', macPort: null, sessionId: 'proto' },
          { id: 'dev', macPort: 5175, sessionId: null },
        ],
      ),
    ).toEqual([
      { port: 5174, host: '127.0.0.1', key: 'fwd-box-f1-5174', sessionId: 'proto' },
      { port: 5175, host: '127.0.0.1', key: 'fwd-dev-5175', sessionId: null },
    ])
  })

  it("is never one of the app's own ports, whatever a row or a forward says", () => {
    const listeners = [on(8787, 100, '127.0.0.1'), on(5173, 100, '127.0.0.1')]
    expect(lookPortsOf([row('r1', 8787, 100), row('r2', 5173, 100)], listeners, [{ id: 'f', macPort: 7677, sessionId: 's1' }], [8787, 7677, null, undefined])).toEqual([{ port: 5173, host: '127.0.0.1', key: 'row-r2-100', sessionId: 's1' }])
  })
})

describe('rowHost', () => {
  it('answers null when the process is not on the port at all', () => {
    expect(rowHost(5173, 100, [])).toBeNull()
    expect(rowHost(5173, 100, [on(5173, 100, '192.168.1.4')])).toBeNull()
  })
})

describe('the source the fence reads (lookPortsSource)', () => {
  const deps = (over: Partial<Parameters<typeof lookPortsSource>[0]> = {}) => {
    const scan = vi.fn(async () => ({ listeners: [on(5173, 100, '127.0.0.1')] as LookListener[], parents: new Map<number, number>() }))
    return { rows: () => [row('r1', 5173, 100)], forwards: () => [{ id: 'f', macPort: 5180, sessionId: 's1' }], own: () => [], scan, ...over }
  }

  it('reads nothing until refreshed, then what the last refresh found', async () => {
    const d = deps()
    const src = lookPortsSource(d)
    expect(src.read()).toEqual([])
    await src.refresh()
    expect(d.scan).toHaveBeenCalledTimes(1)
    expect(src.read().map((p) => p.key)).toEqual(['row-r1-100', 'fwd-f-5180'])
  })

  it('scans only when there are rows and listeners is not false; else the rows keep what the last scan said', async () => {
    const empty = deps({ rows: () => [] })
    await lookPortsSource(empty).refresh()
    expect(empty.scan).not.toHaveBeenCalled()
    const d = deps()
    const src = lookPortsSource(d)
    await src.refresh({ listeners: false })
    expect(d.scan).not.toHaveBeenCalled()
    // No scan yet: the row has no listener to stand on; the forward stands.
    expect(src.read().map((p) => p.key)).toEqual(['fwd-f-5180'])
    await src.refresh({ listeners: true })
    await src.refresh({ listeners: false })
    expect(d.scan).toHaveBeenCalledTimes(1)
    expect(src.read().map((p) => p.key)).toEqual(['row-r1-100', 'fwd-f-5180'])
  })

  it('a failed scan leaves no row standing', async () => {
    const d = deps()
    const src = lookPortsSource(d)
    await src.refresh()
    expect(src.read().map((p) => p.key)).toContain('row-r1-100')
    vi.mocked(d.scan as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('ss: not found'))
    await src.refresh()
    expect(src.read().map((p) => p.key)).toEqual(['fwd-f-5180'])
  })

  it('a new pid on the same row is a new key', async () => {
    let pid = 100
    const d = deps({ rows: () => [row('r1', 5173, pid)], scan: vi.fn(async () => ({ listeners: [on(5173, pid, '127.0.0.1')], parents: new Map<number, number>() })) })
    const src = lookPortsSource(d)
    await src.refresh()
    expect(src.read()[0].key).toBe('row-r1-100')
    pid = 200
    await src.refresh()
    expect(src.read()[0].key).toBe('row-r1-200')
  })
})

describe('lookPorts and refreshLookPorts', () => {
  it('are empty with no source, and with a source that throws', async () => {
    expect(lookPorts()).toEqual([])
    await expect(refreshLookPorts()).resolves.toBeUndefined()
    setLookPorts({
      read: () => {
        throw new Error('closed')
      },
      refresh: async () => {},
    })
    expect(lookPorts()).toEqual([])
  })

  it('read the source set, and refresh it with the options given', async () => {
    const refresh = vi.fn(async () => {})
    setLookPorts({ read: () => [{ port: 5173, host: '127.0.0.1', key: 'row-r1-100', sessionId: 's1' }], refresh })
    expect(lookPorts()).toEqual([{ port: 5173, host: '127.0.0.1', key: 'row-r1-100', sessionId: 's1' }])
    await refreshLookPorts({ listeners: false })
    expect(refresh).toHaveBeenCalledWith({ listeners: false })
  })
})

describe("a look's way to an endpoint", () => {
  afterEach(() => setLookWithdraw(null))

  it('is withdrawn by the one the window registered, by the key a forward is listed under', async () => {
    const asked: string[] = []
    let confirmed = false
    setLookWithdraw(async (key) => {
      asked.push(key)
      return confirmed
    })
    expect(await withdrawLookEndpoint(forwardKey('box-r1', 5180))).toBe(false)
    confirmed = true
    expect(await withdrawLookEndpoint(forwardKey('box-r1', 5180))).toBe(true)
    asked.pop()
    expect(asked).toEqual(['fwd-box-r1-5180'])
    expect(lookPortsOf([], [], [{ id: 'box-r1', macPort: 5180, sessionId: 's1' }])[0].key).toBe('fwd-box-r1-5180')
  })

  it('is confirmed at once with no window to ask', async () => {
    await expect(withdrawLookEndpoint('fwd-x-1')).resolves.toBe(true)
  })
})
