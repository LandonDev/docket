import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckpointStore } from './checkpoint'

/**
 * A message sent where there is no repository gets no list of what the person has there. A repository made during the
 * turn calls every file new: the settle took them all for the agent's, and Undo all emptied the folder.
 */
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const HIS = ['his.txt', 'notes/his.txt', 'z-his.txt']

/** A folder with the person's files in it; `repo`: they are committed there. */
function setup({ repo = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-outside-'))
  roots.push(base)
  const dir = join(base, 'work')
  mkdirSync(join(dir, 'notes'), { recursive: true })
  const git = (at: string, ...args: string[]): string =>
    execFileSync('git', ['-C', at, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' })
  const write = (name: string, body: string): void => writeFileSync(join(dir, name), body)
  for (const name of HIS) write(name, `his ${name}\n`)
  if (repo) {
    write('a.txt', 'committed\n')
    git(dir, 'init', '-q')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'init')
  }
  const manifest = join(base, 'checkpoints', 's1', 'manifest.json')
  return {
    base,
    dir,
    git,
    write,
    /** The store of a host that has just started. */
    open: () => new CheckpointStore(join(base, 'checkpoints')),
    read: (name: string): string | null => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null),
    lost: () => HIS.filter((name) => !existsSync(join(dir, name)) || readFileSync(join(dir, name), 'utf8') !== `his ${name}\n`),
    shown: async (store: CheckpointStore) => (await store.status('s1', dir)).files.map((f) => f.relative),
    outside: () => (JSON.parse(readFileSync(manifest, 'utf8')) as { outside?: boolean }).outside,
    /** What a version before `outside` left on disk. */
    age: () => {
      const { outside: _, ...older } = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>
      writeFileSync(manifest, JSON.stringify(older))
    }
  }
}

for (const restart of [false, true]) {
  describe(`git init during a turn${restart ? ', and a restart of the host' : ''}`, () => {
    it('claims none of the files that were there; what the agent named is undone, and a later message claims again', async () => {
      const t = setup()
      let store = t.open()
      await store.ensure('s1', t.dir)
      expect(t.outside()).toBe(true)
      t.write('tool.txt', 'agent\n')
      await store.record('s1', t.dir, [{ relative: 'tool.txt', inHead: null, there: false }])
      t.git(t.dir, 'init', '-q')
      t.write('shell.txt', 'agent\n')
      if (restart) store = t.open()
      await store.sync('s1', t.dir)
      expect(await t.shown(store)).toEqual(['tool.txt'])
      await store.undo('s1', t.dir, 'his.txt')

      // The next message is sent inside it: from here on git's list tells the two apart.
      await store.ensure('s1', t.dir)
      expect(t.outside()).toBe(false)
      t.write('shell-two.txt', 'agent\n')
      if (restart) store = t.open()
      await store.sync('s1', t.dir)
      expect(await t.shown(store)).toEqual(['shell-two.txt', 'tool.txt'])
      await store.undo('s1', t.dir)
      expect([t.lost(), t.read('tool.txt'), t.read('shell-two.txt'), t.read('shell.txt')]).toEqual([[], null, null, 'agent\n'])
    })

    it('Undo all straight after that turn leaves every file that was there', async () => {
      const t = setup()
      let store = t.open()
      await store.ensure('s1', t.dir)
      t.git(t.dir, 'init', '-q')
      t.write('tool.txt', 'agent\n')
      if (restart) store = t.open()
      await store.record('s1', t.dir, [{ relative: 'tool.txt', inHead: false, there: false }], { sync: true })
      await store.undo('s1', t.dir)
      expect([t.lost(), t.read('tool.txt')]).toEqual([[], null])
    })

    it('with a first commit in the same turn, what came after it is undone to that commit', async () => {
      const t = setup()
      let store = t.open()
      await store.ensure('s1', t.dir)
      t.git(t.dir, 'init', '-q')
      t.git(t.dir, 'add', 'his.txt', 'notes')
      t.git(t.dir, 'commit', '-q', '-m', 'first')
      for (const name of ['his.txt', 'tool.txt']) t.write(name, 'agent\n')
      if (restart) store = t.open()
      await store.record('s1', t.dir, [{ relative: 'his.txt', inHead: true, there: true }, { relative: 'tool.txt', inHead: false, there: false }], { sync: true })
      expect(await t.shown(store)).toEqual(['his.txt', 'tool.txt'])
      await store.undo('s1', t.dir)
      expect([t.lost(), t.read('tool.txt')]).toEqual([[], null])
    })
  })
}

it('git init in a folder above the project is the same', async () => {
  const t = setup()
  const store = t.open()
  await store.ensure('s1', t.dir)
  // Undo in a project below its repository's top names files from there: a folder of the same name stands in the way.
  mkdirSync(join(t.dir, 'work'))
  t.write('work/his.txt', 'his work\n')
  t.git(t.base, 'init', '-q')
  await store.sync('s1', t.dir)
  expect(await t.shown(store)).toEqual([])
  await store.undo('s1', t.dir)
  expect([t.lost(), t.read('work/his.txt')]).toEqual([[], 'his work\n'])
})

for (const repo of [false, true]) {
  it(`a clone into a subfolder of ${repo ? 'a repository' : 'a plain folder'} stays, with the person's files, and the agent's own go`, async () => {
    const t = setup({ repo })
    const from = setup({ repo: true })
    t.write('his.txt', 'his his.txt\n')
    const store = t.open()
    await store.ensure('s1', t.dir)
    expect(t.outside()).toBe(!repo)
    t.git(t.dir, 'clone', '-q', from.dir, 'cloned')
    t.write('tool.txt', 'agent\n')
    await store.record('s1', t.dir, [{ relative: 'tool.txt', inHead: false, there: false }], { sync: true })
    expect(await t.shown(store)).toEqual(['tool.txt'])
    await store.undo('s1', t.dir)
    expect([t.lost(), t.read('tool.txt'), readdirSync(join(t.dir, 'cloned')).sort()]).toEqual([[], null, ['.git', 'a.txt', 'his.txt', 'notes', 'z-his.txt']])
  })
}

for (const restart of [false, true]) {
  it(`a repository that is gone at Undo: nothing on disk changes, it says so, and Undo works once it is back${restart ? ', over a restart' : ''}`, async () => {
    const t = setup({ repo: true })
    let store = t.open()
    await store.ensure('s1', t.dir)
    for (const name of ['a.txt', 'tool.txt']) t.write(name, 'agent\n')
    // As a flush writes them during a turn: nobody has asked HEAD yet.
    await store.record('s1', t.dir, ['a.txt', 'tool.txt'].map((relative) => ({ relative, inHead: null })))
    renameSync(join(t.dir, '.git'), join(t.base, 'away'))
    if (restart) store = t.open()
    await store.sync('s1', t.dir)
    for (const one of ['a.txt', 'tool.txt', undefined]) {
      await expect(store.undo('s1', t.dir, one), String(one)).rejects.toThrow('Git failed in work, so nothing there was changed (it has no repository now)')
      expect([t.lost(), t.read('a.txt'), t.read('tool.txt')], String(one)).toEqual([[], 'agent\n', 'agent\n'])
    }
    renameSync(join(t.base, 'away'), join(t.dir, '.git'))
    await store.undo('s1', t.dir)
    // The settle had no git to say whose the new one is: it is left.
    expect([t.lost(), t.read('a.txt'), t.read('tool.txt')]).toEqual([[], 'committed\n', 'agent\n'])
  })
}

describe('a record of a version that did not say where the message was sent', () => {
  it('made in a plain folder that has a repository now: nothing is claimed until the next message', async () => {
    const t = setup()
    await t.open().ensure('s1', t.dir)
    t.age()
    const store = t.open()
    t.git(t.dir, 'init', '-q')
    t.write('tool.txt', 'agent\n')
    await store.record('s1', t.dir, [{ relative: 'tool.txt', inHead: false, there: false }], { sync: true })
    expect([await t.shown(store), t.outside()]).toEqual([['tool.txt'], undefined])
    await store.undo('s1', t.dir)
    expect([t.lost(), t.read('tool.txt')]).toEqual([[], null])
  })

  it('made in a repository: what it had claimed is undone, and the next message claims again', async () => {
    const t = setup({ repo: true })
    await t.open().ensure('s1', t.dir)
    t.write('a.txt', 'agent\n')
    await t.open().sync('s1', t.dir)
    t.age()
    const store = t.open()
    expect(await t.shown(store)).toEqual(['a.txt'])
    // Nothing new at this message, but the record now says where it was sent.
    await store.ensure('s1', t.dir)
    expect(t.outside()).toBe(false)
    t.write('shell.txt', 'agent\n')
    await store.sync('s1', t.dir)
    expect(await t.shown(store)).toEqual(['a.txt', 'shell.txt'])
    await store.undo('s1', t.dir)
    expect([t.lost(), t.read('a.txt'), t.read('shell.txt')]).toEqual([[], 'committed\n', null])
  })

  it('and no repository there now: Undo waits for the next message, which says a plain folder is one', async () => {
    const t = setup()
    await t.open().ensure('s1', t.dir)
    t.write('tool.txt', 'agent\n')
    await t.open().record('s1', t.dir, [{ relative: 'tool.txt', inHead: false, there: false }])
    t.age()
    const store = t.open()
    await expect(store.undo('s1', t.dir)).rejects.toThrow('it has no repository now')
    expect(t.read('tool.txt')).toBe('agent\n')
    await store.ensure('s1', t.dir)
    await store.undo('s1', t.dir)
    expect([t.lost(), t.read('tool.txt')]).toEqual([[], null])
  })
})
