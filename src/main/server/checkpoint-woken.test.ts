import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { EventRow } from '@shared/events'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { RepoCheckpoints } from './checkpointRepos'
import { CheckpointTurns } from './checkpointTurns'

/**
 * A turn no message begins: the CLI wakes the thread itself, mostly since a command it left running has ended. Which of
 * the known files stand as the turn before left them is noted as it begins (`woke`): a change in those is the turn's.
 */
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 12))
const KNOWN = ['his.txt', 'a.txt', 'new.txt']
/** What the thread's first message found. */
const BACK: Record<string, string | null> = { 'his.txt': 'his\n', 'a.txt': 'committed\n', 'new.txt': null, 'b.txt': 'committed\n' }

/** A thread at rest: one turn wrote KNOWN. */
async function rested() {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-woken-'))
  roots.push(base)
  const dir = join(base, 'work')
  mkdirSync(dir)
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' })
  const write = (name: string, body: string): void => writeFileSync(join(dir, name), body)
  git('init', '-q')
  for (const name of ['a.txt', 'b.txt']) write(name, 'committed\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  write('his.txt', 'his\n')
  const store = new CheckpointStore(join(base, 'checkpoints'))
  const row = { id: 's1', cwd: dir }
  const turns = new CheckpointTurns({ store, session: () => row, listTracked, inHeadMany, push: () => {} })
  const repos = new RepoCheckpoints(turns, store, () => row)
  const observe = (event: object) => repos.observe({ sessionId: 's1', seq: 1, ts: 0, event } as unknown as EventRow)
  const status = (status: string) => observe({ type: 'status', status })
  const t = {
    store,
    dir,
    write,
    read: (name: string): string | null => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null),
    /** As the registry does it: a message's turn is `starting` before its look, one the CLI begins is `running` alone. */
    message: async (): Promise<void> => {
      await status('starting')
      await repos.ensure('s1', dir)
      await status('running')
    },
    /** A message while the thread is at work. */
    steer: () => repos.ensure('s1', dir),
    /** `read`: the look has read the files before the turn writes. */
    wake: async (read = true): Promise<void> => {
      await status('running')
      if (read) await turns.written('s1')
    },
    tool: async (name: string, body = 'agent, again\n'): Promise<void> => {
      await repos.beforeWrite('s1', join(dir, name))
      await observe({ type: 'tool-call', callId: 'c', name: 'Write', input: { file_path: join(dir, name) } })
      write(`${name}.tmp`, body)
      renameSync(join(dir, `${name}.tmp`), join(dir, name))
    },
    end: async (): Promise<void> => {
      await observe({ type: 'turn-complete' })
      await status('idle')
      await pause()
    },
    shown: async () => {
      const { files, left } = await store.status('s1', dir)
      return { files: files.map((f) => f.relative), left: left ?? 0 }
    },
    written: () => turns.written('s1'),
    undo: () => repos.undo('s1')
  }
  await t.message()
  for (const name of KNOWN) await t.tool(name, 'agent\n')
  await t.end()
  return t
}
type T = Awaited<ReturnType<typeof rested>>
const byTool = (t: T, name: string) => t.tool(name)
const byShell = async (t: T, name: string) => t.write(name, 'agent, by shell\n')

it('what a tool or a shell changes of the files the thread knew is the turn\'s, though it changed nothing else', async () => {
  for (const how of [byTool, byShell]) {
    for (const turns of [1, 3]) {
      const t = await rested()
      for (let n = 0; n < turns; n++) {
        await t.wake()
        for (const name of KNOWN) await how(t, name)
        await t.end()
      }
      expect(await t.shown()).toEqual({ files: [...KNOWN].sort(), left: 0 })
      await t.undo()
      expect(KNOWN.map(t.read)).toEqual(KNOWN.map((name) => BACK[name]))
    }
  }
})

it('what the person, or a command left running, changed of them before it stays and is counted, whoever writes to it after', async () => {
  for (const how of [byTool, byShell, async () => {}]) {
    for (const name of KNOWN) {
      const t = await rested()
      t.write(name, 'his, since\n')
      await t.wake()
      await how(t, name)
      await t.tool('b.txt')
      await t.end()
      // Nor is it the thread's in the turn after.
      await t.wake()
      await how(t, name)
      await t.end()
      const stands = t.read(name)
      expect(await t.shown()).toEqual({ files: ['b.txt', ...KNOWN].filter((n) => n !== name).sort(), left: 1 })
      await t.undo()
      expect([t.read(name), ...KNOWN.filter((n) => n !== name).map(t.read)]).toEqual([stands, ...KNOWN.filter((n) => n !== name).map((n) => BACK[n])])
    }
  }
})

it('a file of his that no turn had written, changed before it and written by a tool then, stays too', async () => {
  const t = await rested()
  t.write('other.txt', 'his\n')
  await t.message()
  await t.end()
  t.write('other.txt', 'his, since\n')
  await t.wake()
  await t.tool('other.txt')
  await t.end()
  expect((await t.shown()).left).toBe(1)
  await t.undo()
  expect(t.read('other.txt')).toBe('agent, again\n')
})

it('one a tool or a shell changed before the look had read it is in doubt: left and counted', async () => {
  for (const how of [byTool, byShell]) {
    const t = await rested()
    let answer = (): void => {}
    const stands = t.store.stands.bind(t.store)
    vi.spyOn(t.store, 'stands').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (answer = resolve))
      return stands(...args)
    })
    await t.wake(false)
    await vi.waitFor(() => expect(t.store.stands).toHaveBeenCalled())
    await how(t, 'a.txt')
    answer()
    await t.written()
    await how(t, 'his.txt')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['his.txt', 'new.txt'], left: 1 })
  }
})

it('a look that fails takes no file for unchanged', async () => {
  for (const how of [byTool, byShell]) {
    const t = await rested()
    vi.spyOn(t.store, 'stands').mockRejectedValueOnce(new Error('no answer'))
    await t.wake()
    await how(t, 'a.txt')
    await t.tool('b.txt')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['b.txt', 'his.txt', 'new.txt'], left: 1 })
  }
})

it('a message into such a turn leaves the turn what it had written', async () => {
  for (const how of [byTool, byShell]) {
    const t = await rested()
    t.write('new.txt', 'his, since\n')
    await t.wake()
    for (const name of ['his.txt', 'a.txt']) await how(t, name)
    await t.steer()
    await t.end()
    expect((await t.shown()).files).toEqual(['a.txt', 'his.txt'])
    await t.undo()
    expect(KNOWN.map(t.read)).toEqual(['his\n', 'committed\n', 'his, since\n'])
  }
})

it('a turn a message began has no such look', async () => {
  const t = await rested()
  const stands = vi.spyOn(t.store, 'stands')
  await t.message()
  await t.tool('a.txt')
  await t.steer()
  await t.end()
  expect(stands).not.toHaveBeenCalled()
  await t.wake()
  expect(stands).toHaveBeenCalledTimes(1)
})
