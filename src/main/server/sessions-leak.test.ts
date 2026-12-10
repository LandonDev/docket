import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { IDLE_DISPOSE_MS, SessionRegistry } from './sessions'
import type { DriverCtx } from './drivers/types'
import type { AgentEvent } from '../../shared/events'

/**
 * A thread leaves nothing behind in the registry: after many threads start,
 * work, go idle and are deleted, no Map or Set on the registry still holds a
 * key naming one of them, and every harness is disposed.
 */
const { emits, live, fakeDriver } = vi.hoisted(() => {
  const emits = new Map<string, (e: AgentEvent) => void>()
  const live = new Set<string>()
  const fakeDriver = (id: string) => ({
    id,
    start: async (ctx: DriverCtx) => {
      const sid = ctx.session.id
      emits.set(sid, ctx.emit)
      live.add(sid)
      return {
        send: async () => {
          ctx.emit({ type: 'status', status: 'running' })
          ctx.emit({ type: 'assistant-text', text: 'working' } as AgentEvent)
        },
        alive: () => live.has(sid),
        interrupt: () => {},
        pid: () => null,
        dispose: async () => {
          live.delete(sid)
        }
      }
    }
  })
  return { emits, live, fakeDriver }
})
vi.mock('./drivers', () => ({ BUILT_IN_DRIVERS: { claude: fakeDriver('claude') } }))

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-leak-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  registry.idleScan = async () => ({ listeners: [], parents: new Map(), args: new Map() })
  emits.clear()
  live.clear()
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))

/** Every key in the registry's own Maps and Sets (one level into a nested one) that names one of `ids`. */
function heldFor(ids: string[]): string[] {
  const found: string[] = []
  const names = (k: unknown): boolean => typeof k === 'string' && ids.some((id) => k.includes(id))
  for (const [field, value] of Object.entries(registry as object)) {
    if (value instanceof Map) {
      for (const [k, v] of value) {
        if (names(k)) found.push(`${field}[${String(k)}]`)
        else if (v instanceof Map || v instanceof Set) for (const kk of v.keys()) if (names(kk)) found.push(`${field}[${String(k)}][${String(kk)}]`)
      }
    } else if (value instanceof Set) {
      for (const k of value) if (names(k)) found.push(`${field}{${String(k)}}`)
    }
  }
  return found
}

async function workThenIdle(): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  const unsubscribe = registry.subscribe(s.id, () => {})
  await registry.send(s.id, 'go')
  await settle()
  emits.get(s.id)!({ type: 'status', status: 'idle' })
  await settle()
  unsubscribe()
  return s.id
}

it('twenty threads deleted leave no key and no harness behind', async () => {
  const ids: string[] = []
  for (let i = 0; i < 20; i++) ids.push(await workThenIdle())
  expect(live.size).toBe(20)
  for (const id of ids) await registry.delete(id)
  await settle()
  expect(live.size).toBe(0)
  expect(heldFor(ids)).toEqual([])
})

it('an idle release frees the harness, and the thread can work again', async () => {
  const ids: string[] = []
  for (let i = 0; i < 5; i++) ids.push(await workThenIdle())
  expect(await registry.sweepIdle(Date.now() + IDLE_DISPOSE_MS + 1_000)).toEqual(ids)
  await settle()
  expect(live.size).toBe(0)
  expect(heldFor(ids).filter((k) => k.startsWith('handles') || k.startsWith('starting'))).toEqual([])
  await registry.send(ids[0], 'again')
  await settle()
  expect(live.has(ids[0])).toBe(true)
})
