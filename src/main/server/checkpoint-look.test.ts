import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/** The look's own lstat: `hang` holds the ones on a folder that is gone from the network, for good or until `free`. */
const disk = vi.hoisted(() => ({ asked: [] as string[], free: [] as (() => void)[], back: false }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    lstat: async (path: string) => {
      if (!disk.back && /gone\d*\.txt$/.test(path)) {
        disk.asked.push(path)
        await new Promise<void>((resolve) => disk.free.push(resolve))
      }
      return real.lstat(path)
    }
  }
})

import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { CheckpointTurns, LOOK_MS } from './checkpointTurns'

let base = ''
let dir = ''
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'tc-cp-look-'))
  dir = join(base, 'work')
  mkdirSync(dir)
  disk.asked.length = 0
  disk.free.length = 0
  disk.back = false
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const setup = (session: () => { cwd: string } = () => ({ cwd: dir })) => {
  const store = new CheckpointStore(join(base, 'checkpoints'))
  const turns = new CheckpointTurns({ store, session, listTracked, inHeadMany, push: () => {} })
  const write = async (name: string): Promise<void> => {
    await turns.observe({ sessionId: 's1', seq: 1, ts: 0, event: { type: 'tool-call', callId: 'c', name: 'Write', input: { file_path: join(dir, name) } } })
    writeFileSync(join(dir, name), 'agent\n')
  }
  return { store, turns, write }
}

it('holds a tool for LOOK_MS at most, says nothing after it, and starts no other while one is stuck', async () => {
  const { store, turns, write } = setup()
  await turns.ensure('s1', dir)
  const from = performance.now()
  await turns.look('s1', join(dir, 'gone.txt'))
  expect(performance.now() - from).toBeGreaterThan(LOOK_MS - 50)
  expect(performance.now() - from).toBeLessThan(LOOK_MS + 1_000)
  // Another tool's file meanwhile: answered at once, with no second thread held.
  const next = performance.now()
  await turns.look('s1', join(dir, 'gone2.txt'))
  expect(performance.now() - next).toBeLessThan(LOOK_MS / 2)
  expect(disk.asked).toEqual([join(dir, 'gone.txt')])
  // The disk answers late that it was not there: too late to be sure of.
  disk.back = true
  disk.free.splice(0).forEach((free) => free())
  await new Promise((resolve) => setTimeout(resolve, 20))
  await turns.look('s1', join(dir, 'gone.txt'))
  for (const name of ['gone.txt', 'gone2.txt']) await write(name)
  // The look works again once the stuck one is back.
  await turns.look('s1', join(dir, 'new.txt'))
  await write('new.txt')
  await turns.observe({ sessionId: 's1', seq: 2, ts: 0, event: { type: 'turn-complete' } })
  const { files, left } = await store.status('s1', dir)
  expect([files.map((f) => f.relative), left]).toEqual([['new.txt'], 2])
})

it('never throws: a row that cannot be read, a path that is none', async () => {
  await expect(setup(() => { throw new Error('no row') }).turns.look('s1', '/x')).resolves.toBeUndefined()
  await expect(setup().turns.look('s1', 'a\0b')).resolves.toBeUndefined()
})
