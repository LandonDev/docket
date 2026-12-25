import { EventEmitter } from 'node:events'
import type { Client } from 'ssh2'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Connection } from './connection'

/** A connection whose server answers its keepalives, or not. */
function line(): { conn: Connection; answers: boolean; ended(): string | null } {
  const waiting: ((err?: Error) => void)[] = []
  const client = Object.assign(new EventEmitter(), {
    _protocol: { pty: () => {}, ping: () => {} },
    _chanMgr: { _channels: {} },
    _callbacks: waiting,
    end: () => {},
    destroy: () => {}
  })
  const state = { answers: true, why: null as string | null }
  client._protocol.ping = () => void (state.answers && queueMicrotask(() => waiting.splice(0).forEach((fn) => fn())))
  const conn = new Connection(client as unknown as Client, { serverId: 's', on: 'web', again: () => Promise.reject(new Error('no')), onLatency: () => {} })
  conn.onClose((why) => (state.why = why?.words ?? 'asked'))
  return { conn, get answers() { return state.answers }, set answers(on) { state.answers = on }, ended: () => state.why }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
/** The computer sleeps: its clock goes on, and its timers do not. */
const sleep = (ms: number): void => void vi.setSystemTime(Date.now() + ms)

it('knows within seconds of a wake that the line went meanwhile, and keeps one that did not', async () => {
  const [gone, kept] = [line(), line()]
  await vi.advanceTimersByTimeAsync(20_000)
  gone.answers = false
  sleep(10 * 60_000)
  await vi.advanceTimersByTimeAsync(6_000)
  expect(gone.ended()).toBeNull()
  await vi.advanceTimersByTimeAsync(1_500)
  expect(gone.ended()).toBe('The connection to web dropped.')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(kept.ended()).toBeNull()
  kept.conn.end(null)
})

it('gives an awake one three keepalives before it is called dropped', async () => {
  const quiet = line()
  await vi.advanceTimersByTimeAsync(16_000)
  quiet.answers = false
  await vi.advanceTimersByTimeAsync(44_000)
  expect(quiet.ended()).toBeNull()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(quiet.ended()).toBe('The connection to web dropped.')
})

it('counts on a signal only where the server passes it on to all of a command', () => {
  const told = (_remoteVer?: string): boolean => {
    const { conn } = line()
    Object.assign((conn as unknown as { wires: { client: object }[] }).wires[0].client, { _remoteVer })
    conn.end(null)
    return conn.takesSignals
  }
  expect(['OpenSSH_7.9p1 Debian-10', 'OpenSSH_10.0', 'OpenSSH_for_Windows_9.5'].map(told)).toEqual([true, true, false])
  expect(['OpenSSH_7.8', 'OpenSSH_6.6.1p1', 'dropbear_2024.86', undefined].map(told)).toEqual([false, false, false, false])
})
