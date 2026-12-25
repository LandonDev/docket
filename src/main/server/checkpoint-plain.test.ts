import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { CheckpointTurns } from './checkpointTurns'

/**
 * With no repository nobody can say later which files were in the folder before a turn. A file the agent's tool had
 * only edited read as one it had made, and Undo deleted it. The host now looks before the tool writes (Claude's hook
 * waits for it); a provider that says of a write only as it runs gets no look, and Undo leaves its files.
 */
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-plain-'))
  roots.push(base)
  const dir = join(base, 'work')
  mkdirSync(dir)
  const write = (name: string, body: string): void => writeFileSync(join(dir, name), body)
  for (const name of ['his.txt', 'other.txt']) write(name, 'his\n')
  const store = new CheckpointStore(join(base, 'checkpoints'))
  const start = (): CheckpointTurns => new CheckpointTurns({ store, session: () => ({ cwd: dir }), listTracked, inHeadMany, push: () => {} })
  let turns = start()
  let seq = 0
  /** A tool's call as the host sees it: the look where the driver holds the write, its row, then the write. */
  const tool = async (name: 'Edit' | 'Write', file: string, body: string, { looks = true } = {}): Promise<void> => {
    if (looks) await turns.look('s1', join(dir, file))
    await turns.observe({ sessionId: 's1', seq: ++seq, ts: 0, event: { type: 'tool-call', callId: `c${seq}`, name, input: { file_path: join(dir, file) } } })
    write(file, body)
  }
  return {
    base,
    dir,
    write,
    tool,
    git: (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }),
    read: (name: string): string | null => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null),
    send: () => turns.ensure('s1', dir),
    end: () => turns.observe({ sessionId: 's1', seq: ++seq, ts: 0, event: { type: 'turn-complete' } }),
    look: (file: string) => turns.look('s1', file),
    restart: () => void (turns = start()),
    shown: async () => {
      const { files, left } = await store.status('s1', dir)
      return { files: files.map((f) => f.relative), left: left ?? 0 }
    },
    undo: (file?: string) => turns.undo('s1', file),
    manifest: join(base, 'checkpoints', 's1', 'manifest.json')
  }
}

describe('in a folder with no repository', () => {
  it("the person's file a tool edited stays, for one file and for all, and is counted; the agent's new file goes", async () => {
    const t = setup()
    await t.send()
    await t.tool('Edit', 'his.txt', 'his, edited\n')
    await t.tool('Write', 'new.txt', 'agent\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['new.txt'], left: 1 })
    await t.undo('his.txt')
    expect(t.read('his.txt')).toBe('his, edited\n')
    await t.undo()
    expect([t.read('his.txt'), t.read('other.txt'), t.read('new.txt')]).toEqual(['his, edited\n', 'his\n', null])
  })

  it("a file the agent made and edits in a later turn is still the agent's, over a restart too", async () => {
    for (const restart of [false, true]) {
      const t = setup()
      await t.send()
      await t.tool('Write', 'new.txt', 'agent\n')
      await t.tool('Edit', 'new.txt', 'agent, twice\n')
      await t.end()
      if (restart) t.restart()
      await t.send()
      await t.tool('Edit', 'new.txt', 'agent, again\n')
      await t.end()
      expect(await t.shown()).toEqual({ files: ['new.txt'], left: 0 })
      await t.undo()
      expect([t.read('new.txt'), t.read('his.txt')]).toEqual([null, 'his\n'])
    }
  })

  it("one deleted and made again keeps its owner: the person's stays, the agent's goes", async () => {
    const t = setup()
    await t.send()
    await t.tool('Edit', 'his.txt', 'his, edited\n')
    await t.tool('Write', 'new.txt', 'agent\n')
    for (const name of ['his.txt', 'new.txt']) rmSync(join(t.dir, name))
    for (const name of ['his.txt', 'new.txt']) await t.tool('Write', name, 'agent\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['new.txt'], left: 1 })
    await t.undo()
    expect([t.read('his.txt'), t.read('new.txt')]).toEqual(['agent\n', null])
  })

  it("the person's file a shell renamed and a tool then edits is their only copy, and stays", async () => {
    const t = setup()
    await t.send()
    renameSync(join(t.dir, 'his.txt'), join(t.dir, 'renamed.txt'))
    await t.tool('Edit', 'renamed.txt', 'his, edited\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: [], left: 1 })
    await t.undo()
    expect(t.read('renamed.txt')).toBe('his, edited\n')
  })

  it('what a shell writes has no name and is not touched', async () => {
    const t = setup()
    await t.send()
    t.write('his.txt', 'shell\n')
    t.write('shell.txt', 'shell\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: [], left: 0 })
    await t.undo()
    expect([t.read('his.txt'), t.read('shell.txt')]).toEqual(['shell\n', 'shell\n'])
  })

  it('with no look in time, as from a provider that does not wait, neither file is removed and both are counted', async () => {
    const t = setup()
    await t.send()
    await t.tool('Edit', 'his.txt', 'his, edited\n', { looks: false })
    await t.tool('Write', 'new.txt', 'agent\n', { looks: false })
    await t.end()
    expect(await t.shown()).toEqual({ files: [], left: 2 })
    await t.undo()
    expect([t.read('his.txt'), t.read('new.txt')]).toEqual(['his, edited\n', 'agent\n'])
  })

  // No permission stops root: there the run reports this one as skipped.
  it.skipIf(process.getuid?.() === 0)('a look that fails says nothing, so the file stays', async () => {
    const t = setup()
    mkdirSync(join(t.dir, 'closed'))
    await t.send()
    chmodSync(join(t.dir, 'closed'), 0)
    await t.look(join(t.dir, 'closed/new.txt'))
    chmodSync(join(t.dir, 'closed'), 0o755)
    await t.tool('Write', 'closed/new.txt', 'agent\n', { looks: false })
    await t.end()
    await t.undo()
    expect(t.read('closed/new.txt')).toBe('agent\n')
  })

  it('a restart before the turn is written forgets what the look saw, and keeps the file', async () => {
    const t = setup()
    await t.send()
    await t.tool('Edit', 'his.txt', 'his, edited\n')
    await t.tool('Write', 'new.txt', 'agent\n')
    t.restart()
    await t.tool('Edit', 'new.txt', 'agent, again\n')
    await t.send()
    await t.end()
    await t.undo()
    expect([t.read('his.txt'), t.read('new.txt')]).toEqual(['his, edited\n', 'agent, again\n'])
  })

  it('a record of a version that never looked: Undo leaves what it had touched, after the message that says where it is', async () => {
    for (const outside of [undefined, true]) {
      const t = setup()
      await t.send()
      for (const name of ['his.txt', 'new.txt']) t.write(name, 'agent\n')
      writeFileSync(t.manifest, JSON.stringify({ cwd: t.dir, files: {}, touched: ['his.txt', 'new.txt'], tracked: [], complete: true, outside }))
      if (outside) expect(await t.shown()).toEqual({ files: [], left: 2 })
      else await expect(t.undo()).rejects.toThrow('it has no repository now')
      t.restart()
      await t.send()
      expect(await t.shown()).toEqual({ files: [], left: 2 })
      await t.undo()
      expect([t.read('his.txt'), t.read('new.txt')]).toEqual(['agent\n', 'agent\n'])
    }
  })
})

describe('a repository made during the turn', () => {
  it("with no commit, staged or not: the person's edited file stays, the agent's new one goes, now and after another message", async () => {
    for (const staged of [false, true]) for (const again of [false, true]) {
      const t = setup()
      await t.send()
      await t.tool('Edit', 'his.txt', 'his, edited\n')
      await t.tool('Write', 'new.txt', 'agent\n')
      t.git('init', '-q')
      if (staged) t.git('add', '-A')
      await t.end()
      if (again) {
        await t.send()
        await t.end()
      }
      expect(await t.shown(), `${staged} ${again}`).toEqual({ files: ['new.txt'], left: 1 })
      await t.undo()
      expect([t.read('his.txt'), t.read('other.txt'), t.read('new.txt')]).toEqual(['his, edited\n', 'his\n', null])
    }
  })

  it('a file it has committed since goes back to the commit, never away', async () => {
    const t = setup()
    await t.send()
    await t.tool('Write', 'new.txt', 'agent\n')
    t.git('init', '-q')
    t.git('add', '-A')
    t.git('commit', '-q', '-m', 'first')
    await t.tool('Edit', 'new.txt', 'agent, after\n')
    await t.tool('Edit', 'his.txt', 'agent, after\n')
    await t.end()
    expect(await t.shown()).toEqual({ files: ['his.txt', 'new.txt'], left: 0 })
    await t.undo()
    expect([t.read('new.txt'), t.read('his.txt')]).toEqual(['agent\n', 'his\n'])
  })
})

it("in a repository with no commit yet, git's list at the message names the person's file: its bytes come back", async () => {
  const t = setup()
  t.git('init', '-q')
  await t.send()
  await t.tool('Edit', 'his.txt', 'his, edited\n')
  await t.tool('Write', 'new.txt', 'agent\n', { looks: false })
  await t.end()
  expect(await t.shown()).toEqual({ files: ['his.txt', 'new.txt'], left: 0 })
  await t.undo()
  expect([t.read('his.txt'), t.read('new.txt')]).toEqual(['his\n', null])
})
