import { describe, expect, it, vi } from 'vitest'
import { call, patiently, pollApi, type Fetch, type Result } from './api'
import { fragmentOf, keepCells, keepSentTo, keepToken, placeOf, sentTo, tokenFor, unsavedCells, withReturn } from './keep'
import { Saver, type SaveState } from './save'

const reply = (status: number, body: unknown): Response => ({ ok: status < 400, status, json: async () => (body === undefined ? Promise.reject(new Error('no body')) : body) }) as Response

describe('the client', () => {
  it('sends the credential, JSON and no cookies, to its own origin', async () => {
    const seen: { url: string; init: RequestInit }[] = []
    const f: Fetch = async (url, init) => (seen.push({ url, init }), reply(200, { ok: true, savedAt: 5 }))
    const got = await pollApi('Ab3dEf6hIj9kLm0p', f).answer({ kind: 's', value: 'tok' }, '0110')
    expect(got).toEqual({ ok: true, value: { ok: true, savedAt: 5 } })
    expect(seen[0]!.url).toBe('/m/poll/Ab3dEf6hIj9kLm0p/answer')
    expect(seen[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', body: '{"cells":"0110"}' })
    expect((seen[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer s:tok')
    expect((seen[0]!.init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('sends his Preview’s ticket on the first read alone', async () => {
    const seen: RequestInit[] = []
    const f: Fetch = async (_url, init) => (seen.push(init), reply(200, { kind: 'poll', state: 'closed', title: 't', owner: { name: 'L', face: false }, job: 'j', nonce: 'n' }))
    const T = 'T'.repeat(43)
    await pollApi('x'.repeat(16), f).front(T)
    await pollApi('x'.repeat(16), f).front()
    expect((seen[0]!.headers as Record<string, string>).Authorization).toBe(`Bearer t:${T}`)
    expect((seen[1]!.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('hands a refusal back as a value, its field and its numbers kept', async () => {
    const f: Fetch = async () => reply(400, { ok: false, code: 'gate', message: 'Use your example.edu address.', field: 'email' })
    expect(await pollApi('x'.repeat(16), f).enter({ name: 'Ada', nonce: 'n' })).toEqual({ ok: false, code: 'gate', message: 'Use your example.edu address.', field: 'email', status: 400 })
    const wrong: Fetch = async () => reply(400, { ok: false, code: 'wrong-code', message: 'That code is not right.', left: 3 })
    expect(await pollApi('x'.repeat(16), wrong).code({ kind: 's', value: 't' }, '123456')).toMatchObject({ ok: false, code: 'wrong-code', left: 3 })
  })

  it('says a 404 is nothing here, and a broken answer is the service’s failure', async () => {
    expect(await call('GET', '/m/poll/x', { fetch: async () => reply(404, { error: 'nope' }) })).toMatchObject({ ok: false, code: 'gone', status: 404 })
    expect(await call('GET', '/m/poll/x', { fetch: async () => reply(502, undefined) })).toMatchObject({ ok: false, code: 'server', status: 502 })
    expect(await call('GET', '/m/poll/x', { fetch: async () => reply(200, undefined) })).toMatchObject({ ok: false, code: 'server' })
  })

  it('reads no answer as the network, and asks a GET once more', async () => {
    const f = vi.fn<Fetch>(async () => Promise.reject(new TypeError('Failed to fetch')))
    expect(await pollApi('x'.repeat(16), f).front()).toMatchObject({ ok: false, code: 'network', status: 0 })
    expect(f).toHaveBeenCalledTimes(2)
    f.mockClear()
    await pollApi('x'.repeat(16), f).answer({ kind: 'r', value: 'k' }, '0')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('gives up after its deadline', async () => {
    const f: Fetch = (_url, init) => new Promise((_ok, fail) => init.signal!.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError'))))
    expect(await call('POST', '/m/code', { fetch: f, body: {}, deadline: 20 })).toMatchObject({ ok: false, code: 'network' })
  })
})

describe('what the tab keeps', () => {
  const mem = () => {
    const m = new Map<string, string>()
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
  }

  it('keeps the session token two hours', () => {
    const s = mem()
    keepToken('p', 'tok', 1_000, s)
    expect(tokenFor('p', 1_000 + 60_000, s)).toBe('tok')
    expect(tokenFor('p', 1_000 + 2 * 3600_000, s)).toBeNull()
    keepToken('p', null, 0, s)
    expect(tokenFor('p', 1_000, s)).toBeNull()
  })

  it('keeps the address the code went to', () => {
    const s = mem()
    keepSentTo('p', 'a@example.com', s)
    expect(sentTo('p', s)).toBe('a@example.com')
    keepSentTo('p', null, s)
    expect(sentTo('p', s)).toBeNull()
  })

  it('keeps unsaved cells until they are saved', () => {
    const s = mem()
    keepCells('p', '0120', s)
    expect(unsavedCells('p', s)).toBe('0120')
    keepCells('p', null, s)
    expect(unsavedCells('p', s)).toBeNull()
  })

  it('reads the fragment’s keys and keeps the rest when the return key changes', () => {
    expect(fragmentOf('#r=abcdefghijk&t=zyxwvutsrq')).toEqual({ r: 'abcdefghijk', t: 'zyxwvutsrq' })
    expect(fragmentOf('#r=<script>')).toEqual({})
    expect(withReturn('#t=zyxwvutsrq', 'abcdefghijk')).toBe('#t=zyxwvutsrq&r=abcdefghijk')
    expect(withReturn('#r=abcdefghijk', null)).toBe('')
  })

  it('knows a poll, a booking page and a booking’s details by the path', () => {
    expect(placeOf('/p/Ab3dEf6hIj9kLm0p')).toEqual({ kind: 'poll', id: 'Ab3dEf6hIj9kLm0p' })
    expect(placeOf('/b/intro')).toEqual({ kind: 'page', slug: 'intro' })
    expect(placeOf('/b/intro/30')).toEqual({ kind: 'page', slug: 'intro', type: '30' })
    expect(placeOf('/d/Ab3dEf6hIj9kLm0p')).toEqual({ kind: 'details', id: 'Ab3dEf6hIj9kLm0p' })
    expect(placeOf('/p/short')).toEqual({ kind: 'none' })
    expect(placeOf('/ui')).toEqual({ kind: 'none' })
  })
})

describe('the saver', () => {
  /** Timers a test fires by hand. */
  const manual = () => {
    const due: { fn: () => void; ms: number }[] = []
    return { due, set: (fn: () => void, ms: number) => (due.push({ fn, ms }), due.length - 1), clear: (t: unknown) => void (due[t as number] = { fn: () => {}, ms: -1 }), fire: () => due.splice(0).forEach((d) => d.fn()) }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('sends the newest cells a beat after the last stroke, once', async () => {
    const t = manual()
    const post = vi.fn(async (cells: string) => ({ ok: true as const, value: { ok: true as const, savedAt: 1, key: 'K'.repeat(43) } }))
    const states: SaveState[] = []
    const keys: string[] = []
    const kept: (string | null)[] = []
    const s = new Saver({ post, onState: (x) => states.push(x), onKey: (k) => keys.push(k), keep: (c) => kept.push(c), timers: t })
    s.change('10')
    s.change('11')
    expect(post).not.toHaveBeenCalled()
    t.fire()
    await tick()
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('11')
    expect(states.map((x) => x.at)).toEqual(['saving', 'saved'])
    expect(keys).toEqual(['K'.repeat(43)])
    expect(kept).toEqual(['10', '11', null])
    expect(s.dirty).toBe(false)
  })

  it('lets the last write win when cells change during a save', async () => {
    let release: () => void = () => {}
    const post = vi.fn((cells: string) => new Promise<{ ok: true; value: { ok: true; savedAt: number } }>((ok) => (release = () => ok({ ok: true, value: { ok: true, savedAt: cells.length } }))))
    const s = new Saver({ post, onState: () => {}, timers: manual() })
    s.change('1')
    const first = s.flush()
    s.change('12')
    release()
    await tick()
    release()
    await first
    await tick()
    expect(post.mock.calls.map((c) => c[0])).toEqual(['1', '12'])
    expect(s.dirty).toBe(false)
  })

  it('says a failed save and goes again, keeping the cells', async () => {
    const t = manual()
    let fail = true
    const post = vi.fn(async () => (fail ? { ok: false as const, code: 'network', message: 'm', status: 0 } : { ok: true as const, value: { ok: true as const, savedAt: 2 } }))
    const states: SaveState[] = []
    const kept: (string | null)[] = []
    const s = new Saver({ post, onState: (x) => states.push(x), keep: (c) => kept.push(c), timers: t })
    s.change('1')
    t.fire()
    await tick()
    expect(states.at(-1)).toEqual({ at: 'failed', tries: 1 })
    expect(t.due.at(-1)!.ms).toBe(1_000)
    expect(kept).toEqual(['1'])
    fail = false
    t.fire()
    await tick()
    expect(states.at(-1)).toEqual({ at: 'saved', savedAt: 2 })
    expect(kept).toEqual(['1', null])
  })

  it('stops on a refusal the visitor must act on', async () => {
    const t = manual()
    const post = vi.fn(async () => ({ ok: false as const, code: 'closed', message: 'This poll is closed.', status: 410 }))
    const states: SaveState[] = []
    const s = new Saver({ post, onState: (x) => states.push(x), timers: t })
    s.change('1')
    expect(await s.flush()).toBe(false)
    expect(states.at(-1)).toMatchObject({ at: 'refused', refused: { code: 'closed' } })
    s.change('11')
    t.fire()
    await tick()
    expect(post).toHaveBeenCalledTimes(1)
  })
})

describe('a wait while the calendar writes', () => {
  const wait: Result<never> = { ok: false, code: 'wait', message: 'Writing.', status: 409 }
  it('tries again by itself, every two seconds, up to five times', async () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn(async (): Promise<Result<{ ok: true }>> => (run.mock.calls.length < 3 ? wait : { ok: true, value: { ok: true } }))
      const said: boolean[] = []
      const done = patiently(run, { onWait: (w) => said.push(w) })
      await vi.advanceTimersByTimeAsync(1_999)
      expect(run).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_001)
      expect(await done).toEqual({ ok: true, value: { ok: true } })
      expect(run).toHaveBeenCalledTimes(3)
      expect(said.at(-1)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives the wait back after five tries, and leaves other refusals alone', async () => {
    const run = vi.fn(async () => wait)
    expect(await patiently(run, { gap: 0 })).toMatchObject({ code: 'wait' })
    expect(run).toHaveBeenCalledTimes(6)
    // stopped between tries: nothing more is sent
    const kept = vi.fn(async () => wait)
    expect(await patiently(kept, { gap: 0, stopped: () => true })).toMatchObject({ code: 'wait' })
    expect(kept).toHaveBeenCalledTimes(1)
    // stopped while a try was out: its wait is the answer, with no wait said and nothing more sent
    let stop = false
    const said: boolean[] = []
    const late = vi.fn(async () => ((stop = true), wait))
    expect(await patiently(late, { gap: 0, stopped: () => stop, onWait: (w) => said.push(w) })).toMatchObject({ code: 'wait' })
    expect(late).toHaveBeenCalledTimes(1)
    expect(said).toEqual([false])
    const gone = vi.fn(async (): Promise<Result<never>> => ({ ok: false, code: 'too-late', message: 'Too late.', status: 409 }))
    await patiently(gone, { gap: 0 })
    expect(gone).toHaveBeenCalledTimes(1)
  })
})
